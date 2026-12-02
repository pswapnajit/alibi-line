// Cloudflare Worker entry point.
//   POST /voice   Twilio voice webhook (phone calls and browser calls) -> TwiML
//   GET  /relay   ConversationRelay WebSocket -> one CallSession Durable Object per call
//   POST /done    <Connect action>: speaks the closing line, hangs up
//   GET  /token   access token for the browser phone on the landing page
//   GET  /config  public settings for the landing page
// Static files (landing page, browser phone) are served from ./public.

import { DurableObject } from "cloudflare:workers";
import { generateCase, hashString } from "./case.ts";
import { Session, type Outcome } from "./session.ts";
import { conversationRelayTwiml, sayAndHangup, validSignature, voiceAccessToken } from "./twilio.ts";

export interface Env {
  CALLS: DurableObjectNamespace<CallSession>;
  LEDGER: DurableObjectNamespace<Ledger>;
  ASSETS: Fetcher;
  ANTHROPIC_API_KEY: string;
  MODEL: string;
  TWILIO_ACCOUNT_SID: string;
  TWILIO_AUTH_TOKEN: string;
  TWILIO_API_KEY_SID?: string;
  TWILIO_API_KEY_SECRET?: string;
  TWILIO_TWIML_APP_SID?: string;
  PHONE_NUMBER?: string; // shown on the landing page, e.g. "+1 555 010 0199"
  CALLS_PER_CALLER_PER_DAY?: string;
  CALLS_PER_DAY?: string;
  ALLOW_UNSIGNED?: string; // "1" only for local development
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const xml = (body: string) => new Response(body, { headers: { "content-type": "text/xml" } });

function log(event: string, data: Record<string, unknown> = {}) {
  console.log(JSON.stringify({ event, ...data }));
}

// Twilio signs the exact public URL. Behind Cloudflare the scheme is https/wss.
function publicUrls(req: Request): string[] {
  const u = new URL(req.url);
  const https = `https://${u.host}${u.pathname}${u.search}`;
  const wss = `wss://${u.host}${u.pathname}${u.search}`;
  return [https, wss];
}

async function verified(req: Request, env: Env, params: Record<string, string> = {}): Promise<boolean> {
  if (env.ALLOW_UNSIGNED === "1") return true;
  return validSignature(env.TWILIO_AUTH_TOKEN, req.headers.get("x-twilio-signature"), publicUrls(req), params);
}

async function formParams(req: Request): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const form = await req.formData();
  for (const [k, v] of form.entries()) out[k] = String(v);
  return out;
}

