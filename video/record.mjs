// Records the demo: a real browser call to the live Alibi Line, with a scripted detective.
//   OPENAI_API_KEY=… node video/record.mjs
// - wrangler tail streams the Worker's logs; the "setup" log gives the case seed, so the
//   detective's lines are written for the case actually dealt (names, rooms, who lies).
// - The detective's voice (OpenAI TTS) is fed in as the microphone through WebAudio; the
//   detective waits for the line to go quiet before speaking, like a person would.
// - Both sides of the call are recorded in the page (MediaRecorder) -> video/raw/call.webm.
// - The screen is recorded by Playwright -> video/raw/*.webm; marks -> video/marks.json.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "video", "raw");
fs.mkdirSync(OUT, { recursive: true });
const require = createRequire("/Users/swapnajitpatra/Documents/Experiment/shadowplay/");
const { chromium } = require("playwright-core");
const { generateCase, byRole, hashString } = await import(path.join(ROOT, "src", "case.ts"));
const KEY = process.env.OPENAI_API_KEY;
if (!KEY) throw new Error("OPENAI_API_KEY missing");
const SITE = "https://alibi-line.alibi-line.workers.dev/";
const W = 1440, H = 900;

// ---- Worker logs --------------------------------------------------------------------
const events = [];
const listeners = new Set();
const tail = spawn(path.join(ROOT, "node_modules", ".bin", "wrangler"), ["tail", "--format", "pretty"], { cwd: ROOT });
let tailReady;
const tailUp = new Promise((r) => (tailReady = r));
let buf = "";
tail.stdout.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (line.includes("waiting for logs")) tailReady();
    const m = line.match(/\(log\) (\{.*\})\s*$/);
    if (!m) continue;
    try { const e = JSON.parse(m[1]); e.at = Date.now(); events.push(e); for (const f of listeners) f(e); } catch {}
  }
});
const nextEvent = (pred, ms = 60000) => new Promise((res, rej) => {
  const hit = events.find(pred); if (hit) return res(hit);
  const t = setTimeout(() => { listeners.delete(f); rej(new Error("timeout waiting for event")); }, ms);
  const f = (e) => { if (pred(e)) { clearTimeout(t); listeners.delete(f); res(e); } };
  listeners.add(f);
});

// ---- Detective voice ----------------------------------------------------------------
async function tts(text) {
  const r = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST", headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: "ash", input: text, response_format: "wav",
      instructions: "A sharp, curious detective on a phone call. Brisk, dry, natural American speech. Say each line in one continuous breath with no pauses. Not theatrical." }),
  });
  if (!r.ok) throw new Error("tts " + r.status + " " + (await r.text()).slice(0, 200));
  return Buffer.from(await r.arrayBuffer()).toString("base64");
}

