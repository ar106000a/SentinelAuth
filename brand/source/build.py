"""Builds the SentinelAuth logo SVGs (see brand/README.md).

Usage: build.py <space-grotesk.woff2> <outdir>
"""
import math, sys, io
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
import uharfbuzz as hb

FONT, OUT = sys.argv[1], sys.argv[2]
BG, INK, INK2 = "#0b0d10", "#e7e9ea", "#8b92a0"
LOW, MID, HIGH = "#2ed573", "#ffb020", "#ff3b5c"

# --- text to paths (Space Grotesk, weight 600) -------------------------------
font = TTFont(FONT)
inst = instantiateVariableFont(font, {"wght": 600}, inplace=False)
buf = io.BytesIO(); inst.flavor = None; inst.save(buf)
blob = hb.Blob(buf.getvalue()); face = hb.Face(blob); hbfont = hb.Font(face)
upem = inst["head"].unitsPerEm
gs = inst.getGlyphSet(); order = inst.getGlyphOrder()

def text_path(text, size, x0, baseline, tracking=-0.02):
    b = hb.Buffer(); b.add_str(text); b.guess_segment_properties()
    hb.shape(hbfont, b, {"kern": True, "liga": True})
    scale = size / upem; x = x0; parts = []
    for info, pos in zip(b.glyph_infos, b.glyph_positions):
        pen = SVGPathPen(gs)
        tp = TransformPen(pen, (scale, 0, 0, -scale, x + pos.x_offset * scale, baseline - pos.y_offset * scale))
        gs[order[info.codepoint]].draw(tp)
        d = pen.getCommands()
        if d: parts.append(d)
        x += pos.x_advance * scale + tracking * size
    return " ".join(parts), x - x0 - tracking * size

# --- mark geometry (512 grid) -------------------------------------------------
def arc(cx, cy, r, a0, a1):
    p = lambda a: (cx + r * math.cos(math.radians(a)), cy + r * math.sin(math.radians(a)))
    (x0, y0), (x1, y1) = p(a0), p(a1)
    large = 1 if (a1 - a0) % 360 > 180 else 0
    return f"M{x0:.2f} {y0:.2f} A{r} {r} 0 {large} 1 {x1:.2f} {y1:.2f}"

def keyhole(cx, cy, r, slot_top_w, slot_bot_w, slot_len, rad):
    # circle + tapered slot as one outline
    yt = cy + r * 0.55
    half = math.degrees(math.asin((slot_top_w / 2) / r))
    a_r, a_l = 90 - half, 90 + half          # where slot meets circle (y-down)
    pr = (cx + r * math.cos(math.radians(a_r)), cy + r * math.sin(math.radians(a_r)))
    pl = (cx + r * math.cos(math.radians(a_l)), cy + r * math.sin(math.radians(a_l)))
    yb = cy + r + slot_len
    bl, br = cx - slot_bot_w / 2, cx + slot_bot_w / 2
    return (f"M{pr[0]:.2f} {pr[1]:.2f} L{br:.2f} {yb - rad:.2f} "
            f"Q{br:.2f} {yb:.2f} {br - rad:.2f} {yb:.2f} L{bl + rad:.2f} {yb:.2f} "
            f"Q{bl:.2f} {yb:.2f} {bl:.2f} {yb - rad:.2f} L{pl[0]:.2f} {pl[1]:.2f} "
            f"A{r} {r} 0 1 1 {pr[0]:.2f} {pr[1]:.2f} Z")

def mark(variant, ink=INK, colors=(LOW, MID, HIGH), track="#22262c"):
    c, cy, R, w = 256, 279, 156, 38
    kh = keyhole(c, 251, 58, 36, 70, 86, 11)
    g = []
    if variant == "gauge":       # three risk bands, open at the bottom
        gap = 7
        for (a0, a1), col in zip([(135, 225), (225, 315), (315, 405)], colors):
            g.append(f'<path d="{arc(c, cy, R, a0 + gap / 2, a1 - gap / 2)}" stroke="{col}" stroke-width="{w}" stroke-linecap="round" fill="none"/>')
    else:                        # quiet track with a short "trusted" reading
        g.append(f'<path d="{arc(c, cy, R, 135, 405)}" stroke="{track}" stroke-width="{w}" stroke-linecap="round" fill="none"/>')
        g.append(f'<path d="{arc(c, cy, R, 135, 200)}" stroke="{colors[0]}" stroke-width="{w}" stroke-linecap="round" fill="none"/>')
    g.append(f'<path d="{kh}" fill="{ink}"/>')
    return "\n  ".join(g)

def svg(w, h, body, bg=None, rx=0):
    rect = f'<rect width="{w}" height="{h}" rx="{rx}" fill="{bg}"/>\n  ' if bg else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">\n  {rect}{body}\n</svg>\n'

def write(name, s):
    open(f"{OUT}/{name}", "w").write(s)

write("sentinelauth-icon.svg", svg(512, 512, mark("gauge"), BG, 112))
write("sentinelauth-mark.svg", svg(512, 512, mark("gauge")))
write("sentinelauth-mark-light.svg", svg(512, 512, mark("gauge", "#0b0d10", ("#17a653", "#e09400", "#e5193f"))))

# horizontal lockup, for dark and light backgrounds
def lockup(variant, dark=True):
    ink, ink2 = (INK, INK2) if dark else ("#0b0d10", "#5b6270")
    cols = (LOW, MID, HIGH) if dark else ("#17a653", "#e09400", "#e5193f")
    h, size = 512, 236
    p1, w1 = text_path("Sentinel", size, 0, 0)
    p2, w2 = text_path("Auth", size, 0, 0)
    gap_mark, x_text, base = 72, 512 + 72, 256 + size * 0.36
    t1, _ = text_path("Sentinel", size, x_text, base)
    t2, _ = text_path("Auth", size, x_text + w1 + size * 0.0, base)
    W = int(x_text + w1 + w2 + 24)
    body = (f'<g>{mark(variant, ink, cols, "#22262c" if dark else "#e3e5e8")}</g>\n  '
            f'<path d="{t1}" fill="{ink}"/>\n  <path d="{t2}" fill="{ink2}"/>')
    return svg(W, h, body)

write("sentinelauth-logo-dark.svg", lockup("gauge", True))
write("sentinelauth-logo-light.svg", lockup("gauge", False))
print("ok")
