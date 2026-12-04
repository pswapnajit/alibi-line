// One phone call = one Session. Speaks the ConversationRelay WebSocket protocol.
// Platform-neutral: the Cloudflare Durable Object and the local simulator both
// drive it through `handle()` and a `send` callback.

import { byRole, generateCase, hashString, solutionText, type Case, type Suspect } from "./case.ts";
import { SpeechParser, streamClaude, truncateAtInterrupt, type ChatMessage, type Tag } from "./llm.ts";
import { caseRecap, confessionPrompt, hintsFor, sergeantPrompt, SERGEANT_ID, suspectPrompt, welcomeGreeting } from "./prompt.ts";

export interface SessionEnv {
  apiKey: string;
  model: string;
  // Swappable for tests.
  stream?: typeof streamClaude;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  log?: (event: string, data?: Record<string, unknown>) => void;
}

export type Outbound =
  | { type: "text"; token: string; last: boolean; lang?: string; interruptible?: boolean }
  | { type: "play"; source: string; interruptible?: boolean }
  | { type: "end"; handoffData?: string };

export interface Outcome {
  outcome: "solved" | "wrong" | "hangup" | "timeout";
  caseNumber: string;
  accused?: string;
  culprit: string;
  seconds: number;
  closing: string; // what the sergeant says before hanging up
  sergeantVoice: string;
}

interface GenOptions {
  maxTokens?: number;
  system?: string; // overrides the speaker's usual prompt
  noTags?: boolean; // speak everything, act on nothing (used for the confession)
}

