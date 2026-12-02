# Alibi Line

**A detective game you play on a phone call.** You call the night desk. A sergeant briefs you on a theft. Three suspects come to the phone, each in their own voice, and one of them is lying about where they were. Question them out loud, interrupt them, play them off each other, then make one accusation.

Every call deals a new case: 6 settings × 10 jobs × names, voices, secrets and motives, from a seed.

- **Play:** call the number or press *Call from your browser* at the live site (see the Devpost page).
- **Track:** Twilio Voice AI Challenge, Track 2 (Voice-First NPC).

## Why it's built this way

**One liar, and the liar doesn't know what they don't know.** Each character's prompt holds only what that character saw. The culprit claims to have spent the evening in a room where a fuse blew at 9:35 and the lights went out for ten minutes. The culprit's prompt never mentions the blackout, because the culprit wasn't there. So when you ask "did anything happen in there?", the model can't slip, because it never had the information. The witness who really was in that room remembers sitting in the dark. Nothing about the solution depends on the model keeping a secret.

**The server is the judge, not the model.** Characters signal intent with tags (`<switch to="…"/>`, `<accuse id="…"/>`, `<end/>`), which the server parses out of the token stream before anything is spoken. Whether an accusation is right is decided in code. A wrong accusation gets the real explanation from the server. A right one triggers a separate confession prompt, and if the model ever returns nothing, the server confesses for it, in the culprit's voice.

**Accusations need a spoken yes.** On a phone, "maybe it was Oskar" and "I accuse Oskar" sound alike. The sergeant asks you to confirm before anything ends.

**Four voices on one call.** ConversationRelay lets each `text` message pick a language, and each language can carry its own TTS voice. The sergeant is `en-US`; each suspect gets their own English locale (`en-GB`, `en-AU`, `en-IN`) with a different Google Chirp 3 HD voice. Speech recognition stays on Deepgram nova-3 `en-US` throughout.

**Interruptions are part of the game.** When you cut someone off, generation stops, their stored reply is trimmed to what you actually heard, and they're told they were interrupted, so a suspect can bristle at it.

**Phone keys work too.** `1`–`3` call a suspect, `0` the sergeant, `*` repeats the case, `#` gives the next hint.

## Architecture

```
caller ──PSTN / browser (Voice JS SDK)──► Twilio
                                           │ POST /voice (signed)
                                           ▼
                              Cloudflare Worker ── Ledger DO (daily call caps)
                                           │ TwiML: <Connect><ConversationRelay> + 4 <Language> voices
                                           ▼
Twilio ConversationRelay (STT, TTS, barge-in) ◄──WebSocket /relay──► CallSession DO (one per call)
                                                                        │ Session: case, per-character
                                                                        │ history, tags, timers
                                                                        ▼
                                                              Claude Haiku (streaming)
on end: ConversationRelay → POST /done with HandoffData → sergeant's closing line → <Hangup/>
```

- `src/case.ts`: seeded case generator (settings, roles, timeline, voices).
- `src/prompt.ts`: per-character prompts. Knowledge is hidden by construction.
- `src/llm.ts`: Anthropic streaming plus a parser that pulls control tags and stage directions out of a live token stream, even when a tag is split across chunks.
- `src/session.ts`: the call: turns, switching, interrupts, DTMF, confirmation, outcome, nudges on silence, wrap-up at 9 minutes.
- `src/twilio.ts`: TwiML, request-signature validation (WebCrypto HMAC-SHA1), access tokens for the browser phone.
- `src/index.ts`: Worker routes and the two Durable Objects.

Each WebSocket message gets its own CPU budget in a Durable Object, and the model call is network wait, so one call costs almost no Worker CPU.

## Run it

```bash
npm install
npm test                     # 19 tests, no network
ANTHROPIC_API_KEY=… npm run sim -- 90210   # play a scripted case against the real model, in the terminal
```

Deploy:

```bash
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler secret put TWILIO_ACCOUNT_SID
npx wrangler secret put TWILIO_AUTH_TOKEN
npx wrangler deploy
```

Point a Twilio number's voice webhook at `https://<worker>/voice` (POST). For the browser phone, create a TwiML App with the same voice URL and an API key, then set `TWILIO_TWIML_APP_SID`, `TWILIO_API_KEY_SID` and `TWILIO_API_KEY_SECRET`.

## License

MIT
