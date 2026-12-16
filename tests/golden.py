"""Golden run: plays the same seeded single-player game and compares it with the recorded result.

  python3 tests/golden.py            compare with tests/golden.json
  python3 tests/golden.py --update   record again (only after a change that is MEANT to alter the single-player game)

Math.random and the clock are replaced, so one seed always gives the same city and the same game. Run it before and
after moving code around: any difference means the single-player game changed.
"""
import json, pathlib, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
URL, FILE = (ROOT / 'build/test.html').as_uri(), ROOT / 'tests/golden.json'
BOT = (ROOT / 'tests/bot.js').read_text(encoding='utf8')
# (the sound effects draw random numbers for their noise, as many as the sample rate says: without a fixed one, plugging in other headphones changes the run)
INIT = """(() => { let a = 1; window.__seed = n => { a = n >>> 0; };
  Math.random = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  window.__now = 0; performance.now = () => window.__now; window.requestAnimationFrame = () => 0;
  const A = window.AudioContext; window.AudioContext = class extends A { constructor() { super({sampleRate: 44100}); } }; })()"""
RUN = """(seed => { __seed(seed); buildCity(); resetBalls(); updateCamera(0, true); cull();
  let h = 0; const mix = v => { h = Math.imul(h, 31) + Math.round(v * 1e4) | 0; };
  city.objs.forEach(o => { mix(KIND_LIST.indexOf(o.k)); mix(o.x); mix(o.z); mix(o.ry); mix(o.sc); });
  const cityHash = h, n = city.objs.length, trace = [];
  G.mode = 'play'; G.t = DUR; G.clock = 0; G.path = [];
  for (let k = 0; k < 50 * 30 && G.mode === 'play'; k++) { __now += 1000 / 30; if (window.__wantDash) { window.__wantDash = false; dash(); } update(1 / 30); updateCamera(1 / 30); cull();
    mix(B.x); mix(B.z); mix(B.rT); rivals.forEach(r => { mix(r.x); mix(r.z); mix(r.rT); }); if (k % 150 === 149) trace.push(+(B.rT * M_PER_R).toFixed(2)); }
  return {seed, objects: n, city: cityHash, hash: h, bites: G.bites || 0, dead: G.dead ? G.dead.name : null, metres: trace}; })(SEED)"""
out = []
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader'])
    for seed in (11, 22, 33, 44):
        for mode in ('#full', '#lite'):
            pg = b.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True); pg.add_init_script(INIT)
            pg.goto(URL + mode); pg.evaluate('s => __ev(s)', BOT); out.append({'mode': mode, **pg.evaluate('s => __ev(s)', RUN.replace('SEED', str(seed)))}); pg.close()
    b.close()
if '--update' in sys.argv:
    FILE.write_text('[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False) for r in out) + '\n]\n', encoding='utf8'); print('recorded', len(out)); sys.exit(0)
old, bad = json.loads(FILE.read_text(encoding='utf8')), 0
for a, r in zip(old, out):
    ok = a == r; bad += not ok; print('PASS' if ok else 'FAIL', r['mode'], 'seed', r['seed'], r['metres'][-1] if r['metres'] else '', '' if ok else f'\n  was {a}\n  now {r}')
sys.exit(1 if bad else 0)
