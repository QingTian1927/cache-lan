window.__bot = {tgt: null, t: 0, stuck: 0, lx: 0, lz: 0};
readInput = function () {
  const bt = window.__bot; bt.t -= 1 / 30;
  if (bt.t <= 0 || !bt.tgt || !bt.tgt.alive) {
    bt.t = bt.esc > 0 ? (bt.esc -= .3, .3) : .3; if (bt.esc > 0 && bt.tgt) return dirTo(bt.tgt); let best = null, bs = -1;
    const R = 6 + B.r * 3;
    const consider = o => { if (!o.alive || o.s > B.r * EAT) return; const d = Math.hypot(o.x - B.x, o.z - B.z); if (d > R) return; const sc = (o.s * o.s + .002) / (d + .5); if (sc > bs) { bs = sc; best = o; } };
    for (let ix = Math.floor((B.x - R) / CS); ix <= Math.floor((B.x + R) / CS); ix++) for (let iz = Math.floor((B.z - R) / CS); iz <= Math.floor((B.z + R) / CS); iz++) { const a = city.hash.get(hkey(ix, iz)); if (a) a.forEach(consider); }
    city.movers.forEach(consider);
    rivals.forEach(rv => { if (rv.alive && rv.r <= B.r * EAT && Math.hypot(rv.x - B.x, rv.z - B.z) < R * 1.5) { best = rv; bs = 99; } });
    if (B.dashCd <= 0 && Math.random() < .25 && best) setTimeout(() => {}, 0), window.__wantDash = true;
    // if stuck, pick a random direction for a bit
    const moved = Math.hypot(B.x - bt.lx, B.z - bt.lz); bt.lx = B.x; bt.lz = B.z;
    if (moved < .15) bt.stuck++; else bt.stuck = 0;
    if (bt.stuck > 2) { const a = Math.random() * 6.3; bt.esc = 1.2; bt.tgt = {x: B.x + Math.cos(a) * 12, z: B.z + Math.sin(a) * 12, alive: true}; bt.stuck = 0; return dirTo(bt.tgt); }
    bt.tgt = false ? 0 : best || {x: (Math.random() - .5) * 60, z: (Math.random() - .5) * 60, alive: true, fake: 1};
    if (bt.stuck > 3) bt.stuck = 0;
  }
  return dirTo(bt.tgt);
};
function dirTo(tg) {
  let wx = tg.x - B.x, wz = tg.z - B.z; const m = Math.hypot(wx, wz) || 1; wx /= m; wz /= m;
  const fx = -Math.sin(G.camYaw), fz = -Math.cos(G.camYaw), rx = Math.cos(G.camYaw), rz = -Math.sin(G.camYaw);
  return [wx * rx + wz * rz, -(wx * fx + wz * fz)];
};
window.__sim = function (secs) { G.mode = 'play'; G.t = secs; const out = []; for (let k = 0; k < secs * 30; k++) { if (window.__wantDash) { window.__wantDash = false; dash(); } update(1 / 30); if (k % 150 === 149) out.push((B.rT * M_PER_R).toFixed(1)); if (G.mode !== 'play') break; } return out.join(' ') + ' | rivalsEaten ' + (G.rivalsEaten || 0) + ' maxCombo ' + (B.maxCombo || 0) + ' bitten ' + (window.__bit || 0); };
window.__rv = () => rivals.map(r => (r.rT * M_PER_R).toFixed(1) + '@' + Math.hypot(r.x - B.x, r.z - B.z).toFixed(0)).join(' ');
window.__floatCheck = () => { let up = 0, ghost = 0; const m = new THREE.Matrix4(), v = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  city.objs.forEach(o => { if (o.mov) return; o.im.getMatrixAt(o.n, m); m.decompose(v, q, sc); if (!o.alive && sc.x > 0) ghost++; if (o.alive && v.y > .001) up++; }); return {up, ghost, floaters: floaters.size}; };
