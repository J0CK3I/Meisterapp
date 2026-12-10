import sys, json, math, os, cv2, numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import bfphoto as P
OUT = P.D + "gen/"; os.makedirs(OUT, exist_ok=True)
only = set(sys.argv[1].split(",")) if len(sys.argv) > 1 and sys.argv[1] else None
LID = {"bleph", "hordeolum", "chalazion", "xanth"}
bases = {k: P.Base(k) for k in ["b07.jpg", "b09.jpg", "b11.jpg", "b02.jpg", "b10.jpg", "b04.jpg", "b05.jpg"]}
def crop_box(b, t):
    if t in LID: W = (b.x1 - b.x0) * 1.55; cx = (b.x0 + b.x1) / 2; cy = b.cy - (b.x1 - b.x0) * .05
    else: W = b.R * 2 * 2.4; cx, cy = b.cx, b.cy
    W = min(W, b.w, b.h * 1.5); H = W * 2 / 3
    x0 = min(max(0, cx - W / 2), b.w - W); y0 = min(max(0, cy - H / 2), b.h - H); return int(x0), int(y0), int(W), int(H)
def emit(t, b, k, res, man):
    im, p, (zx, zy), zmm = res; x0, y0, W, H = crop_box(b, t); s = min(1, 1200 / W); ow, oh = int(W * s), int(H * s)
    out = cv2.resize(im[y0:y0 + H, x0:x0 + W], (ow, oh), interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC)
    fid = f"{t}_{k}"; P.save(OUT + fid + ".jpg", out, 82)
    man.append(dict(id=fid, t=t, base=b.key, eye=b.eye, w=ow, h=oh, cx=round((b.cx - x0) * s, 1), cy=round((b.cy - y0) * s, 1), R=round(b.R * s, 1), pxmm=round(b.mm * s, 2),
                    zx=round((zx - x0) * s, 1), zy=round((zy - y0) * s, 1), zw=round(min(ow, zmm * b.mm * s), 1), p=p))
PLAN = {
 "naevus_iris": (["b11.jpg", "b07.jpg", "b09.jpg", "b04.jpg", "b11.jpg"], lambda b, r, im, i: P.pigment(b, r, im, "iri", False)),
 "melanom_iris": (["b11.jpg", "b07.jpg", "b09.jpg", "b04.jpg", "b07.jpg"], lambda b, r, im, i: P.pigment(b, r, im, "iri", True)),
 "ephelis": (["b11.jpg", "b07.jpg", "b09.jpg", "b04.jpg"], lambda b, r, im, i: P.ephelis(b, r, im)),
 "naevus_bh": (["b07.jpg", "b09.jpg", "b11.jpg", "b02.jpg", "b10.jpg"], lambda b, r, im, i: P.pigment(b, r, im, "bin", False)),
 "melanom_bh": (["b09.jpg", "b07.jpg", "b11.jpg", "b02.jpg"], lambda b, r, im, i: P.pigment(b, r, im, "bin", True)),
 "zyste": (["b07.jpg", "b09.jpg", "b11.jpg", "b02.jpg", "b10.jpg"], lambda b, r, im, i: P.zyste(b, r, im)),
 "pinguecula": (["b07.jpg", "b09.jpg", "b11.jpg", "b02.jpg", "b10.jpg"], lambda b, r, im, i: P.pinguecula(b, r, im)),
 "pterygium": (["b07.jpg", "b09.jpg", "b11.jpg", "b02.jpg", "b10.jpg"], lambda b, r, im, i: P.pterygium(b, r, im)),
 "hyposphagma": (["b09.jpg", "b07.jpg", "b11.jpg", "b02.jpg", "b10.jpg"], lambda b, r, im, i: P.hyposphagma(b, r, im)),
 "rotung": (["b09.jpg", "b11.jpg"] * 4, lambda b, r, im, i: (P.redness(b, r, im, i // 2 + 1, 0), dict(grad=i // 2 + 1), (b.cx + (b.R * 1.7 if r.random() < .5 else -b.R * 1.7), b.cy), 14)),
 "limbal": (["b07.jpg", "b02.jpg"] * 4, lambda b, r, im, i: (P.redness(b, r, im, 0, i // 2 + 1), dict(grad=i // 2 + 1), (b.cx + b.R * (1 if r.random() < .5 else -1), b.cy), 10)),
 "arcus": (["b10.jpg", "b02.jpg", "b09.jpg", "b07.jpg"], lambda b, r, im, i: P.arcus(b, r, im)),
 "neovask": (["b07.jpg", "b09.jpg", "b11.jpg", "b02.jpg", "b10.jpg"], lambda b, r, im, i: P.neovask(b, r, im)),
 "narbe": (["b07.jpg", "b11.jpg", "b02.jpg", "b11.jpg", "b09.jpg"], lambda b, r, im, i: P.narbe(b, r, im)),
 "infiltrat": (["b11.jpg", "b07.jpg", "b02.jpg", "b09.jpg"], lambda b, r, im, i: P.infiltrat(b, r, im)),
 "stippung": (["b07.jpg", "b09.jpg", "b11.jpg", "b02.jpg", "b07.jpg", "b09.jpg", "b11.jpg", "b02.jpg"], lambda b, r, im, i: P.stippung(b, r, im, i % 4 + 1, [0, 1, 2, 0, 2, 0, 1, 2][i])),
 "bleph": (["b10.jpg", "b07.jpg"] * 4, lambda b, r, im, i: P.bleph(b, r, im, i // 2 + 1)),
 "hordeolum": (["b05.jpg", "b10.jpg", "b07.jpg", "b04.jpg"], lambda b, r, im, i: P.hordeolum(b, r, im)),
 "chalazion": (["b05.jpg", "b10.jpg", "b04.jpg", "b07.jpg"], lambda b, r, im, i: P.chalazion(b, r, im)),
 "xanth": (["b05.jpg", "b10.jpg", "b04.jpg", "b09.jpg"], lambda b, r, im, i: P.xanth(b, r, im)),
}
mf = OUT + "manifest.json"; man = json.load(open(mf)) if os.path.exists(mf) else []
for t, (bl, fn) in PLAN.items():
    if only and t not in only: continue
    man = [m for m in man if m["t"] != t]
    for i, bk in enumerate(bl):
        b = bases[bk]
        for tries in range(12):
            r = np.random.default_rng(hash((t, i, tries)) % 2**32 if False else (sum(map(ord, t)) * 1000 + i * 37 + tries * 7919))
            res = fn(b, r, b.im.copy(), i)
            if res is not None: break
        if res is None: print("ausgelassen", t, i); continue
        emit(t, b, i, res, man)
    print(t, sum(1 for m in man if m["t"] == t), flush=True)
json.dump(man, open(mf, "w"), ensure_ascii=False, indent=0)
