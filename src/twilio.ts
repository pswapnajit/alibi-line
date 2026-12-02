// Twilio request signatures, TwiML, and Voice SDK access tokens (Web Crypto only).

import { hints, voiceName, type Case } from "./case.ts";
import { welcomeGreeting } from "./prompt.ts";

const enc = new TextEncoder();

async function hmac(alg: "SHA-1" | "SHA-256", key: string, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: alg }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function b64url(bytes: Uint8Array | string): string {
  const raw = typeof bytes === "string" ? btoa(unescape(encodeURIComponent(bytes))) : b64(bytes);
  return raw.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Twilio's scheme: base64(HMAC-SHA1(authToken, url + each POST param name+value, sorted by name)).
export async function expectedSignature(authToken: string, url: string, params: Record<string, string> = {}): Promise<string> {
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join("");
  return b64(await hmac("SHA-1", authToken, data));
}

export async function validSignature(
  authToken: string,
  signature: string | null,
  urls: string[],
  params: Record<string, string> = {},
): Promise<boolean> {
  if (!signature || !authToken) return false;
  for (const url of urls) {
    if (safeEqual(await expectedSignature(authToken, url, params), signature)) return true;
  }
  return false;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// One <Language> per speaker: the sergeant on en-US, each suspect on its own
// English locale and voice. A reply tagged with a suspect's locale is spoken in
// that suspect's voice, while speech recognition stays on en-US.
export function conversationRelayTwiml(c: Case, wsUrl: string, actionUrl: string): string {
  const langs = c.suspects
    .map((s) => `      <Language code="${s.locale}" ttsProvider="Google" voice="${voiceName(s.locale, s.voice)}"/>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect action="${esc(actionUrl)}">
    <ConversationRelay url="${esc(wsUrl)}"
      welcomeGreeting="${esc(welcomeGreeting(c))}"
      welcomeGreetingInterruptible="any"
      language="en-US"
      ttsProvider="Google"
      voice="${voiceName("en-US", c.sergeant.voice)}"
      transcriptionProvider="Deepgram"
      speechModel="nova-3-general"
      interruptible="any"
      interruptSensitivity="medium"
      dtmfDetection="true"
      hints="${esc(hints(c))}">
${langs}
    </ConversationRelay>
  </Connect>
</Response>`;
}

export function sayAndHangup(text: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Google.en-US-Chirp3-HD-Charon">${esc(text)}</Say>
  <Hangup/>
</Response>`;
}

// Access token for the browser phone (Twilio Voice JavaScript SDK).
export async function voiceAccessToken(o: {
  accountSid: string;
  apiKeySid: string;
  apiKeySecret: string;
  appSid: string;
  identity: string;
  ttlSeconds?: number;
}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { typ: "JWT", alg: "HS256", cty: "twilio-fpa;v=1" };
  const payload = {
    jti: `${o.apiKeySid}-${now}`,
    iss: o.apiKeySid,
    sub: o.accountSid,
    iat: now,
    nbf: now,
    exp: now + (o.ttlSeconds ?? 600),
    grants: { identity: o.identity, voice: { outgoing: { application_sid: o.appSid } } },
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  return `${unsigned}.${b64url(await hmac("SHA-256", o.apiKeySecret, unsigned))}`;
}
