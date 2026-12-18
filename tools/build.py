"""Build the single-file game.

  python3 tools/build.py            -> index.html (playable, loads three.js r128 from cdnjs)
                                       build/test.html (same game + a test hook, for tests/ and sim/)

For offline tests set THREE_JS to a local three.min.js (r128), e.g.
  THREE_JS=node_modules/three/build/three.min.js python3 tools/build.py
"""
import json, os, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
CDN = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js'

brand = json.loads((ROOT / 'assets/brand.json').read_text(encoding='utf8'))
head = (ROOT / 'src/head.html').read_text(encoding='utf8')
body = (ROOT / 'src/body.html').read_text(encoding='utf8')
js = ''.join((ROOT / 'src' / f).read_text(encoding='utf8') for f in ('sim.js', 'game.js'))
qr = (ROOT / 'src/vendor/qrcode.min.js').read_text(encoding='utf8')   # QR code for the share card (MIT)
js = js.replace('/*MP*/', (ROOT / 'src/mp.js').read_text(encoding='utf8') + '\n' + (ROOT / 'src/board.js').read_text(encoding='utf8') + '\n' + (ROOT / 'src/inf.js').read_text(encoding='utf8'))   # multiplayer (client side), the leaderboard and the endless mode
js = js.replace('{{LOCK}}', brand['lock']).replace('{{KEYS}}', brand['keys']).replace('{{KEYSW}}', brand['keysw'])
TOP = '<!doctype html>\n<html lang="vi">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
page = TOP + head + '\n</head>\n<body>\n' + body + '<script>\n' + qr + '\n</script>\n<script>\n' + js + '</script>\n</body>\n</html>\n'
(ROOT / 'index.html').write_text(page.replace('/*TESTHOOK*/', ''), encoding='utf8')

# test build: exposes window.__ev (evaluate inside the game's scope) and skips the one-time tutorial
three = os.environ.get('THREE_JS')
t = page if not three else page.replace(CDN, pathlib.Path(three).resolve().as_uri())
t = t.replace('/*TESTHOOK*/', 'window.__ev = s => eval(s); window.__autoDeal = true; try { if (localStorage.getItem("cachelan-tut") === null) localStorage.setItem("cachelan-tut", "true"); } catch (e) {}')
(ROOT / 'build').mkdir(exist_ok=True)
(ROOT / 'build/test.html').write_text(t, encoding='utf8')
print('index.html', len(page) // 1024, 'KB')
