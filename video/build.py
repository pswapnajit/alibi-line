"""Edit the recorded take into the demo video.
   OPENAI_API_KEY=… python3 video/build.py
Inputs (from record.mjs): video/raw/page@*.webm, video/raw/call.webm, video/marks.json, video/events.json
Output: video/alibi-demo.mp4 (under 3 minutes)
- Narration (OpenAI TTS) over the intro scroll and the outro.
- The call keeps its real audio; only silences longer than ~1 s are shortened, and the video is cut identically.
- Captions with speaker labels from a Whisper transcript, matched to the Worker's reply log.
"""
import glob, json, os, re, subprocess, textwrap, urllib.request
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(HERE)
os.chdir(HERE)
KEY = os.environ["OPENAI_API_KEY"]
W, H = 1440, 900
LIMIT = 176.0
marks = json.load(open("marks.json")); M = marks["marks"]
events = json.load(open("events.json"))
page = glob.glob("raw/page@*.webm")[0]
os.makedirs("vo", exist_ok=True); os.makedirs("cc", exist_ok=True)

def run(*a): subprocess.run(a, check=True)
def dur(p): return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", p]))

# ---- the case, for names ------------------------------------------------------------------
case = json.loads(subprocess.check_output(["node", "-e", f'import("{ROOT}/src/case.ts").then(m=>console.log(JSON.stringify(m.generateCase({marks["seed"]}))))']))
names = {"sergeant": case["sergeant"]["name"]}
for s in case["suspects"]: names[s["id"]] = f'{s["name"]}, {s["job"]}'

# ---- narration ------------------------------------------------------------------------------
VO = {
 "intro": "This is Alibi Line, a detective game you play on a phone call. You ring the night desk, a sergeant briefs you on a theft, and three suspects come to the phone, each in their own voice. One of them is lying about where they were. It's for anyone who loves a whodunit, on any phone, no app. Here's a real call.",
 "outro": "Under the hood, Twilio ConversationRelay runs the call. Deepgram hears you, four Google voices speak, and barge-in lets you cut anyone off. A Cloudflare Worker runs the game, and Claude plays each character, knowing only what that character saw. Whether your accusation holds is decided in code. Call the number, or play in your browser.",
}
def tts(name, text):
    out = f"vo/{name}.wav"
    if os.path.exists(out): return out
    body = json.dumps({"model": "gpt-4o-mini-tts", "voice": "cedar", "input": text, "response_format": "wav",
        "instructions": "Warm, natural Indian-English speaker showing a game they built to a friend. Relaxed but brisk, clear, real intonation. Never salesy."}).encode()
    subprocess.run(["curl", "-sf", "https://api.openai.com/v1/audio/speech", "-H", f"Authorization: Bearer {KEY}",
        "-H", "content-type: application/json", "--data-binary", "@-", "-o", out], input=body, check=True)
    return out
vo = {k: tts(k, t) for k, t in VO.items()}

# ---- call audio, silences --------------------------------------------------------------------
run("ffmpeg", "-v", "error", "-y", "-i", "raw/call.webm", "-ac", "1", "-ar", "48000", "call.wav")
rec0 = marks["marks"]["recStart"]          # roughly the video time of call.wav t=0; refined below
callA = M["dial"] - 0.3                    # video time where the call region starts
callB = M["ended"] + 0.8
def silences(min_d):
    log = subprocess.run(["ffmpeg", "-i", "call.wav", "-af", f"silencedetect=noise=-38dB:d={min_d}", "-f", "null", "-"], capture_output=True, text=True).stderr
    st = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", log)]
    en = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", log)]
    return list(zip(st, en))

S0 = M["hero"] - 0.4                       # skip the blank page load
introT = M["hero"] + 0.4
outroT = M["ended"] + 2.2
# ---- transcript: Whisper per short chunk of speech (one long file drifts and invents words over silence)
def speech(min_d=0.6):
    sil = silences(min_d); total = dur("call.wav"); out = []; at = 0.0
    for a, b in sil:
        if a > at: out.append((at, a))
        at = b
    if at < total: out.append((at, total))
    return out
def transcribe(i, a, b):
    f = f"cc/chunk{i}.mp3"
    run("ffmpeg", "-v", "error", "-y", "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", "call.wav", "-ar", "16000", "-b:a", "48k", f)
    out = subprocess.check_output(["curl", "-s", "https://api.openai.com/v1/audio/transcriptions", "-H", f"Authorization: Bearer {KEY}",
        "-F", f"file=@{f}", "-F", "model=whisper-1", "-F", "language=en", "-F", "response_format=verbose_json"])
    return [{"start": a + g["start"], "end": min(b, a + g["end"]), "text": g["text"]} for g in json.loads(out)["segments"]]
