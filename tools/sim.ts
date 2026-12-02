// Local call simulator: drives a real Session with the real model, no Twilio.
//   node tools/sim.ts [seed]            scripted playthrough that solves the case
//   node tools/sim.ts [seed] --wrong    scripted playthrough with a wrong accusation
//   node tools/sim.ts [seed] --chat     type as the detective (/1 /2 /3 /0 /* /# = keys, /int = interrupt)
// Needs ANTHROPIC_API_KEY in the environment.

import { createInterface } from "node:readline/promises";
import { byRole } from "../src/case.ts";
import { Session, type Outbound } from "../src/session.ts";

const args = process.argv.slice(2);
const seed = Number(args.find((a) => /^\d+$/.test(a)) ?? Math.floor(Math.random() * 1e9));
const mode = args.includes("--chat") ? "chat" : args.includes("--wrong") ? "wrong" : "solve";
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) throw new Error("ANTHROPIC_API_KEY missing");

let line = "";
let lineLang = "";
let turnDone: () => void = () => {};
let ended = false;

function who(lang: string): string {
  if (lang === "en-US") return s.c.sergeant.name.toUpperCase();
  const sus = s.c.suspects.find((x) => x.locale === lang);
  return sus ? `${sus.first.toUpperCase()} (${sus.role})` : lang;
}

const s = new Session(
  {
    apiKey,
    model: process.env.MODEL ?? "claude-haiku-5-5",
    sleep: async () => {},
    log: (ev, d) => {
      if (ev === "first_token") process.stdout.write(`\x1b[2m[${d?.ms} ms]\x1b[0m `);
      if (ev === "llm_error") console.log("\nLLM ERROR", d);
      if (ev === "reply" && process.env.VERBOSE) console.log("\n\x1b[2m[reply]", JSON.stringify(d), "\x1b[0m");
    },
  },
  (m: Outbound) => {
    if (m.type === "text") {
      if (m.lang) lineLang = m.lang;
      if (!line) process.stdout.write(`\x1b[33m${who(lineLang)}:\x1b[0m `);
      line += m.token;
      process.stdout.write(m.token);
      if (m.last) {
        process.stdout.write("\n");
        line = "";
        turnDone();
      }
    } else if (m.type === "end") {
      ended = true;
      const o = JSON.parse(m.handoffData ?? "{}");
      console.log(`\x1b[36mSERGEANT (closing <Say>):\x1b[0m ${o.closing}\n\x1b[2m${JSON.stringify({ ...o, closing: undefined })}\x1b[0m`);
      turnDone();
    }
  },
);

async function detective(text: string) {
  console.log(`\x1b[32mDETECTIVE:\x1b[0m ${text}`);
  await s.handle(JSON.stringify({ type: "prompt", voicePrompt: text, last: true }));
}

await s.handle(JSON.stringify({ type: "setup", callSid: `CAsim${seed}`, customParameters: { seed: String(seed) } }));
const c = s.c;
console.log(`\x1b[2mseed ${seed} | ${c.setting.name} | claimed room: ${c.claimedRoom} | culprit: ${byRole(c, "culprit").name}\x1b[0m`);
console.log(`\x1b[33m${c.sergeant.name.toUpperCase()} (welcome):\x1b[0m ${s["histories"].get("sergeant")[1].content}`);

if (mode === "chat") {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  while (!ended) {
    const t = (await rl.question("> ")).trim();
    if (!t) continue;
    if (/^\/[0-9*#]$/.test(t)) await s.handle(JSON.stringify({ type: "dtmf", digit: t[1] }));
    else if (t === "/int") await s.handle(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "I was", durationUntilInterruptMs: 500 }));
    else if (t === "/quit") break;
    else await detective(t);
  }
  rl.close();
} else {
  const [a, b, d] = c.suspects;
  const culprit = byRole(c, "culprit");
  const witness = byRole(c, "witness");
  const script = [
    `Put me through to ${a.first}.`,
    `Where were you between half past nine and ten?`,
    `Did anything unusual happen while you were there?`,
    `Thanks. Now let me talk to ${b.first}.`,
    `Where were you between half past nine and ten, and did anything odd happen there?`,
    `Okay. Get me ${d.first}.`,
    `Where were you tonight between half past nine and ten? Did you see anyone?`,
    mode === "solve" ? `I'm ready. I accuse ${culprit.name}.` : `I accuse ${witness.name}.`,
    `Yes, I'm sure.`,
  ];
  for (const t of script) {
    if (ended) break;
    await detective(t);
  }
}
s.dispose();
