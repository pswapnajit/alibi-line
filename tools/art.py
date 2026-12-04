"""Draw Alibi Line's illustrations as SVG into public/art/.

Hand-drawn style shared with the BrainyJuice look: near-black ink outlines,
mint teal and coin yellow fills, orange blush, sparkles.
Run: python3 tools/art.py
"""
from pathlib import Path

INK = "#15171A"
TEAL = "#14B48C"
TEAL_SOFT = "#DDF4EC"
YELLOW = "#FFD54A"
YELLOW_SOFT = "#FFF3C4"
ORANGE = "#F2834A"
ORANGE_SOFT = "#FDE7DA"
ROSE = "#E0566E"
WHITE = "#FFFFFF"
OUT = Path(__file__).resolve().parent.parent / "public" / "art"


def svg(w, h, body):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" role="img" aria-hidden="true">{body}</svg>'


def sparkle(x, y, r, fill=TEAL, sw=2.2):
    a, b = 0.1 * r, 0.31 * r
    return (f'<path d="M{x},{y - r} C{x + a},{y - b} {x + b},{y - a} {x + r},{y} '
            f'C{x + b},{y + a} {x + a},{y + b} {x},{y + r} C{x - a},{y + b} {x - b},{y + a} {x - r},{y} '
            f'C{x - b},{y - a} {x - a},{y - b} {x},{y - r} Z" fill="{fill}" stroke="{INK}" stroke-width="{sw}" stroke-linejoin="round"/>')


def face(x, y, s=1.0, mood="smile"):
    eyes = (f'<circle cx="{x - 5 * s}" cy="{y - 2 * s}" r="{1.9 * s}" fill="{INK}"/>'
            f'<circle cx="{x + 5 * s}" cy="{y - 2 * s}" r="{1.9 * s}" fill="{INK}"/>')
    if mood == "smile":
        mouth = f'M{x - 5 * s},{y + 3 * s} C{x - 2.5 * s},{y + 6.5 * s} {x + 2.5 * s},{y + 6.5 * s} {x + 5 * s},{y + 3 * s}'
    elif mood == "flat":
        mouth = f'M{x - 4 * s},{y + 4.5 * s} H{x + 4 * s}'
    else:  # shifty: a crooked line
        mouth = f'M{x - 5 * s},{y + 5 * s} C{x - 1 * s},{y + 2.5 * s} {x + 2 * s},{y + 6.5 * s} {x + 5 * s},{y + 3.5 * s}'
    return eyes + f'<path d="{mouth}" fill="none" stroke="{INK}" stroke-width="{2.2 * s}" stroke-linecap="round"/>'


def avatar(x, y, fill, r=22, mood="smile", hat=None):
    k = r / 22
    out = f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{INK}" stroke-width="{3 * k:.2f}"/>' + face(x, y + 2 * k, 1.05 * k, mood)
    if hat == "cap":
        out += (f'<path d="M{x - 17 * k},{y - 10 * k} C{x - 14 * k},{y - 26 * k} {x + 14 * k},{y - 26 * k} {x + 17 * k},{y - 10 * k} Z" '
                f'fill="{INK}" stroke="{INK}" stroke-width="{2 * k:.2f}" stroke-linejoin="round"/>'
                f'<path d="M{x + 12 * k},{y - 11 * k} H{x + 28 * k}" stroke="{INK}" stroke-width="{4 * k:.2f}" stroke-linecap="round"/>')
    elif hat == "bun":
        out += f'<circle cx="{x}" cy="{y - r - 6 * k}" r="{9 * k}" fill="{INK}"/>'
    elif hat == "glasses":
        out += (f'<circle cx="{x - 6 * k}" cy="{y}" r="{6 * k}" fill="none" stroke="{INK}" stroke-width="{2 * k:.2f}"/>'
                f'<circle cx="{x + 6 * k}" cy="{y}" r="{6 * k}" fill="none" stroke="{INK}" stroke-width="{2 * k:.2f}"/>')
    return out


def bubble(x, y, w, h, fill=WHITE, tail="left"):
    """A rounded speech bubble with its top-left corner at (x, y)."""
    r = 16
    tx = x + 26 if tail == "left" else x + w - 26
    d = (f'M{x + r},{y} H{x + w - r} Q{x + w},{y} {x + w},{y + r} V{y + h - r} Q{x + w},{y + h} {x + w - r},{y + h} '
         f'H{tx + 10} L{tx - (6 if tail == "left" else -18)},{y + h + 16} L{tx - 2},{y + h} '
         f'H{x + r} Q{x},{y + h} {x},{y + h - r} V{y + r} Q{x},{y} {x + r},{y} Z')
    return f'<path d="{d}" fill="{fill}" stroke="{INK}" stroke-width="3.2" stroke-linejoin="round"/>'


def lines(x, y, widths, gap=12, opacity=0.55):
    return "".join(f'<path d="M{x},{y + i * gap} H{x + w}" stroke="{INK}" stroke-width="3" stroke-linecap="round" opacity="{opacity}"/>'
                   for i, w in enumerate(widths))


