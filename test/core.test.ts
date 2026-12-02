import { test } from "node:test";
import assert from "node:assert/strict";
import { byRole, generateCase, hashString, SETTINGS } from "../src/case.ts";
import { SpeechParser, parseTag, truncateAtInterrupt, type ChatMessage } from "../src/llm.ts";
import { suspectPrompt, sergeantPrompt } from "../src/prompt.ts";
import { conversationRelayTwiml, expectedSignature, validSignature, voiceAccessToken } from "../src/twilio.ts";

test("every case is well-formed and fair", () => {
  for (let seed = 1; seed <= 2000; seed++) {
    const c = generateCase(seed);
    assert.equal(c.suspects.length, 3);
    assert.deepEqual(c.suspects.map((s) => s.role).sort(), ["culprit", "third", "witness"]);
    assert.equal(new Set(c.suspects.map((s) => s.id)).size, 3, "unique ids");
    assert.equal(new Set(c.suspects.map((s) => s.locale)).size, 3, "one voice locale per suspect");
    const voices = [c.sergeant.voice, ...c.suspects.map((s) => s.voice)];
    assert.equal(new Set(voices).size, 4, "four distinct voices");
    assert.notEqual(c.claimedRoom, c.thirdRoom);
    assert.notEqual(c.claimedRoom, c.crimeRoom);
    assert.deepEqual(c.suspects.map((s) => s.digit), ["1", "2", "3"]);
    for (const s of c.suspects) if (s.role !== "culprit") assert.ok(c.secrets[s.id]);
  }
});

test("seeds spread over every setting and every culprit slot", () => {
  const settings = new Set<string>();
  const slots = new Set<number>();
  for (let seed = 1; seed <= 300; seed++) {
    const c = generateCase(hashString(`CA${seed}`));
    settings.add(c.setting.key);
    slots.add(c.suspects.findIndex((s) => s.role === "culprit"));
  }
  assert.equal(settings.size, SETTINGS.length);
  assert.equal(slots.size, 3);
});

test("the culprit's prompt never contains the blackout; the witness's does", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const c = generateCase(seed);
    const culprit = suspectPrompt(c, byRole(c, "culprit"));
    const witness = suspectPrompt(c, byRole(c, "witness"));
    const third = suspectPrompt(c, byRole(c, "third"));
    assert.ok(!/fuse|dark|blackout/i.test(culprit), "culprit must not know about the blackout");
    assert.ok(/fuse blew/.test(witness));
    assert.ok(!/fuse|blackout/i.test(third));
    // Innocents are never told who did it.
    for (const p of [witness, third, sergeantPrompt(c)]) assert.ok(!/you stole|took it/i.test(p));
    assert.ok(!/hid it|motive/i.test(sergeantPrompt(c)));
  }
});

test("parser streams text, drops stage directions, and extracts tags split across chunks", () => {
  const p = new SpeechParser();
  const chunks = ["Fine, *sighs* I'll ", "get her. [pause] One mo", "ment. <swi", 'tch to="', 'mira"/>', " ignored"];
  const out = chunks.flatMap((c) => p.push(c));
  const text = out.filter((x) => "text" in x).map((x: any) => x.text).join("");
  const tags = out.filter((x) => "tag" in x).map((x: any) => x.tag);
  assert.equal(text.replace(/\s+/g, " ").trim(), "Fine, I'll get her. One moment. ignored");
  assert.deepEqual(tags, [{ name: "switch", attrs: { to: "mira" } }]);
});

test("emphasis is spoken, actions are dropped, and a tag inside an unclosed aside still works", () => {
  const p = new SpeechParser();
  const out = p.push('I *really* did not. *sighs heavily* [beat] Fine. *rolls eyes <switch to="sergeant"/>');
  const text = out.filter((x) => "text" in x).map((x: any) => x.text).join("");
  assert.equal(text.replace(/\s+/g, " ").trim(), "I really did not. Fine.");
  assert.deepEqual(out.filter((x) => "tag" in x).map((x: any) => x.tag.attrs.to), ["sergeant"]);
});

test("unknown or broken tags are not executed", () => {
  assert.equal(parseTag('<script src="x"/>'), null);
  assert.deepEqual(parseTag("<accuse>"), { name: "accuse", attrs: {} });
  assert.deepEqual(parseTag('<accuse id="Felix"/>'), { name: "accuse", attrs: { id: "felix" } });
  assert.deepEqual(parseTag("<end/>"), { name: "end", attrs: {} });
  const p = new SpeechParser();
  const out = p.push("five < six and " + "x".repeat(90));
  assert.ok(out.every((x) => "text" in x));
});

test("interrupt truncates the stored reply to what the caller heard", () => {
  const h: ChatMessage[] = [
    { role: "user", content: "Where were you?" },
    { role: "assistant", content: "I was in the library all evening, reading, and nobody came in." },
  ];
  truncateAtInterrupt(h, "I was in the library all");
  assert.equal(h[1].content, "I was in the library all...");
});

test("Twilio signature matches Twilio's documented example", async () => {
  // Example from https://www.twilio.com/docs/usage/security
  const token = "12345";
  const url = "https://mycompany.com/myapp.php?foo=1&bar=2";
  const params = { CallSid: "CA1234567890ABCDE", Caller: "+12349013030", Digits: "1234", From: "+12349013030", To: "+18005551212" };
  assert.equal(await expectedSignature(token, url, params), "0/KCTR6DLpKmkAf8muzZqo1nDgQ=");
  assert.equal(await validSignature(token, "0/KCTR6DLpKmkAf8muzZqo1nDgQ=", ["https://other", url], params), true);
  assert.equal(await validSignature(token, "nope", [url], params), false);
  assert.equal(await validSignature("", "0/KCTR6DLpKmkAf8muzZqo1nDgQ=", [url], params), false);
});

test("TwiML declares one voice per speaker and escapes text", () => {
  const c = generateCase(42);
  const xml = conversationRelayTwiml(c, "wss://x.test/relay?call=CA1&sig=a&b", "https://x.test/done");
  for (const s of c.suspects) assert.ok(xml.includes(`code="${s.locale}"`));
  assert.ok(xml.includes("&amp;b"));
  assert.ok(xml.includes('dtmfDetection="true"'));
  assert.ok(!/welcomeGreeting="[^"]*[<>][^"]*"/.test(xml));
});

test("voice access token is a valid HS256 JWT with the voice grant", async () => {
  const jwt = await voiceAccessToken({ accountSid: "AC1", apiKeySid: "SK1", apiKeySecret: "s3cret", appSid: "AP1", identity: "guest" });
  const [h, p, sig] = jwt.split(".");
  const payload = JSON.parse(Buffer.from(p, "base64url").toString());
  assert.equal(payload.grants.voice.outgoing.application_sid, "AP1");
  assert.equal(payload.iss, "SK1");
  const { createHmac } = await import("node:crypto");
  assert.equal(createHmac("sha256", "s3cret").update(`${h}.${p}`).digest("base64url"), sig);
});
