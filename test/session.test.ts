import { test } from "node:test";
import assert from "node:assert/strict";
import { byRole } from "../src/case.ts";
import { Session, type Outbound, type Outcome } from "../src/session.ts";
import type { StreamOptions } from "../src/llm.ts";

// A fake model: returns scripted replies keyed by a function of the request.
function fakeStream(reply: (o: StreamOptions) => string, delayMs = 0) {
  return async function* (o: StreamOptions) {
    const text = reply(o);
    for (const word of text.split(/(?<= )/)) {
      if (o.signal?.aborted) throw new Error("aborted");
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      yield word;
    }
  };
}

function setup(reply: (o: StreamOptions) => string, delayMs = 0) {
  const sent: Outbound[] = [];
  const s = new Session(
    { apiKey: "k", model: "m", stream: fakeStream(reply, delayMs) as any, sleep: async () => {} },
    (m) => sent.push(m),
  );
  return { s, sent };
}

const lastUser = (o: StreamOptions) => o.messages[o.messages.length - 1].content;

test("a prompt streams a reply in the speaker's voice and closes the turn", async () => {
  const { s, sent } = setup(() => "Evening, detective. Who first?");
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA1", customParameters: { seed: "7" } }));
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "What happened?", last: true }));
  const texts = sent.filter((m) => m.type === "text") as any[];
  assert.equal(texts[0].lang, "en-US");
  assert.equal(texts.map((t) => t.token).join(""), "Evening, detective. Who first?");
  assert.equal(texts[texts.length - 1].last, true);
  s.dispose();
});

test("a switch tag hands the line to the named suspect, in that suspect's voice", async () => {
  let target = "";
  const { s, sent } = setup((o) => {
    if (o.system.includes("night desk sergeant")) return `Putting you through. <switch to="${target}"/>`;
    return "Yes? What is it now?";
  });
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA2", customParameters: { seed: "11" } }));
  const sus = s.c.suspects[1];
  target = sus.id;
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: `Put ${sus.first} on`, last: true }));
  assert.equal(s.speaker, sus.id);
  const langs = (sent.filter((m) => m.type === "text" && (m as any).lang) as any[]).map((m) => m.lang);
  assert.deepEqual(langs, ["en-US", sus.locale]);
  const spoken = sent.map((m: any) => m.token ?? "").join("");
  assert.ok(!spoken.includes("<switch"), "tags are never spoken");
  s.dispose();
});

test("accusing the culprit plays a confession and ends the call as solved", async () => {
  const { s, sent } = setup((o) => (lastUser(o).includes("SYSTEM NOTE") ? "Fine. It was me. I needed the money." : `<accuse id="${culpritId}"/>`));
  let culpritId = "";
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA3", customParameters: { seed: "23" } }));
  culpritId = byRole(s.c, "culprit").id;
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "I accuse them", last: true }));
  assert.ok(!sent.some((m) => m.type === "end"), "nothing happens before the detective confirms");
  assert.match((sent[sent.length - 1] as any).token, /formally accusing/);
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "Yes, arrest her.", last: true }));
  const end = sent.find((m) => m.type === "end") as any;
  assert.ok(end, "session ended");
  const outcome: Outcome = JSON.parse(end.handoffData);
  assert.equal(outcome.outcome, "solved");
  assert.equal(outcome.accused, culpritId);
  assert.ok(sent.some((m: any) => m.type === "text" && m.lang === byRole(s.c, "culprit").locale), "confession in the culprit's voice");
});

test("a wrong accusation is judged by the server, which explains the real answer", async () => {
  let wrongId = "";
  const { s, sent } = setup(() => `<accuse id="${wrongId}"/>`);
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA4", customParameters: { seed: "31" } }));
  wrongId = byRole(s.c, "witness").id;
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "It was the witness", last: true }));
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "yes", last: true }));
  const outcome: Outcome = JSON.parse((sent.find((m) => m.type === "end") as any).handoffData);
  assert.equal(outcome.outcome, "wrong");
  const explanation = (sent.filter((m) => m.type === "text") as any[]).map((m) => m.token).join(" ");
  assert.ok(explanation.includes(byRole(s.c, "culprit").first));
  assert.ok(explanation.includes("fuse blew"));
});

