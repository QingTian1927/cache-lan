# Link-preview image (Open Graph, 1200x630): a live game frame with the title card on the left.
# Needs a local Lexend font file: LEXEND=/path/to/Lexend.ttf python3 tools/shot_og.py assets/og.png
# (then convert to assets/og.jpg, e.g. with Pillow, quality 88)
from playwright.sync_api import sync_playwright
import os, pathlib, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / "build/test.html").as_uri(); FONT = pathlib.Path(os.environ.get('LEXEND', 'Lexend.ttf')).resolve().as_uri()
OUT = sys.argv[1]; bot = open(ROOT / 'tests/bot.js', encoding='utf8').read()
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader']); errs = []
    pg = b.new_page(viewport={'width': 1200, 'height': 630}, device_scale_factor=1); pg.on('pageerror', lambda e: errs.append(str(e)[:200]))
    pg.goto(URL); pg.wait_for_timeout(1500); pg.click('#start'); pg.wait_for_timeout(3200)
    pg.evaluate('s => __ev(s)', bot)
    pg.evaluate("__ev('for (let k = 0; k < 34 * 30; k++) { if (window.__wantDash) { window.__wantDash = false; dash(); } update(1 / 30); }')")
    pg.evaluate('f => { window.__font = f; }', FONT)
    pg.evaluate("""() => __ev(`(() => {
      endFever(); document.body.classList.remove('fever', 'danger'); G.mode = 'pause'; readInput = () => [0, 0];
      document.querySelectorAll('#hud,.hud,#tags,#dashBtn,#hint,#toastBox,#callout,#combo,.combo,#veil,#fx,#tapDot,#newBadge,.cm,#seek,.seek,.ptr,#feverBox').forEach(e => e && (e.style.display = 'none'));
      updateCamera(0, true); camera.setViewOffset(innerWidth, innerHeight, -innerWidth * .2, innerHeight * .04, innerWidth, innerHeight); renderer.render(scene, camera); renderer.render = () => {};
      const st = document.createElement('style'); st.textContent = "@font-face{font-family:LexendL;src:url(${window.__font})}";
      document.head.appendChild(st);
      const c = document.createElement('div'); c.style.cssText = 'position:fixed;left:56px;top:50%;transform:translateY(-50%);z-index:99;width:500px;padding:34px 38px 32px;background:#fffaf0;border:4px solid #ffd86b;border-radius:30px;box-shadow:0 8px 0 rgba(43,36,56,.18);font-family:LexendL,sans-serif;color:#1d1a22';
      c.innerHTML = '<div style="font-size:17px;font-weight:800;letter-spacing:.07em;color:#a50064">MINIGAME · ĐỘI CORE SERVICE</div>'
        + '<div style="font-size:72px;font-weight:900;white-space:nowrap;line-height:1;letter-spacing:-.03em;margin:12px 0 16px">Cache <span style="color:#f95396">Lăn</span></div>'
        + '<div style="font-size:24px;font-weight:600;line-height:1.35;color:#4a4553">Lăn khắp thành phố, nuốt mọi thứ nhỏ hơn mình. Có <b style="color:#1d1a22">60 giây</b>!</div>'
        + '<div style="margin-top:20px;display:inline-block;background:#f95396;color:#fff;font-size:20px;font-weight:800;padding:10px 20px;border-radius:999px">Chơi ngay trên điện thoại</div>';
      document.body.appendChild(c);
    })()`)""")
    pg.wait_for_timeout(1200); pg.screenshot(path=OUT, type='png'); print(errs); b.close()
