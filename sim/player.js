// a simulated phone player (tap controls) playing one full 60 s game; returns the final size in metres
window.__play = (skill, seed) => {
  let s0 = seed; Math.random = () => { s0 = (s0 * 16807) % 2147483647; return (s0 - 1) / 2147483646; };
  buildCity(); resetBalls(); updateCamera(0, true);
  Object.assign(G, {dead: null, t: DUR, lastSec: DUR + 1, mode: 'play', tut: false, ended: 0, rivalsEaten: 0, slow: 0, touch: true}); CTL = 'tap'; seek.on = false;
  const P = {novice: {T: [1.2, 2.6], noise: 55, rand: .5, avoid: 0, dash: 0, R: 1.0, lapse: .12},
             average: {T: [.7, 1.3], noise: 28, rand: .15, avoid: .5, dash: .15, R: 1.3, lapse: .05},
             skilled: {T: [.35, .7], noise: 12, rand: 0, avoid: 1, dash: .6, R: 1.8, lapse: 0}}[skill];
  let next = 0, lapse = 0, dt = 1 / 30, bitten0 = 0; const ob = bitten; let bites = 0; bitten = (rv, kind) => { if (B.inv <= 0 && B.fever <= 0 && B.dash <= 0 && kind !== 'light') bites++; ob(rv, kind); };
  const pickTarget = () => {
    const R = (B.r * 4 + 5) * P.R; let best = null, bs = -1;
    const danger = rivals.filter(rv => rv.alive && B.r <= rv.r * EAT);
    const look = o => { if (!o.alive || o.s > B.r * EAT) return; const d = Math.hypot(o.x - B.x, o.z - B.z); if (d > R) return;
      if (Math.random() < P.avoid && danger.some(rv => Math.hypot(rv.x - o.x, rv.z - o.z) < rv.r + B.r + 3)) return;
      const sc = (skill === 'novice' ? 1 : o.s * o.s + .01) / (d + .5); if (sc > bs) { bs = sc; best = o; } };
    forNear(B.x, B.z, R, look); city.movers.forEach(look); rivals.forEach(rv => { if (rv.alive && rv.r <= B.r * EAT && Math.hypot(rv.x - B.x, rv.z - B.z) < R) { best = rv; bs = 99; } });
    return best;
  };
  for (let k = 0; G.mode === 'play' && k < (DUR + 2) * 30; k++) {
    const t = k * dt;
    if (t >= next && t >= lapse) {
      next = t + P.T[0] + Math.random() * (P.T[1] - P.T[0]);
      if (Math.random() < P.lapse) lapse = t + 1 + Math.random() * 2;        // looked away for a moment
      updateCamera(dt); const [bx, by] = screenOf(B.x, 0, B.z);
      let sx, sy;
      // escape a bigger rival that is close
      const thr = rivals.find(rv => rv.alive && B.r <= rv.r * EAT && Math.hypot(rv.x - B.x, rv.z - B.z) < rv.r + B.r + 3);
      if (thr && Math.random() < P.avoid) { const [rx, ry] = screenOf(thr.x, 0, thr.z), a = Math.atan2(by - ry, bx - rx); sx = bx + Math.cos(a) * 140; sy = by + Math.sin(a) * 140; }
      else if (Math.random() < P.rand || !(seek.on && seek.o) && !pickTarget() && true) { const a = Math.random() * 6.28, r = 60 + Math.random() * 120; sx = bx + Math.cos(a) * r; sy = by + Math.sin(a) * r; }
      else { const o = pickTarget(); if (o) { [sx, sy] = screenOf(o.x, 0, o.z); } else { const a = Math.random() * 6.28; sx = bx + Math.cos(a) * 150; sy = by + Math.sin(a) * 150; } }
      if (!(seek.on && seek.o && skill === 'skilled' && Math.random() < .3)) tapTarget(sx + (Math.random() - .5) * 2 * P.noise, sy + (Math.random() - .5) * 2 * P.noise);
      const v = seekVec(); if (v && Math.random() < P.dash && B.dashCd <= 0) dash();
    }
    update(dt);
  }
  bitten = ob;
  return {dead: !!G.dead, m: +(B.rT * M_PER_R).toFixed(1), eaten: B.eaten, combo: B.maxCombo || 0, rivals: G.rivalsEaten, bites};
};
