// Streaming from the Anthropic Messages API, plus a parser that splits the
// stream into speakable text and control tags while tokens are still arriving.

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface Tag {
  name: string; // "switch" | "accuse" | "end"
  attrs: Record<string, string>;
}

export type Piece = { text: string } | { tag: Tag };

// Incremental parser. Feed raw model tokens, get back text to speak and tags.
// Drops stage directions written as *sighs* or [sighs], which a TTS voice would
// otherwise read out.
export class SpeechParser {
  private buf = "";
  private mode: "text" | "tag" | "star" | "bracket" = "text";

  push(chunk: string): Piece[] {
    const out: Piece[] = [];
    let text = "";
    const flushText = () => {
      if (text) out.push({ text });
      text = "";
    };
    for (const ch of chunk) {
      if (this.mode === "text") {
        if (ch === "<") {
          flushText();
          this.mode = "tag";
          this.buf = "<";
        } else if (ch === "*") {
          this.mode = "star";
          this.buf = "";
        } else if (ch === "[") {
          this.mode = "bracket";
          this.buf = "";
        } else {
          text += ch;
        }
      } else if (this.mode === "tag") {
        this.buf += ch;
        if (ch === ">") {
          const tag = parseTag(this.buf);
          if (tag) out.push({ tag });
          this.mode = "text";
          this.buf = "";
        } else if (this.buf.length > 80) {
          // Not a tag after all: speak it.
          text += this.buf.replace(/</g, "");
          this.mode = "text";
          this.buf = "";
        }
      } else {
        const close = this.mode === "star" ? "*" : "]";
        if (ch === "<") {
          // A control tag always wins over an unclosed aside.
          flushText();
          this.mode = "tag";
          this.buf = "<";
        } else if (ch === close) {
          // *really* is emphasis and is spoken; *sighs heavily* is an action and is dropped.
          if (this.mode === "star" && keepEmphasis(this.buf)) text += this.buf;
          this.mode = "text";
          this.buf = "";
        } else if (this.buf.length > 120) {
          // Too long to be a stage direction: it was ordinary speech after all.
          text += this.buf + ch;
          this.mode = "text";
          this.buf = "";
        } else {
          this.buf += ch;
        }
      }
    }
    flushText();
    return out;
  }

  // End of stream: anything left in a half-open tag is dropped.
  end(): Piece[] {
    this.buf = "";
    this.mode = "text";
    return [];
  }
}

const ACTION = /^(sigh|laugh|pause|cough|groan|gasp|chuckl|scoff|clear|whisper|mutter|sniff|snort|slam|lean|look|glanc|shrug|nod|smil|frown|wring|tap|hum|rub|wave|point|stare|blink|wince|grin|snap|mumbl|roll|sit|stand|step|turn|exhal|inhal|beat|long)/i;

function keepEmphasis(inner: string): boolean {
  const t = inner.trim();
  return t.length > 0 && t.split(/\s+/).length <= 2 && !ACTION.test(t);
}

export function parseTag(raw: string): Tag | null {
  const m = /^<\s*([a-z]+)((?:\s+[a-z]+\s*=\s*"[^"]*")*)\s*\/?\s*>$/i.exec(raw.trim());
  if (!m) return null;
  const attrs: Record<string, string> = {};
  const re = /([a-z]+)\s*=\s*"([^"]*)"/gi;
  let a: RegExpExecArray | null;
  while ((a = re.exec(m[2]))) attrs[a[1].toLowerCase()] = a[2].trim().toLowerCase();
  const name = m[1].toLowerCase();
  if (!["switch", "accuse", "end"].includes(name)) return null;
  return { name, attrs };
}

export interface StreamOptions {
  apiKey: string;
  model: string;
  system: string;
  messages: ChatMessage[];
  maxTokens?: number;
  signal?: AbortSignal;
}

// Yields text deltas as they arrive.
export async function* streamClaude(o: StreamOptions): AsyncGenerator<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal: o.signal,
    headers: {
      "x-api-key": o.apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: o.model,
      max_tokens: o.maxTokens ?? 200,
      stream: true,
      // Phone replies must start fast and must not spend the token budget thinking.
      thinking: { type: "disabled" },
      system: o.system,
      messages: o.messages,
    }),
  });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(`anthropic ${res.status}: ${detail.slice(0, 200)}`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    pending += value;
    let nl: number;
    while ((nl = pending.indexOf("\n")) >= 0) {
      const line = pending.slice(0, nl).trim();
      pending = pending.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      let ev: any;
      try {
        ev = JSON.parse(line.slice(5));
      } catch {
        continue;
      }
      if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") yield ev.delta.text as string;
      else if (ev.type === "error") throw new Error(`anthropic stream: ${ev.error?.message ?? "error"}`);
    }
  }
}

// Make the stored history match what the caller actually heard before cutting in.
export function truncateAtInterrupt(history: ChatMessage[], heard: string): boolean {
  const probe = heard.trim();
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role !== "assistant") continue;
    if (!probe) {
      m.content = "...";
      return true;
    }
    const at = m.content.indexOf(probe);
    if (at >= 0) {
      m.content = m.content.slice(0, at + probe.length) + "...";
      return true;
    }
    // TTS text can differ slightly from what we stored (spacing, punctuation).
    // Fall back to keeping the same number of words.
    const words = probe.split(/\s+/).length;
    m.content = m.content.split(/\s+/).slice(0, words).join(" ") + "...";
    return true;
  }
  return false;
}
