# paints daisu's christmas hat and the ribbon on her jar, then the festive flat drawings, over the parts export.py made
# run from the repo root after export.py:  python tools/daisu/xmas.py  (numpy, opencv-python and Pillow)
import hashlib
import io
import os
import re

import cv2
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.abspath(os.path.join(HERE, "..", ".."))
PARTS = os.path.join(REPO, "public", "images", "daisu", "parts")
OUT = os.path.join(REPO, "public", "images", "daisu", "xmas")
GEOMETRY = os.path.join(REPO, "src", "components", "daisu", "xmasParts.ts")

# her parts are 900x1057; the hat needs TOP px of headroom over them, so it is painted on a taller canvas, K times over
K, W, BOX, TOP = 3, 900, 1057, 110
H = BOX + TOP
QUALITY = 90
# the flat drawings keep the sizes of idle.webp and bust.webp, so no <img> that shows them moves
IDLE_SIZE = (480, 564)
BUST_SIDE = 300
# the bust reaches this far under the rim of the jar (export.py's 40 at the artist's scale), and keeps this much air around the hat
BUST_BELOW = 24
BUST_PAD = 8

RED, SHADE, LINE_RED = (204, 59, 79), (178, 36, 52), (104, 20, 34)
FUR, FUR_SHADE, LINE_DARK = (245, 240, 242), (219, 209, 217), (43, 36, 39)
# the approved look depends on this seed and on the order every shape below draws from it
rng = np.random.default_rng(7)