// ---- Browser ------------------------------------------------------------------------
const exe = process.env.HOME + "/Library/Caches/ms-playwright/chromium-1248/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const browser = await chromium.launch({
  executablePath: fs.existsSync(exe) ? exe : undefined, headless: true,
  args: ["--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream"],
});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: OUT, size: { width: W, height: H } } });
await ctx.addInitScript(() => {
  // Fake cursor with a click ripple.
  addEventListener("DOMContentLoaded", () => {
    const c = document.createElement("div");
    c.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M4 2l15 11-6.5 1.2L16 21l-3 1.4-3.6-6.8L4 20z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", zIndex: 2147483647, pointerEvents: "none", transform: "translate(-200px,-200px)" });
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.transform = `translate(${e.clientX - 4}px,${e.clientY - 2}px)`; }, true);
    addEventListener("mousedown", (e) => {
      const r = document.createElement("div");
      Object.assign(r.style, { position: "fixed", left: e.clientX - 18 + "px", top: e.clientY - 18 + "px", width: "36px", height: "36px", borderRadius: "50%", border: "3px solid #E4572E", zIndex: 2147483646, pointerEvents: "none", transition: "transform .45s ease-out, opacity .45s ease-out" });
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = "scale(1.8)"; r.style.opacity = "0"; });
      setTimeout(() => r.remove(), 600);
    }, true);
  });

  // Audio plumbing: a WebAudio "microphone", the remote side tapped from WebRTC, one recording of both.
  let ac, mic, mix, an, rec, chunks = [];
  const ensure = () => {
    if (ac) return;
    ac = new AudioContext({ sampleRate: 48000 });
    mic = ac.createMediaStreamDestination();
    mix = ac.createMediaStreamDestination();
    an = ac.createAnalyser(); an.fftSize = 2048;
    // A real phone line is never digitally silent: a faint room-noise floor keeps the uplink awake
    // so the first syllable of each line isn't clipped. It goes to the mic only, not the recording.
    const nb = ac.createBuffer(1, 48000 * 2, 48000), nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const ns = ac.createBufferSource(), ng = ac.createGain(); ns.buffer = nb; ns.loop = true; ng.gain.value = 0.004;
    ns.connect(ng); ng.connect(mic); ns.start();
    ac.resume();
  };
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (!c || !c.audio) return gum(c);
    ensure();
    return new MediaStream(mic.stream.getAudioTracks().map((t) => t.clone()));
  };
  const PC = window.RTCPeerConnection;
  function Patched(...a) {
    const pc = new PC(...a);
    pc.addEventListener("track", (e) => {
      if (e.track.kind !== "audio") return;
      ensure();
      const s = e.streams[0] || new MediaStream([e.track]);
      const el = new Audio(); el.srcObject = s; el.muted = true; el.play().catch(() => {});
      const src = ac.createMediaStreamSource(s); src.connect(an); src.connect(mix);
    });
    return pc;
  }
  Patched.prototype = PC.prototype;
  Object.setPrototypeOf(Patched, PC);
  window.RTCPeerConnection = Patched;

  window.__level = () => {
    if (!an) return 0;
    const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d);
    let s = 0; for (const x of d) s += x * x; return Math.sqrt(s / d.length);
  };
  window.__say = async (b64) => {
    ensure();
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const b = await ac.decodeAudioData(bytes.buffer);
    const s = ac.createBufferSource(); s.buffer = b; s.connect(mic); s.connect(mix); s.start(ac.currentTime + 0.3);
    return new Promise((r) => (s.onended = () => setTimeout(() => r(b.duration), 300)));
  };
  window.__recStart = () => {
    ensure();
    rec = new MediaRecorder(mix.stream, { mimeType: "audio/webm;codecs=opus", audioBitsPerSecond: 128000 });
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.start(1000);
    return Date.now();
  };
  window.__recStop = () => new Promise((res) => {
    rec.onstop = async () => {
      const b = new Blob(chunks, { type: "audio/webm" });
      const bin = new Uint8Array(await b.arrayBuffer());
      let s = ""; for (let i = 0; i < bin.length; i += 0x8000) s += String.fromCharCode(...bin.subarray(i, i + 0x8000));
      res(btoa(s));
    };
    rec.stop();
  });

  // The on-screen log panel: what the Worker is doing, live.
  window.__panel = () => {
    if (document.getElementById("deskLog")) return;
    const p = document.createElement("aside");
    p.id = "deskLog";
    p.innerHTML = '<p class="dl-tab">Night desk log · live from the Worker</p><ol></ol>';
    const css = document.createElement("style");
    css.textContent = `
      #deskLog { position: fixed; top: 96px; right: 40px; width: 560px; max-height: 760px; z-index: 50; background: #fffdf6;
        border: 2.5px solid #15171a; border-radius: 4px 16px 16px 16px; box-shadow: 6px 6px 0 #15171a; padding: 18px 20px 12px;
        font: 15px/1.45 "Courier Prime", monospace; color: #15171a; overflow: hidden; opacity: 0; transform: translateY(12px);
        transition: opacity .4s, transform .4s; }
      #deskLog.on { opacity: 1; transform: none; }
      #deskLog .dl-tab { position: absolute; top: -32px; left: -2.5px; margin: 0; height: 32px; padding: 0 14px; display: flex; align-items: center;
        background: #15171a; color: #ffd54a; border-radius: 10px 10px 0 0; font: 700 13px/1 "Courier Prime", monospace; letter-spacing: 1px; text-transform: uppercase; }
      #deskLog ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
      #deskLog li { padding: 8px 10px; border-radius: 10px; border: 2px solid #15171a; background: #f4eed8; animation: dlIn .35s ease-out; }
      #deskLog li b { display: block; font: 700 12px/1.2 "Courier Prime", monospace; letter-spacing: 1px; text-transform: uppercase; margin-bottom: 3px; }
      #deskLog li.you { background: #fff3c4; margin-left: 60px; }
      #deskLog li.npc { background: #ddf4ec; margin-right: 30px; }
      #deskLog li.sys { background: transparent; border-style: dashed; color: #4d4a42; font-size: 13px; padding: 5px 10px; }
      #deskLog li.cut { background: #fde2dc; border-color: #e4572e; color: #8a2a14; font-size: 13px; }
      @keyframes dlIn { from { opacity: 0; transform: translateY(8px); } }`;
    document.head.appendChild(css);
    document.body.appendChild(p);
    requestAnimationFrame(() => p.classList.add("on"));
  };
  window.__log = (cls, who, text) => {
    const ol = document.querySelector("#deskLog ol"); if (!ol) return;
    const li = document.createElement("li"); li.className = cls;
    li.innerHTML = (who ? `<b></b>` : "") + `<span></span>`;
    if (who) li.querySelector("b").textContent = who;
    li.querySelector("span").textContent = text;
    ol.appendChild(li);
    while (ol.scrollHeight > 690 && ol.children.length > 1) ol.firstElementChild.remove();
  };
});

