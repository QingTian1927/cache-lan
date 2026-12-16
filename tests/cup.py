"""The knockout cup on real phones' screens: two browsers and four pretend phones that never move, real server, short matches.

  python3 tests/cup.py [folder for screenshots]      (build first, see tests/mp.py)
"""
import os, pathlib, subprocess, sys, time
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent; URL, BOT = (ROOT / 'build/test.html').as_uri(), (ROOT / 'tests/bot.js').read_text(encoding='utf8')
SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None; fails = []
def check(name, ok, info=''): print(('PASS ' if ok else 'FAIL ') + name, info, flush=True); ok or fails.append(name)
srv = subprocess.Popen(['node', 'server/index.js'], cwd=ROOT, env={**os.environ, 'PORT': '8787', 'ALLOW_ORIGINS': 'dev', 'MP_DUR': '20'}); time.sleep(1)
# (they keep saying where they stand: a phone gone quiet is steered by a bot, which can win, and then the two browsers would not always go on)
IDLE = """const WS = require('./server/node_modules/ws'); for (let i = 0; i < 4; i++) { const w = new WS('ws://localhost:8787', {origin: 'http://localhost'}); w.on('open', () => w.send(JSON.stringify({t: 'join', cups: 1, code: process.argv[1], name: 'Khách ' + i}))); let me = null; w.on('message', (d, b) => { if (b) { if (d[0] !== 2) w.send('{"t":"ready"}'); return; } const m = JSON.parse(d); if (m.t === 'start') me = {...m.balls[m.you], you: m.you}; if (m.t === 'spawn' && me && m.s === me.you) me = {...m, you: me.you}; if (m.t === 'end') me = null; }); setInterval(() => { if (!me) return; const q = Buffer.alloc(14); q[0] = 1; q[1] = me.life; q.writeInt16LE(Math.round(me.x * 500), 3); q.writeInt16LE(Math.round(me.z * 500), 5); w.send(q); }, 200); }"""
idle = None
try:
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--use-gl=swiftshader']); ev = lambda pg, s: pg.evaluate('s => __ev(s)', s)
        def phone(w, h, hash='#lite'):
            errs = []; pg = b.new_context(viewport={'width': w, 'height': h}, is_mobile=True, has_touch=True).new_page(); pg.on('pageerror', lambda e: errs.append(str(e)[:300])); pg.goto(URL + hash); pg.wait_for_timeout(800); return pg, errs
        def shot(pg, n):
            if SHOTS: SHOTS.mkdir(exist_ok=True); pg.screenshot(path=str(SHOTS / f'{n}.png'))
        A, ea = phone(390, 844); A.click('#toMp'); shot(A, 'c0-menu'); A.fill('#mpName', 'Dũng'); A.click('#mpCupNew'); A.wait_for_selector('#mpGo'); check('one person cannot start', A.is_disabled('#mpGo')); code = ev(A, 'MP.code')
        C, ec = phone(360, 640, '#p=' + code); C.fill('#mpName', '<i>An'); C.click('#mpIn'); C.wait_for_selector('.mpNames'); idle = subprocess.Popen(['node', '-e', IDLE, code], cwd=ROOT)
        A.wait_for_function("document.querySelector('#mpGo')?.textContent.includes('6')", timeout=9000); C.wait_for_timeout(700); shot(A, 'c1-lobby'); shot(C, 'c2-lobby-guest'); check('everybody is in the waiting room', C.locator('.mpNames span').count() == 6, C.locator('.mpNames').inner_text().replace('\n', ' '))
        ev(C, 'MP.ws.close()'); C.wait_for_function("__ev('MP.ws && MP.ws.readyState === 1 && MP.stage') === 'cup'", timeout=9000); C.wait_for_timeout(700); check('a phone that slept in the waiting room comes back', ev(A, 'MP.cup.n') == 6)
        A.click('#mpGo')
        for rnd in (1, 2):
            for pg in (A, C): pg.wait_for_function(f"__ev('MP.on && G.mode === \"play\" && MP.cup.round') === {rnd}", timeout=45000)
            for pg in (A, C):
                ev(pg, BOT) if rnd == 1 else None
            A.wait_for_timeout(1200); shot(A, f'c3-play{rnd}'); r = [ev(pg, '[MP.cup.round, MP.cup.final, MP.cup.live]') for pg in (A, C)]; check(f'round {rnd}', r[0] == r[1] == [rnd, rnd == 2, 6 if rnd == 1 else 4], r)
            if rnd == 1:
                for pg in (A, C): pg.wait_for_function("__ev('MP.cupView') === 'on1'", timeout=45000)
                C.wait_for_timeout(900); shot(A, 'c4-through'); shot(C, 'c5-through-small'); check('both go on, with a countdown', 'Chung kết bắt đầu sau' in A.inner_text('#mpLive') and 'Bạn đi tiếp' in C.inner_text('.panel h2'), A.inner_text('#mpLive'))
                # (what somebody who is knocked out sees)
                keep = ev(C, 'JSON.stringify(MP.cup)'); ev(C, 'mpHear({...MP.cup, out: {round: 1, rank: 5}})'); C.wait_for_timeout(500); shot(C, 'c6-out'); check('knocked out: place shown', 'Bạn dừng ở vòng 1' in C.inner_text('.panel h2') and 'Hạng 5 trong 6' in C.inner_text('.panel')); ev(C, f'mpHear({keep})')
                ev(C, 'MP.ws.close()')   # the line drops between two rounds
        for pg in (A, C): pg.wait_for_function("__ev('MP.cupView') === 'done2'", timeout=45000)
        A.wait_for_timeout(900); shot(A, 'c7-done'); shot(C, 'c8-done'); t = [pg.eval_on_selector_all('.mpTop span', 'e => e.map(x => x.textContent)') for pg in (A, C)]; check('same four at the top on both phones', t[0] == t[1] and len(t[0]) == 4, t[0])
        w = [pg.inner_text('.panel h2') for pg in (A, C)]; check('one champion', sum(x == 'Bạn là quán quân!' for x in w) <= 1 and any(t[0][0] in x for x in w), w)
        A.click('#mpAgain'); A.wait_for_selector('#mpGo'); C.wait_for_selector('.mpNames'); check('another cup with everybody', ev(A, 'MP.cup.n') == 6)
        A.click('#mpOut'); A.wait_for_selector('#mpNew'); C.wait_for_selector('#mpGo', timeout=5000); check('the organiser leaves: somebody else can start', True)
        A.click('#mpBack'); A.click('#start'); A.wait_for_function("__ev('G.mode') === 'play'", timeout=20000); check('single player works afterwards', ev(A, '[MP.on, DUR, rivals.length]') == [False, 60, 4]); check('no page errors', not ea and not ec, ea + ec); b.close()
finally:
    srv.terminate(); idle and idle.terminate()
print('\n' + ('all passed' if not fails else 'FAILED: ' + ', '.join(fails))); sys.exit(1 if fails else 0)