test("an interrupt stops the stream and the character hears that they were cut off", async () => {
  const seen: string[] = [];
  const { s, sent } = setup((o) => {
    seen.push(lastUser(o));
    return "I was in the library the whole evening reading a very long novel about whales and nobody came in at all.";
  }, 5);
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA5", customParameters: { seed: "5" } }));
  const pending = s.handle(JSON.stringify({ type: "prompt", voicePrompt: "Where were you?", last: true }));
  await new Promise((r) => setTimeout(r, 40));
  await s.handle(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "I was in the library", durationUntilInterruptMs: 900 }));
  await pending;
  const before = sent.length;
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "Stop. Who saw you?", last: true }));
  assert.ok(sent.length > before);
  assert.match(seen[1], /cut off mid-sentence/);
  assert.match(seen[1], /I was in the library/);
  s.dispose();
});

test("phone keys: 1 calls in the first suspect, star repeats the case, hash gives hints in order", async () => {
  const { s, sent } = setup(() => "Hello?");
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA6", customParameters: { seed: "9" } }));
  await s.handle(JSON.stringify({ type: "dtmf", digit: "1" }));
  assert.equal(s.speaker, s.c.suspects[0].id);
  await s.handle(JSON.stringify({ type: "dtmf", digit: "*" }));
  assert.ok((sent[sent.length - 1] as any).token.startsWith(`Case ${s.c.number}`));
  await s.handle(JSON.stringify({ type: "dtmf", digit: "#" }));
  await s.handle(JSON.stringify({ type: "dtmf", digit: "#" }));
  assert.match((sent[sent.length - 1] as any).token, /fuse blew/);
  s.dispose();
});

test("a model failure becomes a spoken apology, not a dead line", async () => {
  const sent: Outbound[] = [];
  const s = new Session(
    {
      apiKey: "k",
      model: "m",
      stream: (async function* () {
        throw new Error("503");
      }) as any,
    },
    (m) => sent.push(m),
  );
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA7", customParameters: { seed: "3" } }));
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "Hello?", last: true }));
  assert.match((sent[0] as any).token, /line crackled/);
  assert.equal((sent[0] as any).last, true);
  s.dispose();
});

test("saying no to the sergeant cancels the accusation and returns to the suspect", async () => {
  let target = "";
  const { s, sent } = setup((o) => (lastUser(o).includes("did it") ? `<accuse id="${target}"/>` : "Go on then."));
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA8", customParameters: { seed: "77" } }));
  const sus = s.c.suspects[2];
  target = sus.id;
  await s.handle(JSON.stringify({ type: "dtmf", digit: "3" }));
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: `Maybe ${sus.first} did it`, last: true }));
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "No, wait, not yet.", last: true }));
  assert.equal(s.speaker, sus.id);
  assert.equal(s.pending, null);
  assert.ok(!sent.some((m) => m.type === "end"));
  s.dispose();
});

test("if the model gives an empty confession, the server confesses in the culprit's voice", async () => {
  let culpritId = "";
  const { s, sent } = setup((o) => (lastUser(o).includes("SYSTEM NOTE") ? `<accuse id="${culpritId}"/>` : `<accuse id="${culpritId}"/>`));
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA9", customParameters: { seed: "88" } }));
  culpritId = byRole(s.c, "culprit").id;
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "I accuse you", last: true }));
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "yes", last: true }));
  const confession = (sent.filter((m: any) => m.type === "text" && m.lang === byRole(s.c, "culprit").locale) as any[]).map((m) => m.token).join("");
  assert.match(confession, /It was me/);
  assert.ok(!/\byou\b|\byour\b/.test(confession.split("Why?")[1]), "motive is in the first person");
  assert.equal(JSON.parse((sent.find((m) => m.type === "end") as any).handoffData).outcome, "solved");
});

test("the silence nudge counts from when the last line finishes playing, not from when it was sent", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const long = "I was in the library the whole evening, reading by the fire, and nobody came in or out. ".repeat(4); // ~22 s of speech
  const { s, sent } = setup(() => long);
  await s.handle(JSON.stringify({ type: "setup", callSid: "CA9", customParameters: { seed: "7" } }));
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: "Where were you?", last: true }));
  const nudged = () => sent.some((m) => m.type === "text" && /Still with me/.test((m as any).token));
  t.mock.timers.tick(21_000); // 20 s after the reply was sent, but it is still being spoken
  assert.equal(nudged(), false, "nudged while the character was still talking");
  t.mock.timers.tick(25_000); // ~21 s after the reply finished playing
  assert.equal(nudged(), true, "never nudged after a real silence");
  s.dispose();
});