def whisper():
    if os.path.exists("whisper.json"): return json.load(open("whisper.json"))
    chunks = []
    for a, b in speech():
        a, b = max(0, a - 0.15), b + 0.15
        if chunks and b - chunks[-1][0] < 18 and a - chunks[-1][1] < 2.5: chunks[-1][1] = b
        else: chunks.append([a, b])
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(6) as ex: parts = list(ex.map(lambda x: transcribe(x[0], *x[1]), enumerate(chunks)))
    j = {"segments": [g for p in parts for g in p]}; json.dump(j, open("whisper.json", "w"), indent=1); return j
segs = whisper()["segments"]
said = marks["said"]
# The recorder starts a little after recStart: measure it from the detective's own lines.
def norm(t): return re.sub(r"[^a-z ]", "", t.lower()).strip()
offs = []
for x in said:
    if not x.get("text"): continue
    hits = [g["start"] for g in segs if norm(g["text"]) == norm(x["text"]) and abs(x["at"] + 0.3 - g["start"]) < 6]
    if hits: offs.append(min(hits, key=lambda h: abs(x["at"] + 0.3 - h)) - (x["at"] + 0.3))
offs.sort(); lag = -offs[len(offs) // 2] if offs else 0.0
print(f"recorder lag {lag:.2f}s from {len(offs)} lines")
rec0 += lag
for x in said: x["at"] -= lag            # now in call.wav time

def plan(min_d, keep):
    cuts = [(0.0, S0)]
    for s, e in silences(min_d):
        a, b = rec0 + s + keep / 2, rec0 + e - keep / 2
        a, b = max(a, callA + 0.5), min(b, callB)
        if b - a > 0.15: cuts.append((a, b))
    E = outroT + dur(vo["outro"]) + 1.2      # end right after the outro narration
    cuts.append((E, dur(page)))
    total = dur(page) - sum(b - a for a, b in cuts)
    return cuts, total
for min_d, keep in [(1.0, 0.55), (0.8, 0.45), (0.6, 0.35)]:
    cuts, total = plan(min_d, keep)
    print(f"silence>{min_d}s keep {keep}s -> {total:.1f}s")
    if total <= LIMIT: break
keeps = []; at = 0.0
for a, b in cuts:
    if a > at: keeps.append((at, a))
    at = b
def mapt(t):
    """Uncut video time -> cut video time."""
    out = 0.0
    for a, b in keeps:
        if t <= a: return out
        if t <= b: return out + t - a
        out += b - a
    return out

# ---- full-length audio track, aligned to the uncut video -----------------------------------------
run("ffmpeg", "-v", "error", "-y", "-i", "call.wav", "-i", vo["intro"], "-i", vo["outro"], "-filter_complex",
    f"[0:a]adelay={int(rec0*1000)}:all=1,highpass=f=70[c];[1:a]adelay={int(introT*1000)}:all=1[i];[2:a]adelay={int(outroT*1000)}:all=1[o];"
    f"[c][i][o]amix=inputs=3:normalize=0:duration=longest,apad=whole_dur={dur(page):.2f},loudnorm=I=-16:TP=-1.5[a]",
    "-map", "[a]", "-ar", "48000", "full.wav")

# ---- captions ---------------------------------------------------------------------------------------
replies = [e for e in events if e.get("event") == "reply"] + [
    {"speaker": "sergeant", "text": "Sergeant here. You're formally accusing them? You only get one shot. Say yes to make the arrest, or no to keep digging."},
    {"speaker": "sergeant", "text": "Case closed, detective. minutes, start to finish. That was case number. Call back any time; there's always another one. Night desk signing off."}]
def words(s): return set(re.findall(r"[a-z']+", s.lower()))
cues = []; last = "sergeant"; used = set(); prev = None
for sg in segs:
    a, b, text = sg["start"], sg["end"], sg["text"].strip()
    if not text: continue
    det = next((i for i, x in enumerate(said) if x.get("text") and norm(text) and norm(text) in norm(x["text"]) and abs(a - x["at"] - 0.3) < 1.5), None)
    if det is not None:
        if det in used: continue
        used.add(det); who, text = "Detective (scripted test caller)", said[det]["text"]
    else:
        if text == prev: continue                 # Whisper repeating itself
        prev = text
        w = words(text); best, sc = None, 0.0
        if a < said[0]["at"]:                     # the briefing, before the first key press
            cues.append((rec0 + a, rec0 + b, text, names["sergeant"])); continue
        for r in replies:
            k = len(w & words(r["text"])) / max(1, len(w)) + (0.2 if r["speaker"] == last else 0)
            if k > sc: best, sc = r, k
        if best and sc >= 0.6: last = best["speaker"]
        elif len(w) <= 2: continue                # a stray word Whisper made up over silence
        who = names.get(last, last)
    cues.append((rec0 + a, rec0 + b, text, who))
vo_cues = []
for k, t0 in (("intro", introT), ("outro", outroT)):
    parts = re.split(r"(?<=[.!?])\s+", VO[k]); total = sum(len(p) for p in parts); d = dur(vo[k]); at = t0
    for p in parts: span = d * len(p) / total; vo_cues.append((at, at + span - 0.05, p, "")); at += span
allc = [(mapt(a), mapt(b), t, w) for a, b, t, w in cues + vo_cues]

body = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 29)
label = ImageFont.truetype("/System/Library/Fonts/Supplemental/Courier New Bold.ttf", 21)
INK, CREAM, YELLOW, TOMATO = (21, 23, 26), (255, 253, 246), (255, 213, 74), (228, 87, 46)
for i, (a, b, t, who) in enumerate(allc):
    rows = textwrap.wrap(t, 60) or [""]
    tw = max(body.getbbox(r)[2] for r in rows); lh = 38
    top = 26 if who else 0
    im = Image.new("RGBA", (max(tw + 48, 200), top + lh * len(rows) + 30), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    d.rounded_rectangle([4, top + 4, im.width - 1, im.height - 1], 14, fill=INK)          # hard shadow
    d.rounded_rectangle([0, top, im.width - 6, im.height - 6], 14, fill=CREAM, outline=INK, width=3)
    for j, r in enumerate(rows):
        d.text((22, top + 12 + lh * j), r, font=body, fill=INK)
    if who:
        lw = label.getbbox(who.upper())[2] + 24
        d.rounded_rectangle([14, 0, 14 + lw, 36], 8, fill=YELLOW if not who.startswith("Detective") else TOMATO, outline=INK, width=3)
        d.text((26, 7), who.upper(), font=label, fill=INK if not who.startswith("Detective") else CREAM)
    im.save(f"cc/{i}.png")
# live badge
im = Image.new("RGBA", (560, 52), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
d.rounded_rectangle([0, 0, 553, 45], 10, fill=INK)
d.ellipse([16, 14, 34, 32], fill=TOMATO)
d.text((46, 11), "LIVE CALL · real audio · pauses trimmed", font=label, fill=YELLOW)
im.save("cc/badge.png")

# ---- cut + captions in one pass -----------------------------------------------------------------------------
fc = ""
for i, (a, b) in enumerate(keeps):
    fc += f"[0:v]trim={a:.3f}:{b:.3f},setpts=PTS-STARTPTS[v{i}];[1:a]atrim={a:.3f}:{b:.3f},asetpts=PTS-STARTPTS[a{i}];"
fc += "".join(f"[v{i}][a{i}]" for i in range(len(keeps))) + f"concat=n={len(keeps)}:v=1:a=1[vc][ac];"
prev = "vc"; inputs = ["-i", page, "-i", "full.wav", "-i", "cc/badge.png"]
fc += f"[{prev}][2:v]overlay=W-w-40:84:enable='between(t,{mapt(callA)+0.5:.2f},{mapt(callB):.2f})'[vb];"; prev = "vb"
for i, (a, b, t, who) in enumerate(allc):
    inputs += ["-i", f"cc/{i}.png"]
    fc += f"[{prev}][{i+3}:v]overlay=(W-w)/2:H-h-30:enable='between(t,{a:.2f},{b:.2f})'[c{i}];"; prev = f"c{i}"
run("ffmpeg", "-v", "error", "-y", *inputs, "-filter_complex", fc.rstrip(";"), "-map", f"[{prev}]", "-map", "[ac]",
    "-c:v", "libx264", "-preset", "medium", "-crf", "24", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-r", "30",
    "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "alibi-demo.mp4")
json.dump({"keeps": keeps, "cues": allc}, open("edit.json", "w"), indent=1)
print("alibi-demo.mp4", round(dur("alibi-demo.mp4"), 1), "s", round(os.path.getsize("alibi-demo.mp4") / 1e6, 1), "MB")