function ledger(env: Env) {
  return env.LEDGER.get(env.LEDGER.idFromName("global"));
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    try {
      if (url.pathname === "/voice" && req.method === "POST") return await voice(req, env, url);
      if (url.pathname === "/relay") return await relay(req, env, url);
      if (url.pathname === "/done" && req.method === "POST") return await done(req, env);
      if (url.pathname === "/token" && req.method === "POST") return await token(req, env);
      if (url.pathname === "/config") return json({ phone: env.PHONE_NUMBER ?? null, browser: Boolean(env.TWILIO_TWIML_APP_SID) });
      if (url.pathname === "/health") return json({ ok: true });
    } catch (e) {
      log("error", { path: url.pathname, error: String(e) });
      if (url.pathname === "/voice") return xml(sayAndHangup("Sorry, the night desk is having trouble with the lines. Please call back in a minute."));
      return json({ error: "internal" }, 500);
    }
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;

async function voice(req: Request, env: Env, url: URL): Promise<Response> {
  const p = await formParams(req);
  if (!(await verified(req, env, p))) return new Response("bad signature", { status: 403 });
  const callSid = p.CallSid ?? crypto.randomUUID();
  const caller = p.From ?? "unknown";

  const perCaller = Number(env.CALLS_PER_CALLER_PER_DAY ?? 8);
  const perDay = Number(env.CALLS_PER_DAY ?? 200);
  const gate = await ledger(env).admit(caller, perCaller, perDay);
  if (!gate.ok) {
    log("rejected", { reason: gate.reason, caller: caller.slice(-4) });
    return xml(sayAndHangup(gate.reason === "caller" ? "You've worked a lot of cases today, detective. The night desk will have a fresh one for you tomorrow." : "Every detective in town is on a case right now. Please call back tomorrow."));
  }

  const seed = hashString(callSid) || 1;
  const c = generateCase(seed);
  const wsUrl = `wss://${url.host}/relay?call=${encodeURIComponent(callSid)}&seed=${seed}`;
  log("call", { call: callSid.slice(-6), from: caller.startsWith("client:") ? "browser" : "phone", setting: c.setting.key });
  return xml(conversationRelayTwiml(c, wsUrl, `https://${url.host}/done`));
}

async function relay(req: Request, env: Env, url: URL): Promise<Response> {
  if (req.headers.get("upgrade")?.toLowerCase() !== "websocket") return new Response("expected websocket", { status: 426 });
  if (!(await verified(req, env))) {
    log("relay_rejected", { reason: "signature" });
    return new Response("bad signature", { status: 403 });
  }
  const call = url.searchParams.get("call") ?? crypto.randomUUID();
  return env.CALLS.get(env.CALLS.idFromName(call)).fetch(req);
}

async function done(req: Request, env: Env): Promise<Response> {
  const p = await formParams(req);
  if (!(await verified(req, env, p))) return new Response("bad signature", { status: 403 });
  let o: Partial<Outcome> = {};
  try {
    o = JSON.parse(p.HandoffData ?? "{}");
  } catch {
    /* no handoff data */
  }
  log("done", { status: p.SessionStatus, outcome: o.outcome, seconds: o.seconds, error: p.ErrorCode });
  if (p.SessionStatus === "completed") return xml(`<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>`);
  if (!o.closing) return xml(sayAndHangup("Sorry, detective, we lost the line. Call back and we'll pick up a fresh case."));
  const voice = `Google.en-US-Chirp3-HD-${o.sergeantVoice ?? "Charon"}`;
  const text = o.closing.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return xml(`<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="${voice}">${text}</Say><Hangup/></Response>`);
}

async function token(req: Request, env: Env): Promise<Response> {
  if (!env.TWILIO_TWIML_APP_SID || !env.TWILIO_API_KEY_SID || !env.TWILIO_API_KEY_SECRET) return json({ error: "browser calling is off" }, 404);
  const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
  const gate = await ledger(env).admit(`ip:${ip}`, Number(env.CALLS_PER_CALLER_PER_DAY ?? 8), Number(env.CALLS_PER_DAY ?? 200), true);
  if (!gate.ok) return json({ error: "Too many calls from here today. Try again tomorrow." }, 429);
  const identity = `guest-${crypto.randomUUID().slice(0, 8)}`;
  const jwt = await voiceAccessToken({
    accountSid: env.TWILIO_ACCOUNT_SID,
    apiKeySid: env.TWILIO_API_KEY_SID,
    apiKeySecret: env.TWILIO_API_KEY_SECRET,
    appSid: env.TWILIO_TWIML_APP_SID,
    identity,
    ttlSeconds: 15 * 60,
  });
  return json({ token: jwt, identity });
}

// One Durable Object per call: holds the WebSocket and the game state.
export class CallSession extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    server.accept();
    const session = new Session(
      {
        apiKey: this.env.ANTHROPIC_API_KEY,
        model: this.env.MODEL || "claude-haiku-5-5",
        log: (event, data) => log(event, data),
      },
      (m) => {
        try {
          server.send(JSON.stringify(m));
        } catch (e) {
          log("send_failed", { error: String(e) });
        }
      },
    );
    server.addEventListener("message", (ev) => {
      session.handle(typeof ev.data === "string" ? ev.data : new TextDecoder().decode(ev.data as ArrayBuffer)).catch((e) => log("handle_error", { error: String(e) }));
    });
    const close = () => session.dispose();
    server.addEventListener("close", close);
    server.addEventListener("error", close);
    return new Response(null, { status: 101, webSocket: client });
  }
}

// Daily counters, so a public phone number can't run up the bill.
export class Ledger extends DurableObject<Env> {
  async admit(key: string, perKey: number, perDay: number, tokenOnly = false): Promise<{ ok: boolean; reason?: "caller" | "global"; count?: number }> {
    const day = new Date().toISOString().slice(0, 10);
    const k = `${day}:${key}`;
    const g = `${day}:${tokenOnly ? "tokens" : "global"}`;
    const [n, total] = await Promise.all([this.ctx.storage.get<number>(k), this.ctx.storage.get<number>(g)]);
    if ((n ?? 0) >= perKey) return { ok: false, reason: "caller" };
    if ((total ?? 0) >= perDay) return { ok: false, reason: "global" };
    await this.ctx.storage.put({ [k]: (n ?? 0) + 1, [g]: (total ?? 0) + 1 });
    // Keep storage small: forget yesterday when a new day starts.
    if (!(await this.ctx.storage.get<boolean>(`swept:${day}`))) {
      const old = await this.ctx.storage.list({ end: day });
      await this.ctx.storage.delete([...old.keys()].filter((x) => !x.startsWith(day)));
      await this.ctx.storage.put(`swept:${day}`, true);
    }
    return { ok: true, count: (n ?? 0) + 1 };
  }
}
