// End-to-end check against `wrangler dev`: plays Twilio's part of a call.
// Signs the webhook like Twilio, fetches the TwiML, opens the relay WebSocket,
// then speaks a few lines and prints what comes back.
//   node tools/localcall.ts [base=http://127.0.0.1:8787]
import { expectedSignature } from "../src/twilio.ts";

const base = process.argv[2] ?? "http://127.0.0.1:8787";
const token = process.env.TWILIO_AUTH_TOKEN ?? "localtesttoken";
const host = new URL(base).host;
const callSid = "CA" + Math.random().toString(16).slice(2).padEnd(32, "0");

const params = { CallSid: callSid, From: "+15550100199", To: "+15550100100", AccountSid: "ACtest" };
const sig = await expectedSignature(token, `https://${host}/voice`, params);
const twiml = await (await fetch(`${base}/voice`, { method: "POST", headers: { "x-twilio-signature": sig, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params) })).text();
console.log("TwiML:", twiml.slice(0, 400).replace(/\s+/g, " "), "…");
const wss = /url="([^"]+)"/.exec(twiml)![1].replace(/&amp;/g, "&");
const local = wss.replace(`wss://${host}`, base.replace("http", "ws"));
const wsSig = await expectedSignature(token, wss, {});

const ws = new WebSocket(local, { headers: { "x-twilio-signature": wsSig } } as any);
const turns = ["Hi sergeant. Put the first suspect on.", "Where were you between half past nine and ten?", "Did anything unusual happen there?"];
let buf = "";
let lang = "";
ws.onopen = () => ws.send(JSON.stringify({ type: "setup", callSid, from: params.From, customParameters: {} }));
ws.onmessage = (ev) => {
  const m = JSON.parse(String(ev.data));
  if (m.type === "text") {
    if (m.lang) lang = m.lang;
    buf += m.token;
    if (m.last) {
      console.log(`[${lang}] ${buf.trim()}`);
      buf = "";
      const next = turns.shift();
      if (next) {
        console.log(`> ${next}`);
        setTimeout(() => ws.send(JSON.stringify({ type: "prompt", voicePrompt: next, last: true })), 300);
      } else ws.close();
    }
  } else console.log("<", JSON.stringify(m).slice(0, 200));
};
ws.onerror = (e: any) => console.log("ws error", e.message ?? e);
ws.onclose = (e) => console.log("closed", e.code);
// The greeting is spoken by TwiML (welcomeGreeting), so kick off the first turn now.
setTimeout(() => {
  const first = turns.shift()!;
  console.log(`> ${first}`);
  ws.send(JSON.stringify({ type: "prompt", voicePrompt: first, last: true }));
}, 800);
