"""Fotofälle in die App übernehmen: Bilder nach img/bf/ (Name mit Prüfsumme, damit Geräte neue Fassungen laden)
und tools/src/bfphotos.js mit Lösungswerten und Bildnachweis schreiben.
Aufruf: python3 -I tools/photos/export.py   (liest $BF_PHOTOS/gen/manifest.json, Standard /home/claude/work/photos_dl/)"""
import hashlib, json, os, shutil
HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE))
D = os.environ.get("BF_PHOTOS", "/home/claude/work/photos_dl/"); GEN = D + "gen/"
man = json.load(open(GEN + "manifest.json")); src = json.load(open(HERE + "/quellen.json"))
IMG = ROOT + "/img/bf/"; os.makedirs(IMG, exist_ok=True)
for f in os.listdir(IMG): os.remove(IMG + f)
out = []
for e in man:
    data = open(GEN + e["id"] + ".jpg", "rb").read(); h = hashlib.sha256(data).hexdigest()[:8]; fn = f"img/bf/{e['id']}.{h}.jpg"
    open(ROOT + "/" + fn, "wb").write(data)
    out.append(dict(id=e["id"], f=fn, t=e["t"], s=e["base"].split(".")[0], eye=e["eye"], w=e["w"], h=e["h"], pxmm=e["pxmm"], z=[e["zx"], e["zy"], e["zw"]], p={k: v for k, v in e["p"].items() if k not in ("loc", "sus")}))
S = {k.split(".")[0]: dict(f=v["file"], a=v["a"], l=v["l"], u=v["u"]) for k, v in src.items() if any(o["s"] == k.split(".")[0] for o in out)}
js = ("/* Fotofälle für das Befunde-Training: frei lizenzierte Augenfotos, Befund nachträglich eingefügt.\n"
      "   Erzeugt mit tools/photos/export.py, nicht von Hand ändern. */\n"
      "const BF_PH_SRC = " + json.dumps(S, ensure_ascii=False) + ";\n"
      "const BF_PH = [\n" + ",\n".join(json.dumps(o, ensure_ascii=False, separators=(",", ":")) for o in out) + "\n];\n")
open(ROOT + "/tools/src/bfphotos.js", "w", encoding="utf8").write(js)
print(len(out), "Fotos,", round(sum(os.path.getsize(ROOT + "/" + o["f"]) for o in out) / 1e6, 1), "MB, Quellen:", ", ".join(S))
