"""Writes server/kinds.json: the size and name of every model, in the order the game knows them.
The multiplayer server needs them but not the models. Run after adding or resizing a model in src/game.js
(python3 tests/mp.py fails if the file is out of date).

  python3 tools/build.py && python3 tools/dump_kinds.py
"""
import json, pathlib
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
JS = "s => __ev(s)", "KIND_LIST.map(k => ({id: k.id, label: k.label, cat: k.cat, s: k.s, h: k.h, ...(k.landmark ? {landmark: true} : {})}))"
def kinds(p):
    b = p.chromium.launch(args=['--use-gl=swiftshader']); pg = b.new_page(); pg.goto((ROOT / 'build/test.html').as_uri()); r = pg.evaluate(*JS); b.close(); return r
if __name__ == '__main__':
    with sync_playwright() as p: ks = kinds(p)
    (ROOT / 'server/kinds.json').write_text('[\n' + ',\n'.join(json.dumps(k, ensure_ascii=False) for k in ks) + '\n]\n', encoding='utf8'); print(len(ks), 'kinds')
