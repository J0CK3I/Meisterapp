#!/usr/bin/env python3
"""Meister-Lernapp – Werkzeug für Updates.
  python3 tools/build.py decrypt          -> work/bank.js, work/lernen.json (Klartext, nie committen)
  python3 tools/build.py addblock X.md    -> Lernbegleiter-Block(e) aus Markdown an work/lernen.json anhängen
  python3 tools/build.py build            -> main.js, index.html, data.json (verschlüsselt) + work/test.html
Passwort: Umgebungsvariable MEISTERAPP_PASS oder Datei tools/.secret (eine Zeile). Salt/Iterationen stehen in data.json und bleiben fix.
"""
import sys, os, json, gzip, base64, secrets, shutil, datetime, re
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); T = R + '/tools'; W = R + '/work'
MARK = '\n/*@@LERNBEGLEITER@@*/\n'
def pw():
    p = os.environ.get('MEISTERAPP_PASS') or (open(T + '/.secret').read() if os.path.exists(T + '/.secret') else '')
    if not p.strip(): sys.exit('Passwort fehlt (MEISTERAPP_PASS oder tools/.secret)')
    return p.strip().lower().encode()
def key(pkg):
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    from cryptography.hazmat.primitives import hashes
    return PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=base64.b64decode(pkg['salt']), iterations=pkg['iter']).derive(pw())
def decrypt():
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    pkg = json.load(open(R + '/data.json'))
    txt = gzip.decompress(AESGCM(key(pkg)).decrypt(base64.b64decode(pkg['iv']), base64.b64decode(pkg['ct']), None)).decode('utf8')
    if MARK in txt: bank, lern = txt.split(MARK, 1)
    else: i = txt.index('/* Lernbegleiter-Blöcke'); bank, lern = txt[:i], txt[i:]
    arr = json.loads(lern[lern.index('['):lern.rindex(']') + 1])
    os.makedirs(W, exist_ok=True)
    open(W + '/bank.js', 'w', encoding='utf8').write(bank.rstrip() + '\n')
    json.dump(arr, open(W + '/lernen.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    print('entschlüsselt:', len(bank), 'Zeichen Fragen,', len(arr), 'Lernbegleiter-Blöcke, Stand', pkg['date'])
def addblock(path):
    arr = json.load(open(W + '/lernen.json', encoding='utf8')); ids = {b['id'] for b in arr}; n = 0
    for part in open(path, encoding='utf8').read().split('\n===\n'):
        head, body = part.split('\n---\n', 1)
        meta = dict(l.split(': ', 1) for l in head.strip().split('\n')); meta['text'] = body.strip() + '\n'
        if meta['id'] in ids: arr = [b for b in arr if b['id'] != meta['id']]  # ersetzt gleiche id
        arr.append(meta); n += 1
    json.dump(arr, open(W + '/lernen.json', 'w', encoding='utf8'), ensure_ascii=False, indent=1)
    print(n, 'Block/Blöcke übernommen, gesamt', len(arr))
def build():
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    S = T + '/src'
    main = '\n'.join(open(S + '/' + f, encoding='utf8').read() for f in ('core.js', 'bfphotos.js', 'app.js'))
    open(R + '/main.js', 'w', encoding='utf8').write(main)
    head = open(S + '/head.html', encoding='utf8').read().replace('<title>ES1 Selbsttests – Augenoptikermeister</title>', '<title>Meister-Lernapp</title>')
    idx = head + open(S + '/shell.html', encoding='utf8').read()
    lern_js = '/* Lernbegleiter-Blöcke (Zusammenfassungen) */\nconst LERNBEGLEITER = ' + json.dumps(json.load(open(W + '/lernen.json', encoding='utf8')), ensure_ascii=False, indent=0) + ';\n'
    bank = open(W + '/bank.js', encoding='utf8').read()
    test = idx
    for name, code in [('bank.js', bank), ('lernen.js', lern_js), ('main.js', main)]: test = test.replace(f'<script src="{name}"></script>', '<script>\n' + code + '\n</script>')
    open(W + '/test.html', 'w', encoding='utf8').write(test)
    idx = re.sub(r'<script src="bank.js"></script>\s*<script src="lernen.js"></script>\s*<script src="main.js"></script>', '<p class="small" id="appver" style="text-align:center;margin:28px 0 12px"></p>\n<script src="boot.js"></script>', idx)
    idx = idx.replace('<title>Meister-Lernapp</title>', '<title>Meister-Lernapp</title>\n<link rel="manifest" href="manifest.webmanifest">\n<meta name="theme-color" content="#0B6A86">\n<link rel="apple-touch-icon" href="apple-touch-icon.png">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="Meister">\n<meta name="robots" content="noindex, nofollow">')
    idx = idx.replace('<p class="lead" style="margin-top:24px">Lade Fragen und Lernzettel …</p>', '<p class="lead" style="margin-top:24px">Starte …</p>')
    assert 'boot.js' in idx
    open(R + '/index.html', 'w', encoding='utf8').write(idx)
    for f in os.listdir(S + '/pwa'): shutil.copy(S + '/pwa/' + f, R + '/' + f)
    old = json.load(open(R + '/data.json'))
    iv = secrets.token_bytes(12)
    ct = AESGCM(key(old)).encrypt(iv, gzip.compress((bank.rstrip() + MARK + lern_js).encode('utf8'), 9), None)
    now = datetime.datetime.now(datetime.timezone.utc).astimezone(datetime.timezone(datetime.timedelta(hours=1)))
    pkg = dict(v=now.strftime('%Y%m%d-%H%M%S'), date=now.strftime('%d.%m.%Y, %H:%M'), salt=old['salt'], iter=old['iter'], iv=base64.b64encode(iv).decode(), ct=base64.b64encode(ct).decode())
    json.dump(pkg, open(R + '/data.json', 'w'))
    bv = re.search(r'BANK_VERSION = "([^"]+)"', bank)
    print('gebaut:', pkg['date'], '| Fragenkatalog', bv.group(1) if bv else '?', '| data.json', os.path.getsize(R + '/data.json'), 'Bytes')
if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    {'decrypt': decrypt, 'build': build}.get(cmd, lambda: addblock(sys.argv[2]) if cmd == 'addblock' else sys.exit(__doc__))()
