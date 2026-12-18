/* ============================================================================================
   CACHE INVALIDATION: the endless mode, single player only. Inlined by tools/build.py.
   Every cache has a TTL. Your ball keeps shrinking and has to keep eating to stay alive. Every 20 s a new wave: you shrink
   faster, the bots get quicker, the city grows back more slowly, and now and then a new bot joins (hunters that work as a
   pack, and a thief that takes the food from in front of you). Shrink back to the start size, or get swallowed: game over.
   The score is how long you lasted. The 60-second game and multiplayer do not change.
   ============================================================================================ */
let INF = false;                                    // this run is Cache Invalidation (set by the title screen)
const infOn = () => INF && !MP.on;
const INF_WAVE = 20, INF_R0 = .5, INF_GRACE = 4;    // seconds a wave; you start at 2.5 m; no shrinking for the first seconds
const INF_MIN = R0;                                  // back to 1.5 m, the size every Cache is born with: evicted
// the extra bots: [name, colour, darker, kind, size against yours, wave it joins in]
const BOTS = [['Cache Cam', '#ff8a3d', '#d9681f', 'hunter', 1.4, 2], ['Cache Ngọc', '#19c2b0', '#10958a', 'thief', .97, 3],
  ['Cache Than', '#5b6475', '#3f4656', 'hunter', 1.75, 6], ['Cache Nâu', '#b07a45', '#8a5a2c', 'hunter', 1.4, 7]];
const infT = () => Math.max(0, DUR - G.t);           // seconds survived (G.t keeps counting down past zero in this mode)
const infFmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
// how fast you shrink: a share of your size each second. It rises every wave, and with your size, so you level off
// somewhere instead of eating the whole town
const infDecay = () => (.0085 + .0055 * Math.sqrt(G.infW - 1)) * Math.min(2.4, .6 + B.rT * M_PER_R / 12);
const infTTL = () => Math.log(Math.max(1, B.rT / INF_MIN)) / infDecay();   // seconds left if you ate nothing more
const infSpeed = w => 1 + Math.min(.16, .025 * (w - 1));                     // bots get quicker, up to 16 %
const infRegrow = () => Math.max(.35, 1 - .07 * (G.infW - 1));               // the city grows back more slowly
const infRest = () => Math.max(2.5, 7 - G.infW * .4);                         // hunters rest less after a chase or a bite