const page = await ctx.newPage();
const t0 = Date.now();
const marks = {};
const mark = (k) => { marks[k] = (Date.now() - t0) / 1000; console.log(k, marks[k]); };
const sleep = (ms) => page.waitForTimeout(ms);
async function glide(target, ms = 1600) {
  await page.evaluate(async ([target, ms]) => {
    document.documentElement.style.scrollBehavior = "auto";
    const el = typeof target === "string" ? document.querySelector(target) : null;
    const to = el ? el.getBoundingClientRect().top + scrollY - 76 : target;
    const from = scrollY, start = performance.now();
    await new Promise((done) => { const step = (n) => { const k = Math.min(1, (n - start) / ms); const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; scrollTo(0, from + (to - from) * e); k < 1 ? requestAnimationFrame(step) : done(); }; requestAnimationFrame(step); });
  }, [target, ms]);
}
async function cursorClick(loc) {
  const b = await loc.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 14 });
  await sleep(300); await loc.click();
}

// Waits until the other side has spoken and then gone quiet for `quiet` ms.
async function waitTurn({ quiet = 1300, max = 40000, cutAfter = 0, noReply = 0 } = {}) {
  const start = Date.now(); let spoke = 0, lastLoud = 0;
  while (Date.now() - start < max) {
    const lv = await page.evaluate(() => window.__level());
    const now = Date.now();
    if (lv > 0.012) { if (!spoke) spoke = now; lastLoud = now; }
    if (spoke && cutAfter && now - spoke > cutAfter) return "cut";
    if (spoke && now - lastLoud > quiet) return "done";
    if (!spoke && noReply && now - start > noReply) return "noreply";
    await new Promise((r) => setTimeout(r, 80));
  }
  return "timeout";
}