const YES = /\b(yes|yeah|yep|yup|correct|absolutely|definitely|do it|arrest|i'?m sure|affirmative|that'?s right|sure)\b/i;
const NO = /\b(no|nope|not|wait|hold on|don'?t|cancel)\b/i;

const NUDGE_AFTER_MS = 20_000;
// Rough speaking rate, used to tell when a line we sent has finished playing.
const CHARS_PER_SEC = 15;
const WRAP_UP_AT_MS = 9 * 60_000;
const HARD_STOP_AT_MS = 12 * 60_000;

export class Session {
  c!: Case;
  speaker: string = SERGEANT_ID;
  private histories = new Map<string, ChatMessage[]>();
  private notes = new Map<string, string>();
  private hintIndex = 0;
  private gen: AbortController | null = null;
  private generating: Promise<void> = Promise.resolve();
  private startedAt = 0;
  private nudges = 0;
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  // When the text we've sent should finish playing; silence is counted from here, not from when it was sent.
  private talkUntil = 0;
  private wrapTimer: ReturnType<typeof setTimeout> | null = null;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  finished = false;
  callSid = "";
  // An accusation waits for a spoken "yes" before it counts.
  pending: { id: string; returnTo: string } | null = null;

  private env: SessionEnv;
  private send: (m: Outbound) => void;

  constructor(env: SessionEnv, send: (m: Outbound) => void) {
    this.env = env;
    this.send = (m) => {
      if (m.type === "text" && m.token) this.talkUntil = Math.max(this.now(), this.talkUntil) + (m.token.length / CHARS_PER_SEC) * 1000;
      send(m);
    };
  }

  private now() {
    return (this.env.now ?? Date.now)();
  }

  private log(event: string, data: Record<string, unknown> = {}) {
    this.env.log?.(event, { call: this.callSid.slice(-6), ...data });
  }

  async handle(raw: string): Promise<void> {
    let m: any;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    switch (m.type) {
      case "setup":
        return this.onSetup(m);
      case "prompt":
        if (m.last !== false) return this.onPrompt(String(m.voicePrompt ?? ""));
        return;
      case "interrupt":
        return this.onInterrupt(String(m.utteranceUntilInterrupt ?? ""));
      case "dtmf":
        return this.onDigit(String(m.digit ?? ""));
      case "error":
        this.log("relay_error", { description: m.description });
        return;
    }
  }

  onSetup(m: { callSid?: string; customParameters?: Record<string, string> }) {
    this.callSid = m.callSid ?? "local";
    const seedParam = Number(m.customParameters?.seed);
    const seed = Number.isFinite(seedParam) && seedParam > 0 ? seedParam : hashString(this.callSid);
    this.c = generateCase(seed);
    this.startedAt = this.now();
    // The welcome greeting is spoken by Twilio from TwiML; record it as said.
    this.histories.set(SERGEANT_ID, [
      { role: "user", content: "(The detective's call has just connected.)" },
      { role: "assistant", content: welcomeGreeting(this.c) },
    ]);
    this.talkUntil = this.now() + (welcomeGreeting(this.c).length / CHARS_PER_SEC) * 1000;
    this.wrapTimer = later(() => this.wrapUp(), WRAP_UP_AT_MS);
    this.stopTimer = later(() => this.finish("timeout"), HARD_STOP_AT_MS);
    this.armNudge();
    this.log("setup", { seed, setting: this.c.setting.key, culprit: byRole(this.c, "culprit").id });
  }

  // ---------- caller events ----------

  async onPrompt(text: string) {
    if (this.finished || !this.c) return;
    this.nudges = 0;
    this.talkUntil = this.now(); // the caller spoke, so nothing of ours is still playing
    this.clearNudge();
    await this.stopGenerating();
    const clean = text.trim();
    if (!clean) return;
    this.log("prompt", { speaker: this.speaker, text: clean });
    if (this.pending) return this.confirm(clean);
    this.addUser(this.speaker, clean);
    await this.run(this.speaker);
  }

  private async confirm(answer: string) {
    const p = this.pending!;
    this.pending = null;
    if (YES.test(answer) && !NO.test(answer)) return this.accuse(p.id);
    this.speaker = p.returnTo;
    this.say(SERGEANT_ID, "Right. No arrest yet. You're back on the line, detective.");
  }

  async onInterrupt(heard: string) {
    if (this.finished || !this.c) return;
    this.talkUntil = this.now(); // playback stopped when the caller cut in
    await this.stopGenerating();
    const h = this.history(this.speaker);
    truncateAtInterrupt(h, heard);
    this.notes.set(this.speaker, `(You were cut off mid-sentence. The last thing you got out was: "${heard.trim()}")`);
    this.log("interrupt", { speaker: this.speaker, heard });
  }

  async onDigit(d: string) {
    if (this.finished || !this.c) return;
    this.clearNudge();
    await this.stopGenerating();
    const s = this.c.suspects.find((x) => x.digit === d);
    if (s) return this.switchTo(s.id);
    if (d === "0") return this.switchTo(SERGEANT_ID);
    if (d === "*") return this.say(SERGEANT_ID, caseRecap(this.c), { record: true });
    if (d === "#") return this.say(SERGEANT_ID, this.nextHint(), { record: true });
  }

  // ---------- speaking ----------

  private history(id: string): ChatMessage[] {
    let h = this.histories.get(id);
    if (!h) {
      h = [];
      this.histories.set(id, h);
    }
    return h;
  }

  private addUser(id: string, text: string) {
    const note = this.notes.get(id);
    this.notes.delete(id);
    const content = note ? `${note}\n${text}` : text;
    const h = this.history(id);
    // Keep strict user/assistant alternation for the API.
    if (h.length && h[h.length - 1].role === "user") h[h.length - 1].content += `\n${content}`;
    else h.push({ role: "user", content });
  }

  private langFor(id: string): string {
    if (id === SERGEANT_ID) return this.c.sergeant.locale;
    return this.suspect(id)!.locale;
  }

  suspect(id: string): Suspect | undefined {
    return this.c.suspects.find((s) => s.id === id);
  }

  private systemFor(id: string): string {
    if (id === SERGEANT_ID) return sergeantPrompt(this.c);
    return suspectPrompt(this.c, this.suspect(id)!);
  }

  // Speak fixed text in a character's voice (no model call).
  private say(id: string, text: string, o: { record?: boolean } = {}) {
    this.send({ type: "text", token: text, last: true, lang: this.langFor(id) });
    if (o.record) {
      this.addUser(id, "(The detective pressed a key.)");
      this.history(id).push({ role: "assistant", content: text });
    }
    this.armNudge();
  }

  private nextHint(): string {
    const hints = hintsFor(this.c);
    const h = hints[Math.min(this.hintIndex, hints.length - 1)];
    this.hintIndex++;
    return `Here's a hint, detective. ${h}`;
  }

  private async stopGenerating() {
    if (this.gen) this.gen.abort();
    try {
      await this.generating;
    } catch {
      /* aborted */
    }
  }

  // Generate and stream one reply from `id`. Handles control tags.
  private run(id: string, o: GenOptions = {}): Promise<void> {
    const ctrl = new AbortController();
    this.gen = ctrl;
    const job = this.generate(id, ctrl, o).finally(() => {
      if (this.gen === ctrl) this.gen = null;
    });
    this.generating = job.catch(() => {});
    return job;
  }

  private async generate(id: string, ctrl: AbortController, o: GenOptions) {
    const stream = this.env.stream ?? streamClaude;
    const parser = new SpeechParser();
    const lang = this.langFor(id);
    let spoken = "";
    let first = true;
    let tag: Tag | null = null;
    let raw = "";
    const t0 = this.now();
    try {
      for await (const chunk of stream({
        apiKey: this.env.apiKey,
        model: this.env.model,
        system: o.system ?? this.systemFor(id),
        messages: this.history(id),
        maxTokens: o.maxTokens ?? 200,
        signal: ctrl.signal,
      })) {
        if (ctrl.signal.aborted) return;
        raw += chunk;
        for (const p of parser.push(chunk)) {
          if ("tag" in p) {
            if (!o.noTags) tag ??= p.tag;
            continue;
          }
          if (tag) continue; // nothing is spoken after a control tag
          if (!spoken && !p.text.trim()) continue;
          if (first) this.log("first_token", { speaker: id, ms: this.now() - t0 });
          this.send({ type: "text", token: p.text, last: false, ...(first ? { lang } : {}) });
          first = false;
          spoken += p.text;
        }
        if (tag && (tag.name === "accuse" || tag.name === "switch")) break;
      }
    } catch (e) {
      if (ctrl.signal.aborted) return;
      this.log("llm_error", { error: String(e) });
      const sorry = "Sorry, detective, the line crackled. Say that again?";
      this.send({ type: "text", token: sorry, last: true, lang });
      this.history(id).push({ role: "assistant", content: sorry });
      this.armNudge();
      return;
    }
    if (ctrl.signal.aborted) return;
    if (!first) this.send({ type: "text", token: "", last: true });
    if (spoken.trim()) this.history(id).push({ role: "assistant", content: spoken.trim() });
    else if (!tag && !o.noTags) this.history(id).push({ role: "assistant", content: "..." });
    this.log("reply", { speaker: id, text: spoken.trim(), raw: raw === spoken ? undefined : raw, tag: tag ? `${tag.name}:${JSON.stringify(tag.attrs)}` : undefined });

    if (tag?.name === "switch") return this.switchTo(this.resolveId(tag.attrs.to) ?? SERGEANT_ID, spoken.trim().length > 0);
    if (tag?.name === "accuse") {
      const target = this.resolveId(tag.attrs.id);
      if (!spoken.trim()) this.history(id).push({ role: "assistant", content: "..." });
      if (target && target !== SERGEANT_ID) return this.askToConfirm(target, id);
      this.armNudge();
      return;
    }
    if (tag?.name === "end") return this.finish("hangup", spoken.length);
    this.armNudge();
  }

  // Accept an id, a first name, or a full name.
  resolveId(raw: string | undefined): string | undefined {
    if (!raw) return undefined;
    const v = raw.toLowerCase().trim();
    if (v === SERGEANT_ID || v.includes("sergeant")) return SERGEANT_ID;
    return this.c.suspects.find((s) => s.id === v || s.name.toLowerCase() === v || v.includes(s.id))?.id;
  }

  async switchTo(id: string, _alreadyAnnounced = false) {
    if (this.finished) return;
    const prev = this.speaker;
    this.speaker = id;
    const returning = this.history(id).some((m) => m.role === "assistant");
    this.log("switch", { from: prev, to: id });
    const cue =
      id === SERGEANT_ID
        ? "(The detective is back on the line with you at the desk. Ask, in one short line, what they need.)"
        : returning
          ? "(The detective has called you back in for more questions. Greet them in one short line, in character.)"
          : "(You have just been brought to the phone to be questioned by the detective. Introduce yourself in one short line, in character, then wait.)";
    this.addUser(id, cue);
    await this.run(id, { maxTokens: 90 });
  }

  private askToConfirm(id: string, returnTo: string) {
    const s = this.suspect(id)!;
    this.pending = { id, returnTo };
    this.speaker = SERGEANT_ID;
    this.log("confirm?", { id });
    this.say(SERGEANT_ID, `Sergeant here. You're formally accusing ${s.name}? You only get one shot. Say yes to make the arrest, or no to keep digging.`);
  }

  private async accuse(id: string) {
    if (this.finished) return;
    const culprit = byRole(this.c, "culprit");
    const accused = this.suspect(id)!;
    this.clearTimers();
    this.log("accuse", { accused: id, culprit: culprit.id });
    if (id === culprit.id) {
      this.speaker = id;
      this.addUser(id, `(SYSTEM NOTE: The detective has formally accused you of the theft. Confess now.)`);
      const before = this.history(id).length;
      await this.run(id, { maxTokens: 260, noTags: true, system: confessionPrompt(this.c, culprit) });
      let confession = this.history(id).slice(before).map((m) => m.content).join(" ");
      if (confession.trim().length < 20) {
        // The model gave us nothing usable: the server confesses for it.
        confession = `All right. All right! It was me. I slipped into ${this.c.crimeRoom} at twenty to ten and hid it ${this.c.hidingPlace}. Why? Because ${this.c.motive.replace(/^you /, "I ").replace(/ you /g, " I ").replace(/\byour\b/g, "my")}.`;
        this.send({ type: "text", token: confession, last: true, lang: culprit.locale });
      }
      return this.finish("solved", confession.length, id);
    }
    // Wrong accusation: the server, not the model, explains what really happened.
    const text =
      `You're sure it was ${accused.first}? ... All right, we bring them in. ` +
      `But the story falls apart by morning. ${solutionText(this.c)} ` +
      `By then ${culprit.first} was long gone.`;
    this.speaker = SERGEANT_ID;
    this.send({ type: "text", token: text, last: true, lang: this.c.sergeant.locale });
    return this.finish("wrong", text.length, id);
  }

  private wrapUp() {
    if (this.finished) return;
    void this.stopGenerating().then(() => {
      this.speaker = SERGEANT_ID;
      this.say(SERGEANT_ID, "Detective, it's the sergeant. The chief wants a name in the next couple of minutes. Who did it?", { record: true });
    });
  }

  // ---------- silence and the end of the call ----------

  private armNudge(delay = NUDGE_AFTER_MS) {
    this.clearNudge();
    if (this.finished) return;
    this.nudgeTimer = later(() => {
      if (this.finished) return;
      // Still talking (a long reply streamed after the timer was armed)? Count silence from the end of it.
      const left = this.talkUntil + NUDGE_AFTER_MS - this.now();
      if (left > 250) return void this.armNudge(left);
      this.nudges++;
      if (this.nudges >= 3) return void this.finish("hangup", 0);
      const line =
        this.nudges === 1
          ? "Detective? Still with me? Ask me anything, or press star to hear the case again."
          : "Line's gone quiet, detective. Say a name, press a number to call a suspect in, or hash for a hint.";
      this.send({ type: "text", token: line, last: true, lang: this.langFor(this.speaker) });
      this.armNudge();
    }, delay);
  }

  private clearNudge() {
    if (this.nudgeTimer) clearTimeout(this.nudgeTimer);
    this.nudgeTimer = null;
  }

  private clearTimers() {
    this.clearNudge();
    if (this.wrapTimer) clearTimeout(this.wrapTimer);
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.wrapTimer = this.stopTimer = null;
  }

  // Ends the relay session once the last line has had time to play. The closing
  // words go in handoffData; the action URL speaks them with <Say>, then hangs up.
  async finish(kind: Outcome["outcome"], pendingChars = 0, accused?: string) {
    if (this.finished) return;
    this.finished = true;
    this.clearTimers();
    const minutes = Math.max(1, Math.round((this.now() - this.startedAt) / 60_000));
    const culprit = byRole(this.c, "culprit");
    const closing =
      kind === "solved"
        ? `Case closed, detective. ${minutes} minute${minutes === 1 ? "" : "s"}, start to finish. That was case number ${this.c.number}. Call back any time; there's always another one.`
        : kind === "wrong"
          ? `Tough night, detective. That was case number ${this.c.number}. Call back and we'll find you a fresh one.`
          : kind === "timeout"
            ? `We're out of time, detective. For the record, it was ${culprit.name}. ${solutionText(this.c)} Call back for a fresh case.`
            : `Night desk signing off. Call back any time, detective.`;
    const outcome: Outcome = {
      outcome: kind,
      caseNumber: this.c.number,
      accused,
      culprit: culprit.id,
      seconds: Math.round((this.now() - this.startedAt) / 1000),
      closing,
      sergeantVoice: this.c.sergeant.voice,
    };
    this.log("finish", { ...outcome, closing: undefined });
    // About 15 characters of speech per second, plus a small cushion.
    const waitMs = Math.min(40_000, Math.round((pendingChars / 15) * 1000) + 1200);
    await (this.env.sleep ?? sleep)(waitMs);
    this.send({ type: "end", handoffData: JSON.stringify(outcome) });
  }

  dispose() {
    this.finished = true;
    this.clearTimers();
    this.gen?.abort();
  }
}

// Timers that never keep a Node process alive on their own (no-op on Workers).
function later(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
  const t = setTimeout(fn, ms);
  (t as unknown as { unref?: () => void }).unref?.();
  return t;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}
