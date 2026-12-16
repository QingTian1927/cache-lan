'use strict';
/* ============================================================================================
   CACHE LĂN — a Katamari-style booth game. A tiny pink Cache rolls through a low-poly MoMo City
   and swallows everything smaller than itself. 60 seconds, drag to roll, grow as big as you can.
   ============================================================================================ */
const $ = s => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem('cachelan-' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('cachelan-' + k, JSON.stringify(v)); } catch (e) {} }
};
if (location.hash === '#reset') ['best', 'elig', 'claim', 'seen'].forEach(k => { try { localStorage.removeItem('cachelan-' + k); } catch (e) {} });
if (!window.THREE) { document.body.insertAdjacentHTML('beforeend', '<div class="err">Không tải được thư viện 3D. Kiểm tra mạng rồi tải lại trang nhé.</div>'); throw new Error('three missing'); }

const LITE = (() => { if (location.hash === '#lite') return true; if (location.hash === '#full') return false; const v = store.get('gfx', null); if (v) return v === 'lite'; return (navigator.deviceMemory || 8) <= 4; })();
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TD_LOCK = '{{LOCK}}', TD_KEYS = '{{KEYS}}', TD_KEYS_W = '{{KEYSW}}';

/* ---------------- tuning ---------------- */
const DUR = 60;                 // seconds per run
const R0 = .3;                  // starting radius (1 world unit = 2.5 m, so the ball starts 1,5 m across)
const EAT = .8;                 // you can swallow anything whose footprint radius is at most EAT x your radius
let GROW = .34;              // r² += GROW · s²  (area-like growth: feels fast early, still rewarding late)
const M_PER_R = 5;              // diameter in metres = r · 5
const CAP = LITE ? 36 : 64;     // most objects kept visibly stuck to the ball
const TIERS = [                 // [radius, name, what it unlocks]
  [.3, 'Cache tí hon', 'trà sữa, nón, mèo'], [.4, 'Cỡ ghế đá', 'ghế, xe máy, cây'], [.75, 'Cỡ ô tô', 'ô tô, ki-ốt'],
  [1.44, 'Cỡ ngôi nhà', 'nhà, xe buýt'], [2.25, 'Cỡ cao ốc', 'cao ốc'], [3, 'Cỡ tháp Primary', 'tháp Primary'],
  [4, 'Cỡ toà MoMo', 'toà nhà MoMo'], [5.5, 'Nuốt cả thành phố!', '']];
const RANK = {S: 35, A: 25, B: 9};       // metres
const GIFT_RANKS = ['S', 'A'];

/* ---------------- renderer, scene, camera ---------------- */
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({canvas, antialias: !LITE, powerPreference: LITE ? 'low-power' : 'high-performance'});
renderer.setPixelRatio(LITE ? 1 : Math.min(2, devicePixelRatio || 1));
renderer.shadowMap.enabled = !LITE; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
// colours are written in sRGB (as designed) and converted to linear for lighting; the renderer converts back on output.
// Light then falls off naturally: lit faces keep their colour, shaded faces get rich instead of flat and washed out
const lin = hex => new THREE.Color(hex).convertSRGBToLinear();
renderer.outputEncoding = THREE.sRGBEncoding;
const SKY = new THREE.Color('#cfe9ff'); scene.background = SKY; scene.fog = new THREE.Fog(lin('#cfe9ff'), 30, 90);
const camera = new THREE.PerspectiveCamera(42, 1, .3, 500);
const hemi = new THREE.HemisphereLight('#e2ecf8', '#77704a', .3); scene.add(hemi);   // MoMo City's warm light: soft sky, strong low sun
const sun = new THREE.DirectionalLight('#ffe7b8', 1.12);
sun.castShadow = !LITE; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0006; sun.shadow.normalBias = .02;
scene.add(sun, sun.target);
const world = new THREE.Group(); scene.add(world);
function resize() {
  const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h;
  camera.fov = w / h < .7 ? 48 : 42; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

/* ---------------- low-poly kit: flat-shaded parts merged into one vertex-coloured geometry ---------------- */
const MAT = LITE ? new THREE.MeshLambertMaterial({vertexColors: true}) : new THREE.MeshStandardMaterial({vertexColors: true, roughness: .88, metalness: 0, flatShading: true});
const stdMat = (o = {}) => LITE ? new THREE.MeshLambertMaterial(o) : new THREE.MeshStandardMaterial(Object.assign({roughness: .7, metalness: 0, flatShading: true}, o));
const PRIM = {box: new THREE.BoxGeometry(1, 1, 1), sph: new THREE.IcosahedronGeometry(1, 1), ico: new THREE.IcosahedronGeometry(1, 0)};
const cylG = {}, coneG = {};
const cyl = seg => cylG[seg] || (cylG[seg] = new THREE.CylinderGeometry(1, 1, 1, seg));
const coneGeo = seg => coneG[seg] || (coneG[seg] = new THREE.ConeGeometry(1, 1, seg));
const _c = new THREE.Color(), _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s3 = new THREE.Vector3();
function part(geo, color, p, r, s) {
  const g = (geo.index ? geo.toNonIndexed() : geo.clone());
  _m4.compose(_v.set(p[0], p[1], p[2]), _q.setFromEuler(_e.set(r[0], r[1], r[2])), _s3.set(s[0], s[1], s[2])); g.applyMatrix4(_m4);
  Object.keys(g.attributes).forEach(k => { if (k !== 'position') g.deleteAttribute(k); });
  const n = g.attributes.position.count, col = new Float32Array(n * 3); _c.set(color).convertSRGBToLinear();
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); return g;
}
function merge(parts) {
  const total = parts.reduce((t, g) => t + g.attributes.position.count, 0), pos = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0; parts.forEach(g => { pos.set(g.attributes.position.array, o * 3); col.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; g.dispose(); });
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.BufferAttribute(pos, 3)); out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeVertexNormals(); out.computeBoundingSphere(); return out; // non-indexed: one normal per face, so it reads flat and faceted
}
// helpers: positions are part centres, sizes are full extents
const Bx = (w, h, d, x, y, z, c, ry = 0, rx = 0, rz = 0) => part(PRIM.box, c, [x, y, z], [rx, ry, rz], [w, h, d]);
const Cy = (rt, h, x, y, z, c, seg = 8, rx = 0, rz = 0, rb = rt) => { const g = new THREE.CylinderGeometry(rt, rb, 1, seg); const p = part(g, c, [x, y, z], [rx, 0, rz], [1, h, 1]); g.dispose(); return p; };
const Co = (r, h, x, y, z, c, seg = 6, ry = 0) => part(coneGeo(seg), c, [x, y, z], [0, ry, 0], [r, h, r]);
const Sp = (rx, ry, rz, x, y, z, c, low = false) => part(low ? PRIM.ico : PRIM.sph, c, [x, y, z], [0, 0, 0], [rx, ry, rz]);
const wheel = (r, x, y, z, w = .05) => Cy(r, w, x, y, z, '#2b2438', 8, Math.PI / 2);
const prism = (len, w, h, x, y, z, c) => { const g = new THREE.CylinderGeometry(1, 1, 1, 3); const p = part(g, c, [x, y, z], [0, 0, Math.PI / 2], [h, len, w * .58]); g.dispose(); return p; };

/* rounded, bevelled boxes (the MoMo City look): soft corners that catch the light. Light graphics fall back to plain boxes */
const RBG = {};
function rboxGeo(w, h, d, r) {
  const bs = LITE ? 0 : Math.min(.06, h / 5, r * .7), bv = bs / .8;
  r = Math.max(.001, Math.min(r, w / 2 - bs - .002, d / 2 - bs - .002));
  const key = [w, h, d, r].map(v => v.toFixed(3)).join();
  if (RBG[key]) return RBG[key];
  if (LITE) return RBG[key] = new THREE.BoxGeometry(w, h, d);
  const W0 = w - 2 * bs, D0 = d - 2 * bs, s = new THREE.Shape(), x = -W0 / 2 + r, y = -D0 / 2 + r, W = W0 - 2 * r, D = D0 - 2 * r;
  s.moveTo(x, y - r); s.lineTo(x + W, y - r); s.quadraticCurveTo(x + W + r, y - r, x + W + r, y); s.lineTo(x + W + r, y + D); s.quadraticCurveTo(x + W + r, y + D + r, x + W, y + D + r); s.lineTo(x, y + D + r); s.quadraticCurveTo(x - r, y + D + r, x - r, y + D); s.lineTo(x - r, y); s.quadraticCurveTo(x - r, y - r, x, y - r);
  const g = new THREE.ExtrudeGeometry(s, {depth: Math.max(.001, h - 2 * bv), bevelEnabled: bs > 0, bevelThickness: bv, bevelSize: bs, bevelSegments: 1, curveSegments: 2});
  g.rotateX(-Math.PI / 2); g.center(); return RBG[key] = g;
}
// tiny parts are not worth the bevel: they stay plain boxes (keeps thousands of small things cheap to draw)
const Rb = (w, h, d, x, y, z, c, r = .06, ry = 0, rx = 0, rz = 0) => Math.max(w, h, d) < .3 ? part(PRIM.box, c, [x, y, z], [rx, ry, rz], [w, h, d]) : part(rboxGeo(w, h, d, r), c, [x, y, z], [rx, ry, rz], [1, 1, 1]);
// a gable roof: a bevelled triangular prism, ridge along x
const GBG = {};
function gableGeo(w, h, d) {
  const key = [w, h, d].join(); if (GBG[key]) return GBG[key];
  const s = new THREE.Shape(); s.moveTo(-d / 2, 0); s.lineTo(d / 2, 0); s.lineTo(0, h); s.lineTo(-d / 2, 0);
  const b = LITE ? 0 : .05, g = new THREE.ExtrudeGeometry(s, {depth: w - 2 * b, bevelEnabled: !LITE, bevelThickness: b, bevelSize: b, bevelSegments: 1});
  g.translate(0, 0, -(w - 2 * b) / 2); g.rotateY(Math.PI / 2); return GBG[key] = g;
}
const Gb = (w, h, d, x, y, z, c, ry = 0) => part(gableGeo(w, h, d), c, [x, y, z], [0, ry, 0], [1, 1, 1]);
const Cyl = (r, h, x, y, z, c, seg = 12, rx = 0, rz = 0, rb = r) => { const g = new THREE.CylinderGeometry(r, rb, 1, LITE || Math.max(r, rb) < .065 ? Math.min(seg, 6) : Math.max(r, rb) < .12 ? Math.min(seg, 8) : seg); const p = part(g, c, [x, y, z], [rx, 0, rz], [1, h, 1]); g.dispose(); return p; };
const SPH = new THREE.IcosahedronGeometry(1, 2);
const Ball = (rx, ry, rz, x, y, z, c) => { const m = Math.max(rx, ry, rz); return part(LITE || m < .3 ? PRIM.ico : m < .45 ? PRIM.sph : SPH, c, [x, y, z], [0, 0, 0], [rx, ry, rz]); };

/* ---------------- what the city is made of ----------------
   s: footprint radius (swallow test + collision), h: height, cat: group name for the results screen.
   Models face +z (doors, shop fronts) and vehicles drive towards +x */
const P = {pink: '#f95396', momo: '#a50064', white: '#ffffff', cream: '#fff6e6', ink: '#2b2438', grey: '#8c93a3', dark: '#4a4f5c', leaf: '#5fb85a', leaf2: '#7cc96a', leafD: '#3f9a4f', trunk: '#8a5a3a', wood: '#c9905d', glass: '#a9d8ff', glassD: '#7fb8e6', sand: '#f1e3c4', orange: '#ff8a3d', yellow: '#ffc531', cyan: '#22b8cf', blue: '#2f7bff', red: '#e5484d', skin: '#f2c7a0', skin2: '#c98b62', hair: '#3a2a24', tire: '#2f2b38', glow: '#ffe48a', tail: '#ff4d5e', podium: '#efe7da', lot: '#e8dcc6'};
const ROOFS = ['#e8503f', '#f08a1c', '#d63f6e', '#2f74e0', '#e0489a', '#8452d8'];
const KINDS = {};
function kind(id, label, cat, s, h, build) { KINDS[id] = {id, label, cat, s, h, geo: merge(build()), _parts: build}; }

// small things
kind('cup', 'Ly trà sữa', 'đồ ăn vặt', .08, .26, () => [Cyl(.055, .16, 0, .08, 0, '#f3e2c7', 10, 0, 0, .045), Cyl(.05, .035, 0, .025, 0, '#5b3a29', 10), Cyl(.064, .03, 0, .175, 0, P.white, 10), Cyl(.012, .14, .02, .24, 0, P.pink, 6, 0, .25)]);
kind('cone', 'Nón giao thông', 'đồ lặt vặt', .1, .26, () => [Rb(.2, .035, .2, 0, .018, 0, P.orange, .03), Co(.085, .22, 0, .14, 0, P.orange, 10), Cyl(.058, .04, 0, .13, 0, P.white, 10, 0, 0, .066)]);
kind('coin', 'Đồng xu MoMo', 'đồ lặt vặt', .1, .2, () => [Cyl(.095, .035, 0, .1, 0, P.pink, 16, Math.PI / 2), Cyl(.07, .04, 0, .1, 0, '#ffd0e3', 16, Math.PI / 2), Rb(.05, .05, .044, 0, .1, 0, P.white, .015)]);
kind('flowerP', 'Chậu hoa', 'cây cối', .1, .26, () => [Cyl(.075, .1, 0, .05, 0, '#d9774a', 8, 0, 0, .055), Ball(.075, .06, .075, 0, .14, 0, P.leaf), Ball(.035, .035, .035, .03, .2, .02, P.pink), Ball(.03, .03, .03, -.04, .19, -.02, P.yellow)]);
kind('flowerY', 'Khóm hoa', 'cây cối', .1, .22, () => [Ball(.09, .07, .09, 0, .06, 0, P.leaf2), Ball(.035, .035, .035, .03, .13, .02, P.yellow), Ball(.03, .03, .03, -.04, .12, -.03, P.white), Ball(.03, .03, .03, 0, .12, .05, '#ff7aa8'), Ball(.028, .028, .028, -.05, .11, .04, '#b58cff')]);
kind('banhmi', 'Ổ bánh mì', 'đồ ăn vặt', .12, .1, () => [Ball(.13, .05, .055, 0, .05, 0, '#e8b56a'), Rb(.16, .02, .03, 0, .09, 0, '#c98b3a', .01), Ball(.09, .015, .04, 0, .075, .035, '#7cc96a')]);
kind('can', 'Lon nước', 'đồ ăn vặt', .07, .12, () => [Cyl(.035, .1, 0, .05, 0, P.red, 12), Cyl(.036, .02, 0, .06, 0, P.white, 12), Cyl(.032, .012, 0, .105, 0, '#d9d9e0', 12)]);
kind('duck', 'Vịt cao su', 'đồ lặt vặt', .08, .14, () => [Ball(.07, .055, .055, 0, .055, 0, P.yellow), Ball(.042, .042, .042, .04, .12, 0, P.yellow), Rb(.045, .018, .035, .085, .115, 0, P.orange, .008), Ball(.008, .008, .008, .07, .135, .025, P.ink), Ball(.008, .008, .008, .07, .135, -.025, P.ink)]);
kind('hydrant', 'Trụ cứu hoả', 'đồ lặt vặt', .1, .3, () => [Rb(.16, .035, .16, 0, .018, 0, '#c73a3a', .03), Cyl(.06, .2, 0, .13, 0, P.red, 12, 0, 0, .068), Ball(.064, .05, .064, 0, .23, 0, P.red), Cyl(.025, .16, 0, .15, 0, '#c73a3a', 8, 0, Math.PI / 2), Cyl(.02, .03, 0, .28, 0, '#c73a3a', 8)]);
kind('bin', 'Thùng rác', 'đồ lặt vặt', .15, .34, () => [Rb(.24, .28, .24, 0, .14, 0, '#2fb874', .05), Rb(.27, .05, .27, 0, .3, 0, '#1f8f57', .05), Rb(.08, .025, .04, 0, .34, 0, '#1f8f57', .01), Rb(.12, .06, .01, 0, .18, .125, P.white, .02)]);
kind('mailbox', 'Hòm thư', 'đồ lặt vặt', .12, .5, () => [Cyl(.025, .3, 0, .15, 0, P.dark, 8), Rb(.16, .14, .22, 0, .37, 0, P.blue, .04), Rb(.165, .02, .1, 0, .35, .06, P.white, .008), Rb(.17, .03, .23, 0, .45, 0, '#1d64e6', .03)]);
kind('lamp', 'Cột đèn', 'đồ lặt vặt', .12, 1.4, () => [Rb(.12, .06, .12, 0, .03, 0, P.grey, .02), Cyl(.03, 1.3, 0, .68, 0, P.grey, 8, 0, 0, .042), Rb(.34, .06, .12, .12, 1.32, 0, P.grey, .03), Rb(.2, .02, .08, .17, 1.285, 0, '#fff3c4', .01)]);
kind('tlight', 'Đèn giao thông', 'đồ lặt vặt', .12, 1.3, () => [Rb(.12, .06, .12, 0, .03, 0, P.grey, .02), Cyl(.03, 1.05, 0, .55, 0, P.grey, 8), Rb(.14, .38, .14, 0, 1.15, 0, P.tire, .04), Ball(.04, .04, .02, 0, 1.27, .07, '#ff5a5f'), Ball(.04, .04, .02, 0, 1.15, .07, '#ffc531'), Ball(.04, .04, .02, 0, 1.03, .07, '#3ddc84')]);
kind('cat', 'Mèo', 'thú cưng', .14, .26, () => [Ball(.12, .085, .08, 0, .1, 0, '#ffb52e'), Ball(.07, .065, .065, .11, .19, 0, '#ffb52e'), Co(.025, .05, .12, .26, .03, '#ffb52e', 4), Co(.025, .05, .12, .26, -.03, '#ffb52e', 4), Cyl(.016, .16, -.15, .16, 0, '#ffb52e', 6, 0, .55), Ball(.01, .01, .01, .17, .2, .025, P.ink), Ball(.01, .01, .01, .17, .2, -.025, P.ink)]);
kind('dog', 'Cún', 'thú cưng', .18, .34, () => [Ball(.15, .1, .09, 0, .17, 0, P.white), Ball(.08, .075, .075, .15, .27, 0, P.white), Ball(.03, .05, .02, .15, .26, .07, '#c98b62'), Ball(.03, .05, .02, .15, .26, -.07, '#c98b62'), Cyl(.03, .1, .1, .05, .05, P.white, 6), Cyl(.03, .1, -.1, .05, .05, P.white, 6), Cyl(.03, .1, .1, .05, -.05, P.white, 6), Cyl(.03, .1, -.1, .05, -.05, P.white, 6), Ball(.025, .025, .025, .23, .27, 0, P.ink), Cyl(.015, .1, -.16, .22, 0, P.white, 6, 0, .7)]);
const personKit = (shirt, skin, hair, pants = P.dark) => () => [Cyl(.035, .2, 0, .1, .045, pants, 8), Cyl(.035, .2, 0, .1, -.045, pants, 8), Rb(.06, .03, .05, .02, .015, .045, P.tire, .012), Rb(.06, .03, .05, .02, .015, -.045, P.tire, .012), Rb(.13, .21, .17, 0, .3, 0, shirt, .05), Ball(.07, .075, .07, 0, .47, 0, skin), Ball(.075, .045, .075, -.01, .52, 0, hair), Cyl(.025, .17, 0, .31, .1, shirt, 6, .25), Cyl(.025, .17, 0, .31, -.1, shirt, 6, -.25), Ball(.022, .022, .022, 0, .22, .12, skin), Ball(.022, .022, .022, 0, .22, -.12, skin)];
kind('personP', 'Bạn áo hồng', 'bạn đi ké', .16, .56, personKit(P.pink, P.skin, P.hair));
kind('personB', 'Bạn áo xanh', 'bạn đi ké', .16, .56, personKit('#32beff', P.skin2, P.hair, '#3a4a6a'));
kind('personY', 'Bạn áo vàng', 'bạn đi ké', .16, .56, personKit(P.yellow, P.skin, '#7a4a2a', '#6a5a8a'));
// more people: a few everyday ones, and some meme-ish characters (all made up, nobody in particular)
const VOICE = {
  memeMilkTea: ['Đừng làm đổ trân châu của tui!', 'Full topping đó nha!'], memeTiktok: ['Đang quay trend mà!', 'Cho lên xu hướng với!'], memeSleepy: ['Cho ngủ thêm 5 phút…', 'Zzz…'],
  memeShopping: ['Chốt đơn! Chốt đơn!', 'Freeship cho bạn nè!'], grandma: ['Cháu ơi chậm thôi!', 'Bà đi chợ mà!'],
  catQ: ['Meo… hay không meo?', 'Mở hộp ra mới biết!', 'Vừa sống vừa… meo!'],
  memeUncle: ['Uống trà đá không cháu?', 'Từ từ, bụng chú to lắm!'], memeDino: ['Graooo!', 'Khủng long cũng biết sợ!'], memeBanana: ['Chuối chưa chín đâu!', 'Đừng bóc tớ!'],
  memeSelfie: ['Khoan, cho chụp cái đã!', 'Góc này lên hình đẹp!'], memeGym: ['Tay to không sợ!', 'Để anh nâng thử xem!'], memeDeadline: ['Deadline dí sát rồi!', 'Sếp ơi em làm xong rồi!'], memeDab: ['Dab cái nhẹ!', 'Né đẹp chưa?'],
  dog: ['Gâu gâu!'], dogBlack: ['Gâu gâu!', 'Grừ…'], dogSpot: ['Gâu!'], dogCorgi: ['Gâu gâu!', 'Chân ngắn chạy không kịp!'], cat: ['Meo~', 'Méo!'], catBlack: ['Meo~'], catGrey: ['Méo!'],
  chicken: ['Ò ó o!', 'Cục ta cục tác!'], chick: ['Chiếp chiếp!'], pigeon: ['Gù gù~'], rabbit: ['Thỏ chạy đây!'], pig: ['Ụt ịt!'], goat: ['Beee~'], cow: ['Bòooo~'], buffalo: ['Ummmo~', 'Trâu chậm thôi mà!']
};
const legs4 = (L, W, h, r, c, y0 = 0) => [[L, W], [L, -W], [-L, W], [-L, -W]].map(([x, z]) => Cyl(r, h, x, y0 + h / 2, z, c, 6));   // four legs for animals
const facing = (x, y, z, r, c) => Cyl(.002, r * 2.2, x, y, z, c, 6, 0, -Math.PI / 2, r);   // a little cone pointing forward (+x): snouts, beaks
kind('personG', 'Bạn áo xanh lá', 'bạn đi ké', .16, .56, personKit('#2fb874', P.skin, P.hair, '#3a4a6a'));
kind('personR', 'Bạn áo đỏ', 'bạn đi ké', .16, .56, personKit(P.red, P.skin2, '#2b2438', '#4a4f5c'));
kind('personNon', 'Cô đội nón lá', 'bạn đi ké', .16, .62, () => [...personKit(P.white, P.skin, P.hair, '#f3e2c7')(), Co(.14, .1, 0, .575, 0, '#f1e3c4', 12), Cyl(.003, .1, .05, .5, 0, '#c98b62', 4, 0, .5)]);
kind('personOld', 'Ông cụ tập thể dục', 'bạn đi ké', .16, .56, () => [...personKit('#ffffff', '#e8b996', '#d9d9e0', '#8a5a3a')(), Rb(.1, .008, .016, .07, .5, 0, P.ink, .004)]);
kind('memeUncle', 'Chú ba lỗ bụng bia', 'hội meme', .18, .56, () => [
  Cyl(.034, .18, 0, .09, .05, P.skin, 8), Cyl(.034, .18, 0, .09, -.05, P.skin, 8), Rb(.075, .02, .06, .02, .01, .05, '#2f7bff', .008), Rb(.075, .02, .06, .02, .01, -.05, '#2f7bff', .008),
  Rb(.15, .09, .19, 0, .22, 0, '#3a6ad4', .03), Ball(.13, .13, .13, .03, .32, 0, P.white), Ball(.06, .05, .09, .12, .29, 0, P.skin),
  Cyl(.03, .17, 0, .33, .13, P.skin, 6, .3), Cyl(.03, .17, 0, .33, -.13, P.skin, 6, -.3), Cyl(.022, .07, .03, .23, .16, '#ffc531', 8),
  Ball(.072, .075, .072, 0, .5, 0, P.skin), Ball(.075, .03, .075, -.015, .495, 0, '#3a2a22'), Rb(.016, .012, .07, .07, .475, 0, '#3a2a22', .004)]);
kind('memeDino', 'Bạn mặc đồ khủng long', 'hội meme', .2, .66, () => [
  Cyl(.05, .14, 0, .07, .065, '#4cc25e', 8), Cyl(.05, .14, 0, .07, -.065, '#4cc25e', 8), Ball(.13, .17, .12, 0, .3, 0, '#4cc25e'), Ball(.07, .13, .09, .07, .29, 0, '#c9f2a8'),
  Cyl(.07, .26, -.18, .2, 0, '#4cc25e', 8, 0, 1.15, .015), Cyl(.016, .07, .12, .37, .07, '#4cc25e', 6, 0, -1.2), Cyl(.016, .07, .12, .37, -.07, '#4cc25e', 6, 0, -1.2),
  Ball(.13, .085, .09, .08, .54, 0, '#4cc25e'), Rb(.1, .014, .14, .15, .5, 0, P.white, .005), Ball(.024, .024, .024, .1, .6, .055, P.white), Ball(.024, .024, .024, .1, .6, -.055, P.white),
  Ball(.012, .012, .012, .12, .605, .058, P.ink), Ball(.012, .012, .012, .12, .605, -.058, P.ink), ...[-.06, 0, .06].map(x => Co(.025, .05, x - .03, .64, 0, '#2f9a44', 4))]);
kind('memeBanana', 'Bạn mặc đồ quả chuối', 'hội meme', .16, .66, () => [
  Cyl(.03, .14, 0, .07, .045, P.dark, 8), Cyl(.03, .14, 0, .07, -.045, P.dark, 8), Ball(.1, .15, .1, 0, .24, 0, '#ffd23f'), Ball(.092, .14, .092, .025, .39, 0, '#ffd23f'), Ball(.065, .09, .065, .055, .53, 0, '#ffd23f'),
  Cyl(.016, .07, .08, .63, 0, '#7a5a2a', 6, 0, -.5), Ball(.02, .06, .055, .105, .4, 0, P.skin), Ball(.008, .008, .008, .122, .415, .022, P.ink), Ball(.008, .008, .008, .122, .415, -.022, P.ink),
  Cyl(.022, .15, .01, .33, .1, '#ffd23f', 6, .5), Cyl(.022, .15, .01, .33, -.1, '#ffd23f', 6, -.5), Ball(.03, .06, .03, -.02, .16, 0, '#e0b020')]);
kind('memeSelfie', 'Thánh sống ảo', 'hội meme', .16, .7, () => [...personKit('#ff7aa8', P.skin, '#2b2438', P.white)(), Rb(.02, .026, .13, .068, .48, 0, P.ink, .006),
  Cyl(.008, .34, .06, .44, .2, P.grey, 6, -.45), Rb(.012, .08, .045, .09, .6, .27, P.ink, .005)]);
kind('memeGym', 'Anh gym tay to', 'hội meme', .19, .58, () => [Cyl(.04, .2, 0, .1, .05, '#3a4a6a', 8), Cyl(.04, .2, 0, .1, -.05, '#3a4a6a', 8), Rb(.06, .03, .05, .02, .015, .05, P.white, .012), Rb(.06, .03, .05, .02, .015, -.05, P.white, .012),
  Rb(.15, .22, .26, 0, .32, 0, P.ink, .06), Ball(.06, .045, .08, .07, .38, 0, P.skin2), Ball(.055, .1, .055, 0, .33, .17, P.skin2), Ball(.055, .1, .055, 0, .33, -.17, P.skin2), Ball(.05, .05, .05, 0, .46, .15, P.skin2), Ball(.05, .05, .05, 0, .46, -.15, P.skin2),
  Cyl(.025, .08, .03, .22, .19, '#ff8a3d', 8), Ball(.068, .07, .068, 0, .52, 0, P.skin2), Ball(.07, .03, .07, -.01, .57, 0, P.ink)]);
kind('memeDeadline', 'Dân văn phòng chạy deadline', 'hội meme', .17, .56, () => [...personKit(P.white, P.skin, P.hair, '#3a4a6a')(), Rb(.012, .13, .03, .068, .32, 0, P.red, .004),
  Rb(.16, .012, .12, .12, .28, 0, '#8c93a3', .004), Rb(.012, .1, .12, .065, .33, 0, '#22b8cf', .004), Ball(.012, .02, .012, .06, .52, .065, '#a9d8ff')]);
kind('memeDab', 'Bạn đang dab', 'hội meme', .17, .6, () => [Cyl(.035, .2, 0, .1, .045, P.dark, 8), Cyl(.035, .2, 0, .1, -.045, P.dark, 8), Rb(.06, .03, .05, .02, .015, .045, P.tire, .012), Rb(.06, .03, .05, .02, .015, -.045, P.tire, .012),
  Rb(.13, .21, .17, 0, .3, 0, '#b58cff', .05), Ball(.07, .075, .07, .02, .45, .03, P.skin), Ball(.075, .045, .075, .01, .5, .03, P.hair), Rb(.012, .04, .08, .09, .47, .03, '#ff5a5f', .006),
  Cyl(.025, .22, .02, .5, .19, '#b58cff', 6, -.95), Cyl(.025, .16, .06, .44, .05, '#b58cff', 6, -1.45), Ball(.022, .022, .022, .03, .58, .27, P.skin)]);

// women: a shared kit (skirt or trousers, long hair, ponytail or bun), then a few everyday looks and some meme-ish ones of our own
const girlKit = ({top, skirt = null, pants = '#3a4a6a', skin = P.skin, hair = P.hair, style = 'long', shoes = P.tire}) => [
  ...(skirt ? [Cyl(.028, .19, 0, .095, .04, skin, 8), Cyl(.028, .19, 0, .095, -.04, skin, 8), Cyl(.07, .13, 0, .245, 0, skirt, 10, 0, 0, .11)]
            : [Cyl(.032, .24, 0, .12, .042, pants, 8), Cyl(.032, .24, 0, .12, -.042, pants, 8)]),
  Rb(.055, .025, .045, .02, .012, .04, shoes, .01), Rb(.055, .025, .045, .02, .012, -.04, shoes, .01),
  Rb(.12, .17, .16, 0, .37, 0, top, .05), Cyl(.022, .16, 0, .34, .095, top, 6, .22), Cyl(.022, .16, 0, .34, -.095, top, 6, -.22), Ball(.02, .02, .02, 0, .255, .115, skin), Ball(.02, .02, .02, 0, .255, -.115, skin),
  Ball(.066, .07, .066, 0, .51, 0, skin), Ball(.07, .045, .07, -.012, .553, 0, hair), Rb(.02, .028, .12, .052, .556, 0, hair, .01),
  ...(style === 'long' ? [Rb(.05, .2, .13, -.05, .45, 0, hair, .04)] : style === 'pony' ? [Ball(.035, .035, .035, -.075, .54, 0, hair), Cyl(.025, .14, -.09, .46, 0, hair, 6, 0, .25)]
    : style === 'bun' ? [Ball(.042, .042, .042, -.02, .61, 0, hair)] : style === 'twin' ? [Ball(.036, .036, .036, -.01, .6, .055, hair), Ball(.036, .036, .036, -.01, .6, -.055, hair)] : [])];
kind('girlY', 'Bạn váy vàng', 'bạn đi ké', .16, .6, () => girlKit({top: P.white, skirt: P.yellow, style: 'long', shoes: P.white}));
kind('girlB', 'Bạn áo xanh buộc tóc', 'bạn đi ké', .16, .6, () => girlKit({top: '#32beff', pants: '#3a4a6a', hair: '#7a4a2a', style: 'pony'}));
kind('girlAoDai', 'Cô áo dài trắng', 'bạn đi ké', .16, .6, () => [...girlKit({top: P.white, pants: P.white, style: 'long', shoes: '#c9905d'}), Rb(.13, .14, .16, 0, .25, 0, P.white, .04),
  Rb(.012, .2, .13, .062, .13, 0, P.white, .006), Rb(.012, .2, .13, -.062, .13, 0, P.white, .006)]);
kind('grandma', 'Bà ngoại đi chợ', 'bạn đi ké', .17, .56, () => [...girlKit({top: '#8f6ab8', pants: '#3a3448', skin: '#e8b996', hair: '#d9d9e0', style: 'bun'}),
  Cyl(.05, .07, .02, .23, .16, '#c9905d', 8), Cyl(.004, .08, .02, .29, .16, '#8a5a3a', 4, 0, 0), Ball(.025, .02, .02, .03, .27, .16, P.leaf)]);
kind('memeMilkTea', 'Cô nàng trà sữa full topping', 'hội meme', .17, .62, () => [...girlKit({top: '#d9e84a', pants: '#4a6aa0', hair: '#7a4a2a', style: 'bun', shoes: P.white}), Ball(.06, .05, .05, -.07, .46, 0, '#c9d83a'),
  Cyl(.055, .19, .05, .3, .17, '#f3e2c7', 10, 0, 0, .043), ...[[.07, .23, .17], [.04, .24, .2], [.05, .23, .14]].map(([x, y, z]) => Ball(.015, .015, .015, x, y, z, '#4a2a20')), Cyl(.06, .025, .05, .4, .17, P.white, 10), Cyl(.01, .12, .06, .47, .17, P.pink, 6, 0, .2)]);
kind('memeTiktok', 'Bạn nhảy TikTok', 'hội meme', .2, .66, () => [...girlKit({top: '#b58cff', skirt: P.white, hair: P.ink, style: 'twin', shoes: '#b58cff'}).filter((p, i) => i < 6 || i > 9),
  Cyl(.022, .17, .01, .5, .12, '#b58cff', 6, -.5), Cyl(.022, .17, .01, .5, -.12, '#b58cff', 6, .5), Ball(.02, .02, .02, .01, .58, .16, P.skin), Ball(.02, .02, .02, .01, .58, -.16, P.skin),
  Cyl(.008, .5, .32, .25, 0, P.grey, 6), ...Array.from({length: 10}, (_, k) => Ball(.012, .012, .012, .32, .56 + Math.sin(k * .628) * .08, Math.cos(k * .628) * .08, '#fff6c8')), Rb(.008, .07, .04, .32, .56, 0, P.ink, .004)]);
kind('memeSleepy', 'Bạn ngủ gật ôm gối', 'hội meme', .17, .6, () => [...girlKit({top: '#a9d8ff', pants: '#a9d8ff', hair: '#5a3a2a', style: 'long', shoes: '#ffd0e3'}), Rb(.08, .13, .17, .09, .35, 0, P.white, .05),
  ...[[.03, .4, .08], [-.03, .33, -.06], [.02, .2, .06]].map(([x, y, z]) => Ball(.012, .012, .012, .062 + x * 0, y, z, P.white)), Rb(.012, .03, .14, .062, .54, 0, '#b58cff', .01), Rb(.004, .006, .03, .066, .505, .025, P.ink), Rb(.004, .006, .03, .066, .505, -.025, P.ink)]);
kind('memeShopping', 'Chị chốt đơn live', 'hội meme', .19, .6, () => [...girlKit({top: P.red, skirt: P.red, hair: '#2b2438', style: 'long', shoes: P.ink}), Rb(.03, .018, .13, .03, .585, 0, P.ink, .006),
  ...[[.02, .19, .17, P.pink], [-.04, .17, .19, P.yellow], [.03, .18, -.17, '#32beff']].map(([x, y, z, c]) => Rb(.09, .1, .03, x, y, z, c, .01)), Rb(.012, .06, .035, .09, .36, -.12, P.ink, .004)]);
// Schrödinger's cat: a sealed box with a hazard label, and a cat peeking out that is half alive (orange, open eyes) and half not (pale, X eyes)
kind('catQ', 'Mèo của Schrödinger', 'hội meme', .16, .34, () => [Rb(.26, .2, .24, 0, .1, 0, '#c9905d', .012), Rb(.28, .03, .26, 0, .215, 0, '#a87445', .01), Rb(.006, .2, .03, .131, .1, 0, '#a87445', .003),
  Rb(.006, .12, .12, .133, .1, .05, '#ffc531', .006), Ball(.013, .013, .004, .137, .1, .05, P.ink), ...[0, 2.09, 4.19].map(a => Ball(.019, .019, .004, .137, .1 + Math.sin(a) * .031, .05 + Math.cos(a) * .031, P.ink)),
  Rb(.006, .06, .02, .133, .115, -.07, P.ink, .003), Ball(.013, .013, .004, .137, .066, -.07, P.ink),
  Ball(.075, .075, .045, .03, .29, .037, '#ffb52e'), Ball(.075, .075, .045, .03, .29, -.037, '#cfe3f5'), Co(.03, .06, .03, .375, .05, '#ffb52e', 4), Co(.03, .06, .03, .375, -.05, '#cfe3f5', 4),
  Ball(.014, .016, .01, .095, .3, .034, P.ink), Rb(.005, .038, .008, .1, .3, -.034, '#4a4f5c', .002, 0, .8), Rb(.005, .038, .008, .1, .3, -.034, '#4a4f5c', .002, 0, -.8),
  Ball(.024, .016, .03, .1, .232, .06, '#ffb52e'), Ball(.024, .016, .03, .1, .232, -.06, '#cfe3f5')]);
// pets and animals (they face +x and wander round their patch)
const dogKit = (c, ear, extra = () => []) => () => [Ball(.15, .1, .09, 0, .17, 0, c), Ball(.08, .075, .075, .15, .27, 0, c), Ball(.03, .05, .02, .15, .26, .07, ear), Ball(.03, .05, .02, .15, .26, -.07, ear),
  ...legs4(.1, .05, .1, .03, c), Ball(.025, .025, .025, .23, .27, 0, P.ink), Cyl(.015, .1, -.16, .22, 0, c, 6, 0, .7), ...extra()];
kind('dogBlack', 'Cún mực', 'thú cưng', .18, .34, dogKit('#2b2438', '#2b2438', () => [Ball(.012, .008, .012, .2, .31, .03, '#e0921a'), Ball(.012, .008, .012, .2, .31, -.03, '#e0921a')]));
kind('dogSpot', 'Cún đốm', 'thú cưng', .18, .34, dogKit(P.white, P.ink, () => [[.04, .25, .05], [-.06, .24, -.04], [-.02, .2, .085], [.08, .14, -.08]].map(([x, y, z]) => Ball(.03, .025, .025, x, y, z, P.ink))));
kind('dogCorgi', 'Cún corgi', 'thú cưng', .17, .3, () => [Ball(.17, .085, .09, 0, .13, 0, '#e0922a'), Ball(.08, .06, .075, .06, .1, 0, P.white), Ball(.075, .07, .07, .17, .21, 0, '#e0922a'), Ball(.045, .035, .04, .22, .18, 0, P.white),
  Co(.035, .08, .15, .3, .045, '#e0922a', 4), Co(.035, .08, .15, .3, -.045, '#e0922a', 4), ...legs4(.1, .05, .06, .028, P.white), Ball(.02, .02, .02, .26, .2, 0, P.ink), Ball(.035, .035, .035, -.17, .16, 0, '#e0922a')]);
const catKit = (c, eye = P.ink, extra = () => []) => () => [Ball(.12, .085, .08, 0, .1, 0, c), Ball(.07, .065, .065, .11, .19, 0, c), Co(.025, .05, .12, .26, .03, c, 4), Co(.025, .05, .12, .26, -.03, c, 4),
  Cyl(.016, .16, -.15, .16, 0, c, 6, 0, .55), Ball(.012, .012, .01, .17, .2, .025, eye), Ball(.012, .012, .01, .17, .2, -.025, eye), ...extra()];
kind('catBlack', 'Mèo mun', 'thú cưng', .14, .26, catKit('#2b2438', '#ffc531'));
kind('catGrey', 'Mèo mướp', 'thú cưng', .14, .26, catKit('#9aa0ab', P.ink, () => [-.06, 0, .06].map(x => Rb(.026, .012, .13, x, .178, 0, '#5c6270', .004))));
kind('catLoaf', 'Mèo ổ bánh mì', 'thú cưng', .13, .2, () => [Ball(.13, .08, .1, 0, .08, 0, '#ffb52e'), Cyl(.017, .15, -.01, .045, .075, '#ffb52e', 6, 0, Math.PI / 2), Ball(.065, .06, .065, .1, .13, 0, '#ffb52e'), Co(.022, .045, .11, .2, .03, '#ffb52e', 4), Co(.022, .045, .11, .2, -.03, '#ffb52e', 4),
  Rb(.004, .004, .025, .16, .13, .025, P.ink), Rb(.004, .004, .025, .16, .13, -.025, P.ink)]);
kind('catBox', 'Mèo trong hộp', 'thú cưng', .15, .28, () => [Rb(.26, .16, .22, 0, .08, 0, '#c9905d', .01), Rb(.26, .01, .22, 0, .161, 0, '#8a5a3a', .004), Rb(.02, .07, .22, .13, .19, 0, '#d9a06d', .004, 0, 0, -.6), Rb(.02, .07, .22, -.13, .19, 0, '#d9a06d', .004, 0, 0, .6),
  Ball(.065, .06, .065, .02, .2, 0, '#9aa0ab'), Co(.022, .045, .03, .27, .03, '#9aa0ab', 4), Co(.022, .045, .03, .27, -.03, '#9aa0ab', 4), Ball(.012, .012, .01, .08, .21, .025, P.ink), Ball(.012, .012, .01, .08, .21, -.025, P.ink)]);
kind('chick', 'Gà con', 'động vật', .045, .08, () => [Ball(.035, .032, .032, 0, .04, 0, '#ffd23f'), Ball(.022, .022, .022, .025, .07, 0, '#ffd23f'), facing(.05, .07, 0, .008, P.orange), Ball(.005, .005, .005, .04, .078, .012, P.ink), Ball(.005, .005, .005, .04, .078, -.012, P.ink)]);
kind('chicken', 'Gà trống', 'động vật', .08, .22, () => [Ball(.075, .06, .055, 0, .09, 0, '#c9622f'), Ball(.04, .05, .04, .06, .15, 0, '#e8a046'), Rb(.04, .03, .008, .065, .2, 0, P.red, .004), Ball(.012, .018, .008, .085, .13, 0, P.red), facing(.1, .155, 0, .012, P.yellow),
  Co(.04, .1, -.07, .15, 0, '#1f6a4a', 4), Co(.03, .08, -.08, .13, .02, '#2b2438', 4), Cyl(.008, .05, .01, .025, .025, P.yellow, 4), Cyl(.008, .05, .01, .025, -.025, P.yellow, 4)]);
kind('pigeon', 'Bồ câu', 'động vật', .06, .1, () => [Ball(.06, .04, .035, 0, .055, 0, '#9aa0ab'), Ball(.028, .028, .028, .045, .09, 0, '#6a7180'), Ball(.02, .012, .03, .04, .07, 0, '#5fb8a0'), facing(.075, .09, 0, .007, P.ink), Co(.03, .05, -.06, .06, 0, '#6a7180', 4)]);
kind('rabbit', 'Thỏ', 'động vật', .08, .2, () => [Ball(.07, .055, .055, 0, .06, 0, P.white), Ball(.04, .04, .04, .06, .1, 0, P.white), Ball(.012, .055, .02, .05, .18, .02, P.white), Ball(.012, .055, .02, .05, .18, -.02, P.white), Ball(.008, .04, .012, .055, .18, .02, '#ffb3c8'),
  Ball(.008, .04, .012, .055, .18, -.02, '#ffb3c8'), Ball(.008, .008, .008, .095, .11, .018, P.ink), Ball(.008, .008, .008, .095, .11, -.018, P.ink), Ball(.02, .02, .02, -.07, .07, 0, P.white)]);
kind('pig', 'Heo con', 'động vật', .16, .24, () => [Ball(.15, .1, .1, 0, .14, 0, '#ffb3c8'), Ball(.075, .07, .07, .14, .17, 0, '#ffb3c8'), Cyl(.035, .03, .22, .16, 0, '#ff8fb1', 8, 0, -Math.PI / 2), Ball(.008, .012, .006, .236, .16, .014, '#c95f84'), Ball(.008, .012, .006, .236, .16, -.014, '#c95f84'),
  Co(.03, .05, .14, .25, .05, '#ff8fb1', 4), Co(.03, .05, .14, .25, -.05, '#ff8fb1', 4), Ball(.01, .01, .01, .19, .2, .035, P.ink), Ball(.01, .01, .01, .19, .2, -.035, P.ink), ...legs4(.08, .05, .07, .03, '#ff8fb1'), Ball(.02, .02, .02, -.15, .17, 0, '#ff8fb1')]);
kind('goat', 'Dê', 'động vật', .2, .42, () => [Ball(.16, .1, .09, 0, .25, 0, P.white), Ball(.07, .065, .055, .17, .36, 0, P.white), Ball(.04, .03, .035, .23, .33, 0, '#e8e2d6'), Ball(.015, .04, .015, .2, .28, 0, '#d9d2c4'),
  Cyl(.012, .09, .14, .44, .03, '#8a7a5a', 4, .5, .6), Cyl(.012, .09, .14, .44, -.03, '#8a7a5a', 4, -.5, .6), Ball(.035, .015, .03, .16, .37, .06, P.white), Ball(.035, .015, .03, .16, .37, -.06, P.white), Ball(.01, .01, .01, .215, .38, .03, P.ink), Ball(.01, .01, .01, .215, .38, -.03, P.ink),
  ...legs4(.1, .05, .17, .025, '#e8e2d6'), Co(.025, .05, -.17, .3, 0, P.white, 4)]);
kind('cow', 'Bò sữa', 'động vật', .36, .62, () => [Rb(.46, .22, .24, 0, .36, 0, P.white, .09), ...[[.08, .43, .12], [-.12, .35, .12], [-.05, .42, -.12], [.13, .32, -.12], [-.16, .45, 0]].map(([x, y, z]) => Rb(.12, .1, .01, x, y, z, P.ink, .02)),
  Rb(.15, .15, .15, .29, .48, 0, P.white, .05), Rb(.06, .08, .14, .37, .43, 0, '#ffb3c8', .03), Rb(.06, .04, .02, .28, .55, .09, P.ink, .01), Rb(.06, .04, .02, .28, .55, -.09, P.ink, .01), Cyl(.012, .06, .27, .58, .05, '#f1e3c4', 4, .6), Cyl(.012, .06, .27, .58, -.05, '#f1e3c4', 4, -.6),
  Ball(.012, .012, .012, .36, .52, .05, P.ink), Ball(.012, .012, .012, .36, .52, -.05, P.ink), ...legs4(.17, .085, .25, .035, P.white), Ball(.05, .03, .05, -.02, .23, 0, '#ffb3c8'), Cyl(.01, .22, -.24, .34, 0, P.white, 4)]);
kind('buffalo', 'Trâu', 'động vật', .4, .62, () => [Rb(.5, .25, .27, 0, .37, 0, '#4a4f5c', .1), Rb(.16, .16, .17, .31, .46, 0, '#4a4f5c', .06), Rb(.06, .08, .13, .39, .41, 0, '#3a3e4a', .03),
  Cyl(.022, .2, .29, .58, .14, '#e8e2d6', 6, 1, 0, .036), Cyl(.022, .2, .29, .58, -.14, '#e8e2d6', 6, -1, 0, .036), Cyl(.008, .12, .29, .692, .239, '#e8e2d6', 6, .25, 0, .022), Cyl(.008, .12, .29, .692, -.239, '#e8e2d6', 6, -.25, 0, .022),
  Ball(.014, .014, .014, .38, .5, .06, P.ink), Ball(.014, .014, .014, .38, .5, -.06, P.ink), ...legs4(.18, .09, .25, .04, '#3a3e4a'), Cyl(.01, .22, -.27, .34, 0, '#3a3e4a', 4)]);
kind('bench', 'Ghế đá', 'đồ lặt vặt', .32, .4, () => [Rb(.62, .05, .2, 0, .2, 0, P.wood, .03), Rb(.62, .14, .04, 0, .33, -.08, P.wood, .02), Rb(.05, .2, .18, -.25, .1, 0, P.grey, .015), Rb(.05, .2, .18, .25, .1, 0, P.grey, .015)]);
const wheelP = (r, x, y, z, w = .05, hub = P.white) => [Cyl(r, w, x, y, z, P.tire, 12, Math.PI / 2), Cyl(r * .5, w + .01, x, y, z, hub, 10, Math.PI / 2)];
kind('bike', 'Xe đạp', 'xe cộ', .26, .42, () => [...wheelP(.11, -.17, .11, 0, .025, '#d9d9e0'), ...wheelP(.11, .17, .11, 0, .025, '#d9d9e0'), Rb(.34, .03, .03, 0, .2, 0, '#22b8cf', .01, 0, 0, .3), Rb(.26, .03, .03, -.02, .24, 0, '#22b8cf', .01, 0, 0, -.5), Rb(.1, .03, .06, -.08, .33, 0, P.ink, .012), Rb(.03, .03, .16, .14, .34, 0, P.ink, .01)]);
const scooterKit = c => () => [...wheelP(.1, -.2, .1, 0, .06), ...wheelP(.1, .2, .1, 0, .06), Rb(.42, .13, .15, -.02, .2, 0, c, .05), Rb(.18, .06, .14, -.07, .3, 0, P.ink, .025), Rb(.06, .24, .08, .19, .3, 0, c, .025, 0, 0, -.25), Rb(.03, .03, .26, .22, .43, 0, P.ink, .01), Rb(.03, .04, .06, .235, .37, 0, '#fff3c4', .01)];
kind('scooter', 'Xe máy', 'xe cộ', .3, .45, scooterKit('#e5484d'));
kind('scooterM', 'Xe máy giao hàng MoMo', 'xe cộ', .3, .55, () => [...scooterKit(P.pink)(), Rb(.2, .17, .22, -.17, .43, 0, P.pink, .04), Rb(.21, .04, .23, -.17, .53, 0, P.white, .02)]);
// greenery: MoMo City's three-tier pines, round trees with a couple of lumps
kind('bush', 'Bụi cây', 'cây cối', .25, .36, () => [Ball(.25, .18, .22, 0, .16, 0, '#5fa24a'), Ball(.15, .13, .15, .12, .22, .06, '#74b85a'), Ball(.13, .11, .13, -.1, .2, -.06, '#5fa24a')]);
const pineKit = c => () => [Cyl(.06, .3, 0, .15, 0, P.trunk, 7, 0, 0, .085), Co(.34, .5, 0, .48, 0, c, 7), Co(.27, .42, 0, .74, 0, c, 7, .45), Co(.18, .34, 0, .97, 0, c, 7, .9)];
kind('pine', 'Cây thông', 'cây cối', .3, 1.15, pineKit('#447d58'));
kind('pine2', 'Cây thông', 'cây cối', .3, 1.15, pineKit('#5a946a'));
kind('tree', 'Cây xanh', 'cây cối', .4, 1.15, () => [Cyl(.07, .45, 0, .22, 0, P.trunk, 8, 0, 0, .1), Ball(.4, .34, .4, 0, .72, 0, '#4f9d4f'), Ball(.26, .22, .26, .2, .9, .1, '#6cb85a'), Ball(.22, .2, .22, -.18, .86, -.12, '#5aa84f')]);
// street food and shops
kind('cart', 'Xe đẩy bán hàng', 'quán xá', .42, .95, () => [...wheelP(.12, -.22, .12, .22, .04), ...wheelP(.12, -.22, .12, -.22, .04), Rb(.66, .36, .42, 0, .36, 0, P.white, .05), Rb(.68, .06, .44, 0, .57, 0, P.pink, .03), Rb(.4, .14, .03, 0, .4, .22, '#ffd0e3', .02), Cyl(.015, .32, .0, .74, 0, P.grey, 6), Co(.42, .16, 0, .95, 0, P.pink, 10), Ball(.04, .04, .04, 0, 1.04, 0, P.white)]);
kind('kiosk', 'Ki-ốt Cache', 'quán xá', .55, 1.2, () => [Rb(1.1, .1, .95, 0, .05, 0, P.podium, .06), Rb(.95, .74, .82, 0, .46, -.02, P.white, .1), Rb(1.05, .1, .95, 0, .87, -.02, P.pink, .06), Rb(1.1, .1, .45, 0, .78, .4, P.pink, .04, 0, .35), Rb(.6, .3, .05, 0, .5, .4, P.glass, .03), Rb(.26, .22, .05, 0, .5, .42, P.yellow, .03), Rb(.5, .26, .06, 0, 1.06, -.1, P.white, .05), Rb(.38, .12, .065, 0, 1.06, -.1, P.pink, .03)]);
// vehicles: MoMo City's car models, scaled up (body, glass cabin with a coloured roof slab, lights, wheels with hubs)
const K = 3.4;
const cabin = (m, x, y, L, Ht, Wd) => [Rb(L * K, Ht * K, Wd * K, x * K, y * K, 0, P.glass, .035 * K), Rb((L - .02) * K, .025 * K, (Wd - .012) * K, x * K, (y + Ht / 2 + .008) * K, 0, m, .012 * K)];
const lights = (front, back, y, wd = .06) => [wd, -wd].flatMap(z => [Rb(.012 * K, .025 * K, .035 * K, front * K, y * K, z * K, P.glow, .004 * K), Rb(.012 * K, .022 * K, .03 * K, back * K, y * K, z * K, P.tail, .004 * K)]);
const wheels4 = (xs, r = .05) => xs.flatMap(a => [.09, -.09].flatMap(b => wheelP(r * K, a * K, r * K, b * K, .03 * K)));
const CAR = {
  hatch: m => [Rb(.28 * K, .09 * K, .19 * K, 0, .085 * K, 0, m, .04 * K), ...cabin(m, -.03, .165, .16, .075, .17), ...lights(.141, -.141, .095), ...wheels4([-.085, .085])],
  sedan: m => [Rb(.36 * K, .08 * K, .19 * K, 0, .08 * K, 0, m, .035 * K), ...cabin(m, -.02, .155, .18, .07, .17), ...lights(.181, -.181, .09), ...wheels4([-.115, .115])],
  suv: m => [Rb(.33 * K, .13 * K, .2 * K, 0, .105 * K, 0, m, .045 * K), ...cabin(m, -.025, .2, .24, .065, .19), Rb(.2 * K, .012 * K, .012 * K, -.025 * K, .247 * K, .07 * K, P.tire, .004 * K), Rb(.2 * K, .012 * K, .012 * K, -.025 * K, .247 * K, -.07 * K, P.tire, .004 * K), ...lights(.166, -.166, .12), ...wheels4([-.1, .1], .055)],
  van: m => [Rb(.37 * K, .2 * K, .2 * K, -.005 * K, .13 * K, 0, m, .05 * K), Rb(.1 * K, .07 * K, .205 * K, .12 * K, .185 * K, 0, P.glass, .02 * K), Rb(.17 * K, .05 * K, .206 * K, -.06 * K, .19 * K, 0, P.glass, .01 * K), Rb(.3 * K, .02 * K, .17 * K, -.03 * K, .24 * K, 0, P.white, .01 * K), ...lights(.186, -.191, .1, .07), ...wheels4([-.12, .12], .055)],
  truck: m => [Rb(.13 * K, .1 * K, .2 * K, .15 * K, .08 * K, 0, m, .03 * K), ...cabin(m, .15, .16, .12, .065, .19), Rb(.28 * K, .2 * K, .21 * K, -.065 * K, .15 * K, 0, '#ffcfa6', .025 * K), Rb(.27 * K, .025 * K, .2 * K, -.065 * K, .257 * K, 0, m, .01 * K), Rb(.2 * K, .05 * K, .005 * K, -.065 * K, .16 * K, .107 * K, P.pink, .01 * K), ...lights(.216, -.206, .09, .07), ...wheels4([-.16, -.05, .15], .055)],
  pickup: m => [Rb(.36 * K, .08 * K, .2 * K, 0, .075 * K, 0, m, .03 * K), ...cabin(m, .06, .155, .13, .075, .19), Rb(.16 * K, .01 * K, .17 * K, -.09 * K, .118 * K, 0, '#4a4452', .004 * K), ...[.093, -.093].map(z => Rb(.17 * K, .05 * K, .014 * K, -.09 * K, .14 * K, z * K, m, .005 * K)), Rb(.014 * K, .05 * K, .2 * K, -.172 * K, .14 * K, 0, m, .005 * K), Rb(.07 * K, .07 * K, .07 * K, -.07 * K, .158 * K, .03 * K, '#b9834f', .01 * K), ...lights(.181, -.181, .085), ...wheels4([-.11, .11], .055)]
};
kind('carR', 'Ô tô', 'ô tô', .6, .7, () => CAR.hatch('#e5484d'));
kind('carB', 'Ô tô', 'ô tô', .65, .65, () => CAR.sedan('#2f7bff'));
kind('carW', 'Ô tô', 'ô tô', .62, .85, () => CAR.suv('#f4f1ea'));
kind('carG', 'Ô tô', 'ô tô', .6, .7, () => CAR.hatch('#2fb874'));
kind('taxi', 'Taxi MoMo', 'ô tô', .65, .85, () => [...CAR.sedan(P.pink), Rb(.22, .1, .14, -.07, .72, 0, P.white, .04), Rb(.16, .04, .145, -.07, .72, 0, P.pink, .015)]);
kind('van', 'Xe tải nhỏ', 'ô tô', .78, .95, () => CAR.truck('#ffb52e'));
kind('pickup', 'Xe bán tải', 'ô tô', .65, .65, () => CAR.pickup('#ff7a1a'));
kind('minivan', 'Xe van', 'ô tô', .66, .85, () => CAR.van('#8f7cf5'));
kind('bus', 'Xe buýt', 'xe buýt', 1.35, 1.15, () => [Rb(2.5, .7, .8, 0, .5, 0, '#ffc531', .14), Rb(2.46, .3, .82, -.02, .7, 0, P.glass, .1), Rb(2.4, .08, .74, 0, .9, 0, P.white, .06), Rb(.06, .34, .6, 1.24, .66, 0, P.glass, .03), Rb(1.6, .06, .83, -.2, .42, 0, P.pink, .02), Rb(.5, .14, .4, -.5, .99, 0, P.white, .05), ...[.3, -.3].flatMap(z => [Rb(.04, .08, .1, 1.26, .3, z, P.glow, .02), Rb(.04, .08, .1, -1.26, .3, z, P.tail, .02)]), ...[.8, -.8].flatMap(x => [.4, -.4].flatMap(z => wheelP(.18, x, .18, z, .08)))]);
// homes: MoMo City's chapter 2/3 house styles at street scale
const SCL = 2.9, sc = v => v * SCL;
const yard = () => Rb(sc(.86), .08, sc(.82), 0, .04, 0, P.lot, .12);
const winF = (w, h, x, y, z, ry = 0) => [Rb(w + .06, h + .06, .04, x, y, z, P.white, .02, ry), Rb(w, h, .05, x + (ry ? .012 : 0), y, z + (ry ? 0 : .012), P.glass, .02, ry)];
const gableHouse = (wall, roof, tall) => () => { const bh = sc(tall ? .58 : .42), W = sc(.58), D = sc(.52); return [yard(), Rb(W, bh, D, 0, bh / 2 + .08, -.1, wall, .1), Gb(W + .2, .75, D + .28, 0, bh + .08, -.1, roof), Rb(.24, .6, .24, .4, bh + .55, -.45, roof, .05), Rb(.34, .58, .05, -.35, .37, D / 2 - .08, '#8a5a3a', .04), ...winF(.36, .32, .35, bh * .55, D / 2 - .09), ...(tall ? winF(.36, .28, -.35, bh * .8, D / 2 - .09) : []), Rb(.5, .05, .3, -.35, .1, D / 2 + .08, P.podium, .03)]; };
kind('houseA', 'Ngôi nhà', 'nhà', 1.15, 2.1, gableHouse('#ffffff', ROOFS[0], false));
kind('houseB', 'Nhà hai tầng', 'nhà', 1.15, 2.6, gableHouse('#fff3e0', ROOFS[3], true));
kind('houseC', 'Ngôi nhà', 'nhà', 1.15, 2.1, gableHouse('#ffe6ef', ROOFS[4], false));
kind('houseF', 'Nhà vườn', 'nhà', 1.2, 2.3, () => [yard(), Rb(sc(.52), sc(.36), sc(.46), sc(-.08), sc(.18) + .08, sc(-.06), P.white, .1), part(new THREE.ConeGeometry(1, 1, 4), '#2fa36b', [sc(-.08), sc(.36) + .08 + .45, sc(-.06)], [0, Math.PI / 4, 0], [sc(.44) * 1.05, .9, sc(.44)]), Rb(.18, .5, .18, sc(.06), sc(.6), sc(-.14), '#e5484d', .04), Rb(.3, .52, .05, sc(-.08), .34, sc(.17), '#8a5a3a', .04), ...winF(.26, .24, sc(-.26), .72, sc(.17)), ...winF(.26, .24, sc(.1), .72, sc(.17)), Cyl(.08, .5, sc(.3), .3, sc(.26), P.trunk, 7), Ball(.38, .34, .38, sc(.3), .82, sc(.26), '#3f925d'), ...[0, 1, 2, 3, 4, 5, 6].map(k => Rb(.07, .28, .07, sc(-.39 + k * .13), .18, sc(.41), P.white, .02)), Rb(sc(.8), .05, .05, 0, .26, sc(.41), P.white, .02)]);
kind('shop', 'Nhà phố bán hàng', 'quán xá', 1.2, 2.3, () => [yard(), Rb(sc(.72), sc(.5), sc(.5), 0, sc(.25) + .08, sc(-.06), '#fff1d6', .1), Rb(sc(.74), .16, sc(.52), 0, sc(.5) + .1, sc(-.06), '#e5484d', .06), Rb(sc(.5), sc(.24), .05, 0, sc(.18) + .08, sc(.19), '#3a4a6a', .05), ...[0, 1, 2, 3, 4, 5].map(k => Rb(sc(.12), .06, sc(.2), sc(-.3 + k * .12), sc(.42), sc(.3), k % 2 ? P.white : '#e5484d', .02, 0, .45)), Rb(sc(.46), sc(.16), .14, 0, sc(.7), sc(-.06), '#e5484d', .06), Rb(sc(.36), sc(.06), .16, 0, sc(.7), sc(-.06), P.white, .03), Rb(.28, .22, .28, sc(-.26), .19, sc(.36), '#b9834f', .03), Rb(.28, .22, .28, sc(.3), .19, sc(.36), '#b9834f', .03)]);
kind('dorm', 'Ký túc xá', 'nhà', 1.2, 2.9, () => { const o = [yard(), Rb(sc(.66), sc(.74), sc(.5), 0, sc(.37) + .08, sc(-.04), '#7fb8e6', .1)]; [.3, .54].forEach(y => o.push(Rb(sc(.68), .09, sc(.52), 0, sc(y), sc(-.04), P.white, .03))); o.push(Rb(sc(.7), .15, sc(.54), 0, sc(.76), sc(-.04), P.white, .05)); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(Rb(.32, .26, .05, sc(-.22 + c * .22), sc(.16 + r * .24), sc(.21), P.glow, .03)); o.push(Cyl(.24, .4, sc(-.18), sc(.86), sc(-.1), P.white, 12), Rb(.4, .18, .3, sc(.15), sc(.83), sc(.05), P.white, .05)); return o; });
kind('cafe', 'Quán cà phê', 'quán xá', 1.25, 1.7, () => [Rb(2.4, .08, 2.2, 0, .04, 0, '#f3e2c7', .14), Rb(2, 1.1, 1.3, 0, .63, -.35, '#fff6e6', .12), Rb(2.1, .14, 1.4, 0, 1.24, -.35, P.wood, .06), ...[0, 1, 2, 3, 4].map(k => Rb(.4, .06, .5, -.8 + k * .4, 1.02, .42, k % 2 ? P.white : '#22b8cf', .02, 0, .45)), Rb(1.4, .55, .05, 0, .5, .31, P.glass, .04), Rb(1, .32, .12, 0, 1.48, -.1, '#22b8cf', .06), ...[-.6, .6].flatMap(x => [Cyl(.2, .04, x, .5, .8, P.white, 12), Cyl(.02, .7, x, .45, .8, P.grey, 6), Co(.38, .2, x, .9, .8, '#22b8cf', 10), Cyl(.07, .22, x - .3, .15, .8, P.wood, 8), Cyl(.07, .22, x + .3, .15, .8, P.wood, 8)])]);
// towers: MoMo City's glass towers, Profile tower and Replica, at city scale
const towerKit = (W, Ht, body, band, crown) => () => { const o = [Rb(W + .5, .2, W + .5, 0, .1, 0, P.podium, .12), Rb(W, Ht, W, 0, .2 + Ht / 2, 0, body, .14)]; for (let y = .9; y < Ht - .3; y += .62) o.push(Rb(W + .06, .2, W + .06, 0, .2 + y, 0, band, .1)); o.push(Rb(W * .62, .35, W * .62, 0, .2 + Ht + .17, 0, crown, .1), Cyl(.04, .7, W * .2, .2 + Ht + .65, W * .2, P.white, 6), Ball(.09, .09, .09, W * .2, .2 + Ht + 1.02, W * .2, P.glow)); return o; };
kind('office', 'Cao ốc văn phòng', 'cao ốc', 1.8, 4.9, towerKit(2.4, 3.9, '#d6e9f7', '#7fb8e6', P.white));
kind('office2', 'Cao ốc', 'cao ốc', 1.85, 3.9, () => [...towerKit(2.5, 3, '#ffe9d6', '#9fd0f5', '#ffd0a8')(), Rb(1.2, .5, .06, 0, 1.3, 1.26, '#ff8a3d', .05)]);
const faceKit = (W, y, col) => { const g = new THREE.CircleGeometry(1, 20), out = [part(g, P.white, [0, y, W / 2 + .07], [0, 0, 0], [.42, .42, 1]), part(g, col, [0, y + .08, W / 2 + .085], [0, 0, 0], [.15, .15, 1])]; g.dispose(); return out; };
kind('replica', 'Tháp Replica', 'tháp', 1.1, 3.9, () => [...towerKit(1.7, 3, '#9d8cff', P.glass, P.white)(), ...faceKit(1.7, 2.6, '#9d8cff')]);
kind('water', 'Tháp nước', 'tháp', 1.3, 3.3, () => [...[[.7, .7], [-.7, .7], [.7, -.7], [-.7, -.7]].map(([x, z]) => Cyl(.06, 2, x, 1, z, P.grey, 8)), Rb(1.5, .08, .08, 0, 1, .7, P.grey, .03), Rb(.08, .08, 1.5, .7, 1, 0, P.grey, .03), Cyl(1, 1, 0, 2.5, 0, '#22b8cf', 18), Cyl(1.02, .12, 0, 2.2, 0, P.white, 18), Co(1.08, .5, 0, 3.25, 0, '#1b9fb5', 18), Ball(.1, .1, .1, 0, 3.55, 0, P.white)]);
kind('primary', 'Tháp Primary', 'tháp', 2.4, 7.2, () => { const W = 2.6, Ht = 5.6, o = [Rb(W + 1.2, .35, W + 1.2, 0, .18, 0, P.podium, .2), Rb(W, Ht, W, 0, .35 + Ht / 2, 0, '#f0509e', .22)]; for (let y = 1.5; y < Ht - .2; y += .9) o.push(Rb(W + .08, .24, W + .08, 0, .35 + y, 0, P.glass, .14)); o.push(Rb(W * .6, .55, W * .6, 0, .35 + Ht + .28, 0, P.white, .14), ...faceKit(W, Ht * .84, '#f0509e')); const dish = new THREE.SphereGeometry(1, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2); o.push(part(dish, P.white, [-.45, .35 + Ht + .6, .3], [-.6, 0, 0], [.6, .6, .6])); dish.dispose(); o.push(Cyl(.06, 1, .5, .35 + Ht + 1, -.4, P.white, 6), Ball(.18, .18, .18, .5, .35 + Ht + 1.55, -.4, P.glow)); return o; });
kind('momo', 'Toà nhà MoMo', 'toà MoMo', 3.2, 9.4, () => { const W = 4, o = [Rb(5.6, .4, 5.6, 0, .2, 0, P.podium, .3), Rb(W, 6.8, W, 0, 3.8, 0, P.pink, .3)]; for (let y = 1.3; y < 6.6; y += .9) o.push(Rb(W + .1, .28, W + .1, 0, y, 0, '#ffd0e3', .2)); o.push(Rb(3, 1.6, 3, 0, 8, 0, P.pink, .25), Rb(3.1, .2, 3.1, 0, 7.15, 0, P.white, .1), Rb(1.7, 1.5, .12, 0, 6.1, 2.1, P.white, .3)); [[-.32, 6.4], [.32, 6.4], [-.32, 5.8], [.32, 5.8]].forEach(([x, y]) => o.push(Rb(.5, .5, .14, x, y, 2.16, P.momo, .1))); o.push(Rb(1.6, 1.1, .1, 0, .95, 2.09, P.glass, .1), Rb(2.2, .14, .5, 0, 1.6, 2.2, P.white, .05), Cyl(.06, 1.4, 1, 9.5, 1, P.white, 6), Ball(.2, .2, .2, 1, 10.25, 1, P.glow)); return o; });
/* ---- more variety: Vietnamese street life, more homes, towers, cars and bikes ---- */
// small things
kind('coffee', 'Cà phê sữa đá', 'đồ ăn vặt', .07, .22, () => [Cyl(.05, .15, 0, .075, 0, '#dfeefa', 10, 0, 0, .04), Cyl(.046, .09, 0, .05, 0, '#9a6a44', 10, 0, 0, .038), Rb(.04, .03, .04, .01, .13, .01, '#ffffff', .01), Cyl(.01, .12, .02, .19, 0, P.ink, 6, 0, .2)]);
kind('cupT', 'Trà đào', 'đồ ăn vặt', .08, .26, () => [Cyl(.055, .16, 0, .08, 0, '#ffb36b', 10, 0, 0, .045), Cyl(.064, .03, 0, .175, 0, P.white, 10), Ball(.025, .02, .025, .02, .13, .045, '#ff8a3d'), Cyl(.012, .14, -.02, .24, 0, '#2fb874', 6, 0, -.25)]);
kind('phone', 'Điện thoại MoMo', 'đồ lặt vặt', .09, .05, () => [Rb(.11, .02, .2, 0, .012, 0, P.pink, .02), Rb(.09, .005, .16, 0, .024, 0, '#2b2438', .01), Rb(.03, .004, .03, 0, .028, -.02, P.white, .005)]);
kind('gift', 'Hộp quà', 'đồ lặt vặt', .1, .2, () => [Rb(.16, .13, .16, 0, .065, 0, P.pink, .02), Rb(.17, .02, .035, 0, .135, 0, P.white, .005), Rb(.035, .02, .17, 0, .135, 0, P.white, .005), Ball(.035, .03, .02, -.03, .16, 0, P.white), Ball(.035, .03, .02, .03, .16, 0, P.white)]);
kind('stool', 'Ghế nhựa đỏ', 'đồ lặt vặt', .1, .24, () => [Rb(.17, .03, .17, 0, .22, 0, '#e5484d', .02), ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => Bx(.025, .21, .025, a * .065, .105, b * .065, '#d43d42', 0, b * .12, -a * .12))]);
kind('lantern', 'Đèn lồng', 'đồ lặt vặt', .09, .28, () => [Ball(.08, .09, .08, 0, .14, 0, '#e5484d'), Cyl(.04, .03, 0, .235, 0, '#ffc531', 8), Cyl(.04, .03, 0, .05, 0, '#ffc531', 8), Cyl(.008, .05, 0, .015, 0, '#ffc531', 4)]);
kind('ball', 'Quả bóng', 'đồ lặt vặt', .08, .16, () => [Ball(.075, .075, .075, 0, .075, 0, '#ff8a3d'), Rb(.155, .006, .006, 0, .075, 0, P.ink, .002), Rb(.006, .155, .006, 0, .075, 0, P.ink, .002)]);
kind('kumquat', 'Cây quất', 'cây cối', .22, .55, () => [Cyl(.11, .14, 0, .07, 0, '#d9774a', 8, 0, 0, .085), Cyl(.02, .12, 0, .2, 0, P.trunk, 5), Ball(.2, .17, .2, 0, .36, 0, '#3f925d'), ...[[.12, .4, .1], [-.1, .44, .08], [.05, .3, -.15], [-.14, .33, -.06], [.02, .5, .02], [.15, .3, -.04]].map(([x, y, z]) => Ball(.03, .03, .03, x, y, z, '#ff9f1a'))]);
// street furniture and market stalls
kind('vending', 'Máy bán nước', 'quán xá', .42, 1.1, () => [Rb(.62, 1, .48, 0, .5, 0, '#2f7bff', .06), Rb(.42, .58, .05, -.06, .62, .24, P.glass, .03), ...[0, 1, 2].flatMap(r => [-.18, -.06, .06].map(x => Cyl(.025, .12, x, .45 + r * .18, .22, ['#e5484d', '#ffc531', '#2fb874'][r], 6))), Rb(.1, .2, .05, .23, .6, .24, P.ink, .02), Rb(.5, .08, .05, -.04, .14, .24, P.ink, .02), Rb(.64, .1, .5, 0, 1.03, 0, P.white, .04)]);
kind('tent', 'Lều chợ', 'quán xá', .55, 1.15, () => [...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => Cyl(.025, .8, a * .45, .4, b * .45, P.grey, 6)), Rb(.9, .35, .55, 0, .3, -.1, P.wood, .03), ...['#e5484d', '#ff8a3d', '#ffc531', '#2fb874'].map((c, k) => Ball(.07, .06, .07, -.3 + k * .2, .52, -.1, c)), part(new THREE.ConeGeometry(1, 1, 4), '#ffffff', [0, .95, 0], [0, Math.PI / 4, 0], [.78, .32, .78]), part(new THREE.ConeGeometry(1, 1, 4, 1, true), '#e5484d', [0, .96, 0], [0, Math.PI / 4, 0], [.8, .3, .8])]);
kind('fruit', 'Sạp trái cây', 'quán xá', .5, 1.2, () => [Rb(.85, .45, .5, 0, .225, 0, P.wood, .04), ...[...Array(10)].map((_, k) => Ball(.07, .065, .07, -.32 + (k % 5) * .16, .5, k < 5 ? -.1 : .1, ['#ffc531', '#e5484d', '#2fb874', '#ff8a3d', '#8f7cf5'][k % 5])), Cyl(.02, .9, .3, .65, -.2, P.grey, 6), Co(.55, .2, .3, 1.12, -.2, '#2fb874', 10), Co(.4, .14, .3, 1.15, -.2, '#ffffff', 10)]);
kind('busStop', 'Trạm xe buýt', 'đồ lặt vặt', .75, 1.25, () => [Rb(1.4, .06, .5, 0, 1.18, 0, '#2f7bff', .04), Rb(.06, 1.15, .06, -.65, .58, -.18, P.grey, .02), Rb(.06, 1.15, .06, .65, .58, -.18, P.grey, .02), Rb(1.3, .9, .03, 0, .68, -.22, P.glass, .02), Rb(1.1, .05, .26, 0, .32, -.08, P.wood, .02), Rb(.05, .3, .2, -.45, .16, -.08, P.grey, .01), Rb(.05, .3, .2, .45, .16, -.08, P.grey, .01), Rb(.3, .3, .04, .8, 1.05, .1, '#ffc531', .05), Cyl(.03, 1, .8, .5, .1, P.grey, 6)]);
kind('fountain', 'Đài phun nước', 'đồ lặt vặt', .95, 1.1, () => [Cyl(.95, .28, 0, .14, 0, '#e0dbcd', 20), Cyl(.82, .05, 0, .27, 0, '#7cc3e8', 20), Cyl(.12, .55, 0, .5, 0, '#e0dbcd', 10), Cyl(.42, .12, 0, .78, 0, '#e0dbcd', 14, 0, 0, .3), Cyl(.36, .03, 0, .845, 0, '#7cc3e8', 14), Cyl(.04, .3, 0, .98, 0, '#bfe7ff', 6), Ball(.09, .07, .09, 0, 1.12, 0, '#d9f2ff')]);
kind('slide', 'Cầu trượt', 'đồ lặt vặt', .7, 1.05, () => [Rb(.36, .05, .36, -.35, .7, 0, '#ffc531', .04), ...[[-1, -1], [-1, 1], [1, -1], [1, 1]].map(([a, b]) => Cyl(.025, .95, -.35 + a * .15, .47, b * .15, '#2f7bff', 6)), Rb(.06, .03, .3, -.55, .35, 0, '#2f7bff', .01, 0, 0, 1.2), Rb(.06, .03, .3, -.6, .55, 0, '#2f7bff', .01, 0, 0, 1.2), Rb(.85, .04, .3, .15, .38, 0, '#e5484d', .02, 0, 0, -.72), Rb(.85, .1, .03, .15, .42, .15, '#e5484d', .01, 0, 0, -.72), Rb(.85, .1, .03, .15, .42, -.15, '#e5484d', .01, 0, 0, -.72), part(new THREE.ConeGeometry(1, 1, 4), '#2fb874', [-.35, 1.0, 0], [0, Math.PI / 4, 0], [.3, .3, .3])]);
// vehicles
kind('carSport', 'Xe thể thao', 'ô tô', .62, .55, () => [Rb(1.25, .22, .62, 0, .24, 0, '#e5484d', .1), Rb(.62, .17, .54, -.1, .42, 0, P.glass, .08), Rb(.5, .03, .5, -.12, .51, 0, '#e5484d', .02), Rb(.06, .14, .06, -.55, .41, .2, P.ink, .02), Rb(.06, .14, .06, -.55, .41, -.2, P.ink, .02), Rb(.18, .03, .62, -.56, .49, 0, '#e5484d', .01), ...[.2, -.2].flatMap(z => [Rb(.04, .05, .14, .62, .27, z, P.glow, .01), Rb(.04, .05, .12, -.62, .29, z, P.tail, .01)]), ...[.4, -.4].flatMap(x => [.3, -.3].flatMap(z => wheelP(.15, x, .15, z, .1, '#d9d9e0')))]);
kind('carK', 'Ô tô', 'ô tô', .65, .65, () => CAR.sedan('#5b6472'));
kind('carY', 'Ô tô', 'ô tô', .6, .7, () => CAR.hatch('#ffc531'));
kind('suvB', 'Ô tô', 'ô tô', .62, .85, () => CAR.suv('#2c4a8a'));
kind('ambulance', 'Xe cứu thương', 'ô tô', .66, 1.0, () => [...CAR.van('#ffffff'), Rb(1.24, .06, .69, -.02, .36, 0, '#e5484d', .02), Rb(.06, .2, .69, -.25, .6, 0, '#e5484d', .02), Rb(.2, .06, .69, -.25, .6, 0, '#e5484d', .02), Rb(.36, .08, .2, .2, .87, 0, '#e5484d', .04), Rb(.16, .085, .2, .2, .87, 0, '#2f7bff', .02)]);
kind('icecream', 'Xe kem', 'ô tô', .7, 1.3, () => [...CAR.van('#ffd0e3'), Rb(1.26, .1, .7, -.02, .4, 0, P.pink, .03), Co(.16, .36, -.2, 1.0, 0, '#e8b56a', 8), Ball(.17, .15, .17, -.2, 1.25, 0, P.pink), Ball(.06, .05, .06, -.2, 1.38, 0, '#e5484d')].map(g => g));
kind('pkl', 'Mô tô phân khối lớn', 'xe cộ', .34, .58, () => [...wheelP(.15, -.27, .15, 0, .09), ...wheelP(.15, .3, .15, 0, .08), Rb(.5, .2, .2, .05, .33, 0, '#e5484d', .06, 0, 0, -.12), Rb(.24, .13, .19, -.02, .46, 0, '#1d1a22', .05), Rb(.24, .05, .16, -.22, .45, 0, P.ink, .02), Rb(.2, .08, .14, -.34, .48, 0, '#e5484d', .03, 0, 0, .3), Rb(.1, .14, .16, .27, .5, 0, P.glass, .03, 0, 0, .6), Rb(.05, .05, .08, .32, .38, 0, P.glow, .01), Rb(.03, .03, .32, .17, .56, 0, P.ink, .01), Cyl(.025, .3, .27, .27, 0, '#d9d9e0', 6, 0, -.35)]);
kind('cyclo', 'Xích lô', 'xe cộ', .45, .95, () => [...wheelP(.17, .25, .17, .3, .04), ...wheelP(.17, .25, .17, -.3, .04), ...wheelP(.17, -.4, .17, 0, .04), Rb(.42, .1, .58, .2, .38, 0, '#2f7bff', .04), Rb(.08, .3, .58, .02, .55, 0, '#2f7bff', .04), Rb(.3, .06, .5, .2, .46, 0, '#e5484d', .02), part(new THREE.CylinderGeometry(1, 1, 1, 10, 1, true, Math.PI / 2, Math.PI), '#ffc531', [.18, .6, 0], [Math.PI / 2, 0, 0], [.3, .6, .32]), Rb(.55, .04, .04, -.2, .4, 0, P.ink, .01), Rb(.03, .3, .03, -.38, .55, 0, P.ink, .01), Rb(.14, .04, .1, -.38, .7, 0, P.ink, .02)]);
// homes
const tubeHouse = (front, trim) => () => { const W = 1.35, D = 1.6, o = [Rb(W + .3, .08, D + .4, 0, .04, .1, P.lot, .08), Rb(W, 2.55, D, 0, 1.35, -.05, front, .06)];
  o.push(Rb(W * .8, .7, .05, 0, .45, D / 2 - .02, '#9aa3b2', .03)); for (let k = 0; k < 6; k++) o.push(Rb(W * .78, .02, .06, 0, .15 + k * .11, D / 2 + .01, '#c5ccd6', .005));
  [1.25, 2.05].forEach(y => { o.push(Rb(W + .04, .07, .4, 0, y - .3, D / 2 + .15, trim, .02), Rb(W * .7, .45, .05, 0, y, D / 2 - .02, P.glass, .03), Rb(W + .04, .2, .03, 0, y - .17, D / 2 + .34, trim, .01), Cyl(.07, .1, -W / 2 + .2, y - .2, D / 2 + .2, '#d9774a', 6), Ball(.09, .07, .09, -W / 2 + .2, y - .1, D / 2 + .2, P.leaf)); });
  o.push(Rb(W + .04, .12, D + .04, 0, 2.66, -.05, trim, .03), Cyl(.16, .4, .3, 2.92, -.4, '#d9dde3', 10), Rb(.5, .3, .05, -.25, 2.85, D / 2 - .05, '#e5484d', .03)); return o; };
kind('houseD', 'Nhà ống', 'nhà', 1.05, 3.1, tubeHouse('#ffd66b', P.white));
kind('houseD2', 'Nhà ống', 'nhà', 1.05, 3.1, tubeHouse('#9be3c8', '#fff6e6'));
kind('houseD3', 'Nhà ống', 'nhà', 1.05, 3.1, tubeHouse('#ffb3c9', P.white));
kind('houseE', 'Biệt thự', 'nhà', 1.25, 2.0, () => [Rb(2.4, .08, 2.2, 0, .04, 0, P.lot, .12), Rb(1.9, .8, 1.4, -.15, .48, -.2, P.white, .06), Rb(1.3, .7, 1.25, .2, 1.23, -.25, '#3a3f4a', .06), Rb(1.36, .08, 1.31, .2, 1.62, -.25, P.white, .03), Rb(1.95, .08, 1.45, -.15, .9, -.2, P.white, .03), Rb(1.1, .5, .05, .2, 1.22, .39, P.glass, .03), ...[0, 1, 2, 3, 4, 5].map(k => Rb(.04, .6, .03, -.35 - k * .08, 1.22, .4, P.wood, .01)), Rb(1.1, .55, .05, -.25, .45, .51, P.glass, .03), Rb(.6, .04, .5, .65, .1, .65, '#4fb6e8', .05), Rb(.7, .05, .6, .65, .085, .65, P.white, .05)]);
kind('houseH', 'Nhà mái ngói', 'nhà', 1.2, 1.9, () => [Rb(2.3, .08, 2.1, 0, .04, 0, P.lot, .12), Rb(1.8, .85, 1.35, 0, .5, -.15, '#f6e3c6', .08), part(new THREE.ConeGeometry(1, 1, 4), '#e2683c', [0, 1.3, -.15], [0, Math.PI / 4, 0], [1.5, .62, 1.12]), Rb(1.9, .1, .5, 0, .9, .72, '#e2683c', .03), ...[-.8, -.27, .27, .8].map(x => Rb(.08, .8, .08, x, .45, .9, P.white, .02)), Rb(.32, .55, .05, 0, .36, .53, '#8a5a3a', .04), ...winF(.34, .3, -.55, .55, .53), ...winF(.34, .3, .55, .55, .53)]);
kind('houseG', 'Ngôi nhà', 'nhà', 1.15, 2.6, gableHouse('#fff4c2', '#2fa36b', true));
kind('houseI', 'Ngôi nhà', 'nhà', 1.15, 2.1, gableHouse('#d9ecff', '#8452d8', false));
kind('condo', 'Chung cư mini', 'nhà', 1.4, 3.7, () => { const W = 2.3, D = 1.9, o = [Rb(W + .4, .1, D + .4, 0, .05, 0, P.podium, .12), Rb(W, 3.3, D, 0, 1.75, 0, '#f4d7c4', .1)];
  for (let f = 0; f < 4; f++) { const y = .55 + f * .78; o.push(Rb(W + .08, .08, .35, 0, y - .2, D / 2 + .12, P.white, .02), Rb(W + .08, .18, .03, 0, y - .07, D / 2 + .28, P.glass, .01)); for (const x of [-.6, .6]) o.push(Rb(.55, .42, .05, x, y + .1, D / 2 + .01, P.glass, .03)); }
  o.push(Rb(W + .1, .14, D + .1, 0, 3.45, 0, P.white, .04), Rb(.8, .4, .6, .4, 3.7, -.3, '#d9dde3', .05)); return o; });
// towers
kind('office3', 'Tháp kính tròn', 'cao ốc', 1.6, 5.4, () => { const o = [Rb(3, .2, 3, 0, .1, 0, P.podium, .2), Cyl(1.15, 4.5, 0, 2.45, 0, '#bfe0f5', 18)]; for (let y = .9; y < 4.5; y += .55) o.push(Cyl(1.19, .12, 0, .2 + y, 0, P.white, 18)); o.push(Cyl(.75, .4, 0, 4.9, 0, P.white, 16), Cyl(.04, .7, 0, 5.4, 0, P.white, 6), Ball(.09, .09, .09, 0, 5.78, 0, '#e5484d')); return o; });
kind('office4', 'Cao ốc bậc thang', 'cao ốc', 1.85, 5.2, () => { const o = [Rb(3.1, .2, 3.1, 0, .1, 0, P.podium, .15)]; [[2.5, 2.2, 0], [1.9, 1.4, 2.2], [1.3, 1, 3.6]].forEach(([w, h, y0]) => { o.push(Rb(w, h, w, 0, .2 + y0 + h / 2, 0, '#e8eef5', .1)); for (let y = .45; y < h - .1; y += .5) o.push(Rb(w + .05, .18, w + .05, 0, .2 + y0 + y, 0, '#7fa6d6', .08)); o.push(Rb(w + .12, .1, w + .12, 0, .2 + y0 + h, 0, P.white, .04)); }); o.push(Cyl(.04, .6, 0, 5.1, 0, P.white, 6)); return o; });
kind('office5', 'Tháp đôi', 'cao ốc', 1.8, 4.9, () => { const o = [Rb(3, .2, 3, 0, .1, 0, P.podium, .15)]; for (const x of [-.65, .65]) { o.push(Rb(1.05, 4.3, 2.2, x, 2.35, 0, '#4a5a7a', .12), Rb(1.09, .08, 2.24, x, 4.52, 0, P.white, .03)); for (let y = .8; y < 4.4; y += .45) o.push(Rb(1.08, .05, 2.23, x, y, 0, '#8fb3e0', .02)); o.push(Rb(.06, 3.6, .06, x + (x < 0 ? -.53 : .53), 2.4, 1.11, P.pink, .02)); } o.push(Rb(.3, .4, 1.2, 0, 2.8, 0, P.glass, .05), Cyl(.4, .05, .65, 4.6, 0, '#ffc531', 14), Cyl(.25, .055, .65, 4.61, 0, '#4a5a7a', 12)); return o; });
kind('hotel', 'Khách sạn', 'cao ốc', 1.75, 4.6, () => { const o = [Rb(3, .2, 2.4, 0, .1, 0, P.podium, .15), Rb(2.6, 3.7, 1.6, 0, 2.05, -.1, '#fff1d6', .12)]; for (let y = .9; y < 3.8; y += .5) o.push(Rb(2.66, .06, .3, 0, y, .82, P.white, .02), Rb(2.4, .3, .04, 0, y + .2, .72, P.glass, .02)); o.push(Rb(2.7, .14, 1.7, 0, 3.95, -.1, '#e5484d', .05), Rb(1.6, .45, .12, 0, 4.25, -.1, P.white, .06), Rb(1.3, .28, .13, 0, 4.25, -.1, '#e5484d', .04), Rb(1.4, .6, .4, 0, .5, .85, P.glass, .05), Rb(1.6, .08, .7, 0, .85, 1.0, '#e5484d', .03)); return o; });
// more cars: supercars, muscle, convertible, retro, off-road, limo, city EV, police
const wheelsXZ = (xs, z, r, w = .1, hub = '#d9d9e0') => xs.flatMap(x => [z, -z].flatMap(zz => wheelP(r, x, r, zz, w, hub)));
const superKit = (c, wing) => () => [Rb(1.36, .2, .7, 0, .21, 0, c, .08), Rb(.5, .1, .66, .42, .3, 0, c, .05, 0, 0, -.2), Rb(.6, .16, .54, -.08, .37, 0, '#2b2f3a', .07), Rb(.38, .03, .48, -.12, .455, 0, c, .02), Rb(.44, .12, .68, -.46, .32, 0, c, .05), ...[.355, -.355].map(z => Rb(.22, .08, .02, -.2, .27, z, P.ink, .01)), ...[.2, -.2].map(z => Rb(.03, .03, .16, .68, .3, z, P.glow, .01)), Rb(.02, .04, .5, -.69, .32, 0, P.tail, .01), ...(wing ? [Rb(.04, .12, .04, -.6, .44, .22, P.ink, .01), Rb(.04, .12, .04, -.6, .44, -.22, P.ink, .01), Rb(.16, .025, .7, -.62, .51, 0, P.ink, .01)] : []), ...wheelsXZ([.44, -.44], .31, .16, .12, '#3a3f4a')];
kind('superY', 'Siêu xe', 'ô tô', .66, .55, superKit('#ffc531', true));
kind('superO', 'Siêu xe', 'ô tô', .66, .5, superKit('#ff7a1a', false));
kind('superG', 'Siêu xe', 'ô tô', .66, .55, superKit('#7ed321', true));
kind('muscle', 'Xe cơ bắp', 'ô tô', .7, .62, () => [Rb(1.42, .25, .7, 0, .27, 0, '#2f7bff', .08), Rb(.34, .05, .3, .38, .41, 0, '#2f7bff', .03), Rb(.56, .18, .62, -.12, .48, 0, P.glass, .06), Rb(.5, .03, .6, -.14, .575, 0, '#2f7bff', .02), ...[.07, -.07].map(z => Rb(1.43, .006, .07, 0, .396, z, P.white, .002)), Rb(.14, .03, .7, -.68, .43, 0, '#2f7bff', .01), ...[.22, -.22].flatMap(z => [Rb(.03, .06, .14, .71, .3, z, P.glow, .01), Rb(.03, .05, .16, -.71, .32, z, P.tail, .01)]), ...wheelsXZ([.46, -.46], .32, .17, .12)]);
// a big deep-blue grand-tourer convertible with the top down: long hood, cabin set well back, raked screen, cognac seats.
// Real proportions (4.85 x 1.90 x 1.35 m, 2.82 m wheelbase, short front and longer rear overhang) drawn in the supercars' toy scale
kind('gtConv', 'Mui trần GT xanh đậm', 'ô tô', .7, .56, () => {
  const C = '#1c3566', C2 = '#16294f', SEAT = '#b5764a', IN = '#2b2f3a', L = 1.42, F = L / 2;
  return [Rb(L, .19, .7, 0, .215, 0, C, .08), Rb(.6, .07, .66, .38, .335, 0, C, .05, 0, 0, -.1),                        // body, and a long hood sloping to the nose
    Rb(.46, .09, .68, -.47, .35, 0, C, .05), Rb(.4, .025, .6, -.47, .4, 0, C2, .02),                                        // rear deck where the soft top folds away
    ...[.335, -.335].map(z => Rb(.5, .07, .03, -.05, .345, z, C, .02)),                                                     // door tops
    Rb(.5, .02, .6, -.05, .315, 0, IN, .01), ...[.14, -.14].flatMap(z => [Rb(.13, .15, .2, -.06, .39, z, SEAT, .04), Rb(.05, .07, .14, -.12, .49, z, SEAT, .02)]),
    Rb(.1, .1, .5, -.25, .37, 0, SEAT, .03), Rb(.03, .04, .14, .1, .4, .14, IN, .01),                                       // little back bench, steering wheel
    Rb(.03, .17, .64, .2, .43, 0, P.glass, .02, 0, 0, .65), Rb(.035, .02, .64, .148, .505, 0, IN, .008),                 // raked windscreen and its header
    ...[.22, -.22].flatMap(z => [Rb(.03, .028, .17, F, .29, z, P.glow, .01), Rb(.03, .024, .2, -F, .33, z, P.tail, .01)]),  // slim lamps
    Rb(.02, .05, .4, F + .005, .2, 0, '#14141a', .01), ...[.355, -.355].map(z => Rb(.2, .03, .012, .27, .27, z, '#14141a', .006)),   // low intake, side vents
    ...wheelsXZ([.43, -.4], .31, .17, .12, '#aab0bb')];
});
kind('convert', 'Xe mui trần', 'ô tô', .66, .6, () => [Rb(1.3, .25, .68, 0, .27, 0, '#e5484d', .1), Rb(.55, .02, .58, -.1, .405, 0, '#3a2a24', .01), Rb(.04, .16, .62, .2, .48, 0, P.glass, .02, 0, 0, .4), ...[.14, -.14].map(z => Rb(.14, .2, .2, -.12, .48, z, '#7a4a2a', .04)), Rb(.03, .03, .2, .08, .5, .14, P.ink, .01), ...[.22, -.22].flatMap(z => [Rb(.03, .06, .14, .66, .3, z, P.glow, .01), Rb(.03, .05, .14, -.66, .32, z, P.tail, .01)]), ...wheelsXZ([.42, -.42], .32, .16, .1)]);
kind('retro', 'Xe cổ', 'ô tô', .6, .75, () => { const c = '#6fd3c1', cD = '#58bfae'; return [
  Rb(1.12, .2, .56, 0, .3, 0, c, .09),                                                   // body
  Rb(.36, .14, .5, .34, .44, 0, c, .07), Rb(.3, .12, .5, -.38, .42, 0, c, .06),          // bonnet and boot, rounded
  Rb(.5, .24, .52, -.06, .55, 0, P.glass, .1), Rb(.46, .05, .5, -.06, .69, 0, c, .04),   // cabin and roof
  ...[.29, -.29].flatMap(z => [.36, -.36].map(x => Rb(.32, .12, .1, x, .36, z, cD, .05))), // fenders over the wheels
  Rb(.6, .04, .08, 0, .2, .29, cD, .02), Rb(.6, .04, .08, 0, .2, -.29, cD, .02),          // running boards
  ...[.16, -.16].map(z => Cyl(.055, .04, .56, .42, z, '#fff6c8', 10, 0, Math.PI / 2)),    // round headlights
  Rb(.04, .08, .2, .57, .32, 0, '#d9d9e0', .02),                                          // grille
  Rb(.05, .04, .58, .59, .2, 0, '#d9d9e0', .02), Rb(.05, .04, .58, -.59, .2, 0, '#d9d9e0', .02), // chrome bumpers
  ...[.14, -.14].map(z => Rb(.03, .05, .06, -.58, .34, z, P.tail, .01)),
  ...wheelsXZ([.36, -.36], .26, .14, .1, P.white)]; });
kind('jeep', 'Xe địa hình', 'ô tô', .66, .9, () => [Rb(1.15, .34, .68, 0, .44, 0, '#5f7a3a', .06), Rb(.5, .04, .68, -.15, .86, 0, '#3f522a', .02), ...[.3, -.3].flatMap(z => [Rb(.04, .26, .04, .08, .73, z, P.ink, .01), Rb(.04, .26, .04, -.38, .73, z, P.ink, .01)]), Rb(.04, .22, .6, .14, .72, 0, P.glass, .02, 0, 0, .15), Rb(.34, .1, .5, -.18, .93, 0, '#8a5a3a', .02), Cyl(.17, .1, -.63, .48, 0, P.tire, 10, 0, Math.PI / 2), Rb(.05, .16, .6, .6, .3, 0, P.ink, .02), ...[.22, -.22].map(z => Ball(.05, .05, .03, .58, .5, z, '#fff6c8')), ...wheelsXZ([.36, -.36], .33, .21, .14, '#5a5f6a')]);
kind('limo', 'Xe limousine', 'ô tô', 1.05, .65, () => [Rb(2.1, .23, .68, 0, .26, 0, '#1d1a22', .08), Rb(1.35, .18, .62, -.08, .46, 0, '#2b2f3a', .06), Rb(1.3, .03, .6, -.1, .555, 0, '#1d1a22', .02), Rb(2.11, .02, .69, 0, .3, 0, '#d9d9e0', .005), ...[.22, -.22].flatMap(z => [Rb(.03, .05, .14, 1.05, .3, z, P.glow, .01), Rb(.03, .05, .14, -1.05, .32, z, P.tail, .01)]), ...wheelsXZ([.7, -.7], .32, .16, .1)]);
// easter egg: the author's family car, a boxy olive-green mini SUV on a black roof rack (stock apart from the rack)
kind('vf3', 'Chiến mã xanh rêu', 'ô tô', .5, .74, () => {
  // drawn in the same chunky toy scale as the other cars (about as tall as the hatchback, big wheels), with the real car's
  // proportions: short and boxy (3.19 m long, 1.62 m tall, 2.08 m wheelbase), short hood, long front door glass, small rear quarter window
  const L = .95, W = .62, F = L / 2, G = '#74875a', GL = '#8ea36d', K = '#26262b', DK = '#1c1c21', GL2 = '#2f3a44';
  return [Rb(L, .18, W, 0, .19, 0, K, .05), Rb(L - .02, .22, W - .02, 0, .35, 0, G, .06),                                // black cladding below, green body up to the hood
    Rb(.012, .06, W - .1, F - .005, .29, 0, GL, .01), Rb(.014, .085, W - .04, F, .375, 0, DK, .015),                      // lighter band under a full-width black grille
    ...[.215, -.215].flatMap(z => [Rb(.014, .068, .14, F + .005, .375, z, '#eef1f4', .016), Ball(.02, .02, .008, F + .012, .372, z + (z > 0 ? -.03 : .03), '#fff6c8')]), Rb(.01, .009, .26, F + .009, .368, 0, '#d9d9e0', .003),
    Rb(.04, .11, W + .01, F - .015, .17, 0, K, .02), Rb(.008, .04, .14, F + .008, .175, 0, P.white, .005), ...[.24, -.24].map(z => Ball(.014, .014, .008, F + .006, .2, z, '#4a6aa0')),
    Rb(.64, .25, W - .05, -.1, .57, 0, G, .05), Rb(.02, .18, W - .12, .222, .575, 0, GL2, .012, 0, 0, .12),             // cabin with an upright windscreen
    ...[(W - .05) / 2 + .002, -(W - .05) / 2 - .002].flatMap(z => [Rb(.37, .16, .005, -.005, .585, z, GL2, .01), Rb(.14, .14, .005, -.29, .59, z, GL2, .01)]), // long door glass, a thin B-pillar, short rear quarter
    Rb(.005, .15, W - .16, -.422, .59, 0, GL2, .01),
    ...[.24, -.24].map(z => Rb(.58, .018, .018, -.1, .715, z, DK, .005)), ...[-.36, -.18, 0, .16].map(x => Rb(.018, .014, .48, x, .715, 0, DK, .005)),   // the roof rack: a low flat frame
    ...[[.17, .24], [.17, -.24], [-.37, .24], [-.37, -.24]].map(([x, z]) => Rb(.022, .026, .022, x, .705, z, DK, .005)), Rb(.022, .022, .36, .19, .728, 0, DK, .006),
    ...wheelsXZ([.3, -.3], W / 2 - .05, .16, .1, '#c9ccd3')];
});
kind('ev', 'Xe điện mini', 'ô tô', .45, .72, () => [Rb(.82, .32, .58, 0, .3, 0, '#2fb874', .12), Rb(.5, .22, .54, -.04, .56, 0, P.glass, .08), Rb(.46, .04, .52, -.05, .69, 0, P.white, .03), ...[.18, -.18].map(z => Ball(.05, .04, .03, .41, .36, z, '#fff6c8')), ...wheelsXZ([.27, -.27], .27, .12, .08, P.white)]);
kind('police', 'Xe cảnh sát', 'ô tô', .65, .85, () => [...CAR.sedan('#ffffff'), Rb(1.24, .08, .66, 0, .3, 0, '#2c4a8a', .02), Rb(.36, .08, .2, -.07, .72, 0, '#e5484d', .04), Rb(.16, .085, .2, -.07, .72, 0, '#2f7bff', .02)]);
// the chopper, rebuilt: one frame from the back wheel to a raked front fork, so the wheels actually belong to it
kind('cruiser', 'Mô tô chopper', 'xe cộ', .4, .65, () => { const fx = .44, hx = .2, hy = .58, fy = .13, L2 = Math.hypot(fx - hx, hy - fy), a = Math.atan2(fx - hx, hy - fy);
  return [...wheelP(.16, -.34, .16, 0, .1), ...wheelP(.13, fx, .13, 0, .06), Rb(.3, .06, .14, -.34, .33, 0, '#1d1a22', .03), Rb(.28, .13, .17, .03, .47, 0, '#1d1a22', .05), Rb(.26, .06, .2, -.17, .4, 0, '#7a4a2a', .03), Rb(.2, .16, .14, -.02, .27, 0, '#9aa3b2', .03),
    Cyl(.022, L2, (fx + hx) / 2, (fy + hy) / 2, .055, '#d9d9e0', 6, 0, a), Cyl(.022, L2, (fx + hx) / 2, (fy + hy) / 2, -.055, '#d9d9e0', 6, 0, a), Cyl(.025, .32, .1, .42, 0, '#1d1a22', 6, 0, .9), Cyl(.025, .4, -.15, .24, 0, '#1d1a22', 6, 0, Math.PI / 2),
    Rb(.03, .03, .46, hx - .02, hy + .05, 0, '#d9d9e0', .01), Ball(.05, .05, .05, hx + .07, hy - .06, 0, '#fff6c8'), Cyl(.03, .5, -.2, .17, .12, '#d9d9e0', 6, 0, Math.PI / 2)]; });
// riders: anything with two (or three) wheels that is moving on the street has someone on it, helmet on
const riderKit = (sx, sy, hx, hy, shirt, helmet, lean = 0, skin = P.skin, pants = '#3a4a6a') => {
  const o = [], sh = [sx + .03 + lean * .1, sy + .28];
  for (const z of [.075, -.075]) o.push(Rb(.2, .07, .075, sx + .09, sy + .04, z, pants, .02), Rb(.07, .2, .07, sx + .19, sy - .06, z * 1.1, pants, .02), Rb(.1, .04, .07, sx + .22, sy - .17, z * 1.1, P.tire, .01));
  o.push(Rb(.13, .24, .19, sx + .02 + lean * .06, sy + .17, 0, shirt, .05, 0, 0, -lean), Ball(.065, .07, .065, sh[0] + .02 + lean * .06, sy + .38, 0, skin), Ball(.078, .062, .078, sh[0] + .01 + lean * .06, sy + .415, 0, helmet), Rb(.03, .04, .1, sh[0] + .08 + lean * .06, sy + .39, 0, '#2b2438', .01));
  for (const z of [.1, -.1]) { const dx = hx - sh[0], dy = hy - sh[1], L = Math.hypot(dx, dy); o.push(Rb(L, .05, .05, sh[0] + dx / 2, sh[1] + dy / 2, z, shirt, .02, 0, 0, Math.atan2(dy, dx))); }
  return o;
};
kind('scooterR', 'Xe máy', 'xe cộ', .3, .85, () => [...scooterKit('#e5484d')(), ...riderKit(-.08, .33, .21, .43, '#2f7bff', P.white)]);
kind('scooterR2', 'Xe máy', 'xe cộ', .3, .85, () => [...scooterKit('#2fb874')(), ...riderKit(-.08, .33, .21, .43, '#ffc531', '#e5484d', 0, P.skin2)]);
kind('scooterMR', 'Xe máy giao hàng MoMo', 'xe cộ', .3, .85, () => [...KINDS.scooterM._parts(), ...riderKit(-.04, .33, .21, .43, P.pink, P.pink)]);
kind('pklR', 'Mô tô phân khối lớn', 'xe cộ', .34, .85, () => [...KINDS.pkl._parts(), ...riderKit(-.2, .48, .17, .56, '#1d1a22', '#e5484d', .45, P.skin, '#1d1a22')]);
kind('cruiserR', 'Mô tô chopper', 'xe cộ', .4, .9, () => [...KINDS.cruiser._parts(), ...riderKit(-.2, .43, .16, .64, '#7a4a2a', '#1d1a22', -.1, P.skin2, '#3a4a6a')]);
// the cyclo driver pedals: sits on the saddle behind the passenger, feet on the pedals by the back wheel, hands on the bar
const seg = (x1, y1, x2, y2, z, w, c) => { const dx = x2 - x1, dy = y2 - y1; return Rb(Math.hypot(dx, dy) + w * .6, w, w, (x1 + x2) / 2, (y1 + y2) / 2, z, c, w * .3, 0, 0, Math.atan2(dy, dx)); };
kind('cycloR', 'Xích lô', 'xe cộ', .45, 1.25, () => { const sx = -.38, sy = .74, pants = '#3a4a6a', shirt = '#f4f1ea';
  const o = [...KINDS.cyclo._parts(), seg(-.38, .7, -.4, .17, 0, .04, P.ink), seg(-.4, .17, -.1, .38, 0, .035, P.ink), Rb(.04, .04, .52, -.04, .76, 0, P.ink, .01), Cyl(.05, .05, -.4, .17, .1, P.ink, 8, Math.PI / 2), Cyl(.05, .05, -.4, .17, -.1, P.ink, 8, Math.PI / 2)];
  [[.08, -.3, .27, -.42, .1], [-.08, -.22, .4, -.48, .24]].forEach(([z, kx, ky, fx, fy]) => o.push(seg(sx, sy, kx, ky + .2, z, .075, pants), seg(kx, ky + .2, fx, fy, z, .07, pants), Rb(.1, .04, .07, fx + .03, fy - .02, z, P.tire, .01)));
  o.push(Rb(.14, .26, .2, sx + .05, sy + .17, 0, shirt, .05, 0, 0, -.35), Ball(.065, .07, .065, sx + .14, sy + .39, 0, P.skin2), part(new THREE.ConeGeometry(1, 1, 8), '#c9a15a', [sx + .14, sy + .45, 0], [0, 0, 0], [.13, .08, .13]));
  for (const z of [.1, -.1]) o.push(seg(sx + .1, sy + .27, -.06, .76, z, .05, shirt));
  return o; });
// giant MoMo things: as big as the Primary tower, set in the middle ring
kind('walletM', 'Ví MoMo khổng lồ', 'MoMo khổng lồ', 2.3, 5.2, () => { const o = [Rb(5, .3, 3.2, 0, .15, 0, P.podium, .3)];
  o.push(Rb(4.2, 3.6, 1.1, 0, 2.1, -.2, P.pink, .45), Rb(4.24, .12, 1.14, 0, 2.1, -.2, '#d93a7d', .05));            // the wallet, standing up, with its seam
  o.push(Rb(2.8, 1.6, .12, -.3, 4.15, -.3, P.white, .12), Rb(2.8, .3, .13, -.3, 4.5, -.3, P.pink, .04), Rb(.6, .4, .14, -1.2, 3.95, -.3, '#ffc531', .08)); // a card sticking out
  o.push(Rb(1.5, 1.2, .2, 1.1, 2.6, .45, '#ffd0e3', .3), Cyl(.18, .14, 1.7, 2.6, .55, '#ffc531', 14, Math.PI / 2));     // the clasp
  o.push(Rb(1.5, 1.5, .1, -.85, 1.8, .38, P.white, .3));                                                               // the MoMo badge: a white tile
  [[-1.15, 2.05], [-.55, 2.05], [-1.15, 1.5], [-.55, 1.5]].forEach(([x, y]) => o.push(Rb(.42, .42, .1, x, y, .42, P.momo, .12)));
  [[1.9, .9], [-1.9, 1.1], [1.3, -1.2], [-1.4, -1.1], [2.1, -.3]].forEach(([x, z], k) => o.push(Cyl(.42, .14, x, .37 + (k % 2) * .14, z, '#ffc531', 14), Cyl(.3, .15, x, .38 + (k % 2) * .14, z, '#ffb000', 14)));
  return o; });
// the piggy bank, kept simple like a real one: a round body, big soft ears, dot eyes, a flat snout, four stubby legs
const PIGSPH = new THREE.SphereGeometry(1, 28, 20), PIGEAR = new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2);
kind('pigM', 'Heo đất MoMo khổng lồ', 'MoMo khổng lồ', 2.5, 5.3, () => { const pk = '#ff9ec4', pkD = '#f58ab5', o = [Rb(5.4, .3, 4.6, 0, .15, 0, P.podium, .3)];
  o.push(part(PIGSPH, pk, [0, 2.6, 0], [0, 0, 0], [2.5, 2.25, 2.3]));                                                        // body
  [[-1.1, -1.05], [-1.1, 1.05], [1.1, -1.05], [1.1, 1.05]].forEach(([x, z]) => o.push(Cyl(.46, .75, x, .66, z, pkD, 16, 0, 0, .5)));  // stubby legs
  [1, -1].forEach(sd => o.push(part(PIGEAR, pk, [.85, 4.25, sd * 1.2], [sd * -.4, 0, -.45], [.62, 1.0, .38]), part(PIGEAR, '#ffb8d4', [.95, 4.2, sd * 1.2], [sd * -.4, 0, -.45], [.48, .8, .3])));  // big soft ears, tipped forward                    // big soft ears
  o.push(Cyl(.85, .32, 2.42, 2.3, 0, pkD, 22, 0, Math.PI / 2), Cyl(.78, .34, 2.44, 2.3, 0, pk, 22, 0, Math.PI / 2));                   // flat round snout
  [.3, -.3].forEach(z => o.push(Cyl(.15, .14, 2.64, 2.32, z, pkD, 12, 0, Math.PI / 2)));                                              // nostrils, little bumps
  [.95, -.95].forEach(z => o.push(part(PIGSPH, '#1d1a22', [2.02, 3.25, z], [0, 0, 0], [.15, .17, .15])));                             // dot eyes
  // coin slot set into the top of the body: a soft rim, a dark slit, and a coin half-way in
  o.push(part(PIGSPH, pkD, [-.3, 4.78, 0], [0, 0, 0], [.72, .1, .26]), Rb(1.0, .1, .13, -.3, 4.8, 0, '#5a1a3a', .04),
    Cyl(.56, .12, -.3, 4.98, 0, '#ffc531', 20, Math.PI / 2), Cyl(.42, .13, -.3, 4.98, 0, '#ffb000', 20, Math.PI / 2));
  { const tor = new THREE.TorusGeometry(.26, .085, 8, 16, Math.PI * 1.6); o.push(part(tor, pkD, [-2.62, 2.95, 0], [0, 0, 1.2], [1, 1, 1])); tor.dispose(); } // a little curly tail on its back
  // the MoMo logo on both flanks: a magenta tile that follows the curve of the body, "mo / mo" in white strokes on top
  const A = 2.5 * 1.012, Bv = 2.25 * 1.012, C = 2.3 * 1.012, Y0 = 2.6, cx = -.35, cy = 2.78;
  [1, -1].forEach(sd => {
    const ph = Math.atan2(sd * .988, .14), tile = new THREE.SphereGeometry(1, 12, 10, ph - .3, .6, 1.5 - .32, .64);
    o.push(part(tile, P.momo, [0, Y0, 0], [0, 0, 0], [A, Bv, C])); tile.dispose();
    const W = (x, y, w, h) => { const X = cx + sd * x, Y = cy + y, q = 1 - (X / A) ** 2 - ((Y - Y0) / Bv) ** 2, Z = sd * (C * Math.sqrt(Math.max(0, q)) + .02);
      const nx = X / (A * A), ny = (Y - Y0) / (Bv * Bv), nz = Z / (C * C); o.push(Rb(w, h, .06, X, Y, Z, P.white, .02, Math.atan2(nx, nz) - (sd < 0 ? Math.PI : 0), -Math.atan2(ny, Math.hypot(nx, nz)) * sd)); };
    for (const y of [.25, -.25]) {
      const m = -.27, oo = .27;                                                  // "m" then "o", reading left to right from outside
      W(m - .16, y - .02, .085, .28); W(m, y - .02, .085, .28); W(m + .16, y - .02, .085, .28); W(m, y + .12, .4, .085);
      W(oo - .14, y, .085, .28); W(oo + .14, y, .085, .28); W(oo, y + .12, .36, .085); W(oo, y - .12, .36, .085);
    }
  });
  return o; });
KINDS.walletM.landmark = KINDS.pigM.landmark = true;
KINDS.primary.landmark = KINDS.momo.landmark = true;
const KIND_LIST = Object.values(KINDS);
// the ground's own material: across the land the colour drifts very gently, a little warmer here, a little cooler there
// (computed per pixel from the world position, so it is never blurry and has no edges or shapes of its own)
const GROUND_MAT = MAT.clone();
GROUND_MAT.onBeforeCompile = sh => {
  sh.fragmentShader = '#define FACET .08\n' + sh.fragmentShader;
  sh.vertexShader = 'varying vec3 vWPos;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = `varying vec3 vWPos;
    float gh2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float gvn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(gh2(i), gh2(i + vec2(1., 0.)), f.x), mix(gh2(i + vec2(0., 1.)), gh2(i + vec2(1., 1.)), f.x), f.y); }
    ` + sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
    {
      vec2 p = vWPos.xz;
      float grass = smoothstep(.02, .08, diffuseColor.g - max(diffuseColor.r, diffuseColor.b));
      float n = gvn(p * .045) * .6 + gvn(p * .12 + 7.3) * .4;
      vec3 warm = diffuseColor.rgb * vec3(1.08, 1.04, .84), cool = diffuseColor.rgb * vec3(.92, .99, 1.04);
      diffuseColor.rgb = mix(diffuseColor.rgb, mix(cool, warm, smoothstep(.2, .8, n)), grass);
      diffuseColor.rgb *= mix(.975 + .05 * n, 1., grass);
      // low-poly facets, like the hills outside: the land is split into big triangles, each a shade lighter or darker
      vec2 q = mat2(.866, -.5, .5, .866) * p / 3.4, ci = floor(q), cf = fract(q);
      float th = gh2(ci + step(1., cf.x + cf.y) * vec2(.37, .71));
      diffuseColor.rgb *= 1. + (th - .5) * mix(.025, FACET, grass);
    }`);
};
// a tuft of grass: a few thin three-sided blades leaning out, two greens. Scenery only (never eaten), so it is cheap and everywhere


/* ---------------- the city layout ----------------
   Not a grid any more. The city is laid out on 4 m cells like MoMo City's boards:
   a ring road round the MoMo plaza, a few winding arterials, and neighbourhoods each with their own street pattern
   (a loop of houses, a market cross with a roundabout, a small downtown, a winding park lane, a campus cul-de-sac),
   joined to the rest with chapter-2 style street planning and a few short loops. Roads are drawn chapter-1 style:
   rounded corners, kerbs, sidewalks, dashed centre lines, zebra crossings and little roundabouts where 2x2 roads meet. */
const S = 4, NC = 30, L = NC * S, H = L / 2, EDGE = H;   // the ball stays on the city
const FOLK = ['personP', 'personB', 'personY', 'personG', 'personR', 'personNon', 'personOld', 'girlY', 'girlB', 'girlAoDai', 'grandma', 'girlY', 'girlB'];
const MEMES = ['memeUncle', 'memeDino', 'memeBanana', 'memeSelfie', 'memeGym', 'memeDeadline', 'memeDab', 'memeMilkTea', 'memeTiktok', 'memeSleepy', 'memeShopping'];
const PETS = ['cat', 'dog', 'cat', 'dog', 'dogBlack', 'dogSpot', 'dogCorgi', 'catBlack', 'catGrey', 'catLoaf', 'catBox'];
const ASW = 2.6, SWW = 3.5, KBW = 3.72;                  // asphalt, sidewalk and kerb widths of a street
const cellX = c => -H + (c + .5) * S;                    // centre of a cell column / row
let city = null;                                         // per game: {objs, movers, debris, hash, ...}
const CS = 4, hkey = (ix, iz) => (ix + 200) * 1000 + (iz + 200);
function hashAdd(o) { const k = hkey(Math.floor(o.x / CS), Math.floor(o.z / CS)); let a = city.hash.get(k); if (!a) city.hash.set(k, a = []); a.push(o); o.hk = k; }
function hashMove(o) { const k = hkey(Math.floor(o.x / CS), Math.floor(o.z / CS)); if (k === o.hk) return; const a = city.hash.get(o.hk); if (a) { const i = a.indexOf(o); if (i >= 0) a.splice(i, 1); } hashAdd(o); }
// things the frenzy magnet lifted: once they are no longer being pulled they drop back to the ground
const floaters = new Set();
function settleFloaters(dt) {
  for (const o of floaters) {
    if (!o.alive) { floaters.delete(o); continue; }
    if (o.pulledAt === G.frame) continue;
    o.y = Math.max(0, (o.y || 0) - dt * 4); setInst(o);
    if (o.y === 0) { floaters.delete(o); hashMove(o); }
  }
}
function rnd(a, b) { return a + Math.random() * (b - a); }
function pick(a) { return a[Math.random() * a.length | 0]; }

/* --- the street plan --- */
const cid = (r, c) => r * NC + c, inG = (r, c) => r >= 0 && c >= 0 && r < NC && c < NC;
const D4 = [[-1, 0], [1, 0], [0, -1], [0, 1]];
const N4 = i => { const r = i / NC | 0, c = i % NC, o = []; for (const [a, b] of D4) if (inG(r + a, c + b)) o.push(cid(r + a, c + b)); return o; };
const manh = (a, b) => Math.abs((a / NC | 0) - (b / NC | 0)) + Math.abs(a % NC - b % NC);
function tryLayout() {
  const road = new Uint8Array(NC * NC), resv = new Uint8Array(NC * NC), dist = new Uint8Array(NC * NC);
  const M0 = NC / 2 - 1; // the MoMo plaza: 2x2 cells in the middle, a ring road round it
  for (let r = M0 - 1; r <= M0 + 2; r++) for (let c = M0 - 1; c <= M0 + 2; c++) { if (r < M0 || r > M0 + 1 || c < M0 || c > M0 + 1) road[cid(r, c)] = 1; else resv[cid(r, c)] = 1; }
  const set = (r, c, d = 0) => { if (!inG(r, c) || resv[cid(r, c)] || r < 1 || c < 1 || r > NC - 2 || c > NC - 2) return false; road[cid(r, c)] = 1; if (d) dist[cid(r, c)] = d; return true; };
  // arterials: out from the middle of each side of the ring, with a jog or two on the way
  const arts = [[M0 - 2, M0 + (Math.random() < .5 ? 0 : 1), -1, 0], [M0 + 3, M0 + (Math.random() < .5 ? 0 : 1), 1, 0], [M0 + (Math.random() < .5 ? 0 : 1), M0 - 2, 0, -1], [M0 + (Math.random() < .5 ? 0 : 1), M0 + 3, 0, 1]];
  for (const [r0, c0, dr, dc] of arts) {
    let r = r0, c = c0, steps = 0, sinceJog = 0;
    while (r >= 2 && c >= 2 && r <= NC - 3 && c <= NC - 3 && steps++ < 40) {
      set(r, c); sinceJog++;
      if (sinceJog > 3 && Math.random() < .18) { // jog sideways by 2-3 cells
        const s = Math.random() < .5 ? -1 : 1, n = 2 + (Math.random() * 2 | 0);
        for (let k = 1; k <= n; k++) { const rr = r + dc * s * k, cc = c + dr * s * k; if (rr < 2 || cc < 2 || rr > NC - 3 || cc > NC - 3) break; set(rr, cc); r = rr; c = cc; }
        sinceJog = 0;
      }
      r += dr; c += dc;
    }
  }
  // neighbourhoods
  const cents = [];
  for (let g = 0; g < 500 && cents.length < 9; g++) {
    const r = 3 + Math.random() * (NC - 6) | 0, c = 3 + Math.random() * (NC - 6) | 0;
    if (Math.hypot(r - M0 - .5, c - M0 - .5) < 6.5 || cents.some(([a, b]) => Math.hypot(a - r, b - c) < 7)) continue;
    cents.push([r, c]);
  }
  if (cents.length < 7) return null;
  // the city grows in rings, like a Katamari level: small stuff on the outside where you start, houses in the middle ring,
  // towers round the plaza. Each neighbourhood's kind (and so its street pattern) follows its ring
  const ringOf = (r, c) => Math.max(Math.abs(r - M0 - .5), Math.abs(c - M0 - .5));
  const dists = cents.map(([r, c]) => { const d = ringOf(r, c); return {r, c, t: d >= 9 ? pick(['park', 'market', 'park', 'market']) : d >= 6.5 ? pick(['houses', 'houses', 'campus', 'market']) : pick(['down', 'houses'])}; });
  dists.forEach((d, k) => {
    const {r, c, t} = d, D = k + 1, own = [];
    const put = (rr, cc) => { if (set(rr, cc, D)) own.push(cid(rr, cc)); };
    if (t === 'houses') { // a loop with houses inside and out, sometimes a dead-end stub
      const w = 4 + (Math.random() * 3 | 0), h = 3 + (Math.random() * 3 | 0), r0 = r - (h >> 1), c0 = c - (w >> 1);
      for (let q = 0; q <= w; q++) { put(r0, c0 + q); put(r0 + h, c0 + q); }
      for (let q = 0; q <= h; q++) { put(r0 + q, c0); put(r0 + q, c0 + w); }
      if (Math.random() < .6) { const side = Math.random() < .5 ? -1 : 1; for (let q = 1; q <= 2; q++) put(side < 0 ? r0 - q : r0 + h + q, c0 + (w >> 1)); }
    } else if (t === 'market') { // a cross with a little roundabout in the middle
      for (let q = -3; q <= 3; q++) { put(r, c + q); put(r + q, c); }
      put(r + 1, c); put(r, c + 1); put(r + 1, c + 1);
    } else if (t === 'down') { // two parallel streets and a cross street
      const horiz = Math.random() < .5;
      for (let q = -3; q <= 3; q++) { if (horiz) { put(r - 1, c + q); put(r + 2, c + q); } else { put(r + q, c - 1); put(r + q, c + 2); } }
      for (let q = -1; q <= 2; q++) horiz ? put(r + q, c) : put(r, c + q);
    } else if (t === 'park') { // a winding lane
      let rr = r, cc = c, dr = 0, dc = 1;
      for (let q = 0; q < 12; q++) { put(rr, cc); if (Math.random() < .3) { [dr, dc] = Math.random() < .5 ? [dc, -dr] : [-dc, dr]; } rr += dr; cc += dc; }
    } else { // campus: a cul-de-sac ending in a turning circle
      const [dr, dc] = pick(D4);
      for (let q = 0; q < 4; q++) put(r + dr * q, c + dc * q);
      const er = r + dr * 3, ec = c + dc * 3; put(er + (dc ? 1 : 0), ec + (dr ? 1 : 0)); put(er + dr + (dc ? 1 : 0), ec + dc + (dr ? 1 : 0)); put(er + dr, ec + dc);
    }
    d.own = own;
    // join it to the rest: cheapest path (turns cost extra) from its streets to any other street
    if (!own.length) return;
    const cost = new Float32Array(NC * NC).fill(1e9), prev = new Int32Array(NC * NC).fill(-1), pdir = new Int8Array(NC * NC).fill(-1), q = [];
    own.forEach(i => { cost[i] = 0; q.push(i); });
    let hit = -1;
    while (q.length) {
      let bi = 0; for (let k2 = 1; k2 < q.length; k2++) if (cost[q[k2]] < cost[q[bi]]) bi = k2;
      const v = q.splice(bi, 1)[0];
      if (road[v] && dist[v] !== D) { hit = v; break; }
      const vr = v / NC | 0, vc = v % NC;
      D4.forEach(([a, b], dirI) => {
        const rr = vr + a, cc = vc + b; if (rr < 1 || cc < 1 || rr > NC - 2 || cc > NC - 2) return; const j = cid(rr, cc); if (resv[j] || (road[j] && dist[j] === D)) return;
        const cst = cost[v] + 1 + (pdir[v] >= 0 && pdir[v] !== dirI ? 2.5 : 0);
        if (cst < cost[j]) { cost[j] = cst; prev[j] = v; pdir[j] = dirI; q.push(j); }
      });
    }
    if (hit < 0) return;
    for (let x = prev[hit]; x >= 0 && !(road[x] && dist[x] === D); x = prev[x]) road[x] = 1;
  });
  // anything still cut off (a lane that ran off the map, a loop clipped by the edge) is joined to the nearest street
  const joinOut = comp => {
    const cost = new Float32Array(NC * NC).fill(1e9), prev = new Int32Array(NC * NC).fill(-1), pdir = new Int8Array(NC * NC).fill(-1), q = [];
    comp.forEach(i => { cost[i] = 0; q.push(i); });
    while (q.length) {
      let bi = 0; for (let k2 = 1; k2 < q.length; k2++) if (cost[q[k2]] < cost[q[bi]]) bi = k2;
      const v = q.splice(bi, 1)[0];
      if (road[v] && !comp.has(v)) { for (let x = prev[v]; x >= 0 && !comp.has(x); x = prev[x]) road[x] = 1; return true; }
      const vr = v / NC | 0, vc = v % NC;
      D4.forEach(([a, b], dirI) => { const rr = vr + a, cc = vc + b; if (rr < 1 || cc < 1 || rr > NC - 2 || cc > NC - 2) return; const j = cid(rr, cc); if (resv[j] || comp.has(j)) return; const cst = cost[v] + 1 + (pdir[v] >= 0 && pdir[v] !== dirI ? 2.5 : 0); if (cst < cost[j]) { cost[j] = cst; prev[j] = v; pdir[j] = dirI; q.push(j); } });
    }
    return false;
  };
  const comps = () => { const seen = new Set(), out = []; for (let i = 0; i < NC * NC; i++) { if (!road[i] || seen.has(i)) continue; const comp = new Set([i]), qq = [i]; seen.add(i); while (qq.length) { const v = qq.shift(); N4(v).forEach(j => { if (road[j] && !seen.has(j)) { seen.add(j); comp.add(j); qq.push(j); } }); } out.push(comp); } return out; };
  for (let g = 0; g < 30; g++) { const cs = comps(); if (cs.length < 2) break; cs.sort((a, b) => a.size - b.size); if (!joinOut(cs[0])) return null; }
  // a few short loops: join dead ends to streets close by on the map but far away along the streets
  const ends = () => [...road.keys()].filter(i => road[i] && N4(i).filter(j => road[j]).length === 1);
  const rdist = from => { const Dm = new Map([[from, 0]]), qq = [from]; while (qq.length) { const v = qq.shift(); N4(v).forEach(j => { if (road[j] && !Dm.has(j)) { Dm.set(j, Dm.get(v) + 1); qq.push(j); } }); } return Dm; };
  let loops = 0;
  for (const a of ends().sort(() => Math.random() - .5)) {
    if (loops >= 5) break;
    const Dm = rdist(a), b = [...road.keys()].filter(j => road[j] && j !== a && manh(a, j) <= 4 && (Dm.get(j) ?? 99) >= 8).sort((x, y) => manh(a, x) - manh(a, y))[0];
    if (b == null) continue;
    const prev = new Map([[a, -1]]), qq = [a]; let hit = -1;
    while (qq.length && hit < 0) { const v = qq.shift(); for (const j of N4(v)) { if (prev.has(j)) continue; if (j === b) { prev.set(j, v); hit = j; break; } const jr = j / NC | 0, jc = j % NC; if (!road[j] && !resv[j] && jr > 0 && jc > 0 && jr < NC - 1 && jc < NC - 1 && manh(j, b) < manh(a, b) + 2) { prev.set(j, v); qq.push(j); } } }
    if (hit < 0) continue;
    const path = []; for (let x = prev.get(hit); x !== a && x >= 0; x = prev.get(x)) path.push(x);
    if (path.length > 4) continue;
    path.forEach(j => { road[j] = 1; }); loops++;
  }
  // does it look right? one network, not too much or too little road, no slabs bigger than a 2x2 roundabout
  const R = (r, c) => inG(r, c) && road[cid(r, c)];
  const all = [...road.keys()].filter(i => road[i]), seen = new Set([all[0]]), qq = [all[0]];
  while (qq.length) { const v = qq.shift(); N4(v).forEach(j => { if (road[j] && !seen.has(j)) { seen.add(j); qq.push(j); } }); }
  if (seen.size !== all.length) return null;
  const frac = all.length / (NC * NC); if (frac < .2 || frac > .36) return null;
  // streets that ended up side by side make wide slabs of tarmac: thin them out, one cell at a time, keeping the network joined
  const findBad = () => {
    const bl = [];
    for (let r = 0; r < NC; r++) for (let c = 0; c < NC; c++) {
      if (R(r, c) && R(r, c + 1) && R(r, c + 2) && R(r + 1, c) && R(r + 1, c + 1) && R(r + 1, c + 2)) return [[r, c], [r, c + 1], [r, c + 2], [r + 1, c], [r + 1, c + 1], [r + 1, c + 2]];
      if (R(r, c) && R(r + 1, c) && R(r + 2, c) && R(r, c + 1) && R(r + 1, c + 1) && R(r + 2, c + 1)) return [[r, c], [r + 1, c], [r + 2, c], [r, c + 1], [r + 1, c + 1], [r + 2, c + 1]];
      if (R(r, c) && R(r, c + 1) && R(r + 1, c) && R(r + 1, c + 1)) { const t = bl.find(([a, b]) => Math.abs(a - r) <= 2 && Math.abs(b - c) <= 2); if (t) return [[r, c], [r, c + 1], [r + 1, c], [r + 1, c + 1]]; bl.push([r, c]); }
    }
    return null;
  };
  for (let g = 0; g < 80; g++) {
    const bad = findBad(); if (!bad) break;
    let fixed = false;
    for (const [r, c] of bad.sort(() => Math.random() - .5)) {
      const i = cid(r, c); if (r >= M0 - 1 && r <= M0 + 2 && c >= M0 - 1 && c <= M0 + 2) continue; // never the ring road
      road[i] = 0; if (comps().length === 1) { fixed = true; break; } road[i] = 1;
    }
    if (!fixed) return null;
  }
  if (findBad()) return null;
  const blocks = [];
  for (let r = 0; r < NC - 1; r++) for (let c = 0; c < NC - 1; c++) if (R(r, c) && R(r, c + 1) && R(r + 1, c) && R(r + 1, c + 1)) blocks.push([r, c]);
  // zones for the land between the streets: the nearest neighbourhood's kind, downtown round the plaza
  const zone = new Array(NC * NC).fill('yard');
  for (let i = 0; i < NC * NC; i++) {
    if (road[i]) { zone[i] = 'road'; continue; }
    if (resv[i]) { zone[i] = 'momo'; continue; }
    const r = i / NC | 0, c = i % NC;
    if (r === 0 || c === 0 || r === NC - 1 || c === NC - 1) { zone[i] = 'edge'; continue; }
    const ring = ringOf(r, c);
    if (ring < 5) { zone[i] = 'down'; continue; }
    let best = null, bd = 1e9; dists.forEach(d => { const dd = Math.hypot(d.r - r, d.c - c); if (dd < bd) { bd = dd; best = d; } });
    if (ring < 9) zone[i] = bd < 6 && ['houses', 'campus', 'market'].includes(best.t) ? best.t : 'houses';
    else zone[i] = bd < 5 && ['park', 'market'].includes(best.t) ? best.t : ((r >> 1) * 7 + (c >> 1) * 3) % 5 < 2 ? 'market' : 'park';
  }
  return {road, zone, blocks, M0, dists, loops};
}
function genLayout() { for (let t = 0; t < 400; t++) { const m = tryLayout(); if (m) return m; } throw new Error('no layout'); }

/* --- building the city for one game --- */
const ZONE_FILL = {start: '#8cc457', down: '#d3c9b6', market: '#e6d0a4', houses: '#9ac667', park: '#85c152', campus: '#b9d797', yard: '#90c65f', edge: '#80b652', momo: '#e6dac8'};
function buildCity() {
  floaters.clear();
  if (city) { city.meshes.forEach(m => { world.remove(m); m.dispose && m.dispose(); }); city.debris.forEach(d => world.remove(d.m)); world.remove(city.ground); city.ground.children.forEach(m => m.geometry.dispose()); }
  city = {objs: [], movers: [], debris: [], hash: new Map(), meshes: [], ground: null, start: null};
  const lay = genLayout(); city.lay = lay;
  const {road, zone, M0} = lay, isRoad = (r, c) => inG(r, c) && road[cid(r, c)] === 1;
  const plan = [];               // [kindId, x, z, ry, scale, mover]
  const put = (id, x, z, ry = rnd(0, Math.PI * 2), sc = rnd(.92, 1.08), mov = null) => plan.push([id, x, z, ry, sc, mov]);
  const small = ['cup', 'cone', 'coin', 'flowerP', 'banhmi', 'can', 'duck', 'cup', 'coin', 'coffee', 'cupT', 'phone', 'gift', 'stool', 'lantern', 'ball'];
  const sprinkle = (x0, z0, w, d, n, list = small) => { n = Math.round(n * (LITE ? .6 : .85)); for (let k = 0; k < n; k++) put(pick(list), x0 + rnd(.3, w - .3), z0 + rnd(.3, d - .3)); };
  const people = (x0, z0, w, d, n) => { if (LITE && Math.random() < .4) n = Math.max(0, n - 1); for (let k = 0; k < n; k++) put(Math.random() < .16 ? pick(MEMES) : pick(FOLK), x0 + rnd(.5, w - .5), z0 + rnd(.5, d - .5), rnd(0, 6.3), rnd(.92, 1.06), {t: 'walk', x0, z0, w, d}); };
  // pets and animals wander round their own patch like people do; a loafing cat or one in a box stays put
  const walkIn = (x0, z0, w, d) => ({t: 'walk', x0, z0, w, d}), cellOf = (x, z) => [Math.floor(x / S) * S, Math.floor(z / S) * S];
  const pet = (x, z) => { const id = pick(PETS), [x0, z0] = cellOf(x, z); put(id, x, z, rnd(0, 6.3), rnd(.92, 1.06), id === 'catLoaf' || id === 'catBox' ? null : walkIn(x0, z0, S, S)); };
  const flock = (x0, z0, lead, kid, n) => { if (lead) put(lead, x0 + rnd(.8, S - .8), z0 + rnd(.8, S - .8), rnd(0, 6.3), 1, walkIn(x0, z0, S, S)); for (let k = 0; k < n; k++) put(kid, x0 + rnd(.6, S - .6), z0 + rnd(.6, S - .6), rnd(0, 6.3), rnd(.9, 1.1), walkIn(x0, z0, S, S)); };
  const used = new Uint8Array(NC * NC);
  city.ponds = [];
  // the two landmarks: MoMo in the plaza, Primary on the nearest free 2x2 lot
  put('momo', cellX(M0) + S / 2, cellX(M0) + S / 2, 0, 1);
  for (let r = M0 - 1; r <= M0 + 2; r++) for (let c = M0 - 1; c <= M0 + 2; c++) used[cid(r, c)] = 1;
  {
    let best = null, bd = 1e9;
    for (let r = 1; r < NC - 2; r++) for (let c = 1; c < NC - 2; c++) {
      const cells = [cid(r, c), cid(r, c + 1), cid(r + 1, c), cid(r + 1, c + 1)];
      if (cells.some(i => road[i] || used[i] || zone[i] === 'edge')) continue;
      const front = cells.some(i => N4(i).some(j => road[j])), d = Math.hypot(r + .5 - M0 - .5, c + .5 - M0 - .5);
      if (front && d > 3 && d < bd) { bd = d; best = [r, c, cells]; }
    }
    if (best) { const [r, c, cells] = best; cells.forEach(i => { used[i] = 1; zone[i] = 'down'; }); put('primary', cellX(c) + S / 2, cellX(r) + S / 2, 0, 1); city.primaryCells = cells; city.plazas = [cells]; }
  }
  // the giant MoMo wallet and piggy bank: free 2x2 lots in the middle ring, on opposite sides of the city
  {
    const lots = [];
    for (let r = 1; r < NC - 2; r++) for (let c = 1; c < NC - 2; c++) {
      const cells = [cid(r, c), cid(r, c + 1), cid(r + 1, c), cid(r + 1, c + 1)];
      if (cells.some(i => road[i] || used[i] || zone[i] === 'edge')) continue;
      const d = Math.max(Math.abs(r + .5 - M0 - .5), Math.abs(c + .5 - M0 - .5));
      if (d >= 6 && d <= 10 && cells.some(i => N4(i).some(j => road[j]))) lots.push([r, c, cells]);
    }
    const placed = [];
    for (const id of ['walletM', 'pigM']) {
      let best = null, bs = -1;
      lots.forEach(l => { if (l[2].some(i => used[i])) return; const x = cellX(l[1]) + S / 2, z = cellX(l[0]) + S / 2, d = placed.length ? Math.min(...placed.map(([a, b]) => Math.hypot(a - x, b - z))) : 99; const sc = d + Math.random() * 6; if (sc > bs) { bs = sc; best = l; } });
      if (!best) continue; const [r, c, cells] = best, x = cellX(c) + S / 2, z = cellX(r) + S / 2;
      cells.forEach(i => { used[i] = 1; zone[i] = 'down'; }); put(id, x, z, Math.round(rnd(0, 3)) * Math.PI / 2, 1); placed.push([x, z]); city.plazas.push(cells);
    }
  }
  // the start: a quiet cell far from the middle, in a park or the houses, with room around it
  {
    let best = null, bd = -1;
    for (let r = 2; r < NC - 2; r++) for (let c = 2; c < NC - 2; c++) {
      const i = cid(r, c); if (road[i] || used[i] || !['park', 'market'].includes(zone[i])) continue;
      const free = N4(i).filter(j => !road[j]).length; if (free < 2 || !N4(i).some(j => road[j])) continue;
      const d = Math.hypot(r - M0, c - M0) + Math.random() * 3; if (d > bd) { bd = d; best = i; }
    }
    city.start = [cellX(best % NC), cellX(best / NC | 0)]; city.startCell = best;
    // a little open green round the start (no trees to get stuck on), with market stalls just beyond it
    const sr = best / NC | 0, sc0 = best % NC;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const j = cid(sr + a, sc0 + b); if (inG(sr + a, sc0 + b) && !road[j] && !used[j] && zone[j] !== 'edge') zone[j] = 'start'; }
    for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) { if (Math.max(Math.abs(a), Math.abs(b)) < 2 || !inG(sr + a, sc0 + b)) continue; const j = cid(sr + a, sc0 + b); if (!road[j] && !used[j] && zone[j] === 'park' && Math.random() < .45) zone[j] = 'market'; }
  }
  // what stands on each piece of land between the streets
  for (let i = 0; i < NC * NC; i++) {
    if (road[i] || used[i]) continue;
    const r = i / NC | 0, c = i % NC, x = cellX(c), z = cellX(r), x0 = x - S / 2, z0 = z - S / 2, t = zone[i];
    const fronts = D4.filter(([a, b]) => isRoad(r + a, c + b)), front = fronts.length ? pick(fronts) : null;
    const ry = front ? Math.atan2(front[1], front[0]) : rnd(0, 6.3);               // face the street
    const back = (k) => front ? [x - front[1] * k, z - front[0] * k] : [x, z];    // pushed back from the street
    if (t === 'edge') { for (let k = 0; k < 3; k++) put(pick(['pine', 'pine2', 'tree', 'bush']), x0 + rnd(.6, S - .6), z0 + rnd(.6, S - .6)); sprinkle(x0, z0, S, S, 2, ['flowerP', 'flowerY']); if (Math.random() < .1) put(pick(['buffalo', 'cow', 'goat', 'buffalo']), x + rnd(-.5, .5), z + rnd(-.5, .5), rnd(0, 6.3), 1, walkIn(x0, z0, S, S)); continue; }
    if (!front && t !== 'park' && t !== 'start') { // land with no street of its own: a garden
      for (let k = 0; k < 2; k++) put(pick(['tree', 'pine', 'bush', 'pine2']), x0 + rnd(.7, S - .7), z0 + rnd(.7, S - .7));
      if (Math.random() < .5) put('bench', x + rnd(-.8, .8), z + rnd(-.8, .8)); sprinkle(x0, z0, S, S, 5, [...small, 'flowerP', 'flowerY']); people(x0, z0, S, S, Math.random() < .4 ? 1 : 0);
      if (Math.random() < .3) pet(x + rnd(-1, 1), z + rnd(-1, 1));
      if (Math.random() < .08) put(pick(['goat', 'pig']), x + rnd(-.8, .8), z + rnd(-.8, .8), rnd(0, 6.3), 1, walkIn(x0, z0, S, S));
      continue;
    }
    if (t === 'down') {
      const roll = Math.random(), [bx, bz] = back(.15);
      if (roll < .5) put(pick(['office', 'office2', 'office3', 'office4', 'office5', 'hotel']), bx, bz, ry, rnd(.95, 1.05));
      else if (roll < .62) put(pick(['replica', 'water']), bx, bz, ry, 1);
      else if (roll < .8) put('cafe', bx, bz, ry, 1);
      else { put('kiosk', x - .8, z, ry); put('cart', x + .9, z + .6); }
      sprinkle(x0, z0, S, S, 5, ['cup', 'coin', 'can', 'banhmi', 'cone']); people(x0, z0, S, S, 1 + (Math.random() < .5)); if (Math.random() < .15) flock(x0, z0, null, 'pigeon', 3);
    } else if (t === 'start') { // open lawn: lots of tiny things, a few bikes and benches, nothing to get stuck on
      sprinkle(x0, z0, S, S, 9, [...small, 'flowerP', 'flowerY', 'duck', 'cup']); people(x0, z0, S, S, Math.random() < .6 ? 1 : 0);
      if (Math.random() < .5) put(pick(['bench', 'bike', 'scooter', 'bin', 'hydrant']), x + rnd(-1.2, 1.2), z + rnd(-1.2, 1.2));
      if (Math.random() < .35) pet(x + rnd(-1, 1), z + rnd(-1, 1));
      if (Math.random() < .12) flock(x0, z0, null, pick(['chick', 'pigeon', 'rabbit']), 2 + (Math.random() < .5));
    } else if (t === 'market') {
      put(pick(['kiosk', 'cart', 'tent', 'fruit']), x - .8, z - .6, ry); put(pick(['cart', 'kiosk', 'tent', 'fruit', 'vending']), x + .8, z + .7, ry);
      for (let q = 0; q < 2; q++) if (Math.random() < .5) put('stool', x + rnd(-1.4, 1.4), z + rnd(-1.4, 1.4));
      if (Math.random() < .6) put(pick(['scooter', 'scooterM', 'bike']), x + rnd(-1.2, 1.2), z + rnd(-1.2, 1.2), rnd(0, 6));
      if (front && Math.random() < .3) { const fx = x + front[1] * 1.5, fz = z + front[0] * 1.5; put(pick(['carR', 'carB', 'carG', 'carK', 'carY', 'pickup', 'minivan', 'icecream', 'retro', 'ev', 'jeep', 'vf3']), fx, fz, ry + (Math.random() < .5 ? 0 : Math.PI), 1); }
      sprinkle(x0, z0, S, S, 7, [...small, 'banhmi', 'cup', 'cup']); people(x0, z0, S, S, 2); if (Math.random() < .18) flock(x0, z0, Math.random() < .5 ? 'chicken' : null, Math.random() < .5 ? 'pigeon' : 'chick', 2);
    } else if (t === 'houses' || t === 'campus') {
      const [bx, bz] = back(.35), id = t === 'campus' ? (Math.random() < .5 ? 'dorm' : pick(['condo', 'houseD', 'shop'])) : pick(['houseA', 'houseB', 'houseC', 'houseF', 'houseG', 'houseI', 'houseH', 'houseE', 'houseD', 'houseD2', 'houseD3', 'shop', 'condo']);
      put(id, bx, bz, ry, rnd(.95, 1.05));
      const fx = x + front[1] * 1.45, fz = z + front[0] * 1.45, side = [front[0], -front[1]]; // the strip in front of the house
      if (Math.random() < .7) put(pick(t === 'campus' ? ['bike', 'bike', 'scooter'] : ['scooter', 'scooter', 'scooterM', 'bike', 'pkl', 'cruiser']), fx + side[0] * 1.1, fz + side[1] * 1.1, ry + (Math.random() < .5 ? 0 : Math.PI));
      if (Math.random() < .25 && t === 'houses') put(pick(['carR', 'carB', 'carW', 'carG', 'carK', 'carY', 'suvB', 'carSport', 'pickup', 'superY', 'superO', 'muscle', 'convert', 'retro', 'jeep', 'ev', 'ev', 'vf3', 'gtConv']), fx - side[0] * .6, fz - side[1] * .6, ry + (Math.random() < .5 ? 0 : Math.PI), 1);
      put(pick(['flowerP', 'flowerY', 'bush']), fx + side[0] * 1.6, fz + side[1] * 1.6);
      if (Math.random() < .15) put(pick(['cart', 'kiosk']), fx - side[0] * 1.3, fz - side[1] * 1.3, ry);
      sprinkle(x0, z0, S, S, 4); if (Math.random() < .5) people(x0, z0, S, S, 1); if (Math.random() < .25) pet(x + rnd(-1.2, 1.2), z + rnd(-1.2, 1.2));
      if (t === 'houses' && Math.random() < .14) flock(x0, z0, 'chicken', 'chick', 2 + (Math.random() < .5)); else if (Math.random() < .05) put(pick(['pig', 'goat']), x + rnd(-1, 1), z + rnd(-1, 1), rnd(0, 6.3), 1, walkIn(x0, z0, S, S));
    } else { // park and quiet yards
      const pond = t === 'park' && city.ponds.length < 5 && Math.random() < .12 && i !== city.startCell;
      if (pond) { city.ponds.push([x, z]); for (let k = 0; k < 3; k++) put('duck', x + rnd(-.8, .8), z + rnd(-.6, .6)); put('bench', x + 1.4, z - 1.3, 0); }
      else {
        if (i !== city.startCell) for (let k = 0; k < 2; k++) put(pick(['tree', 'tree', 'pine', 'bush', 'pine2']), x0 + rnd(.6, S - .6), z0 + rnd(.6, S - .6));
        if (Math.random() < .5) put('bench', x + rnd(-1, 1), z + rnd(-1, 1));
        sprinkle(x0, z0, S, S, 5, [...small, 'flowerP', 'flowerY', 'duck']); people(x0, z0, S, S, Math.random() < .6 ? 1 : 0);
        if (Math.random() < .4) { if (Math.random() < .45) pet(x + rnd(-1, 1), z + rnd(-1, 1)); else put(pick(['bike', 'scooter', 'bench', 'kumquat', 'ball']), x + rnd(-1, 1), z + rnd(-1, 1)); }
        if (Math.random() < .1) flock(x0, z0, null, pick(['rabbit', 'pigeon', 'chick']), 2 + (Math.random() < .5));
        if (Math.random() < .04) put('catQ', x + rnd(-1, 1), z + rnd(-1, 1));
        if (t === 'park' && Math.random() < .05) put(pick(['cow', 'buffalo', 'goat']), x + rnd(-.6, .6), z + rnd(-.6, .6), rnd(0, 6.3), 1, walkIn(x0, z0, S, S));
        if (t === 'park' && Math.random() < .12) put(pick(['fountain', 'slide']), x + rnd(-.5, .5), z + rnd(-.5, .5), ry);
        if (Math.random() < .2) put(pick(['cart', 'kiosk']), x + rnd(-.8, .8), z + rnd(-.8, .8), ry);
      }
    }
  }
  // street furniture: lamps on straight streets, traffic lights at junctions, bins and hydrants, bits on the sidewalks.
  // A 2x2 roundabout gets one traffic light on its island instead of one per corner street
  const inRb = new Uint8Array(NC * NC); lay.blocks.forEach(([br, bc]) => { for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [1, 1]]) inRb[cid(br + dr, bc + dc)] = 1; });
  lay.blocks.forEach(([br, bc]) => { const [a, b] = pick([[-1, -1], [-1, 1], [1, -1], [1, 1]]); put('tlight', cellX(bc) + S / 2 + b * .4, cellX(br) + S / 2 + a * .4, Math.atan2(-b, -a), 1); });
  for (let i = 0; i < NC * NC; i++) {
    if (!road[i]) continue;
    const r = i / NC | 0, c = i % NC, x = cellX(c), z = cellX(r), R4 = D4.map(([a, b]) => isRoad(r + a, c + b)), n = R4.filter(Boolean).length;
    const corners = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    if (n >= 3 && !inRb[i] && (r * 7 + c) % 3) { const [a, b] = pick(corners); put('tlight', x + b * 1.6, z + a * 1.6, Math.atan2(-b, -a), 1); }
    else if (n === 2 && (R4[0] && R4[1] || R4[2] && R4[3]) && (r + c) % 2 === 0) { const vert = R4[0]; const s = (r + c) % 4 ? 1 : -1; put('lamp', x + (vert ? s * 1.6 : 0), z + (vert ? 0 : s * 1.6), vert ? (s > 0 ? Math.PI : 0) : (s > 0 ? Math.PI / 2 : -Math.PI / 2), 1); }
    // sidewalk bits on the sides with no street
    D4.forEach(([a, b], k) => {
      if (R4[k]) return; const sx = x + b * 1.6, sz = z + a * 1.6;
      if (Math.random() < .7) put(pick([...small, 'cone', 'can']), sx + (a ? rnd(-1.6, 1.6) : 0), sz + (b ? rnd(-1.6, 1.6) : 0));
      if (n === 2 && Math.random() < .05) put(pick(['busStop', 'vending']), x + b * 1.85, z + a * 1.85, Math.atan2(-b, -a), 1);
      if (Math.random() < .12) put(pick(['bin', 'hydrant', 'mailbox', 'kumquat', 'lantern']), sx + (a ? rnd(-1.2, 1.2) : 0), sz + (b ? rnd(-1.2, 1.2) : 0), Math.atan2(-b, -a));
    });
  }
  // traffic: cars, buses and scooters drive the streets, turning at junctions
  const roads = [...road.keys()].filter(i => road[i]);
  const nCars = Math.round(roads.length / 4.5);
  const carCells = roads.slice().sort(() => Math.random() - .5);
  for (let k = 0; k < nCars; k++) {
    const cell = carCells[k % carCells.length], nb = N4(cell).filter(j => road[j]); if (!nb.length) continue;
    const kid = Math.random() < .09 ? 'bus' : Math.random() < .28 ? pick(['scooterR', 'scooterR2', 'scooterMR', 'scooterMR', 'pklR', 'cruiserR', 'cycloR']) : pick(['carR', 'carB', 'carW', 'carG', 'carK', 'carY', 'suvB', 'carSport', 'taxi', 'taxi', 'van', 'pickup', 'minivan', 'ambulance', 'icecream', 'superY', 'superO', 'superG', 'muscle', 'convert', 'retro', 'jeep', 'limo', 'ev', 'ev', 'police', 'vf3', 'gtConv']);
    put(kid, cellX(cell % NC), cellX(cell / NC | 0), 0, 1, {t: 'drive', cell, from: pick(nb), to: -1, u: Math.random(), sp: kid === 'bus' ? rnd(1.6, 2.1) : kid === 'cycloR' ? rnd(1.1, 1.4) : ['pklR', 'carSport', 'superY', 'superO', 'superG', 'muscle'].includes(kid) ? rnd(2.9, 3.5) : kid.startsWith('scoot') ? rnd(1.9, 2.5) : rnd(2.2, 3)});
  }
  // the start: nothing big right there, and a little feast of tiny things around it
  const [sx, sz] = city.start;
  const clear = (x, z, id) => { const d = Math.hypot(x - sx, z - sz); return d < .9 || (d < 3.2 && KINDS[id].s > R0 * EAT); };
  for (let k = 0; k < 28; k++) { const a = rnd(0, 6.3), d = rnd(1.1, 4); put(pick(small), sx + Math.cos(a) * d, sz + Math.sin(a) * d); }
  // instanced meshes, one per kind
  // nothing stands inside anything else: the biggest things are placed first, then each smaller thing (and each person)
  // keeps its spot if it is free, or looks for a free one close by, or is left out. Nothing still stands on the tarmac
  const onTarmac = (x, z) => {
    const c = Math.floor((x + H) / S), r = Math.floor((z + H) / S); if (!inG(r, c) || !road[cid(r, c)]) return false;
    const lx = x - cellX(c), lz = z - cellX(r), A = ASW / 2 + .1; if (Math.abs(lx) < A && Math.abs(lz) < A) return true;
    return D4.some(([a, b]) => isRoad(r + a, c + b) && (b ? Math.sign(lx) === b && Math.abs(lz) < A : Math.sign(lz) === a && Math.abs(lx) < A));
  };
  const occ = new Map(), gk = (x, z) => (Math.floor(x / 2) + 500) * 1000 + Math.floor(z / 2) + 500;
  const fits = (x, z, r) => { for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) { const Lq = occ.get(gk(x + a * 2, z + b * 2)); if (Lq) for (const q of Lq) if (Math.hypot(q[0] - x, q[1] - z) < (q[2] + r) * .8) return false; } return true; };
  const take = (x, z, r) => { const k = gk(x, z); (occ.get(k) || occ.set(k, []).get(k)).push([x, z, r]); };
  const kept = [], order = plan.filter(p => !p[5] || p[5].t === 'walk').sort((a, b) => KINDS[b[0]].s * b[4] - KINDS[a[0]].s * a[4]);
  for (const p of order) {
    if (!p[5] && clear(p[1], p[2], p[0])) continue;
    const r = KINDS[p[0]].s * p[4], big = KINDS[p[0]].s >= 1;
    let x = p[1], z = p[2], ok = big || (fits(x, z, r) && !onTarmac(x, z));
    for (let t = 0; !ok && t < 8; t++) {
      x = p[1] + rnd(-1.4, 1.4); z = p[2] + rnd(-1.4, 1.4);
      if (p[5]) { x = Math.min(p[5].x0 + p[5].w - .3, Math.max(p[5].x0 + .3, x)); z = Math.min(p[5].z0 + p[5].d - .3, Math.max(p[5].z0 + .3, z)); }
      ok = fits(x, z, r) && !onTarmac(x, z);
    }
    if (!ok || Math.abs(x) > H - .2 || Math.abs(z) > H - .2) continue;
    p[1] = x; p[2] = z; take(x, z, r); kept.push(p);
  }
  plan.filter(p => p[5] && p[5].t === 'drive').forEach(p => kept.push(p));
  // one instanced mesh per kind and per chunk of the city (3x3), so chunks out of view are not drawn at all;
  // things that move (people, traffic) get one mesh per kind for the whole city
  const NCH = 3, CW = L / NCH, chunkOf = p => p[5] ? 'm' : Math.min(NCH - 1, Math.floor((p[1] + H) / CW)) + ',' + Math.min(NCH - 1, Math.floor((p[2] + H) / CW));
  const per = new Map(); kept.forEach(p => { const key = p[0] + '|' + chunkOf(p); (per.get(key) || per.set(key, []).get(key)).push(p); });
  city.chunks = [];
  per.forEach((list, key) => {
    const [id, ch] = key.split('|'), k = KINDS[id], im = new THREE.InstancedMesh(k.geo, MAT, list.length);
    if (ch !== 'm') { const [cx, cz] = ch.split(',').map(Number), c = new THREE.Vector3(-H + (cx + .5) * CW, k.h / 2, -H + (cz + .5) * CW); city.chunks.push({im, h: k.h, sphere: new THREE.Sphere(c, CW * .75 + k.h / 2 + 2)}); }
    im.castShadow = !LITE; im.receiveShadow = !LITE; im.frustumCulled = false;
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    list.forEach((p, n) => {
      const o = {k, im, n, x: p[1], z: p[2], ry: p[3], sc: p[4], s: k.s * p[4], alive: true, mov: p[5] ? {...p[5], wt: rnd(0, 3), vx: 0, vz: 0, stop: 0} : null};
      if (o.mov && o.mov.t === 'drive') { o.mov.to = nextCell(o.mov.cell, o.mov.from); placeCar(o); }
      setInst(o); city.objs.push(o); if (o.mov) city.movers.push(o); else hashAdd(o);
    });
    world.add(im); city.meshes.push(im);
  });
  city.landmarks = city.objs.filter(o => o.k.landmark); city.gone = []; city.pops = [];
  city.cars = city.movers.filter(o => o.mov.t === 'drive'); city.cars.forEach((o, k) => { o.uid = k; });
  const grp = new Map(); city.movers.forEach(o => { if (o.mov.t !== 'walk') return; const k = o.mov.x0 + ',' + o.mov.z0; (grp.get(k) || grp.set(k, []).get(k)).push(o); o.mov.grp = grp.get(k); });
  city.ground = makeGround(lay); world.add(city.ground);
}
function setInst(o) { _m4.compose(_v.set(o.x, o.y || 0, o.z), _q.setFromEuler(_e.set(o.tilt || 0, o.ry, 0)), _s3.set(o.sc, o.sc, o.sc)); o.im.setMatrixAt(o.n, _m4); o.im.instanceMatrix.needsUpdate = true; }
function hideInst(o) { _m4.makeScale(0, 0, 0); o.im.setMatrixAt(o.n, _m4); o.im.instanceMatrix.needsUpdate = true; }
const UP = new THREE.Vector3(0, 1, 0);

/* traffic on the street cells: each car crosses a cell from the edge it came in by to the edge it leaves by,
   along a curve through the cell centre (so it turns smoothly), keeping to the right-hand lane */
function nextCell(cell, from) {
  const nb = N4(cell).filter(j => city.lay.road[j]), opts = nb.filter(j => j !== from);
  return opts.length ? pick(opts) : from;
}
const UT_IN = .8, UT_R = 1.05, UT_ARC = Math.PI * Math.sqrt((.66 * .66 + UT_R * UT_R) / 2), UT_LEN = 2 * UT_IN + UT_ARC;
function placeCar(o) {
  const m = o.mov, c = m.cell, cx = cellX(c % NC), cz = cellX(c / NC | 0);
  const ex = cellX(m.from % NC), ez = cellX(m.from / NC | 0), tx = cellX(m.to % NC), tz = cellX(m.to / NC | 0);
  const Ex = (cx + ex) / 2, Ez = (cz + ez) / 2, Xx = (cx + tx) / 2, Xz = (cz + tz) / 2, u = m.u, a = (1 - u) * (1 - u), b = 2 * u * (1 - u), d = u * u;
  let px = a * Ex + b * cx + d * Xx, pz = a * Ez + b * cz + d * Xz;
  let fx = 2 * (1 - u) * (cx - Ex) + 2 * u * (Xx - cx), fz = 2 * (1 - u) * (cz - Ez) + 2 * u * (Xz - cz);
  if (m.from === m.to) {   // dead end: drive in, swing round in a U-turn across to the other lane, drive back out
    let ix = cx - Ex, iz = cz - Ez; const il = Math.hypot(ix, iz) || 1; ix /= il; iz /= il; const nx = -iz, nz = ix;
    const t = u * UT_LEN; let a, l; // a: distance in from the cell edge, l: sideways (+ your lane, - the other)
    if (t < UT_IN) { a = t; l = .66; fx = ix; fz = iz; }
    else if (t < UT_IN + UT_ARC) { const th = (t - UT_IN) / UT_ARC * Math.PI; a = UT_IN + UT_R * Math.sin(th); l = .66 * Math.cos(th); fx = ix * UT_R * Math.cos(th) - nx * .66 * Math.sin(th); fz = iz * UT_R * Math.cos(th) - nz * .66 * Math.sin(th); }
    else { a = UT_IN - (t - UT_IN - UT_ARC); l = -.66; fx = -ix; fz = -iz; }
    const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
    o.x = Ex + ix * a + nx * l; o.z = Ez + iz * a + nz * l; o.ry = Math.atan2(-fz, fx); m.fx = fx; m.fz = fz; return;
  }
  const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
  const ln = m.lane ?? .66;   // which lane: + your own, - the other (only overtakers ever leave theirs)
  o.x = px - fz * ln; o.z = pz + fx * ln; o.ry = Math.atan2(-fz, fx); m.fx = fx; m.fz = fz;
}

/* ground: real flat geometry (crisp at any size). Kerb, sidewalk and asphalt are drawn per street cell as a rounded
   square plus an arm towards each joining street, MoMo City chapter 1 style, so corners come out rounded */
const PLANE = new THREE.PlaneGeometry(1, 1), DISC = new THREE.CircleGeometry(1, 28);
const RSQ = {};
function rsqGeo(w, r) { const k = w + '|' + r; if (RSQ[k]) return RSQ[k]; const s = new THREE.Shape(), h = w / 2; s.moveTo(-h + r, -h); s.lineTo(h - r, -h); s.quadraticCurveTo(h, -h, h, -h + r); s.lineTo(h, h - r); s.quadraticCurveTo(h, h, h - r, h); s.lineTo(-h + r, h); s.quadraticCurveTo(-h, h, -h, h - r); s.lineTo(-h, -h + r); s.quadraticCurveTo(-h, -h, -h + r, -h); return RSQ[k] = new THREE.ShapeGeometry(s, 4); }
const flat = (x, z, w, d, y, c, a = 0) => part(PLANE, c, [x, y, z], [-Math.PI / 2, 0, a], [w, d, 1]);
const disc = (x, z, rx, rz, y, c, a = 0) => part(DISC, c, [x, y, z], [-Math.PI / 2, 0, a], [rx, rz, 1]);
const rsq = (x, z, w, r, y, c) => part(rsqGeo(w, r), c, [x, y, z], [-Math.PI / 2, 0, 0], [1, 1, 1]);
function makeGround(lay) {
  const {road, zone, blocks} = lay, parts = [], Y0 = .01, Y1 = .03, Y2 = .05, Y3 = .07, Y4 = .09, Y5 = .11;
  const isR = (r, c) => inG(r, c) && road[cid(r, c)] === 1;
  for (let i = 0; i < NC * NC; i++) if (!road[i]) parts.push(flat(cellX(i % NC), cellX(i / NC | 0), S + .02, S + .02, Y0, ZONE_FILL[zone[i]] || ZONE_FILL.yard));
  const shape = (r, c, w, rad, y, col) => {
    const x = cellX(c), z = cellX(r); parts.push(rsq(x, z, w, rad, y, col));
    D4.forEach(([a, b]) => { if (!isR(r + a, c + b)) return; parts.push(flat(x + b * S / 4, z + a * S / 4, b ? S / 2 : w, a ? S / 2 : w, y, col)); });
  };
  for (let i = 0; i < NC * NC; i++) if (road[i]) { const r = i / NC | 0, c = i % NC; shape(r, c, KBW, .7, Y1, '#bdb6a6'); shape(r, c, SWW, .62, Y2, '#e0dbcd'); shape(r, c, ASW, .06, Y3, '#6f7585'); }
  // kerb stones: a low raised strip all along the edge of the tarmac (each arm's two sides, and each side with no arm)
  const KH = .14, KW = .16, kerb = (x, z, w, d) => parts.push(part(PRIM.box, '#d9d3c4', [x, KH / 2, z], [0, 0, 0], [w, KH, d]));
  for (let i = 0; i < NC * NC; i++) {
    if (!road[i]) continue;
    const r = i / NC | 0, c = i % NC, x = cellX(c), z = cellX(r), A = ASW / 2, E = S / 2, inBlockCorner = (a, b) => isR(r + a, c) && isR(r, c + b) && isR(r + a, c + b);
    D4.forEach(([a, b]) => {
      if (isR(r + a, c + b)) { // the arm's two sides, from the centre square out to the cell edge
        for (const s2 of [-1, 1]) { if (inBlockCorner(a || s2, b || s2)) continue; const m = (A + E) / 2, L2 = E - A; kerb(x + (b ? b * m : s2 * (A + KW / 2)), z + (a ? a * m : s2 * (A + KW / 2)), b ? L2 : KW, a ? L2 : KW); }
      } else kerb(x + b * (A + KW / 2), z + a * (A + KW / 2), b ? KW : 2 * A + 2 * KW, a ? KW : 2 * A + 2 * KW);
    });
  }
  // roundabout islands where a 2x2 of street meets
  blocks.forEach(([r, c]) => { const x = cellX(c) + S / 2, z = cellX(r) + S / 2; parts.push(rsq(x, z, 1.7, .5, Y4, '#bdb6a6'), rsq(x, z, 1.55, .45, Y4 + .01, '#e0dbcd'), rsq(x, z, 1.2, .35, Y5, '#79b63c')); });
  // markings, MoMo City style: dashed centre lines on plain streets; one zebra crossing on each arm leaving a junction
  // (two junctions side by side share a single crossing on the edge between them); round a 2x2 roundabout, a dashed
  // lane ring about its island, and crossings on the roads leading out of it
  const blockOf = new Int32Array(NC * NC).fill(-1);
  blocks.forEach(([br, bc], k) => { for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [1, 1]]) blockOf[cid(br + dr, bc + dc)] = k; });
  const deg = i => { const r = i / NC | 0, c = i % NC; return D4.filter(([a, b]) => isR(r + a, c + b)).length; };
  const isJ = i => blockOf[i] >= 0 || deg(i) >= 3;
  const zebra = (x, z, a, b, at) => { for (let q = 0; q < 5; q++) { const o = -1 + q * .5; parts.push(flat(x + (b ? b * at : o), z + (a ? a * at : o), b ? .5 : .24, a ? .5 : .24, Y4, '#ffffff')); } };
  for (let i = 0; i < NC * NC; i++) {
    if (!road[i]) continue;
    const r = i / NC | 0, c = i % NC, x = cellX(c), z = cellX(r);
    D4.forEach(([a, b]) => {
      if (!isR(r + a, c + b)) return; const j = cid(r + a, c + b);
      if (!isJ(i)) { for (const t of [.55, 1.55]) parts.push(flat(x + b * t, z + a * t, b ? .6 : .12, a ? .6 : .12, Y4, '#ffffff')); return; }   // a plain street: centre dashes
      if (!isJ(j)) zebra(x, z, a, b, 1.65);                                                    // leaving the junction onto a plain street
      else if (blockOf[i] >= 0 && blockOf[i] === blockOf[j]) return;                           // inside a roundabout: the ring below
      else if (i < j) zebra(x, z, a, b, 2);                                                    // junction next to junction: one crossing, on the shared edge
    });
  }
  // round each roundabout island (MoMo City chapter 1): a crossing from the island out to the pavement in the middle of
  // each side, and the lane line round the island as L-shaped corners. Measured so nothing touches:
  // island kerb to 0.85, lane line on the street centres at 2, tarmac edge at 3.3
  blocks.forEach(([r, c]) => {
    const cx = cellX(c) + S / 2, cz = cellX(r) + S / 2, h = S / 2, W = '#ffffff';
    for (const s2 of [-1, 1]) {
      for (let k = 0; k < 8; k++) { const t = s2 * (1.08 + k * .3);                                     // the four crossings: island -> pavement
        parts.push(flat(cx, cz + t, .44, .13, Y4, W), flat(cx + t, cz, .13, .44, Y4, W)); }
    }
    // the lane L only where a corner just bends round (its street links to nothing but its two neighbours in the roundabout);
    // a corner that is also a junction with streets leading away gets no lane line, as on a real crossroads
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      if (deg(cid(r + (sz > 0 ? 1 : 0), c + (sx > 0 ? 1 : 0))) !== 2) continue;
      for (const m of [1.55, .9]) parts.push(flat(cx + sx * m, cz + sz * h, .4, .12, Y4, W), flat(cx + sx * h, cz + sz * m, .12, .4, Y4, W));
    }
  });
  // ponds, and the plazas round MoMo and Primary
  (city.ponds || []).forEach(([x, z]) => parts.push(disc(x, z, 1.55, 1.25, Y1, '#c8c2b4', .3), disc(x, z, 1.4, 1.1, Y2, '#5fa8d0', .3), disc(x, z, 1.2, .9, Y3, '#7cc3e8', .3)));
  const mc = cellX(lay.M0) + S / 2; parts.push(disc(mc, mc, 3.9, 3.9, Y1, '#ffffff'), disc(mc, mc, 3.7, 3.7, Y2, '#ffd0e3'));
  (city.plazas || []).forEach(cells => { const i = cells[0], x = cellX(i % NC) + S / 2, z = cellX(i / NC | 0) + S / 2; parts.push(rsq(x, z, 7.4, 1.2, Y1, '#f3e9da'), rsq(x, z, 6, 1, Y2, '#ffe3ef')); });
  const ground = new THREE.Mesh(merge(parts), LITE ? MAT : GROUND_MAT); ground.receiveShadow = !LITE;
  // the city stands on a thick slab of earth, like a diorama on a table
  const slab = new THREE.Mesh(rboxGeo(L + .8, 2.4, L + .8, 1.2).clone(), MAT);
  { const g = slab.geometry, pos = g.attributes.position, nor = (g.computeVertexNormals(), g.attributes.normal), col = new Float32Array(pos.count * 3), cT = lin('#7cb455'), cS = lin('#a07a56'), cG = lin('#6aa346');
    for (let k = 0; k < pos.count; k++) { const y = pos.getY(k), cc = nor.getY(k) > .55 ? cT : y > .9 ? cG : cS; col[k * 3] = cc.r; col[k * 3 + 1] = cc.g; col[k * 3 + 2] = cc.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); }
  slab.position.y = -1.2; slab.receiveShadow = !LITE;
  const grp = new THREE.Group(); grp.add(ground, slab); return grp;
}

/* ---------------- scenery outside the city: built once, never edible ----------------
   North: wooded hills under MoMo City's pointed grey peaks with snow caps. West: rice terraces. South: flower meadows.
   East: a lake with sandy shores, peaks behind it. The land sits a little below the city slab, so the city reads as a diorama. */
const smooth = (x, a, b) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const noise2 = (x, z) => (Math.sin(x * .11) + Math.sin(z * .13 + 1.7) + Math.sin((x + z) * .07 + .5) + Math.sin((x - z) * .19) * .6) / 3.6;
const IN = H + 2, LAKE = {x: H + 2 + 26, a: 22, b: H * .8}, LAND_Y = -1.4;                                       // where the land starts to rise
function landAt(x, z) {
  const dd = Math.max(Math.abs(x), Math.abs(z)) - IN, len = Math.hypot(x, z) || 1, ux = x / len, uz = z / len;
  if (dd <= 0) return {h: -.04, w: [0, 0, 0, 0], dd};
  const n = noise2(x, z), n2 = noise2(z * 1.7 + 40, x * 1.7 - 20);
  const wN = Math.max(0, -uz) ** 2, wS = Math.max(0, uz) ** 2, wE = Math.max(0, ux) ** 2, wW = Math.max(0, -ux) ** 2, tot = wN + wS + wE + wW;
  const hN = smooth(dd, 1, 30) * (7 + 4 * n) + smooth(dd, 0, 6) * 1;
  const hW = Math.floor((smooth(dd, 1, 35) * (12 + 5 * n)) / 1.6) * 1.6;          // terraces: the height comes in steps
  const hS = smooth(dd, 1, 30) * (4 + 4 * n) + smooth(dd, 45, 100) * 16;
  const lk = ((x - LAKE.x) / LAKE.a) ** 2 + (z / LAKE.b) ** 2 + n2 * .25;          // an egg-shaped lake with a wobbly shore
  const hE = lk < 1 ? -.2 - 1.4 * smooth(1 - lk, 0, .12) : .35 * smooth(dd, 0, 4) + smooth(lk, 1.3, 3) * (smooth(dd, 45, 85) * (18 + 10 * n) + Math.max(0, n2) * 2);
  return {h: (hN * wN + hS * wS + hE * wE + hW * wW) / tot, w: [wN / tot, wS / tot, wE / tot, wW / tot], dd, n, n2, lk};
}
const sceneryParts = []; let TERR = null;   // the countryside mesh (its self-shadowing is switched off for the far end shot)
function makeScenery() {
  const grp = new THREE.Group(), R = IN + (LITE ? 95 : 150), cell = LITE ? 6 : 3.6, seg = Math.ceil(R * 2 / cell), c0 = -R;
  // height grid
  const hs = new Float32Array((seg + 1) * (seg + 1));
  for (let j = 0; j <= seg; j++) for (let i = 0; i <= seg; i++) hs[j * (seg + 1) + i] = landAt(c0 + i * cell, c0 + j * cell).h;
  const pos = [], col = [], c = new THREE.Color();
  const face = (ax, az, bx, bz, cx, cz, ha, hb, hc) => {
    const mx = (ax + bx + cx) / 3, mz = (az + bz + cz) / 3, L0 = landAt(mx, mz), h = (ha + hb + hc) / 3, steep = Math.max(ha, hb, hc) - Math.min(ha, hb, hc);
    const [wN, wS, wE, wW] = L0.w, r = Math.random();
    if (h < -.6) c.set('#5fa8d0');
    else if (wE > .4 && L0.lk < 1.3 && h < 1) c.set(r < .5 ? '#f1e3c4' : '#eadbb8');                // sandy shore
    else if (h > 22 + L0.n * 4) c.set('#ffffff');                                                 // snow
    else if (wW > .55 && h > .5 && h < 15) c.set(steep > 1.2 ? '#7fb352' : Math.round(h / 1.6) % 2 ? '#c8e47c' : '#8fd05e'); // rice terraces: ripe and young rice in steps
    else if (h > 12 || steep > 4) c.set(r < .5 ? '#a49a90' : '#958b80');                          // rock
    else c.set(r < .33 ? '#86bd5c' : r < .66 ? '#7cb455' : '#90c464');
    c.convertSRGBToLinear(); pos.push(ax, ha, az, bx, hb, bz, cx, hc, cz);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  };
  for (let j = 0; j < seg; j++) for (let i = 0; i < seg; i++) {
    const x0 = c0 + i * cell, z0 = c0 + j * cell, x1 = x0 + cell, z1 = z0 + cell;
    if (Math.max(Math.abs(x0), Math.abs(x1)) < H - 1 && Math.max(Math.abs(z0), Math.abs(z1)) < H - 1) continue; // under the city
    const h00 = hs[j * (seg + 1) + i], h10 = hs[j * (seg + 1) + i + 1], h01 = hs[(j + 1) * (seg + 1) + i], h11 = hs[(j + 1) * (seg + 1) + i + 1];
    face(x0, z0, x0, z1, x1, z0, h00, h01, h10); face(x1, z0, x0, z1, x1, z1, h10, h01, h11);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals();
  { const terr = new THREE.Mesh(g, LITE ? MAT : GROUND_MAT); terr.receiveShadow = !LITE; grp.add(terr); TERR = terr; }
  // the lake's surface and a far ground plane under everything
  const water = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshLambertMaterial({color: lin('#7cc3e8')}));
  water.rotation.x = -Math.PI / 2; water.scale.set(LAKE.a * 1.5, LAKE.b * 1.5, 1); water.position.set(LAKE.x, -.35, 0); grp.add(water);
  const far = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), new THREE.MeshLambertMaterial({color: lin('#7cb455')}));
  far.rotation.x = -Math.PI / 2; far.position.y = -2; grp.add(far);
  // trees, bushes and rocks on the land, merged into one mesh
  const parts = [], place = (geo, x, y, z, sc, ry) => { const p = geo.clone(); _m4.compose(_v.set(x, y, z), _q.setFromAxisAngle(UP, ry), _s3.set(sc, sc, sc)); p.applyMatrix4(_m4); Object.keys(p.attributes).forEach(k => { if (k !== 'position' && k !== 'color') p.deleteAttribute(k); }); parts.push(p); };
  const rock = merge([Sp(1, .7, 1.1, 0, .3, 0, '#a49a90', true), Sp(.6, .5, .6, .8, .2, .3, '#958b80', true)]);
  const boat = merge([Bx(1.6, .3, .6, 0, .15, 0, '#c98b5a'), Bx(.08, 1.2, .08, 0, .8, 0, '#9a6a44'), Bx(.05, .9, .7, .1, .85, 0, '#ffffff', 0, 0, .1)]);
  let placed = 0, tries = 0; const want = LITE ? 110 : 520;
  while (placed < want && tries++ < want * 8) {
    // most trees close to town, where you actually see them
    const a = rnd(0, Math.PI * 2), ca = Math.cos(a), sa = Math.sin(a), m = Math.max(Math.abs(ca), Math.abs(sa)), rr = IN + 1 + Math.pow(Math.random(), 1.7) * (R - IN - 10);
    const x = ca / m * rr + rnd(-3, 3), z = sa / m * rr + rnd(-3, 3), L0 = landAt(x, z);
    if (L0.dd < 1.5 || L0.h < .05) continue;
    const [wN, wS, wE, wW] = L0.w, h = L0.h;
    if (wW > .6 && Math.random() < .85) continue;            // keep the terraces open
    if (h > 14) { if (Math.random() < .15) { place(rock, x, h - .2, z, rnd(1.5, 3.5), rnd(0, 6)); placed++; } continue; }
    const sc = rnd(1.4, 2.6) + Math.min(2.5, L0.dd / 40);
    if (h > 6 || wN > .5) place(Math.random() < .5 ? KINDS.pine.geo : KINDS.pine2.geo, x, h - .1, z, sc, rnd(0, 6));
    else if (Math.random() < .22) place(KINDS.bush.geo, x, h - .05, z, sc * .9, rnd(0, 6));
    else if (Math.random() < .1) place(rock, x, h - .1, z, rnd(.6, 1.4), rnd(0, 6));
    else place(KINDS.tree.geo, x, h - .1, z, sc, rnd(0, 6));
    placed++;
  }
  // a thick belt of woods right outside town, the part players actually roll past
  for (let k = 0; k < (LITE ? 90 : 320); k++) {
    const a = rnd(0, Math.PI * 2), ca = Math.cos(a), sa = Math.sin(a), m = Math.max(Math.abs(ca), Math.abs(sa)), rr = IN + .8 + Math.pow(Math.random(), 1.4) * 16;
    const x = ca / m * rr, z = sa / m * rr, L0 = landAt(x, z);
    if (L0.h < .05 || (L0.w[3] > .6 && Math.random() < .7) || (L0.w[2] > .5 && L0.lk < 1.6)) continue;
    const sc = rnd(1.3, 2.4), r = Math.random();
    place(r < .45 ? KINDS.pine.geo : r < .85 ? KINDS.tree.geo : KINDS.bush.geo, x, L0.h - .1, z, sc, rnd(0, 6));
  }
  // flower patches and little bush clumps in the meadows near town
  for (let k = 0; k < (LITE ? 10 : 44); k++) {
    const a = rnd(0, Math.PI * 2), ca = Math.cos(a), sa = Math.sin(a), m = Math.max(Math.abs(ca), Math.abs(sa)), rr = IN + rnd(1.5, 26), cx = ca / m * rr, cz = sa / m * rr, L0 = landAt(cx, cz);
    if (L0.h < .05 || L0.h > 6 || L0.w[3] > .6) continue;
    const kd = KINDS[pick(['flowerY', 'flowerY', 'bush'])];
    for (let q = 0; q < 16; q++) { const x = cx + rnd(-3, 3), z = cz + rnd(-3, 3), h = landAt(x, z).h; if (h > .05) place(kd.geo, x, h - .05, z, kd.id === 'bush' ? rnd(1, 1.6) : rnd(3, 4.5), rnd(0, 6)); }
  }
  for (let k = 0; k < 6; k++) { const z = rnd(-LAKE.b * .7, LAKE.b * .7), x = LAKE.x + rnd(-LAKE.a * .6, LAKE.a * .6); if (landAt(x, z).h < -1) place(boat, x, -.35, z, 1.4, rnd(0, 6)); }

  // MoMo City's mountains: a base ring, a ridge ring, a shoulder ring and a blunt apex; the snowy ones get a zig-zag snow line
  const seeded = n => { let v = n * 9301 + 49297; return () => { v = (v * 9301 + 49297) % 233280; return v / 233280; }; };
  const peak = (seed, seg, snow, x, y, z, Rr, Hh, rot, rockC) => {
    const Rn = seeded(seed), V = (a, b, c2) => new THREE.Vector3(a, b, c2), Pp = [], Q = [], T = [], off = Rn() * 6, pos2 = [], cols = [];
    for (let k = 0; k < seg; k++) {
      const a = off + (k + (Rn() - .5) * .25) / seg * Math.PI * 2, r = .92 + Rn() * .14; Pp.push(V(Math.cos(a) * r, 0, Math.sin(a) * r));
      const a2 = a + (Rn() - .5) * .18, r2 = r * (.6 + Rn() * .07); Q.push(V(Math.cos(a2) * r2, .44 + Rn() * .06, Math.sin(a2) * r2));
      const a3 = a2 + (Rn() - .5) * .15, r3 = r * (.27 + Rn() * .05); T.push(V(Math.cos(a3) * r3, .8 + Rn() * .05, Math.sin(a3) * r3));
    }
    const A = V((Rn() - .5) * .06, 1, (Rn() - .5) * .06), cR = lin(rockC), cS = lin('#ffffff');
    const tri = (cc, a, b, c3) => { const nn = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c3, a)), m = V((a.x + b.x + c3.x) / 3, 0, (a.z + b.z + c3.z) / 3); (nn.dot(m) < 0 ? [a, c3, b] : [a, b, c3]).forEach(v => { pos2.push(v.x, v.y, v.z); cols.push(cc.r, cc.g, cc.b); }); };
    for (let k = 0; k < seg; k++) {
      const k2 = (k + 1) % seg; tri(cR, Pp[k], Pp[k2], Q[k2]); tri(cR, Pp[k], Q[k2], Q[k]);
      if (snow) { const S1 = Q[k].clone().lerp(T[k], .45), S2 = Q[k2].clone().lerp(T[k2], .45), Mm = Q[k].clone().lerp(Q[k2], .5).lerp(T[k].clone().lerp(T[k2], .5), .12); tri(cR, Q[k], Q[k2], Mm); tri(cR, Q[k], Mm, S1); tri(cR, Q[k2], S2, Mm); tri(cS, S1, Mm, T[k]); tri(cS, Mm, S2, T[k2]); tri(cS, Mm, T[k2], T[k]); }
      else { tri(cR, Q[k], Q[k2], T[k2]); tri(cR, Q[k], T[k2], T[k]); }
      tri(snow ? cS : cR, T[k], T[k2], A);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos2, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    _m4.compose(_v.set(x, y, z), _q.setFromAxisAngle(UP, rot), _s3.set(Rr, Hh, Rr)); g.applyMatrix4(_m4); parts.push(g);
  };
  const ROCK = ['#8a94a8', '#949eb1', '#808b9f', '#9099ab'];
  // [x, z, radius, height, rock colour, snow]: a staggered range in the north, peaks behind the lake, a few on the far sides
  const MOUNTS = [[-70, -IN - 30, 17, 26, 0, 0], [-34, -IN - 52, 26, 44, 2, 1], [-4, -IN - 26, 15, 22, 1, 0], [30, -IN - 46, 24, 40, 3, 1], [64, -IN - 28, 16, 25, 0, 0], [100, -IN - 50, 22, 34, 2, 1], [-104, -IN - 44, 20, 30, 1, 1],
    [IN + 66, -36, 17, 26, 0, 0], [IN + 78, 14, 22, 36, 2, 1], [IN + 60, 56, 14, 20, 3, 0], [-IN - 46, 72, 15, 22, 3, 0], [-IN - 64, -24, 18, 28, 0, 1], [40, IN + 70, 16, 22, 1, 0]];
  MOUNTS.forEach(([x, z, Rr, Hh, v, snow], k) => {
    const y = landAt(x, z).h - .6, Rn = seeded(k + 40);
    peak(v * 7 + 3 + k, 7, !!snow, x, y, z, Rr, Hh, k * 1.3, ROCK[v]);
    for (let j = 0; j < 1 + (Rn() < .5); j++) { const a = Rn() * 6.28, d = Rr * (.5 + Rn() * .15); peak(k * 5 + j + 11, 6, false, x + Math.cos(a) * d, y, z + Math.sin(a) * d, Rr * (.45 + Rn() * .12), Hh * (.42 + Rn() * .12), Rn() * 6, ROCK[(v + 1 + j) % 4]); }
    for (let q = 0; q < (LITE ? 5 : 22); q++) { const a = Rn() * 6.28, d = Rr * (1 + Rn() * .45), px = x + Math.cos(a) * d, pz = z + Math.sin(a) * d, L0 = landAt(px, pz); if (L0.h > -.1) place(Rn() < .5 ? KINDS.pine.geo : KINDS.pine2.geo, px, L0.h - .1, pz, rnd(2.2, 3.4), Rn() * 6); }
  });
  // split the trees and rocks into 8 slices round the city, so slices out of view are skipped
  const slices = Array.from({length: 8}, () => []);
  parts.forEach(p => { p.computeBoundingBox(); const c = p.boundingBox.getCenter(new THREE.Vector3()); slices[Math.floor(((Math.atan2(c.z, c.x) + Math.PI) / (Math.PI * 2)) * 8) % 8].push(p); });
  slices.forEach(list => { if (!list.length) return; const m = new THREE.Mesh(merge(list), MAT); m.geometry.computeBoundingSphere(); m.userData.sphere = m.geometry.boundingSphere.clone(); m.userData.sphere.center.y += LAND_Y; m.frustumCulled = false; sceneryParts.push(m); grp.add(m); });
  rock.dispose(); boat.dispose();
  grp.position.y = LAND_Y; return grp;
}
scene.add(makeScenery());

/* ---------------- rolling balls: the player and the rival Caches share one model ---------------- */
const UPV = new THREE.Vector3(0, 1, 0), BALLGEO = new THREE.IcosahedronGeometry(1, 2);
const RIVALS = [['Cache Xanh', '#32beff', '#1f97cf'], ['Cache Vàng', '#ffb52e', '#e0921a'], ['Cache Tím', '#8f7cf5', '#6a58d6'], ['Cache Lá', '#2fb874', '#1f8f57']];
// each rival keeps to a size band relative to you, all game long: two are usually prey, one is about your size,
// one is the bully. They still grow by eating, but no faster than their band, and when food runs out they are
// topped up slowly towards it, so late in the game there is always something to hunt and something to dodge
const RIVAL_BAND = [.6, .75, 1.55, 1.85];   // two to hunt; Cache Tím bites, Cache Lá is big enough to swallow you
// Tím and Lá stay above you early, but their ceiling sinks as you grow: from ~24 m a good player can eat every cache
const LA_MAX = 28 / 5;   // Lá tops out at 28 m: you need 35 m (rank S) to eat it
const bandOf = k => k < 2 || k === 3 ? RIVAL_BAND[k] : RIVAL_BAND[k] + (.7 - RIVAL_BAND[k]) * Math.min(1, Math.max(0, k === 2 ? (B.rT * 5 - 14) / 12 : 0));   // Tím keeps up till ~14 m, then fades: eatable from ~20 m
// what happens when a rival and you touch, by how big it is next to you
const BITE_Q = 1.25, SWALLOW_Q = 1.6, GRACE = 10;   // no swallowing in the first 10 seconds
const canSwallow = rv => rv.r / B.r >= SWALLOW_Q;   // big enough to swallow you whole (Tím too, though it mostly just teases)
const relOf = rv => { const q = rv.r / B.r; return q <= EAT ? 'prey' : q < BITE_Q ? 'even' : q < SWALLOW_Q || rv.pers === 'tease' ? 'bite' : 'eat'; };   // Tím only teases: bites, never swallows
function makeBall(color, dark) {
  const ballG = new THREE.Group(), rollG = new THREE.Group(); ballG.add(rollG); world.add(ballG);
  // a faceted sphere with a few white "data dots" so the rolling reads even before anything sticks
  const dots = [[0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]].map(([x, y, z]) => Sp(.2, .2, .2, x * .9, y * .9, z * .9, '#ffffff', true));
  const mat = stdMat({vertexColors: true, emissive: new THREE.Color('#000000')});
  const core = new THREE.Mesh(merge([part(BALLGEO, color, [0, 0, 0], [0, 0, 0], [1, 1, 1]), ...dots]), mat); core.castShadow = !LITE; rollG.add(core);
  const blob = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({color: lin('#2b2438'), transparent: true, opacity: .2, depthWrite: false}));
  blob.rotation.x = -Math.PI / 2; blob.visible = LITE; world.add(blob); // only without real shadows
  return {ballG, rollG, core, mat, blob, color, dark, x: 0, z: 0, vx: 0, vz: 0, r: R0, rT: R0, items: [], tweens: [], eaten: 0, cats: {}, biggest: null, tier: 0, inv: 0, dash: 0, alive: true};
}
function removeBall(e) { if (e.tag) e.tag.remove(); world.remove(e.ballG); world.remove(e.blob); e.mat.dispose(); e.core.geometry.dispose(); }
let B = null, rivals = [];
function resetBalls() {
  if (B) removeBall(B); rivals.forEach(removeBall); rivals = [];
  B = makeBall(P.pink, P.momo); B.isPlayer = true;
  B.x = city.start[0]; B.z = city.start[1]; B.lastDrop = 0; B.bumpTip = false; B.combo = 0; B.comboT = 0; B.fever = 0; B.dashCd = 0;
  // four rivals start in other parts of town, some smaller and some bigger than you
  const sizes = [.22, .26, .42, .58], taken = [city.start];   // two you can soon eat, one biter, one that could swallow you
  RIVALS.forEach((rv, k) => {
    // Cache Tím starts a short way from you and comes looking after a few seconds, so there is a chase early on
    const [x, z] = k === 2 ? roadNear(city.start, 9, 15) : roadSpot(taken, k ? 22 : 14); taken.push([x, z]);
    const e = spawnRival(k, x, z, sizes[k]); if (k === 2) e.tired = 4;   // Tím comes out to play early
  });
  G.camD = camDist(); G.moved = 0; G.respawn = [];
}
function spawnRival(k, x, z, r) {
  const [name, col, dark] = RIVALS[k], e = makeBall(col, dark);
  e.name = name; e.k = k; e.x = x; e.z = z; e.r = e.rT = e.r0 = r; e.think = 0; e.goal = null; e.tired = 0; e.stuck = 0;
  e.pers = ['chill', 'chill', 'tease', 'glutton'][k]; e.hunter = e.pers === 'tease'; e.bitesLeft = bitesFor(e); e.chaseT = 0; e.seekT = 0;
  // a little load already stuck on, sized to the ball, so it looks like it has been busy
  const load = KIND_LIST.filter(kd => kd.s <= r * .55 && kd.s >= r * .12 && !['primary', 'momo'].includes(kd.id));
  for (let n = 0; n < 9 && load.length; n++) { const kd = pick(load), m = new THREE.Mesh(kd.geo, MAT); _d.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize().multiplyScalar(r * .8); m.position.copy(_d); m.rotation.set(rnd(0, 6), rnd(0, 6), rnd(0, 6)); e.rollG.add(m); e.items.push({m, s: kd.s, label: kd.label, cat: kd.cat, h: kd.h}); }
  e.tag = document.createElement('div'); e.tag.className = 'rtag'; e.tag.style.setProperty('--c', col); $('#tags').appendChild(e.tag);
  rivals.push(e); return e;
}
const PORTRAIT = () => camera.aspect < .8, camDist = () => (4.2 + B.r * 7.4) * (PORTRAIT() ? 1.22 : 1);   // phones held upright see less to the sides: pull back a little
// a street cell at least minD from every point given (as far as can be found)
function roadNear([x0, z0], a, b) {
  const roads = [...city.lay.road.keys()].filter(i => city.lay.road[i]).map(i => [cellX(i % NC), cellX(i / NC | 0)]).filter(([x, z]) => { const d = Math.hypot(x - x0, z - z0); return d >= a && d <= b; });
  return roads.length ? pick(roads) : roadSpot([[x0, z0]], a);
}
function roadSpot(away, minD) {
  const roads = [...city.lay.road.keys()].filter(i => city.lay.road[i]); let best = null, bd = -1;
  for (let k = 0; k < 60; k++) { const i = pick(roads), x = cellX(i % NC), z = cellX(i / NC | 0), d = Math.min(...away.map(([a, b]) => Math.hypot(x - a, z - b))); if (d >= minD) return [x, z]; if (d > bd) { bd = d; best = [x, z]; } }
  return best;
}

/* ---------------- game state ---------------- */
const G = {mode: 'title', t: DUR, clock: 0, shake: 0, punch: 0, slow: 0, camYaw: Math.PI / 4, camD: 6, ended: 0, sound: store.get('sound', true), moved: 0, respawn: []};
const input = {x: 0, y: 0, active: false, keys: new Set()};

/* ---------------- sound: tiny synth, no files ---------------- */
let AC = null, lastBlip = 0;
function ac() { if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; } } if (AC.state === 'suspended') AC.resume(); return AC; }
function tone(f, dur = .09, type = 'sine', vol = .12, slide = 1.5, delay = 0) {
  if (!G.sound) return; const a = ac(); if (!a) return; const t0 = a.currentTime + delay;
  const o = a.createOscillator(), g = a.createGain(); o.type = type; o.frequency.setValueAtTime(f, t0); o.frequency.exponentialRampToValueAtTime(Math.max(40, f * slide), t0 + dur);
  g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(.0008, t0 + dur); o.connect(g).connect(a.destination); o.start(t0); o.stop(t0 + dur + .03);
}
function noise(dur = .1, vol = .1, freq = 1200, type = 'bandpass', delay = 0) {
  if (!G.sound) return; const a = ac(); if (!a) return; const t0 = a.currentTime + delay, n = Math.ceil(a.sampleRate * dur), buf = a.createBuffer(1, n, a.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain(); src.buffer = buf; f.type = type; f.frequency.value = freq; f.Q.value = .8;
  g.gain.setValueAtTime(vol, t0); g.gain.exponentialRampToValueAtTime(.0008, t0 + dur); src.connect(f).connect(g).connect(a.destination); src.start(t0); src.stop(t0 + dur + .02);
}
const sfx = {
  eat(s, combo) { const now = performance.now(); if (now - lastBlip < 50) return; lastBlip = now; const f = (1000 / (1 + s * 2.2)) * Math.pow(1.03, Math.min(combo, 24)); tone(f, .08 + s * .05, 'triangle', .1 + Math.min(.08, s * .05), 1.9); },
  bump() { tone(140, .16, 'sine', .22, .55); },
  wall(k) { tone(95, .22, 'sine', .2 + k * .1, .5); tone(620, .12, 'triangle', .05, .7, .02); },
  level() { [523, 659, 784, 1046].forEach((f, k) => tone(f, .14, 'triangle', .12, 1.02, k * .07)); },
  fever() { [392, 523, 659, 784, 1046, 1318].forEach((f, k) => tone(f, .12, 'square', .05, 1.02, k * .05)); },
  dash() { tone(300, .22, 'sawtooth', .06, 3.2); },
  chomp() { tone(220, .3, 'square', .08, .4); [880, 1175].forEach((f, k) => tone(f, .15, 'triangle', .1, 1.02, .12 + k * .08)); },
  ouch() { tone(420, .25, 'sawtooth', .07, .35); },
  // a real bite: jaws snap, a crunch, a low thud
  whoosh() { noise(1.1, .1, 500, 'lowpass'); noise(.8, .05, 1400, 'bandpass', .15); tone(196, .9, 'sine', .05, .6, .1); },
  bite() { tone(760, .05, 'square', .07, .45); noise(.14, .32, 1800, 'bandpass', .02); tone(120, .22, 'sine', .3, .45, .02); tone(420, .22, 'sawtooth', .05, .4, .09); },
  // a nip (they only grab some of your stuff): a lighter snap and a rustle
  nip() { tone(900, .04, 'square', .05, .5); noise(.09, .18, 2600, 'bandpass', .02); tone(240, .12, 'sine', .14, .6, .02); },
  // two caches knock into each other
  thud(k = 1) { tone(130, .18, 'sine', .22 + .1 * k, .45); noise(.07, .14 * k, 500, 'lowpass'); },
  // swallowed whole: a snap, then a long gulp sliding down, then a boom
  gulp() { tone(700, .06, 'square', .08, .4); noise(.18, .3, 900, 'bandpass', .03); [0, .13, .26].forEach((d, k) => tone(520 - k * 110, .16, 'sine', .2, .45, .12 + d)); tone(80, .6, 'sine', .32, .5, .5); noise(.4, .12, 300, 'lowpass', .5); },
  tick(loud) { tone(loud ? 1250 : 990, .04, 'square', loud ? .035 : .02, 1); },
  end() { [784, 659, 523, 784].forEach((f, k) => tone(f, .2, 'triangle', .12, 1, k * .11)); }
};
const buzz = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} };

/* ---------------- input ----------------
   Touch has two schemes (switch in the pause menu):
   'tap' (default): tap a spot and the ball rolls there by itself; tap on or near something edible and it locks on,
          then keeps going to the next edible thing along the way, a short chain, until you tap again
   'stick': a fixed virtual stick where the finger lands; a short push (about 14 px) already means full speed
   Both get aim assist and snappier turning. Double-tap (or the ⚡ button) dashes. Keyboard: WASD / arrows + Space */
const joy = $('#joy'), joyK = $('#joyK'), tapDot = $('#tapDot'); let jid = null, jx0 = 0, jy0 = 0, lastTap = 0, lastTapX = 0, lastTapY = 0;
let CTL = store.get('ctl', 'tap'); if (CTL !== 'stick') CTL = 'tap'; G.touch = false;
const finger = {x: 0, y: 0};
canvas.addEventListener('pointerdown', e => {
  if (G.mode !== 'play' && G.mode !== 'count') return;
  const now = performance.now();
  const dbl = now - lastTap < 300 && Math.hypot(e.clientX - lastTapX, e.clientY - lastTapY) < 60 && G.mode === 'play';
  lastTap = now; lastTapX = e.clientX; lastTapY = e.clientY;
  G.touch = e.pointerType !== 'mouse' || !DESK; input.keys.clear();
  jid = e.pointerId; jx0 = finger.x = e.clientX; jy0 = finger.y = e.clientY; input.active = true; input.x = input.y = 0;
  if (CTL === 'stick') { joy.style.left = jx0 + 'px'; joy.style.top = jy0 + 'px'; joyK.style.transform = ''; joy.hidden = false; }
  try { canvas.setPointerCapture(jid); } catch (err) {}
  if (CTL === 'tap' && G.mode === 'play' || CTL === 'tap' && G.mode === 'count') tapTarget(e.clientX, e.clientY);
  if (dbl) dash();   // after the target is set, so a double tap dashes towards it
  ac();
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId !== jid) return;
  finger.x = e.clientX; finger.y = e.clientY;
  if (CTL === 'stick') {
    let dx = e.clientX - jx0, dy = e.clientY - jy0; const d = Math.hypot(dx, dy), R = 60, full = 14;
    const kx = d > R ? dx * R / d : dx, ky = d > R ? dy * R / d : dy;   // the base stays put; the knob stops at the rim
    input.x = d < 5 ? 0 : dx / d * Math.min(1, d / full); input.y = d < 5 ? 0 : dy / d * Math.min(1, d / full);
    joyK.style.transform = `translate(${kx}px,${ky}px)`;
  } else if (Math.hypot(e.clientX - jx0, e.clientY - jy0) > 14) { tapTarget(e.clientX, e.clientY, true); jx0 = e.clientX; jy0 = e.clientY; } // dragging just moves the target
});
const endDrag = e => { if (e.pointerId !== jid) return; jid = null; input.active = false; input.x = input.y = 0; joy.hidden = true; tapDot.hidden = true; };
canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
// 'tap' scheme
const _ray = new THREE.Raycaster(), _ndc = new THREE.Vector2(), _gp = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), _hit = new THREE.Vector3();
// how many things the ball goes on to by itself after a tap: hardly any normally (you steer), loads in the frenzy
const CHAIN = 2, CHAIN_FEVER = 30, chainLen = () => B.fever > 0 ? CHAIN_FEVER : CHAIN;
const seek = {on: false, x: 0, z: 0, o: null, left: 0, slow: 0, ended: 0};
const sizeOf = o => o.s ?? o.r, edible = o => o.alive && sizeOf(o) <= B.r * EAT;
function groundAt(px, py) { _ndc.set(px / innerWidth * 2 - 1, -(py / innerHeight) * 2 + 1); _ray.setFromCamera(_ndc, camera); _gp.constant = 0; return _ray.ray.intersectPlane(_gp, _hit) ? [_hit.x, _hit.z] : null; }
function tapTarget(px, py, drag) {
  const g = groundAt(px, py); if (!g) return;
  let best = null, bd = B.r * 1.2 + 1;   // a tap close to something edible locks on to it (people, cars and rivals too)
  const near = o => { if (!edible(o) || o.skip > G.clock) return; const d = Math.hypot(o.x - g[0], o.z - g[1]) - sizeOf(o); if (d < bd) { bd = d; best = o; } };
  forNear(g[0], g[1], bd + 2, near); city.movers.forEach(near); rivals.forEach(near);
  Object.assign(seek, {on: true, x: g[0], z: g[1], o: best, left: chainLen(), slow: 0});
  if (!drag) { mark.scale.setScalar(.01); markT = 0; }
}
// the next bite: something edible nearby, ahead of where you are going, not next to a bigger rival
function nextBite() {
  const sp = Math.hypot(B.vx, B.vz), hx = sp > .3 ? B.vx / sp : 0, hz = sp > .3 ? B.vz / sp : 0, R = (B.r * 4 + 4) * (B.fever > 0 ? 1.6 : 1);
  let best = null, bs = 1e9;
  const look = o => {
    if (!edible(o) || o.skip > G.clock || sizeOf(o) < B.r * .05) return; const dx = o.x - B.x, dz = o.z - B.z, d = Math.hypot(dx, dz); if (d > R) return;
    if (rivals.some(rv => B.r <= rv.r * EAT && Math.hypot(rv.x - o.x, rv.z - o.z) < rv.r + B.r + 2)) return;
    const sc = d - (d > .01 ? (dx * hx + dz * hz) / d : 0) * R * .35 - sizeOf(o) * 2; if (sc < bs) { bs = sc; best = o; }
  };
  forNear(B.x, B.z, R, look); city.movers.forEach(look);
  return best;
}
function seekDir(dt) {
  if (CTL !== 'tap' || !seek.on) return null;
  const chain = () => { const n = seek.left-- > 0 ? nextBite() : null; seek.o = n; seek.slow = 0; if (!n) { seek.on = false; seek.ended = G.clock; } return n; };
  if (seek.o && !seek.o.alive) chain();
  if (seek.on && !seek.o && Math.hypot(seek.x - B.x, seek.z - B.z) < B.r * .5 + .25) chain();   // reached the spot: look for food around
  if (!seek.on) return [0, 0];
  // stuck against something too big for a moment? skip that target
  if (Math.hypot(B.vx, B.vz) < .5) { seek.slow += dt; if (seek.slow > .7) { if (seek.o) seek.o.skip = G.clock + 3; else seek.x = seek.z = NaN; chain(); if (!seek.on) return [0, 0]; } } else seek.slow = 0;
  const tx = seek.o ? seek.o.x : seek.x, tz = seek.o ? seek.o.z : seek.z, dx = tx - B.x, dz = tz - B.z, d = Math.hypot(dx, dz) || 1;
  return [dx / d, dz / d];
}
const seekVec = () => { if (CTL !== 'tap' || !seek.on) return null; const tx = seek.o ? seek.o.x : seek.x, tz = seek.o ? seek.o.z : seek.z, dx = tx - B.x, dz = tz - B.z, d = Math.hypot(dx, dz); return d > .01 ? [dx / d, dz / d] : null; };
// the target marker: a pink ring on the ground round the target
const mark = new THREE.Mesh(new THREE.RingGeometry(.78, 1, 36), new THREE.MeshBasicMaterial({color: lin('#f95396'), transparent: true, opacity: .9, depthWrite: false}));
mark.rotation.x = -Math.PI / 2; mark.renderOrder = 2; world.add(mark); let markT = 0;
function updateMark(dt) {
  mark.visible = CTL === 'tap' && seek.on && G.mode === 'play'; if (!mark.visible) return;
  markT += dt; const o = seek.o, r = o ? sizeOf(o) * 1.15 + .25 : .35 + B.r * .25, k = Math.min(1, markT / .15);
  mark.position.set(o ? o.x : seek.x, .14, o ? o.z : seek.z); mark.scale.setScalar(r * (k < 1 ? .4 + .6 * k : 1 + Math.sin(markT * 9) * .06));
  mark.material.color.copy(o ? lin('#f95396') : lin('#ffffff'));
}
// aim assist (touch only): bend the heading a little towards the best edible thing just ahead
function assist(wx, wz) {
  if (!G.touch || CTL !== 'stick' || (!wx && !wz)) return [wx, wz];
  const R = B.r * 3 + 2.2; let best = null, bs = 0;
  forNear(B.x, B.z, R, o => {
    if (!o.alive || o.s > B.r * EAT || o.s < B.r * .06) return; const dx = o.x - B.x, dz = o.z - B.z, d = Math.hypot(dx, dz); if (d < .01 || d > R) return;
    const c = (dx * wx + dz * wz) / d; if (c < .82) return;            // within about 35° of where you are heading
    const sc = c * (o.s + .05) / (d + .5); if (sc > bs) { bs = sc; best = [dx / d, dz / d]; }
  });
  if (!best) return [wx, wz];
  const x = wx * .7 + best[0] * .3, z = wz * .7 + best[1] * .3, m = Math.hypot(x, z) || 1; return [x / m, z / m];
}
const comboWin = () => G.touch ? 1.35 : 1.05;
addEventListener('keydown', e => { const k = e.key.toLowerCase(); if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'w', 'a', 's', 'd'].includes(k)) { input.keys.add(k); e.preventDefault(); } if (k === ' ' && G.mode === 'play') { dash(); e.preventDefault(); } });
addEventListener('keyup', e => input.keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => input.keys.clear());   // no stuck keys after switching windows
// keyboard shortcuts for testing on a computer: Enter starts or replays, P or Esc pauses and resumes
addEventListener('keydown', e => {
  if (e.repeat) return; const k = e.key.toLowerCase();
  if (k === 'enter' && !veil.hidden) { const b = $('#start') || $('#again') || $('#resume'); if (b) { e.preventDefault(); b.click(); } }
  else if (k === 'p' || k === 'escape') { if (G.mode === 'play') pause(); else if (G.mode === 'pause' && $('#resume')) $('#resume').click(); }
});
const DESK = matchMedia('(hover: hover) and (pointer: fine)').matches;
const setHint = () => { $('#hint span').textContent = DESK ? 'WASD / mũi tên để lăn · Space để lướt' : CTL === 'tap' ? 'Chạm vào chỗ muốn đến' : 'Kéo nhẹ để lăn'; };
setHint();
$('#dashBtn').addEventListener('pointerdown', e => { e.stopPropagation(); e.preventDefault(); if (G.mode === 'play') dash(); });
function readInput() {
  let x = input.x, y = input.y; const K = input.keys;
  if (K.size) { x = (K.has('arrowright') || K.has('d') ? 1 : 0) - (K.has('arrowleft') || K.has('a') ? 1 : 0); y = (K.has('arrowdown') || K.has('s') ? 1 : 0) - (K.has('arrowup') || K.has('w') ? 1 : 0); }
  const m = Math.hypot(x, y); if (m > 1) { x /= m; y /= m; }
  return [x, y];
}
const screenToWorld = (ix, iy) => { const fx = -Math.sin(G.camYaw), fz = -Math.cos(G.camYaw), rx = Math.cos(G.camYaw), rz = -Math.sin(G.camYaw); return [rx * ix + fx * -iy, rz * ix + fz * -iy]; };
function dash() {
  if (B.dashCd > 0) return;
  let [ix, iy] = readInput(), [wx, wz] = seekVec() || screenToWorld(ix, iy);
  if (!wx && !wz) { const sp = Math.hypot(B.vx, B.vz); if (sp < .2) return; wx = B.vx / sp; wz = B.vz / sp; }
  const m = Math.hypot(wx, wz); wx /= m; wz /= m;
  const kick = 7 + B.r * 5; B.vx = wx * kick; B.vz = wz * kick; B.dash = .38; B.dashCd = B.fever > 0 ? 1 : 2.4;
  sfx.dash(); buzz(15); G.punch = .12;
  const [x, y] = screenOf(B.x, B.r, B.z); for (let k = 0; k < 6; k++) sparkle(x - wx * 30, y + wz * 20, true, 40, 10);
}

/* ---------------- swallowing ---------------- */
const _w = new THREE.Vector3(), _d = new THREE.Vector3(), _iq = new THREE.Quaternion(), _wq = new THREE.Quaternion();
function stick(e, m, s, label, cat, fromWorld, worldQuat, h, big) {
  // the object goes to the spot on the ball's surface facing it, sticking out, keeping its own orientation
  _d.set(fromWorld.x - e.x, Math.max(-.6, (fromWorld.y + h * .4) - e.r) / Math.max(1, e.r), fromWorld.z - e.z);
  if (_d.lengthSq() < 1e-4) _d.set(Math.random() - .5, .3, Math.random() - .5); _d.normalize();
  _w.set(e.x, e.r, e.z).addScaledVector(_d, e.r * .74 + s * .3); _w.y -= h * .3;
  e.rollG.updateMatrixWorld(true); e.rollG.getWorldQuaternion(_iq).invert();
  const to = e.rollG.worldToLocal(_w.clone()), from = e.rollG.worldToLocal(fromWorld.clone());
  m.quaternion.copy(_iq).multiply(worldQuat); m.position.copy(from); e.rollG.add(m);
  e.tweens.push({m, from, to, t: 0, sc: m.scale.x, big});
  e.items.push({m, s, label, cat, h});
  const cap = e.isPlayer ? CAP : 12;
  if (e.items.length > cap || e.items[0].s < e.r * .08) {
    e.items.sort((a, b) => a.s - b.s);
    while (e.items.length > cap || (e.items.length && e.items[0].s < e.r * .08)) { const it = e.items.shift(); e.rollG.remove(it.m); }
  }
}
// what things say when they get rolled up: people and pets are along for the ride, and love it
const SCREAM = {'bạn đi ké': ['Cho đi ké với!', 'Wheee!', 'Lăn thôi!', 'Vui ghê!', 'Yeee!', 'Chờ tớ với!', 'Tuyệt cú mèo!', 'Đi đâu đấy?'], 'thú cưng': ['Meo~', 'Gâu gâu!', 'Meo meo~', 'Gâu!'], 'ô tô': ['Bíp bíp!', 'Ê ê!'], 'xe buýt': ['Bíp bíp!'], 'xe cộ': ['Bíp!', 'Kít!'], 'hội meme': ['Lên trend rồi!', 'Cho lên hình với!', 'Viral luôn!', 'Wheee!'], 'động vật': ['Ò ó o!', 'Ụt ịt!', 'Beee~', 'Gù gù~', 'Chiếp chiếp!']};
// growth slows down as you get big: quick and lively early on, still a race at the end
const VOICE_BY_LABEL = Object.fromEntries(Object.entries(VOICE).filter(([id]) => KINDS[id] && !id.startsWith('meme')).map(([id, v]) => [KINDS[id].label, v]));
const growK = e => GROW * Math.min(1, Math.pow(Math.max(1, e.rT), -.6));
function grow(e, s, label, cat) {
  e.eaten++; e.cats[cat] = (e.cats[cat] || 0) + 1;
  if (!e.biggest || s > e.biggest.s) e.biggest = {s, label};
  e.rT = Math.sqrt(e.rT * e.rT + growK(e) * s * s);   // everyone grows by the same rule
  if (!e.isPlayer) { e.rT = Math.min(e.rT, Math.max(e.r0 || .4, B.rT * bandOf(e.k) * 1.08)); if (e.pers === 'glutton') e.rT = Math.min(e.rT, LA_MAX); return; } // a rival never outgrows its band
  // combo: keep eating within a second; 25 in a row starts the frenzy
  B.combo = B.comboT > 0 ? B.combo + 1 : 1; B.comboT = comboWin(); B.maxCombo = Math.max(B.maxCombo || 0, B.combo); showCombo();
  if (COMBO_WORDS[B.combo]) { callout(COMBO_WORDS[B.combo][0], COMBO_WORDS[B.combo][1]); sfx.level(); }
  B.lastEat = G.clock; collect(label); missEat(label, cat); sizePop(); B.pulse = Math.min(.12, .03 + s * .08);
  if ((B.combo === FEVER_AT || (B.combo > FEVER_AT && B.combo % 50 === 0)) && B.fever <= 0) startFever();
  sfx.eat(s, B.combo);
  const scream = VOICE_BY_LABEL[label] || SCREAM[cat];
  if (label === KINDS.catQ.label) floatLabel(pick(['Mở hộp: mèo vẫn sống!', 'Mở hộp: …trống trơn?!', 'Mèo vừa sống vừa lăn!']), true, true);   // you finally opened the box
  else if (scream && Math.random() < .55) floatLabel(pick(scream), false, true);
  else if (s >= .14) floatLabel(label, s >= .55);
  if (s >= .55) { sparkleAt3D(.6 + s * .4); buzz(12); G.punch = Math.min(.3, .08 + s * .08); }
  if (s >= 2.2) bigMoment('NUỐT TRỌN ' + label.toUpperCase() + '!', s >= 3 ? 'HUYỀN THOẠI!' : 'KHỔNG LỒ!');
  let tier = B.tier; while (tier + 1 < TIERS.length && B.rT >= TIERS[tier + 1][0]) tier++;
  if (tier > B.tier) { B.tier = tier; levelUp(); }
}
function eatObj(e, o) {
  o.alive = false; hideInst(o); if (!o.k.landmark) city.gone.push(o);   // remembered, so the city can grow it back later
  const k = o.k, m = new THREE.Mesh(k.geo, MAT); m.castShadow = !LITE && e.isPlayer; m.scale.setScalar(o.sc);
  stick(e, m, o.s, k.label, k.cat, new THREE.Vector3(o.x, o.y || 0, o.z), _wq.setFromAxisAngle(UPV, o.ry).clone(), k.h * o.sc, o.s >= .5);
  grow(e, o.s, k.label, k.cat);
}
function eatDebris(e, d) {
  d.m.updateMatrixWorld(); const p = new THREE.Vector3(), q = new THREE.Quaternion(); d.m.getWorldPosition(p); d.m.getWorldQuaternion(q);
  world.remove(d.m); d.dead = true;
  stick(e, d.m, d.s, d.label, d.cat, p, q, d.h, false); e.rT = Math.sqrt(e.rT * e.rT + GROW * d.s * d.s * .5);
  if (e.isPlayer) { B.combo = B.comboT > 0 ? B.combo + 1 : 1; B.comboT = comboWin(); showCombo(); sfx.eat(d.s, B.combo); }
}
// past 10 m, crashes hurt: a share of your size is lost (shown as a red "- x m"), on top of the things that fly off
const BIG_M = 10;
function shrink(frac, why) {
  const m0 = B.rT * M_PER_R; if (m0 < BIG_M) return 0;
  const k = Math.min(1, (m0 - BIG_M) / 20), f = frac[0] + (frac[1] - frac[0]) * k;
  B.rT = Math.max(BIG_M / M_PER_R * .9, B.rT * (1 - f)); const lost = m0 - B.rT * M_PER_R;
  if (lost > .05) { floatLabel('- ' + lost.toLocaleString('vi-VN', {maximumFractionDigits: 1}) + ' m', true, false, 'loss'); G.shake = Math.max(G.shake, .25 + k * .15); G.punch = .2; }
  return lost;
}
function knockOff(e, n, toward) {
  // a hard bump shakes a few of the most recent pieces loose; they fly off and can be picked up again
  const loose = e.items.filter(it => it.s < e.r * .6).slice(-n);
  loose.forEach(it => {
    e.items.splice(e.items.indexOf(it), 1);
    const p = new THREE.Vector3(), q = new THREE.Quaternion(); it.m.getWorldPosition(p); it.m.getWorldQuaternion(q);
    e.rollG.remove(it.m); it.m.position.copy(p); it.m.quaternion.copy(q); world.add(it.m);
    const a = Math.atan2(p.z - e.z, p.x - e.x) + rnd(-.6, .6), sp = 2 + e.r;
    city.debris.push({m: it.m, s: it.s, label: it.label, cat: it.cat, h: it.h, vx: Math.cos(a) * sp, vz: Math.sin(a) * sp, vy: 3 + e.r, spin: rnd(-6, 6), landed: false, age: 0});
    e.rT = Math.sqrt(Math.max(R0 * R0, e.rT * e.rT - GROW * it.s * it.s * .5));
  });
}
function eatRival(rv) {
  // the whole rival ball sticks to you, load and all
  rv.alive = false; rv.tag.remove();
  const p = new THREE.Vector3(rv.x, rv.r * .2, rv.z), q = new THREE.Quaternion(); rv.rollG.getWorldQuaternion(q);
  world.remove(rv.ballG); world.remove(rv.blob);
  const holder = new THREE.Group(); holder.add(rv.rollG); rv.rollG.position.set(0, rv.r * .8, 0); rv.rollG.quaternion.copy(q);
  stick(B, holder, rv.r, rv.name, 'Cache đối thủ', p, new THREE.Quaternion(), rv.r * 2, 'rival');
  B.rT = Math.sqrt(B.rT * B.rT + growK(B) * rv.r * rv.r * 1.6);
  grow(B, rv.r * .2, rv.name, 'Cache đối thủ'); B.eaten += rv.eaten;
  rivals = rivals.filter(x => x !== rv);
  G.respawn.push({k: rv.k, t: 7}); G.rivalsEaten = (G.rivalsEaten || 0) + 1;
  knockout(rv);
}
/* eating a rival gets its own moment: a comic K.O. burst in its colour, a flash, a shockwave and a long slow-mo */
const fx = [];
function shockwave(x, z, color, r) {
  const m = new THREE.Mesh(new THREE.RingGeometry(.8, 1, 40), new THREE.MeshBasicMaterial({color: lin(color), transparent: true, depthWrite: false}));
  m.rotation.x = -Math.PI / 2; m.position.set(x, .12, z); world.add(m); fx.push({m, t: 0, r});
}
/* the edge of the city: rolling into it lights up a see-through pink wall with a ripple where you hit, a thud and a shake */
const WALL_GEO = new THREE.PlaneGeometry(1, 1), RIP_GEO = new THREE.RingGeometry(.86, 1, 40);
const wallFx = []; let wallT = 0, wallTip = false;
function hitWall(axis, sg, vn) {
  const now = performance.now(); if (now - wallT < 250) return; wallT = now;
  const r = B.r, w = 4 + r * 6, h = 1.4 + r * 2.6, g = new THREE.Group(), strong = Math.min(1, vn / (3 + r));
  const mat = c => new THREE.MeshBasicMaterial({color: lin(c), transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide});
  const panel = new THREE.Mesh(WALL_GEO, mat('#f95396')); panel.scale.set(w, h, 1); panel.position.y = h / 2; g.add(panel);
  const lines = [];
  for (let k = 1; k <= 3; k++) { const l = new THREE.Mesh(WALL_GEO, mat('#ffffff')); l.scale.set(w, .05 + r * .02, 1); l.position.set(0, h * k / 4, .01); g.add(l); lines.push(l); }
  for (let k = -2; k <= 2; k++) { const l = new THREE.Mesh(WALL_GEO, mat('#ffffff')); l.scale.set(.05 + r * .02, h, 1); l.position.set(k * w / 5, h / 2, .01); g.add(l); lines.push(l); }
  const rip = new THREE.Mesh(RIP_GEO, mat('#ffffff')); rip.position.set(0, r, .02); g.add(rip);
  if (axis === 0) { g.position.set(sg * EDGE, 0, B.z); g.rotation.y = Math.PI / 2; } else g.position.set(B.x, 0, sg * EDGE);
  world.add(g); wallFx.push({g, panel, lines, rip, t: 0, r, strong});
  sfx.wall(strong); buzz(Math.round(10 + strong * 20)); G.shake = Math.max(G.shake, .08 + strong * .14);
  const [x, y] = screenOf(axis === 0 ? sg * EDGE : B.x, r, axis === 0 ? B.z : sg * EDGE); for (let k = 0; k < 3 + strong * 5; k++) sparkle(x, y, true, 30 + r * 10, 20);
  if (!wallTip) { wallTip = true; toast('HẾT ĐƯỜNG', 'Đây là rìa thành phố. Quay vào trong nhé!'); }
}
function updateWalls(dt) {
  for (let i = wallFx.length - 1; i >= 0; i--) {
    const f = wallFx[i]; f.t += dt / .55; const t = Math.min(1, f.t), a = t < .15 ? t / .15 : 1 - (t - .15) / .85;
    f.panel.material.opacity = .32 * a * (.6 + f.strong * .4); f.lines.forEach(l => { l.material.opacity = .75 * a; });
    const rs = (.4 + t * 2.2) * (f.r + .6); f.rip.scale.set(rs, rs, 1); f.rip.material.opacity = .9 * (1 - t);
    if (t >= 1) { world.remove(f.g); f.g.children.forEach(m => m.material.dispose()); wallFx.splice(i, 1); }
  }
}
function updateFx(dt) {
  updateWalls(dt);
  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i]; f.t += dt / .7; const k = 1 - Math.pow(1 - Math.min(1, f.t), 3);
    f.m.scale.setScalar(f.r * (1 + k * 5)); f.m.material.opacity = 1 - f.t;
    if (f.t >= 1) { world.remove(f.m); f.m.geometry.dispose(); f.m.material.dispose(); fx.splice(i, 1); }
  }
}
let koT = 0;
function knockout(rv) {
  sfx.chomp(); buzz([40, 30, 40, 30, 80]);
  G.slow = 1.2; G.punch = .5; G.shake = .25;
  shockwave(B.x, B.z, rv.color, B.r); setTimeout(() => shockwave(B.x, B.z, '#ffffff', B.r * .8), 120);
  floatLabel(pick(['Ơ kìa!', 'Ván sau nhé!', 'Hẹn gặp lại!', 'Thua rồi~']), false, true);
  const ko = $('#ko'); clearTimeout(koT);
  ko.style.setProperty('--c', rv.color); ko.style.setProperty('--d', rv.dark);
  $('#koName').textContent = rv.name;
  $('#koSub').textContent = rv.eaten ? `+ ${rv.eaten} món nó đã ăn` : 'Một miếng ngon!';
  $('#koNum').textContent = G.rivalsEaten > 1 ? `Đối thủ thứ ${G.rivalsEaten}` : 'Đối thủ đầu tiên';
  ko.hidden = true; void ko.offsetWidth; ko.hidden = false;
  koT = setTimeout(() => { ko.hidden = true; }, 1350);
  const [x, y] = screenOf(B.x, B.r, B.z);
  if (!CALM) for (let k = 0; k < 22; k++) sparkle(x, y, true, 160, 120);
}
const TIM_CALM = 15, TIM_CALM_Q = 1.5;   // the first 15 s: Tím stays under 1.5x you, so it can bite but never swallow (tag: NÉ, not CHẠY)
const TIM_EARLY = 30;   // the first 30 s: Tím knows roughly where you are and comes at full speed
const bitesFor = e => e.pers === 'tease' ? 1 + Math.floor(Math.random() * 3) : 1 + (Math.random() < .5);   // Tím: 1-3 bites before it gets bored; Lá: 1-2
function bitten(rv, kind) {
  const mNow = B.rT * M_PER_R; if (kind === 'bite' && mNow < 5) kind = 'light';
  // a same-size rival nips you: things fly off (you can pick them up again). A bigger one bites: you shrink as well
  if (B.inv > 0 || B.fever > 0 || B.dash > 0) return; B.inv = kind === 'light' ? 1 : 1.5;
  G.bites = (G.bites || 0) + 1; rageGain(); rv.bitesLeft--; rv.tired = 3; fxBite(rv, kind !== 'light' || (rv.pers === 'tease' && mNow >= 5));
  if (rv.bitesLeft <= 0) { rv.tired = rv.pers === 'tease' ? rnd(14, 20) : 25; rv.bitesLeft = bitesFor(rv); rv.seekT = 0; if (rv.threat) rv.threatDone = true; // had its fun: off to eat for a while
    setTimeout(() => { if (rv.alive && G.mode === 'play') shoutAt(rv.x, rv.r * 2.2, rv.z, rv.pers === 'tease' ? pick(['Chán rồi, đi chơi đây!', 'Bye bye~', 'Mai chơi tiếp nha!']) : pick(['Thôi đi ăn tiếp', 'Đói quá!', 'Măm măm tiếp~'])); }, 900); }
  if (kind === 'light') {
    const n = Math.min(Math.round(6 + B.r * 2), B.items.length); knockOff(B, n);
    sfx.nip(); buzz([20, 20]); G.shake = .2;
    shoutAt(rv.x, rv.r * 2.2, rv.z, pick(['Nhả ra!', 'Của tao!', 'Hí hí!'])); rv.near = false;
    if (rv.pers === 'tease' && mNow >= 5) {   // the teaser's nip stings a little: you lose a bit of size too
      const m0 = B.rT * M_PER_R; B.rT = Math.max(R0, B.rT * (1 - rnd(.04, .06))); const lost = m0 - B.rT * M_PER_R;
      floatLabel('- ' + lost.toLocaleString('vi-VN', {maximumFractionDigits: 1}) + ' m', true, false, 'loss'); rv.rT += lost / M_PER_R * .3;
      return;
    }
    return;
  }
  const n = Math.min(B.r * M_PER_R >= BIG_M ? 14 : 8, B.items.length); knockOff(B, n);
  const m0 = B.rT * M_PER_R; B.rT = Math.max(R0, B.rT * (1 - (m0 < BIG_M ? rnd(.08, .12) : rnd(.15, .2)))); const lost = m0 - B.rT * M_PER_R;
  floatLabel('- ' + lost.toLocaleString('vi-VN', {maximumFractionDigits: 1}) + ' m', true, false, 'loss');
  rv.rT = Math.sqrt(rv.rT * rv.rT + GROW * .3 * n * .1) + lost / M_PER_R * .5;   // it gets fatter on what it took
  sfx.bite(); buzz([40, 30, 40]); G.shake = .35; G.punch = .2;
  shoutAt(rv.x, rv.r * 2.2, rv.z, pick(['Lêu lêu!', 'Ngon!', 'Hí hí!', 'Chậm quá!'])); rv.near = false;
}
// a rival 1.6x your size or more swallows you whole: the game ends there, rank D
function swallowed(rv) {
  if (G.mode !== 'play') return; G.dead = rv;
  B.ballG.visible = false; B.blob.visible = false; rv.rT = Math.sqrt(rv.rT * rv.rT + B.rT * B.rT * .5);
  sfx.gulp(); fxSwallow(rv); buzz([80, 40, 160]); G.slow = 1.2; G.punch = .5; G.shake = .5;
  callout('BỊ NUỐT!', '', true); shoutAt(rv.x, rv.r * 2.2, rv.z, pick(['Ngon quá!', 'Măm măm!', 'Cảm ơn nha!']));
  const [x, y] = screenOf(B.x, B.r, B.z); if (!CALM) for (let k = 0; k < 18; k++) sparkle(x, y, true, 120, 90);
  endGame();
}

/* ---------------- hits: jaws on a bite, a comic BỐP on a knock, a screen-sized gulp when you are swallowed ---------------- */
const fxLayer = document.createElement('div'); fxLayer.id = 'fx'; document.body.appendChild(fxLayer);
const JAWS = c => `<i class="jt" style="--c:${c}"></i><i class="jb" style="--c:${c}"></i>`;   // two jaws in the rival's colour, with a row of teeth each
function fxSpawn(cls, html, x, y, w, life) {
  const el = document.createElement('div'); el.className = cls; el.innerHTML = html;
  if (x != null) { el.style.left = x + 'px'; el.style.top = y + 'px'; el.style.width = el.style.height = w + 'px'; }
  fxLayer.appendChild(el); setTimeout(() => el.remove(), life); return el;
}
function hurtFlash(kind) { const f = fxSpawn('hurt ' + kind, '', null, null, 0, 450); }
function fxBite(rv, strong) {
  const [x, y] = screenOf(B.x, B.r, B.z), [, y2] = screenOf(B.x, B.r * 2, B.z), w = Math.max(84, Math.min(190, Math.abs(y - y2) * 2.2)) * (strong ? 1.1 : .85);
  hurtFlash(strong ? 'big' : 'small');
  if (!CALM) { const el = fxSpawn('bite' + (strong ? ' big' : ''), JAWS(RIVALS[rv.k][1]), x, y, w, 520); el.style.setProperty('--th', Math.round(w * .16) + 'px'); }
  if (!CALM) for (let k = 0; k < (strong ? 9 : 5); k++) sparkle(x, y, false, strong ? 70 : 45, 30);
}
function fxBump(rv, nx, nz) {
  const now = G.clock; if (now - (rv.bumpAt || -9) < .45) return; rv.bumpAt = now;
  const px = B.x + nx * B.r, pz = B.z + nz * B.r, [x, y] = screenOf(px, B.r * .7, pz);
  sfx.thud(Math.min(1.5, rv.r / B.r)); buzz(15);
  if (!CALM) fxSpawn('bop', `<svg viewBox="0 0 100 100"><path d="M50 4L60 32 90 18 72 44 98 56 66 62 74 94 50 72 26 94 34 62 2 56 28 44 10 18 40 32Z" fill="#ffb52e" stroke="#fff" stroke-width="5" stroke-linejoin="round"/></svg><b>${pick(['BỐP!', 'BỊCH!', 'UỲNH!'])}</b>`, x, y, 84, 520);
}
function fxSwallow(rv) {
  hurtFlash('big');
  fxSpawn('gulp' + (CALM ? ' calm' : ''), JAWS(RIVALS[rv.k][1]), null, null, 0, 1900);
}

/* ---------------- juice: callouts, collection, little pops ---------------- */
const callEl = $('#callout'); let callT = 0, callAt = 0;
// a big word that pops in the upper middle of the screen for well under a second
function callout(text, tone = '', force = false) {
  const now = performance.now(); if (!force && now - callAt < 650) return; callAt = now;
  clearTimeout(callT); callEl.className = 'callout ' + tone; callEl.textContent = text; callEl.hidden = true; void callEl.offsetWidth; callEl.hidden = false;
  callT = setTimeout(() => { callEl.hidden = true; }, 800);
}
const COMBO_WORDS = {10: ['Tuyệt!', ''], 50: ['Đỉnh cao!', 'gold'], 100: ['Không thể cản!', 'gold'], 200: ['Huyền thoại!', 'gold'], 300: ['Vô đối!', 'gold']};
// the collection: every kind of thing you have ever swallowed, kept on this device. New ones get a little badge
const COLL_ALL = [...new Set(KIND_LIST.map(k => k.label))], COLL_SET = new Set(COLL_ALL);
const coll = new Set(store.get('coll', []).filter(l => COLL_SET.has(l))); let collNew = 0, collSaveT = 0, collShowAt = 0;
function collect(label) {
  if (coll.has(label) || !COLL_SET.has(label)) return;   // only things in the catalogue (a swallowed rival Cache is not one)
  coll.add(label); collNew++;
  clearTimeout(collSaveT); collSaveT = setTimeout(() => store.set('coll', [...coll]), 400);
  const now = performance.now(); if (now - collShowAt < 1100) return; collShowAt = now;
  const el = $('#newBadge'); el.querySelector('b').textContent = label; el.querySelector('i').textContent = `${coll.size}/${COLL_ALL.length}`;
  el.hidden = true; void el.offsetWidth; el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 2000);
  tone(1568, .07, 'triangle', .05, 1.2, .05);
}
let szPopAt = 0;
function sizePop() { const now = performance.now(); if (now - szPopAt < 90) return; szPopAt = now; const el = $('#szTxt'); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
// a speech bubble above something in the world
function shoutAt(x, y, z, text) { const [sx, sy] = screenOf(x, y, z), el = document.createElement('div'); el.className = 'pin shout'; el.textContent = text; el.style.left = sx + 'px'; el.style.top = sy + 'px'; pinsEl.appendChild(el); setTimeout(() => el.remove(), 1150); }

/* ---------------- combo and frenzy ---------------- */
const FEVER_AT = 25, FEVER_T = 6;
const comboEl = $('#combo');
function showCombo() {
  if (B.combo < 3) return; comboEl.hidden = false;
  comboEl.querySelector('b').textContent = 'x' + B.combo;
  // build-up to the frenzy: how far this streak is from the next one (25, then every 50)
  const next = B.combo < FEVER_AT ? FEVER_AT : (Math.floor(B.combo / 50) + 1) * 50, prev = next === FEVER_AT ? 0 : next - 50, k = (B.combo - prev) / (next - prev);
  comboEl.classList.toggle('fev', B.fever > 0); comboEl.classList.toggle('near', B.fever <= 0 && k >= .75);
  $('#cmFill').style.width = (B.fever > 0 ? 100 : k * 100).toFixed(0) + '%';
  $('#cmTxt').textContent = B.fever > 0 ? 'ĐANG CUỒNG!' : k >= .75 ? `Sắp cuồng! ${next - B.combo}` : `Cuồng ${B.combo - prev}/${next - prev}`;
  comboEl.classList.remove('hit'); void comboEl.offsetWidth; comboEl.classList.add('hit');
}
function startFever() {
  B.fever = FEVER_T; G.fevers = (G.fevers || 0) + 1;
  if (CTL === 'tap' && seek.on) seek.left = Math.max(seek.left, CHAIN_FEVER);   // the frenzy takes the wheel
  sfx.fever(); buzz([20, 30, 20, 30, 40]); G.punch = .25;
  document.body.classList.add('fever'); toast('CHẾ ĐỘ CUỒNG!', 'Nhanh hơn, và hút mọi thứ nhỏ xung quanh!', 'lvl');
  sparkleAt3D(2.2);
}
function endFever() { B.fever = 0; seek.left = Math.min(seek.left, CHAIN); document.body.classList.remove('fever'); B.mat.emissive.setRGB(0, 0, 0); }
function bigMoment(text, word = 'KHỔNG LỒ!') {
  G.slow = .9; G.punch = .35; sparkleAt3D(3); toast('WOW', text, 'lvl'); buzz([40, 40, 60]); callout(word, 'gold', true);
  if (word === 'HUYỀN THOẠI!' && !CALM) { const W = innerWidth; for (let k = 0; k < 40; k++) setTimeout(() => sparkle(rnd(0, W), rnd(80, innerHeight * .5), true, 120, 160), k * 12); }
}

/* ---------------- one ball's physics: steer, roll, eat, bounce ---------------- */
function physics(e, wx, wz, dt, playing) {
  const fever = e.isPlayer && e.fever > 0, dashing = e.dash > 0;
  const maxV = (2.4 + e.r * 1.55) * (fever ? 1.35 : 1) * (e.isPlayer ? 1 : e.goal && e.goal.chase ? (e.pers === 'tease' ? (G.t > DUR - TIM_EARLY ? 1 : .94) : .97) : .88) * (dashing ? 2.3 : 1), acc = (7 + e.r * 3.5) * (fever ? 1.3 : 1);
  e.vx += wx * acc * dt; e.vz += wz * acc * dt;
  if (e.isPlayer && G.touch && (wx || wz) && !dashing) { // on touch, sideways drift dies quickly so turns are tight
    const along = e.vx * wx + e.vz * wz, px = e.vx - wx * along, pz = e.vz - wz * along, k = Math.min(1, dt * 5);
    e.vx -= px * k; e.vz -= pz * k; if (along < 0) { e.vx -= wx * along * k; e.vz -= wz * along * k; }
    e.vx += wx * acc * dt * .35; e.vz += wz * acc * dt * .35;
  }
  const fr = Math.min(1, dt * (dashing ? .4 : (wx || wz) ? 1.1 : 2.4)); e.vx -= e.vx * fr; e.vz -= e.vz * fr;
  const sp = Math.hypot(e.vx, e.vz); if (sp > maxV) { e.vx *= maxV / sp; e.vz *= maxV / sp; }
  const ox = e.x, oz = e.z; e.x += e.vx * dt; e.z += e.vz * dt;
  const lim = EDGE - e.r * .95; // the whole ball stays on the city
  if (Math.abs(e.x) > lim) { const sg = Math.sign(e.x), vn = e.vx * sg; e.x = sg * lim; e.vx *= -.45; if (e.isPlayer && playing && vn > .6) hitWall(0, sg, vn); }
  if (Math.abs(e.z) > lim) { const sg = Math.sign(e.z), vn = e.vz * sg; e.z = sg * lim; e.vz *= -.45; if (e.isPlayer && playing && vn > .6) hitWall(1, sg, vn); }
  // frenzy magnet: small things nearby slide toward you
  if (fever) {
    const R = e.r * 2.6 + 1.6;
    forNear(e.x, e.z, R, o => { if (!o.alive || o.s > e.r * EAT || o.mov) return; const dx = e.x - o.x, dz = e.z - o.z, d = Math.hypot(dx, dz); if (d > R || d < .01) return; const pull = Math.min(d, (4 + e.r * 2) * dt); o.x += dx / d * pull; o.z += dz / d * pull; o.y = Math.sin(Math.min(1, (R - d) / R) * Math.PI) * .5; o.pulledAt = G.frame; floaters.add(o); setInst(o); });
  }
  const touch = o => {
    if (!o.alive) return; const dx = o.x - e.x, dz = o.z - e.z, rr = e.r + o.s * .85, d2 = dx * dx + dz * dz;
    if (d2 > rr * rr) return;
    // rivals bounce off the landmarks unless they are running from you (then it is an accident)
    if (o.s <= e.r * EAT && (e.isPlayer || !o.k.landmark || (e.goal && e.goal.flee && !MS.list.some(q => q.type === 'lands' && !q.done)))) { if (playing) eatObj(e, o); return; }
    const d = Math.sqrt(d2) || .001, nx = dx / d, nz = dz / d, over = rr - d;
    e.x -= nx * over; e.z -= nz * over;
    const vn = e.vx * nx + e.vz * nz;
    if (vn > 0) { e.vx -= 1.5 * vn * nx; e.vz -= 1.5 * vn * nz; if (playing && e.isPlayer) bump(vn, o, dashing); }
  };
  forNear(e.x, e.z, e.r + 3.4, touch);
  for (let q = 0; q < city.movers.length; q++) touch(city.movers[q]);
  if (playing) for (const d of city.debris) if (d.landed && !d.dead && Math.hypot(d.m.position.x - e.x, d.m.position.z - e.z) < e.r + d.s * .8 && d.s <= e.r * EAT) eatDebris(e, d);
  // roll
  const mx = e.x - ox, mz = e.z - oz, dist = Math.hypot(mx, mz);
  if (dist > 1e-5) { _d.set(mz, 0, -mx).normalize(); _q.setFromAxisAngle(_d, dist / e.r); e.rollG.quaternion.premultiply(_q); }
  e.r += (e.rT - e.r) * Math.min(1, dt * 5);
  e.ballG.position.set(e.x, e.r, e.z); e.core.scale.setScalar(e.r * .76);
  if (e.pulse > 0) { e.pulse = Math.max(0, e.pulse - dt * .6); e.ballG.scale.setScalar(1 + e.pulse); } // a quick gulp
  e.blob.position.set(e.x, .1, e.z); e.blob.scale.setScalar(e.r * 1.05);
  e.tweens = e.tweens.filter(tw => {
    tw.t = Math.min(1, tw.t + dt / (tw.big === 'rival' ? .6 : tw.big ? .26 : .16)); const k = 1 - (1 - tw.t) * (1 - tw.t);
    tw.m.position.lerpVectors(tw.from, tw.to, k);
    if (tw.big === 'rival') tw.m.rotateY(dt * 16 * (1 - tw.t)); // the swallowed rival spins as it is pulled in
    if (tw.big) { const sq = Math.sin(tw.t * Math.PI) * .35; tw.m.scale.set(tw.sc * (1 + sq * .6), tw.sc * (1 - sq), tw.sc * (1 + sq * .6)); } // squash on the way in
    return tw.t < 1;
  });
  e.inv = Math.max(0, e.inv - dt); e.dash = Math.max(0, e.dash - dt);
}
function forNear(x, z, R, fn) {
  const x0 = Math.floor((x - R) / CS), x1 = Math.floor((x + R) / CS), z0 = Math.floor((z - R) / CS), z1 = Math.floor((z + R) / CS);
  for (let ix = x0; ix <= x1; ix++) for (let iz = z0; iz <= z1; iz++) { const a = city.hash.get(hkey(ix, iz)); if (a) for (let q = 0; q < a.length; q++) fn(a[q]); }
}
function bump(vn, o, dashing) {
  G.shake = Math.min(.3, .08 + vn * .04); sfx.bump(); buzz(20);
  wobble(o, vn);
  const big = B.rT * M_PER_R >= BIG_M;
  if (!dashing && vn > 2.2 && B.lastDrop > (big ? .9 : .6) && B.items.length > 4) {
    B.lastDrop = 0; knockOff(B, big ? (vn > 5 ? 10 : 6) : (vn > 4 ? 3 : 2));
    if (big) { shrink([.045, .09]); sfx.ouch(); buzz([30, 20, 30]); if (!B.bigTip) { B.bigTip = true; toast('ĐAU QUÁ!', 'Cache to thì đâm mạnh rơi nhiều đồ hơn. Lướt (⚡) thì không bị rơi.'); } }
  }
  if (!B.bumpTip) { B.bumpTip = true; toast('TO QUÁ!', `${o.k.label} còn to hơn bạn. Nuốt đồ nhỏ trước để lớn lên nhé.`); }
}
const wobbles = [];
function wobble(o, vn) { if (o.mov) return; const w = wobbles.find(x => x.o === o); if (w) { w.t = 0; return; } wobbles.push({o, t: 0, a: Math.min(.25, .05 + vn * .03), ry: o.ry}); }

/* rivals: wander to food, chase you when they are bigger, run when you are */
function rivalAI(e, dt) {
  e.think -= dt; if (!e.goal) e.think = Math.min(e.think, 0);   // never without somewhere to go
  e.tired = Math.max(0, e.tired - dt);
  // stuck against something big? pick somewhere else to go
  if (Math.hypot(e.vx, e.vz) < .4) { e.stuck += dt; if (e.stuck > .8) { e.stuck = 0; e.think = 1.2; e.goal = {x: e.x + rnd(-8, 8), z: e.z + rnd(-8, 8)}; } } else e.stuck = 0;
  const dx = B.x - e.x, dz = B.z - e.z, d = Math.hypot(dx, dz);
  if (e.think <= 0) {
    e.think = rnd(.35, .6);
    const canBite = (e.pers === 'tease' ? e.r >= B.r * .9 : B.r <= e.r * EAT) && B.inv <= 0 && e.tired <= 0, scared = e.r <= B.r * EAT, q = B.r / e.r;
    let chase = false;
    if (canBite) {
      if (e.pers === 'tease') chase = d < 24 + e.r * 4 || G.t > DUR - TIM_EARLY;                 // Tím sees you from far off
      else if (e.pers === 'glutton') {                                                    // Lá eats; bites if you pass right by, now and then,
        if (q >= .62 && !e.threatDone) { if (!e.threat) { e.threat = true; e.bitesLeft = 1 + (Math.random() < .5); } chase = d < 14 + e.r * 3; } // and goes for you once you start to look dangerous
        else chase = d < e.r + B.r + 1.5 && Math.random() < .25;
      }
    }
    if (chase) { e.chaseT += .5; if (e.chaseT > (e.pers === 'tease' ? 12 : 8)) { e.tired = 10; e.chaseT = 0; chase = false; } } else e.chaseT = 0;   // no endless chases
    if (chase) { e.goal = {chase: true}; e.seekT = 0; }
    else if (e.pers === 'tease' && canBite && !(scared && d < 6 + B.r * 3)) {           // out of sight: goes sniffing round where you are
      e.seekT += .5; if (e.seekT > 30) { e.tired = 10; e.seekT = 0; }                    // can't find you for long: loses interest for a bit
      if (!e.goal || !e.goal.seek || Math.hypot(e.goal.x - e.x, e.goal.z - e.z) < 3) { const sp = G.t > DUR - TIM_EARLY ? 4 : 10; e.goal = {seek: true, x: B.x + rnd(-sp, sp), z: B.z + rnd(-sp, sp)}; }   // early on it homes in better
    }
    else if (scared && d < 6 + B.r * 3) e.goal = {flee: true};
    else if (e.pers === 'chill' && d < 3 + B.r * 2 + e.r) e.goal = {flee: true};           // the chill ones just keep out of your way
    else {
      let best = null, bs = -1; const R = 6 + e.r * 3;
      forNear(e.x, e.z, R, o => { if (!o.alive || o.s > e.r * EAT || o.k.landmark) return; const dd = Math.hypot(o.x - e.x, o.z - e.z); const sc = (o.s * o.s + .002) / (dd + .5); if (sc > bs) { bs = sc; best = o; } });
      e.goal = best ? {o: best} : {x: rnd(-H, H), z: rnd(-H, H)};
    }
  }
  let wx = 0, wz = 0;
  if (e.goal.chase) { const lead = Math.min(1.2, d / 6); wx = dx + B.vx * lead; wz = dz + B.vz * lead; } // aim where you are going
  else if (e.goal.flee) { wx = -dx; wz = -dz; }
  else if (e.goal.o) { if (!e.goal.o.alive) e.think = 0; wx = e.goal.o.x - e.x; wz = e.goal.o.z - e.z; }
  else { wx = e.goal.x - e.x; wz = e.goal.z - e.z; if (Math.hypot(wx, wz) < 2) e.think = 0; }
  // the landmarks (Primary, MoMo) are the player's prize: rivals never aim for them and steer round them when close,
  // so they only get swallowed by a rival in a real accident (being chased into one, say)
  { const nm = Math.hypot(wx, wz) || 1; wx /= nm; wz /= nm; }
  for (const lm of city.landmarks) {
    if (!lm.alive || lm.s > e.r * EAT) continue; const ax = e.x - lm.x, az = e.z - lm.z, d = Math.hypot(ax, az), near = e.r + lm.s + 2.5;
    if (d < near) { const w = (1 - d / near) * (e.goal && e.goal.flee ? 1.2 : 3); wx += ax / d * w; wz += az / d * w; }
  }
  const m = Math.hypot(wx, wz) || 1; return [wx / m, wz / m];
}
function rivalMoods() {
  for (const rv of rivals) {
    const d = Math.hypot(rv.x - B.x, rv.z - B.z) - rv.r - B.r, danger = B.r <= rv.r * EAT, prey = rv.r <= B.r * EAT;
    if (danger && d < .5 && B.inv <= 0) rv.near = true;
    if (rv.near && (!danger || d > 2.5)) { rv.near = false; if (danger && G.clock - (G.phewAt || -9) > 8) { G.phewAt = G.clock; callout('Hú hồn!', 'small'); } }
    if (prey && rv.wasPrey === false && d < 30 && G.clock - (rv.flipAt || -9) > 6) { rv.flipAt = G.clock; shoutAt(rv.x, rv.r * 2.2, rv.z, 'Ối, nó to quá!'); callout(rv.name + ' giờ ăn được!', 'small'); }
    rv.wasPrey = prey;
  }
}
function ballsMeet() {
  rivalMoods();
  for (let a = 0; a < rivals.length; a++) for (let b = a + 1; b < rivals.length; b++) {
    const p = rivals[a], q = rivals[b], dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz) || .01, over = p.r + q.r - d;
    if (over > 0) { const nx = dx / d, nz = dz / d, wp = q.r / (p.r + q.r); p.x -= nx * over * wp; p.z -= nz * over * wp; q.x += nx * over * (1 - wp); q.z += nz * over * (1 - wp); }
  }
  for (const rv of rivals) {
    if (!rv.alive || rv.tutOff) continue;
    const dx = rv.x - B.x, dz = rv.z - B.z, d = Math.hypot(dx, dz), rr = B.r + rv.r;
    if (d > rr * .92) continue;
    const rel = relOf(rv), safe = B.inv > 0 || B.fever > 0 || B.dash > 0;
    if (rel === 'prey') { eatRival(rv); continue; }
    // you rolled straight into something that can swallow you: no dash, frenzy or grace saves you from that
    { const nx = dx / (d || 1), nz = dz / (d || 1), into = B.vx * nx + B.vz * nz;
      if (canSwallow(rv) && into > .8 + B.r * .4 && G.t < DUR - GRACE) { if (rv.pers === 'tease') shoutAt(rv.x, rv.r * 2.2, rv.z, pick(['Tự dâng tới miệng!', 'Ơ, mời à? Măm!'])); swallowed(rv); return; } }
    if (B.dash > 0 && (rel === 'even' || rel === 'bite') && !canSwallow(rv) && rageReady()) counterBite(rv);   // payback
    if (!safe) {
      if (rel === 'eat' && G.t < DUR - GRACE) { swallowed(rv); return; }
        if (rv.pers === 'tease' && canSwallow(rv) && G.t < DUR - GRACE && Math.random() < .22) { shoutAt(rv.x, rv.r * 2.2, rv.z, pick(['Chán quá, nuốt luôn!', 'Ực! Lỡ mồm~', 'Hết trò rồi, măm!'])); swallowed(rv); return; }   // Tím: bored enough, it gulps you down (rarely)
      const inv0 = B.inv; bitten(rv, rel === 'even' ? 'light' : 'bite'); rv.bitNow = B.inv > 0 && inv0 <= 0;
    }
    // otherwise (or after a bite) the two bounce apart
    const nx = dx / (d || 1), nz = dz / (d || 1), over = rr * .92 - d, tot = B.r * B.r + rv.r * rv.r;
    B.x -= nx * over * rv.r * rv.r / tot; B.z -= nz * over * rv.r * rv.r / tot; rv.x += nx * over * B.r * B.r / tot; rv.z += nz * over * B.r * B.r / tot;
    const push = 3 + rv.r; B.vx -= nx * push * rv.r / (B.r + rv.r) * 2; B.vz -= nz * push * rv.r / (B.r + rv.r) * 2; rv.vx += nx * push * .6; rv.vz += nz * push * .6;
    if (!rv.bitNow) { fxBump(rv, nx, nz); G.shake = Math.max(G.shake || 0, .15); } rv.bitNow = false;
  }
}

/* ---------------- the frame ---------------- */
function trackPath(dt) {   // where the ball rolled, for the trail drawn at the end
  G.pathT = (G.pathT || 0) + dt; if (G.pathT < .12) return; G.pathT = 0;
  const p = G.path || (G.path = []), l = p[p.length - 1]; if (!l || Math.hypot(B.x - l[0], B.z - l[1]) > .3) p.push([B.x, B.z, B.r]);
}
function update(dt) {
  G.clock += dt; G.frame = (G.frame || 0) + 1;
  if (G.mode === 'play' && G.tut) tutTick();
  if (G.mode === 'play' && !G.tut) {
    G.t -= dt;
    const sec = Math.ceil(G.t); if (sec !== G.lastSec) { G.lastSec = sec; if (sec === 10) { callout('10 GIÂY CUỐI!', 'gold', true); buzz(30); } if (sec <= 10 && sec > 0) sfx.tick(sec <= 5); }
    if (G.t <= 0) { G.t = 0; endGame(); }
  }
  const playing = G.mode === 'play';
  let [ix, iy] = playing ? readInput() : [0, 0];
  const pd = playing ? seekDir(dt) : null;
  updateMark(dt);
  // touch only, in the frenzy: when the eating dries up and the next target is a way off, the ball dashes by itself
  if (playing && G.touch && B.fever > 0 && B.dashCd <= 0 && B.dash <= 0) {
    const starving = G.clock - (B.lastEat || 0) > .45;   // nothing eaten for a moment: dash now; otherwise every couple of seconds anyway
    const v = seekVec(), o = seek.o, far = seek.on && Math.hypot((o ? o.x : seek.x) - B.x, (o ? o.z : seek.z) - B.z) > B.r * 2 + 1.2;
    if (v && far && (starving || G.clock - (B.autoAt || -9) > 1.8)) { B.autoAt = G.clock; dash(); const db = $('#dashBtn'); db.classList.add('pressed', 'auto'); setTimeout(() => db.classList.remove('pressed', 'auto'), 160); }
  }
  if (playing && CTL === 'tap' && G.touch && !seek.on && seek.ended && G.clock - seek.ended > 1.2 && (G.tapNudge || 0) < 2) { G.tapNudge = (G.tapNudge || 0) + 1; seek.ended = 0; const h = $('#hint'); $('#hint span').textContent = 'Chạm để lăn tiếp'; h.hidden = false; setTimeout(() => { h.hidden = true; setHint(); }, 1600); }
  let [wx, wz] = pd || screenToWorld(ix, iy);
  if (playing && (wx || wz)) { G.moved += dt; if (G.moved > .6) $('#hint').hidden = true; }
  if (playing) [wx, wz] = assist(wx, wz);
  physics(B, wx, wz, dt, playing);
  for (const rv of rivals) { const [ax, az] = (playing && !G.tut) || G.mode === 'end' ? rivalAI(rv, dt) : [0, 0]; physics(rv, ax, az, dt, playing); }
  if (playing && (!G.tut || tut.meet)) ballsMeet();
  // a rival that could swallow you is close: red screen edge and a heartbeat
  { const near = playing && !G.tut && rivals.some(rv => rv.alive && canSwallow(rv) && Math.hypot(rv.x - B.x, rv.z - B.z) < rv.r + B.r + 5);
    if (near !== G.dangerOn) { G.dangerOn = near; document.body.classList.toggle('danger', near); }
    if (near && G.clock - (G.beatAt || 0) > .55) { G.beatAt = G.clock; tone(70, .12, 'sine', .25, .8); tone(60, .1, 'sine', .2, .8, .14); } }
  // respawn eaten rivals far from you, small again
  G.respawn = G.respawn.filter(rs => { rs.t -= dt; if (rs.t > 0 || !playing) return true; const [x, z] = roadSpot([[B.x, B.z]], 18); spawnRival(rs.k, x, z, Math.max(.42, B.rT * bandOf(rs.k) * (rs.k >= 2 ? .62 : .8))); return false; });
  // rivals that fell behind their band drift back up towards it (they have been eating somewhere off screen)
  // rivals grow by eating, like you. If one falls well behind its role it may catch up a little, but never faster than you
  // have been growing lately; and none grows past its role (the cap in grow). Nothing balloons on its own any more
  if (playing) {
    const g = Math.max(0, (B.rT - (G.prevR ?? B.rT)) / dt); G.prevR = B.rT; G.pGrow = (G.pGrow || 0) + (g - (G.pGrow || 0)) * Math.min(1, dt * .5);
    // a rival that fell behind catches up only while off screen (it has been eating somewhere you can't see)
    for (const rv of rivals) { const want = B.rT * bandOf(rv.k) * .85; if (rv.rT < want * .8) { if (!rivalSeen(rv)) rv.rT = Math.min(want * .8, rv.rT + G.pGrow * bandOf(rv.k) * .6 * dt); } else if (rv.rT > want * 1.27) rv.rT += (want * 1.27 - rv.rT) * Math.min(1, dt * .1); if (rv.pers === 'glutton') rv.rT = Math.min(rv.rT, LA_MAX); if (rv.pers === 'tease' && G.t > DUR - TIM_CALM) rv.rT = Math.min(rv.rT, B.rT * TIM_CALM_Q); }
  }
  // combo and frenzy timers
  if (B.comboT > 0) { B.comboT -= dt; $('#cmTime').style.transform = `scaleX(${Math.max(0, B.comboT / comboWin()).toFixed(2)})`; if (B.comboT <= 0) { B.combo = 0; comboEl.hidden = true; } }
  if (B.fever > 0) { B.fever -= dt; const p = .35 + .25 * Math.sin(G.clock * 14); B.mat.emissive.setRGB(p, p * .45, p * .7); if (B.fever <= 0) endFever(); }
  B.dashCd = Math.max(0, B.dashCd - dt);
  city.debris = city.debris.filter(d => !d.dead); settleFloaters(dt); updateFx(dt);
  moveCity(dt); if (playing) { regrow(dt); trackPath(dt); } popIn(dt);
  B.lastDrop += dt;
  G.shake = Math.max(0, G.shake - dt); G.punch = Math.max(0, G.punch - dt);
}
/* late game: the city grows back. Once you are big, things that were eaten (by you or a rival) come back one by one,
   out of sight and well away from you, the biggest ones you could still swallow first, so a big ball always has
   something left to roll into. Landmarks never come back. */
const REGROW_FROM = 10;                                  // metres: before this the city is still full anyway
function regrow(dt) {
  const m = B.rT * M_PER_R, gone = city.gone; if (m < REGROW_FROM || !gone.length) { G.regrowAcc = 0; return; }
  G.regrowAcc = (G.regrowAcc || 0) + dt * Math.min(8, 1.5 + (m - REGROW_FROM) * .3);   // per second: 1.5 at 10 m, about 7 at 28 m
  const far = 9 + B.r * 3, cap = B.r * EAT * .95;
  for (let tries = 0; G.regrowAcc >= 1 && tries < 10; tries++) {
    let best = -1, bs = -1;
    for (let k = 0; k < 8; k++) {                       // look at a handful of eaten things, keep the most worthwhile one that is out of sight
      const i = Math.random() * gone.length | 0, o = gone[i]; if (o.s > cap) continue;
      const wx = o.mov && o.mov.t === 'walk' ? o.mov.x0 + o.mov.w / 2 : o.x, wz = o.mov && o.mov.t === 'walk' ? o.mov.z0 + o.mov.d / 2 : o.z;
      if (Math.hypot(wx - B.x, wz - B.z) < far || _fr.containsPoint(_v.set(wx, o.k.h * o.sc * .5, wz))) continue;
      if (rivals.some(rv => rv.alive && Math.hypot(rv.x - wx, rv.z - wz) < rv.r + o.s + 1)) continue;
      const sc = o.s + Math.random() * .3; if (sc > bs) { bs = sc; best = i; }
    }
    if (best < 0) break;
    const o = gone[best]; gone[best] = gone[gone.length - 1]; gone.pop(); G.regrowAcc -= 1;
    if (o.mov && o.mov.t === 'walk') { o.x = o.mov.x0 + rnd(.3, o.mov.w - .3); o.z = o.mov.z0 + rnd(.3, o.mov.d - .3); o.mov.vx = o.mov.vz = 0; }
    o.alive = true; o.tilt = 0; o.y = 0; o.sc0 = o.sc; o.popT = 0; o.sc = o.sc0 * .05; setInst(o); city.pops.push(o);
  }
  G.regrowAcc = Math.min(G.regrowAcc, 3);
}
// a regrown thing pops up out of the ground with a little bounce
function popIn(dt) {
  const pops = city.pops; if (!pops || !pops.length) return;
  for (let i = pops.length - 1; i >= 0; i--) {
    const o = pops[i]; o.popT += dt; const t = Math.min(1, o.popT / .5);
    if (!o.alive) { o.sc = o.sc0; pops.splice(i, 1); continue; }
    o.sc = o.sc0 * (t >= 1 ? 1 : Math.max(.05, 1 + 1.6 * Math.pow(t - 1, 3) + .6 * Math.pow(t - 1, 2)));
    setInst(o); if (t >= 1) { o.sc = o.sc0; pops.splice(i, 1); }
  }
}
function moveCity(dt) {
  for (const o of city.movers) {
    if (!o.alive) continue; const m = o.mov;
    if (m.t === 'drive') {
      if (m.broken) { m.cur = 0; continue; }                                    // broken down (explore events): stays put
      if (m.emg) m.ghost = 1;                                                   // siren on: everyone makes way
      const bx = B.x - o.x, bz = B.z - o.z, ahead = bx * m.fx + bz * m.fz, side = Math.abs(bx * m.fz - bz * m.fx);
      let blocked = ahead > 0 && ahead < B.r + o.s + .9 && side < B.r + .5;   // stop for the ball
      // and for the car in front (if two cars block each other at a junction, the older one goes first)
      let by = null;
      if (!blocked && !(m.ghost > 0)) for (const c of city.cars) {
        if (c === o || !c.alive) continue; const dx = c.x - o.x, dz = c.z - o.z, gap = o.s + c.s + .35 + (EX.on ? (c.mov.broken ? 1 : c.mov.fx * m.fx + c.mov.fz * m.fz < -.5 ? .9 : (c.mov.cur ?? 1) < .3 ? .3 : 0) : 0), ah = dx * m.fx + dz * m.fz;
        if (ah <= 0 || ah > gap || Math.abs(dx * m.fz - dz * m.fx) > .85) continue;
        if (c.mov.park && (c.mov.lane ?? .66) > 1) continue;                    // pulled in at the kerb: drive on by
        if (m.ot === 'out' && (c.mov.jam || c.mov.broken) && (c.mov.lane ?? .66) > .3 && c.mov.fx * m.fx + c.mov.fz * m.fz > .5) continue;   // pulling out past the queue
        const cm = c.mov, ah2 = -dx * cm.fx - dz * cm.fz; if (ah2 > 0 && ah2 < gap && Math.abs(dx * cm.fz - dz * cm.fx) < .85 && o.uid < c.uid && !cm.broken && !m.ot && !cm.ot) continue;   // (head-on with an overtaker: nobody gets through)
        blocked = true; by = c; break;
      }
      const hold = !blocked && !!(EXE.ev && EXE.ev.block && EXE.ev.block(o)); if (hold) blocked = true;   // something crossing the road ahead
      m.by = by; m.jam = hold || !!m.yield || (!!by && !!(by.mov.broken || by.mov.jam || by.mov.yield || m.ot));   // stuck behind a broken-down car, an overtaker, a crossing...
      if (m.jam && !m.ot && EXE.jam && m.otTry !== EXE.jam.id) { m.otTry = EXE.jam.id; exMaybeOvertake(o); }
      m.wait = blocked ? (m.wait || 0) + dt : 0; m.ghost = Math.max(0, (m.ghost || 0) - dt);
      if (m.wait > 3.5 && !m.jam) { m.ghost = 1.2; m.wait = 0; } // a jam that never clears: squeeze through
      const want = blocked || m.yield || m.parked ? 0 : m.emg ? m.sp * 1.7 : m.park ? m.sp * .4 : m.ot === 'out' && (m.lane ?? .66) > 0 ? m.sp * .45 : m.sp;   // ease out round the queue, pull in, make way
      m.cur = (m.cur ?? m.sp) + (want - (m.cur ?? m.sp)) * Math.min(1, dt * 4);
      m.u += m.cur * dt / (m.from === m.to ? UT_LEN * 1.25 : S);   // a U-turn is a longer (and slower) way round
      while (m.u >= 1) { m.u -= 1; const nc = m.to; m.from = m.cell; m.cell = nc; const st = nc + (nc - m.from); m.to = (m.ot || m.emg) && N4(nc).includes(st) && city.lay.road[st] ? st : nextCell(nc, m.from); }
      const l0 = m.lane ?? .66; if (m.laneT != null) { m.lane = l0 + (m.laneT - l0) * Math.min(1, dt * 3); if (m.ot) exOvertakeStep(o); else if (!m.yield && !m.park && m.laneT === .66 && Math.abs(m.lane - .66) < .02) { m.laneT = null; m.lane = .66; } }
      placeCar(o);
      if (m.laneT != null) o.ry -= Math.max(-.5, Math.min(.5, Math.atan2((m.lane - l0) / Math.max(dt, 1e-3), Math.max(.6, m.cur))));   // nose into the lane change
    } else {
      if (m.ev) { exWalk(o, dt); setInst(o); continue; }                        // busy with an explore event
      const dx = o.x - B.x, dz = o.z - B.z, d = Math.hypot(dx, dz), scared = d < B.r * 2.2 + 1.4;
      if (scared && !m.was && G.mode === 'play' && G.clock - (G.tagAt || -9) > 2.5 && Math.random() < .25) { G.tagAt = G.clock; shoutAt(o.x, Math.max(.8, o.k.h * 1.4), o.z, pick(VOICE[o.k.id] || ['Đuổi được tớ không?', 'Hí hí, bắt đi!', 'Đố bắt được!', 'Trốn tìm nè!'])); }
      m.was = scared;
      m.wt -= dt;
      if (scared) { const sp = 1.7; m.vx = dx / d * sp; m.vz = dz / d * sp; }
      else if (m.wt <= 0) { m.wt = rnd(1.5, 4); const a = rnd(0, 6.3), sp = Math.random() < .3 ? 0 : .55; m.vx = Math.cos(a) * sp; m.vz = Math.sin(a) * sp; }
      const nx = Math.min(m.x0 + m.w - .2, Math.max(m.x0 + .2, o.x + m.vx * dt)), nz = Math.min(m.z0 + m.d - .2, Math.max(m.z0 + .2, o.z + m.vz * dt));
      // people walk round benches, houses, trees and each other instead of through them
      let hit = false; const closer = (qx, qz, lim) => { const dn = Math.hypot(qx - nx, qz - nz); return dn < lim && dn < Math.hypot(qx - o.x, qz - o.z); };
      forNear(nx, nz, 3.5, q => { if (!hit && q.alive && q.s > .12 && closer(q.x, q.z, q.s * .8 + .14)) hit = true; });
      if (!hit && m.grp) for (const q of m.grp) if (q !== o && q.alive && closer(q.x, q.z, .3)) { hit = true; break; }
      if (hit) { m.wt = 0; if (scared) { const t = m.vx; m.vx = -m.vz; m.vz = t; } } else { o.x = nx; o.z = nz; }
      if (m.vx || m.vz) o.ry = Math.atan2(-m.vz, m.vx);
      o.y = scared ? Math.abs(Math.sin(G.clock * 18 + o.n)) * .08 : 0; // little panicked hops
    }
    setInst(o);
  }
  for (let i = wobbles.length - 1; i >= 0; i--) {
    const w = wobbles[i]; w.t += dt; const a = w.a * Math.exp(-w.t * 5) * Math.sin(w.t * 26);
    if (!w.o.alive || w.t > 1) { if (w.o.alive) { w.o.tilt = 0; setInst(w.o); } wobbles.splice(i, 1); continue; }
    w.o.tilt = a; setInst(w.o);
  }
  for (const d of city.debris) {
    if (d.landed) continue; d.age += dt; d.vy -= 18 * dt;
    d.m.position.x += d.vx * dt; d.m.position.z += d.vz * dt; d.m.position.y += d.vy * dt; d.m.rotation.y += d.spin * dt;
    if (d.m.position.y <= 0) { d.m.position.y = 0; d.landed = true; d.m.quaternion.setFromAxisAngle(UPV, d.m.rotation.y); }
  }
}
function updateCamera(dt, snap) {
  if (G.cine) { cineCamera(dt); return; }
  const target = camDist() * (G.mode === 'end' ? 1.35 : 1) * (1 - G.punch * .35);
  G.camD += (target - G.camD) * (snap ? 1 : Math.min(1, dt * (G.punch > 0 ? 8 : 2.2)));
  if (G.mode === 'title') G.camYaw += dt * .12;
  else { const want = Math.PI / 4; let dy = ((want - G.camYaw + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; G.camYaw += dy * Math.min(1, dt * 3); }
  const pitch = .9, d = G.camD;
  const tx = B.x, ty = B.r * .6, tz = B.z, sh = G.shake > 0 && !CALM ? G.shake * .5 : 0;
  camera.position.set(tx + Math.sin(G.camYaw) * Math.cos(pitch) * d + rnd(-sh, sh), ty + Math.sin(pitch) * d, tz + Math.cos(G.camYaw) * Math.cos(pitch) * d + rnd(-sh, sh));
  camera.lookAt(tx, ty, tz);
  scene.fog.near = d * 1.6; scene.fog.far = d * 4.2 + 24;
  sun.position.set(tx - 10 - d * .8, 11 + d * .85, tz + 7 + d * .45); sun.target.position.set(tx, 0, tz); // a lowish afternoon sun: long, readable shadows
  const sz = Math.max(14, d * 2.3); const sc = sun.shadow.camera; // the sun's shadows cover the whole view, not just round the ball
  if (Math.abs(sc.right - sz) > sz * .08) { sc.left = -sz; sc.right = sz; sc.top = sz; sc.bottom = -sz; sc.far = 80 + d * 3; sc.updateProjectionMatrix(); sun.shadow.normalBias = .015 + sz * .0012; }
}

/* ---------------- HUD ---------------- */
const fmtM = r => (r * M_PER_R).toLocaleString('vi-VN', {minimumFractionDigits: 1, maximumFractionDigits: 1}) + ' m';
let hudKey = '';
function hud() {
  if (G.mode === 'play') missTick();
  rageUI();
  // rival name tags follow their balls
  for (const rv of rivals) {
    // on screen the tag floats above the ball; off screen it sticks to the nearest edge so you always know where rivals are
    let [x, y] = screenOf(rv.x, rv.r * 2.15 + .2, rv.z); const behind = _v.z > 1; if (behind) { x = innerWidth - x; y = innerHeight * 2; }
    const W = innerWidth, Ht = innerHeight, top = MS.list.length && G.mode !== 'title' ? 140 : 96, bot = Ht - 108,   // (room for the mission pills)
      edge = behind || x < 8 || x > W - 8 || y < top || y > bot;
    if (edge) y = Math.min(bot, Math.max(top + 14, y));
    rv.tag.hidden = G.mode === 'title' || !!rv.tutOff; rv.tag.classList.toggle('edge', edge);
    const hw = (rv.tag.offsetWidth || 120) / 2 + 6; x = Math.min(W - hw, Math.max(hw, x));
    const rel = relOf(rv), prey = rel === 'prey', deadly = canSwallow(rv), danger = rel === 'bite' && !deadly, txt = `${rv.name} · ${fmtM(rv.rT)}`;
    if (rv.tag._t !== txt) { rv.tag.textContent = txt; rv.tag._t = txt; }
    rv.tag.classList.toggle('prey', prey); rv.tag.classList.toggle('danger', danger); rv.tag.classList.toggle('deadly', deadly);
    rv.tag.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px) translate(-50%,-100%)`;
  }
  // the level-up pointer: above the target when it is on screen, on the screen edge pointing at it when it is not
  const sk = $('#seek');
  if (G.seek && (G.clock > G.seek.until || !G.seek.o.alive || G.mode !== 'play' || Math.hypot(G.seek.o.x - B.x, G.seek.o.z - B.z) < B.r + G.seek.o.s + .5)) G.seek = null;
  if (!G.seek) sk.hidden = true;
  else {
    const o = G.seek.o; let [x, y] = screenOf(o.x, o.k.h * o.sc + .2, o.z); const behind = _v.z > 1, W = innerWidth, Ht = innerHeight;
    if (sk._t !== o.k.label) { sk.querySelector('span').textContent = 'Ăn được: ' + o.k.label; sk._t = o.k.label; }
    sk.hidden = false;
    if (!behind && x > 40 && x < W - 40 && y > 120 && y < Ht - 120) { sk.classList.remove('edge'); sk.style.setProperty('--a', '90deg'); sk.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px) translate(-50%,-100%)`; }
    else {
      let dx = x - W / 2, dy = y - Ht / 2; if (behind) { dx = -dx; dy = Math.abs(dy) + Ht; }
      const hw = (sk.offsetWidth || 140) / 2 + 10, k = Math.min((W / 2 - hw) / Math.abs(dx || 1e-3), (dy < 0 ? Ht / 2 - 185 : Ht / 2 - 130) / Math.abs(dy || 1e-3));
      sk.classList.add('edge'); sk.style.setProperty('--a', Math.atan2(dy, dx) * 180 / Math.PI + 'deg');
      sk.style.transform = `translate(${(W / 2 + dx * k).toFixed(0)}px,${(Ht / 2 + dy * k).toFixed(0)}px) translate(-50%,-50%)`;
    }
  }
  lmkPins();
  const db = $('#dashBtn'); db.hidden = G.mode !== 'play' && G.mode !== 'count';
  const cd = B.dashCd / (B.fever > 0 ? 1 : 2.4); db.classList.toggle('cd', cd > 0); $('#dashRing').setAttribute('stroke-dashoffset', (176 * cd).toFixed(1));
  if (B.fever > 0) $('#feverBar').style.width = (B.fever / FEVER_T * 100).toFixed(0) + '%';
  const t = Math.max(0, G.t), key = Math.ceil(t) + '|' + B.rT.toFixed(3) + '|' + B.tier;
  if (key === hudKey) return; hudKey = key;
  $('#tmTxt').textContent = `${Math.floor(Math.ceil(t) / 60)}:${String(Math.ceil(t) % 60).padStart(2, '0')}`;
  $('#tmRing').setAttribute('stroke-dashoffset', (88 * (1 - t / DUR)).toFixed(1));
  $('#tm').classList.toggle('hurry', t <= 10 && G.mode === 'play');
  $('#szTxt').textContent = fmtM(B.rT);
  const lo = TIERS[B.tier][0], hi = TIERS[B.tier + 1] ? TIERS[B.tier + 1][0] : lo;
  $('#tierTxt').textContent = TIERS[B.tier + 1] ? `${TIERS[B.tier][1]} → ${TIERS[B.tier + 1][2].split(',')[0]}` : TIERS[B.tier][1];
  $('#szBar').style.width = (hi > lo ? Math.min(100, (B.rT - lo) / (hi - lo) * 100) : 100) + '%';
}
// after a level-up, point at the nearest thing you could not eat before but can now
function seekNew() {
  const lo = TIERS[B.tier][0] * EAT * .85, hi = B.rT * EAT; let best = null, bd = 1e9;
  for (const o of city.objs) { if (!o.alive || o.s <= lo || o.s > hi) continue; const d = Math.hypot(o.x - B.x, o.z - B.z) - o.s * 4; if (d < bd) { bd = d; best = o; } }
  G.seek = best && bd > B.r * 2 + 2 ? {o: best, until: G.clock + 7} : null;
}
function levelUp() {
  const tr = TIERS[B.tier]; sfx.level(); buzz([20, 40, 20]); seekNew();
  toast('LÊN CỠ', tr[1] + (tr[2] ? ` · giờ nuốt được ${tr[2]}` : ''), 'lvl');
  const el = $('#sz'); el.classList.remove('up'); void el.offsetWidth; el.classList.add('up');
  sparkleAt3D(1.6);
}
let toastT = 0;
function toast(kick, text, tone = '') {
  const box = $('#toastBox'); clearTimeout(toastT);
  box.innerHTML = ''; const el = document.createElement('div'); el.className = 'toast card ' + tone;
  const b = document.createElement('b'), s = document.createElement('span'); b.textContent = kick; s.textContent = text; el.append(b, s); box.appendChild(el);
  toastT = setTimeout(() => { box.innerHTML = ''; }, 2200);
}
const pinsEl = $('#pins');
let lastPin = 0;
// the four-landmark mission: once you are big enough for one still to go, a pointer shows the way (above it, or on the screen edge)
const lmkEls = new Map();
function lmkPins() {
  lmkEls.forEach((el, o) => { if (!city.landmarks.includes(o)) { el.remove(); lmkEls.delete(o); } });
  const q = G.mode === 'play' ? MS.list.find(q => q.type === 'lands' && !q.done) : null;
  for (const o of city.landmarks) {
    let el = lmkEls.get(o); const k = q ? q.labels.indexOf(o.k.label) : -1;
    if (!q || k < 0 || !o.alive || q.got.includes(o.k.label) || o.s > B.r * EAT) { if (el && !el.hidden) el.hidden = true; continue; }
    if (!el) { el = document.createElement('div'); el.className = 'seek lmk'; el.innerHTML = '<i></i><span></span>'; el.querySelector('span').textContent = q.short[k]; document.body.appendChild(el); lmkEls.set(o, el); }
    el.hidden = false;
    let [x, y] = screenOf(o.x, o.k.h * o.sc + .2, o.z); const behind = _v.z > 1, W = innerWidth, Ht = innerHeight;
    if (!behind && x > 40 && x < W - 40 && y > 150 && y < Ht - 120) { el.classList.remove('edge'); el.style.setProperty('--a', '90deg'); el.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px) translate(-50%,-100%)`; }
    else {
      let dx = x - W / 2, dy = y - Ht / 2; if (behind) { dx = -dx; dy = Math.abs(dy) + Ht; }
      const hw = (el.offsetWidth || 110) / 2 + 10, f = Math.min((W / 2 - hw) / Math.abs(dx || 1e-3), (dy < 0 ? Ht / 2 - 185 : Ht / 2 - 130) / Math.abs(dy || 1e-3));
      el.classList.add('edge'); el.style.setProperty('--a', Math.atan2(dy, dx) * 180 / Math.PI + 'deg');
      el.style.transform = `translate(${(W / 2 + dx * f).toFixed(0)}px,${(Ht / 2 + dy * f).toFixed(0)}px) translate(-50%,-50%)`;
    }
  }
}
function screenOf(x, y, z) { _v.set(x, y, z).project(camera); return [(_v.x + 1) / 2 * innerWidth, (1 - _v.y) / 2 * innerHeight]; }
function floatLabel(text, big, shout, cls) {
  const now = performance.now(), ph = PORTRAIT(); if (!big && now - lastPin < (ph ? 260 : 150)) return; lastPin = now;   // fewer at once on a phone
  while (pinsEl.childElementCount > (ph ? 3 : 6)) pinsEl.firstChild.remove();
  const [x, y] = screenOf(B.x, B.r * 2.1, B.z), el = document.createElement('div');
  el.className = 'pin' + (big ? ' big' : '') + (shout ? ' shout' : '') + (cls ? ' ' + cls : ''); el.textContent = shout || cls ? text : '+ ' + text; el.style.left = (x + rnd(-30, 30)) + 'px'; el.style.top = (y + rnd(-6, 6)) + 'px';
  pinsEl.appendChild(el); setTimeout(() => el.remove(), 1150);
}

/* ---------------- sparkles (TechDay style, solid colours) ---------------- */
const sparkLayer = document.createElement('div'); sparkLayer.className = 'sparkfx'; document.body.appendChild(sparkLayer);
const STAR = 'M12 0C12.9 6.6 17.4 11.1 24 12C17.4 12.9 12.9 17.4 12 24C11.1 17.4 6.6 12.9 0 12C6.6 11.1 11.1 6.6 12 0Z';
function sparkle(x, y, light, spread = 22, rise = 0) {
  if (CALM || sparkLayer.childElementCount > 90) return;
  const cols = light ? ['#f95396', '#f95396', '#32beff'] : ['#ffffff', '#ffffff', '#ffe3ef'], sz = 7 + Math.random() * 11, el = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  el.setAttribute('viewBox', '0 0 24 24'); el.setAttribute('width', sz); el.setAttribute('height', sz);
  el.innerHTML = `<path d="${STAR}" fill="${pick(cols)}"/>`; sparkLayer.appendChild(el);
  const x0 = x + (Math.random() - .5) * spread - sz / 2, y0 = y + (Math.random() - .5) * spread * .7 - sz / 2, dx = (Math.random() - .5) * 26, dy = rise ? -rise * rnd(.5, 1) : 18 + Math.random() * 34, r = (Math.random() - .5) * 120, t = 650 + Math.random() * 500;
  el.animate([{transform: `translate(${x0}px,${y0}px) scale(0)`, opacity: 0}, {transform: `translate(${x0 + dx * .25}px,${y0 + dy * .2}px) scale(1) rotate(${r * .3}deg)`, opacity: 1, offset: .2}, {transform: `translate(${x0 + dx}px,${y0 + dy}px) scale(0) rotate(${r}deg)`, opacity: 0}], {duration: t, easing: 'ease-out'}).onfinish = () => el.remove();
}
function sparkleAt3D(power) { const [x, y] = screenOf(B.x, B.r * 1.4, B.z); for (let k = 0; k < Math.round(5 * power); k++) sparkle(x, y, true, 60 * power, 50 * power); }
{
  let lx = -99, ly = -99, lt = 0; const SEL = '.tdh, .tdhead a, .tdband, .tdlink';
  document.addEventListener('pointermove', e => { const host = e.target.closest && e.target.closest(SEL); if (!host) return; const now = performance.now(); if (Math.hypot(e.clientX - lx, e.clientY - ly) < 9 && now - lt < 60) return; lx = e.clientX; ly = e.clientY; lt = now; sparkle(e.clientX, e.clientY, !host.classList.contains('tdh')); if (Math.random() < .5) sparkle(e.clientX, e.clientY, !host.classList.contains('tdh')); }, {passive: true});
  document.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse') return; const host = e.target.closest && e.target.closest(SEL); if (!host) return; for (let k = 0; k < 4; k++) sparkle(e.clientX, e.clientY, !host.classList.contains('tdh')); }, {passive: true});
}
// press feedback for buttons (set by script: :active is unreliable on iPhone) and a ripple
{
  const unpress = () => document.querySelectorAll('.pressed').forEach(x => x.classList.remove('pressed'));
  ['pointerup', 'pointercancel', 'blur'].forEach(t => addEventListener(t, unpress, true));
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest && e.target.closest('button, .tdlink'); if (!b || b.disabled) return; b.classList.add('pressed');
    if (!b.classList.contains('go')) return; const r = b.getBoundingClientRect();
    let w = b.querySelector(':scope > .ripw'); if (!w) { w = document.createElement('span'); w.className = 'ripw'; b.appendChild(w); }
    const d = document.createElement('span'); d.className = 'rip'; d.style.left = (e.clientX - r.left) + 'px'; d.style.top = (e.clientY - r.top) + 'px'; d.style.setProperty('--rs', Math.ceil(Math.hypot(r.width, r.height) / 8));
    w.appendChild(d); setTimeout(() => d.remove(), 500); if (e.pointerType === 'touch') buzz(6);
  }, true);
}

/* ---------------- screens ---------------- */
const veil = $('#veil'), panelEl = $('#panel');
function panel(html) { panelEl.innerHTML = html; veil.hidden = false; panelEl.scrollTop = 0; }
function closePanel() { veil.hidden = true; }
const TD_BRAND = `<div class="brandbar"><img src="${TD_LOCK}" alt="MoMo · TechDay '26"></div>`;
const TD_HEAD = `<div class="tdhead">${TD_BRAND}<a href="https://techday.momo.vn/" target="_blank" rel="noopener"><b>Imagine The Future Workspace</b><span>Human centered ✦ AI powered</span></a></div>`;
const TD_BAND = `<a class="tdband" href="https://techday.momo.vn/" target="_blank" rel="noopener"><img src="${TD_KEYS}" alt=""><div><b>Imagine The Future Workspace</b><span>Human centered ✦ AI powered</span></div><i>→</i></a>`;
// small line icons for links and notes (they take the text colour)
const MINI = {
  map: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M9 4v14M15 6v14" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  book: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.8" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  share: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v11.5M7.5 8 12 3.5 16.5 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12.5v6A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5v-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  dl: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5V15M7.5 10.5 12 15l4.5-4.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 19.5h14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  lock: '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
};
const ICON = {
  drag: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="#fff0f6"/><circle cx="20" cy="20" r="9" fill="none" stroke="#f95396" stroke-width="2.5" stroke-dasharray="3 4"/><circle cx="26" cy="15" r="5" fill="#f95396"/></svg>',
  eat: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="#fff0f6"/><circle cx="17" cy="22" r="9" fill="#f95396"/><rect x="25" y="9" width="8" height="8" rx="2" fill="#32beff" transform="rotate(20 29 13)"/><rect x="7" y="8" width="6" height="6" rx="1.5" fill="#2fb874"/></svg>',
  rival: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="#fff0f6"/><circle cx="14" cy="23" r="6" fill="#32beff"/><circle cx="25" cy="18" r="9" fill="#f95396"/><path d="M8 12l3 3M11 12l-3 3" stroke="#1d1a22" stroke-width="2" stroke-linecap="round"/></svg>',
  gift: '<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="17" fill="#fff0f6"/><rect x="11" y="17" width="18" height="13" rx="2" fill="#f95396"/><rect x="9" y="13" width="22" height="5" rx="1.5" fill="#f95396"/><rect x="18.5" y="13" width="3" height="17" fill="#fff"/><path d="M20 13c-3-5-8-4-6-1 1 1 4 1 6 1zm0 0c3-5 8-4 6-1-1 1-4 1-6 1z" fill="#a50064"/></svg>'
};
const fmtBig = m => m.toLocaleString('vi-VN', {maximumFractionDigits: 1});
function title() {
  { const r = $('#rage'); if (r) r.hidden = true; $('#dashBtn').classList.remove('cayOn'); }
  { const mb = $('#missBar'); if (mb) mb.hidden = true; document.body.classList.remove('hasMiss'); }
  G.mode = 'title'; $('#hud').classList.add('off'); $('#hint').hidden = true; $('#tags').hidden = true; $('#dashBtn').hidden = true; comboEl.hidden = true; endFever();
  const best = store.get('best', 0), elig = store.get('elig', null), claim = store.get('claim', null);
  const tag = claim ? `<span class="dtag">Bạn đã nhận quà</span>` : elig ? `<span class="dtag">Bạn đã đủ điều kiện nhận quà</span>` : `<span class="dtag">Lớn tới ${RANK.A} m (hạng A) để nhận quà</span>`;
  panel(`${TD_HEAD}<div class="kicker">MINIGAME · ĐỘI CORE SERVICE</div><h1>Cache <span>Lăn</span></h1>${tag}
    <p>Bạn là một cục <b>Cache</b> bé xíu. <b>Nuốt mọi thứ nhỏ hơn mình</b> để lớn dần: trà sữa, ô tô, cả toà nhà MoMo. Có <b>${DUR} giây</b>!</p>
    <div class="steps"><div>${ICON.drag}<span>${DESK ? '<b>WASD / mũi tên</b> để lăn, <b>Space</b> để lướt.' : CTL === 'tap' ? '<b>Chạm</b> vào chỗ (hoặc món) muốn đến, bóng tự lăn và ăn tiếp, <b>chạm 2 lần</b> hoặc nút ⚡ để lướt.' : '<b>Kéo nhẹ</b> để lăn, <b>chạm 2 lần</b> hoặc nút ⚡ để lướt.'}</span></div><div>${ICON.eat}<span>Nuốt đồ <b>nhỏ hơn bạn</b>. Nuốt liên tục ${FEVER_AT} món để vào <b>Chế độ cuồng</b>.</span></div><div>${ICON.rival}<span>Cache đối thủ: <b>nhỏ hơn thì nuốt</b>, to hơn thì né!</span></div></div>
    <div class="opts"><label class="tog"><span>Âm thanh</span><input type="checkbox" id="sndT" ${G.sound ? 'checked' : ''}><i></i></label><label class="tog"><span>Đồ hoạ nhẹ<small>Cho máy yếu</small></span><input type="checkbox" id="gfxT" ${LITE ? 'checked' : ''}><i></i></label></div>
    <button class="go" id="start">Bắt đầu lăn</button>
    ${best ? `<div class="best">Kỷ lục của bạn: <b>${fmtBig(best)} m</b></div>` : ''}
    ${store.get('explore', false) ? `<button class="linkbtn exLink" id="toExplore">${MINI.map}Khám phá thành phố</button>` : `<button class="linkbtn exLink locked" id="toExplore" disabled>${MINI.lock}Khám phá thành phố<small>Hoàn thành 1 ván để mở</small></button>`}
    <button class="linkbtn" id="toAbout">Giới thiệu</button>
    <button class="scrollHint" id="scrollHint" type="button" hidden>${store.get('explore', false) ? 'Kéo xuống: Khám phá thành phố' : 'Kéo xuống xem thêm'}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`);
  // on a short screen the explore button sits below the fold: a small nudge at the bottom until it comes into view
  { const hint = $('#scrollHint'), ex = $('#toExplore');
    const check = () => { if (!hint.isConnected) return; const p = panelEl.getBoundingClientRect(), r = ex.getBoundingClientRect(); hint.hidden = r.bottom <= p.bottom - 4; };
    panelEl.onscroll = check; setTimeout(check, 450); if (title._rs) removeEventListener('resize', title._rs); title._rs = check; addEventListener('resize', check);
    hint.onclick = () => ex.scrollIntoView({block: 'center', behavior: CALM ? 'auto' : 'smooth'}); }
  $('#sndT').onchange = e => { G.sound = e.target.checked; store.set('sound', G.sound); if (G.sound) tone(880, .08, 'triangle', .1); };
  $('#gfxT').onchange = e => { store.set('gfx', e.target.checked ? 'lite' : 'full'); location.reload(); };
  $('#start').onclick = () => store.get('tut', false) ? startGame() : startTutorial(); $('#toAbout').onclick = () => about(title); $('#toExplore').onclick = explore;
}
function about(back) {
  const rings = [34, 58, 82, 106, 130, 154].map(r => `<rect x="${170 - r}" y="${100 - r}" width="${2 * r}" height="${2 * r}" rx="${Math.round(r * .32)}"/>`).join('');
  panel(`<div class="tdtop">${TD_BRAND}<button class="tdi" id="abInfo" aria-label="Thông tin">i</button></div>
    <div class="tdh"><svg class="tdrings" viewBox="0 0 200 200" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">${rings}</svg><img class="tdkc" src="${TD_KEYS_W}" alt="">
      <div class="tdt"><small>MOMO TECHDAY 2026</small><h2>Imagine<br>The Future<br>Workspace</h2><span>Human centered ✦ AI powered</span></div></div>
    <div class="tdacts"><div><i>✦</i><b>Tech Contest</b><small>Cuộc thi AI cho sinh viên</small></div><div><i>✦</i><b>TechDay</b><small>Khám phá AI phía sau MoMo</small></div><div><i>✦</i><b>MoMo Talent 2027</b><small>Tài năng công nghệ trẻ</small></div></div>
    <a class="tdlink" href="https://techday.momo.vn/" target="_blank" rel="noopener"><img src="${TD_KEYS}" alt=""><span><b>Khám phá TechDay</b><small>techday.momo.vn</small></span><i>→</i></a>
    <button class="go alt" id="abBack">Quay lại</button>
    <p class="tdsecret" id="abSecret" hidden>Cache Lăn · Bùi Việt Dũng, Core Service · đồ hoạ tham khảo <a href="https://github.com/QingTian1927/rune-race" target="_blank" rel="noopener">Rune Race</a></p>`);
  $('#abBack').onclick = back;
  $('#abInfo').onclick = () => { const p = $('#abSecret'); p.hidden = !p.hidden; if (!p.hidden) p.scrollIntoView({block: 'nearest', behavior: 'smooth'}); };
}
function startGame() {
  endTutorial();
  ac(); closePanel(); try { window.focus(); } catch (e) {} input.keys.clear(); buildCity(); resetBalls(); updateCamera(0, true);
  G.t = DUR; G.lastSec = DUR + 1; G.mode = 'count'; G.ended = 0; G.dead = null; G.prevR = undefined; G.pGrow = 0; G.rivalsEaten = 0; G.quizM = 0; G.path = []; G.pathT = 0; endCineCleanup(); G.slow = 0; G.seek = null; seek.on = false; seek.ended = 0; G.tapNudge = 0; wallTip = false; collNew = 0; G.phewAt = -9; callEl.hidden = true; hudKey = ''; comboEl.hidden = true; endFever(); $('#tags').hidden = false; hud(); $('#hud').classList.remove('off');
  G.fevers = 0; G.bites = 0; G.rage = 0; G.counters = 0; G.rageAt = 0; G.missM = 0; missPick(); rageUI(); { const mb = $('#missBar'); if (mb) mb.hidden = true; }
  const c = $('#count'); let n = 3;
  const tick = () => {
    if (G.mode !== 'count') { c.hidden = true; return; }
    c.innerHTML = `<span>${n > 0 ? n : 'Lăn!'}</span>`; tone(n > 0 ? 520 : 880, .12, 'triangle', .12, 1.05);
    if (n-- > 0) setTimeout(tick, 650); else { G.mode = 'play'; setTimeout(() => { c.hidden = true; }, 600); if (DESK || !store.get('seen', false)) $('#hint').hidden = false; }
  };
  missDeal(() => { if (G.mode !== 'count') return; c.hidden = false; tick(); });
}
/* ---------------- payback: get bitten and you get "Cay" (up to 3). With some Cay, dash into a rival your size or bigger
   (not one big enough to swallow you) to bite it back. Weaker than their bites: the rival loses 5–8 % and some of its
   load, you get a third of that; at most 3 a game, 8 s apart. The rival yelps and keeps away from you for a while. */
const RAGE_MAX = 3, RAGE_MAXUSE = 3, RAGE_CD = 8;
const rageReady = () => G.mode === 'play' && (G.rage || 0) > 0 && (G.counters || 0) < RAGE_MAXUSE && G.clock >= (G.rageAt || 0);
function rageGain() {
  if (G.mode !== 'play' || (G.counters || 0) >= RAGE_MAXUSE) return; G.rage = Math.min(RAGE_MAX, (G.rage || 0) + 1); rageUI(true);
  if (!store.get('rageTip', false)) { store.set('rageTip', true); if (G.tut) return;   // the tutorial explains it itself
    setTimeout(() => { if (G.mode === 'play') toast('CAY QUÁ?', DESK ? 'Bấm Space để lao vào Cache vừa cắn và cắn trả!' : 'Bấm nút lướt để lao vào Cache vừa cắn và cắn trả!', 'lvl'); }, 1300); }
}
const TEETH = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5h18l-2.2 4-2.3-3.2-2.2 3.4L12 8.3l-2.3 3.4-2.2-3.4-2.3 3.2L3 7.5Zm0 9h18l-2.2-4-2.3 3.2-2.2-3.4-2.3 3.4-2.3-3.4-2.2 3.4-2.3-3.2L3 16.5Z" fill="currentColor"/></svg>';
function rageUI(pop) {
  let el = $('#rage');
  if (!el) { el = document.createElement('div'); el.id = 'rage'; el.className = 'cay'; el.setAttribute('aria-label', 'Cay: lướt vào Cache để cắn trả'); el.innerHTML = `<i class="rt">${TEETH}</i><span class="rd"><i></i><i></i><i></i></span>`; document.body.appendChild(el); }
  const show = G.mode === 'play' && (G.rage || 0) > 0 && (G.counters || 0) < RAGE_MAXUSE, cd = G.clock < (G.rageAt || 0);
  if (el.hidden === show) el.hidden = !show;
  el.classList.toggle('cd', cd); el.querySelectorAll('.rd i').forEach((d, i) => d.classList.toggle('on', i < (G.rage || 0)));
  const db = $('#dashBtn'); if (db) db.classList.toggle('cayOn', show && !cd);
  if (show && db && !db.hidden) { const r = db.getBoundingClientRect(); if (r.height) { el.style.bottom = Math.round(innerHeight - r.top - 11) + 'px'; el.style.right = Math.round(innerWidth - r.right + r.width / 2 - el.offsetWidth / 2) + 'px'; } }   // sits just above the dash button, wherever that is
  if (pop && show) { el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); }
}
function counterBite(rv) {
  G.rage--; G.counters = (G.counters || 0) + 1; G.rageAt = G.clock + RAGE_CD;
  const r0 = rv.rT; rv.rT = Math.max(rv.r0 || .4, rv.rT * (1 - rnd(.05, .08))); const lost = r0 - rv.rT;
  knockOff(rv, Math.min(10, rv.items.length));
  const m0 = B.rT * M_PER_R; B.rT += lost * .33; const got = B.rT * M_PER_R - m0;   // a third of what it lost
  rv.tired = rnd(15, 20); rv.bitesLeft = bitesFor(rv); rv.goal = {flee: true}; rv.think = 1.6; rv.chaseT = 0; rv.seekT = 0; rv.bitNow = true;
  shoutAt(rv.x, rv.r * 2.2, rv.z, rv.pers === 'tease' ? pick(['Thôi không chơi với cậu nữa!', 'Hứ! Giận rồi!', 'Đau mà!']) : pick(['Ui da!', 'Dám cắn tao hả?', 'Á! Chạy thôi!']));
  floatLabel(`Trả đũa! + ${got.toLocaleString('vi-VN', {maximumFractionDigits: 1})} m`, true, true);
  if (!CALM) { const [x, y] = screenOf(rv.x, rv.r, rv.z), [, y2] = screenOf(rv.x, rv.r * 2, rv.z), w = Math.max(84, Math.min(190, Math.abs(y - y2) * 2.2));
    const el = fxSpawn('bite big counter', JAWS('#f95396'), x, y, w, 520); el.style.setProperty('--th', Math.round(w * .16) + 'px'); for (let k = 0; k < 9; k++) sparkle(x, y, false, 70, 30); }
  callout('TRẢ ĐŨA!', 'gold', true); sfx.bite(); buzz([30, 20, 50]); G.punch = .25; G.shake = .3; rageUI();
}
/* ---------------- missions: three little goals a game (one easy, one medium, one hard), dealt like cards before the
   countdown. Only things this city really has enough of, nothing out of reach for your level. Done = a few bonus metres
   at the end (like the quiz; not if you get swallowed). ---------------- */
const MISS_M = [.3, .6, 1.5, .5], MISS_PEN = [0, 0, .5, 0], TIER = ['Dễ', 'Vừa', 'Khó', 'Đặc biệt'], COST = [1, 2, 2, 1], BUDGET = 2;   // pick within 2 points: two easy ones, or one medium or hard
const mB = q => q.bonus ?? MISS_M[q.tier], mC = q => q.cost ?? COST[q.tier];   // a mission may carry its own bonus and cost (the four landmarks)
const MS = {list: []};
const CAT_WORD = {'đồ ăn vặt': 'món ăn vặt', 'cây cối': 'cây', 'đồ lặt vặt': 'đồ lặt vặt', 'thú cưng': 'thú cưng', 'hội meme': 'bạn hội meme', 'bạn đi ké': 'người đi đường', 'ô tô': 'ô tô', 'xe cộ': 'xe hai bánh', 'nhà': 'ngôi nhà', 'quán xá': 'quán', 'cao ốc': 'cao ốc', 'động vật': 'con vật'};
const MI_ICON = {
  sync: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 8.5A7.5 7.5 0 0 0 5.4 7.2M5 15.5a7.5 7.5 0 0 0 13.6 1.3" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M19.5 3.5v5h-5M4.5 20.5v-5h5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  replica: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.6 8.8a3.4 3.4 0 1 1 4.9 3.05c-.85.42-1.5 1.15-1.5 2.1v.55" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/></svg>',
  combo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 2.5 5 13.5h6l-1.5 8 8.5-11h-6l1.5-8Z" fill="currentColor"/></svg>',
  fever: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.5 3.6 4.5 5.6 4.5 10a4.5 4.5 0 0 1-9 0c0-2 .9-3.4 2-4.6.3 1.6 1 2.6 2 3.1-.6-3.2.3-6 .5-8.5Z" fill="currentColor"/></svg>',
  size: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 13V9M10 2.5h4" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  clean: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 4.5 5.5v6c0 4.6 3.2 8.3 7.5 10 4.3-1.7 7.5-5.4 7.5-10v-6L12 2.5Z" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/><path d="m8.5 12 2.5 2.5 4.5-5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
};
const lc1 = t => t.charAt(0).toLowerCase() + t.slice(1);
function missPick() {
  const best = store.get('best', 0), live = city.objs.filter(o => o.alive && !o.k.landmark), byLabel = new Map(), byCat = new Map();
  for (const o of live) { byLabel.set(o.k.label, (byLabel.get(o.k.label) || []).concat([o.k])); byCat.set(o.k.cat, (byCat.get(o.k.cat) || 0) + 1); }
  const pool = [[], [], []], need = k => k.s / EAT * M_PER_R;   // metres you need to be to swallow it
  // a number of one particular thing
  // (easy ones only from the small stuff lying about everywhere; people and pets wander, so those are medium at best)
  const LITTER = ['đồ ăn vặt', 'đồ lặt vặt', 'cây cối'];
  byLabel.forEach((ks, label) => { const k = ks[0], m = need(k), n = ks.length; if (!COLL_SET.has(label) || k.id === 'catQ') return;   // (the cat has a mission of its own)
    if (m <= 1.6 && n >= 60 && LITTER.includes(k.cat)) pool[0].push({type: 'eat', label, n: Math.min(25, Math.floor(n * .35)), icon: k});
    else if (m > 1.6 && m <= 5.6 && n >= 10) pool[1].push({type: 'eat', label, n: Math.min(5, Math.floor(n * .5)), icon: k});
    else if (m > 5.6 && m <= 11 && n >= 6) pool[1].push({type: 'eat', label, n: Math.min(4, Math.floor(n * .5)), icon: k}); });   // big things: medium, not hard
  // a number from one family
  const fam = (cat, n, t) => { const c = byCat.get(cat) || 0; if (c >= n * 1.5) { const k = live.find(o => o.k.cat === cat).k; pool[t].push({type: 'cat', cat, n, icon: k}); } };
  // (a good run swallows a couple of thousand things, so the families need big numbers to mean anything)
  fam('đồ ăn vặt', 60, 0); fam('cây cối', 100, 0); fam('đồ lặt vặt', 100, 0);
  fam('thú cưng', 12, 1); fam('hội meme', 12, 1); fam('bạn đi ké', 40, 1); fam('ô tô', 20, 1); fam('xe cộ', 20, 1);
  fam('nhà', 15, 1); fam('quán xá', 80, 1);
  // skill. The frenzy piles up combos by the hundred and comes round often, so these numbers are far bigger than they look.
  // Hard means hard: tuned so that a strong run (a bot that plays well) manages it only about one time in eight
  pool[0].push({type: 'combo', n: 200}, {type: 'fever', n: 2});
  pool[1].push({type: 'combo', n: 700}, {type: 'fever', n: 4}, {type: 'size', m: 18, by: 40});
  const land = id => city.landmarks.find(o => o.k.id === id);
  if (best >= 10) {   // the giant piggy bank, the wallet and Tím: a stretch for most, fine for anyone who has been that big
    for (const id of ['pigM', 'walletM']) { const o = land(id); if (o) pool[1].push({type: 'eat', label: o.k.label, n: 1, icon: o.k, land: true}); }
    if (rivals[2]) pool[1].push({type: 'rival', rv: rivals[2], n: 1});
  }
  if (best >= 15) {
    pool[2].push({type: 'combo', n: 2500}, {type: 'fever', n: 10}, {type: 'size', m: 30, by: 50}, {type: 'clean', m: 25});
    const momo = land('momo'); if (momo) pool[2].push({type: 'eat', label: momo.k.label, n: 1, icon: momo.k, land: true, by: 40});
    if (best >= 25 && rivals[3]) pool[2].push({type: 'rival', rv: rivals[3], n: 1});   // Lá: only 35 m will do
  } else {
    pool[2].push({type: 'combo', n: 1200}, {type: 'fever', n: 6}, {type: 'size', m: 22, by: 50}, {type: 'clean', m: 15});
    if (rivals[2]) pool[2].push({type: 'rival', rv: rivals[2], n: 1});
    const pig = land('pigM'); if (pig) pool[2].push({type: 'eat', label: pig.k.label, n: 1, icon: pig.k, land: true, by: 50});
  }
  const pickOne = (t, used) => { const opts = pool[t].filter(q => !used.has(q.type === 'cat' ? 'cat' : q.type) && !(q.type === 'eat' && [...used].includes('eat:' + q.label))); return opts.length ? Object.assign({}, pick(opts)) : null; };
  // three cards: always a hard one to be tempted by, and two easier ones (both easy half the time, so "two easy" is a real choice)
  const tiers = Math.random() < .5 ? [0, 0, 2] : [0, 1, 2], used = new Set();
  MS.deal = tiers.map(t => { const q = pickOne(t, used); if (!q) return null; used.add(q.type === 'cat' ? 'cat' : q.type); if (q.type === 'eat') used.add('eat:' + q.label);
    return Object.assign(q, {tier: t, have: 0, done: false, fail: false, text: missText(q)}); }).filter(Boolean);
  // now and then a special one in place of an easy card: Schrödinger's cat. How many have you swallowed? Nobody knows until the box is opened
  // or, for players who have been 20 m, the big one in place of the hard card: swallow all four MoMo landmarks
  const LANDS = [['walletM', 'Ví MoMo'], ['primary', 'Tháp Primary'], ['pigM', 'Heo đất'], ['momo', 'Toà MoMo']], hi = MS.deal.findIndex(q => q.tier === 2);
  if (best >= 20 && hi >= 0 && LANDS.every(([id]) => { const o = land(id); return o && o.alive; }) && Math.random() < .2)
    MS.deal[hi] = {type: 'lands', labels: LANDS.map(([id]) => KINDS[id].label), short: LANDS.map(([, n]) => n), got: [], n: 4, icon: KINDS.momo, tier: 3, cost: 2, bonus: 2.5, have: 0, done: false, fail: false, text: 'Nuốt trọn 4 biểu tượng MoMo', note: 'Toà MoMo, tháp Primary, heo đất, ví MoMo'};
  const cats = live.filter(o => o.k.id === 'catQ').length, has = (id, n = 1) => live.filter(o => o.k.id === id).length >= n, SP = [];
  if (cats >= 4) SP.push({type: 'eat', label: KINDS.catQ.label, n: 3, icon: KINDS.catQ, quantum: true, text: 'Mở 3 hộp mèo của Schrödinger', note: 'Nuốt mấy con rồi? Mở hộp mới biết'});
  // the meme specials: one funny rule each, +1 m
  if ((byCat.get('thú cưng') || 0) >= 6) SP.push({type: 'vegan', n: 30, icon: KINDS.dogCorgi, text: 'Bạn của muôn loài', note: 'Không nuốt con thú cưng nào trong 30 giây đầu'});
  if (has('memeUncle') && has('memeGym')) SP.push({type: 'order', labels: [KINDS.memeUncle.label, KINDS.memeGym.label], n: 2, icon: KINDS.memeGym, text: 'Hành trình giảm mỡ', note: 'Nuốt chú ba lỗ bụng bia trước, anh gym tay to sau'});
  if (has('memeDino') && has('memeBanana')) SP.push({type: 'pair', labels: [KINDS.memeDino.label, KINDS.memeBanana.label], at: [0, 0], n: 2, icon: KINDS.memeDino, text: 'Cặp đôi hoàn hảo', note: 'Nuốt khủng long và quả chuối cách nhau dưới 5 giây'});
  SP.push({type: 'sleep', n: 5, still: 0, icon: KINDS.memeSleepy, text: 'Ngủ gật giữa ca', note: 'Đứng yên 5 giây liền mà không bị cắn'});
  if (has('memeDeadline', 2)) SP.push({type: 'deploy', label: KINDS.memeDeadline.label, n: 1, icon: KINDS.memeDeadline, text: 'Deploy chiều thứ Sáu', note: 'Nuốt dân chạy deadline trong 10 giây cuối', doneMsg: 'Deploy thành công!'});
  SP.push({type: 'hit', n: 30, svg: 'combo', text: 'Cache hit 100%', note: 'Giữ combo không đứt 30 giây liền'});
  // "Replica's secret": a blind pick. The real mission (a medium or hard one) only syncs in 10 s into the run
  { const inner = pool[1].concat(pool[2]).filter(q => q.type !== 'clean'); if (inner.length) { const iq = Object.assign({}, pick(inner)); iq.text = missText(iq);
    SP.push({type: 'replica', inner: iq, svg: 'replica', bonus: 1.5, text: 'Bí mật của Replica', note: 'Dữ liệu đang đồng bộ… Nhiệm vụ hiện sau 10 giây'}); } }
  if (SP.length && !MS.deal.some(q => q.tier === 3) && Math.random() < .35)
    MS.deal[0] = Object.assign(pick(SP), {tier: 3, have: 0, done: false, fail: false});
  for (const q of MS.deal) if (q.tier === 3 && !q.quantum && q.bonus == null) q.bonus = 1;
  MS.list = [];
}
function missText(q) {
  return q.type === 'eat' ? (q.n > 1 ? `Nuốt ${q.n} ${lc1(q.label)}` : `Nuốt ${q.land ? q.label : lc1(q.label)}`) + (q.by ? ` trước giây ${q.by}` : '')
    : q.type === 'clean' ? `Lớn tới ${q.m} m mà không bị cắn lần nào`
    : q.type === 'cat' ? `Nuốt ${q.n} ${CAT_WORD[q.cat] || q.cat}` : q.type === 'combo' ? `Đạt combo x${q.n}`
    : q.type === 'fever' ? (q.n > 1 ? `Vào chế độ cuồng ${q.n} lần` : 'Vào chế độ cuồng') : q.type === 'size' ? `Lớn tới ${q.m} m trước giây ${q.by}` : `Nuốt ${q.rv.name}`;
}
// the meme specials that react to what you swallow
const missFail = (q, msg) => { q.fail = true; missPill(q, true); callout(msg, 'small', true); tone(220, .2, 'sawtooth', .05, .6); };
const MEME_EAT = {
  vegan: (q, label, cat) => { if (cat === 'thú cưng') { q.victim = label; missFail(q, `${label} đã bị hy sinh!`); } },
  order: (q, label) => { if (label === q.labels[0] && !q.have) { q.have = 1; missPill(q, true); }
    else if (label === q.labels[1]) { if (q.have) missDone(q); else if (!q.warned) { q.warned = true; callout('Tập ngược rồi! Chú ba lỗ trước', 'small', true); } } },
  pair: (q, label) => { const k = q.labels.indexOf(label); if (k < 0) return; q.at[k] = G.clock;
    if (q.at[1 - k] && G.clock - q.at[1 - k] <= 5) missDone(q); else { q.have = 1; missPill(q, true); callout('Còn 5 giây tìm nửa kia!', 'small', true); } },
  deploy: (q, label) => { if (label !== q.label) return; if (G.t <= 10) missDone(q); else missFail(q, 'Deploy sớm quá, production toang!'); },
};
function missEat(label, cat) {
  if (G.mode !== 'play') return;
  for (const q of MS.list) if (!q.done && !q.fail && MEME_EAT[q.type]) MEME_EAT[q.type](q, label, cat);
  for (const q of MS.list) if (!q.done && ((q.type === 'eat' && q.label === label) || (q.type === 'cat' && q.cat === cat) || (q.type === 'rival' && q.rv.name === label) || (q.type === 'lands' && q.labels.includes(label) && !q.got.includes(label)))) { if (q.type === 'lands') q.got.push(label); q.have++; if (q.quantum) { missRattle(q); continue; } if (q.have >= q.n) missDone(q); else missPill(q); }   // the cat: counted, but nobody looks until the end
}
function missTick() {
  const el = DUR - G.t, mNow = B.rT * M_PER_R;
  for (const q of MS.list) { if (q.done || q.fail) continue;
    if (q.type === 'replica') { const pb = document.querySelector(`#missBar .mpill[data-i="${MS.list.indexOf(q)}"] .mbar`); if (pb) pb.style.width = Math.min(100, (DUR - G.t) * 10) + '%';
      if (DUR - G.t >= 10) {   // the replica catches up: the real mission appears
        const iq = q.inner; Object.assign(q, {icon: null, svg: null}, iq, {tier: 3, bonus: 1.5, secret: true, note: null, have: 0, done: false, fail: false}); delete q.inner;
        missBar(); { const nb = document.querySelector(`#missBar .mpill[data-i="${MS.list.indexOf(q)}"]`); if (nb) nb.classList.add('flip'); } callout('Replica đã cập nhật!', 'gold', true); tone(988, .08, 'triangle', .06); tone(1319, .1, 'triangle', .06, 1, .08); } continue; }
    if (q.type === 'sleep') {   // standing still: a doze. Moving or being bitten wakes you
      const still = Math.hypot(B.vx, B.vz) < .35 && (G.bites || 0) === (q.b0 ?? (q.b0 = G.bites || 0));
      const dt = Math.min(.25, G.clock - (q.lt ?? G.clock)); q.lt = G.clock;
      if (!still) { q.still = 0; q.b0 = G.bites || 0; } else { q.still += dt; if (G.clock - (q.zAt || 0) > 1.1) { q.zAt = G.clock; shoutAt(B.x, B.r * 2.2, B.z, 'z z z'); } }
      const h = Math.min(q.n, Math.floor(q.still)); if (h !== q.have) { q.have = h; if (h >= q.n) missDone(q); else missPill(q); } continue; }
    if (q.type === 'hit') {   // an unbroken combo, timed
      if (B.combo > 0) { if (q.t0 == null) q.t0 = G.clock; } else { if (q.have >= 3) callout('Cache miss!', 'small', true); q.t0 = null; }
      const h = q.t0 == null ? 0 : Math.min(q.n, Math.floor(G.clock - q.t0)); if (h !== q.have) { q.have = h; if (h >= q.n) missDone(q); else missPill(q); } continue; }
    if (q.type === 'vegan') { const h = Math.min(q.n, Math.floor(DUR - G.t)); if (h !== q.have) { q.have = h; if (h >= q.n) missDone(q); else missPill(q); } continue; }   // no pet harmed for 30 s
    if (q.type === 'pair' && q.have && G.clock - Math.max(...q.at) > 5) { q.have = 0; q.at = [0, 0]; missPill(q); continue; }
    if (q.type === 'combo') { const h = Math.min(q.n, B.maxCombo || 0); if (h !== q.have) { q.have = h; if (h >= q.n) missDone(q); else missPill(q); } }
    else if (q.type === 'fever') { const h = Math.min(q.n, G.fevers || 0); if (h !== q.have) { q.have = h; if (h >= q.n) missDone(q); else missPill(q); } }
    else if (q.type === 'eat' && q.by && el > q.by) { q.fail = true; missPill(q); }
    else if (q.type === 'clean') { const h = Math.min(q.m, Math.floor(mNow)); if (G.bites > 0) { q.fail = true; missPill(q); } else if (mNow >= q.m) { q.have = q.m; missDone(q); } else if (h !== q.have) { q.have = h; missPill(q); } }
    else if (q.type === 'size') { const h = Math.min(q.m, Math.floor(mNow)); if (mNow >= q.m && el <= q.by) { q.have = q.m; missDone(q); } else if (el > q.by) { q.fail = true; missPill(q); } else if (h !== q.have) { q.have = h; missPill(q); } } }
}
function missDone(q) {
  q.done = true; q.have = q.n || q.m; missPill(q, true);
  callout(q.quantum ? `Hộp đã mở: mèo… vẫn ổn! +${fmtBig(mB(q))} m` : `${q.doneMsg || 'Xong nhiệm vụ!'} +${fmtBig(mB(q))} m`, 'gold', true); tone(1175, .08, 'triangle', .06); tone(1568, .12, 'triangle', .06, 1, .09); buzz([15, 40, 25]);
}
const missIcon = (q, sz) => q.icon ? `<canvas width="${TH}" height="${TH}" style="width:${sz}px;height:${sz}px"></canvas>` : q.type === 'rival' ? `<i class="mball" style="background:${RIVALS[q.rv.k][1]}"></i>` : `<span class="msvg">${MI_ICON[q.svg || q.type]}</span>`;
const missPaint = (root, q) => { const cv = root.querySelector('canvas'); if (cv && q.icon) cv.getContext('2d').putImageData(thumbDraw(q.icon), 0, 0); };
// the three pills under the HUD
function missBar() {
  let bar = $('#missBar'); if (!bar) { bar = document.createElement('div'); bar.id = 'missBar'; bar.className = 'missBar'; document.body.appendChild(bar); }
  bar.innerHTML = MS.list.map((q, i) => q.type === 'replica' ? `<button class="mpill t3 rep" data-i="${i}" aria-label=""><span class="msvg">${MI_ICON.sync}</span><b></b><i class="mbar"></i></button>`   // still syncing: a spinning icon and a bar that fills over 10 s
    : `<button class="mpill t${q.tier}" data-i="${i}" aria-label="">${missIcon(q, 22)}<b></b></button>`).join('');
  bar.querySelectorAll('.mpill').forEach(b => { const q = MS.list[+b.dataset.i]; missPaint(b, q); b.setAttribute('aria-label', q.text); missPill(q);
    b.onclick = e => { e.stopPropagation(); missTip(q, b); }; });
  document.body.classList.toggle('hasMiss', MS.list.length > 0); bar.hidden = !MS.list.length; return bar;
}
const missRattle = q => { const b = document.querySelector(`#missBar .mpill[data-i="${MS.list.indexOf(q)}"]`); if (!b) return; b.classList.remove('rattle'); void b.offsetWidth; b.classList.add('rattle'); tone(260, .05, 'square', .03, .8); tone(300, .05, 'square', .03, .8, .07); };   // something in the box...
function missPill(q, pop) {
  const i = MS.list.indexOf(q), b = document.querySelector(`#missBar .mpill[data-i="${i}"]`); if (!b) return;
  b.querySelector('b').textContent = q.done ? '✓' : q.type === 'replica' ? '…' : q.fail && (q.type === 'vegan' || q.type === 'deploy') ? '✕' : q.type === 'sleep' || q.type === 'hit' || q.type === 'vegan' ? `${q.have}/${q.n} s` : q.type === 'size' || q.type === 'clean' ? `${q.have}/${q.m} m` : q.quantum ? `?/${q.n}` : `${q.have}/${q.n}`;   // the cat count stays in superposition
  b.classList.toggle('done', q.done); b.classList.toggle('fail', q.fail);
  if (pop) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
}
function missTip(q, b) {
  let tip = $('#missTip'); if (!tip) { tip = document.createElement('div'); tip.id = 'missTip'; tip.className = 'missTip'; document.body.appendChild(tip); }
  tip.textContent = `${q.note && !q.quantum ? q.text + ': ' + lc1(q.note) : q.text} · ${q.done ? 'Đã xong' : q.fail ? (MISS_PEN[q.tier] ? `Trượt rồi · −${fmtBig(MISS_PEN[q.tier])} m` : q.type === 'vegan' || q.type === 'deploy' ? 'Trượt rồi' : 'Hết giờ') : q.quantum ? 'đã nuốt ? con' : `+${fmtBig(mB(q))} m${MISS_PEN[q.tier] ? ` · trượt −${fmtBig(MISS_PEN[q.tier])} m` : ''}`}`; tip.hidden = false;
  const r = b.getBoundingClientRect(); tip.style.left = Math.min(innerWidth - 12, Math.max(12, r.left + r.width / 2)) + 'px'; tip.style.top = (r.bottom + 8) + 'px';
  clearTimeout(tip._t); tip._t = setTimeout(() => { tip.hidden = true; }, 1800);
}
// the deal: three face-down cards fly out of a deck and turn over; then you pick (2 points: two easy, or one medium or hard)
// and start (or after 30 s it starts by itself, with the easy one if you picked nothing). The picks shrink into the pills
function missDeal(then) {
  const D = MS.deal || []; if (!D.length || CALM || window.__autoDeal) { MS.list = D.filter(q => q.tier === 0 || q.tier === 3).slice(0, 1); missBar(); then(); return; }   // (__autoDeal: test builds only)
  const n = D.length, ov = document.createElement('div'); ov.className = 'deal';
  ov.innerHTML = `<div class="dealT">Nhiệm vụ ván này</div><div class="dealSub">Chọn trong <b>${BUDGET} điểm</b>: 2 nhiệm vụ dễ, hoặc 1 nhiệm vụ vừa hay khó</div>${store.get('dealTip', false) ? '' : '<div class="dealHint">Chạm vào thẻ để chọn · xong được cộng mét · thẻ <b>Cược</b> trượt sẽ bị trừ</div>'}
    <div class="dealRow n${n}">${D.map((q, i) => `<div class="dcard t${q.tier}" style="--i:${i};--m:${(n - 1) / 2}" data-i="${i}"><div class="din"><div class="dback"><i></i></div>
    <div class="dface"><span class="dtier">${TIER[q.tier]}</span>${MISS_PEN[q.tier] ? '<i class="dbadge">Cược</i>' : ''}<div class="dic">${missIcon(q, 60)}</div><p></p>${q.note ? '<em></em>' : ''}<small>+${fmtBig(mB(q))} m · ${mC(q)} điểm</small>${MISS_PEN[q.tier] ? `<b class="dbet">Trượt: −${fmtBig(MISS_PEN[q.tier])} m</b>` : ''}<i class="dpick">✓</i></div></div></div>`).join('')}</div>
    <div class="dealGo"><button class="go" type="button" disabled>Chọn nhiệm vụ</button><span>Tự bắt đầu sau <b>30</b> giây</span><button class="dealNo" type="button">Chơi không nhận nhiệm vụ</button></div><div class="dealSkip">Chạm để lật nhanh</div>`;
  document.body.appendChild(ov);
  const cards = [...ov.querySelectorAll('.dcard')], btn = ov.querySelector('.dealGo .go'), sel = new Set(), order = [];
  cards.forEach((c, i) => { const q = D[i]; c.querySelector('p').textContent = q.text; if (q.note) c.querySelector('em').textContent = q.note; missPaint(c, q); });
  const spent = () => [...sel].reduce((t, i) => t + mC(D[i]), 0);
  const refresh = () => {
    cards.forEach((c, i) => c.classList.toggle('on', sel.has(i)));
    btn.disabled = !sel.size; btn.textContent = sel.size ? `Bắt đầu với ${sel.size} nhiệm vụ` : 'Chọn nhiệm vụ';
  };
  const toggle = i => { if (state !== 'ready') return;
    if (sel.has(i)) { sel.delete(i); order.splice(order.indexOf(i), 1); }
    else { while (order.length && mC(D[i]) > BUDGET - spent()) sel.delete(order.shift());   // not enough points: the earlier picks make way
      sel.add(i); order.push(i); }
    tone(sel.has(i) ? 990 : 660, .05, 'triangle', .05); buzz(6); refresh(); };
  const T = []; let state = 'dealing', left = 30, iv = 0;
  const at = (ms, f) => T.push(setTimeout(f, ms));
  const ready = () => {
    if (state !== 'dealing') return; state = 'ready'; T.forEach(clearTimeout);
    cards.forEach(c => c.classList.add('dealt', 'flip')); ov.classList.add('ready'); refresh();
    iv = setInterval(() => { left--; const b = ov.querySelector('.dealGo b'); if (b) b.textContent = left; if (left <= 0) finish(true); }, 1000);   // time's up: go with what is picked, or with no mission at all
  };
  const finish = (none, skip) => {
    if (state !== 'ready' || (!sel.size && !none)) return; if (skip) { sel.clear(); order.length = 0; }   // skip: play without a mission
    state = 'done'; store.set('dealTip', true); T.forEach(clearTimeout); clearInterval(iv); removeEventListener('keydown', key, true);
    const chosen = [...sel].sort((a, b) => a - b); MS.list = chosen.map(i => D[i]); const bar = missBar(); bar.classList.add('wait');
    const pills = [...bar.querySelectorAll('.mpill')];
    cards.forEach((c, i) => { const k = chosen.indexOf(i), p = pills[k]; c.style.transition = 'transform .38s cubic-bezier(.5,0,.3,1), opacity .3s';
      if (!p) { c.style.opacity = '0'; c.style.transform += ' translateY(40px) scale(.9)'; return; }
      const a = c.getBoundingClientRect(), b = p.getBoundingClientRect();
      c.style.transform = `translate(${b.left + b.width / 2 - (a.left + a.width / 2)}px,${b.top + b.height / 2 - (a.top + a.height / 2)}px) scale(${b.height / a.height})`; c.style.opacity = '0'; });
    ov.classList.add('out'); tone(660, .08, 'triangle', .06, 1.4);
    setTimeout(() => { bar.classList.remove('wait'); ov.remove(); then(); }, 380);
  };
  ov.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation();
    if (state === 'dealing') { ready(); return; }
    const c = e.target.closest('.dcard'); if (c) toggle(+c.dataset.i); else if (e.target.closest('.dealGo .go')) finish(); else if (e.target.closest('.dealNo')) finish(true, true); });
  const key = e => { e.preventDefault(); if (state === 'dealing') ready(); else if (e.key >= '1' && e.key <= String(n)) toggle(+e.key - 1); else if (e.key === 'Enter' || e.key === ' ') finish(); else if (e.key === 'Escape') finish(true, true); };   // on a computer: 1-3 to pick, Enter to go, Esc to play without one
  addEventListener('keydown', key, true);
  requestAnimationFrame(() => ov.classList.add('in'));
  cards.forEach((c, i) => {
    at(120 + i * 130, () => { c.classList.add('dealt'); noise(.09, .05, 2400, 'bandpass'); });
    at(700 + i * 260, () => { c.classList.add('flip'); tone(c.classList.contains('t3') ? 1568 : 880 + i * 220, .07, 'triangle', .06, 1.2); buzz(8); });
  });
  at(700 + n * 260 + 450, ready);
}
const QBOX = '<svg viewBox="0 0 24 24" aria-hidden="true"><g class="cat"><path d="M8 13V7.6l2.3 2.1h3.4L16 7.6V13" fill="#fff" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="10.6" cy="11.2" r=".9" fill="currentColor"/><circle cx="13.4" cy="11.2" r=".9" fill="currentColor"/></g><g class="dust"><circle cx="8" cy="6" r="1.3"/><circle cx="12" cy="4.2" r="1.6"/><circle cx="16" cy="6" r="1.3"/></g><path d="M4.5 12.5h15v8h-15z" fill="#fff" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path class="lid" d="M3 9.5h18v3H3z" fill="#fff" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
// the end of the run: shake each Schrödinger box, then open it
function openBoxes() {
  document.querySelectorAll('.qrow').forEach((r, k) => {
    const i = r.querySelector('.qbox'), sm = r.querySelector('small'), alive = r.dataset.q === 'alive', n = r.dataset.n;
    const show = () => { i.classList.remove('shake'); i.classList.add('open', alive ? 'alive' : 'empty'); r.classList.toggle('done', alive);
      sm.textContent = alive ? `Mèo vẫn ổn! Đã nuốt ${n} con` : `Hộp trống… đã nuốt ${n} con`;
      if (alive) { tone(1047, .08, 'triangle', .06); tone(1397, .12, 'triangle', .06, 1, .08); } else tone(220, .16, 'sine', .05, .7); };
    if (CALM) { show(); return; }
    setTimeout(() => { if (!r.isConnected) return; i.classList.add('shake'); sm.textContent = 'Đang mở hộp…'; tone(300, .05, 'square', .03, .8); tone(340, .05, 'square', .03, .8, .2); tone(320, .05, 'square', .03, .8, .4); setTimeout(() => r.isConnected && show(), 800); }, 250 + k * 500);
  });
}
function missResults(dead) {
  if (!MS.list.length) return '';
  const n = MS.list.filter(q => q.done).length;
  return `<div class="mres"><div class="mrh"><b>Nhiệm vụ ${n}/${MS.list.length}</b><span class="${!dead && G.missM < 0 ? 'neg' : ''}">${dead ? 'Bị nuốt nên không được cộng' : G.missM ? `${G.missM > 0 ? '+' : '−'}${fmtBig(Math.abs(G.missM))} m` : 'Chưa xong nhiệm vụ nào'}</span></div>
    ${MS.list.map(q => { const bet = !dead && !q.done && MISS_PEN[q.tier];
      if (q.quantum) return `<div class="mrow qrow" data-q="${q.done ? 'alive' : 'empty'}" data-n="${q.have}"><i class="qbox">${QBOX}</i><span>${q.text.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')}<small>Hộp chưa mở…</small></span><em>${TIER[q.tier]}</em></div>`;
      return `<div class="mrow ${q.done ? 'done' : bet ? 'lost' : ''}"><i>${q.done ? '✓' : bet ? '✕' : '·'}</i><span>${q.text.replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';')}${q.quantum ? `<small>Mở hộp: ${q.done ? 'mèo vẫn ổn' : 'hộp trống'}, đã nuốt ${q.have} con</small>` : q.type === 'vegan' && q.victim ? `<small>Đã lỡ nuốt ${lc1(q.victim)}</small>` : q.secret ? '<small>Từ Bí mật của Replica</small>' : q.type === 'replica' ? '<small>Chưa kịp đồng bộ</small>' : q.type === 'lands' ? `<small>${q.short.map((n, k) => (q.got.includes(q.labels[k]) ? '✓ ' : '') + n).join(' · ')}</small>` : bet ? `<small>${pick(['Dám chọn mà chưa dám làm!', 'Cược thua rồi, ván sau gỡ nhé!', 'Khó thật đấy nhỉ?'])}</small>` : ''}</span><em>${bet ? `−${fmtBig(MISS_PEN[q.tier])} m` : TIER[q.tier]}</em></div>`; }).join('')}</div>`;
}
/* ---------------- first-time tutorial: how to move, eat and dash. Once, skippable, the clock does not run ---------------- */
const tutEl = $('#tut'), handEl = $('#tutHand');
const TUT = () => [
  {k: 'Di chuyển', t: DESK ? '<b>WASD</b> hoặc <b>phím mũi tên</b> để lăn. Lăn tới món có vòng sáng nhé.' : CTL === 'tap' ? '<b>Chạm</b> vào món có vòng sáng. Bóng sẽ tự lăn tới và nuốt nó.' : '<b>Kéo nhẹ</b> về phía món có vòng sáng để lăn tới đó.', done: () => B.eaten >= 1},
  {k: 'Nuốt để lớn', t: 'Nuốt thêm <b>5 món nhỏ hơn bạn</b>. Đồ to hơn sẽ chặn bạn lại.' + (!DESK && CTL === 'tap' ? ' Bóng chỉ tự ăn tiếp 2 món, sau đó bạn chạm tiếp.' : ''), done: s => B.eaten - s.e0 >= 5},
  {k: 'Lướt', t: DESK ? 'Bấm <b>Space</b> để lướt thật nhanh.' : '<b>Chạm 2 lần</b> hoặc bấm nút <b>⚡</b> để lướt thật nhanh.', done: () => B.dash > 0},
  {k: 'Nuốt Cache đối thủ', t: 'Cache có nhãn <span class="ttag prey">ĂN ĐƯỢC</span> nhỏ hơn bạn. <b>Lăn vào nuốt nó!</b>', limit: 25,
    enter: s => { s.rv = tutRival(0, .55, 3); }, done: s => !s.rv || !s.rv.alive, hand: s => s.rv && s.rv.alive && screenOf(s.rv.x, s.rv.r, s.rv.z)},
  {k: 'Bị cắn? Cắn trả!', t: 'Cache có nhãn <span class="ttag danger">NÉ!</span> to hơn bạn: chạm vào là bị cắn, rơi đồ. Nó đang tới kìa!', limit: 50,
    enter: s => { s.rv = tutRival(2, 1.35, 4); s.ph = 'come'; s.b0 = G.bites || 0; G.rage = 0; G.rageAt = 0; G.counters = 0; },
    tick: s => { const T = s.rv; if (!T || !T.alive) { s.ph = 'run'; }
      if (s.ph === 'come') { const dx = B.x - T.x, dz = B.z - T.z, d = Math.hypot(dx, dz) || 1; T.vx = dx / d * 3.2; T.vz = dz / d * 3.2;   // it rolls at you...
        if ((G.bites || 0) > s.b0 || G.clock - s.t0 > 9) { if ((G.bites || 0) <= s.b0) bitten(T, 'light'); s.ph = 'pay'; s.tp = G.clock; T.tired = 99;   // ...bites (or we let it, if you kept away)
          tutText(DESK ? 'Bị cắn thì tích <b>Cay</b>. Giờ <b>lăn về phía Cache Tím rồi bấm Space</b> để lướt vào cắn trả!' : 'Bị cắn thì tích <b>Cay</b>, nút lướt có <b>viền đỏ</b>. <b>Lăn về phía Cache Tím rồi bấm lướt</b> để cắn trả!'); } }
      else if (s.ph === 'pay') { T.vx = T.vz = 0; if ((G.counters || 0) > 0 || G.clock - s.tp > 22) { s.ph = 'run'; } }   // it waits for your payback
      if (s.ph === 'run' && !s.tr) { s.tr = G.clock; if (T) { T.vx = T.vz = 0; } s.big = tutRival(3, 2.3, 5, true);
        tutText('Còn Cache có nhãn <span class="ttag deadly">CHẠY!</span> to gấp đôi bạn: <b>tránh thật xa</b>, chạm vào là bị nuốt!'); } },
    done: s => s.tr && G.clock - s.tr > 4.5,
    hand: s => { if (s.ph !== 'pay' || DESK) return null; const r = $('#dashBtn').getBoundingClientRect(); return r.width ? [r.left + r.width / 2, r.top + r.height / 2 + 10] : null; }},
  {k: 'Sẵn sàng!', t: 'Nuốt liên tục để vào <b>Chế độ cuồng</b>, lớn càng nhanh càng tốt. Bạn có <b>' + DUR + ' giây</b>!', done: () => false, last: true}
];
const tut = {on: false, step: 0, s: {}, tgt: null, steps: [], meet: false};
const tutText = h => { tutEl.querySelector('p').innerHTML = h; tutEl.classList.remove('pop'); void tutEl.offsetWidth; tutEl.classList.add('pop'); };
// bring one rival in for a lesson: the given size next to you, in front of the camera; the others stay out of it
function tutRival(k, q, dist, keep) {
  const rv = rivals.find(r => r.k === k); if (!rv) return null;
  rivals.forEach(r => { if (r !== rv && !(keep && !r.tutOff && r.alive)) r.tutOff = true; }); rv.tutOff = false;
  if (!rv.alive) return null; rv.rT = rv.r = Math.max(.12, B.r * q); rv.vx = rv.vz = 0; rv.tired = 99; rv.goal = null;
  // somewhere you can see it: below the ball (the lesson card sits on top), not under the dash button
  const W = innerWidth, H = innerHeight; let best = null;
  for (const f of [1, .8, .6, .45, .3]) for (const da of [0, .5, -.5, 1, -1, 1.4, -1.4]) {
    const a = G.camYaw + da + (k === 3 ? .7 : k === 2 ? -.3 : .2), d = B.r + rv.r + dist * f, x = B.x + Math.sin(a) * d, z = B.z + Math.cos(a) * d, [sx, sy] = screenOf(x, rv.r, z);
    if (sx > 50 && sx < W - 50 && sy > H * .42 && sy < H - 170) { best = [x, z]; break; } }
  if (!best) { const a = G.camYaw + .3, d = B.r + rv.r + 1; best = [B.x + Math.sin(a) * d, B.z + Math.cos(a) * d]; }
  [rv.x, rv.z] = best;
  $('#tags').hidden = false; tut.meet = true; return rv;
}
function startTutorial() {
  ac(); closePanel(); try { window.focus(); } catch (e) {} input.keys.clear(); resetBalls(); updateCamera(0, true);
  Object.assign(G, {t: DUR, mode: 'play', tut: true, ended: 0, slow: 0}); seek.on = false; hudKey = ''; hud(); $('#hud').classList.remove('off'); $('#tags').hidden = true; $('#hint').hidden = true;
  tut.on = true; tut.meet = false; tut.steps = TUT(); rivals.forEach(r => { r.tutOff = true; }); tutStep(0); tutEl.hidden = false;
}
function tutStep(n) {
  tut.step = n; const st = tut.steps[n]; tut.s = {e0: B.eaten, t0: G.clock}; tut.tgt = null;
  tutEl.querySelector('.tk').textContent = `${n + 1}/${tut.steps.length} · ${st.k}`; tutEl.querySelector('p').innerHTML = st.t;
  tutEl.querySelector('.dots').innerHTML = tut.steps.map((_, k) => `<i class="${k < n ? 'ok' : k === n ? 'on' : ''}"></i>`).join('');
  const go = tutEl.querySelector('.go'); go.hidden = !st.last && !st.info; go.textContent = st.info ? 'Hiểu rồi' : `Bắt đầu ${DUR} giây`; tutEl.querySelector('.skip').hidden = !!st.last;
  tutEl.classList.remove('pop'); void tutEl.offsetWidth; tutEl.classList.add('pop');
  if (n) { sfx.level(); sparkleAt3D(1); }
  if (st.enter) st.enter(tut.s);
}
function tutTick() {
  if (!tut.on) return; const st = tut.steps[tut.step];
  if (st.tick) st.tick(tut.s);
  if (st.done(tut.s) || (st.limit && G.clock - tut.s.t0 > st.limit)) { tutStep(tut.step + 1); return; }   // never stuck: a lesson moves on by itself after a while
  // step 1: point at one small thing close by
  if (tut.step === 0) {
    if (!tut.tgt || !tut.tgt.alive) { let bd = 1e9; tut.tgt = null; forNear(B.x, B.z, 6, o => { if (!o.alive || o.s > B.r * EAT) return; const d = Math.hypot(o.x - B.x, o.z - B.z); if (d > 1.6 && d < bd) { bd = d; tut.tgt = o; } }); }
    if (tut.tgt) { const [x, y] = screenOf(tut.tgt.x, 0, tut.tgt.z); handEl.hidden = false; handEl.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px)`; } else handEl.hidden = true;
  } else if (st.hand) { const p = st.hand(tut.s); if (p) { handEl.hidden = false; handEl.style.transform = `translate(${p[0].toFixed(0)}px,${p[1].toFixed(0)}px)`; } else handEl.hidden = true; }
  else handEl.hidden = true;
}
function endTutorial() { tut.on = false; tut.meet = false; G.tut = false; tutEl.hidden = true; handEl.hidden = true; }
tutEl.querySelector('.skip').onclick = () => { store.set('tut', true); startGame(); };
tutEl.querySelector('.go').onclick = () => { const st = tut.steps[tut.step]; if (st && st.info) tutStep(tut.step + 1); else { store.set('tut', true); startGame(); } };   // the read-only steps move on with a tap

function pause() {
  if (G.mode !== 'play') return; G.mode = 'pause'; input.active = false; input.x = input.y = 0; joy.hidden = true; tapDot.hidden = true; jid = null;
  panel(`<div class="kicker">TẠM DỪNG</div><h2>Cache đang nghỉ</h2><p>Cỡ hiện tại <b>${fmtM(B.rT)}</b> · còn <b>${Math.ceil(G.t)} giây</b>.</p>
    <label class="tog"><span>Âm thanh</span><input type="checkbox" id="sndT" ${G.sound ? 'checked' : ''}><i></i></label>
    ${DESK ? '' : `<div class="ctl"><span>Điều khiển</span><div class="seg"><button id="ctlP" class="${CTL === 'tap' ? 'on' : ''}">Chạm để đi</button><button id="ctlS" class="${CTL === 'stick' ? 'on' : ''}">Cần gạt</button></div></div>`}
    <button class="go" id="resume">Tiếp tục</button>${G.tut ? '' : '<button class="link" id="tutAgain">Xem lại hướng dẫn</button>'}<div class="row2"><button class="go alt" id="restart">Chơi lại</button><button class="go alt" id="home">Màn chính</button></div>`);
  $('#sndT').onchange = e => { G.sound = e.target.checked; store.set('sound', G.sound); };
  if (!DESK) { const setC = c => { CTL = c; store.set('ctl', c); $('#ctlP').classList.toggle('on', c === 'tap'); seek.on = false; $('#ctlS').classList.toggle('on', c === 'stick'); setHint(); }; $('#ctlP').onclick = () => setC('tap'); $('#ctlS').onclick = () => setC('stick'); }
  $('#resume').onclick = () => { closePanel(); G.mode = 'play'; };
  $('#restart').onclick = startGame; $('#home').onclick = () => { endTutorial(); buildCity(); resetBalls(); title(); };
  if ($('#tutAgain')) $('#tutAgain').onclick = () => { buildCity(); startTutorial(); };
}
$('#pauseBtn').onclick = pause;
document.addEventListener('visibilitychange', () => { if (document.hidden && G.mode === 'play') pause(); });
function endGame() {
  document.body.classList.remove('danger'); G.dangerOn = false;
  G.mode = 'end'; G.ended = G.clock; sfx.end(); $('#dashBtn').hidden = true; comboEl.hidden = true; endFever(); buzz([30, 60, 30]); store.set('seen', true);
  input.active = false; input.x = input.y = 0; joy.hidden = true; tapDot.hidden = true; $('#hint').hidden = true;
  if (G.dead) toast('BỊ NUỐT', `${G.dead.name} đã nuốt chửng Cache ${fmtM(B.rT)} của bạn`, 'lvl');
  else toast('HẾT GIỜ', 'Cache của bạn dài ' + fmtM(B.rT), 'lvl');
  setTimeout(G.dead ? results : quiz, G.dead ? 1900 : 1500);
}
/* the end shot: after the bonus question the camera pulls up and away from the ball in one long eased arc, turning a
   little, until the whole city is in view; the path you rolled is drawn on the ground as it goes, a beam marks where
   you ended up, then the results slide in while the camera keeps circling slowly behind them. Tap to skip. */
const CINE_HOLD = .3, CINE_FLY = 2.3, CINE_LOOK = 1.1, easeIO = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
function cityShot() {
  closePanel(); if (CALM) { results(); return; }
  const look0 = new THREE.Vector3(B.x, B.r * .6, B.z), d0 = camera.position.distanceTo(look0), yaw0 = G.camYaw;
  // the final framing: back off until the whole city (and you) fits on this screen, phone or laptop
  // ...but never so far that the edge of the countryside shows: every screen corner must still look down onto the land
  const yaw1 = yaw0 + .62, p1 = 1.15, cam = camera.clone(), pts3 = [[-H, -H], [H, -H], [H, H], [-H, H], [B.x, B.z]].map(([x, z]) => new THREE.Vector3(x, 0, z));
  const LAND = (LITE ? 95 : 150) + H * .55, ray = new THREE.Raycaster(), corner = new THREE.Vector2(), hit = new THREE.Vector3(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const place = d => { cam.position.set(Math.sin(yaw1) * Math.cos(p1) * d, Math.sin(p1) * d, Math.cos(yaw1) * Math.cos(p1) * d); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); };
  const fits = () => pts3.every(v => { const q = v.clone().project(cam); return Math.abs(q.x) < .9 && Math.abs(q.y) < .86; });
  const hidden = () => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([x, y]) => { ray.setFromCamera(corner.set(x, y), cam); return ray.ray.intersectPlane(ground, hit) && Math.max(Math.abs(hit.x), Math.abs(hit.z)) < LAND; });
  let d1 = 90; for (; d1 < 420; d1 += 5) { place(d1); if (fits()) break; }
  while (d1 > 70) { place(d1); if (hidden()) break; d1 -= 5; }
  G.cine = {t: 0, look0, d0, yaw0, yaw1, p0: .9, p1, d1, done: false, orbit: 0};
  document.body.classList.add('cine'); sfx.whoosh();
  if (TERR) TERR.receiveShadow = false; sun.shadow.bias = -.0015;
  // the trail: a flat pink ribbon, as wide as the ball was at each point, revealed from the start as the camera rises
  const pts = (G.path || []).concat([[B.x, B.z, B.r]]);
  if (pts.length > 1) {
    const pos = [], idx = [];
    pts.forEach(([x, z, r], i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; let tx = b[0] - a[0], tz = b[1] - a[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const w = .35 + r * .3; pos.push(x - tz * w, .09, z + tx * w, x + tz * w, .09, z - tx * w); if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k - 1, k + 1, k); } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.setDrawRange(0, 0);
    const trail = new THREE.Mesh(g, new THREE.MeshBasicMaterial({color: lin('#f95396'), transparent: true, opacity: .85, depthWrite: false, side: THREE.DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -2}));
    trail.renderOrder = 2; scene.add(trail); G.cine.trail = trail; G.cine.nIdx = idx.length;
    const dot = new THREE.Mesh(new THREE.CircleGeometry(.6 + pts[0][2] * .4, 20), new THREE.MeshBasicMaterial({color: 0xffffff, fog: false, depthWrite: false})); dot.rotation.x = -Math.PI / 2; dot.position.set(pts[0][0], .1, pts[0][1]); dot.renderOrder = 3; scene.add(dot); G.cine.dot = dot;
  }
  const beam = new THREE.Mesh(new THREE.CylinderGeometry(.5 + B.r * .25, .5 + B.r * .25, 1, 16, 1, true), new THREE.MeshBasicMaterial({color: lin('#f95396'), transparent: true, opacity: 0, depthWrite: false, fog: false, side: THREE.DoubleSide}));
  beam.position.set(B.x, 0, B.z); scene.add(beam); G.cine.beam = beam;
  const tag = document.createElement('div'); tag.className = 'cineTag'; tag.textContent = 'Bạn · ' + fmtM(B.rT); document.body.appendChild(tag); G.cine.tag = tag;
  G.cine.skip = e => { if (G.cine && !G.cine.done) { e.preventDefault(); G.cine.t = Math.max(G.cine.t, CINE_HOLD + CINE_FLY + CINE_LOOK); } };
  addEventListener('pointerdown', G.cine.skip, {capture: true});
}
function cineCamera(dt) {
  const c = G.cine; c.t += dt; const k = easeIO(Math.min(1, Math.max(0, (c.t - CINE_HOLD) / CINE_FLY)));
  const lx = c.look0.x * (1 - k), ly = c.look0.y * (1 - k), lz = c.look0.z * (1 - k);           // look from the ball towards the middle of the city
  const d = c.d0 * Math.pow(c.d1 / c.d0, k), yaw = c.yaw0 + (c.yaw1 - c.yaw0) * k + c.orbit, pitch = c.p0 + (c.p1 - c.p0) * k;
  camera.position.set(lx + Math.sin(yaw) * Math.cos(pitch) * d, ly + Math.sin(pitch) * d, lz + Math.cos(yaw) * Math.cos(pitch) * d); camera.lookAt(lx, ly, lz);
  // far away, the flat layers of the ground (plots, roads, kerbs) sit too close in depth and start to flicker: push the near plane out with the camera
  { const near = Math.max(.3, d * .25), far = Math.max(500, d * 2 + 120); if (Math.abs(camera.near - near) > .01 || camera.far !== far) { camera.near = near; camera.far = far; camera.updateProjectionMatrix(); } }
  scene.fog.near = d * 1.3; scene.fog.far = d * 3 + 160;
  sun.position.set(lx - 10 - d * .3, 30 + d * .5, lz + 7 + d * .2); sun.target.position.set(lx, 0, lz);
  const sz = Math.min(H + 8, Math.max(14, d * .55)), sc = sun.shadow.camera; if (Math.abs(sc.right - sz) > sz * .05) { sc.left = -sz; sc.right = sz; sc.top = sz; sc.bottom = -sz; sc.far = 120 + d * 2; sc.updateProjectionMatrix(); sun.shadow.normalBias = .02 + sz * .0015; }
  if (c.trail) c.trail.geometry.setDrawRange(0, Math.floor(c.nIdx * Math.min(1, k * 1.15) / 3) * 3);
  const bh = 6 + 34 * k; c.beam.scale.y = bh; c.beam.position.y = bh / 2; c.beam.material.opacity = .32 * Math.min(1, k * 2);
  let [x, y] = screenOf(B.x, bh * .85, B.z); x = Math.min(innerWidth - 70, Math.max(70, x)); y = Math.max(60, y); c.tag.style.transform = `translate(${x.toFixed(0)}px,${y.toFixed(0)}px) translate(-50%,-100%)`; c.tag.style.opacity = Math.min(1, k * 2.5);
  if (c.t >= CINE_HOLD + CINE_FLY) c.orbit += dt * .035;   // a moment to take in the whole city, already turning slowly
  if (!c.done && c.t >= CINE_HOLD + CINE_FLY + CINE_LOOK) { c.done = true; removeEventListener('pointerdown', c.skip, {capture: true}); sfx.level(); results(); }
}
function endCineCleanup() {
  const c = G.cine; if (!c) return; G.cine = null; document.body.classList.remove('cine');
  for (const m of [c.trail, c.dot, c.beam]) if (m) { scene.remove(m); m.geometry.dispose(); m.material.dispose(); }
  c.tag && c.tag.remove(); removeEventListener('pointerdown', c.skip, {capture: true}); camera.near = .3; camera.far = 500; camera.updateProjectionMatrix();
  if (TERR) TERR.receiveShadow = !LITE; sun.shadow.bias = -.0006;
}

/* ---------------- explore: a free camera over the living city, nothing to eat (unlocked by playing one game to the end) ----------------
   It lives beside the game rather than inside it: its own mode, its own input, its own camera; the ball and the rivals are
   just hidden. Leaving it rebuilds the city, so the next game starts exactly as it always does. */
const EX = {on: false};
const exSpots = () => [['Quảng trường MoMo', 'momo'], ['Tháp Primary', 'primary'], ['Heo đất', 'pigM'], ['Ví MoMo', 'walletM']]
  .map(([n, id]) => { const o = city.landmarks.find(l => l.k.id === id); return o && {n, id, x: o.x, z: o.z, d: 22 + o.s * 5}; }).filter(Boolean)
  .concat([{n: 'Hồ nước', x: LAKE.x - 6, z: 0, d: 70}, {n: 'Ruộng bậc thang', x: -(IN + 20), z: 0, d: 60}]);
const exPitch = d => .62 + (1.15 - .62) * Math.min(1, Math.max(0, (d - 6) / 120));   // low over the street close up, more of a map from high up
const EX_DMIN = 5, EX_DMAX = LITE ? 140 : 230, EX_ROAM = IN + 30;
function explore() {
  if (!store.get('explore', false)) return;
  closePanel(); G.mode = 'explore'; EX.on = true; document.body.classList.add('explore');
  B.ballG.visible = false; B.blob.visible = false; B.x = B.z = 1e4;                     // out of everyone's way: nobody runs from it
  rivals.forEach(rv => { rv.ballG.visible = false; rv.blob.visible = false; if (rv.tag) rv.tag.hidden = true; });
  if (TERR) TERR.receiveShadow = false; sun.shadow.bias = -.0015;
  const sp = exSpots()[0] || {x: 0, z: 0, d: 40};
  Object.assign(EX, {x: sp.x, z: sp.z, d: sp.d, yaw: G.camYaw, gx: sp.x, gz: sp.z, gd: sp.d, gyaw: G.camYaw, fly: null, pts: new Map(), keys: new Set(), pick: null, pickT: 0});
  const ui = document.createElement('div'); ui.id = 'exUI';
  ui.innerHTML = `<button class="exBack" id="exBack">← Màn chính</button><div class="exHint">${DESK ? 'Kéo để di chuyển · lăn chuột để phóng to · chuột phải để xoay · nháy đúp để bay tới' : 'Kéo để di chuyển · chụm 2 ngón để phóng to, xoay · chạm 2 lần để bay tới'}<br>Chạm vào toà MoMo, tháp Primary… để xem bí mật</div>
    <div class="exSpots">${exSpots().map((p, i) => `<button data-i="${i}"${p.id && SECRETS[p.id] && !secretDone(p.id) ? ' class="unread"' : ''}>${p.n}</button>`).join('')}</div><div class="exSecret" id="exSecret" hidden></div><div class="exPoint off" id="exPoint"><span>Chạm vào đây để xem bí mật</span></div><div class="exTag" id="exTag" hidden></div>
    <button class="exCollBtn" id="exCollBtn">${MINI.book}Bộ sưu tập <b>${coll.size}/${COLL_ALL.length}</b></button><button class="exSlotBtn" id="exSlotBtn">${SLOT_IC}Quay sự kiện</button><div class="exSlot" id="exSlot" hidden>${slotHTML('', '✦ Sự kiện ✦')}</div><div class="exToast" id="exToast" hidden></div>`;
  document.body.appendChild(ui); EX.ui = ui; exEvStart();
  $('#exBack').onclick = exitExplore; $('#exCollBtn').onclick = collOpen; $('#exSlotBtn').onclick = exSlot;
  ui.querySelectorAll('.exSpots button').forEach(b => b.onclick = () => { const p = exSpots()[+b.dataset.i]; exFly(p.x, p.z, p.d); EX.flyPoint = p.id && SECRETS[p.id] ? city.landmarks.find(l => l.k.id === p.id) : null; });   // landing on a landmark points at it
  setTimeout(() => ui.classList.add('in'), 30); setTimeout(() => { const h = ui.querySelector('.exHint'); if (h) h.classList.add('gone'); }, 6000);   // the hint steps aside after a while
}
function exitExplore() {
  EX.slotBusy = false; EX.track = null;
  if (!EX.on) return; EX.on = false; EX.ui && EX.ui.remove(); exEvStop(); document.body.classList.remove('explore');
  if (TERR) TERR.receiveShadow = !LITE; sun.shadow.bias = -.0006; camera.near = .3; camera.far = 500; camera.updateProjectionMatrix();
  buildCity(); resetBalls(); title();                                                    // a fresh city for the next game
}
function exFly(x, z, d, o = null) { EX.flyPick = o; EX.flyPoint = null; EX.point = null; secretClose(); EX.fly = {x0: EX.gx, z0: EX.gz, d0: EX.gd, x1: x, z1: z, d1: Math.min(EX_DMAX, Math.max(EX_DMIN, d)), t: 0}; EX.pick = null; }
const exClamp = () => { EX.gx = Math.max(-EX_ROAM, Math.min(EX_ROAM, EX.gx)); EX.gz = Math.max(-EX_ROAM, Math.min(EX_ROAM, EX.gz)); EX.gd = Math.max(EX_DMIN, Math.min(EX_DMAX, EX.gd)); };
const exGround = (sx, sy) => { _ndc.set(sx / innerWidth * 2 - 1, -(sy / innerHeight) * 2 + 1); _ray.setFromCamera(_ndc, camera); return _ray.ray.intersectPlane(_gp, _hit) ? [_hit.x, _hit.z] : null; };
const exPlace = (x, z, d, yaw) => { const p = exPitch(d); camera.position.set(x + Math.sin(yaw) * Math.cos(p) * d, Math.sin(p) * d, z + Math.cos(yaw) * Math.cos(p) * d); camera.lookAt(x, 0, z); camera.updateMatrixWorld(); };
const _exc = new THREE.Vector2(), _exh = new THREE.Vector3();
const exHidden = () => [[-1, -1], [1, -1], [1, 1], [-1, 1]].every(([x, y]) => { _ray.setFromCamera(_exc.set(x, y), camera); return _ray.ray.intersectPlane(_gp, _exh) && Math.max(Math.abs(_exh.x), Math.abs(_exh.z)) < (LITE ? 95 : 150) + H * .55; });
function exUpdate(dt) {
  moveCity(dt); popIn(dt); exEvents(dt);
  // keys: WASD / arrows move, Q E turn, + - zoom
  const k = EX.keys, sp = EX.gd * 1.1 * dt, fx = -Math.sin(EX.yaw), fz = -Math.cos(EX.yaw), rx = Math.cos(EX.yaw), rz = -Math.sin(EX.yaw);
  const mf = (k.has('w') || k.has('arrowup') ? 1 : 0) - (k.has('s') || k.has('arrowdown') ? 1 : 0), mr = (k.has('d') || k.has('arrowright') ? 1 : 0) - (k.has('a') || k.has('arrowleft') ? 1 : 0);
  if (mf || mr) { EX.gx += (fx * mf + rx * mr) * sp; EX.gz += (fz * mf + rz * mr) * sp; EX.fly = null; EX.track = null; }
  if (k.has('q')) EX.gyaw -= dt * 1.4; if (k.has('e')) EX.gyaw += dt * 1.4;
  if (k.has('+') || k.has('=')) EX.gd *= 1 - dt * 1.2; if (k.has('-')) EX.gd *= 1 + dt * 1.2;
  if (EX.fly) { const f = EX.fly; f.t = Math.min(1, f.t + dt / 1.2); const e = easeIO(f.t); EX.gx = f.x0 + (f.x1 - f.x0) * e; EX.gz = f.z0 + (f.z1 - f.z0) * e; EX.gd = f.d0 * Math.pow(f.d1 / f.d0, e); if (f.t >= 1) { EX.fly = null; if (EX.flyPick && EX.flyPick.alive) exShowTag(EX.flyPick, false); EX.flyPick = null; if (EX.flyPoint) { EX.point = {o: EX.flyPoint, t: 6}; EX.flyPoint = null; } } }
  { const sb = $('#exSlotBtn'); if (sb) sb.classList.toggle('busy', !!(EX.slotBusy || EXE.jam || EXE.ev)); }
  if (EX.track) { const p = EX.track.at(); if (!p || (EX.track.t -= dt) <= 0) EX.track = null; else if (!EX.fly) { const a = Math.min(1, dt * 3); EX.gx += (p[0] - EX.gx) * a; EX.gz += (p[1] - EX.gz) * a; } }
  exClamp();
  const a = Math.min(1, dt * 12); EX.x += (EX.gx - EX.x) * a; EX.z += (EX.gz - EX.z) * a; EX.d += (EX.gd - EX.d) * a; EX.yaw += (EX.gyaw - EX.yaw) * a;
  exPlace(EX.x, EX.z, EX.d, EX.yaw);
  for (let i = 0; i < 20 && !exHidden(); i++) { EX.d *= .96; EX.gd = Math.min(EX.gd, EX.d); exPlace(EX.x, EX.z, EX.d, EX.yaw); }   // never show where the land ends
  const d = EX.d, near = Math.max(.3, d * .25), far = Math.max(500, d * 2 + 120);
  if (Math.abs(camera.near - near) > .01 || camera.far !== far) { camera.near = near; camera.far = far; camera.updateProjectionMatrix(); }
  scene.fog.near = d * 1.3 + 20; scene.fog.far = d * 3 + 160;
  sun.position.set(EX.x - 10 - d * .3, 30 + d * .5, EX.z + 7 + d * .2); sun.target.position.set(EX.x, 0, EX.z);
  const sz = Math.min(H + 8, Math.max(14, d * .6)), sc = sun.shadow.camera; if (Math.abs(sc.right - sz) > sz * .05) { sc.left = -sz; sc.right = sz; sc.top = sz; sc.bottom = -sz; sc.far = 120 + d * 2; sc.updateProjectionMatrix(); sun.shadow.normalBias = .02 + sz * .0015; }
  // the name tag follows what you tapped
  { const pt = $('#exPoint'), P = EX.point; let show = false;
    if (P) { P.t -= dt; if (P.t <= 0 || (EX.secret && EX.secret.o === P.o)) EX.point = null;
      else { const top = P.o.k.h * P.o.sc * .87, behind = _v.set(P.o.x, top, P.o.z).applyMatrix4(camera.matrixWorldInverse).z > -camera.near;   // (screenOf reuses _v)
        const [x, y] = screenOf(P.o.x, top, P.o.z); show = !behind && x > 0 && x < innerWidth && y > 0 && y < innerHeight;
        if (show) pt.style.transform = `translate(${Math.min(innerWidth - 120, Math.max(120, x)).toFixed(0)}px,${Math.max(60, y - 20).toFixed(0)}px) translate(-50%,-100%)`; } }
    if (pt) pt.classList.toggle('off', !show); }
  const tag = $('#exTag'); if (tag) { const o = EX.pick; EX.pickT -= dt;
    if (!o || EX.pickT <= 0 || !o.alive) { tag.hidden = true; EX.pick = null; }
    else { const [x, y] = screenOf(o.x, o.k.h * o.sc + .3, o.z); _v.set(o.x, o.k.h * o.sc, o.z).applyMatrix4(camera.matrixWorldInverse);
      if (_v.z > -camera.near || x < -20 || x > innerWidth + 20 || y < -20 || y > innerHeight + 20) { tag.hidden = true; return; } tag.hidden = false; const hw = tag.offsetWidth / 2 + 8; tag.style.transform = `translate(${Math.min(innerWidth - hw, Math.max(hw, x)).toFixed(0)}px,${Math.max(tag.offsetHeight + 16, y).toFixed(0)}px) translate(-50%,-100%)`; } }
}
// what people and animals say when you tap them while exploring (fairly often, not always)
const SAY = {
  personP: ['Áo hồng màu MoMo đó nha!', 'Hôm nay trời đẹp ghê.', 'Bạn cũng đi dạo hả?'], personB: ['Trưa nay ăn gì ta?', 'Mỗi ngày 10 nghìn bước!', 'Thành phố này dễ thương ghê.'],
  personY: ['Nắng vàng như áo tui!', 'Đi mua cà phê nè.', 'Chào bạn nha!'], personG: ['Sống xanh, sống khoẻ!', 'Nhớ phân loại rác nha.', 'Đi bộ cho đỡ kẹt xe.'],
  personR: ['Trễ giờ rồi, đi lẹ thôi!', 'Hôm nay tui hên lắm nè.', 'Đèn đỏ thì dừng nha!'], personNon: ['Nón lá che nắng mát lắm!', 'Đi chợ sớm cho rau tươi.', 'Con ăn cơm chưa?'],
  personOld: ['Một, hai, ba, bốn… vươn vai!', 'Sáng nào ông cũng đi bộ đó.', 'Trẻ thì phải tập thể dục nha cháu!'],
  girlY: ['Váy mới đó, đẹp không?', 'Đi cà phê với bạn nè.', 'Chụp giùm tấm hình nha!'], girlB: ['Còn 2 cây số nữa thôi!', 'Buộc tóc lên cho dễ chạy.', 'Sáng nay chạy được 5 cây rồi!'],
  girlAoDai: ['Đi chụp kỷ yếu nè!', 'Gió thổi bay tà áo luôn.', 'Áo dài là đẹp nhất!'], grandma: ['Rau hôm nay rẻ lắm cháu ơi!', 'Bà mua chè cho cháu nè.', 'Ăn no chưa cháu?', 'Mặc thêm áo kẻo lạnh!'],
  memeMilkTea: ['Full topping, ít đá, 50% đường!', 'Ly thứ ba trong ngày thôi mà.', 'Trân châu là chân ái!'], memeTiktok: ['Bắt trend chưa?', 'Năm, sáu, bảy, tám… quay!', 'Lên xu hướng là cái chắc!'],
  memeSleepy: ['Cho ngủ thêm 5 phút…', 'Zzz…', 'Hôm qua thức khuya debug…', 'Lại thứ Hai rồi hả?'], memeShopping: ['Chốt đơn! Chốt đơn!', 'Freeship cho bạn nè!', 'Quét MoMo cho nhanh nha!'],
  memeUncle: ['Uống trà đá không cháu?', 'Hồi xưa chú lăn giỏi lắm đó.', 'Ngồi xuống đây chú kể nghe.'], memeDino: ['Graooo!', 'Bộ đồ này nóng lắm á.', 'Ai bảo khủng long tuyệt chủng?'],
  memeBanana: ['Chuối chưa chín đâu!', 'Đừng bóc tớ!', 'Giàu kali lắm đó.'], memeSelfie: ['Khoan, cho chụp cái đã!', 'Góc này lên hình đẹp!', 'Ánh sáng chuẩn luôn!'],
  memeGym: ['Hôm nay tập ngực!', 'Ức gà luộc hoài ngán quá.', 'Tay to vậy đủ chưa?'], memeDeadline: ['Deadline dí sát rồi!', 'Máy em chạy được mà…', 'Ai merge thẳng vào main vậy?', 'Còn 5 phút, deploy luôn!'],
  memeDab: ['Dab cái nhẹ!', 'Ngầu chưa?', 'Năm 2016 gọi tui về.'], catQ: ['Meo… hay không meo?', 'Mở hộp ra mới biết!', 'Đừng quan sát tớ!'],
  dog: ['Gâu gâu!', 'Chơi ném bóng không?', 'Có bánh không?'], dogBlack: ['Gâu!', 'Tui canh nhà giỏi lắm.', 'Grừ… đùa thôi!'], dogSpot: ['Gâu gâu!', 'Đếm đốm giùm tui với.', 'Vẫy đuôi nè!'],
  dogCorgi: ['Chân ngắn mà chạy nhanh!', 'Mông tròn xinh không?', 'Gâu gâu!'], cat: ['Meo~', 'Vuốt ve đi, tớ cho phép.', 'Hộp đâu rồi?'], catBlack: ['Meo~', 'Mèo mun mà may mắn nha!', 'Đang rình chuột, suỵt!'],
  catGrey: ['Méo!', 'Đang phơi nắng, đừng phiền.', 'Cá đâu?'], catLoaf: ['…', 'Tớ là ổ bánh mì.', 'Không nhúc nhích đâu.'], catBox: ['Hộp này của tớ!', 'Vừa khít luôn!'],
  chick: ['Chiếp chiếp!', 'Mẹ ơi chờ con!'], chicken: ['Ò ó o!', 'Dậy đi làm thôi!', 'Cục ta cục tác!'], pigeon: ['Gù gù~', 'Có bánh mì vụn không?', 'Tớ đi đưa thư nè.'],
  rabbit: ['Có cà rốt không?', 'Tai tớ nghe hết đó!', 'Nhảy nhảy!'], pig: ['Ụt ịt!', 'Ăn xong lại ngủ.', 'Heo đất MoMo là họ hàng tớ!'], goat: ['Beee~', 'Cỏ chỗ này ngon ghê.'],
  cow: ['Bòooo~', 'Sữa tươi mỗi sáng nè!'], buffalo: ['Ummmo~', 'Trâu chậm uống nước đục.', 'Đi cày về rồi đây.']
};
const SAY_CAT = {'bạn đi ké': ['Chào bạn!', 'Hôm nay trời đẹp ghê.'], 'hội meme': ['Hí hí!'], 'thú cưng': ['…'], 'động vật': ['…']};
// tap on something: its name, and whether you have it in your collection from the real game
function exPickAt(sx, sy) {
  const g = exGround(sx, sy); if (!g) return; let best = null, bd = 1e9;
  const seg = (px, py, ax, ay, bx, by) => { const vx = bx - ax, vy = by - ay, l = vx * vx + vy * vy || 1, t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l)); return Math.hypot(px - ax - vx * t, py - ay - vy * t); };
  const inView = (x, y, z) => { _v.set(x, y, z).applyMatrix4(camera.matrixWorldInverse); if (_v.z > -camera.near) return false; _v.set(x, y, z).project(camera); return Math.abs(_v.x) <= 1.05 && Math.abs(_v.y) <= 1.05; };
  const R = 6 + EX.d * .12, test = o => {
    if (!o.alive || !inView(o.x, o.k.h * o.sc * .5, o.z)) return; const top = o.k.h * o.sc, [ax, ay] = screenOf(o.x, 0, o.z), [bx, by] = screenOf(o.x, top, o.z), [cx] = screenOf(o.x + o.s, top * .5, o.z);
    const r = Math.max(18, Math.abs(cx - ax) * .9), dd = seg(sx, sy, ax, ay, bx, by); if (dd < r && dd - r * .3 < bd) { bd = dd - r * .3; best = o; }
  };
  forNear(g[0], g[1], R, test);
  for (const o of city.movers) if (Math.abs(o.x - g[0]) < R && Math.abs(o.z - g[1]) < R) test(o);   // cars and walkers move about and are not in the grid
  const tag = $('#exTag'); if (!best || !tag) { EX.pick = null; secretClose(); return; }
  exShowTag(best, true);
}
function exShowTag(best, talk) {
  const tag = $('#exTag'); if (!tag) return;
  if (SECRETS[best.k.id]) { tag.hidden = true; EX.pick = null; secretOpen(best); return; }   // a landmark: its secret card
  secretClose();
  const l = best.k.label, st = !COLL_ALL.includes(l) || best.k.landmark ? '<small class="lm">Công trình đặc biệt</small>' : coll.has(l) ? '<small class="ok">✓ Đã có trong bộ sưu tập</small>' : '<small>Chưa có trong bộ sưu tập</small>';
  const lines = talk && (SAY[best.k.id] || SAY_CAT[best.k.cat]), fresh = lines && lines.filter(t => t !== EX.said), say = fresh && fresh.length && Math.random() < .7 ? pick(fresh) : null;
  tag.className = 'exTag' + (say ? ' talk' : ''); tag.innerHTML = `${say ? '<q></q>' : ''}<b></b>${st}`; tag.querySelector('b').textContent = l; if (say) { tag.querySelector('q').textContent = say; EX.said = say; }
  EX.pick = best; EX.pickT = say ? 4.5 : 3.5; buzz(8); tone(990, .05, 'triangle', .05); if (say) setTimeout(() => tone(1320, .05, 'triangle', .04), 70);
}
// ---- secrets of the landmarks (explore only): tap MoMo, Primary, the giant piggy bank or the wallet for a short note from
// the event's approved copy (TECHDAY '26 toolkit), with a link to TechDay or MoMo Career. A sparkle marks what is still unread.
const SECRETS = {
  momo: {name: 'Imagine The Future Workspace', sub: 'Human centered ✦ AI powered', cta: ['Tìm hiểu TechDay', 'https://techday.momo.vn/'], items: [
    'MoMo đã và đang kết hợp trí tuệ nhân tạo (AI) với sự thấu hiểu con người để tạo ra những sản phẩm phục vụ hàng triệu người dùng.',
    'AI rất mạnh, nhưng nếu không có sự thấu hiểu và đồng cảm của con người dẫn đường, AI khó trở thành giải pháp thực sự hữu ích. MoMo tin rằng, những giải pháp thực sự có giá trị chỉ ra đời khi công nghệ và con người cùng song hành.']},
  primary: {name: 'Tech Contest', cta: ['Đăng ký thi', 'https://techday.momo.vn/'], items: [
    'Lần đầu tiên, cuộc thi công nghệ của MoMo mở rộng cho sinh viên, với mục tiêu tìm kiếm những giải pháp mới ứng dụng AI để kiến tạo nơi làm việc tương lai.',
    ['Sân chơi về công nghệ và AI dành cho sinh viên', 'Giải những bài toán thực tế của MoMo, với cơ hội đưa sản phẩm đến tay người dùng thật trên ứng dụng MoMo'],
    'Ba đội xuất sắc nhất nhận giải thưởng tiền mặt lên tới 50tr và tấm vé vào thẳng vòng phỏng vấn với Ban lãnh đạo của chương trình MoMo Talent 2027.']},
  pigM: {name: 'TechDay', cta: ['Tìm hiểu TechDay', 'https://techday.momo.vn/'], items: [
    'Cơ hội để các bạn trẻ đam mê công nghệ bước vào “hậu trường” của MoMo, khám phá cách MoMo ứng dụng AI để tạo ra những sản phẩm tài chính phục vụ hàng triệu người dùng.',
    ['Nghe chia sẻ từ những người dẫn đầu trong ngành công nghệ tại VN', 'Trò chuyện “thật” về sự nghiệp và nơi làm việc tương lai trong thời đại AI', 'Trải nghiệm trực tiếp những ứng dụng công nghệ chưa từng thấy']]},
  walletM: {name: 'MoMo Talent 2027', cta: ['Ứng tuyển trên MoMo Career', 'https://momo.careers/'], items: [
    'Bệ phóng giúp các bạn trẻ mới tốt nghiệp bước vào nơi làm việc tương lai ngay từ hôm nay, nơi các bạn được trao cơ hội làm chủ AI và từng bước trở thành thế hệ lãnh đạo tiếp theo của MoMo.',
    ['Được đào tạo bài bản ngay từ bước đầu sự nghiệp', 'Làm việc và được kèm cặp trực tiếp bởi các chuyên gia trong ngành', 'Lộ trình thăng tiến nhanh', 'Được tham gia các dự án ứng dụng AI phục vụ hàng triệu người dùng']]}
};
const SECRET_IDS = Object.entries(SECRETS).flatMap(([id, s]) => s.items.map((_, i) => id + ':' + i));
const secretRead = new Set(store.get('secrets', []).filter(k => SECRET_IDS.includes(k)));
const secretDone = id => SECRETS[id].items.every((_, i) => secretRead.has(id + ':' + i));
const SPARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.6 4.6 2.9 6.9 7.5 7.5-4.6.6-6.9 2.9-7.5 7.5-.6-4.6-2.9-6.9-7.5-7.5 4.6-.6 6.9-2.9 7.5-7.5Z" fill="currentColor"/><circle cx="19" cy="18.5" r="1.6" fill="currentColor"/></svg>';
function secretOpen(o, step = 0) {
  const el = $('#exSecret'); if (!el) return; const S = SECRETS[o.k.id], n = S.items.length;
  let i = EX.secret && EX.secret.o === o ? (EX.secret.i + step + n) % n : S.items.findIndex((_, k) => !secretRead.has(o.k.id + ':' + k)); if (i < 0) i = 0;
  EX.secret = {o, i}; const fresh = !secretRead.has(o.k.id + ':' + i); secretRead.add(o.k.id + ':' + i); store.set('secrets', [...secretRead]);
  const all = secretRead.size === SECRET_IDS.length, it = S.items[i], l = o.k.label, st = coll.has(l) ? '<span class="ok">✓ Đã có trong bộ sưu tập</span>' : '<span>Chưa có trong bộ sưu tập</span>';
  el.innerHTML = `<div class="esTop"><span class="esK">${SPARK}Bí mật · <b></b></span><button class="esX" aria-label="Đóng"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div>
    <h3></h3>${S.sub ? '<div class="esSub"></div>' : ''}<div class="esBody"></div>
    ${all && fresh ? '<div class="esAll">Bạn đã khám phá hết bí mật của thành phố! Cả ba hoạt động Tech Contest · TechDay · MoMo Talent 2027 có tại techday.momo.vn</div>' : ''}
    <div class="esFoot"><span class="esN">${st} · Bí mật ${secretRead.size}/${SECRET_IDS.length}</span><div>${n > 1 ? `<button class="esNext">Tiếp ${i + 1}/${n}</button>` : ''}<a class="esCta" target="_blank" rel="noopener"></a></div></div>`;
  el.querySelector('.esK b').textContent = l; el.querySelector('h3').textContent = S.name; if (S.sub) el.querySelector('.esSub').textContent = S.sub;
  const body = el.querySelector('.esBody');
  if (Array.isArray(it)) { const ul = document.createElement('ul'); it.forEach(t => { const li = document.createElement('li'); li.textContent = t; ul.appendChild(li); }); body.appendChild(ul); } else { const p = document.createElement('p'); p.textContent = it; body.appendChild(p); }
  const a = el.querySelector('.esCta'); a.textContent = S.cta[0]; a.href = S.cta[1];
  el.querySelector('.esX').onclick = secretClose; const nx = el.querySelector('.esNext'); if (nx) nx.onclick = () => secretOpen(o, 1);
  const wasOpen = !el.hidden; el.hidden = false; if (!wasOpen) { el.classList.remove('in'); void el.offsetWidth; } el.classList.add('in');
  EX.ui.querySelectorAll('.exSpots button').forEach(b => { const p = exSpots()[+b.dataset.i]; b.classList.toggle('unread', !!(p && p.id && SECRETS[p.id] && !secretDone(p.id))); });
  buzz(8); if (fresh) { tone(1319, .06, 'triangle', .05); tone(1760, .08, 'triangle', .04, 1, .07); } else tone(990, .05, 'triangle', .05);
}
function secretClose() { const el = $('#exSecret'); if (el) el.hidden = true; if (EX) EX.secret = null; }
// random happenings, only while exploring. For now: a car breaks down mid-street and the traffic queues up behind it.
// Once it has been out of sight for a while the car is sorted out and the road clears.
const EXE = {next: 0, jam: null, g: null};
const EXE_OUT = 8;                                                           // seconds out of view before an event wraps up
function exEvBuild() {
  const g = new THREE.Group(), lam = c => new THREE.MeshLambertMaterial({color: lin(c)});
  const tri = new THREE.CylinderGeometry(.22, .22, .03, 3); tri.rotateX(-Math.PI / 2); tri.rotateY(Math.PI / 2);
  const warn = new THREE.Mesh(tri, lam('#ff3b30')); warn.position.y = .17; g.add(warn); g.userData.warn = warn;
  const lamp = new THREE.MeshBasicMaterial({color: lin('#ffb020')}), bx = new THREE.BoxGeometry(.11, .09, .11);
  g.userData.lamps = [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => { const l = new THREE.Mesh(bx, lamp); l.userData.p = [a, b]; g.add(l); return l; });
  const smokeM = new THREE.MeshBasicMaterial({color: lin('#6f7684'), transparent: true, opacity: .6, depthWrite: false}), sg = new THREE.IcosahedronGeometry(.13, 0);
  g.userData.smoke = [0, 1, 2, 3].map(i => { const m = new THREE.Mesh(sg, smokeM.clone()); m.userData.ph = i / 4; g.add(m); return m; });
  const drv = new THREE.Mesh(KINDS.personB.geo, MAT); drv.rotation.y = Math.PI / 2; g.add(drv); g.userData.drv = drv;
  g.visible = false; return g;
}
// ---- the other happenings. Each is {t, out, at(): where it is, step(dt), block?(car): holds traffic, done, cleanup(force)};
// it wraps up by itself, or once it has been out of sight for EXE_OUT seconds (then anything left over is tidied away unseen)
const exSeen = (x, z, y = .3) => _fr.containsPoint(_v.set(x, y, z));
const exShuf = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const exIsPerson = o => (o.k.cat === 'bạn đi ké' || o.k.cat === 'hội meme') && o.k.id !== 'catQ';
const exProp = (id, sc = 1) => { const m = new THREE.Mesh(KINDS[id].geo, MAT); m.scale.setScalar(sc); m.castShadow = !LITE; return m; };
const exNear = (x, z) => Math.hypot(x - EX.x, z - EX.z) < EX.d * .45 + 4 && exSeen(x, z);
const exCells = pred => { const out = []; for (let i = 0; i < NC * NC; i++) if (exNear(cellX(i % NC), cellX(i / NC | 0)) && pred(i)) out.push(i); return out; };
const exStraight = i => { if (!city.lay.road[i]) return null; const r = i / NC | 0, q = i % NC, R = (a, b) => inG(a, b) && city.lay.road[cid(a, b)];
  if (N4(i).filter(j => city.lay.road[j]).length !== 2) return null; return R(r, q - 1) && R(r, q + 1) ? [1, 0] : R(r - 1, q) && R(r + 1, q) ? [0, 1] : null; };
const exPeople = (x, z, r, n, not) => city.movers.filter(o => o.alive && o.mov.t === 'walk' && !o.mov.ev && o !== not && exIsPerson(o) && Math.hypot(o.x - x, o.z - z) < r)
  .sort((a, b) => Math.hypot(a.x - x, a.z - z) - Math.hypot(b.x - x, b.z - z)).slice(0, n);
function exEvNew(E) { E.t = 0; E.out = 0; E.g = new THREE.Group(); scene.add(E.g); EXE.ev = E; return true; }
function exEvEnd(force) {
  const E = EXE.ev; if (!E) return; EXE.ev = null; EXE.next = rnd(20, 40);
  E.cleanup && E.cleanup(force); scene.remove(E.g);
  for (const o of city.movers) if (o.mov.ev && o.mov.ev.own === E) { if (force) exWalkReset(o); else o.mov.ev.mode = 'back'; }
}
// people taking part: walk somewhere, wait, look at something, dance, then wander back to where they belong
function exWalk(o, dt) {
  const m = o.mov, e = m.ev; e.t = (e.t || 0) + dt;
  const go = (tx, tz, sp) => { const dx = tx - o.x, dz = tz - o.z, d = Math.hypot(dx, dz); if (d < .04) return true; const st = Math.min(d, sp * dt);
    o.x += dx / d * st; o.z += dz / d * st; o.ry = Math.atan2(-dz, dx); o.y = Math.abs(Math.sin(e.t * 9)) * .025; return false; };
  const face = () => { if (!e.look) return; const [x, z] = e.look(); o.ry = Math.atan2(-(z - o.z), x - o.x); };
  if (e.mode === 'goto') { if (go(e.tx, e.tz, e.sp || 1)) { e.mode = 'wait'; o.y = 0; } }
  else if (e.mode === 'wait') face();
  else if (e.mode === 'watch') { face(); o.y = 0; if (e.t > e.until) e.mode = 'back'; }
  else if (e.mode === 'dance') { if (e.ry0 == null) { face(); e.ry0 = o.ry; } const ph = e.ph || 0;
    o.y = Math.abs(Math.sin(e.t * 7 + ph)) * .07; o.ry = e.ry0 + Math.sin(e.t * 3.5 + ph) * .7; o.tilt = Math.sin(e.t * 7 + ph) * .12; }
  else { o.tilt = 0; const tx = Math.min(m.x0 + m.w - .3, Math.max(m.x0 + .3, o.x)), tz = Math.min(m.z0 + m.d - .3, Math.max(m.z0 + .3, o.z));
    if (go(tx, tz, .9)) { delete m.ev; o.y = 0; m.wt = 0; } }
}
function exWalkReset(o) { const m = o.mov; o.x = Math.min(m.x0 + m.w - .3, Math.max(m.x0 + .3, o.x)); o.z = Math.min(m.z0 + m.d - .3, Math.max(m.z0 + .3, o.z)); delete m.ev; o.y = 0; o.tilt = 0; m.wt = 0; setInst(o); }
const exPath = pts => { const seg = []; let tot = 0; for (let i = 1; i < pts.length; i++) { const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); seg.push(l); tot += l; }
  return s => { let i = 0; if (s < 0) { const [a, b] = pts, l = seg[0]; return [a[0] - (b[0] - a[0]) / l * -s, a[1] - (b[1] - a[1]) / l * -s, (b[0] - a[0]) / l, (b[1] - a[1]) / l]; }
    while (i < seg.length - 1 && s > seg[i]) { s -= seg[i]; i++; } const a = pts[i], b = pts[i + 1], l = seg[i], k = Math.min(s, l) / l;
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, (b[0] - a[0]) / l, (b[1] - a[1]) / l]; }; };
const exHeard = () => G.sound && EX.d < 60;

// 1. an ambulance or police car with its siren on: lights flashing, faster, the cars ahead pull over and stop until it has gone by
function exSirenBegin() {
  const cars = city.cars.filter(o => o.alive && (o.k.id === 'police' || o.k.id === 'ambulance') && !exSeen(o.x, o.z)); if (!cars.length || EX.d > 90) return false;
  for (const c0 of exShuf(exCells(exStraight))) for (const [dr, dc] of exShuf(D4)) {
    if (exStraight(c0)[dr ? 1 : 0] !== 1) continue;                        // drive along the street, not across it
    const r0 = c0 / NC | 0, q0 = c0 % NC; let prev = c0;
    for (let k = 1; k < 10; k++) {
      const r = r0 - dr * k, q = q0 - dc * k; if (!inG(r, q) || !city.lay.road[cid(r, q)]) break;
      if (exSeen(cellX(q), cellX(r), .5)) { prev = cid(r, q); continue; }
      const r2 = r - dr, q2 = q - dc; if (!inG(r2, q2) || !city.lay.road[cid(r2, q2)]) break;
      const o = pick(cars), m = o.mov; Object.assign(m, {cell: cid(r, q), from: cid(r2, q2), to: prev, u: 0, cur: m.sp * 1.7, emg: true, lane: .66, laneT: .3, ot: null}); placeCar(o); setInst(o);
      const lamp = c => new THREE.Mesh(new THREE.BoxGeometry(.12, .07, .1), new THREE.MeshBasicMaterial({color: lin(c)}));
      const E = {o, red: lamp('#ff2d2d'), blue: lamp('#2d7bff'), beep: 0, at: () => [o.x, o.z],
        step(dt) {
          const g = E.g, on = (E.t * 6 | 0) % 2; g.position.set(o.x, o.k.h * o.sc + .04, o.z); g.rotation.y = o.ry; E.red.visible = !!on; E.blue.visible = !on;
          const fx = m.fx, fz = m.fz;
          for (const c of city.cars) { if (c === o || !c.alive) continue; const cm = c.mov, dx = c.x - o.x, dz = c.z - o.z, ah = dx * fx + dz * fz;
            if (!cm.yield) { if (ah > 0 && ah < 9 && Math.abs(dx * fz - dz * fx) < .9 && cm.fx * fx + cm.fz * fz > .7) { cm.yield = true; cm.laneT = 1.1; } }
            else if (ah < -(o.s + c.s + .6) || Math.hypot(dx, dz) > 12) { cm.yield = false; cm.laneT = .66; } }
          if ((E.beep -= dt) <= 0 && exSeen(o.x, o.z) && exHeard()) { E.beep = .45; E.hi = !E.hi; tone(E.hi ? 960 : 720, .42, 'triangle', .022, 1); }
        },
        cleanup() { m.emg = false; m.lane = .66; m.laneT = null; for (const c of city.cars) if (c.mov.yield) { c.mov.yield = false; c.mov.lane = .66; c.mov.laneT = null; } }};
      exEvNew(E); E.red.position.z = .1; E.blue.position.z = -.1; E.g.add(E.red, E.blue); return true;
    }
  }
  return false;
}

// 2. a hen and her chicks cross the street in a line; traffic both ways waits for the last one
function exChicksBegin() {
  if (EX.d > 70) return false; const cs = exCells(exStraight); if (!cs.length) return false;
  const i = pick(cs), [dx, dz] = exStraight(i), nx = -dz, nz = dx, sg = Math.random() < .5 ? 1 : -1, w = Math.random() < .5 ? 1 : -1, side = 1.95;
  const cx = cellX(i % NC) + dx * rnd(-.6, .6), cz = cellX(i / NC | 0) + dz * rnd(-.6, .6);
  const B0 = [cx - nx * sg * side, cz - nz * sg * side], C0 = [cx + nx * sg * side, cz + nz * sg * side];
  const at = exPath([[B0[0] - dx * w * 2, B0[1] - dz * w * 2], B0, C0, [C0[0] + dx * w * 30, C0[1] + dz * w * 30]]), L1 = 2, L2 = side * 2;
  const fam = ['chicken', ...Array(4 + (Math.random() < .5)).fill('chick')].map(id => exProp(id, id === 'chick' ? 1.5 : 1.25));
  const sAt = k => 1.6 + E.t * .55 - k * .3;
  const E = {chirp: 0, at: () => { const p = fam[fam.length - 1].position; return [p.x, p.z]; },
    step(dt) {
      fam.forEach((mm, k) => { const [x, z, fx, fz] = at(sAt(k)); mm.position.set(x, Math.abs(Math.sin(E.t * 10 + k * 1.3)) * .025, z); mm.rotation.y = Math.atan2(-fz, fx); });
      if ((E.chirp -= dt) <= 0) { E.chirp = rnd(.5, 1.1); const [x, z] = E.at(); if (exSeen(x, z) && exHeard()) tone(rnd(2300, 2900), .05, 'sine', .018, 1.25); }
    },
    block(o) { const m = o.mov, ex = cx - o.x, ez = cz - o.z, ah = ex * m.fx + ez * m.fz;
      if (Math.abs(m.fx * dx + m.fz * dz) < .8 || Math.abs(ex * m.fz - ez * m.fx) > 1.6 || ah < o.s * .5 || ah > o.s + 1.6) return false;
      return sAt(0) > L1 - .9 && sAt(fam.length - 1) < L1 + L2 + .25; }};
  exEvNew(E); fam.forEach(mm => E.g.add(mm)); E.step(0); return true;
}

// 3. a dog chases a cat round and round a block; people nearby stop to watch
function exChaseBegin() {
  if (EX.d > 70) return false; const ls = exCells(i => !city.lay.road[i] && N4(i).length === 4 && N4(i).every(j => city.lay.road[j])); if (!ls.length) return false;
  const i = pick(ls), cx = cellX(i % NC), cz = cellX(i / NC | 0), R = 2.3, P = 8 * R, dir = Math.random() < .5 ? 1 : -1;
  const ring = s => { s = ((s % P) + P) % P; const k = s / (2 * R) | 0, f = s - k * 2 * R - R, c = [[-R, f, 0, 1], [f, R, 1, 0], [R, -f, 0, -1], [-f, -R, -1, 0]][k];
    return [cx + c[0], cz + c[1], c[2] * dir, c[3] * dir]; };
  const dog = exProp(pick(['dog', 'dogSpot', 'dogCorgi', 'dogBlack'])), cat = exProp(pick(['cat', 'catGrey', 'catBlack'])), s0 = rnd(0, P);
  const put2 = (mm, s, ph) => { const [x, z, fx, fz] = ring(s * dir); mm.position.set(x, Math.abs(Math.sin(E.t * 14 + ph)) * .06, z); mm.rotation.y = Math.atan2(-fz, fx); };
  const E = {bark: 1, scan: 0, at: () => [dog.position.x, dog.position.z],
    step(dt) {
      const sd = s0 + E.t * 2.4; put2(dog, sd, 0); put2(cat, sd + 1.1 + Math.sin(E.t * 1.7) * .3, 1.5);
      if ((E.scan -= dt) <= 0) { E.scan = .3; const look = () => [dog.position.x, dog.position.z];
        for (const o of exPeople(dog.position.x, dog.position.z, 3, 6)) o.mov.ev = {own: E, mode: 'watch', look, until: rnd(2, 3.5)}; }
      if ((E.bark -= dt) <= 0) { E.bark = rnd(1.2, 2.2); if (exSeen(dog.position.x, dog.position.z) && exHeard()) { tone(430, .07, 'square', .02, .6); tone(400, .07, 'square', .02, .6, .13); } }
    }};
  exEvNew(E); E.g.add(dog, cat); E.step(0); return true;
}

// 4. flashmob: people gather round someone dancing a TikTok routine, then everyone dances for a bit and wanders off
function exMobBegin() {
  if (EX.d > 70) return false;
  const ds = city.movers.filter(o => o.alive && o.k.id === 'memeTiktok' && !o.mov.ev && exNear(o.x, o.z)); if (!ds.length) return false;
  const d = pick(ds), crowd = exPeople(d.x, d.z, 6, 8, d); if (crowd.length < 2) return false;
  const look = () => [d.x, d.z], a0 = rnd(0, 6.3), E = {phase: 'gather', beat: 0, at: () => [d.x, d.z],
    step(dt) {
      const all = [d, ...crowd];
      if (E.phase === 'gather' && (E.t > 8 || crowd.every(o => o.mov.ev && o.mov.ev.mode === 'wait'))) { E.phase = 'dance'; E.t0 = E.t; crowd.forEach(o => { if (o.mov.ev) Object.assign(o.mov.ev, {mode: 'dance', ph: rnd(0, 6), ry0: null, t: 0}); }); }
      else if (E.phase === 'dance' && E.t - E.t0 > 9) { E.phase = 'back'; all.forEach(o => { if (o.mov.ev) o.mov.ev.mode = 'back'; }); }
      else if (E.phase === 'back' && !all.some(o => o.mov.ev)) E.done = true;
      if (E.phase === 'dance' && (E.beat -= dt) <= 0) { E.beat = .48; if (exSeen(d.x, d.z) && exHeard()) tone(96, .1, 'sine', .07, .55); }
    }};
  exEvNew(E); d.mov.ev = {own: E, mode: 'dance', ph: 0};
  crowd.forEach((o, k) => { const a = a0 + k * 6.283 / crowd.length + rnd(-.2, .2), r = rnd(.95, 1.25); o.mov.ev = {own: E, mode: 'goto', tx: d.x + Math.cos(a) * r, tz: d.z + Math.sin(a) * r, sp: 1.1, look}; });
  return true;
}

// 5. the ice-cream van pulls in at the kerb, plays its tune, and people nearby queue up for a cone
const EX_CONE = (() => { const c = new THREE.Mesh(new THREE.ConeGeometry(.045, .12, 7), new THREE.MeshLambertMaterial({color: lin('#e3b06a')})); c.rotation.x = Math.PI; const t = new THREE.Mesh(new THREE.SphereGeometry(.05, 8, 6), new THREE.MeshLambertMaterial({color: lin('#ff8fbd')})); t.position.y = .07; c.add(t); return c; })();
function exIceBegin() {
  if (EX.d > 70) return false;
  const vs = city.cars.filter(o => o.alive && o.k.id === 'icecream' && !o.mov.yield && exNear(o.x, o.z) && exStraight(o.mov.cell) && o.mov.from !== o.mov.to && o.mov.u > .1 && o.mov.u < .6 && exPeople(o.x, o.z, 7, 1).length); if (!vs.length) return false;   // only where someone could want a cone
  const o = pick(vs), m = o.mov; m.park = true; m.laneT = 1.2;
  const E = {q: [], cones: [], at: () => [o.x, o.z],
    step(dt) {
      if (!m.parked && m.park && m.lane > 1.12) {
        m.parked = true; E.tStop = E.t;
        if (exSeen(o.x, o.z) && exHeard()) [1047, 1319, 1568, 1319, 1175, 1397, 1568].forEach((f, k) => tone(f, .15, 'triangle', .03, 1, k * .17));
        const look = () => [o.x, o.z]; E.q = exPeople(o.x, o.z, 8, 4); E.q.forEach(p => { p.mov.ev = {own: E, mode: 'goto', sp: 1, look, tx: p.x, tz: p.z}; });
      }
      if (m.parked) {
        const nx = -m.fz, nz = m.fx;
        E.q = E.q.filter(p => p.mov.ev && p.mov.ev.own === E && p.mov.ev.mode !== 'back');
        E.q.forEach((p, k) => { const e = p.mov.ev, tx = o.x + nx * .75 - m.fx * (k * .38 - .1), tz = o.z + nz * .75 - m.fz * (k * .38 - .1);
          if (!(Math.hypot(e.tx - tx, e.tz - tz) <= .05)) { e.tx = tx; e.tz = tz; if (e.mode === 'wait') e.mode = 'goto'; }
          if (k === 0 && e.mode === 'wait' && (e.buy = (e.buy || 0) + dt) > 2.2) { e.mode = 'back'; const c = EX_CONE.clone(); E.g.add(c); E.cones.push({c, p, t: 0}); if (exSeen(o.x, o.z) && exHeard()) tone(1568, .08, 'triangle', .03, 1.3); } });
        if ((!E.q.length && E.t - E.tStop > 4) || E.t - E.tStop > 30) { m.parked = false; m.park = false; m.laneT = .66; E.gone = E.t; }
      }
      for (let k = E.cones.length - 1; k >= 0; k--) { const c = E.cones[k]; c.t += dt; c.c.position.set(c.p.x, c.p.k.h * c.p.sc + .16 + Math.sin(c.t * 4) * .02, c.p.z); if (c.t > 4) { E.g.remove(c.c); E.cones.splice(k, 1); } }
      if (E.gone != null && E.t - E.gone > 3 && !E.cones.length) E.done = true;
    },
    cleanup() { m.park = false; m.parked = false; m.lane = .66; m.laneT = null; }};
  return exEvNew(E);
}
function exEvStart() { if (!EXE.g) EXE.g = exEvBuild(); scene.add(EXE.g); EXE.g.visible = false; EXE.jam = null; EXE.next = rnd(8, 14); }
function exEvStop() { if (EXE.jam) { EXE.jam.o.mov.broken = false; exClearJam(); } EXE.jam = null; if (EXE.ev) exEvEnd(true); if (EXE.g) { EXE.g.visible = false; scene.remove(EXE.g); } }
// cars stuck behind a queue of two or more may pull into the other lane to get past; meet oncoming traffic there and both lanes lock up
function exMaybeOvertake(o) {
  const m = o.mov, b = EXE.jam.o; let n = 0, c = m.by;
  while (c && !c.mov.broken && n < 12) { n++; c = c.mov.by; }
  if (c !== b || n < 2 || Math.random() > .55) return;
  if (m.fx * b.mov.fx + m.fz * b.mov.fz < .95 || Math.abs((b.x - o.x) * m.fz - (b.z - o.z) * m.fx) > .4) return;   // only along the same straight street
  m.ot = 'out'; m.laneT = -.66;
}
function exOvertakeStep(o) {
  const m = o.mov, b = EXE.jam && EXE.jam.o;
  if (m.ot !== 'back' && (!b || (o.x - b.x) * m.fx + (o.z - b.z) * m.fz > b.k.s * b.sc + o.s + .5 || m.fx * b.mov.fx + m.fz * b.mov.fz < .7)) { m.ot = 'back'; m.laneT = .66; }
  else if (m.ot === 'out' && m.lane < -.4) m.ot = 'pass';
  else if (m.ot === 'back' && m.lane > .6) { m.ot = null; m.laneT = null; m.lane = .66; }
}
const exClearJam = () => { for (const c of city.cars) { const m = c.mov; m.jam = false; m.by = null; if (m.ot || m.laneT != null) { m.ot = null; m.laneT = null; m.lane = .66; } } };   // out of sight: everyone just carries on
function exJamBegin(onlyGT) {
  const seen = o => _fr.containsPoint(_v.set(o.x, .3, o.z)), m = o => o.mov;
  const straight = o => { const c = m(o).cell; return m(o).from !== m(o).to && m(o).to - c === c - m(o).from && N4(c).filter(j => city.lay.road[j]).length === 2; };
  const near = city.cars.filter(o => o.alive && (!onlyGT || o.k.id === 'gtConv') && o.k.cat === 'ô tô' && o.k.id !== 'ambulance' && straight(o) && m(o).u > .3 && m(o).u < .7 && seen(o) && Math.hypot(o.x - EX.x, o.z - EX.z) < EX.d * .7 + 6);
  if (!near.length || EX.d > 90) return false;                              // nothing to see from up there: try again a bit later
  const gt = near.filter(o => o.k.id === 'gtConv'), o = gt.length && Math.random() < .7 ? pick(gt) : pick(near), g = EXE.g,   // the German convertible breaks down far more often than anything else
    s = o.sc, L = o.k.s * s, ud = g.userData; o.mov.broken = true;
  ud.warn.position.set(-L - .38, .22, 0); ud.drv.position.set(.2 * L, 0, .62 * s);
  for (const l of ud.lamps) l.position.set(l.userData.p[0] * .97 * L, .28 * s, l.userData.p[1] * .25 * s);
  EXE.jam = {o, t: 0, out: 0, id: (EXE.n = (EXE.n || 0) + 1)}; g.visible = true; return true;
}
function exEvents(dt) {
  const J = EXE.jam;
  if (J) {
    const o = J.o, g = EXE.g, ud = g.userData; J.t += dt;
    g.position.set(o.x, 0, o.z); g.rotation.y = o.ry;
    const on = (J.t * 1.6 % 1) < .5; for (const l of ud.lamps) l.visible = on;                 // hazard lights
    for (const p of ud.smoke) { const k = (J.t * .45 + p.userData.ph) % 1;                      // a thin plume from under the bonnet
      p.position.set(.6 * o.k.s * o.sc - k * .25, o.k.h * o.sc * .85 + k * 1.1, Math.sin(k * 7 + p.userData.ph * 9) * .08); p.scale.setScalar(.6 + k * 1.6); p.material.opacity = .55 * (1 - k); }
    ud.drv.position.y = Math.abs(Math.sin(J.t * 3)) * .03; ud.drv.rotation.y = Math.PI / 2 + Math.sin(J.t * 1.3) * .5;   // the driver fidgets beside it
    J.out = _fr.containsPoint(_v.set(o.x, .3, o.z)) ? 0 : J.out + dt;
    if (J.out > EXE_OUT || !o.alive) { o.mov.broken = false; EXE.jam = null; exClearJam(); g.visible = false; EXE.next = rnd(20, 40); }
    return;
  }
  const E = EXE.ev;
  if (E) {
    E.t += dt; E.step(dt); const [x, z] = E.at(); E.out = exSeen(x, z) ? 0 : E.out + dt;
    if (E.done || E.out > EXE_OUT) exEvEnd(!E.done);
    return;
  }
  if (Math.random() < dt / 6 && exJamBegin(true)) return;                  // and a GT convertible in sight can conk out any moment
  EXE.next -= dt; if (EXE.next > 0) return;
  EXE.next = exShuf([exJamBegin, exSirenBegin, exChicksBegin, exChaseBegin, exMobBegin, exIceBegin]).some(f => f()) ? 0 : rnd(4, 7);
}
// ---- the collection browser (explore only): every kind of thing there is to swallow, grouped, with what you already have.
// Little 3D thumbnails are drawn once, a few per frame, into an offscreen target; tap one to fly to the nearest of it in town
const CAT_NAME = c => c.charAt(0).toUpperCase() + c.slice(1);
function collGroups() {
  const by = new Map(), seen = new Set();
  for (const k of KIND_LIST) { if (seen.has(k.label) || !COLL_ALL.includes(k.label)) continue; seen.add(k.label); (by.get(k.cat) || by.set(k.cat, []).get(k.cat)).push(k); }
  const vol = k => k.s * k.s * k.h;
  return [...by].map(([cat, items]) => ({cat, items: items.sort((a, b) => vol(a) - vol(b))}))
    .sort((a, b) => a.items.reduce((t, k) => t + vol(k), 0) / a.items.length - b.items.reduce((t, k) => t + vol(k), 0) / b.items.length);
}
const THUMB = {cache: new Map(), queue: [], raf: 0}, TH = 112;
function thumbInit() {
  if (THUMB.rt) return; const T = THUMB;
  T.rt = new THREE.WebGLRenderTarget(TH, TH); T.rt.texture.encoding = THREE.sRGBEncoding; T.px = new Uint8Array(TH * TH * 4);
  T.scene = new THREE.Scene(); T.scene.add(new THREE.HemisphereLight(0xffffff, 0x9a8fae, .95)); const d = new THREE.DirectionalLight(0xffffff, .85); d.position.set(-3, 5, 4); T.scene.add(d);
  T.cam = new THREE.PerspectiveCamera(28, 1, .01, 200); T.mesh = new THREE.Mesh(KIND_LIST[0].geo, MAT); T.scene.add(T.mesh); T.cc = new THREE.Color();
}
function thumbDraw(k) {
  const T = THUMB; if (T.cache.has(k.label)) return T.cache.get(k.label);
  thumbInit(); const g = k.geo; if (!g.boundingSphere) g.computeBoundingSphere(); const bs = g.boundingSphere, r = Math.max(.02, bs.radius);
  T.mesh.geometry = g; const dist = r / Math.sin(14 * Math.PI / 180), a = .75, el = .5;   // three-quarter view from a little above
  T.cam.position.set(bs.center.x + Math.cos(el) * Math.cos(a) * dist, bs.center.y + Math.sin(el) * dist, bs.center.z + Math.cos(el) * Math.sin(a) * dist); T.cam.near = dist * .2; T.cam.far = dist * 3; T.cam.updateProjectionMatrix(); T.cam.lookAt(bs.center);
  renderer.getClearColor(T.cc); const ca = renderer.getClearAlpha(), sh = renderer.shadowMap.enabled; renderer.shadowMap.enabled = false;
  renderer.setRenderTarget(T.rt); renderer.setClearColor(0x000000, 0); renderer.clear(); renderer.render(T.scene, T.cam); renderer.readRenderTargetPixels(T.rt, 0, 0, TH, TH, T.px);
  renderer.setRenderTarget(null); renderer.setClearColor(T.cc, ca); renderer.shadowMap.enabled = sh;
  const img = new ImageData(TH, TH); for (let y = 0; y < TH; y++) img.data.set(T.px.subarray((TH - 1 - y) * TH * 4, (TH - y) * TH * 4), y * TH * 4);   // the target is upside down
  T.cache.set(k.label, img); return img;
}
function thumbPump() {
  THUMB.raf = 0; const t0 = performance.now();
  while (THUMB.queue.length && performance.now() - t0 < 10) {
    let i = THUMB.queue.findIndex(([, cv]) => cv._vis); if (i < 0) i = 0;          // what is on screen first
    const [k, cv] = THUMB.queue.splice(i, 1)[0]; if (cv.isConnected) cv.getContext('2d').putImageData(thumbDraw(k), 0, 0); }
  if (THUMB.queue.length) THUMB.raf = requestAnimationFrame(thumbPump);
}
function collOpen() {
  if (!EX.on || EX.sheet) return; secretClose(); EX.keys.clear();
  const gs = collGroups(), n = coll.size, all = COLL_ALL.length, sh = document.createElement('div'); sh.className = 'exColl'; sh.id = 'exColl';
  sh.innerHTML = `<div class="ecCard" role="dialog" aria-label="Bộ sưu tập"><div class="ecHead"><div><b>Bộ sưu tập</b><small>Đã nuốt <b>${n}</b>/${all} món trong game chính</small></div><button class="ecX" id="ecX" aria-label="Đóng"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div>
    <div class="ecBar"><i style="width:${(n / all * 100).toFixed(1)}%"></i></div>
    <div class="ecFilter"><button class="on" data-f="all">Tất cả</button><button data-f="have">Đã có · ${n}</button><button data-f="miss">Chưa có · ${all - n}</button></div>
    <div class="ecBody">${gs.map((g, gi) => `<section><h3>${CAT_NAME(g.cat)}<span>${g.items.filter(k => coll.has(k.label)).length}/${g.items.length}</span></h3><div class="ecGrid">${g.items.map((k, i) =>
      `<button class="ecIt ${coll.has(k.label) ? 'have' : 'miss'}" data-g="${gi}" data-i="${i}"><canvas width="${TH}" height="${TH}"></canvas><span></span></button>`).join('')}</div></section>`).join('')}</div>
    <p class="ecFoot">Chạm vào một món để bay tới chỗ gần nhất có món đó</p></div>`;
  sh.querySelectorAll('.ecIt').forEach(b => { const k = gs[+b.dataset.g].items[+b.dataset.i]; b.querySelector('span').textContent = k.label; b.title = k.label;
    THUMB.queue.push([k, b.querySelector('canvas')]); b.onclick = () => collGo(k); });
  sh.querySelectorAll('.ecFilter button').forEach(b => b.onclick = () => {
    sh.querySelectorAll('.ecFilter button').forEach(x => x.classList.toggle('on', x === b)); const f = b.dataset.f;
    sh.querySelectorAll('.ecIt').forEach(it => { it.hidden = f !== 'all' && !it.classList.contains(f); });
    sh.querySelectorAll('section').forEach(sc => { sc.hidden = !sc.querySelector('.ecIt:not([hidden])'); });
  });
  sh.onclick = e => { if (e.target === sh) collClose(); };
  EX.ui.appendChild(sh); EX.sheet = sh; $('#ecX').onclick = collClose;
  if (window.IntersectionObserver) { const io = new IntersectionObserver(es => es.forEach(e => { e.target._vis = e.isIntersecting; }), {root: sh.querySelector('.ecBody'), rootMargin: '120px 0px'}); sh.querySelectorAll('canvas').forEach(c => io.observe(c)); sh._io = io; } EX.ui.classList.add('sheet');
  requestAnimationFrame(() => sh.classList.add('in')); if (!THUMB.raf) THUMB.raf = requestAnimationFrame(thumbPump); tone(880, .05, 'triangle', .04);
}
function collClose() { const sh = EX.sheet; if (!sh) return; EX.sheet = null; sh._io && sh._io.disconnect(); THUMB.queue.length = 0; EX.ui && EX.ui.classList.remove('sheet'); sh.classList.remove('in'); setTimeout(() => sh.remove(), 220); }
// the event slot machine (explore only): spin, and one of the street events happens right here, in view
const SLOT_IC = '<svg class="mi" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="3" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8.5 8.5v7M15.5 8.5v7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const EX_SLOT = [[exJamBegin, 'Siêu xe dở chứng'], [exSirenBegin, 'Xe cứu thương'], [exChicksBegin, 'Đàn gà con qua đường'], [exChaseBegin, 'Chó đuổi mèo'], [exMobBegin, 'Flashmob'], [exIceBegin, 'Xe kem']];
const exSay = t => { const el = $('#exToast'); if (!el) return; el.textContent = t; el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => { el.hidden = true; }, 2400); };
// where to take the camera so a given event can happen (some need a particular car or dancer in view, all need you fairly low)
const EX_ANCHOR = {
  'Siêu xe dở chứng': () => { const o = pick(city.cars.filter(o => o.alive && o.k.cat === 'ô tô' && o.k.id !== 'ambulance')); return o && [o.x, o.z]; },
  'Flashmob': () => { const o = pick(city.movers.filter(o => o.alive && o.k.id === 'memeTiktok' && !o.mov.ev)); return o && [o.x, o.z]; },
  'Xe kem': () => { const o = pick(city.cars.filter(o => o.alive && o.k.id === 'icecream' && exPeople(o.x, o.z, 9, 1).length)) || pick(city.cars.filter(o => o.alive && o.k.id === 'icecream')); return o && [o.x, o.z]; },
  'Chó đuổi mèo': () => { const ls = []; for (let i = 0; i < NC * NC; i++) if (!city.lay.road[i] && N4(i).length === 4 && N4(i).every(j => city.lay.road[j])) ls.push(i); const i = pick(ls); return i != null && [cellX(i % NC), cellX(i / NC | 0)]; },
};
async function exSlot() {
  const sl = $('#exSlot'), slot = sl && sl.querySelector('.sm'); if (!slot || EX.slotBusy) return;
  if (EXE.jam || EXE.ev) { exSay('Đang có sự kiện rồi, xem đã nhé'); return; }
  EX.slotBusy = true; EXE.next = Math.max(EXE.next, 20); EX.track = null;
  clearTimeout(sl._t); sl.classList.remove('out'); sl.hidden = false; slot.classList.remove('won'); const strip = slot.querySelector('.slotStrip'); strip.style.transform = ''; strip.innerHTML = '<div>? ? ?</div>';
  slot.classList.add('wind'); tone(330, .05, 'square', .03, .8); tone(392, .05, 'square', .03, .8, .14); setTimeout(() => { slot.classList.remove('wind'); if (EX.slotBusy && !slot.classList.contains('spin')) slot.classList.add('idle'); }, 520);
  // the ones you haven't seen lately come first; the very last one only if nothing else can happen
  const recent = EX.recent || (EX.recent = []), last = recent[recent.length - 1];
  const order = exShuf(EX_SLOT.filter(e => e[1] !== last)).sort((a, b) => recent.includes(a[1]) - recent.includes(b[1]));
  let hit = null; const go = e => { if (!hit && e[0]()) hit = e; return !!hit; };
  const flyTo = a => new Promise(res => { if (!a || !EX.on) { res(); return; } exFly(a[0], a[1], Math.min(EX.gd, 34)); const t0 = performance.now(); const w = () => (!EX.fly || performance.now() - t0 > 2600) ? res() : setTimeout(w, 80); setTimeout(w, 80); });
  const anchor = e => EX_ANCHOR[e[1]] ? EX_ANCHOR[e[1]]() : [EX.gx, EX.gz];
  // here first; if it can't happen here, take the camera where it can (the machine bobs while you fly)
  let flights = 0;
  for (const e of order) { if (hit || !EX.on) break; if (go(e)) break; if (EX_ANCHOR[e[1]] && flights < 2) { flights++; await flyTo(anchor(e)); go(e); } }
  if (!hit) EX_SLOT.some(go);
  if (!EX.on) { EX.slotBusy = false; return; }
  slot.classList.remove('idle');
  const done = () => { EX.slotBusy = false; sl._t = setTimeout(() => { sl.classList.add('out'); sl._t = setTimeout(() => { sl.hidden = true; }, 260); }, 1500); };
  slotSpin(slot, hit ? hit[1] : 'Yên ắng quá…', EX_SLOT.map(e => e[1]), done);
  if (!hit) { exSay('Chỗ này yên ắng quá, bay thấp xuống hoặc sang khu khác rồi quay lại nhé'); return; }
  recent.push(hit[1]); if (recent.length > 3) recent.shift();
  // fly down to it and keep it in frame for a few seconds (some of them move)
  const at = EXE.jam ? (o => () => o.alive && [o.x, o.z])(EXE.jam.o) : (E => () => EXE.ev === E && E.at())(EXE.ev), p0 = at();
  if (p0) { exFly(p0[0], p0[1], Math.min(EX.gd, 24)); EX.track = {at, t: 8}; }
}
function collGo(k) {
  let best = null, bd = 1e9; const cx = EX.gx, cz = EX.gz;
  for (const o of city.objs) if (o.alive && o.k.label === k.label) { const d = Math.hypot(o.x - cx, o.z - cz); if (d < bd) { bd = d; best = o; } }
  const toast = $('#exToast');
  if (!best) { if (toast) { toast.textContent = `Thành phố này hiện không có ${k.label.toLowerCase()}`; toast.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => { toast.hidden = true; }, 2200); } return; }
  collClose(); EX.pick = null; const h = best.k.h * best.sc; exFly(best.x, best.z, Math.max(EX_DMIN + 1, Math.min(70, 7 + h * 5)), best);
}
{ // input, only while exploring
  const cv = canvas; let tapAt = 0, tapX = 0, tapY = 0;
  const two = () => { const v = [...EX.pts.values()]; return v.length >= 2 ? {mx: (v[0].x + v[1].x) / 2, my: (v[0].y + v[1].y) / 2, d: Math.hypot(v[0].x - v[1].x, v[0].y - v[1].y), a: Math.atan2(v[1].y - v[0].y, v[1].x - v[0].x)} : null; };
  const pan = (dx, dy) => { const k = EX.d * 2 * Math.tan(camera.fov * Math.PI / 360) / innerHeight, p = exPitch(EX.d);
    const fx = -Math.sin(EX.yaw), fz = -Math.cos(EX.yaw), rx = Math.cos(EX.yaw), rz = -Math.sin(EX.yaw);
    EX.gx += (-rx * dx + fx * dy / Math.sin(p)) * k; EX.gz += (-rz * dx + fz * dy / Math.sin(p)) * k; EX.fly = null; EX.track = null; };
  cv.addEventListener('pointerdown', e => { if (!EX.on) return; e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (err) {}
    EX.pts.set(e.pointerId, {x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: performance.now(), btn: e.button}); EX.g2 = two(); });
  cv.addEventListener('pointermove', e => { if (!EX.on) return; const p = EX.pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
    if (EX.pts.size >= 2) { const g = two(), g0 = EX.g2; if (g && g0) { EX.gd *= g0.d / Math.max(10, g.d); EX.gyaw -= g.a - g0.a; pan(g.mx - g0.mx, g.my - g0.my); EX.fly = null; EX.track = null; } EX.g2 = g; }
    else if (p.btn === 2 || e.shiftKey) EX.gyaw -= dx * .006; else pan(dx, dy); });
  const up = e => { if (!EX.on) return; const p = EX.pts.get(e.pointerId); EX.pts.delete(e.pointerId); EX.g2 = two(); if (!p) return;
    if (Math.hypot(e.clientX - p.x0, e.clientY - p.y0) < 8 && performance.now() - p.t0 < 350 && p.btn !== 2) {
      const now = performance.now();
      if (now - tapAt < 320 && Math.hypot(e.clientX - tapX, e.clientY - tapY) < 40) { const g = exGround(e.clientX, e.clientY); if (g) exFly(g[0], g[1], EX.gd * .5); tapAt = 0; }
      else { tapAt = now; tapX = e.clientX; tapY = e.clientY; exPickAt(e.clientX, e.clientY); } } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { if (!EX.on) return; e.preventDefault(); EX.gd *= Math.exp(e.deltaY * .0012); EX.fly = null; EX.track = null; }, {passive: false});
  cv.addEventListener('contextmenu', e => { if (EX.on) e.preventDefault(); });
  addEventListener('keydown', e => { if (!EX.on) return; const k = e.key.toLowerCase(); if (k === 'escape') { if (EX.sheet) collClose(); else exitExplore(); return; } if (EX.sheet) return; EX.keys.add(k); if (k.startsWith('arrow')) e.preventDefault(); });
  addEventListener('keyup', e => { if (EX.on) EX.keys.delete(e.key.toLowerCase()); });
  addEventListener('blur', () => EX.keys && EX.keys.clear && EX.keys.clear());
}

/* bonus question at the end: general tech knowledge, one per game, never the same one twice in a row */
const QUIZ = [
  {q: 'Dữ liệu cần tìm đã có sẵn trong cache nên được trả về ngay. Trường hợp này gọi là gì?', o: ['Cache hit', 'Cache miss', 'Timeout'], why: 'Tìm thấy sẵn trong cache là cache hit: nhanh và không phải hỏi tới nguồn gốc.'},
  {q: 'Dữ liệu không có trong cache, hệ thống phải đọc từ database. Trường hợp này gọi là gì?', o: ['Cache miss', 'Cache hit', 'Replication'], why: 'Không có trong cache thì phải hỏi nguồn gốc: đó là cache miss.'},
  {q: 'Dữ liệu gốc vừa thay đổi. Việc xoá hoặc làm mới bản đã lưu trong cache gọi là gì?', o: ['Cache invalidation', 'Cache warming', 'Load balancing'], why: 'Bản trong cache đã cũ so với dữ liệu gốc nên phải bỏ đi hoặc nạp lại: cache invalidation.'},
  {q: 'Cache vừa khởi động lại, chưa lưu gì nên hầu hết yêu cầu đều miss. Tình trạng này gọi là gì?', o: ['Cache lạnh (cold cache)', 'Cache nóng (hot cache)', 'Cache đầy'], why: 'Cache trống chưa có dữ liệu nên hit rate rất thấp. Có thể nạp trước dữ liệu hay dùng (cache warming).'},
  {q: 'TTL (time-to-live) của một mục trong cache dùng để làm gì?', o: ['Đặt thời gian tối đa mục đó được giữ trước khi hết hạn', 'Đo tốc độ mạng', 'Giới hạn số người dùng'], why: 'Hết TTL thì mục bị coi là cũ và phải lấy lại từ nguồn, nhờ vậy dữ liệu không cũ mãi.'},
  {q: 'Cache đầy, cần bỏ bớt. Chiến lược LRU sẽ bỏ mục nào trước?', o: ['Mục lâu nhất chưa được dùng tới', 'Mục mới được thêm vào nhất', 'Mục có kích thước lớn nhất'], why: 'LRU (Least Recently Used) bỏ mục lâu nhất không ai đụng tới, vì khả năng cần lại thấp nhất.'},
  {q: 'Một key rất hot vừa hết hạn, hàng nghìn request cùng lúc đổ về database. Hiện tượng này gọi là gì?', o: ['Cache stampede', 'Cache hit', 'Replication lag'], why: 'Nhiều request cùng miss một lúc dồn hết về nguồn (thundering herd). Cách chữa: khoá khi nạp lại, hoặc làm mới trước khi hết hạn.'},
  {q: 'Cache phù hợp nhất với loại dữ liệu nào?', o: ['Đọc nhiều, ít thay đổi', 'Ghi liên tục, mỗi lần đọc một khác', 'Chỉ đọc đúng một lần'], why: 'Dữ liệu đọc nhiều mà ít đổi thì cache trả lời hộ được nhiều lần, ít phải làm mới.'},
  {q: 'Trong mô hình Primary – Replica, thao tác ghi (thêm, sửa, xoá) nên gửi tới đâu?', o: ['Primary', 'Replica gần nhất', 'Bất kỳ Replica nào'], why: 'Chỉ bản gốc nhận ghi để dữ liệu không bị lệch, sau đó các Replica chép theo.'},
  {q: 'Replica luôn chậm hơn Primary vài mili giây tới vài giây. Hiện tượng này gọi là gì?', o: ['Replication lag', 'Cache hit', 'Deadlock'], why: 'Thay đổi phải mất thời gian để chép từ bản gốc tới bản sao: replication lag.'},
  {q: 'Vừa đổi ảnh đại diện xong, mở lại hồ sơ vẫn thấy ảnh cũ. Nguyên nhân hay gặp nhất là gì?', o: ['Lần đọc đi vào Replica chưa kịp cập nhật', 'Ảnh mới bị xoá', 'Primary lưu sai'], why: 'Đọc ngay sau khi ghi mà trúng bản sao cũ. Nhiều hệ thống cho đọc từ Primary trong vài giây đầu (read-your-writes).'},
  {q: 'Thêm nhiều Replica giúp ích cho loại tải nào?', o: ['Tải đọc', 'Tải ghi', 'Cả hai như nhau'], why: 'Replica chia bớt việc đọc. Ghi vẫn phải qua Primary, còn tốn thêm công đồng bộ cho từng bản sao.'},
  {q: 'Primary bị sập, một Replica được nâng lên làm Primary mới. Quá trình này gọi là gì?', o: ['Failover', 'Sharding', 'Caching'], why: 'Failover là chuyển vai trò sang máy dự phòng để hệ thống tiếp tục chạy.'},
  {q: 'Chia dữ liệu ra nhiều database, mỗi database giữ một phần người dùng. Kỹ thuật này gọi là gì?', o: ['Sharding', 'Replication', 'Caching'], why: 'Sharding chia nhỏ dữ liệu theo khoá (ví dụ theo ID) để mỗi máy chỉ gánh một phần.'},
  {q: 'Load balancer làm nhiệm vụ gì?', o: ['Chia request đều cho nhiều server', 'Nén dữ liệu', 'Mã hoá mật khẩu'], why: 'Chia tải để không server nào bị dồn quá sức, và bỏ qua server đang lỗi.'},
  {q: 'Request chờ quá giới hạn thời gian cho phép rồi bị huỷ. Lỗi này gọi là gì?', o: ['Timeout', 'Cache hit', 'Failover'], why: 'Quá thời gian chờ thì request bị huỷ, người dùng thấy lỗi dù server có thể vẫn chạy.'},
  {q: 'Gửi lại một yêu cầu thanh toán nhiều lần mà tiền chỉ bị trừ đúng một lần. Tính chất này gọi là gì?', o: ['Idempotency', 'Latency', 'Sharding'], why: 'Thao tác idempotent cho cùng kết quả dù chạy lại bao nhiêu lần: rất quan trọng khi mạng chập chờn phải retry.'},
  {q: 'Thời gian một request đi từ người dùng tới server và quay về gọi là gì?', o: ['Độ trễ (latency)', 'Băng thông (bandwidth)', 'Dung lượng (storage)'], why: 'Latency đo một request mất bao lâu. Throughput đo bao nhiêu request xử lý được mỗi giây.'},
  {q: 'Tìm đường ngắn nhất (ít bước nhất) giữa hai người trong mạng bạn bè nên dùng thuật toán nào?', o: ['BFS (tìm kiếm theo chiều rộng)', 'Sắp xếp nổi bọt', 'Tìm kiếm nhị phân'], why: 'BFS loang ra từng lớp: bạn, bạn của bạn… nên gặp người cần tìm ở lớp nào thì đó là số bước ít nhất.'},
  {q: "Tính năng 'Những người bạn có thể biết' thường dựa chủ yếu vào điều gì?", o: ['Số bạn chung giữa hai người', 'Tên giống nhau', 'Thời điểm tạo tài khoản'], why: 'Càng nhiều bạn chung thì càng có khả năng hai người quen nhau ngoài đời.'},
  {q: 'Người dùng mới chưa có lịch sử hay kết nối nào, hệ thống khó gợi ý cho họ. Bài toán này gọi là gì?', o: ['Cold start', 'Cache miss', 'Deadlock'], why: 'Chưa có dữ liệu để dựa vào: phải dùng thông tin khác như danh bạ, sở thích khai báo, hoặc gợi ý phổ biến.'},
  {q: 'Chia khách hàng thành các nhóm có chung đặc điểm để gửi đúng ưu đãi gọi là gì?', o: ['Phân khúc (segmentation)', 'Sao chép (replication)', 'Cân bằng tải'], why: 'Segmentation giúp nhắm đúng người, đỡ lãng phí và đỡ làm phiền khách.'},
  {q: 'Một khách vừa rút lại đồng ý nhận quảng cáo. Hệ thống nên ngừng gửi khi nào?', o: ['Ngay lập tức', 'Cuối tháng', 'Sau chiến dịch đang chạy'], why: 'Consent phải được tôn trọng ngay khi khách đổi ý: gửi tiếp là vi phạm quyền riêng tư.'},
  {q: 'Tỉ lệ người nhận ưu đãi thực sự dùng nó gọi là gì?', o: ['Tỉ lệ chuyển đổi (conversion rate)', 'Tỉ lệ cache hit', 'Uptime'], why: 'Conversion rate cho biết chiến dịch hiệu quả thật hay chỉ gửi cho đẹp số.'},
  {q: 'Giới hạn số lần gửi thông báo cho mỗi người trong một khoảng thời gian gọi là gì?', o: ['Frequency cap', 'Rate of return', 'Cache TTL'], why: 'Gửi quá dày làm khách mệt và tắt thông báo: frequency cap giữ trải nghiệm dễ chịu.'}
];
const QUIZ_M = 1;   // a right answer adds 1 m
const QUIZ_T = 30;  // seconds before an unanswered question skips itself
function quiz() {
  const last = store.get('lastq', ''), pool = QUIZ.filter(q => q.q !== last), Q = pick(pool); store.set('lastq', Q.q);
  const order = Q.o.map((o, n) => n).sort(() => Math.random() - .5);
  panel(`<div class="kicker">CÂU HỎI THƯỞNG · ĐÚNG +${QUIZ_M} M</div><h2 class="qh">${Q.q}</h2>
    <div class="quiz">${order.map(n => `<button data-n="${n}"><span>${Q.o[n]}</span></button>`).join('')}</div>
    <p id="why" class="why"></p><button class="go" id="qNext" hidden>Xem kết quả</button><button class="linkbtn" id="qSkip">Bỏ qua, xem kết quả · <b>${QUIZ_T}</b> giây</button>`);
  // nobody answers in QUIZ_T s (the player walked off): no answer, no bonus, on to the results
  const sk = $('#qSkip'), cd = sk.querySelector('b'); let left = QUIZ_T;
  const tick = setInterval(() => { if (!sk.isConnected || sk.hidden) return clearInterval(tick); cd.textContent = --left; if (left <= 0) { clearInterval(tick); cityShot(); } }, 1000);
  sk.onclick = () => { clearInterval(tick); cityShot(); };
  document.querySelectorAll('.quiz button').forEach(b => b.onclick = () => {
    const ok = +b.dataset.n === 0; clearInterval(tick); sk.hidden = true; b.classList.add('picked');
    document.querySelectorAll('.quiz button').forEach(x => {
      x.disabled = true;
      if (+x.dataset.n === 0) { x.classList.add('ok'); x.insertAdjacentHTML('beforeend', '<i class="mk">✓</i>'); }
      else if (x !== b) x.classList.add('fade');
    });
    if (ok) { G.quizM = QUIZ_M; sfx.level(); buzz(30); } else { b.classList.add('no'); b.insertAdjacentHTML('beforeend', '<i class="mk">✕</i>'); buzz([20, 30, 20]); }
    $('#why').innerHTML = `<b class="${ok ? 'okc' : 'noc'}">${ok ? `Chính xác! +${QUIZ_M} m.` : 'Chưa đúng.'}</b> ${Q.why}`;
    const nx = $('#qNext'); nx.hidden = false; nx.onclick = () => cityShot();
  });
}
const rankOf = m => m >= RANK.S ? 'S' : m >= RANK.A ? 'A' : m >= RANK.B ? 'B' : 'C';
// the bars moved (A 20 -> 25, S 33 -> 35): an unclaimed result from before that no longer makes A does not count any more
{ const e = store.get('elig', null); if (e && !store.get('claim', null)) { if (e.m < RANK.A) store.set('elig', null); else if (e.rank !== rankOf(e.m)) store.set('elig', {...e, rank: rankOf(e.m)}); } }
const hhmm = t => { const d = new Date(t); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
function giftBlock(elig, now) {
  const claim = store.get('claim', null);
  if (claim) return `<div class="prize claimed">Đã nhận quà lúc <b>${hhmm(claim.at)}</b> · hạng ${claim.rank}, ${fmtBig(claim.m)} m</div>`;
  if (!elig) return `<div class="prize no">Cần lớn tới <b>${RANK.A} m</b> (hạng A) để nhận quà. Chơi lại bao nhiêu lần cũng được!</div>`;
  return `<div class="prize live" id="giftLive"><div class="lv"><b>ĐỦ ĐIỀU KIỆN NHẬN QUÀ</b><span id="liveClock"></span></div>
    <div>${now ? 'Chúc mừng! ' : `Bạn đã đạt hạng ${elig.rank} (${fmtBig(elig.m)} m) ở lượt trước. `}Đưa điện thoại này cho anh chị ở trạm Core Service.</div>
    <button class="hold" id="holdBtn"><i></i><span>Trạm: giữ 2 giây để xác nhận đã phát quà</span></button></div>`;
}
function wireGift() {
  const clock = $('#liveClock'); if (clock) { const tick = () => { if (!document.body.contains(clock)) return; const d = new Date(); clock.textContent = hhmm(d) + ':' + String(d.getSeconds()).padStart(2, '0'); setTimeout(tick, 250); }; tick(); }
  const hb = $('#holdBtn'); if (!hb) return; const fill = hb.querySelector('i'); let t0 = 0, raf = 0;
  const stop = () => { t0 = 0; cancelAnimationFrame(raf); fill.style.width = '0%'; };
  const step = () => { if (!t0) return; const k = (performance.now() - t0) / 2000; fill.style.width = Math.min(100, k * 100) + '%'; if (k < 1) { raf = requestAnimationFrame(step); return; }
    const elig = store.get('elig', null); store.set('claim', {at: Date.now(), rank: elig.rank, m: elig.m}); buzz(40); $('#giftLive').outerHTML = giftBlock(elig, false); };
  hb.addEventListener('pointerdown', e => { e.preventDefault(); t0 = performance.now(); raf = requestAnimationFrame(step); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => hb.addEventListener(ev, stop)); hb.addEventListener('contextmenu', e => e.preventDefault());
}
/* ---------------- a title for this run, drawn on a little slot machine ----------------
   Just for fun (it never changes the rank or the gift): it reads how you played, the reel spins and stops on it. */
const TITLE_CAT = {'đồ ăn vặt': 'Thánh ăn vặt', 'thú cưng': 'Kẻ thù của mèo cún', 'hội meme': 'Chúa tể meme', 'ô tô': 'Kẻ thù của kẹt xe', 'xe cộ': 'Ông trùm bãi xe',
  'nhà': 'Đội giải toả', 'cao ốc': 'Kẻ nuốt chọc trời', 'quán xá': 'Khách quen mọi quán', 'cây cối': 'Kẻ phá vườn', 'bạn đi ké': 'Bạn đồng hành quốc dân',
  'động vật': 'Bạn của sở thú', 'đồ lặt vặt': 'Thánh nhặt đồ rơi'};
const TITLE_ALL = [...new Set(Object.values(TITLE_CAT).concat(['Huyền thoại Cache', 'Kẻ nuốt Toà MoMo', 'Thợ săn Cache', 'Ăn miếng trả miếng', 'Bao cát di động', 'Cuồng không phanh',
  'Cache hit 99,9%', 'Chiến thần nhiệm vụ', 'Tân binh Cache Lăn', 'Bữa trưa của đối thủ']))];
function runTitle(dead) {
  if (dead) return `Bữa trưa của ${G.dead.name}`;
  if (B.cats['toà MoMo']) return 'Kẻ nuốt Toà MoMo';
  const m = B.rT * M_PER_R, c = [];
  if (rankOf(m) === 'S') c.push('Huyền thoại Cache');
  if ((G.rivalsEaten || 0) >= 1) c.push('Thợ săn Cache');
  if ((G.counters || 0) >= 2) c.push('Ăn miếng trả miếng');
  if ((G.bites || 0) >= 4) c.push('Bao cát di động');
  if ((G.fevers || 0) >= 5) c.push('Cuồng không phanh');
  if ((B.maxCombo || 0) >= 1500) c.push('Cache hit 99,9%');
  if (MS.list.length >= 2 && MS.list.every(q => q.done)) c.push('Chiến thần nhiệm vụ');
  const top = Object.entries(B.cats).filter(([k]) => TITLE_CAT[k]).sort((a, b) => b[1] - a[1])[0]; if (top && top[1] >= 15) c.push(TITLE_CAT[top[0]]);
  return c.length ? pick(c) : 'Tân binh Cache Lăn';
}
// one line under the title in the popup: why you got it
function titleWhy(title, dead) {
  const top = Object.entries(B.cats).sort((a, b) => b[1] - a[1])[0];
  if (dead) return `Bị ${G.dead.name} nuốt mất trước khi hết giờ`;
  const W = {'Kẻ nuốt Toà MoMo': 'Nuốt trọn Toà nhà MoMo, công trình to nhất thành phố',
    'Huyền thoại Cache': `Đạt hạng S với ${fmtBig(B.rT * M_PER_R)} m`, 'Thợ săn Cache': `Nuốt được ${G.rivalsEaten || 0} Cache đối thủ`,
    'Ăn miếng trả miếng': `Cắn trả đối thủ ${G.counters || 0} lần`, 'Bao cát di động': `Bị đối thủ cắn ${G.bites || 0} lần`,
    'Cuồng không phanh': `Vào chế độ cuồng ${G.fevers || 0} lần`, 'Cache hit 99,9%': `Combo dài nhất x${B.maxCombo || 0}`,
    'Chiến thần nhiệm vụ': `Hoàn thành cả ${MS.list.length} nhiệm vụ đã chọn`, 'Tân binh Cache Lăn': 'Ván này chưa có gì nổi bật, lăn thêm ván nữa nhé!'};
  if (W[title]) return W[title];
  const cat = Object.keys(TITLE_CAT).find(k => TITLE_CAT[k] === title);
  return cat ? `Nuốt ${B.cats[cat] || 0} ${cat}${top && top[0] === cat ? ', nhiều nhất ván này' : ''}` : '';
}
const slotHTML = (id, label) => `<div class="sm"${id ? ` id="${id}"` : ''}><div class="smBody"><div class="smTop"><i></i><i></i><i></i><b>${label}</b><i></i><i></i><i></i></div><div class="smWin"><i class="pl"></i><div class="slotWin"><div class="slotStrip"></div></div><i class="pl r"></i></div></div><div class="smLever"><i class="smBase"></i><i class="smStick"></i><i class="smKnob"></i></div></div>`;
// the title popup: pull the lever (or wait 30 s), watch it land, then it sits on the results as a plain badge
function titleShow(title, after, why = '') {
  const badge = () => { const b = $('#tBadge'); if (b) { b.textContent = title; b.title = why; b.hidden = false; b.classList.add('pop'); } after && after(); };
  if (CALM || window.__autoDeal) { badge(); return; }
  const ov = document.createElement('div'); ov.className = 'tOv';
  ov.innerHTML = `<b class="tK">Danh hiệu ván này</b>${slotHTML('', '✦ Danh hiệu ✦')}<p class="tWhy"></p><small class="tNote">Chạm vào máy để quay · tự quay sau <b>30</b> giây</small>`;
  document.body.appendChild(ov); requestAnimationFrame(() => ov.classList.add('in'));
  const sm = ov.querySelector('.sm'), note = ov.querySelector('.tNote'); let left = 30, state = 'wait', ct = 0;
  sm.querySelector('.slotStrip').innerHTML = '<div>? ? ?</div>'; sm.classList.add('idle');   // a soft bob while it waits for a tap
  const close = () => { if (state === 'gone') return; state = 'gone'; clearInterval(iv); clearTimeout(ct); removeEventListener('keydown', key, true); ov.classList.remove('in'); setTimeout(() => ov.remove(), 220); badge(); };
  const pull = () => { if (state !== 'wait') return; state = 'spin'; clearInterval(iv); note.textContent = '';
    sm.classList.remove('idle'); sm.classList.add('wind'); tone(330, .05, 'square', .03, .8); tone(392, .05, 'square', .03, .8, .14); tone(440, .05, 'square', .03, .8, .28);   // it shivers and hops first...
    setTimeout(() => { sm.classList.remove('wind'); slotSpin(sm, title, TITLE_ALL, () => { state = 'won'; const w = ov.querySelector('.tWhy'); w.textContent = why; w.classList.add('in'); note.textContent = 'Chạm để tiếp tục'; ct = setTimeout(close, why ? 4200 : 2600); }); }, 560); };   // ...then spins
  const iv = setInterval(() => { if (!ov.isConnected) { clearInterval(iv); return; } left--; const lb = note.querySelector('b'); if (lb) lb.textContent = left; if (left <= 0) pull(); }, 1000);
  const key = e => { if (e.key !== 'Enter' && e.key !== ' ') return; e.preventDefault(); e.stopPropagation(); if (state === 'wait') pull(); else if (state === 'won') close(); };
  addEventListener('keydown', key, true);
  ov.onclick = e => { if (state === 'wait' && e.target.closest('.sm')) pull(); else if (state === 'won') close(); };
}
function slotSpin(el, title, pool = TITLE_ALL, onDone) {
  const win = el.querySelector('.slotWin'), strip = win.querySelector('.slotStrip'), N = 14, rows = []; el.classList.remove('won');
  for (let k = 0; k < N - 1; k++) rows.push(pick(pool.filter(t => t !== title && t !== rows[rows.length - 1])));
  rows.push(title); strip.replaceChildren(...rows.map(t => { const d = document.createElement('div'); d.textContent = t; return d; }));
  const h = win.clientHeight || 40, end = () => { strip.style.transform = `translateY(${-(N - 1) * h}px)`; el.classList.add('won'); };
  if (CALM) { end(); onDone && onDone(); return; }
  el.classList.remove('pull'); void el.offsetWidth; el.classList.add('pull', 'spin'); tone(180, .09, 'square', .03, .7); setTimeout(() => el.classList.remove('pull'), 700);   // pull the lever...
  const D = 1700; let t0 = 0, last = -1;
  const step = () => { if (!el.isConnected) return; if (!t0) t0 = performance.now(); const k = Math.min(1, (performance.now() - t0) / D), p = 1 - Math.pow(1 - k, 3), y = p * (N - 1) * h;
    strip.style.transform = `translateY(${-y}px)`; const i = Math.floor(y / h + .5); if (i !== last) { last = i; tone(700 + i * 30, .025, 'square', .02); }
    if (k < 1) requestAnimationFrame(step); else { el.classList.remove('spin'); end(); tone(1319, .08, 'triangle', .06); tone(1760, .14, 'triangle', .06, 1, .08); buzz(15); onDone && onDone(); } };
  setTimeout(() => requestAnimationFrame(step), 280);   // ...and the reel starts as it hits the bottom
}
function results() {
  $('#tags').hidden = true;
  for (const q of MS.list) if (q.quantum) q.done = q.have >= q.n;   // the box is opened only now
  G.missM = G.dead ? 0 : Math.round(MS.list.reduce((t, q) => t + (q.done ? mB(q) : -MISS_PEN[q.tier]), 0) * 10) / 10;   // a hard one is a bet: missed, it costs you
  const m = Math.round((B.rT * M_PER_R + (G.dead ? 0 : (G.quizM || 0) + G.missM)) * 10) / 10, dead = !!G.dead, rank = dead ? 'D' : rankOf(m), best = store.get('best', 0), rec = !dead && m > best;
  if (rec) store.set('best', m);
  const exNew = !dead && !store.get('explore', false); if (exNew) store.set('explore', true);   // playing one game to the end unlocks the explore mode
  let elig = store.get('elig', null);
  if (GIFT_RANKS.includes(rank) && (!elig || m > elig.m)) { elig = {m, rank, at: Date.now()}; store.set('elig', elig); }
  const cats = Object.entries(B.cats).sort((a, b) => b[1] - a[1]).slice(0, 6), runT = runTitle(dead), why = titleWhy(runT, dead);
  const CMP = [[.25, 'ly trà sữa'], [.5, 'chú mèo'], [1.9, 'xe máy'], [4.5, 'ô tô'], [11, 'xe buýt'], [20, 'toà nhà 6 tầng']];
  const cmp = CMP.filter(c => m >= c[0]).pop() || CMP[0], times = m / cmp[0], nCmp = times >= 10 ? Math.round(times) : Math.round(times * 10) / 10;
  // so close: if the next rank is within reach, say exactly how close (the best reason to press "Lăn lại")
  const nextRank = {C: 'B', B: 'A', A: 'S'}[rank] || null, need = nextRank ? Math.round((RANK[nextRank] - m) * 10) / 10 : 0;
  const nearNext = nextRank && need <= RANK[nextRank] * .35 ? nextRank : null;
  const line = {D: `Bị ${dead ? G.dead.name : ''} nuốt mất rồi! Né Cache có nhãn CHẠY nhé.`, S: 'Cả thành phố run sợ!', A: 'Một cục Cache đáng gờm!', B: 'Lớn nhanh đấy, thêm chút nữa!', C: 'Khởi động thôi, lăn lại nào!'}[rank];
  panel(`<div class="kicker">${dead ? 'BỊ NUỐT' : 'HẾT GIỜ'} · CACHE LĂN</div>
    <div class="rank"><div class="L ${rank} slam">${rank}</div><div><div class="rmRow"><strong id="resM">0 m</strong><span class="tBadge" id="tBadge" hidden></span></div><small>${line}${!dead && (G.quizM || G.missM) ? ` · gồm ${[G.quizM && `+${G.quizM} m câu hỏi`, G.missM && `${G.missM > 0 ? '+' : '−'}${fmtBig(Math.abs(G.missM))} m nhiệm vụ`].filter(Boolean).join(', ')}` : ''}${rec && best ? ' · Kỷ lục mới!' : best ? ` · Kỷ lục ${fmtBig(best)} m` : ''}</small></div></div>
    ${nearNext ? `<div class="tease">Chỉ thiếu <b>${fmtBig(need)} m</b> nữa là hạng ${nearNext}!</div>` : ''}
    ${giftBlock(GIFT_RANKS.includes(rank) || elig ? elig : null, GIFT_RANKS.includes(rank))}
    ${missResults(dead)}
    <div class="stats"><div><b>${B.eaten}</b><small>món đã nuốt</small></div><div><b class="txt">${B.biggest ? B.biggest.label : '—'}</b><small>món to nhất</small></div><div><b>x${B.maxCombo || 0}</b><small>combo dài nhất</small></div></div>
    <div class="cmp">To bằng <b>${fmtBig(nCmp)} ${cmp[1]}</b> xếp hàng${G.rivalsEaten ? ` · nuốt <b>${G.rivalsEaten} Cache đối thủ</b>` : ''}</div>
    <div class="coll">Bộ sưu tập <b>${coll.size}/${COLL_ALL.length}</b> món${collNew ? ` · <b>+${collNew} mới</b> ván này` : ''}</div>
    ${cats.length ? `<div class="ate">${cats.map(([c, n]) => `<span>${n} ${c}</span>`).join('')}</div>` : ''}
    ${exNew ? `<div class="exNew">${MINI.map}Đã mở khoá <b>Khám phá thành phố</b>! Vào từ màn chính.</div>` : ''}
    <button class="go out" id="cardBtn">${MINI.share}<span class="lbl">Tạo ảnh chia sẻ</span></button>
    <button class="go" id="again">Lăn lại</button><button class="go alt" id="home">Màn chính</button>${TD_BAND}`);
  $('#again').onclick = startGame; $('#home').onclick = () => { endCineCleanup(); buildCity(); resetBalls(); title(); };
  wireGift();
  G.share = {m, rank, line: dead ? `Bị ${G.dead.name} nuốt mất rồi!` : line, eaten: B.eaten, combo: B.maxCombo || 0, biggest: B.biggest ? B.biggest.label : '', dead, title: runT};
  setTimeout(() => titleShow(runT, openBoxes, why), CALM ? 0 : 900);   // after the rank letter has landed: the title popup, then the cat boxes open
  $('#cardBtn').onclick = shareOpen;
  // the size counts up from zero, then the rank letter slams down
  { const el = $('#resM'), t0 = performance.now(), D = CALM ? 1 : 750; const stepN = () => { const k = Math.min(1, (performance.now() - t0) / D), v = m * (1 - Math.pow(1 - k, 3)); if (!el.isConnected) return; el.textContent = fmtBig(Math.round(v * 10) / 10) + ' m'; if (k < 1) { requestAnimationFrame(stepN); if (Math.random() < .3) tone(600 + 900 * k, .03, 'square', .02, 1); } else { tone(880, .12, 'triangle', .1, 1.5); } }; requestAnimationFrame(stepN); }
  if (rank === 'S' || rank === 'A') { const r = $('.rank .L').getBoundingClientRect(); for (let k = 0; k < 14; k++) sparkle(r.left + r.width / 2, r.top + r.height / 2, true, 90, 60); }
}

/* ---------------- the share card: one picture of this run, for social media ----------------
   The whole city as the camera sees it right now (with the pink path you rolled), how big you got, your rank, and a QR code
   back to the game. Drawn on a 1080x1350 canvas (a 4:5 post); shared straight from the phone where it can, else saved. */
const SHARE_URL = 'https://cache-lan.onrender.com/', SHARE_HOST = 'cache-lan.onrender.com';
const RANK_COL = {S: ['#f95396', '#d93a7d'], A: ['#3f8fed', '#2c6fc4'], B: ['#b7b0c8', '#958ea8'], C: ['#b7b0c8', '#958ea8'], D: ['#4a4552', '#2f2b36']};
function shotCity(w, h) {
  const ss = LITE ? 1 : 1.5, W = Math.round(w * ss), Hh = Math.round(h * ss), rt = new THREE.WebGLRenderTarget(W, Hh); rt.texture.encoding = THREE.sRGBEncoding;
  // its own framing: the whole city filling this wider frame, seen from the same side as the end shot
  // ...framed on the ground you covered (plus a little around it), not the whole map, so the path reads clearly
  const path = (G.path || []).concat([[B.x, B.z, B.r]]); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
  for (const [a, b] of path) { x0 = Math.min(x0, a); x1 = Math.max(x1, a); z0 = Math.min(z0, b); z1 = Math.max(z1, b); }
  const e = Math.min(H, Math.max(H * .3, Math.max(x1 - x0, z1 - z0) / 2 + 7)), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;   // centred on your path, even out by the edge of town
  const cam = camera.clone(), yaw = G.cine ? G.cine.yaw1 + G.cine.orbit : G.camYaw, p = 1.02, pts = [[-e, -e], [e, -e], [e, e], [-e, e]].map(([a, b]) => new THREE.Vector3(cx + a, 0, cz + b));
  cam.aspect = w / h; let d = 12;
  for (; d < 420; d += 1) { cam.near = Math.max(.3, d * .25); cam.far = d * 2 + 160; cam.updateProjectionMatrix(); cam.position.set(cx + Math.sin(yaw) * Math.cos(p) * d, Math.sin(p) * d, cz + Math.cos(yaw) * Math.cos(p) * d); cam.lookAt(cx, 0, cz); cam.updateMatrixWorld();
    if (pts.every(v => { const q = v.clone().project(cam); return Math.abs(q.x) < .97 && Math.abs(q.y) < .95; })) break; }
  const fog = [scene.fog.near, scene.fog.far]; scene.fog.near = d * 1.3; scene.fog.far = d * 3 + 160;
  const vis = city.chunks.map(c => c.im.visible), sv = sceneryParts.map(d => d.visible);   // the screen's culling knows nothing of this wider frame
  city.chunks.forEach(c => { c.im.visible = true; }); sceneryParts.forEach(d => { d.visible = true; });
  const beam = G.cine && G.cine.beam, bv = beam && beam.visible; if (beam) beam.visible = false;   // the end shot's light pillar only gets in the way up close
  const px = new Uint8Array(W * Hh * 4); renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.readRenderTargetPixels(rt, 0, 0, W, Hh, px); renderer.setRenderTarget(null); rt.dispose();
  city.chunks.forEach((c, i) => { c.im.visible = vis[i]; }); sceneryParts.forEach((q, i) => { q.visible = sv[i]; }); [scene.fog.near, scene.fog.far] = fog; if (beam) beam.visible = bv;
  const me = new THREE.Vector3(B.x, 0, B.z).project(cam);
  const img = new ImageData(W, Hh); for (let y = 0; y < Hh; y++) img.data.set(px.subarray((Hh - 1 - y) * W * 4, (Hh - y) * W * 4), y * W * 4);
  const c = document.createElement('canvas'); c.width = W; c.height = Hh; c.getContext('2d').putImageData(img, 0, 0);
  c.me = [(me.x + 1) / 2 * w, (1 - me.y) / 2 * h]; return c;            // where you ended up, in the frame's own units
}
// inside the claude.ai viewer a page cannot download by itself: it asks the viewer through the downloads capability
let DLCAP = null; try { if (window.claude && window.claude.use) window.claude.use('downloads').then(d => { DLCAP = d; }, () => {}); } catch (e) {}
const loadImg = src => new Promise(res => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = src; });
async function shareCard(S) {
  try { await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 800))]); } catch (e) {}
  const W = 1080, Hc = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = Hc; const x = cv.getContext('2d');
  const F = (w, s) => `${w} ${s}px Lexend, system-ui, -apple-system, "Segoe UI", sans-serif`, INK = '#1d1a22', MUTED = '#757080', PINK = '#f95396', MOMO = '#a50064';
  const rr = (X, Y, w, h, r) => { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); };
  x.fillStyle = '#fffaf0'; x.fillRect(0, 0, W, Hc);
  // header: the event's lockup on the left, the game's name on the right
  const logo = await loadImg(TD_LOCK); if (logo) { const lh = 64; x.drawImage(logo, 60, 44, logo.width * lh / logo.height, lh); }
  x.textBaseline = 'alphabetic'; x.font = F(900, 52); const wL = x.measureText('Lăn').width;
  x.textAlign = 'right'; x.fillStyle = PINK; x.fillText('Lăn', W - 60, 84); x.fillStyle = INK; x.fillText('Cache ', W - 60 - wL, 84);
  x.fillStyle = MUTED; x.font = F(600, 24); x.fillText('Minigame · Đội Core Service', W - 60, 118);
  // the city, with the path
  const sx = 40, sy = 140, sw = W - 80, sh = 620, shot = shotCity(sw, sh);
  x.save(); rr(sx, sy, sw, sh, 40); x.clip(); x.drawImage(shot, sx, sy, sw, sh);
  { const [mx, my] = shot.me, px = sx + mx, py = sy + my;                  // a pin where you ended up
    x.fillStyle = 'rgba(29,26,34,.25)'; x.beginPath(); x.ellipse(px, py + 2, 16, 7, 0, 0, 7); x.fill();
    x.fillStyle = PINK; x.strokeStyle = '#fff'; x.lineWidth = 6; x.beginPath(); x.moveTo(px, py); x.bezierCurveTo(px - 8, py - 18, px - 26, py - 30, px - 26, py - 50); x.arc(px, py - 50, 26, Math.PI, 0); x.bezierCurveTo(px + 26, py - 30, px + 8, py - 18, px, py); x.closePath(); x.stroke(); x.fill();
    x.fillStyle = '#fff'; x.beginPath(); x.arc(px, py - 50, 10, 0, 7); x.fill();
    x.font = F(800, 30); const t = 'Bạn', tw = x.measureText(t).width; rr(px - tw / 2 - 18, py - 132, tw + 36, 48, 24); x.fillStyle = '#fff'; x.fill(); x.fillStyle = INK; x.textAlign = 'center'; x.fillText(t, px, py - 97); x.textAlign = 'left'; }
  x.restore();
  if (!S.dead) { x.font = F(700, 30); const t = 'Đường lăn của bạn', tw = x.measureText(t).width; rr(sx + 24, sy + sh - 78, tw + 82, 54, 27); x.fillStyle = 'rgba(255,250,240,.94)'; x.fill();
    x.fillStyle = PINK; x.beginPath(); x.arc(sx + 56, sy + sh - 51, 11, 0, 7); x.fill(); x.fillStyle = INK; x.textAlign = 'left'; x.fillText(t, sx + 80, sy + sh - 40); }
  // rank tile and size
  const [c1, c2] = RANK_COL[S.rank] || RANK_COL.C, ty = 800;
  rr(60, ty + 12, 196, 196, 50); x.fillStyle = c2; x.fill(); rr(60, ty, 196, 196, 50); x.fillStyle = c1; x.fill();
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.font = F(900, 128); x.fillText(S.rank, 158, ty + 145);
  x.textAlign = 'left'; x.fillStyle = INK; x.font = F(900, 118); x.fillText(fmtBig(S.m) + ' m', 296, ty + 112);
  if (S.title) { x.font = F(800, 34); let t = '✦ ' + S.title; while (x.measureText(t).width > W - 400 && t.length > 4) t = t.slice(0, -2) + '…'; const tw = x.measureText(t).width;
    rr(296, ty + 146, tw + 48, 60, 30); x.fillStyle = '#2b2438'; x.fill(); x.fillStyle = '#fff'; x.fillText(t, 320, ty + 188); }
  else { x.fillStyle = MUTED; x.font = F(600, 36); let line = S.line; while (x.measureText(line).width > W - 356 && line.length > 4) line = line.slice(0, -2) + '…'; x.fillText(line, 300, ty + 172); }
  // three little facts
  const chips = [S.eaten && `${S.eaten} món đã nuốt`, S.combo > 1 && `Combo x${S.combo}`, S.biggest && `To nhất: ${S.biggest}`].filter(Boolean); x.font = F(700, 31); let cx = 60; const cy = 1040;
  for (const t of chips) { const w = x.measureText(t).width + 48; if (cx + w > W - 60) break; rr(cx, cy, w, 62, 31); x.fillStyle = '#f1e9dc'; x.fill(); x.fillStyle = INK; x.fillText(t, cx + 24, cy + 42); cx += w + 14; }
  // footer: an invitation and the QR code back to the game
  x.fillStyle = '#eadfcd'; x.fillRect(60, 1134, W - 120, 3);
  x.fillStyle = INK; x.font = F(800, 44); x.fillText('Bạn lăn được bao xa?', 60, 1196);
  x.fillStyle = MUTED; x.font = F(600, 29); x.fillText('Quét mã để chơi · ' + SHARE_HOST, 60, 1238);
  x.fillStyle = MOMO; x.font = F(700, 26); x.fillText('MoMo TechDay 2026 · techday.momo.vn', 60, 1274);
  if (typeof qrcode === 'function') { const q = qrcode(0, 'M'); q.addData(SHARE_URL); q.make(); const n = q.getModuleCount(), cell = Math.floor(118 / n), qs = cell * n, qx = W - 60 - qs - 10, qy = 1160;
    rr(qx - 10, qy - 10, qs + 20, qs + 20, 14); x.fillStyle = '#fff'; x.fill(); x.fillStyle = INK;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) x.fillRect(qx + c * cell, qy + r * cell, cell, cell); }
  return cv;
}
async function shareOpen() {
  const btn = $('#cardBtn'); if (!G.share || (btn && btn.disabled)) return; const lbl = btn && btn.querySelector('.lbl'); if (btn) { btn.disabled = true; lbl.textContent = 'Đang tạo ảnh…'; }
  let cv; try { cv = await shareCard(G.share); } catch (e) { console.error(e); }
  if (btn) { btn.disabled = false; lbl.textContent = 'Tạo ảnh chia sẻ'; } if (!cv) return;
  const blob = await new Promise(r => cv.toBlob(r, 'image/png')); if (!blob) return;
  const url = URL.createObjectURL(blob), file = new File([blob], 'cache-lan.png', {type: 'image/png'});
  const canShare = !!(navigator.canShare && navigator.canShare({files: [file]})), el = document.createElement('div'); el.className = 'cardSheet';
  el.innerHTML = `<div class="cardBox"><img alt="Ảnh kết quả Cache Lăn"><div class="cardBtns">${canShare ? `<button class="go" id="shGo">${MINI.share}Chia sẻ</button>` : ''}<a class="go ${canShare ? 'out' : ''}" id="shDl" download="cache-lan.png">${MINI.dl}Tải ảnh</a></div>
    <p>${!DESK ? 'Hoặc nhấn giữ ảnh để lưu' : 'Ảnh 1080 × 1350, hợp để đăng lên mạng xã hội'}</p><button class="linkbtn" id="shX">Đóng</button></div>`;
  el.querySelector('img').src = url; el.querySelector('#shDl').href = url;
  const close = () => { el.remove(); URL.revokeObjectURL(url); };
  el.querySelector('#shX').onclick = close; el.onclick = e => { if (e.target === el) close(); };
  if (DLCAP) el.querySelector('#shDl').onclick = e => { e.preventDefault(); DLCAP.save({filename: 'cache-lan.png', data: blob}).catch(err => {
    if (err && err.code !== 'declined' && err.code !== 'rate_limited') { const p = el.querySelector('p'); if (p) p.textContent = 'Không tải được ở đây, hãy nhấn giữ ảnh để lưu'; } }); };
  if (canShare) el.querySelector('#shGo').onclick = () => navigator.share({files: [file], title: 'Cache Lăn', text: `Mình lăn được ${fmtBig(G.share.m)} m, hạng ${G.share.rank}! Bạn lăn được bao xa? ${SHARE_URL}\nMoMo TechDay 2026 · Imagine The Future Workspace: https://techday.momo.vn/`}).catch(() => {});
  document.body.appendChild(el); requestAnimationFrame(() => el.classList.add('in')); tone(1175, .06, 'triangle', .05);
}

/* ---------------- loop ---------------- */
// draw only the city chunks the camera can see (and, in light graphics, nothing past the fog)
const _fr = new THREE.Frustum(), _pm = new THREE.Matrix4();
const _rs = new THREE.Sphere(), rivalSeen = rv => _fr.intersectsSphere(_rs.set(_rs.center.set(rv.x, rv.r, rv.z), rv.r * 1.3 + .5));
function cull() {
  if (LITE) { const f = scene.fog.far + 8; if (Math.abs(camera.far - f) > 2) { camera.far = f; camera.updateProjectionMatrix(); } }
  camera.updateMatrixWorld(); _pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _fr.setFromProjectionMatrix(_pm);
  // small things in chunks far from the camera are mere specks: skip them (they are still there to be eaten)
  const lod = LITE ? .022 : .008;
  for (const c of city.chunks) { if (!_fr.intersectsSphere(c.sphere)) { c.im.visible = false; continue; } const d = camera.position.distanceTo(c.sphere.center) - c.sphere.radius; c.im.visible = d <= 0 || c.h / d > lod; }
  for (const d of sceneryParts) d.visible = _fr.intersectsSphere(d.userData.sphere);
}
// light graphics: if the phone still cannot keep up, render at a lower resolution (and go back up if it recovers)
let resAcc = 0, resN = 0, resLvl = 0;
function adaptRes(dt) {
  if (G.mode !== 'play') return; resAcc += dt; resN++;
  if (resAcc < 2) return; const avg = resAcc / resN; resAcc = 0; resN = 0;
  const lvls = [1, .8, .65];
  if (avg > .042 && resLvl < 2) resLvl++; else if (avg < .03 && resLvl > 0) resLvl--; else return;
  renderer.setPixelRatio(lvls[resLvl]); renderer.setSize(innerWidth, innerHeight, false);
}
const FRAME_MIN = LITE ? 1000 / 31 : 0;
let last = performance.now();
function loop(now) {
  requestAnimationFrame(loop);
  if (FRAME_MIN && now - last < FRAME_MIN - 1) return;
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  if (G.mode === 'explore') exUpdate(dt);
  else if (G.mode !== 'pause') {
    const k = G.mode === 'end' ? Math.max(.15, 1 - (G.clock - G.ended) * 1.2) : 1;
    const slow = G.slow > 0 && !CALM ? .3 : 1; G.slow = Math.max(0, G.slow - dt);
    update(dt * k * slow); updateCamera(dt);
  }
  if (G.mode === 'play' || G.mode === 'count' || G.mode === 'end') hud();
  cull();
  renderer.render(scene, camera);
  if (LITE) adaptRes(dt);
}
/*TESTHOOK*/
buildCity(); resetBalls(); updateCamera(0, true); title();
requestAnimationFrame(loop);