// ---- The take -------------------------------------------------------------------------
await tailUp;
await page.goto(SITE, { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.evaluate(() => { const D = window.Twilio.Device; const orig = D.prototype.connect; D.prototype.connect = async function (...a) { const call = await orig.apply(this, a); window.__call = call; return call; }; });
await sleep(600); await page.mouse.move(1000, 560, { steps: 8 }); mark("hero");
await sleep(5200);
await glide("#play", 1800); mark("play"); await sleep(5200);
await glide("#scenes", 1800); mark("scenes"); await sleep(4200);
await glide(0, 1600); mark("top"); await sleep(1200);

const recT0 = await page.evaluate(() => window.__recStart());
marks.recStart = (recT0 - t0) / 1000;
await cursorClick(page.locator("#dial")); mark("dial");
await page.waitForFunction(() => window.__call && window.__call.parameters && window.__call.parameters.CallSid, null, { timeout: 30000 });
const callSid = await page.evaluate(() => window.__call.parameters.CallSid);
const seed = hashString(callSid) || 1;
const c = generateCase(seed);
const culprit = byRole(c, "culprit"), witness = byRole(c, "witness");
console.log("case", seed, c.setting.name, "culprit", culprit.name, "witness", witness.name, "room", c.claimedRoom);
mark("connected");

const script = [
  { key: culprit.digit },
  { text: `Where were you at nine thirty?` },
  { text: `Did anything strange happen in ${c.claimedRoom}?` },
  { text: `Put ${witness.first} on please.` },
  { text: `Where were you at nine thirty?` },
  { text: `Did anything strange happen in ${c.claimedRoom}?` },
  { text: `I accuse ${culprit.name}.` },
  { text: `Yes.` },
];
const clips = await Promise.all(script.map((l) => (l.text ? tts(l.text) : null)));
const said = [];

// The sergeant's briefing first.
await waitTurn({ quiet: 1500, max: 60000 });
for (let i = 0; i < script.length; i++) {
  const l = script[i];
  mark("line" + i);
  const at = (Date.now() - recT0) / 1000;
  if (l.key) {
    await cursorClick(page.locator("#keys").getByRole("button", { name: l.key, exact: true }));
    said.push({ at, key: l.key, dur: 0.3 });
  } else {
    const dur = await page.evaluate((b) => window.__say(b), clips[i]);
    said.push({ at, text: l.text, dur });
  }
  let r = await waitTurn({ quiet: 2000, max: 30000, noReply: 7000 });
  if (r === "noreply" && l.text) {
    console.log("no reply, repeating", i);
    const at2 = (Date.now() - recT0) / 1000;
    const dur2 = await page.evaluate((b) => window.__say(b), clips[i]);
    said.push({ at: at2, text: l.text, dur: dur2 });
    r = await waitTurn({ quiet: 2000, max: 30000 });
  }
  console.log("turn", i, r);
}
// Let the confession and the sign-off play out until the call ends.
await page.waitForFunction(() => /Call ended|cancelled|error/i.test(document.getElementById("status")?.textContent || ""), null, { timeout: 90000 }).catch(() => console.log("call did not end by itself"));
mark("ended");
await sleep(1500);
const b64 = await page.evaluate(() => window.__recStop());
fs.writeFileSync(path.join(OUT, "call.webm"), Buffer.from(b64, "base64"));

// Outro: what's inside.
await glide("#inside", 2000); mark("inside"); await sleep(9000);
await glide("#keys", 1600); mark("keys"); await sleep(5000);
await glide(0, 1800); mark("end"); await sleep(6000);

fs.writeFileSync(path.join(ROOT, "video", "marks.json"), JSON.stringify({ marks, seed, callSid, said, culprit: culprit.id, script: script.map((s) => s.text), events: events.map((e) => ({ ...e, t: (e.at - t0) / 1000 })) }, null, 1));
await new Promise((r) => setTimeout(r, 8000)); // late call logs
fs.writeFileSync(path.join(ROOT, "video", "events.json"), JSON.stringify(events, null, 1));
const v = page.video(); await ctx.close(); await browser.close(); tail.kill();
console.log("video", await v.path());