def desk_phone(x, y, s=1.0):
    """A chunky rotary desk phone with its handset resting on top."""
    return (f'<g transform="translate({x} {y}) scale({s})">'
            # body
            f'<path d="M-78,58 L-58,-6 C-54,-18 -44,-24 -32,-24 H32 C44,-24 54,-18 58,-6 L78,58 C80,66 74,72 66,72 H-66 C-74,72 -80,66 -78,58 Z" '
            f'fill="{YELLOW}" stroke="{INK}" stroke-width="3.6" stroke-linejoin="round"/>'
            # dial
            f'<circle cx="0" cy="26" r="32" fill="{WHITE}" stroke="{INK}" stroke-width="3.4"/>'
            + "".join(f'<circle cx="{22 * __import__("math").cos(a / 10 * 6.2832 - 1.2):.1f}" cy="{26 + 22 * __import__("math").sin(a / 10 * 6.2832 - 1.2):.1f}" r="4.6" fill="{TEAL_SOFT}" stroke="{INK}" stroke-width="2"/>' for a in range(8))
            + f'<circle cx="0" cy="26" r="9" fill="{TEAL}" stroke="{INK}" stroke-width="2.6"/>'
            # handset
            f'<path d="M-92,-30 C-96,-48 -84,-58 -70,-56 L-54,-52 C-48,-50 -46,-44 -50,-38 L-56,-30 H56 L50,-38 C46,-44 48,-50 54,-52 L70,-56 C84,-58 96,-48 92,-30 C90,-22 84,-18 76,-18 H-76 C-84,-18 -90,-22 -92,-30 Z" '
            f'fill="{INK}" stroke="{INK}" stroke-width="3" stroke-linejoin="round"/>'
            f'<path d="M-70,-44 C-66,-40 -60,-38 -56,-38" stroke="{WHITE}" stroke-width="3" stroke-linecap="round" opacity="0.6" fill="none"/>'
            # cord
            f'<path d="M78,40 C100,44 98,64 112,70 C122,74 126,64 120,58 C114,52 104,62 112,74 C118,84 132,82 134,72" fill="none" stroke="{INK}" stroke-width="3.2" stroke-linecap="round"/>'
            f'</g>')


def magnifier(x, y, s=1.0):
    return (f'<g transform="translate({x} {y}) scale({s}) rotate(-20)">'
            f'<path d="M0,26 V64" stroke="{INK}" stroke-width="11" stroke-linecap="round"/>'
            f'<path d="M0,30 V62" stroke="{ORANGE}" stroke-width="5" stroke-linecap="round"/>'
            f'<circle cx="0" cy="0" r="27" fill="{TEAL_SOFT}" stroke="{INK}" stroke-width="4"/>'
            f'<path d="M-12,-10 C-8,-16 -2,-18 4,-18" fill="none" stroke="{WHITE}" stroke-width="4" stroke-linecap="round"/>'
            f'</g>')


def hero():
    b = []
    b.append(sparkle(54, 74, 15, YELLOW))
    b.append(sparkle(470, 56, 12, TEAL))
    b.append(sparkle(500, 300, 10, YELLOW))
    # Three suspects' bubbles.
    b.append(bubble(36, 120, 150, 70))
    b.append(avatar(70, 155, TEAL, 20, "smile", "cap"))
    b.append(lines(100, 145, [66, 46]))
    b.append(bubble(196, 52, 150, 70))
    b.append(avatar(230, 87, YELLOW_SOFT, 20, "flat", "glasses"))
    b.append(lines(260, 77, [64, 52]))
    b.append(bubble(356, 120, 150, 70, ORANGE_SOFT, tail="right"))
    b.append(avatar(472, 155, ORANGE, 20, "shifty", "bun"))
    b.append(lines(372, 145, [70, 44]))
    # The lie: a red scribble through the third alibi.
    b.append(f'<path d="M366,168 C392,150 420,172 446,152" fill="none" stroke="{ROSE}" stroke-width="4.5" stroke-linecap="round"/>')
    b.append(desk_phone(268, 290, 1.05))
    b.append(magnifier(430, 262, 0.95))
    return svg(540, 400, "".join(b))


def step_icon(kind):
    b = [f'<circle cx="60" cy="60" r="44" fill="{TEAL_SOFT}" opacity="0.9"/>']
    if kind == "call":
        b.append(desk_phone(60, 58, 0.48))
    elif kind == "voices":
        b.append(avatar(34, 66, TEAL, 15, "smile", "cap"))
        b.append(avatar(60, 50, YELLOW_SOFT, 15, "flat", "glasses"))
        b.append(avatar(86, 66, ORANGE, 15, "shifty", "bun"))
    elif kind == "interrupt":
        b.append(bubble(16, 26, 62, 38))
        b.append(lines(28, 40, [36, 22], 10))
        b.append(bubble(46, 56, 58, 36, YELLOW, tail="right"))
        b.append(f'<path d="M72,68 V78 M72,84 V85" stroke="{INK}" stroke-width="4.5" stroke-linecap="round"/>')
    elif kind == "accuse":
        b.append(avatar(54, 62, ORANGE, 22, "shifty", "bun"))
        b.append(magnifier(84, 46, 0.55))
    b.append(sparkle(100, 20, 8, YELLOW, 1.8))
    return svg(120, 120, "".join(b))


def favicon():
    return svg(64, 64, f'<rect x="2" y="2" width="60" height="60" rx="16" fill="{YELLOW}" stroke="{INK}" stroke-width="3"/>'
                       + desk_phone(32, 34, 0.24))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "hero.svg").write_text(hero())
    for k in ("call", "voices", "interrupt", "accuse"):
        (OUT / f"step_{k}.svg").write_text(step_icon(k))
    (OUT.parent / "favicon.svg").write_text(favicon())
    print("wrote", sorted(p.name for p in OUT.iterdir()))


if __name__ == "__main__":
    main()
