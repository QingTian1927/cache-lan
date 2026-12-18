"""The compact HUD on a phone held upright: inside the screen, nothing touching, one message at a time.

  THREE_JS=node_modules/three/build/three.min.js python3 tools/build.py
  python3 tests/phone.py
"""
import pathlib, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent; URL = (ROOT / 'build/test.html').as_uri(); fails = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name, info, flush=True); ok or fails.append(name)
# every visible part of the HUD: inside the screen with a margin, its text inside it, at least 4 px from the others
AUDIT = '''() => { const W = innerWidth, H = innerHeight, bad = [], L = [...document.querySelectorAll('#tm,#sz,#pauseBtn,#missBar .mpill,#mpBoard,#combo,#dashBtn,.toast,.rtag.edge')]
    .filter(e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map(e => { let r = e.getBoundingClientRect(); const s = e.matches('.rtag') && e.querySelector('span'); if (s) { const q = s.getBoundingClientRect(); r = {left: Math.min(r.left, q.left), right: Math.max(r.right, q.right), top: Math.min(r.top, q.top), bottom: Math.max(r.bottom, q.bottom)}; } return [e.id || e.className, r, e]; });
  for (const [n, r, e] of L) { if (r.left < 10 || r.top < 8 || r.right > W - 10 || r.bottom > H - 10) bad.push('edge: ' + n);
    for (const c of e.matches('.rtag') ? [] : e.querySelectorAll('b,span')) { const q = c.getBoundingClientRect(); if (q.width && (q.left < r.left + (n === 'combo' ? -2 : 4) || q.right > r.right - 6 && n !== 'combo')) bad.push('text: ' + n); } }
  L.forEach(([n, a], i) => L.slice(i + 1).forEach(([m, b]) => { if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > -4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > -4) bad.push(n + ' x ' + m); })); return bad; }'''
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader'])
    def game(w, h):
        errs = []; pg = b.new_context(viewport={'width': w, 'height': h}, is_mobile=w < 600, has_touch=w < 600).new_page(); pg.on('pageerror', lambda e: errs.append(str(e)[:200])); pg.goto(URL + '#lite')
        pg.wait_for_selector('#start'); ev = lambda s: pg.evaluate('s => __ev(s)', s); ev("store.set('seen', true)"); pg.click('#start'); pg.wait_for_function("__ev('G.mode') === 'play' && !document.querySelector('.deal')", timeout=45000)
        ev("readInput = () => [0, 0]; seek.on = false; G.seek = null; B.rT = B.r = 3.9; B.combo = 1234; B.comboT = 99; showCombo(); G.t = 50"); return pg, ev, errs
    for w, h in ((320, 568), (360, 640), (430, 860)):
        pg, ev, errs = game(w, h); ev("MS.list = [0, 1, 2].map(t => ({...MS.list[0], tier: t, have: 3})); missBar(); rivals.forEach((r, i) => { r.think = 99; r.vx = r.vz = 0; r.x = B.x + [60, -60, 50, -55][i]; r.z = B.z + [50, 45, -60, -50][i]; }); callEl.hidden = true; toast('TO QUÁ!', 'Cây thông còn to hơn bạn. Nuốt đồ nhỏ trước để lớn lên nhé.')")
        pg.wait_for_timeout(1300); bad = pg.evaluate(AUDIT); dots = ev("rivals.filter(r => r.tag.classList.contains('edge')).length"); check(f'{w}x{h}: nothing cut off, nothing touching', not bad and dots > 0, (bad, dots))
        ev("callout('10 GIÂY CUỐI!', 'gold', true)"); one = ev("[!!document.querySelector('.toast'), callEl.hidden]"); ev("toast('LÊN CỠ', 'Giờ nuốt được nhà', 'lvl')"); wait = ev("!document.querySelector('.toast')"); pg.wait_for_timeout(1300)
        check(f'{w}x{h}: one message at a time, the next one waits', one == [False, False] and wait and ev("!!document.querySelector('.toast') && callEl.hidden"))
        check(f'{w}x{h}: no page errors', not errs, errs); pg.close()
    # how dangerous a rival is: a different shape and word for each level, off screen and on screen, and a ring on the ground
    pg, ev, errs = game(360, 680); ev("B.rT = B.r = 1.5; B.inv = 99; const put = at => rivals.forEach((r, i) => { r.rT = r.r = 1.5 * [2.4, 1.5, .5, 1][i]; r.think = r.tired = 99; r.vx = r.vz = 0; r.x = B.x + at[i][0]; r.z = B.z + at[i][1]; }); window.__at = [[40, -40], [40, 30], [-40, -30], [-30, 50]]; hud = (h => () => { put(__at); h(); })(hud)")
    pg.wait_for_timeout(2600); r = ev("rivals.map(r => [r.tag.querySelector('.mk path, .mk circle')?.outerHTML.length || 0, r.tag.querySelector('span').textContent])")
    check('off screen: its own shape and word for run, beware and food', [x[1] for x in r] == ['CHẠY!', 'NÉ!', 'ĂN', '7,5'] and len({x[0] for x in r}) == 4, r)
    ev("__at = [[4, 7], [-5, 3], [-3, -6], [8, -5]]"); pg.wait_for_timeout(500); r = ev("rivals.map(r => r.tag.textContent)"); g = ev("RINGS.map(m => m.visible)")
    check('in sight: word, name and a ring on the ground', r[0].startswith('CHẠY!') and r[2].startswith('ĂN ĐƯỢC') and g[:4] == [True, True, True, False] and not any(g[4:]) and not errs, (r, g, errs)); pg.close()
    # the title screen: every button in sight without scrolling, from the smallest phone up; how to play and the settings have their own pages
    for w, h in [(320, 568), (360, 640), (375, 667), (390, 844)]:
        pg = b.new_context(viewport={'width': w, 'height': h}, is_mobile=True, has_touch=True).new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)[:200])); pg.goto(URL); pg.wait_for_timeout(1200)
        ev = lambda s: pg.evaluate('s => __ev(s)', s); ev("store.set('seen', true); store.set('best', 21.4); store.set('infBest', 134); title()"); pg.wait_for_timeout(600)
        r = ev("(() => { const p = panelEl.getBoundingClientRect(); return [panelEl.scrollHeight <= panelEl.clientHeight + 1, [...panelEl.querySelectorAll('button')].filter(e => { const q = e.getBoundingClientRect(); return q.top < p.top || q.bottom > p.bottom; }).map(e => e.id), [...panelEl.querySelectorAll('.tile span')].filter(e => e.scrollWidth > e.parentNode.clientWidth).length]; })()")
        check(f'{w}x{h}: the title screen fits, every button in sight', r[0] and not r[1] and not r[2], r)
        if w == 320:
            pg.click('#toHow'); ok = pg.is_visible('#howTut'); pg.click('#howBack'); pg.click('#toSet'); pg.click('#sndT + i'); ok = ok and ev('G.sound') is False; pg.click('#setBack')
            check('how to play, and the settings (sound off)', ok and pg.is_visible('#start') and not errs, errs)
        pg.close()
    pg, ev, errs = game(1280, 800); pg.wait_for_timeout(300); check('a computer keeps the full HUD', ev("!PH && !document.body.classList.contains('ph') && getComputedStyle($('#tierTxt')).display !== 'none'") and not errs, errs)
    b.close()
print('\n' + ('all passed' if not fails else 'FAILED: ' + ', '.join(fails))); sys.exit(1 if fails else 0)
