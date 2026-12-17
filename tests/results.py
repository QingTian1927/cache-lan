"""The results screen: the title reel comes on a player's first game only.   python3 tests/results.py [folder for screenshots]"""
import pathlib, sys
from playwright.sync_api import sync_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent; URL = (ROOT / 'build/test.html').as_uri(); SHOTS = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else None; fails = []
def check(name, ok, info=''): print(('PASS ' if ok else 'FAIL ') + name, info, flush=True); ok or fails.append(name)
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader']); errs = []
    def phone(init=''):
        pg = b.new_context(viewport={'width': 360, 'height': 740}, is_mobile=True, has_touch=True).new_page(); pg.on('pageerror', lambda e: errs.append(str(e)[:300])); pg.route('http://localhost:878*/**', lambda r: r.abort()); pg.add_init_script('window.__reel = true;' + init); pg.goto(URL + '#lite'); pg.wait_for_timeout(900); return pg
    def over(pg, m, dead='null'): pg.evaluate('s => __ev(s)', f"startGame(); G.mode = 'end'; G.quizM = 0; MS.list = []; B.rT = {m} / M_PER_R; B.eaten = 77; G.dead = {dead}; results()"); pg.wait_for_timeout(1500)
    def shot(pg, n):
        if SHOTS: SHOTS.mkdir(exist_ok=True); pg.screenshot(path=str(SHOTS / f'{n}.png'))
    for how, dead in (('finished', 'null'), ('swallowed', '{name: "Tím"}')):
        pg = phone(); shot(pg, 'r0-title'); over(pg, 27, dead); check(f'first game ({how}): the reel', pg.locator('.tOv').count() == 1); pg.click('.tOv .sm', force=True); pg.wait_for_function("document.querySelector('.tOv .tWhy.in')", timeout=15000); pg.click('.tOv'); pg.wait_for_selector('#tBadge:not([hidden])')
        over(pg, 28); check(f'second game (first {how}): only the badge', pg.locator('.tOv').count() == 0 and pg.is_visible('#tBadge') and pg.inner_text('#tBadge') != '', pg.inner_text('#tBadge')); shot(pg, 'r1-second')
        check('nothing about gifts', 'quà' not in pg.inner_text('.panel').lower()); pg.reload(); pg.wait_for_timeout(900); check('...nor on the title screen', 'quà' not in pg.inner_text('.panel').lower()); over(pg, 10); check('still no reel after a reload', pg.locator('.tOv').count() == 0)
    pg = phone("localStorage.setItem('cachelan-best', '12')"); over(pg, 9); check('somebody who played before this rule: no reel', pg.locator('.tOv').count() == 0)
    check('no page errors', not errs, errs); b.close()
print('\n' + ('all passed' if not fails else 'FAILED: ' + ', '.join(fails))); sys.exit(1 if fails else 0)
