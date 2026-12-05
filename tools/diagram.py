"""Draw docs/architecture.png in the site's retro case-file style. Run: python3 tools/diagram.py"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

INK, CREAM, PAPER, YELLOW, TEAL, TOMATO = (21, 23, 26), (255, 253, 246), (241, 247, 200), (255, 213, 74), (20, 180, 140), (228, 87, 46)
W, H = 1800, 1000
im = Image.new("RGB", (W, H), PAPER); d = ImageDraw.Draw(im)
F = "/System/Library/Fonts/Supplemental/"
title = ImageFont.truetype(F + "Arial Black.ttf", 50)
head = ImageFont.truetype(F + "Arial Bold.ttf", 30)
body = ImageFont.truetype(F + "Arial.ttf", 23)
mono = ImageFont.truetype(F + "Courier New Bold.ttf", 21)

def box(x, y, w, h, name, lines, fill=CREAM, tag=None):
    d.rounded_rectangle([x + 8, y + 8, x + w + 8, y + h + 8], 18, fill=INK)
    d.rounded_rectangle([x, y, x + w, y + h], 18, fill=fill, outline=INK, width=4)
    d.text((x + 24, y + 20), name, font=head, fill=INK)
    for i, t in enumerate(lines):
        d.text((x + 24, y + 70 + i * 33), t, font=body, fill=INK)
    if tag:
        tw = d.textlength(tag, font=mono) + 24
        d.rounded_rectangle([x + w - tw - 18, y - 18, x + w - 18, y + 18], 8, fill=YELLOW, outline=INK, width=3)
        d.text((x + w - tw - 6, y - 11), tag, font=mono, fill=INK)

def arrow(a, b, label=None, both=False, off=(0, -34)):
    d.line([a, b], fill=INK, width=5)
    import math
    def head_at(p, q):
        ang = math.atan2(q[1] - p[1], q[0] - p[0])
        pts = [q, (q[0] - 22 * math.cos(ang - 0.45), q[1] - 22 * math.sin(ang - 0.45)), (q[0] - 22 * math.cos(ang + 0.45), q[1] - 22 * math.sin(ang + 0.45))]
        d.polygon(pts, fill=INK)
    head_at(a, b)
    if both: head_at(b, a)
    if label:
        mx, my = (a[0] + b[0]) / 2 + off[0], (a[1] + b[1]) / 2 + off[1]
        tw = d.textlength(label, font=mono)
        d.rectangle([mx - tw / 2 - 8, my - 4, mx + tw / 2 + 8, my + 26], fill=PAPER)
        d.text((mx - tw / 2, my), label, font=mono, fill=TOMATO)

d.text((60, 40), "Alibi Line: how a call flows", font=title, fill=INK)
d.text((62, 108), "One phone call, four voices, three suspects with separate memories, and a judge written in code.", font=body, fill=INK)

box(60, 190, 400, 230, "The detective", ["Any phone: +1 510 270 6729", "or the browser phone", "(Twilio Voice JS SDK +", "TwiML App + Access Token)"], YELLOW)
box(700, 190, 420, 230, "Twilio Voice", ["US number / TwiML App", "voice webhook → POST /voice", "X-Twilio-Signature", "checked on every request"], tag="TWILIO")
box(1340, 190, 400, 230, "Worker: /voice", ["Ledger Durable Object:", "per-caller + daily caps", "returns <Connect>", "<ConversationRelay>"], tag="CLOUDFLARE")
box(60, 560, 520, 330, "ConversationRelay", ["Deepgram nova-3 hears you", "Google Chirp 3 HD speaks:", "  sergeant en-US, suspects", "  en-GB / en-AU / en-IN", "barge-in (interruptible=any)", "DTMF keys 0-3, *, #"], (221, 244, 236), tag="TWILIO")
box(720, 560, 520, 330, "CallSession DO", ["one per call, case from seed", "per-character prompts:", "  each knows only what they saw", "streaming tag parser", "  <switch/> <accuse/> <end/>", "the judge: accusations in code"], tag="CLOUDFLARE")
box(1380, 560, 360, 330, "Claude Haiku", ["streams token by token", "one context per character", "thinking off for speed", "first word in ~0.5 s"], (253, 231, 218), tag="ANTHROPIC")

arrow((460, 305), (700, 305), "call")
arrow((1120, 305), (1340, 305), "webhook")
arrow((1540, 420), (330, 560), "TwiML: open the relay", off=(0, -20))
arrow((580, 725), (720, 725), "WebSocket", both=True, off=(0, -44))
arrow((1240, 725), (1380, 725), "stream", both=True, off=(0, -44))
arrow((260, 560), (260, 420), "voices", both=True, off=(-70, 0))

out = Path(__file__).resolve().parent.parent / "docs" / "architecture.png"
im.save(out); print(out)
