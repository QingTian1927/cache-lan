# Render the whole city: a top-down map, an angled city view and a wide overview.
# python3 tools/shot_map.py docs/media
from playwright.sync_api import sync_playwright
import pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / "build/test.html").as_uri()
import sys
OUT = sys.argv[1]
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader'])
    for name, W, Hh, setup in [
        ('map-top', 1600, 1600, "cam = new THREE.OrthographicCamera(-H - 6, H + 6, H + 6, -H - 6, 1, 600); cam.position.set(0, 300, .01); cam.lookAt(0, 0, 0);"),
        ('map-city', 1920, 1080, "cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 1, 1500); cam.position.set(-78, 92, 112); cam.lookAt(2, -4, 4);"),
        ('map-overview', 1920, 1080, "cam = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 1, 1500); cam.position.set(-150, 175, 215); cam.lookAt(4, -8, 8);"),
    ]:
        pg = b.new_page(viewport={'width': W, 'height': Hh}); pg.goto(URL); pg.wait_for_timeout(1800)
        pg.evaluate("s => __ev(s)", """(() => {
          G.mode = 'pause'; document.querySelector('#veil').hidden = true; document.querySelectorAll('#hud,#tags,#dashBtn,#hint').forEach(e => e.hidden = true);
          B.mesh && (B.mesh.visible = false); rivals.forEach(rv => rv.mesh && (rv.mesh.visible = false));
          let cam; """ + setup + """
          scene.fog.near = 2000; scene.fog.far = 4000; cull = () => {}; city.chunks.forEach(c => c.im.visible = true); sceneryParts.forEach(d => d.visible = true);
          sun.position.set(-70, 120, 60); sun.target.position.set(0, 0, 0); const sc = sun.shadow.camera; Object.assign(sc, {left: -95, right: 95, top: 95, bottom: -95, near: 1, far: 400});
          sun.shadow.mapSize.set(8192, 8192); sun.shadow.map && (sun.shadow.map.dispose(), sun.shadow.map = null); sc.updateProjectionMatrix(); sun.shadow.normalBias = .05;
          renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight); const r0 = renderer.render.bind(renderer); renderer.render = () => r0(scene, cam); r0(scene, cam);
        })()""")
        pg.wait_for_timeout(800); pg.screenshot(path=f"{OUT}/{name}.jpg", type="jpeg", quality=88); pg.close(); print(name)
    b.close()
