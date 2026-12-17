"""Multiplayer test: the real server, a slow line (90 ms each way, plus up to 60) and two phones in one room.

  (cd server && npm install)
  THREE_JS=node_modules/three/build/three.min.js python3 tools/build.py
  python3 tests/mp.py [folder for screenshots]
"""
import json, os, pathlib, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent; sys.path.insert(0, str(ROOT / 'tools'))
from dump_kinds import kinds
URL, BOT = (ROOT / 'build/test.html').as_uri(), (ROOT / 'tests/bot.js').read_text(encoding='utf8')
SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True); ok or fails.append(name)
env = {**os.environ, 'PORT': '8788', 'ALLOW_ORIGINS': 'dev', 'MP_DUR': '40'}
srv = subprocess.Popen(['node', 'server/index.js'], cwd=ROOT, env=env); lag = subprocess.Popen(['node', 'tests/lag.js', '8787', '8788', '90', '60'], cwd=ROOT)
time.sleep(1.5)
health = lambda: json.load(urllib.request.urlopen('http://localhost:8788/health'))
try:
    with sync_playwright() as p:
        check('server/kinds.json up to date', kinds(p) == json.loads((ROOT / 'server/kinds.json').read_text(encoding='utf8')))
        b = p.chromium.launch(args=['--use-gl=swiftshader'])
        ev = lambda pg, s: pg.evaluate('s => __ev(s)', s)
        woke = []
        def phone(w=390, h=844, hash='#lite'):
            errs = []; pg = b.new_context(viewport={'width': w, 'height': h}, is_mobile=True, has_touch=True).new_page(); pg.on('pageerror', lambda e: errs.append(str(e)[:300])); pg.on('request', lambda r: r.url.endswith('/health') and woke.append(r.url)); pg.goto(URL + hash); pg.wait_for_timeout(800); return pg, errs
        def shot(pg, n):
            if SHOTS: SHOTS.mkdir(exist_ok=True); pg.screenshot(path=str(SHOTS / f'{n}.png'))
        A, ea = phone(); shot(A, '0-title'); A.click('#toMp'); A.fill('#mpName', 'Dũng'); shot(A, '1-menu')
        check('opening the game wakes the server, once', len(woke) == 1, woke); ev(A, 'mpWokeAt -= 601; mpWake()'); A.wait_for_timeout(200); n = len(woke); ev(A, 'mpWokeAt -= 601; mpTouchAt -= 1801; mpWake()'); A.wait_for_timeout(200); check('again after 10 minutes, but not for an abandoned page', (n, len(woke)) == (2, 2), (n, len(woke))); ev(A, 'mpTouchAt = mpClock()')
        A.fill('#mpCode', 'ZZZZ'); A.click('#mpIn'); A.wait_for_selector('.mpErr', timeout=8000); check('wrong code is explained', 'Không tìm thấy' in A.inner_text('.mpErr'))
        A.click('#mpNew'); A.wait_for_selector('#mpGo', timeout=8000); code = ev(A, 'MP.code')
        C, ec = phone(360, 740, '#p=' + code); check('room link fills the code in', C.input_value('#mpCode') == code); C.fill('#mpName', '<b>An</b> & "bạn"'); C.click('#mpIn')
        C.wait_for_selector('.mpAuto', timeout=8000); A.wait_for_function("document.querySelector('#mpGo')?.textContent.includes('2')", timeout=5000); shot(A, '2-lobby'); shot(C, '3-lobby-guest')
        check('two in the room, names cleaned', [s and s['name'] for s in ev(A, 'MP.seats')][:2] == ['Dũng', 'bAn/b bạn'], ev(A, 'MP.seats.map(s => s && s.name)'))
        A.click('#mpGo'); [pg.wait_for_function("__ev('MP.on && G.mode') === 'play'", timeout=45000) for pg in (A, C)]
        sig = "city.objs.reduce((h, o) => o.mov ? h : Math.imul(h, 31) + o.id * 7 + Math.round(o.x0 * 500) * 3 + Math.round(o.z0 * 500) | 0, 0)"
        check('same city on both phones', ev(A, sig) == ev(C, sig) and ev(A, 'city.objs.length') > 4000, ev(A, 'city.objs.length'))
        for pg in (A, C): ev(pg, BOT); ev(pg, "setInterval(() => { if (window.__wantDash && G.mode === 'play') { window.__wantDash = false; dash(); } }, 50)")
        A.wait_for_timeout(9000); shot(A, '4-play'); shot(C, '5-play')
        r = [ev(pg, '[MP.you, ...MP.balls.map(b => +(b.rT * 5).toFixed(2))]') for pg in (A, C)]
        check('both phones agree on sizes', all(abs(x - y) < max(.8, x * .12) for x, y in zip(r[0][1:], r[1][1:])), r)
        check('your ball grows and the server agrees', all(ev(pg, 'B.rT > R0 * 1.1 && B.eaten > 4 && Math.abs(B.srv - B.rT) < B.rT * .15') for pg in (A, C)), [ev(pg, '[B.rT, B.srv, B.eaten, G.mode, MP.dead, G.bites]') for pg in (A, C)])
        at = [ev(pg, '[0, 1].map(k => [MP.balls[k].x, MP.balls[k].z])') for pg in (A, C)]
        dist = max(((at[0][k][0] - at[1][k][0]) ** 2 + (at[0][k][1] - at[1][k][1]) ** 2) ** .5 for k in (0, 1)); check('balls are in about the same place on both phones', dist < 6, round(dist, 1))
        # the line drops on one phone: it comes back by itself and the match goes on
        ev(C, 'MP.ws.close()'); C.wait_for_timeout(300); shot(C, '6-dropped'); C.wait_for_function("__ev('MP.ws && MP.ws.readyState === 1 && MP.stage === \"game\" && MP.off != null')", timeout=10000); C.wait_for_timeout(1500)
        alive = "city.byId.filter(o => o.alive).length"; n = [ev(pg, alive) for pg in (A, C)]; check('back after a dropped line, same things left', ev(C, 'G.mode') == 'play' and abs(n[0] - n[1]) < 60, n)
        # swallowed (the rules themselves are tested in tests/room.js): hidden, a countdown, then back and smaller
        ev(C, 'mpHear({t: "gulp", by: 0, s: 1, r: .32})'); C.wait_for_timeout(500); shot(C, '9-swallowed'); g = ev(C, '[B.ballG.visible, document.querySelector("#mpNote").textContent]')
        ev(C, 'mpHear({t: "spawn", s: 1, x: 3, z: 3, r: .32, life: MP.life})'); C.wait_for_timeout(400); check('swallowed, then back', g[0] is False and g[1].startswith('Hồi sinh') and ev(C, 'B.ballG.visible && !MP.dead'), g)
        for pg in (A, C): ev(pg, 'readInput = () => [0, 0]; seek.on = false; B.vx = B.vz = 0')
        A.wait_for_function("__ev('G.mode') === 'end'", timeout=60000); [pg.wait_for_selector('.mpRank', timeout=8000) for pg in (A, C)]; A.wait_for_timeout(900); shot(A, '7-results'); shot(C, '8-results')
        rows = [pg.eval_on_selector_all('.mpRank b', 'e => e.map(x => x.textContent)') for pg in (A, C)]; check('same standings on both phones', rows[0] == rows[1] and len(rows[0]) == 4, rows[0])
        check('names shown as text', C.query_selector('.mpRank span b') is None)
        A.click('#mpMore'); A.wait_for_selector('#mpGo'); A.click('#mpOut'); C.click('#mpMore'); C.wait_for_selector('#mpGo', timeout=6000); check('the host leaves: the other one takes over', True)
        C.click('#mpOut'); C.click('#mpBack'); C.wait_for_selector('#start'); C.click('#start'); C.wait_for_function("__ev('G.mode') === 'play'", timeout=20000)
        check('single player works afterwards', ev(C, '[MP.on, DUR, rivals.length, Math.round(G.t / 10)]') == [False, 60, 4, 6], ev(C, '[MP.on, DUR, rivals.length, G.t]'))
        # what the name tags and the calls say about who can bite whom (the server is cut off, the balls are put in place)
        D, ed = phone(360, 740); D.click('#toMp'); D.fill('#mpName', 'Dũng'); D.click('#mpNew'); D.wait_for_selector('#mpGo', timeout=8000); D.click('#mpGo'); D.wait_for_function("__ev('MP.on && G.mode') === 'play'", timeout=45000)
        ev(D, "MP.ws.onmessage = null; readInput = () => [0, 0]; seek.on = false; B.vx = B.vz = 0; B.rT = B.r = 1; MP.foe = (a, sh) => { rivals.forEach((e, i) => { e.gone = false; e.safe = false; e.shield = !!sh; e.rT = e.r = a[i]; e.q = [[MP.clock, B.x + [-3.4, 3.4, 0][i], B.z + [-2, -2, 4][i]]]; }); }")
        tags = lambda: ev(D, "rivals.map(e => ['prey', 'bite', 'duel', 'danger', 'deadly'].filter(c => e.tag.classList.contains(c)).join('+'))")
        ev(D, 'MP.foe([.75, 1.1, 1.4])'); D.wait_for_timeout(500); t1 = tags(); shot(D, 't1-tags'); ev(D, 'MP.foe([.5, .5, 2])'); D.wait_for_timeout(400); t2 = tags(); ev(D, 'MP.foe([.5, .5, 2], 1); B.shield = true'); D.wait_for_timeout(400); t3 = tags()
        check('name tags: bite, dash to bite, beware, eat, run; nobody is eaten behind a shield', (t1, t2, t3) == (['bite', 'duel', 'danger'], ['prey', 'prey', 'deadly'], ['bite', 'bite', 'danger']), [t1, t2, t3])
        ev(D, "mpHear({t: 'bite', by: MP.you, s: MP.balls.indexOf(rivals[2]), nx: 1, nz: 0, how: 'back'})"); D.wait_for_timeout(250); shot(D, 't2-back'); ev(D, "mpHear({t: 'bite', by: MP.balls.indexOf(rivals[2]), s: MP.you, nx: 1, nz: 0})"); D.wait_for_timeout(250); shot(D, 't3-bitten')
        check('catching up: the same thing counts for more when far behind', ev(D, "(() => { const f = top => { MP.top = top; B.rT = 1; grow(B, .5, 'x', 'x'); return B.rT; }; return (f(2.5) ** 2 - 1) / (f(1) ** 2 - 1); })()") > 1.59); ev(D, 'mpQuit()'); D.wait_for_timeout(300); D.context.close()
        A.wait_for_timeout(1500); check('no page errors', not ea and not ec and not ed, ea + ec + ed); h = health(); check('rooms are cleaned up', h['rooms'] == 0, h); b.close()
finally:
    srv.terminate(); lag.terminate()
print('\n' + ('all passed' if not fails else 'FAILED: ' + ', '.join(fails))); sys.exit(1 if fails else 0)
