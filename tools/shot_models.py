# Render labelled sheets of the 3D models (each scaled to fit its cell).
# python3 tools/shot_models.py tools/model_sheets.json docs/media
from playwright.sync_api import sync_playwright
import pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / "build/test.html").as_uri()
import json, sys
SHEETS = json.loads(open(sys.argv[1]).read()); OUT = sys.argv[2]
with sync_playwright() as p:
    b = p.chromium.launch(args=['--use-gl=swiftshader'])
    for name, title, ids, cols in SHEETS:
        rows = -(-len(ids) // cols); W = 1600; H = int(110 + rows * (W / cols) * 1.3)
        pg = b.new_page(viewport={'width': W, 'height': H}, device_scale_factor=1)
        pg.goto(URL); pg.wait_for_timeout(1500)
        pg.evaluate("a => { window.__cat = a; }", [ids, cols, title])
        pg.evaluate("""() => __ev(`(() => {
          G.mode = 'pause'; document.querySelector('#veil').hidden = true; document.querySelectorAll('#hud,#tags,#dashBtn,#hint').forEach(e => e.hidden = true);
          const [ids, cols, title] = window.__cat, rows = Math.ceil(ids.length / cols), C = 1;
          const sc = new THREE.Scene(); sc.background = new THREE.Color(lin('#fffaf0'));
          sc.add(new THREE.HemisphereLight('#e2ecf8', '#77704a', .55)); const sn = new THREE.DirectionalLight('#ffe7b8', 1.05); sn.position.set(-6, 14, 9); sn.castShadow = true; sn.shadow.mapSize.set(4096, 4096);
          Object.assign(sn.shadow.camera, {left: -cols, right: cols, top: rows * 2, bottom: -rows * 2, far: 80}); sn.shadow.bias = -.0005; sn.shadow.camera.updateProjectionMatrix(); sc.add(sn);
          const sh = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.ShadowMaterial({opacity: .16})); sh.rotation.x = -Math.PI / 2; sh.receiveShadow = true; sc.add(sh);
          const cells = [];
          ids.forEach((id, k) => { const kd = KINDS[id], g = kd.geo; g.computeBoundingBox(); const bb = g.boundingBox, sz = new THREE.Vector3(); bb.getSize(sz);
            const f = .72 * C / Math.max(sz.x, sz.z, sz.y * .8), m = new THREE.Mesh(g, MAT); m.castShadow = m.receiveShadow = true;
            const cx = (k % cols - (cols - 1) / 2) * C, cz = (Math.floor(k / cols) - (rows - 1) / 2) * C * 2.05;
            m.scale.setScalar(f); m.rotation.y = -.6; m.position.set(cx - (bb.min.x + bb.max.x) / 2 * f * Math.cos(.6), -bb.min.y * f, cz); sc.add(m); cells.push([cx, cz, kd.label]); });
          const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 400); cam.position.set(0, 30 * Math.sin(.62), 30 * Math.cos(.62)); cam.lookAt(0, 0, 0); cam.updateMatrixWorld();
          const inv = cam.matrixWorldInverse, bx = new THREE.Box3(), pt = new THREE.Vector3(); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
          sc.children.forEach(o => { if (!o.isMesh || o === sh) return; bx.setFromObject(o); for (let i = 0; i < 8; i++) { pt.set(i & 1 ? bx.max.x : bx.min.x, i & 2 ? bx.max.y : bx.min.y, i & 4 ? bx.max.z : bx.min.z).applyMatrix4(inv); x0 = Math.min(x0, pt.x); x1 = Math.max(x1, pt.x); y0 = Math.min(y0, pt.y); y1 = Math.max(y1, pt.y); } });
          const VW = innerWidth, VH = innerHeight - 90, pad = .35; x0 -= pad; x1 += pad; y1 += pad; y0 -= pad + .45; let w = x1 - x0, h = y1 - y0; const cxm = (x0 + x1) / 2, cym = (y0 + y1) / 2;
          if (w / h > VW / VH) h = w * VH / VW; else w = h * VW / VH;
          Object.assign(cam, {left: cxm - w / 2, right: cxm + w / 2, top: cym + h / 2, bottom: cym - h / 2}); cam.updateProjectionMatrix();
          renderer.setPixelRatio(1); renderer.setSize(VW, VH); renderer.domElement.style.top = '90px'; renderer.render(sc, cam); renderer.render = () => {};
          const lay = document.createElement('div'); lay.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:99;font-family:Lexend,system-ui,sans-serif';
          lay.innerHTML = '<div style="position:absolute;left:40px;top:28px;font-size:30px;font-weight:800;color:#1d1a22">' + title + '<span style="font-size:15px;font-weight:600;color:#757080;margin-left:14px">' + ids.length + ' model · không theo tỉ lệ</span></div>';
          const v = new THREE.Vector3();
          cells.forEach(([x, z, l]) => { v.set(x, 0, z + .42).project(cam); const px = (v.x + 1) / 2 * innerWidth, py = 90 + (1 - v.y) / 2 * (innerHeight - 90);
            const d = document.createElement('div'); d.textContent = l; d.style.cssText = 'position:absolute;transform:translate(-50%,0);left:' + px + 'px;top:' + (py - 6) + 'px;font-size:15px;font-weight:600;color:#4a4553;max-width:' + (innerWidth / cols - 16) + 'px;text-align:center;line-height:1.25;background:#fffaf0cc;padding:1px 6px;border-radius:6px'; lay.appendChild(d); });
          document.body.style.background = '#fffaf0'; document.body.appendChild(lay);
        })()`)""")
        pg.wait_for_timeout(500); pg.screenshot(path=f'{OUT}/{name}.png'); pg.close(); print(name)
    b.close()
