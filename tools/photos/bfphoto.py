"""Befunde in frei lizenzierte Augenfotos einfügen. Jede Variante liefert Bild + Lösungswerte."""
import json, math, os, cv2, numpy as np
D = os.environ.get("BF_PHOTOS", "/home/claude/work/photos_dl/")  # Arbeitsordner: base/ (Grundfotos), gen/ (Ergebnis)
HERE = os.path.dirname(os.path.abspath(__file__))
G = json.load(open(HERE + "/geo.json")); A = json.load(open(HERE + "/geo2.json"))  # Iris (Mitte, Radius) und Lidkanten je Grundfoto
# ---------- Grundwerkzeuge ----------
def load(f): return cv2.cvtColor(cv2.imread(f), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
def save(f, im, q=80): cv2.imwrite(f, cv2.cvtColor((np.clip(im, 0, 1) * 255).astype(np.uint8), cv2.COLOR_RGB2BGR), [cv2.IMWRITE_JPEG_QUALITY, q])
def snoise(shape, cell, rng):
    h, w = shape; n = rng.uniform(0, 1, (h // max(1, int(cell)) + 3, w // max(1, int(cell)) + 3)).astype(np.float32)
    n = cv2.resize(cv2.GaussianBlur(n, (0, 0), 1), (w, h), interpolation=cv2.INTER_CUBIC)[:h, :w]
    return (n - n.min()) / max(1e-4, n.max() - n.min())
def blob(shape, cx, cy, rx, ry, rot, irr, feather, rng):
    h, w = shape; t = np.linspace(0, 2 * np.pi, 140, endpoint=False)
    k = 1 + sum(rng.uniform(-irr, irr) / (j * .7) * np.cos(j * t + rng.uniform(0, 6.3)) for j in range(2, 8))
    x = cx + rx * k * np.cos(t) * math.cos(rot) - ry * k * np.sin(t) * math.sin(rot); y = cy + rx * k * np.cos(t) * math.sin(rot) + ry * k * np.sin(t) * math.cos(rot)
    m = np.zeros((h * 3, w * 3), np.uint8); cv2.fillPoly(m, [np.stack([x * 3, y * 3], 1).astype(np.int32)], 255, cv2.LINE_AA)
    m = cv2.resize(m, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    return cv2.GaussianBlur(m, (0, 0), feather) if feather > 0 else m
def wander(rng, x0, y0, x1, y1, amp, n=40):
    t = np.linspace(0, 1, n); dx, dy = x1 - x0, y1 - y0; L = math.hypot(dx, dy) or 1; nx, ny = -dy / L, dx / L
    o = amp * (np.sin(t * rng.uniform(2, 5) * math.pi + rng.uniform(0, 6)) * .7 + np.sin(t * rng.uniform(7, 13) * math.pi + rng.uniform(0, 6)) * .3) * np.sin(t * math.pi) ** .5
    return list(zip(x0 + dx * t + nx * o, y0 + dy * t + ny * o))
def lines(shape, segs, blur=.5):
    h, w = shape; S = 3; lay = np.zeros((h * S, w * S), np.uint8)
    for pts, wd in segs: cv2.polylines(lay, [(np.array(pts) * S).astype(np.int32)], False, 255, max(1, int(round(wd * S))), cv2.LINE_AA)
    return cv2.GaussianBlur(cv2.resize(lay, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255, (0, 0), blur)
def spec(im): return cv2.GaussianBlur(((im.max(2) > .88) & (im.min(2) > .78)).astype(np.float32), (0, 0), 1.2)
def shade_of(im, m, s=1.0, lo=.5, hi=1.5):
    lum = cv2.GaussianBlur(im.mean(2), (0, 0), s); sel = m > .4
    ref = float(np.median(lum[sel])) if sel.sum() > 10 else float(lum.mean()); return np.clip(lum / max(ref, .03), lo, hi)[..., None]
def grain(im, m, rng, k=.5):
    hp = im - cv2.GaussianBlur(im, (0, 0), 1.2); return rng.normal(0, float(hp.std()) * k, im.shape).astype(np.float32) * m[..., None]
def mix(im, res, a): return im * (1 - a[..., None]) + res * a[..., None]
def cr_spline(pts, n=12):
    P = np.array(pts, np.float64); P = np.vstack([P[0], P, P[-1]]); out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1], P[i], P[i + 1], P[i + 2]
        for t in np.linspace(0, 1, n, endpoint=False):
            out.append(.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(P[-2]); return np.array(out)
def smooth_path(r, x0, y0, x1, y1, curv=.12, n=40):
    t = np.linspace(0, 1, n); dx, dy = x1 - x0, y1 - y0; L = math.hypot(dx, dy) or 1; nx, ny = -dy / L, dx / L
    o = L * (curv * r.uniform(-1, 1) * np.sin(t * math.pi) + curv * .4 * r.uniform(-1, 1) * np.sin(t * 2 * math.pi + r.uniform(0, 3)) + .012 * np.sin(t * r.uniform(8, 14) * math.pi + r.uniform(0, 6)))
    return list(zip(x0 + dx * t + nx * o, y0 + dy * t + ny * o))
def rwalk(r, x0, y0, x1, y1, amp, n=40):
    """unregelmäßig geschlängelter Weg: geglättetes Zufallsrauschen quer zur Richtung"""
    t = np.linspace(0, 1, n); dx, dy = x1 - x0, y1 - y0; L = math.hypot(dx, dy) or 1; nx, ny = -dy / L, dx / L
    o = np.cumsum(r.normal(0, 1, n)); o = np.convolve(o - np.linspace(o[0], o[-1], n), np.ones(5) / 5, "same"); o = o / (np.abs(o).max() or 1) * amp * np.sin(t * math.pi) ** .6
    return list(zip(x0 + dx * t + nx * o, y0 + dy * t + ny * o))
def tree(r, x0, y0, x1, y1, w, mm, depth=2):
    """Gefäß mit Verjüngung und Ästen: Liste (Punkte, Breite)"""
    pts = smooth_path(r, x0, y0, x1, y1); n = len(pts); segs = [(pts[:n // 2 + 1], w), (pts[n // 2:int(n * .8) + 1], w * .75), (pts[int(n * .8):], w * .5)]
    if depth > 0:
        for _ in range(int(r.integers(1, 3))):
            j = int(r.integers(n // 4, n - 6)); bx, by = pts[j]; ang = math.atan2(pts[j + 1][1] - by, pts[j + 1][0] - bx) + r.choice([-1, 1]) * r.uniform(.35, .9)
            L = math.hypot(x1 - x0, y1 - y0) * r.uniform(.2, .45); segs += tree(r, bx, by, bx + math.cos(ang) * L, by + math.sin(ang) * L, w * .6, mm, depth - 1)
    return segs
# ---------- Gefäße: gerichteter Zufallsweg + Absorption wie Hämoglobin ----------
def adiff(a, b): return math.atan2(math.sin(a - b), math.cos(a - b))
def vwalk(r, x, y, ang, mm, L, w0, w1, curv=.1, step=.1, bp=.03, target=None, pull=.06, stop=None, segs=None, depth=0, maxd=2, bfrom=0.0, inten=1.0):
    """ein Gefäß ab (x, y) in Richtung ang; L, w0, w1 in mm; target(x, y) -> Zielwinkel; stop(x, y) -> True beendet"""
    if segs is None: segs = []
    n = max(3, int(L / step)); pts = [(x, y)]; ws = []; turn = 0.0
    for i in range(n):
        turn = turn * .8 + r.normal(0, curv); ang += turn * .6
        if target is not None: ang += pull * adiff(target(x, y), ang)
        x += math.cos(ang) * step * mm; y += math.sin(ang) * step * mm; w = (w0 + (w1 - w0) * i / n) * mm
        pts.append((x, y)); ws.append(w)
        if stop is not None and stop(x, y): break
        if depth < maxd and i > bfrom * n and r.random() < bp:
            vwalk(r, x, y, ang + r.choice([-1, 1]) * r.uniform(.45, 1.1), mm, (n - i) * step * r.uniform(.3, .75), w / mm * .72, w1 * .85, curv * 1.15, step, bp * .6, target, pull, stop, segs, depth + 1, maxd, 0, inten * r.uniform(.7, 1))
    if len(pts) > 2: segs.append((pts, ws + [ws[-1]], inten))
    return segs
def vdens(sh, segs, blur=.6):
    """Gefäßdichte 0..1 (Linien mit wechselnder Breite, 3-fach überabgetastet)"""
    h, w = sh; S = 3; lay = np.zeros((h * S, w * S), np.uint8)
    for sg in segs:
        pts, ws = sg[0], sg[1]; v = int(255 * (sg[2] if len(sg) > 2 else 1)); P = np.round(np.asarray(pts) * S * 4).astype(np.int64)
        if np.isscalar(ws): ws = [ws] * len(P)
        for i in range(len(P) - 1):
            cv2.line(lay, (int(P[i][0]), int(P[i][1])), (int(P[i + 1][0]), int(P[i + 1][1])), v, max(1, int(round(ws[i] * S))), cv2.LINE_AA, 2)
    D = cv2.resize(lay, (w, h), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
    return cv2.GaussianBlur(D, (0, 0), blur) if blur > 0 else D
HB = np.array([.28, 1.55, 1.35], np.float32)
def absorb(im, D, k=1.0, col=HB, glow=0.0):
    """Blut absorbiert Grün und Blau: dünn = rosa, dick = dunkelrot; glow = etwas Rot-Streuung (sichtbar auf dunkler Iris)"""
    out = im * np.exp(-(D * k)[..., None] * col)
    return out + (D * glow)[..., None] * np.array([.45, .04, .05], np.float32) if glow else out
def conj_net(b, r, n, w0, rmin=(.4, 1.6), seed_d=(4.5, 8.5), curv=.05, bp=.035, angs=None, inten=(.45, 1.0)):
    """Bindehautgefäße: kommen unter den Lidern bzw. aus den Winkeln hervor und laufen geschlängelt Richtung Limbus"""
    mm = b.mm; segs = []
    tgt = lambda x, y: math.atan2(b.cy - y, b.cx - x)
    for i in range(n):
        a = angs(r) if angs else r.uniform(0, 2 * math.pi); d0 = b.R + r.uniform(*seed_d) * mm; x, y = b.cx + math.cos(a) * d0, b.cy + math.sin(a) * d0
        stopd = b.R + r.uniform(*rmin) * mm
        big = r.random() < .3
        vwalk(r, x, y, tgt(x, y) + r.normal(0, .35), mm, (d0 - stopd) / mm * 1.7, w0 * (r.uniform(1.1, 1.6) if big else r.uniform(.35, .8)), .012, curv, .1, bp, tgt, .05, lambda x, y, s=stopd: math.hypot(x - b.cx, y - b.cy) < s, segs, inten=r.uniform(*inten) * (1 if big else .8))
    return segs
def micro_net(b, r, n, mask_fn=None, wr=(.01, .022), inten=(.22, .55), L=(.6, 2.0), curv=.07):
    """feines Kapillarnetz: kurze, stark geschlängelte, blasse Gefäße"""
    mm = b.mm; segs = []
    for _ in range(n):
        for _t in range(20):
            a = r.uniform(0, 2 * math.pi); d = b.R + r.uniform(.4, 7) * mm; x, y = b.cx + math.cos(a) * d, b.cy + math.sin(a) * d
            if b.visible(x, y, .5) and (mask_fn is None or mask_fn(x, y)): break
        else: continue
        vwalk(r, x, y, r.uniform(0, 2 * math.pi), mm, r.uniform(*L), r.uniform(*wr), wr[0] * .8, curv, .07, .06, None, 0, None, segs, maxd=1, inten=r.uniform(*inten))
    return segs
def bump(im, h, mask=None, L=(-.2, -.42, .88), gloss=.12, k=.65):
    """Wölbung aus Höhenkarte h (in Pixeln): Lambert-Schattierung, Licht von oben, leichter Glanz"""
    gx = cv2.Sobel(h, cv2.CV_32F, 1, 0, ksize=3) / 8; gy = cv2.Sobel(h, cv2.CV_32F, 0, 1, ksize=3) / 8
    Lx, Ly, Lz = L; n = np.sqrt(gx * gx + gy * gy + 1); sh = (-gx * Lx - gy * Ly + Lz) / n / Lz
    sh = 1 + (np.clip(sh, .45, 1.35) - 1) * k; gl = np.clip(sh - 1.04, 0, 1) * gloss * 5
    if mask is not None: sh = 1 + (sh - 1) * mask; gl = gl * mask
    warm = np.where(sh[..., None] < 1, sh[..., None] ** np.array([.75, 1.05, 1.2]), sh[..., None])
    return im * warm + gl[..., None]
def dome(b, cx, cy, rx, ry, rot, H, rng, irr=.06):
    """glatte Kuppel (Höhe H Pixel) mit leicht unregelmäßigem Rand"""
    dx, dy = b.xx - cx, b.yy - cy; u = (dx * math.cos(rot) + dy * math.sin(rot)) / rx; v = (-dx * math.sin(rot) + dy * math.cos(rot)) / ry
    a = np.arctan2(v, u); k = 1 + sum(rng.uniform(-irr, irr) * np.cos(j * a + rng.uniform(0, 6.3)) for j in range(2, 5))
    q = (u * u + v * v) / (k * k); return (H * np.exp(-q * 1.6)).astype(np.float32)
# ---------- Grundbild ----------
class Base:
    def __init__(s, key):
        s.key = key; s.im = load(D + "base/" + key); s.g = G[key]; s.a = A[key]; s.eye = s.a["eye"]; s.h, s.w = s.im.shape[:2]
        s.R = s.g["R"]; s.cx = s.g["cx"]; s.cy = s.g["cy"]; s.mm = s.R / 6
        s.upS = cr_spline(sorted(s.a["up"])); s.loS = cr_spline(sorted(s.a["lo"]))
        m = np.zeros((s.h, s.w), np.uint8); cv2.fillPoly(m, [np.concatenate([s.upS, s.loS[::-1]]).astype(np.int32)], 255, cv2.LINE_AA)
        s.em = cv2.GaussianBlur(m.astype(np.float32) / 255, (0, 0), 1.5)
        yy, xx = np.mgrid[0:s.h, 0:s.w]; s.d = np.hypot(xx - s.cx, yy - s.cy); s.ang = np.arctan2(yy - s.cy, xx - s.cx); s.xx, s.yy = xx, yy
        s.iris = np.clip((s.R - s.d) / 1.5 + .5, 0, 1).astype(np.float32)
        s.scl = s.em * (1 - s.iris); s.cor = s.em * s.iris; s.skin = 1 - cv2.GaussianBlur(m.astype(np.float32) / 255, (0, 0), 3)
        s.x0 = min(p[0] for p in s.a["up"] + s.a["lo"]); s.x1 = max(p[0] for p in s.a["up"] + s.a["lo"])
    def P(s, hour, dist):
        a = hour / 12 * 2 * math.pi - math.pi / 2; return s.cx + math.cos(a) * dist, s.cy + math.sin(a) * dist
    def hour_at(s, x, y):
        a = math.atan2(y - s.cy, x - s.cx); h = round(((a + math.pi / 2) / (2 * math.pi) * 12) % 12); return h or 12
    def visible(s, x, y, need=.9): xi, yi = int(round(x)), int(round(y)); return 0 <= xi < s.w and 0 <= yi < s.h and s.em[yi, xi] >= need
    def nasal_hour(s): return 3 if s.eye == "R" else 9
    def temporal_hour(s): return 9 if s.eye == "R" else 3
    def lid_curve(s, up): return (s.upS if up else s.loS).astype(np.float32)
    def lid_pt(s, tt, up):
        pts = s.lid_curve(up); x = s.x0 + (s.x1 - s.x0) * tt; y = float(np.interp(x, pts[:, 0], pts[:, 1])); return x, y
    def lid_normal(s, tt, up):
        x1, y1 = s.lid_pt(max(0, tt - .01), up); x2, y2 = s.lid_pt(min(1, tt + .01), up); dx, dy = x2 - x1, y2 - y1; L = math.hypot(dx, dy) or 1
        nx, ny = -dy / L, dx / L
        if (up and ny > 0) or (not up and ny < 0): nx, ny = -nx, -ny
        return nx, ny
def cat(v, lims): return sum(v > l for l in lims)
def clear(v, ths, d=.2):
    """Wert aus dem Grenzbereich einer Größenklasse schieben (sonst wirkt „ca. 3,0 mm“ widersprüchlich zur Klasse)"""
    for t in ths:
        if abs(v - t) < d: v = t - d if v < t else t + d
    return v
# ---------- Befunde ----------
def pigment(b, r, im, loc, sus):
    """Nävus oder Melanom-Verdacht an Iris oder Bindehaut; Werte passend zu bfPigF"""
    mm = b.mm; sh = im.shape[:2]; p = dict(loc=loc, sus=sus)
    pool = ["gr", "hoehe", "rand", "farbe", "aus", "ect"] if loc == "iri" else ["hoehe", "form", "rand", "farbe"]
    w = []
    if sus: w.append("gef" if loc == "iri" else "feed"); k = 1 + int(r.integers(0, 3)); pl = pool[:]; r.shuffle(pl); w += pl[:k]
    if loc == "iri" and sus and "gr" not in w and r.random() < .5: w.append("gr")
    has = lambda x: x in w
    size = (r.uniform(3.6, 5.2) if has("gr") else r.uniform(2.6, 2.95) if sus else r.uniform(1.4, 2.6)) if loc == "iri" else (r.uniform(5.4, 7) if sus else r.uniform(1.8, 4.6))
    size = clear(size, [3, 5]); gr = cat(size, [2.999, 5.0]); form = 2 if has("form") or (loc == "iri" and has("rand") and r.random() < .5) else int(r.integers(0, 2))
    rand = 1 if has("rand") else 0; farbe = 2 if has("farbe") else (1 if (loc == "iri" and sus) else int(r.integers(0, 2))); hoehe = 1 if has("hoehe") else 0
    bes = []
    if loc == "iri": bes = [i for i, x in enumerate(["gef", "pup", "ect", "aus"]) if has(x)]
    else:
        if not w and r.random() < .7: bes.append(0)
        if has("feed"): bes.append(1)
    R = size * mm / 2; irr = .35 if form == 2 else (.06 if loc == "iri" else .16); rx, ry = (R, R * .96) if form == 0 else (R, R * .68) if form == 1 else (R, R * .8)
    for _ in range(80):
        if loc == "iri":
            hour = int(r.integers(1, 13)); rp = b.R * .3
            dist = (rp + R * .6) if has("ect") else r.uniform(min(b.R * .5, rp + R + 4), max(rp + R + 5, b.R - R * .8))
        else:
            abst = 1 if (not sus and r.random() < .3) else 0; hour = int(r.choice([2, 3, 4, 8, 9, 10] if (gr == 0 and abst == 0) else [3, 9]))
            if sus: hour = int(r.choice([2, 3, 4, 8, 9, 10]))
            limb = r.uniform(2.6, 3.6) if abst else r.uniform(.15, .45); dist = b.R + limb * mm + R * (.85 if sus else 1)
        x, y = b.P(hour, dist)
        spf = float((spec(im)[int(max(0, y - R)):int(y + R), int(max(0, x - R)):int(x + R)]).mean()) if R > 1 else 0
        nd = .5 if (loc == "bin" and sus) else .9
        ok = spf < .02 and b.visible(x, y) and all(b.visible(*b.P(hour + dh, dist + dd), nd) for dh, dd in [(0, R * (.7 if nd < .9 else 1)), (0, -R * .5), (.6 * R / dist * 12 / (2 * math.pi) * 2, 0), (-.6 * R / dist * 12 / (2 * math.pi) * 2, 0)])
        if ok: break
    else: return None
    a = math.atan2(y - b.cy, x - b.cx); rot = a + math.pi / 2 if form == 1 else r.uniform(0, 3.14)
    m = blob(sh, x, y, rx, ry, rot, irr, max(1.5, R * (.25 if rand else .1 if loc == "iri" else .14)), r)
    if loc == "bin":
        for _ in range(int(r.integers(1, 3))):
            ox, oy = r.uniform(-.45, .45) * rx, r.uniform(-.4, .4) * ry
            m = np.maximum(m, blob(sh, x + ox, y + oy, rx * r.uniform(.45, .7), ry * r.uniform(.45, .7), r.uniform(0, 3), irr, max(1.5, R * .14), r))
    if rand: m = np.clip(m * ((.6 + .6 * snoise(sh, max(2, R / 5), r)) if loc == "iri" else (.8 + .4 * snoise(sh, max(2, R / 5), r))), 0, 1)
    region = b.iris * (b.d > b.R * .3) if loc == "iri" else b.scl
    m = m * region * (1 - spec(im)) * (b.em if loc == "iri" else 1)
    m = np.minimum(m, .9 if loc == "iri" else .9) * ((.82 + .18 * snoise(sh, max(2, R / 4), r)) if loc == "iri" else np.clip(.62 + .45 * snoise(sh, max(2, R / 2.5), r) * (.6 + .4 * snoise(sh, max(2, R / 6), r)), 0, 1))
    if loc == "bin" and sus: m = np.clip(m * 1.4, 0, .93)
    ilum = float(im[b.iris > .9].mean()) if loc == "iri" else .8
    dk = (.62 if (loc == "iri" and ilum < .38) else 1.0) * (.58 if (loc == "iri" and sus) else 1.0)
    if loc == "iri" and sus: m = np.clip(m * 1.15, 0, .93)
    cols = [np.array([.50, .34, .21]) * dk, np.array([.28, .17, .10]) * dk, None, np.array([.72, .55, .45])]
    if loc == "bin": cols[0], cols[1] = np.array([.55, .38, .26]) * (.6 if sus else 1), np.array([.34, .18, .08]) * (.6 if sus else 1)
    if farbe == 2:
        v = snoise(sh, max(2, R / 2.5), r)[..., None]; c = np.array([.48, .31, .19]) * dk * (1 - v) + np.array([.08, .045, .03]) * v
    else: c = cols[farbe] * np.ones((1, 1, 3))
    c = c * ((.78 + .44 * snoise(sh, max(2, R / 7), r)[..., None]) if loc == "iri" else (.7 + .6 * snoise(sh, max(2, R / 3), r)[..., None]))
    if loc == "bin" and farbe == 3: c = np.array([.78, .58, .52]) * np.ones((1, 1, 3))
    sh_ = shade_of(im, m, .6, .45, 1.6) ** (1.3 if loc == "iri" else .8)
    res = c.astype(np.float32) * sh_
    if hoehe:
        dm = blob(sh, x, y, rx * .85, ry * .85, rot, irr * .5, R * .35, r)
        hl = blob(sh, x - R * .25, y - R * .3, rx * .35, ry * .25, rot, .1, R * .2, r)
        res = res * (.86 + .2 * dm[..., None]) + hl[..., None] * .14
    if loc == "bin" and 0 in bes:
        for _ in range(int(r.integers(3, 7))):
            u, v = r.uniform(-.55, .55) * rx, r.uniform(-.5, .5) * ry; px, py = x + u * math.cos(rot) - v * math.sin(rot), y + u * math.sin(rot) + v * math.cos(rot); rr = r.uniform(.1, .22) * mm
            cy_ = blob(sh, px, py, rr, rr * r.uniform(.7, 1), r.uniform(0, 3), .15, .9, r); res = res * (1 - cy_[..., None] * .5) + cy_[..., None] * (im * .55 + .3) * .5
            res = res + blob(sh, px - rr * .3, py - rr * .35, rr * .3, rr * .22, 0, .05, .5, r)[..., None] * .12
    out = mix(im, res, m)
    if loc == "iri" and sus:
        hgt = dome(b, x, y, rx * 1.05, ry * 1.05, rot, R * (.45 if hoehe else .2), r, .2) * b.cor
        out = bump(out, hgt, b.cor, gloss=.1, k=.9)
    if loc == "bin":
        # normale Bindehautgefäße ziehen am Herd vorbei bzw. darüber
        out = absorb(out, vdens(sh, conj_net(b, r, 10, .05, rmin=(.3, 1.2)), max(.55, mm * .02)) * b.scl * np.clip((b.d - b.R) / (1.5 * mm), 0, 1), .8)
    if has("gef"):
        segs = []; ins = lambda px, py: (((px - x) * math.cos(rot) + (py - y) * math.sin(rot)) / rx) ** 2 + ((-(px - x) * math.sin(rot) + (py - y) * math.cos(rot)) / ry) ** 2 > .85
        for _ in range(int(r.integers(4, 8))):
            u, v = r.uniform(-.6, .6), r.uniform(-.6, .6); px, py = x + u * rx, y + v * ry
            vwalk(r, px, py, r.uniform(0, 2 * math.pi), mm, r.uniform(.8, 2.0), r.uniform(.028, .042), .02, .08, .08, .1, lambda qx, qy: math.atan2(y - qy, x - qx), .03, ins, segs, maxd=1, inten=r.uniform(.45, .8))
        out = absorb(out, vdens(sh, segs, max(.6, mm * .02)) * b.em, 1.1, glow=.2)
    if has("feed"):
        segs = []
        for k_ in range(int(r.integers(2, 5))):
            ang = a + r.uniform(-1, 1); L = r.uniform(3.5, 6.5) * mm; sx, sy = x + math.cos(ang) * (R + L), y + math.sin(ang) * (R + L) * .8
            ex, ey = x + r.uniform(-.4, .4) * rx, y + r.uniform(-.4, .4) * ry
            vwalk(r, sx, sy, math.atan2(ey - sy, ex - sx), mm, (R + L) / mm * 1.3, r.uniform(.07, .1), .045, .06, .1, .012, lambda qx, qy, ex=ex, ey=ey: math.atan2(ey - qy, ex - qx), .06, lambda qx, qy, ex=ex, ey=ey: math.hypot(qx - ex, qy - ey) < R * .25, segs, maxd=1, inten=r.uniform(.65, .95))
        out = absorb(out, vdens(sh, segs, max(.8, mm * .03)) * np.clip(b.scl + m, 0, 1), 1.5)
    if has("aus"):
        for _ in range(int(r.integers(14, 26))):
            ang = math.pi / 2 + r.uniform(-1.1, 1.1); dd = r.uniform(.35, .95) * b.R; px, py = b.cx + math.cos(ang) * dd, b.cy + math.sin(ang) * dd; rr = r.uniform(.03, .06) * mm
            dot = blob(sh, px, py, rr, rr, 0, .1, .6, r) * b.cor; out = mix(out, out * np.array([.45, .38, .32]), dot * .75)
    if has("ect"):
        rp = b.R * .3; arc = np.clip(1 - np.abs(b.d - rp * 1.1) / (mm * .3), 0, 1) * (np.abs(np.angle(np.exp(1j * (b.ang - a)))) < .5) * b.cor
        out = mix(out, np.array([.22, .12, .07]) * np.ones_like(out), cv2.GaussianBlur(arc.astype(np.float32), (0, 0), 1) * .85)
    out = out + grain(im, m, r, .5)
    p.update(hour=b.hour_at(x, y), size=round(size, 1), gr=int(gr), form=form, rand=rand, farbe=farbe, hoehe=hoehe, bes=bes, w=w, eins=1 if w else 0, vorg=1 if w else 0)
    if loc == "bin": p.update(abst=abst, limb=round(limb, 1))
    return out, p, (x, y), size * 1.8
def ephelis(b, r, im):
    mm = b.mm; sh = im.shape[:2]; n = 1 if r.random() < .3 else int(r.integers(3, 8)); m = np.zeros(sh, np.float32); pts = []
    for _ in range(300):
        if len(pts) >= n: break
        a = r.uniform(0, 2 * math.pi); dd = r.uniform(.45, .9) * b.R; x, y = b.cx + math.cos(a) * dd, b.cy + math.sin(a) * dd
        if not b.visible(x, y) or any(math.hypot(x - q[0], y - q[1]) < 1.2 * mm for q in pts): continue
        rr = r.uniform(.12, .32) * mm; m = np.maximum(m, blob(sh, x, y, rr, rr * r.uniform(.7, 1), r.uniform(0, 3), .15, .7, r)); pts.append((x, y))
    m = np.minimum(m * b.cor * (1 - spec(im)), .88)
    res = np.array([.24, .14, .08], np.float32) * shade_of(im, m, .6, .5, 1.5) ** 1.2
    out = mix(im, res, m) + grain(im, m, r, .4); zx = sum(q[0] for q in pts) / len(pts); zy = sum(q[1] for q in pts) / len(pts)
    return out, dict(anz=0 if n == 1 else 1, dots=[0] * n), (zx, zy) if n == 1 else (b.cx, b.cy), 4 if n == 1 else 12.5
def ell_ok(b, x, y, rx, ry, rot, k=1.12, need=.97, n=16):
    """liegt die ganze Ellipse (etwas vergrößert) frei in der Lidspalte?"""
    for i in range(n):
        t = i / n * 2 * math.pi; u, v = math.cos(t) * rx * k, math.sin(t) * ry * k
        if not b.visible(x + u * math.cos(rot) - v * math.sin(rot), y + u * math.sin(rot) + v * math.cos(rot), need): return False
    return True
def zyste(b, r, im):
    mm = b.mm; sh = im.shape[:2]; size = clear(r.uniform(2.2, 5), [3, 5]); gr = cat(size, [2.999, 5.0]); form = int(r.random() < .6); abst = int(r.random() < .35)
    R = size * mm / 2; ell = r.uniform(.8, .93) if form == 0 else r.uniform(.45, .7); tang = r.random() < .6; sp = spec(im)
    for _ in range(120):
        hour = float(r.choice([2, 3, 4, 8, 9, 10] if abst == 0 and gr == 0 else [3, 9, 2.5, 3.5, 8.5, 9.5])); limb = r.uniform(2.6, 3.6) if abst else r.uniform(.15, .45)
        a = hour / 12 * 2 * math.pi - math.pi / 2; rad = R * ell if tang else R; rot = a + (math.pi / 2 if tang else 0) + r.uniform(-.25, .25)
        x, y = b.P(hour, b.R + limb * mm + rad)
        box = im[int(max(0, y - R * 1.3)):int(y + R * 1.3), int(max(0, x - R * 1.3)):int(x + R * 1.3)]
        if ell_ok(b, x, y, R, R * ell, rot) and float(sp[int(max(0, y - R)):int(y + R), int(max(0, x - R)):int(x + R)].mean()) < .03 and float((box.mean(2) < .3).mean()) < .01: break
    else: return None
    m = blob(sh, x, y, R, R * ell, rot, .08 if form else .05, 1.0, r)
    if False:
        for sgn in (-1, 1):
            ox, oy = math.cos(rot) * R * .42 * sgn, math.sin(rot) * R * .42 * sgn; m = np.maximum(m, blob(sh, x + ox, y + oy, R * .58, R * ell * r.uniform(.9, 1.08), rot + r.uniform(-.2, .2), .06, 1.0, r))
    m = m * b.scl
    k = .87; mx = (x + (b.xx - x) * k).astype(np.float32); my = (y + (b.yy - y) * k).astype(np.float32)
    lens = cv2.remap(im, mx, my, cv2.INTER_LINEAR); tint = np.array([1.0, .99, .95 if r.random() < .5 else 1.0], np.float32)
    res = (lens * .9 + .07) * tint
    inner = cv2.GaussianBlur(m, (0, 0), max(1.5, R * .12)); rim = np.clip(m - inner, 0, 1) * 2
    res = res * (1 - rim[..., None] * .14)
    hl = blob(sh, x - R * .3, y - R * ell * .4, R * .22, R * ell * .1, rot - .4, .1, max(.7, R * .05), r); hl2 = blob(sh, x + R * .3, y + R * ell * .45, R * .18, R * ell * .06, rot + .3, .1, 1, r)
    caus = blob(sh, x + R * .05, y + R * ell * .45, R * .5, R * ell * .25, rot, .2, R * .2, r) * m
    res = res + caus[..., None] * .07
    out = mix(im, res, m * .95); out = out + (hl * .6 + hl2 * .2)[..., None] * m[..., None]
    shd = blob(sh, x + R * .08, y + R * ell * .6, R * .95, R * ell * .35, rot, .1, R * .3, r) * (1 - m) * b.scl; out = out * (1 - shd[..., None] * .1)
    segs = []
    for _ in range(int(r.integers(1, 4))):
        t0 = rot + r.uniform(-.5, .5); off = r.uniform(-.6, .6) * R * ell; cx_, cy_ = x - math.sin(rot) * off, y + math.cos(rot) * off
        vwalk(r, cx_ - math.cos(t0) * R * 2.2, cy_ - math.sin(t0) * R * 2.2, t0, mm, R * 4.4 / mm, r.uniform(.04, .07), .03, .025, .1, .02, None, 0, None, segs, maxd=1, inten=r.uniform(.25, .5))
    out = absorb(out, vdens(sh, segs, max(.8, mm * .035)) * b.scl, .9)
    return out + grain(im, m, r, .3), dict(hour=b.hour_at(x, y), abst=abst, limb=round(limb, 1), size=round(size, 1), gr=int(gr), form=form), (x, y), size * 2.4
def pinguecula(b, r, im):
    mm = b.mm; sh = im.shape[:2]; hour = b.nasal_hour() if r.random() < .78 else b.temporal_hour(); a = (hour / 12 * 2 - .5) * math.pi
    L = r.uniform(2.0, 3.4); H = r.uniform(1.6, 2.8); gap = r.uniform(.35, .9); tilt = r.uniform(-.12, .12)
    dx, dy = b.xx - b.cx, b.yy - b.cy; ca, sa = math.cos(a + tilt), math.sin(a + tilt)
    u = (dx * ca + dy * sa - b.R - gap * mm) / (L * mm); v = (-dx * sa + dy * ca) / (H * mm / 2)
    nz = snoise(sh, mm * .6, r) - .5; v = v + nz * .35
    w = np.clip(1 - np.clip(u, 0, 1), 0, 1) ** .75 * np.clip(u / .15, 0, 1) ** .5 * (1 + .3 * (snoise(sh, mm * .9, r) - .5))
    fe = 2.5 / max(4, H * mm / 2); m = np.clip((w - np.abs(v)) / (fe * 4 + .12), 0, 1) * (u > -.05) * b.scl
    m = cv2.GaussianBlur(m.astype(np.float32), (0, 0), max(1.5, mm * .14))
    x0, y0 = b.cx + ca * (b.R + (gap + L * .35) * mm), b.cy + sa * (b.R + (gap + L * .35) * mm)
    if m.sum() < (mm * mm) or not b.visible(x0, y0): return None
    gran = .75 + .5 * snoise(sh, max(2, mm * .12), r) * snoise(sh, mm * .4, r) ** .5
    col = np.array([.93, .9, .72], np.float32) * shade_of(im, m, 2, .75, 1.2) ** .6 * gran[..., None]
    out = mix(im, col, np.clip(m * r.uniform(.45, .62) * (.8 + .4 * snoise(sh, mm * .5, r)), 0, .75))
    out = bump(out, cv2.GaussianBlur(m, (0, 0), mm * .25) * mm * .35, b.scl, gloss=.12, k=.7)
    out = absorb(out, vdens(sh, conj_net(b, r, 5, .05, angs=lambda rr: a + rr.normal(0, .3), rmin=(.2, 1.), inten=(.35, .7)), max(.7, mm * .03)) * b.scl * (1 - m * .85), .9)
    return out + grain(im, m, r, .4), dict(hour=hour, size=round(L, 1), hhb=0, gap=round(gap, 1)), (x0, y0), L * 2.8
def pterygium(b, r, im):
    mm = b.mm; sh = im.shape[:2]; hour = b.nasal_hour() if r.random() < .85 else b.temporal_hour(); a = (hour / 12 * 2 - .5) * math.pi
    ext = clear(float(r.choice([r.uniform(1.1, 1.8), r.uniform(2.3, 3.7), r.uniform(4.3, 5.2)])), [2, 4]); aus = cat(ext, [1.999, 4.0])
    hx, hy = b.P(hour, b.R - ext * mm); side = 1 if math.cos(a) > 0 else -1; bx = b.x1 if side > 0 else b.x0
    up = sorted((p[0], p[1]) for p in b.a["up"]); lo = sorted((p[0], p[1]) for p in b.a["lo"]); xs = bx - side * 30
    yy0 = float(np.interp(xs, *zip(*up))); yy1 = float(np.interp(xs, *zip(*lo))); cyb = (yy0 + yy1) / 2
    base_hw = max((yy1 - yy0) * r.uniform(.3, .42), mm * r.uniform(2.6, 3.6)); hw = r.uniform(1.2, 1.8) * mm
    ax, ay = bx - hx, cyb - hy; L = math.hypot(ax, ay); ux, uy = ax / L, ay / L
    t = ((b.xx - hx) * ux + (b.yy - hy) * uy) / L; v = np.abs(-(b.xx - hx) * uy + (b.yy - hy) * ux)
    tc = np.clip(t, 0, 1.2); w = hw * np.sqrt(np.clip(tc * L / (2.5 * hw), 0, 1)) + (base_hw - hw) * np.clip(tc, 0, 1) ** 1.25
    w = w * (1 + .18 * (snoise(sh, mm * 1.2, r) - .5) + .08 * (snoise(sh, mm * .4, r) - .5)); fe = max(3, mm * .3)
    soft = np.clip(fe * (1.5 + 4 * np.clip(t, 0, 1)), 4, None)
    m = np.clip((w - v) / soft, 0, 1) ** 1.3 * np.clip(t * L / fe + .5, 0, 1)
    m = cv2.GaussianBlur(m.astype(np.float32), (0, 0), 1.2) * b.em; onc = m * b.iris; ons = m * (1 - b.iris)
    ang = math.degrees(math.atan2(uy, ux)); M = cv2.getRotationMatrix2D((hx, hy), ang, 1)
    fib = cv2.GaussianBlur(cv2.warpAffine(cv2.resize(cv2.resize(r.uniform(0, 1, (sh[0] // 3, sh[1] // 40 + 2)).astype(np.float32), (sh[1], sh[0] // 3)), (sh[1], sh[0])), M, (sh[1], sh[0]), borderMode=cv2.BORDER_REFLECT), (0, 0), 1)
    segs = []; n = int(r.integers(7, 11)); px_, py_ = -uy, ux
    if py_ < 0: px_, py_ = -px_, -py_
    for i in range(n):
        f = (i + .5) / n * 2 - 1 + r.uniform(-.06, .06); sx, sy = bx - side * 15, cyb + f * base_hw * .9
        tx, ty = hx + px_ * f * hw * .7 - ux * L * .3, hy + py_ * f * hw * .7 - uy * L * .3
        vwalk(r, sx, sy, math.atan2(ty - sy, tx - sx), mm, L / mm * r.uniform(.75, 1.05), r.uniform(.06, .12), .025, .035, .1, .02, lambda qx, qy, tx=tx, ty=ty: math.atan2(ty - qy, tx - qx), .05, lambda qx, qy: math.hypot(qx - hx, qy - hy) < hw * 1.1, segs, maxd=1, inten=r.uniform(.35, .85))
    V = vdens(sh, segs, max(1.2, mm * .05)) * m
    out = absorb(im, V, 1.5)
    # Gewebe: verdickt, kaum durchsichtig, gelblich-weiß bis fleischfarben
    pink = np.clip(t, 0, 1)[..., None]; flesh = (np.array([.93, .86, .72], np.float32) * (1 - pink * .45) + np.array([.92, .72, .66], np.float32) * pink * .45)
    flesh = flesh * shade_of(im, ons, 3, .65, 1.2) ** .6 * (.9 + .16 * fib[..., None])
    out = mix(out, flesh, ons * r.uniform(.62, .74) * (.75 + .35 * fib) * np.clip(1.2 - np.abs(v / np.maximum(w, 1)) ** 2 * .6, 0, 1))
    grey = np.array([.82, .81, .78], np.float32) * shade_of(im, onc, 3, .7, 1.25) ** .3 * (.93 + .1 * fib[..., None])
    out = mix(out, grey, onc * np.clip(.32 + .25 * (1 - np.clip(t, 0, 1) * L / (ext * mm + 1)), 0, .6))
    cap = np.clip((hw * 1.7 - np.hypot(b.xx - hx, b.yy - hy)) / (hw * .9), 0, 1) * (t < .02) * b.cor * (1 - m)
    out = mix(out, np.array([.74, .74, .73], np.float32) * np.ones_like(out), cv2.GaussianBlur(cap.astype(np.float32), (0, 0), 2) * .3)
    out = bump(out, cv2.GaussianBlur(m, (0, 0), fe) * mm * .5, b.em, gloss=.08, k=.8)
    out = absorb(out, V, .5)
    stocker = int(r.random() < .3)
    if stocker:
        arc = np.clip(1 - np.abs(np.hypot(b.xx - (hx + ux * 2.3 * hw), b.yy - (hy + uy * 2.3 * hw)) - 2.3 * hw - hw * .35) / 1.4, 0, 1) * (t < 0) * (v < hw * 1.3) * b.cor
        out = mix(out, out * np.array([.66, .5, .36]), cv2.GaussianBlur(arc.astype(np.float32), (0, 0), .9) * .55)
    return out + grain(im, m, r, .4), dict(hour=hour, ext=round(ext, 1), aus=int(aus), hhb=1, stocker=stocker), (b.cx + math.cos(a) * b.R, b.cy), 15
def hyposphagma(b, r, im):
    mm = b.mm; sh = im.shape[:2]; hour = float(r.choice([2, 3, 4, 8, 9, 10, 3.5, 8.5])); span = r.uniform(45, 100); depth = r.uniform(3, 6.5)
    a0 = hour / 12 * 2 * math.pi - math.pi / 2; da = np.angle(np.exp(1j * (b.ang - a0))); half = math.radians(span) / 2
    wob = sum(r.uniform(.03, .14) / (1 + k * .5) * np.cos(k * da / half * math.pi + r.uniform(0, 6.3)) for k in range(1, 6))
    prof = np.clip(np.cos(np.clip(da / half, -1, 1) * math.pi / 2), 0, 1) ** .35
    edge = (snoise(sh, mm * .5, r) - .5) * .5 + (snoise(sh, mm * .2, r) - .5) * .25
    reach = b.R + r.uniform(.1, .6) * mm + depth * mm * (1 + wob + edge * .4) * prof
    soft = np.clip((reach - b.d) / (mm * (.12 + .3 * snoise(sh, mm, r))), 0, 1) * np.clip((half * 1.05 - np.abs(da)) / .08, 0, 1)
    gapl = np.clip((b.d - b.R - r.uniform(.15, .5) * mm) / (.25 * mm), 0, 1)
    m = cv2.GaussianBlur((soft * gapl).astype(np.float32), (0, 0), max(.8, mm * .03)) * b.scl
    if m.sum() < (mm * mm * 4): return None
    big = snoise(sh, mm * 1.4, r); mid = snoise(sh, mm * .45, r); fine = snoise(sh, mm * .15, r)
    edge_thin = cv2.GaussianBlur(m, (0, 0), mm * .5) ** .8
    dens = m * edge_thin * np.clip(.2 + .95 * big + .45 * (mid - .5) + .15 * (fine - .5), .12, 1.5)
    sp = spec(im) * .6; out = absorb(im, dens, 1.5, np.array([.07, 1.15, 1.0], np.float32))
    out = absorb(out, vdens(sh, conj_net(b, r, 10, .05, rmin=(.3, 1.2)), max(.55, mm * .022)) * b.scl * np.clip((b.d - b.R) / (1.5 * mm), 0, 1), 1.0)
    out = out * (1 - sp[..., None] * .85) + im * sp[..., None] * .85
    x, y = b.P(hour, b.R + depth * mm * .5)
    size = max(depth, math.radians(span) * (b.R / mm + depth / 2))
    return out + grain(im, m, r, .4), dict(hour=int(round(hour)) or 12, size=round(size)), (x, y), max(10, depth * 3)
def redness(b, r, im, grade, limb_g=None):
    """Bindehautrötung Grad 0–4: vorhandene Gefäße verstärken, Kapillarnetz, geschlängelte Gefäße aus den Fornices, flächige Rötung zum Rand hin;
    limb_g: limbale Rötung (feine Gefäße und violett-roter Saum am Limbus)"""
    mm = b.mm; sh = im.shape[:2]; out = im.copy(); scl = b.scl
    if grade > 0:
        rr, gg, bb = im[..., 0], im[..., 1], im[..., 2]; ves = cv2.GaussianBlur(np.clip((rr - (gg + bb) / 2 - .05) * 6, 0, 1) * scl, (0, 0), .7)
        out = absorb(out, ves, .1 + grade * .14)
        fade = np.clip((b.d - b.R) / (2.2 * mm), 0, 1) ** .8 * (.5 + .5 * snoise(sh, mm * 1.5, r))
        out = absorb(out, scl * np.clip((b.d - b.R - .5 * mm) / (b.R * .9), 0, 1) ** .55 * [0, .04, .09, .17, .28][grade] * (.7 + .6 * snoise(sh, mm * 2, r)), 1.0, np.array([.1, .8, .7], np.float32))
        out = absorb(out, vdens(sh, micro_net(b, r, [0, 40, 90, 150, 220][grade]), max(.5, mm * .015)) * scl * fade, .5 + .18 * grade)
        deep = conj_net(b, r, [0, 4, 7, 10, 14][grade], [0, .08, .1, .12, .14][grade], curv=.07, bp=.02, inten=(.4, .8))
        out = absorb(out, vdens(sh, deep, max(1.5, mm * .07)) * scl * fade, .3 + .14 * grade)
        segs = conj_net(b, r, [0, 9, 15, 22, 30][grade], [0, .045, .055, .068, .085][grade])
        out = absorb(out, vdens(sh, segs, max(.55, mm * .02)) * scl * fade, .6 + .22 * grade)
    if limb_g:
        ring = np.exp(-((b.d - b.R - .8 * mm) / (1.3 * mm)) ** 2) * scl
        out = absorb(out, ring * (.04 + .06 * limb_g) * (.75 + .5 * snoise(sh, mm, r)), 1.0, np.array([.18, 1.1, .7], np.float32))
        near = lambda x, y: math.hypot(x - b.cx, y - b.cy) < b.R + (1.6 + limb_g * .3) * mm
        out = absorb(out, vdens(sh, micro_net(b, r, int(40 + limb_g * 40), near, (.01, .02), (.3, .65), (.5, 1.4), .08), max(.5, mm * .015)) * scl, .45 + .15 * limb_g)
        segs = []; tgt = lambda x, y: math.atan2(b.cy - y, b.cx - x)
        for i in range(int(20 + limb_g * 18)):
            a = r.uniform(0, 2 * math.pi); d0 = b.R + r.uniform(1.0, 1.8 + limb_g * .4) * mm; x, y = b.cx + math.cos(a) * d0, b.cy + math.sin(a) * d0
            vwalk(r, x, y, tgt(x, y) + r.normal(0, .3), mm, (d0 - b.R) / mm * 1.4, r.uniform(.015, .03) * (1 + limb_g * .12), .01, .07, .07, .06, tgt, .06, lambda x, y: math.hypot(x - b.cx, y - b.cy) < b.R + .05 * mm, segs, maxd=1, inten=r.uniform(.4, .9))
        out = absorb(out, vdens(sh, segs, max(.5, mm * .016)) * scl, .4 + .2 * limb_g)
    return out
def arcus(b, r, im):
    mm = b.mm; sh = im.shape[:2]; ring = int(r.random() < .5); gap = r.uniform(.3, .7); bw = r.uniform(.9, 1.6)
    ro = b.R - gap * mm; ri = ro - bw * mm
    band = np.clip((ro - b.d) / (.15 * mm), 0, 1) * np.clip((b.d - ri) / (bw * mm * .6), 0, 1) ** .7
    if not ring: band = band * np.clip(np.abs(np.sin(b.ang)) * 1.6 - .35, 0, 1)
    m = cv2.GaussianBlur(band.astype(np.float32), (0, 0), 1) * b.cor * (.8 + .2 * snoise(sh, mm * .8, r))
    out = mix(im, np.array([.86, .87, .86]) * shade_of(im, m, 3, .75, 1.2) ** .4, m * r.uniform(.6, .78))
    return out + grain(im, m, r, .3), dict(ring=ring, bw=round(bw, 1), gap=round(gap, 1)), (b.cx, b.cy + b.R * .8), 12
def haze(im, dens, col, blur):
    """Trübung in der Hornhaut: dahinter liegende Iris verschwimmt, Licht wird grauweiß gestreut (matt, kein Glanz)"""
    bl = cv2.GaussianBlur(im, (0, 0), blur); base = mix(im, bl, np.clip(dens * 1.6, 0, 1))
    return mix(base, np.asarray(col, np.float32) * np.ones_like(im), dens)
def narbe(b, r, im):
    mm = b.mm; sh = im.shape[:2]; size = float(r.choice([r.uniform(.9, 1.4), r.uniform(1.6, 2.9), r.uniform(3.2, 4.3)])); size = clear(size, [1.5, 3]); grh = cat(size, [1.499, 3.0]); rand = int(r.random() < .5)
    sp = cv2.dilate(spec(im), np.ones((15, 15), np.uint8))
    for _ in range(80):
        hour = int(r.integers(1, 13)); dd = r.uniform(.25, .75) * b.R; x, y = b.P(hour, dd); q = int(size * mm)
        if b.visible(x, y) and b.visible(*b.P(hour, dd + size * mm / 2)) and float(sp[int(max(0, y - q)):int(y + q), int(max(0, x - q)):int(x + q)].max()) < .05: break
    else: return None
    R = size * mm / 2; ell = r.uniform(.55, .95); rot = r.uniform(0, 3)
    m = blob(sh, x, y, R, R * ell, rot, .4, max(1, R * (.5 if rand else .15)), r)
    core = blob(sh, x + r.uniform(-.2, .2) * R, y + r.uniform(-.2, .2) * R, R * .55, R * .5 * ell, rot, .45, max(1, R * .3), r)
    M = cv2.getRotationMatrix2D((x, y), math.degrees(rot), 1)
    streak = cv2.warpAffine(cv2.resize(cv2.resize(r.uniform(0, 1, (sh[0] // 2, max(2, sh[1] // 25))).astype(np.float32), (sh[1], sh[0] // 2)), (sh[1], sh[0])), M, (sh[1], sh[0]), borderMode=cv2.BORDER_REFLECT)
    tex = .55 + .45 * snoise(sh, max(2, R / 3), r) * (.7 + .3 * streak)
    dens = np.clip(m * tex * r.uniform(.5, .66) + core * r.uniform(.3, .4), 0, .85) * b.cor
    il = float(im[b.iris > .9].mean()); cv_ = .74 + .16 * min(1, max(0, il - .3) / .3)
    if il > .42: dens = np.clip(dens * 1.35, 0, .9)
    out = haze(im, dens, [cv_, cv_ + .01, cv_ + .01], max(1.5, mm * .08))
    return out + grain(im, dens, r, .3), dict(hour=b.hour_at(x, y), size=round(size, 1), grh=int(grh), rand=rand), (x, y), max(5, size * 3)
def infiltrat(b, r, im):
    mm = b.mm; sh = im.shape[:2]; size = r.uniform(1, 2.2); sp = cv2.dilate(spec(im), np.ones((15, 15), np.uint8))
    for _ in range(80):
        hour = int(r.integers(1, 13)); dd = r.uniform(.45, .85) * b.R; x, y = b.P(hour, dd); q = int(size * mm * 1.6)
        if b.visible(x, y) and float(sp[int(max(0, y - q)):int(y + q), int(max(0, x - q)):int(x + q)].max()) < .05: break
    else: return None
    out = redness(b, r, im, 2, 3)
    ring = np.exp(-((b.d - b.R - .5 * mm) / (1.4 * mm)) ** 2) * b.scl * (.75 + .5 * np.cos(np.angle(np.exp(1j * (b.ang - math.atan2(y - b.cy, x - b.cx)))))) / 1.25
    out = absorb(out, ring * .4, 1.0, np.array([.2, 1.1, .7], np.float32))
    R = size * mm / 2; rot = r.uniform(0, 3)
    halo = blob(sh, x, y, R * 2.6, R * 2.2, rot, .3, R * .9, r) * b.cor; core = blob(sh, x, y, R, R * r.uniform(.7, .95), rot, .4, max(1.2, R * .18), r) * b.cor
    gr_ = .7 + .3 * snoise(sh, max(1.5, mm * .08), r) * snoise(sh, max(2, R / 2), r) ** .5
    out = haze(out, halo * (.32 + .1 * snoise(sh, R, r)), [.72, .73, .72], max(2, mm * .12))
    out = haze(out, np.clip(core * gr_ * .9, 0, .88), [.84, .82, .72], max(1.5, mm * .05))
    return out + grain(im, core, r, .3), dict(hour=b.hour_at(x, y), size=round(size, 1)), (x, y), max(6, size * 3.5)
def neovask(b, r, im):
    mm = b.mm; sh = im.shape[:2]
    for _ in range(40):
        hour = float(r.choice([2, 3, 4, 8, 9, 10, 5, 7])); x, y = b.P(hour, b.R)
        if b.visible(x, y): break
    else: return None
    tief = int(r.integers(1, 3)); depth = r.uniform(1.2, 1.9) if tief == 1 else r.uniform(2.3, 3.4); span = r.uniform(.3, .55)
    out = redness(b, r, im, 1, 0); a = hour / 12 * 2 * math.pi - math.pi / 2
    sec = np.exp(-((b.d - b.R - .6 * mm) / (1.1 * mm)) ** 2) * b.scl * np.clip(1 - np.abs(np.angle(np.exp(1j * (b.ang - a)))) / (span * 1.6), 0, 1)
    out = absorb(out, sec * .35, 1.0, np.array([.18, 1.1, .7], np.float32))
    segs = []; n = int(r.integers(7, 12)); ctr = lambda qx, qy: math.atan2(b.cy - qy, b.cx - qx)
    for i in range(n):
        t = a + ((i + r.uniform(.2, .8)) / n * 2 - 1) * span; dep = (1 if i == n // 2 else r.uniform(.3, 1)) * depth * mm; st = b.R + r.uniform(.3, .9) * mm
        sx, sy = b.cx + math.cos(t) * st, b.cy + math.sin(t) * st
        vwalk(r, sx, sy, ctr(sx, sy) + r.normal(0, .25), mm, (st - b.R + dep) / mm * 1.2, r.uniform(.03, .05), .012, .08, .06, .12, ctr, .05,
              lambda qx, qy, lim=b.R - dep: math.hypot(qx - b.cx, qy - b.cy) < lim, segs, maxd=2, bfrom=.45, inten=r.uniform(.45, .9))
    out = absorb(out, vdens(sh, segs, max(.7, mm * .025)) * b.em, 1.1, glow=.18)
    return out, dict(hour=int(round(hour)), depth=round(depth, 1), tief=tief), b.P(hour, b.R - depth * mm * .35), 11
def stippung(b, r, im, grade, muster):
    mm = b.mm; sh = im.shape[:2]; lum = im @ np.array([.3, .55, .15], np.float32)
    out = lum[..., None] * np.array([.10, .20, .55]) + np.array([.0, .01, .04])
    vig = np.clip(1.1 - np.hypot(b.xx - b.cx, b.yy - b.cy) / (b.w * .75), .45, 1)[..., None]; out = out * vig
    film = b.em * .06; out = out + film[..., None] * np.array([.2, .9, .2])
    men = np.zeros(sh, np.float32); lo = b.lid_curve(False); cv2.polylines(men, [lo.astype(np.int32)], False, 1, max(2, int(mm * .25)), cv2.LINE_AA)
    men = cv2.GaussianBlur(men, (0, 0), max(2, mm * .15)) * (.6 + .4 * snoise(sh, mm * 2, r)); out = mix(out, np.array([.35, .85, .28]) * np.ones_like(out), np.clip(men * .8, 0, .5))
    n = [0, 16, 45, 110, 200][grade]; dots = np.zeros(sh, np.float32); pts = []
    for _ in range(n * 6):
        if len(pts) >= n: break
        if muster == 0: aa = math.pi / 2 + r.uniform(-1.05, 1.05); dd = b.R * (.3 + math.sqrt(r.random()) * .66)
        elif muster == 1: aa = r.uniform(0, 2 * math.pi); dd = b.R * math.sqrt(r.random()) * .95
        else: aa = r.choice([0, math.pi]) + r.uniform(-.45, .45); dd = b.R * r.uniform(.66, .97)
        x, y = b.cx + math.cos(aa) * dd, b.cy + math.sin(aa) * dd
        if not b.visible(x, y, .95): continue
        pts.append((x, y)); rr = r.uniform(.05, .11) * mm; cv2.circle(dots, (int(x * 4), int(y * 4)), max(1, int(rr * 4)), 1, -1, cv2.LINE_AA, 2) if False else None
        dots = np.maximum(dots, blob(sh, x, y, rr, rr, 0, .1, .5, r)) if len(pts) < 40 or grade < 3 else dots
        if not (len(pts) < 40 or grade < 3): cv2.circle(dots, (int(round(x)), int(round(y))), max(1, int(round(rr))), 1.0, -1, cv2.LINE_AA)
    if grade >= 3:
        for _ in range((grade - 2) * 5):
            if not pts: break
            x, y = pts[int(r.integers(0, len(pts)))]; dots = np.maximum(dots, blob(sh, x, y, r.uniform(.3, .7) * mm, r.uniform(.2, .45) * mm, r.uniform(0, 3), .3, 1.5, r) * .7)
    dots = dots * b.cor
    glow = cv2.GaussianBlur(dots, (0, 0), max(1.5, mm * .12))
    out = mix(out, np.array([.45, 1, .3]) * np.ones_like(out), np.clip(glow * 1.2, 0, .85)); out = mix(out, np.array([.85, 1, .55]) * np.ones_like(out), np.clip(dots, 0, 1))
    zx, zy = (b.cx, b.cy + b.R * .55) if muster == 0 else (b.cx, b.cy) if muster == 1 else (b.cx + (b.R * .75 if r.random() < .5 else -b.R * .75), b.cy)
    return out + grain(im, b.em, r, .3), dict(grad=grade, muster=muster), (zx, zy), 12.5
def bleph(b, r, im, grade):
    mm = b.mm; sh = im.shape[:2]; out = redness(b, r, im, max(0, grade - 2), 0)
    band = np.zeros(sh, np.float32)
    for up in (True, False):
        pts = b.lid_curve(up); cv2.polylines(band, [pts.astype(np.int32)], False, 1, max(2, int((.5 + grade * .3) * mm)), cv2.LINE_AA)
    band = cv2.GaussianBlur(band, (0, 0), max(2, mm * .3)) * b.skin
    out = mix(out, out * np.array([1.0, .55, .52]) + np.array([.04, 0, 0]), np.clip(band, 0, 1) * (.15 + grade * .12))
    segs = []
    for _ in range(int(grade * 4)):
        tt = r.uniform(.15, .85); x, y = b.lid_pt(tt, False); nx, ny = b.lid_normal(tt, False); x += nx * mm * .5; y += ny * mm * .5; L = r.uniform(1, 2.2) * mm
        segs.append((wander(r, x, y, x + L * (1 if r.random() < .5 else -1), y + r.uniform(-.3, .3) * mm, mm * .15, 12), mm * .05))
    if segs and grade >= 2: v = lines(sh, segs, .5) * b.skin * .5; out = mix(out, out * np.array([.75, .2, .2]), v)
    cr = np.zeros(sh, np.float32)
    for _ in range(int(grade * 6)):
        up = r.random() < .5; tt = r.uniform(.1, .9); x, y = b.lid_pt(tt, up); nx, ny = b.lid_normal(tt, up)
        for k in range(int(r.integers(1, 4))):
            off = r.uniform(.2, .9) * mm; jx = r.uniform(-.4, .4) * mm
            cr = np.maximum(cr, blob(sh, x + nx * off + jx, y + ny * off, r.uniform(.08, .2) * mm, r.uniform(.12, .28) * mm, math.atan2(ny, nx), .4, .8, r) * r.uniform(.5, .85))
    out = mix(out, np.array([.85, .78, .58]) * shade_of(im, cr, 1, .7, 1.2) ** .4, np.clip(cr, 0, .8))
    tt = .32 if r.random() < .5 else .68; zx, zy = b.lid_pt(tt, False)
    return out + grain(im, band, r, .3), dict(grad=grade, tt=tt), (zx, zy - 6), 11
def hordeolum(b, r, im):
    mm = b.mm; sh = im.shape[:2]; lidl = int(r.random() < .4); up = lidl == 0; tt = r.uniform(.25, .75); size = r.uniform(3.5, 6)
    x, y = b.lid_pt(tt, up); nx, ny = b.lid_normal(tt, up); S = size * mm / 2; sx, sy = x + nx * S * .5, y + ny * S * .5; rot = math.atan2(ny, nx) + math.pi / 2
    out = redness(b, r, im, 1, 0); lidm = np.clip(b.skin + .6 * b.em * (1 - b.iris) * np.clip(1 - np.hypot(b.xx - x, b.yy - y) / (S * 1.5), 0, 1), 0, 1)
    h = dome(b, sx, sy, S * 1.5, S * 1.0, rot, S * .3, r)
    red = np.clip(h / (S * .3), 0, 1) ** .8 * lidm * (.8 + .2 * snoise(sh, mm, r))
    out = mix(out, out * np.array([1.0, .5, .46]) + np.array([.1, .01, 0]), np.clip(red * 1.1, 0, .9))
    out = bump(out, h, b.skin, gloss=.2, k=.8)
    px, py = x + nx * .45 * mm, y + ny * .45 * mm; pr = r.uniform(.35, .55) * mm
    pus = blob(sh, px, py, pr, pr * .85, rot, .25, max(.8, pr * .35), r); halo = blob(sh, px, py, pr * 2.2, pr * 1.8, rot, .2, pr * .8, r)
    out = mix(out, out * np.array([.9, .42, .38]), halo * .35); out = mix(out, np.array([.97, .9, .62]) * shade_of(im, pus, 1, .8, 1.15) ** .3, pus * .85)
    out = out + blob(sh, px - pr * .25, py - pr * .3, pr * .28, pr * .2, 0, .1, .6, r)[..., None] * .18
    return out + grain(im, red, r, .3), dict(lidl=lidl, tt=round((x - b.x0) / (b.x1 - b.x0), 2), size=round(size, 1)), (x, y + (-S * .3 if up else S * .3)), max(14, size * 2.6)
def chalazion(b, r, im):
    mm = b.mm; sh = im.shape[:2]; lidl = int(r.random() < .3); up = lidl == 0; tt = r.uniform(.3, .7); size = r.uniform(3, 6.5); dist = r.uniform(1.5, 3.5)
    x, y = b.lid_pt(tt, up); nx, ny = b.lid_normal(tt, up); S = size * mm / 2; cx, cy = x + nx * (dist * mm + S * .5), y + ny * (dist * mm + S * .5)
    if not (S < cy < b.h - S and S < cx < b.w - S): return None
    rot = math.atan2(ny, nx) + math.pi / 2; h = dome(b, cx, cy, S * 1.15, S, rot, S * .9, r)
    sk = np.clip(b.skin * 1.2, 0, 1); out = bump(im, h, sk, gloss=.4, k=.85); red = float(r.uniform(.12, .4))
    out = mix(out, out * np.array([1, .82, .78]) + np.array([.03, 0, 0]), np.clip(h / (S * .9), 0, 1) * sk * red)
    return out + grain(im, np.clip(h / (S * .9), 0, 1) * sk, r, .25), dict(lidl=lidl, tt=round((x - b.x0) / (b.x1 - b.x0), 2), size=round(size, 1), dist=round(dist, 1), rot=red), (cx, cy), max(14, size * 2.6)
def xanth(b, r, im):
    mm = b.mm; sh = im.shape[:2]; lidl = int(r.random() < .2); both = int(r.random() < .45); size = r.uniform(5, 9)
    tn = .9 if b.eye == "R" else .1; m = np.zeros(sh, np.float32)
    def plaque(up, w_, h_, off):
        tt = tn + (-off if b.eye == "R" else off); x, y = b.lid_pt(tt, up); nx, ny = b.lid_normal(tt, up); cx, cy = x + nx * (h_ * .5 + 1.4) * mm, y + ny * (h_ * .5 + 1.4) * mm
        return blob(sh, cx, cy, w_ * mm / 2, h_ * mm / 2, math.atan2(ny, nx) + math.pi / 2, .25, mm * .5, r), (cx, cy)
    p1, c1 = plaque(lidl == 0, size, size * .35, .03); m = np.maximum(m, p1)
    if both: p2, _ = plaque(lidl != 0, size * .6, size * .28, .05); m = np.maximum(m, p2)
    m = m * b.skin * (.75 + .25 * snoise(sh, mm * .6, r))
    res = (im * .45 + np.array([.92, .80, .50]) * .55) * shade_of(im, m, 2, .8, 1.15) ** .7; out = mix(im, res, np.clip(m * 1.05, 0, .8))
    out = out + blob(sh, c1[0], c1[1] - size * mm * .05, size * mm * .3, size * mm * .07, 0, .2, 3, r)[..., None] * m[..., None] * .05
    return out + grain(im, m, r, .3), dict(lidl=lidl, both=both, size=round(size, 1)), c1, max(16, size * 2.4)