def smooth_noise(n, step):
    k = max(2, n // step + 2)
    v = rng.uniform(-1, 1, k)
    x = np.linspace(0, k - 1, n)
    i = np.floor(x).astype(int).clip(0, k - 2)
    f = x - i
    f = f * f * (3 - 2 * f)
    return v[i] * (1 - f) + v[i + 1] * f


def flatten(d, n=60):
    tok = re.findall(r"[MCLZ]|-?\d+\.?\d*", d)
    pts = []
    i = 0
    cur = None
    while i < len(tok):
        c = tok[i]
        i += 1
        if c in ("M", "L"):
            cur = np.array([float(tok[i]), float(tok[i + 1])])
            i += 2
            pts.append(cur)
        elif c == "C":
            p = [np.array([float(tok[i + 2 * j]), float(tok[i + 2 * j + 1])]) for j in range(3)]
            i += 6
            for t in np.linspace(0, 1, n)[1:]:
                pts.append((1 - t) ** 3 * cur + 3 * (1 - t) ** 2 * t * p[0] + 3 * (1 - t) * t * t * p[1] + t ** 3 * p[2])
            cur = p[2]
    return np.array(pts)


def resample(pts, gap=2.0, closed=False):
    if closed:
        pts = np.vstack([pts, pts[:1]])
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    t = np.arange(0, s[-1], gap)
    return np.stack([np.interp(t, s, pts[:, 0]), np.interp(t, s, pts[:, 1])], 1)


# a hand-drawn line never runs perfectly true, so every outline drifts a little off its path
def wobble(pts, amp=1.3, step=22):
    d = np.gradient(pts, axis=0)
    nrm = np.stack([-d[:, 1], d[:, 0]], 1)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-6
    return pts + nrm * (smooth_noise(len(pts), step) * amp)[:, None]


def px(pts):
    return np.round((pts + [0, TOP]) * K * 16).astype(np.int32)


def fill(pts):
    m = np.zeros((H * K, W * K), np.uint8)
    cv2.fillPoly(m, [px(pts)], 255, cv2.LINE_AA, shift=4)
    return m


# a brush line whose width breathes along its length and thins at both ends
def stroke(pts, width=4.0, taper=True, vary=0.38, step=30):
    m = np.zeros((H * K, W * K), np.uint8)
    n = len(pts)
    w = width * (1 + vary * smooth_noise(n, step))
    if taper:
        e = np.minimum(np.arange(n), np.arange(n)[::-1]) / max(1, min(14, n // 4))
        w = w * (0.35 + 0.65 * np.clip(e, 0, 1))
    p = px(pts)
    for i in range(n - 1):
        cv2.line(m, tuple(p[i]), tuple(p[i + 1]), 255, max(1, int(round(w[i] * K))), cv2.LINE_AA, shift=4)
    return m


class Layer:
    def __init__(self):
        self.rgb = np.zeros((H * K, W * K, 3), np.float32)
        self.a = np.zeros((H * K, W * K), np.float32)

    def put(self, mask, colour, opacity=1.0):
        m = mask.astype(np.float32) / 255 * opacity
        self.rgb = self.rgb * (1 - m[..., None]) + np.array(colour, np.float32) * m[..., None]
        self.a = self.a + m * (1 - self.a)

    def image(self):
        rgba = np.dstack([self.rgb, self.a * 255]).clip(0, 255).astype(np.uint8)
        rgba = cv2.GaussianBlur(rgba, (0, 0), 0.42 * K)
        return Image.fromarray(rgba, "RGBA").resize((W, H), Image.LANCZOS)


def contour_of(mask):
    cs, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    c = max(cs, key=cv2.contourArea)[:, 0, :].astype(np.float64) / K - [0, TOP]
    k = 9
    pad = np.vstack([c[-k:], c, c[:k]])
    ker = np.ones(2 * k + 1) / (2 * k + 1)
    return np.stack([np.convolve(pad[:, 0], ker, "valid"), np.convolve(pad[:, 1], ker, "valid")], 1)


def blobs(list_):
    m = np.zeros((H * K, W * K), np.uint8)
    for x, y, rx, ry, ang in list_:
        cv2.ellipse(m, (int(x * K), int((y + TOP) * K)), (int(rx * K), int(ry * K)), ang, 0, 360, 255, -1, cv2.LINE_AA)
    return m


# a run of fur puffs: one outline around them all, shaded from below, with a few curls drawn in
def fur(layer, list_, marks=()):
    m = blobs(list_)
    layer.put(m, FUR)
    up = np.roll(m, -int(13 * K), axis=0)
    low = cv2.subtract(m, up)
    low = cv2.GaussianBlur(low, (0, 0), 1.2 * K)
    layer.put(cv2.min(low, m), FUR_SHADE, 0.9)
    c = wobble(resample(contour_of(m), 2.0, closed=True), 1.1, 26)
    layer.put(stroke(np.vstack([c, c[:6]]), 3.6, taper=False, vary=0.42, step=24), LINE_DARK)
    for d in marks:
        layer.put(stroke(wobble(resample(flatten(d, 20), 2.0), 0.6, 10), 2.6), FUR_SHADE)


def paint_hat():
    hat = Layer()
    top = "M192 208 C170 76 284 -82 450 -96 C594 -108 702 -44 756 52 C706 20 664 62 696 192"
    cone_pts = np.vstack([flatten(top), flatten("M696 192 C560 100 340 100 192 208")])
    cone = fill(wobble(resample(cone_pts, 2.0, closed=True), 1.2, 40))
    hat.put(cone, RED)
    shade = fill(flatten("M520 -110 C640 -100 720 -40 770 60 C706 20 664 62 700 200 C690 70 640 -40 520 -110"))
    hat.put(cv2.min(shade, cone), SHADE)
    under = fill(flatten("M610 60 C640 40 690 20 756 52 C706 20 664 62 696 192 C660 150 630 110 610 60"))
    hat.put(cv2.min(under, cone), SHADE)
    hat.put(stroke(wobble(resample(flatten(top), 2.0), 1.4, 34), 4.2, taper=False), LINE_RED)
    hat.put(stroke(wobble(resample(flatten("M636 -14 C664 14 678 52 680 96"), 2.0), 0.8, 14), 3.4), LINE_RED)
    hat.put(stroke(wobble(resample(flatten("M262 96 C270 70 284 46 300 28"), 2.0), 0.6, 12), 3.0), LINE_RED, 0.55)
    p0, p1, p2 = np.array([196, 216]), np.array([440, 62]), np.array([694, 198])
    brim = []
    for t in np.linspace(0, 1, 9):
        x, y = (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t * t * p2
        brim.append((x + rng.uniform(-6, 6), y + rng.uniform(-7, 7), rng.uniform(36, 50), rng.uniform(31, 41), rng.uniform(-25, 25)))
    fur(hat, brim, ["M300 168 C312 178 326 180 338 172", "M470 128 C484 138 500 138 512 130", "M610 168 C620 178 634 178 644 170"])
    fur(hat, [(762, 70, 38, 34, 10), (736, 88, 24, 22, 0), (788, 90, 22, 20, 0), (764, 42, 24, 20, 0), (790, 60, 18, 18, 0)], ["M746 96 C756 104 770 104 780 96"])
    return hat.image()


def paint_ribbon():
    bow = Layer()

    def shape(d, colour, w=3.4):
        p = wobble(resample(flatten(d, 30), 2.0, closed=True), 0.8, 18)
        bow.put(fill(p), colour)
        bow.put(stroke(np.vstack([p, p[:5]]), w, taper=False, vary=0.4, step=16), LINE_RED)

    shape("M424 588 C470 606 556 606 604 588 L606 606 C558 626 468 626 422 606 L424 588", RED)
    shape("M506 612 L482 668 L500 659 L511 678 L522 622 L506 612", SHADE)
    shape("M520 612 L549 664 L534 657 L529 678 L510 622 L520 612", RED)
    shape("M512 608 C488 572 450 570 444 596 C440 624 480 634 512 614 L512 608", RED)
    shape("M514 608 C538 572 576 570 582 596 C586 624 546 634 514 614 L514 608", RED)
    for d in ["M468 596 C482 600 494 606 504 611", "M558 596 C544 600 532 606 522 611"]:
        bow.put(stroke(wobble(resample(flatten(d, 20), 2.0), 0.5, 10), 2.8), LINE_RED)
    shape("M500 598 C508 594 520 594 527 599 C530 608 529 618 525 624 C517 628 507 627 500 623 C497 615 497 606 500 598", (222, 84, 102))
    # the ribbon lies inside her box, so it is cut to the parts' frame and stacks exactly like one
    return bow.image().crop((0, TOP, W, H))


def part(name):
    return Image.open(os.path.join(PARTS, f"{name}.webp")).convert("RGBA")


def save(im, name):
    path = os.path.join(OUT, f"{name}.webp")
    im.save(path, "WEBP", quality=QUALITY, method=6)
    return path


def bbox(im):
    return im.split()[-1].getbbox()


def main():
    base = part("base")
    if base.size != (W, BOX):
        raise SystemExit(f"the hat is drawn for {W}x{BOX} parts, these are {base.size[0]}x{base.size[1]}")
    os.makedirs(OUT, exist_ok=True)

    # the hat first: the seed is spent in this order
    hat = paint_hat()
    ribbon = paint_ribbon()

    # export.py's idle, with the ribbon on the jar and the hat on top, her box TOP px down the taller canvas
    flat = Image.new("RGBA", (W, H))
    for name in ("base", "jar-4", "ribbon", "eyes-normal", "brows-neutral", "mouth-closed"):
        flat.alpha_composite(ribbon if name == "ribbon" else part(name), (0, TOP))
    flat.alpha_composite(hat)

    # the whole figure, hat and all, scaled into idle's frame and standing on its bottom edge, as the dock scales her stack
    iw, ih = IDLE_SIZE
    span = H * iw / ih
    wide = Image.new("RGBA", (W + 2 * W, H))
    wide.alpha_composite(flat, (W, 0))
    idle = wide.resize(IDLE_SIZE, Image.LANCZOS, box=(W + W / 2 - span / 2, 0, W + W / 2 + span / 2, H))

    # export.py's bust, a square from the top of the drawing to under the jar's rim centred on her eyes, grown and moved only as far as the hat needs
    jar_top = min(bbox(part(f"jar-{i}"))[1] for i in range(5)) + TOP
    eyes = bbox(part("eyes-normal"))
    hat_box = bbox(hat)
    top = bbox(flat)[1]
    side = max(jar_top + BUST_BELOW - top, hat_box[2] - hat_box[0] + 2 * BUST_PAD)
    middle = (eyes[0] + eyes[2]) / 2
    left = min(max(middle - side / 2, hat_box[2] + BUST_PAD - side), hat_box[0] - BUST_PAD)
    bust = flat.crop((round(left), top, round(left) + side, top + side)).resize((BUST_SIDE, BUST_SIDE), Image.LANCZOS)

    paths = [save(hat, "hat"), save(ribbon, "ribbon"), save(idle, "idle"), save(bust, "bust")]
    digest = hashlib.sha1()
    for path in paths:
        with open(path, "rb") as f:
            digest.update(f.read())

    with io.open(GEOMETRY, "w", encoding="utf-8", newline="\n") as f:
        f.write("// generated by tools/daisu/xmas.py; do not edit by hand\n")
        f.write("// how far the hat reaches above her drawing, as a share of the drawing's height\n")
        f.write(f"export const HAT_HEADROOM = {round(TOP / BOX, 5)};\n\n")
        f.write("// changes whenever one of the christmas drawings does, so a browser or the cdn holding an older one fetches this one\n")
        f.write(f'export const XMAS_VERSION = "{digest.hexdigest()[:8]}";\n')

    total = sum(os.path.getsize(p) for p in paths)
    print(f"hat + ribbon + idle + bust, {total} bytes ({total // 1024} KB), bust square {side}px from x {round(left)}")


main()
