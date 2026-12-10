# Phone screenshots: title, play, rivals, frenzy, bonus question, results.
# python3 tools/shot_gameplay.py docs/media
from playwright.sync_api import sync_playwright
import pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / "build/test.html").as_uri()
import sys
OUT = sys.argv[1]; bot = open(ROOT / 'tests/bot.js', encoding='utf8').read()
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader']); errs = []
    pg = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True); pg.on('pageerror', lambda e: errs.append(str(e)[:300]))
    pg.goto(URL); pg.wait_for_timeout(2200)
    pg.screenshot(path=f'{OUT}/screen-title.png')
    pg.click('#start'); pg.wait_for_timeout(3200)
    pg.evaluate("s => __ev(s)", bot)
    pg.evaluate("__ev('for (let k = 0; k < 6 * 30; k++) update(1 / 30); document.querySelector(\"#toastBox\").innerHTML = \"\"')"); pg.wait_for_timeout(500); pg.evaluate("__ev('document.querySelector(\"#toastBox\").innerHTML = \"\"')")
    pg.screenshot(path=f'{OUT}/screen-early.png')
    pg.evaluate("__ev('for (let k = 0; k < 16 * 30; k++) { if (window.__wantDash) { window.__wantDash = false; dash(); } update(1 / 30); } document.querySelector(\"#toastBox\").innerHTML = \"\"')"); pg.wait_for_timeout(500)
    pg.evaluate("__ev('const t = rivals.find(r => r.k === 2); if (t) { t.x = B.x + B.r * 3.2; t.z = B.z - B.r * 2.5; t.rT = t.r = B.r * 1.3; } const g = rivals.find(r => r.k === 0); if (g) { g.x = B.x - B.r * 3; g.z = B.z - B.r * 1.5; g.rT = g.r = B.r * .55; } B.combo = 17; B.comboT = 1; showCombo()')")
    pg.wait_for_timeout(400); pg.evaluate("__ev('document.querySelector(\"#toastBox\").innerHTML = \"\"')"); pg.screenshot(path=f'{OUT}/screen-rivals.png')
    pg.evaluate("__ev('startFever(); B.dashCd = 1.2')"); pg.wait_for_timeout(1000); pg.screenshot(path=f'{OUT}/screen-fever.png')
    pg.evaluate("__ev('endFever(); B.rT = 26.4 / M_PER_R; B.r = B.rT; G.t = .05')"); pg.wait_for_timeout(2700)
    pg.screenshot(path=f'{OUT}/screen-quiz.png')
    pg.click('.quiz button[data-n="0"]'); pg.wait_for_timeout(600); pg.click('#qNext'); pg.wait_for_timeout(700); pg.mouse.click(200, 150); pg.wait_for_selector('.rank .L', timeout=15000); pg.wait_for_timeout(1600)
    pg.screenshot(path=f'{OUT}/screen-results.png')
    print(errs); b.close()
