import { test } from "node:test";
import assert from "node:assert/strict";
import { generateCase } from "../src/case.ts";

// Twilio ConversationRelay plays only these Google Chirp 3 HD voices in en-GB / en-AU / en-IN;
// any other name is accepted but comes out as silence.
const SUPPORTED = new Set(["Aoede", "Charon", "Fenrir", "Kore", "Leda", "Orus", "Puck", "Zephyr"]);

test("every character gets a voice Twilio can actually speak", () => {
  for (let seed = 1; seed <= 2000; seed++) {
    const c = generateCase(seed);
    assert.ok(SUPPORTED.has(c.sergeant.voice), `sergeant ${c.sergeant.voice} (seed ${seed})`);
    for (const s of c.suspects) assert.ok(SUPPORTED.has(s.voice), `${s.first} ${s.locale} ${s.voice} (seed ${seed})`);
  }
});