function infStart() {
  infClear();
  B.rT = B.r = INF_R0; G.infW = 1; G.infSpd = 1; G.infLowAt = -99; G.infEvict = false; G.infPeak = INF_R0;
  MS.deal = []; MS.list = [];
}
function infBot(i) {   // a bot joins, out of sight
  const b = BOTS[i], [x, z] = roadSpot([[B.x, B.z]], 26); spawnRival(4 + i, x, z, Math.max(.4, B.rT * b[4] * .9));
}
// once a frame while playing
function infTick(dt) {
  const t = infT(), w = 1 + Math.floor(t / INF_WAVE);
  if (w !== G.infW) {
    G.infW = w; G.infSpd = infSpeed(w); sfx.level(); buzz([20, 40, 20]);
    const joins = BOTS.map((b, i) => [b, i]).filter(([b, i]) => b[5] === w && !rivals.some(rv => rv.k === 4 + i) && !G.respawn.some(rs => rs.k === 4 + i));
    joins.forEach(([, i]) => infBot(i));
    const who = joins.map(([b]) => b), say = who.length ? who.map(b => `${b[0]} ${b[3] === 'thief' ? 'vào giành đồ ăn' : b[4] >= SWALLOW_Q ? 'đi săn, nuốt được bạn' : 'đi săn theo bầy'}`).join('. ') + '.' : 'TTL ngắn hơn, bot nhanh hơn.';
    toast(`ĐỢT ${w}`, say, 'lvl');
  }
  // the TTL runs out: you shrink, a little faster every wave
  if (t > INF_GRACE) B.rT = Math.max(INF_MIN * .98, B.rT * (1 - infDecay() * dt));
  G.infPeak = Math.max(G.infPeak, B.rT); infEvict(dt);
  if (B.rT <= INF_MIN) { G.infEvict = true; endGame(); return; }
  const ttl = infTTL(); document.body.classList.toggle('ttlLow', ttl < 6);
  if (ttl < 6 && G.clock - G.infLowAt > 9) { G.infLowAt = G.clock; callout('SẮP HẾT HẠN!', 'gold', true); buzz(30); }
  // the bots keep to their size against yours: they shrink with you and grow with you, slowly
  // Cache Tím only teases here: it bites, never swallows (the hunters bring that danger later on)
  for (const rv of rivals) if (rv.pers === 'tease') rv.rT = Math.min(rv.rT, B.rT * SWALLOW_Q * .93);
  for (const rv of rivals) if (rv.k >= 4) {
    rv.rT += (B.rT * bandOf(rv.k) - rv.rT) * Math.min(1, dt * (rivalSeen(rv) ? .12 : .4));
    if (bandOf(rv.k) < SWALLOW_Q) rv.rT = Math.min(rv.rT, B.rT * SWALLOW_Q * .93);   // a biter stays a biter, even after a meal of you
  }
}
// the bots that only play in this mode. Hunters hunt as a pack: each aims where you will be, and when two or more are on
// you they come from different sides. The thief goes for the food just ahead of you and nips you when it gets the chance.
function infAI(e, d, dx, dz) {
  const canBite = B.r * BITE_Q <= e.r * 1.02 && B.inv <= 0 && e.tired <= 0, scared = e.r <= B.r * EAT;
  if (scared && d < 7 + B.r * 3) { e.goal = {flee: true}; e.chaseT = 0; return; }
  if (e.pers === 'hunter') {
    let chase = canBite && d < 24 + e.r * 3 + G.infW * 1.5;
    if (chase) { e.chaseT += .5; if (e.chaseT > 9 + G.infW * .3) { e.tired = infRest(); e.chaseT = 0; chase = false; } } else e.chaseT = 0;
    if (chase) { e.goal = {chase: true, hunt: true}; return; }
  } else if (e.pers === 'thief') {
    // the best thing you could eat, near you, that it can eat too: it gets there first
    let best = null, bs = -1; const R = 7 + B.r * 3;
    forNear(B.x, B.z, R, o => { if (!o.alive || o.k.landmark || o.s > e.r * EAT || o.s > B.r * EAT) return; const sc = (o.s * o.s + .002) / (Math.hypot(o.x - e.x, o.z - e.z) + 1) / (Math.hypot(o.x - B.x, o.z - B.z) + 2); if (sc > bs) { bs = sc; best = o; } });
    if (canBite && d < e.r + B.r + 2 && Math.random() < .5) { e.goal = {chase: true}; return; }   // close enough: a quick nip
    if (best && d < 30) { e.goal = {o: best}; return; }
  }
  let best = null, bs = -1; const R = 6 + e.r * 3;   // otherwise: eat, like everybody
  forNear(e.x, e.z, R, o => { if (!o.alive || o.s > e.r * EAT || o.k.landmark) return; const sc = (o.s * o.s + .002) / (Math.hypot(o.x - e.x, o.z - e.z) + .5); if (sc > bs) { bs = sc; best = o; } });
  e.goal = best ? {o: best} : {x: B.x + rnd(-30, 30), z: B.z + rnd(-30, 30)};   // nothing near: drift your way
}
// where a hunter aims: where you will be when it gets there, off to one side if another hunter is already coming
function infAim(e, dx, dz, d) {
  const sp = 2.4 + e.r * 1.55, t = Math.min(2.2, d / sp), tx = dx + B.vx * t, tz = dz + B.vz * t;
  const pack = rivals.filter(rv => rv.alive && rv.goal && rv.goal.hunt).sort((a, b) => a.k - b.k), slot = pack.indexOf(e);
  if (pack.length < 2 || d < 5 + B.r * 2) return [tx, tz];
  const side = [0, 1, -1, 2][slot] || 0, tl = Math.hypot(tx, tz) || 1, off = side * Math.min(d * .4, 8);
  return [tx - tz / tl * off, tz + tx / tl * off];
}
// running away in this mode: away from you, and away from the edge of town so nobody gets cornered for free
function infFlee(e, wx, wz) {
  const ax = e.x / EDGE, az = e.z / EDGE;
  if (Math.abs(ax) > .6) wx -= Math.sign(ax) * (Math.abs(ax) - .6) * 4;
  if (Math.abs(az) > .6) wz -= Math.sign(az) * (Math.abs(az) - .6) * 4;
  return [wx, wz];
}
function infEnd() {
  const s = Math.floor(infT()), best = store.get('infBest', 0), rec = s > best;
  if (rec) { store.set('infBest', s); store.set('infBestW', G.infW); store.set('infBestN', B.eaten); }
  G.inf = {s, w: G.infW, rec, best, peak: G.infPeak * M_PER_R};
  document.body.classList.remove('ttlLow');
  if (G.dead) toast('BỊ NUỐT', `${G.dead.name} nuốt bạn sau ${infFmt(s)}`, 'lvl');
  else toast('HẾT HẠN', `Cache của bạn bị xoá sau ${infFmt(s)}`, 'lvl');
  setTimeout(infResults, G.dead ? 1700 : 1300);
}
function infResults() {
  $('#tags').hidden = true;
  const R = G.inf, line = R.rec && R.best ? 'Kỷ lục mới!' : R.best ? `Kỷ lục ${infFmt(Math.max(R.best, R.s))}` : 'Lần đầu thử, tốt lắm!';
  panel(`<div class="infKick">${INF_EM}<span><small>CHẾ ĐỘ NÂNG CAO</small><b>CACHE INVALIDATION</b></span></div>
    <div class="infHead"><strong>${infFmt(R.s)}</strong><div><b>Đợt ${R.w}</b><small>${G.dead ? `Bị ${mpEsc(G.dead.name)} nuốt` : 'Hết hạn, bị xoá khỏi cache'} · ${line}</small></div></div>
    ${lbInfBlock()}
    <div class="stats"><div><b>${B.eaten}</b><small>món đã nuốt</small></div><div><b>${fmtBig(Math.round(R.peak * 10) / 10)} m</b><small>to nhất</small></div><div><b>${G.rivalsEaten || 0}</b><small>bot đã nuốt</small></div></div>
    <button class="go" id="again">Chơi lại</button><button class="go alt" id="home">Màn chính</button>`);
  $('#again').onclick = startGame; $('#home').onclick = () => { buildCity(); resetBalls(); title(); };
  lbInfResults();
}
// the HUD in this mode: time survived (the ring fills over each wave), your size, the wave and the TTL left
function infHud() {
  const t = infT(), ttl = G.mode === 'play' || G.mode === 'pause' ? infTTL() : 99, key = Math.floor(t) + '|' + B.rT.toFixed(3) + '|' + Math.ceil(ttl);
  if (key === hudKey) return; hudKey = key;
  $('#tmTxt').textContent = infFmt(t);
  $('#tmRing').setAttribute('stroke-dashoffset', (88 * (1 - (t % INF_WAVE) / INF_WAVE)).toFixed(1));
  $('#tm').classList.remove('hurry'); { const tw = $('#tmW'); tw.hidden = false; tw.textContent = 'Đợt ' + (G.infW || 1); }
  $('#szTxt').textContent = PH && ttl < 10 ? `còn ${Math.ceil(ttl)}s` : fmtM(B.rT);   // (a phone has no room for the line below: the size gives way to the TTL when it runs low)
  $('#tierTxt').textContent = `TTL ${ttl > 60 ? '60+' : Math.ceil(ttl)} giây`;   // (the wave is next to the time)
  $('#szBar').style.width = Math.min(100, ttl / 30 * 100).toFixed(0) + '%';
  $('#sz').classList.toggle('low', ttl < 6);
}
// as you shrink, what you rolled up when you were big no longer fits: it comes loose and fades away (evicted), a few
// pieces at a time, so the ball always looks its size
const infGone = [];
function infEvict(dt) {
  for (let i = infGone.length - 1; i >= 0; i--) { const g = infGone[i]; g.t += dt / .45; g.m.position.y -= dt * (1 + g.t * 3); g.m.scale.setScalar(g.sc * Math.max(0, 1 - g.t)); if (g.t >= 1) { world.remove(g.m); infGone.splice(i, 1); } }
  G.infEv = (G.infEv || 0) - dt; if (G.infEv > 0) return; G.infEv = .2;
  const busy = new Set(B.tweens.map(tw => tw.m)), r = B.r; let n = 0;
  for (let i = B.items.length - 1; i >= 0 && n < 3; i--) {
    const it = B.items[i]; if (busy.has(it.m) || (it.s <= r * .8 && it.m.position.length() <= r * 1.3 + it.s * .5)) continue;
    B.items.splice(i, 1); n++;
    const p = new THREE.Vector3(), q = new THREE.Quaternion(); it.m.getWorldPosition(p); it.m.getWorldQuaternion(q);
    B.rollG.remove(it.m); it.m.position.copy(p); it.m.quaternion.copy(q); world.add(it.m); infGone.push({m: it.m, t: 0, sc: it.m.scale.x});
  }
}
function infClear() { infGone.forEach(g => world.remove(g.m)); infGone.length = 0; }
