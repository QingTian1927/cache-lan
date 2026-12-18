"""Smoke tests for Cache Lăn (Playwright + headless Chromium with software WebGL).

  pip install playwright && python3 -m playwright install chromium
  THREE_JS=node_modules/three/build/three.min.js python3 tools/build.py
  python3 tests/smoke.py
"""
import pathlib, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / 'build/test.html').as_uri()
BOT = (ROOT / 'tests/bot.js').read_text(encoding='utf8')
fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info); ok or fails.append(name)

with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader'])
    def page(w=390, h=844, hash=''):
        errs = []; pg = b.new_page(viewport={'width': w, 'height': h}, is_mobile=w < 600, has_touch=w < 600)
        pg.on('pageerror', lambda e: errs.append(str(e)[:200])); pg.goto(URL + hash); pg.wait_for_timeout(1500); return pg, errs
    ev = lambda pg, s: pg.evaluate('s => __ev(s)', s)

    # 1. the city builds and a game starts
    pg, errs = page(); pg.click('#start'); pg.wait_for_function("G.mode !== 'count' && !document.querySelector('.deal')", timeout=30000); pg.wait_for_timeout(300)
    r = ev(pg, '[city.objs.length, city.movers.length, G.mode]')
    check('start', r[0] > 1000 and r[1] > 100 and r[2] == 'play' and not errs, r)

    # 2. a bot plays 25 s: the ball grows
    pg.evaluate('s => __ev(s)', BOT)
    ev(pg, 'G.t = 60; for (let k = 0; k < 25 * 30; k++) { if (window.__wantDash) { window.__wantDash = false; dash(); } update(1 / 30); }')
    m = ev(pg, 'B.rT * M_PER_R'); check('grows', m > 4, round(m, 1))

    # 3. time up -> bonus question -> results (a right answer adds 1 m)
    ev(pg, 'readInput = () => [0, 0]; rivals.forEach(r => { r.x += 80; r.think = 99; }); B.vx = B.vz = 0; B.rT = B.r = 24.5 / M_PER_R; G.t = .05'); pg.wait_for_timeout(2800)
    check('quiz shown', ev(pg, '!!document.querySelector(".quiz")'))
    pg.click('.quiz button[data-n="0"]'); pg.wait_for_timeout(400); pg.click('#qNext'); pg.wait_for_timeout(1500)
    cine = ev(pg, '[!!G.cine, G.path.length, document.querySelectorAll(".cineTag").length]'); check('city shot runs (trail + tag)', cine[0] and cine[1] > 3 and cine[2] == 1, cine)
    pg.mouse.click(200, 150); pg.wait_for_selector('.rank .L', timeout=15000); pg.wait_for_timeout(1200)
    # (the ball may still swallow something next to it in its last frame, so the size is checked loosely)
    r = ev(pg, '[document.querySelector(".rank .L").textContent, parseFloat(document.querySelector("#resM").textContent.replace(",", ".")), document.querySelector(".rank small").textContent]')
    check('quiz bonus -> rank A', r[0] == 'A' and 25.5 <= r[1] < 30 and '+1 m' in r[2], r); pg.close()

    # 4. swallowed by Cache Lá -> rank D, no question
    pg, errs = page(); pg.click('#start'); pg.wait_for_function("G.mode !== 'count' && !document.querySelector('.deal')", timeout=30000); pg.wait_for_timeout(300)
    ev(pg, "window.__fx = []; const of = fxSpawn; fxSpawn = (...a) => { __fx.push(a[0]); return of(...a); };")
    ev(pg, "readInput = () => [0, 0]; G.t = 40; rivals.forEach(r => { r.think = 99; r.x += 60; }); const t = rivals.find(r => r.k === 2); t.r = t.rT = B.r * 1.4; t.x = B.x + .2; t.z = B.z;")
    pg.wait_for_function('() => __ev("__fx.length > 0")', timeout=8000); pg.wait_for_timeout(1600)
    ev(pg, "rivals.find(r => r.k === 2).x += 60; B.inv = 0; const rv = rivals.find(r => r.k === 3); rv.r = rv.rT = B.r * 1.9; rv.x = B.x + .2; rv.z = B.z;")
    pg.wait_for_timeout(3800); r = ev(pg, '[G.mode, !!G.dead, document.querySelector(".rank .L") && document.querySelector(".rank .L").textContent]')
    check('swallowed -> D', r == ['end', True, 'D'], r)
    fx = ev(pg, '__fx'); check('hit effects (bite jaws, gulp)', any(f.startswith('bite') for f in fx) and 'gulp' in fx and not errs, fx); pg.close()

    # 5. keyboard on a desktop: Enter starts, Esc pauses and resumes
    pg, errs = page(1280, 800); pg.keyboard.press('Enter'); pg.wait_for_timeout(600); pg.keyboard.press('Enter'); pg.wait_for_function("G.mode === 'play'", timeout=30000); a = ev(pg, 'G.mode')   # (the second key skips the mission deal)
    pg.keyboard.press('Escape'); b1 = ev(pg, 'G.mode'); pg.keyboard.press('Escape'); c = ev(pg, 'G.mode')
    check('keyboard', (a, b1, c) == ('play', 'pause', 'play') and not errs, (a, b1, c)); pg.close()

    # 6. light graphics mode runs
    pg, errs = page(360, 740, '#lite'); pg.click('#start'); pg.wait_for_function("G.mode !== 'count' && !document.querySelector('.deal')", timeout=30000); pg.wait_for_timeout(300)
    check('lite mode', ev(pg, 'LITE') and ev(pg, 'G.mode') == 'play' and not errs); pg.close()

    # 7c. Klein's bottle: swallowed, it slips out on the far side twice; the third time it stays and its mission is done
    pg, errs = page(); ev(pg, "store.set('seen', true); startGame()"); pg.wait_for_function("G.mode === 'play'", timeout=30000)
    ev(pg, """readInput = () => [0, 0]; rivals.forEach(rv => { rv.x = B.x + 60; rv.z = B.z + 60; rv.think = 99; });
      MS.list = [{type: 'klein', n: 3, have: 0, done: false, fail: false, tier: 3, bonus: 1, icon: KINDS.klein, text: 'Chứa được lọ Klein', doneMsg: 'Lọ Klein đã ở lại!'}]; missBar();
      window.__k = city.objs.find(o => o.k.id === 'klein' && o.alive); __k.x = B.x + B.r * .5; __k.z = B.z; hashMove(__k); setInst(__k);""")
    pg.wait_for_timeout(300)   # the ball rolls into it by itself
    r1 = ev(pg, "[__k.kn, __k.alive, +(Math.hypot(__k.x - B.x, __k.z - B.z) - B.r).toFixed(2), MS.list[0].have, B.items.some(it => it.label === KINDS.klein.label)]")
    r0 = ev(pg, "B.rT"); ev(pg, "eatObj(B, __k)"); r2 = ev(pg, "[__k.kn, __k.alive, MS.list[0].have, MS.list[0].done]")
    ev(pg, "eatObj(B, __k)"); r3 = ev(pg, "[__k.alive, MS.list[0].done, B.rT > " + str(r0) + ", B.items.some(it => it.label === KINDS.klein.label)]")
    # a rival just eats one; so does a match (the server decides)
    r4 = ev(pg, "(() => { const o = city.objs.find(o => o.k.id === 'klein' && o.alive && o !== __k); eatObj(rivals[0], o); return [o.alive, o.kn]; })()")
    check('klein bottle slips out twice, stays the third time', r1[:2] == [1, True] and r1[2] > 0 and r1[3] == 1 and not r1[4] and r2 == [2, True, 2, False] and r3 == [False, True, True, True] and r4 == [False, 0] and not errs, (r1, r2, r3, r4)); pg.close()
    # 7d. the Ship of Theseus is built again where it stood once you roll off; swallowing the rebuilt one does its mission.
    #     The Möbius strip: swallow it, roll far away, come back to the spot
    pg, errs = page(); ev(pg, "store.set('seen', true)")
    for _ in range(8):   # (a ship floats on only some of the ponds: some cities have none)
        ev(pg, "startGame()"); pg.wait_for_function("G.mode === 'play'", timeout=30000)
        if ev(pg, "city.objs.some(o => o.k.id === 'theseus')"): break
    ships = ev(pg, "city.objs.filter(o => o.k.id === 'theseus').every(o => city.ponds.some(([x, z]) => Math.hypot(o.x - x, o.z - z) < .01))")
    ev(pg, """readInput = () => [0, 0]; rivals.forEach(rv => { rv.x = B.x + 60; rv.z = B.z + 60; rv.think = 99; }); B.rT = B.r = 1;
      MS.list = ['theseus', 'mobius'].map(type => ({type, n: 2, have: 0, done: false, fail: false, tier: 3, bonus: 1, icon: KINDS[type], text: type})); missBar();
      window.__t = city.objs.find(o => o.k.id === 'theseus' && o.alive); window.__x0 = [__t.x, __t.z]; eatObj(B, __t);""")
    t1 = ev(pg, "[__t.alive, MS.list[0].have, city.gone.includes(__t)]")
    ev(pg, "B.x = __t.x + 6; B.z = __t.z"); pg.wait_for_function("G.clock > __t.rebuildAt + .3", timeout=30000)   # (game time: slow in a test browser)
    t2 = ev(pg, "[__t.alive, __t.rebuilt, __t.x === __x0[0] && __t.z === __x0[1]]"); ev(pg, "eatObj(B, __t)"); t3 = ev(pg, "[MS.list[0].done, THESEUS.length]")
    ev(pg, "window.__m = city.objs.find(o => o.k.id === 'mobius' && o.alive); B.x = __m.x; B.z = __m.z; eatObj(B, __m)"); pg.wait_for_timeout(200)
    m1 = ev(pg, "[MS.list[1].have, !!mobMark && mobMark.visible]")
    ev(pg, "B.x = __m.x + 12"); pg.wait_for_timeout(200); m2 = ev(pg, "MS.list[1].have")
    ev(pg, "B.x = __m.x + .3"); pg.wait_for_timeout(200); m3 = ev(pg, "[MS.list[1].done, mobMark.visible]")
    check('theseus on a pond, rebuilt in place; mobius round trip', ships and t1 == [False, 1, False] and t2 == [True, 1, True] and t3 == [True, 0] and m1 == [0, True] and m2 == 1 and m3 == [True, False] and not errs, (t1, t2, t3, m1, m2, m3, errs[:2])); pg.close()
    # 7b. the rival rings: quitting from the pause menu must not leave them on the map (they showed up in explore)
    pg, errs = page(); ev(pg, "store.set('seen', true); startGame()"); pg.wait_for_function("G.mode === 'play'", timeout=30000); ev(pg, "rivals[0].x = B.x + 3; rivals[0].z = B.z; rivals[0].rT = rivals[0].r = B.r * 2"); pg.wait_for_timeout(400)
    r0 = ev(pg, "RINGS.filter(m => m.visible).length"); ev(pg, "G.mode = 'pause'; store.set('explore', true); title()"); pg.wait_for_timeout(300)
    r1 = ev(pg, "RINGS.filter(m => m.visible).length"); ev(pg, "explore()"); pg.wait_for_timeout(300); r2 = ev(pg, "RINGS.filter(m => m.visible).length")
    check('rings gone after quitting', r0 > 0 and r1 == 0 and r2 == 0 and not errs, (r0, r1, r2)); pg.close()
    # 7a. explore mode: locked until a game is finished; free camera; leaving it gives back a normal game
    pg, errs = page(); r0 = ev(pg, "[!!document.querySelector('#toExplore.locked'), store.get('explore', false)]")
    ev(pg, "store.set('explore', true); title()"); pg.wait_for_timeout(400); pg.click('#toExplore'); pg.wait_for_timeout(1200)
    r1 = ev(pg, "[G.mode, B.ballG.visible, rivals.every(r => !r.ballG.visible), !!document.querySelector('#exUI')]")
    ev(pg, "EX.gd = 999"); pg.wait_for_timeout(1500); r2 = ev(pg, "EX.d <= EX_DMAX")
    pg.click('#exBack'); pg.wait_for_timeout(1200); pg.click('#start'); pg.wait_for_function("G.mode !== 'count' && !document.querySelector('.deal')", timeout=30000); pg.wait_for_timeout(300)
    r3 = ev(pg, "[G.mode, B.ballG.visible, rivals.every(r => r.ballG.visible), camera.near, !document.querySelector('#exUI')]")
    check('explore mode', r0 == [True, False] and r1 == ['explore', False, True, True] and r2 and r3 == ['play', True, True, .3, True] and not errs, (r0, r1, r2, r3)); pg.close()

    # 7. traffic: cars at dead ends make a smooth U-turn (no jumps from one frame to the next)
    pg, errs = page()
    r = ev(pg, """(() => { let n = 0, jump = 0; const prev = new Map(); city.cars.forEach(o => prev.set(o, [o.x, o.z, o.mov.from === o.mov.to]));
      for (let i = 0; i < 2400; i++) { moveCity(1 / 60); for (const o of city.cars) { const [x, z, ut] = prev.get(o), u2 = o.mov.from === o.mov.to;
        if (u2 && !ut) n++; if (u2 || ut) jump = Math.max(jump, Math.hypot(o.x - x, o.z - z)); prev.set(o, [o.x, o.z, u2]); } } return [n, jump]; })()""")
    check('U-turns smooth', r[0] > 5 and r[1] < .15, r); pg.close()
    b.close()
print('\n' + ('all passed' if not fails else 'FAILED: ' + ', '.join(fails))); sys.exit(1 if fails else 0)
