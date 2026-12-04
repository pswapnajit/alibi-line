# Devpost submission: Alibi Line

**Track:** 2, The Voice-First NPC
**Name:** Alibi Line
**Tagline:** Call the night desk. Three suspects, three voices, one lie. Catch it by ear.

**Try it:** call `+1 510 270 6729` (US), or press *Call from your browser* at https://alibi-line.alibi-line.workers.dev
**Code:** https://github.com/pswapnajit/alibi-line (MIT)
**Video:** `https://youtu.be/aY7lSEltklI`

---

## Inspiration

Voice is the one interface where lying is a game mechanic. On a screen you'd scroll back and re-read what a suspect said. On the phone you have to *listen*: remember who said "half past nine", notice who hesitates, and cut someone off when their story drifts. We wanted NPCs you can't skim.

## What it does

You call a number. A gruff desk sergeant picks up and briefs you: something valuable has been stolen from a ski lodge, a night train, a jazz club, a museum, a lighthouse or a film studio, and three suspects are stuck there until morning.

Say "put the curator on" and the line switches. Each suspect has their own voice and accent, their own personality and only their own memories. One of them claims to have spent the evening in a room where, at 9:35, a fuse blew and the lights went out for ten minutes. The person who was really in that room remembers sitting in the dark. The liar doesn't, because the liar wasn't there.

You can interrupt anyone mid-sentence, and they notice. Press `#` for a hint, `*` to hear the case again, or `1`–`3` to call a suspect in. When you're sure, say "I accuse…". The sergeant makes you confirm, because you only get one shot. Get it right and the thief confesses in their own voice: what they took, where they hid it and why. Get it wrong and the sergeant walks you through what you missed.

Every call deals a fresh case from a seed: 6 settings, 10 jobs, and shuffled names, voices, secrets and motives.

## How we built it

- **Twilio ConversationRelay** handles the phone side: speech-to-text (Deepgram nova-3), text-to-speech (Google Chirp 3 HD), barge-in and DTMF. Our server just exchanges text over a WebSocket.
- **Four voices on one call.** ConversationRelay lets each outgoing `text` message choose a language, and each `<Language>` can carry its own TTS voice. The sergeant speaks `en-US`, and each suspect gets their own English locale (`en-GB`, `en-AU`, `en-IN`) mapped to a different voice. Recognition stays on `en-US` the whole time, so the caller never notices the trick.
- **Cloudflare Workers + Durable Objects.** One Durable Object per call holds the WebSocket and the game state. A second one keeps daily per-caller and global call caps, so a public number can't drain the credit. Webhooks and the WebSocket upgrade are checked with Twilio request signatures (WebCrypto HMAC-SHA1).
- **Claude (Haiku)** plays every character, streamed token by token, with extended thinking turned off: on a phone call, the first word matters more than anything.
- **A browser phone** on the landing page (Twilio Voice JavaScript SDK + a TwiML App) calls the same webhook, so anyone in any country can play without dialing a US number.

## The design decisions that made it work

1. **Hide knowledge by construction, not by instruction.** Telling a model "don't mention the blackout" fails eventually. Instead, the culprit's prompt simply never contains the blackout. Each character is a separate conversation with a separate prompt holding only what that character saw. The model can't leak what it was never given.
2. **The model proposes, the server decides.** Characters signal intent with tags (`<switch to="…"/>`, `<accuse id="…"/>`, `<end/>`). A streaming parser pulls them out of the token stream, even when a tag is split across chunks, before anything reaches the TTS. Whether an accusation is correct is checked in code. A wrong guess gets the true explanation from the server, not from a model that might improvise.
3. **Confirmation before anything irreversible.** On a phone, "maybe it was Oskar?" and "I accuse Oskar" sound alike, so the sergeant always asks for a spoken yes.
4. **Interruptions rewrite history.** When you barge in, generation stops and the character's stored reply is trimmed to the words you actually heard, plus a note that they were cut off. The next answer reacts to that.
5. **Silence is handled.** After 20 seconds of quiet the current character nudges you. Three nudges and the sergeant hangs up politely. At 9 minutes the sergeant tells you to wrap up.

## Challenges we ran into

- **Thinking ate the reply.** The model's default adaptive thinking spent the token budget before a word was spoken, so replies came back empty or cut off. Turning thinking off for the phone path fixed both empty replies and latency (first token ≈ 0.7 s).
- **The culprit wouldn't confess.** The "never confess" rule kept working after the arrest. A confirmed arrest now switches to a separate confession prompt. If that ever comes back empty, the server writes a confession from the case file, in the culprit's voice.
- **Some suspects were silent.** ConversationRelay accepts any Chirp 3 HD voice name, but only some exist in every English locale. The rest play as silence, with no error. Suspects now draw only from voices that exist in en-US, en-GB, en-AU and en-IN, and a test checks every seed.
- **The nudge talked over the caller.** The 20-second silence timer started when the text was sent, not when the voice finished reading it, so after a long answer "Detective? Still with me?" could cut in just as the caller spoke, and their line was lost. The timer now starts from when the line finishes playing.
- **Stage directions.** Models love `*sighs*`. The parser drops asides like that but keeps short emphasis like `*really*`, because a TTS voice reading "asterisk sighs asterisk" breaks the spell.

## Accomplishments that we're proud of

- A full detective case in about five minutes on an ordinary phone call, with no app and no screen.
- The solution never depends on a model keeping a secret.
- 21 automated tests: case invariants and supported voices across 2,000 seeds, knowledge hiding, the streaming tag parser, signature validation against Twilio's documented test vector, and whole-call flows with a fake model.

## What we learned

For voice NPCs, architecture beats prompting. Split characters into separate contexts, keep game rules in code, and spend every millisecond on time-to-first-word.

## What's next

- Callbacks: a suspect phones *you* back an hour later with something they "forgot".
- Two-player mode: one person calls as the detective, a friend calls in as a suspect.
- Case packs in other languages, using the same per-character voice switching.

**Built with:** twilio, conversationrelay, twilio-voice-sdk, cloudflare-workers, durable-objects, claude, anthropic, typescript, deepgram, google-tts
