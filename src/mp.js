
/* ============================================================================================
   MULTIPLAYER, the phone's side (the server is in server/). Inlined into game.js by tools/build.py.
   Your own ball moves right here, with the single-player physics, so it never lags; what it swallows is shown at once
   and reported to the server, which keeps everybody's real size, and can refuse. The other balls are drawn a moment
   in the past, between two reports from the server, so they move smoothly.
   ============================================================================================ */
const MP_PROTO = 1, MP_LAG = .15, MP_SEND = .066, MP_FACTOR = 1 / 500;
const MP_COL = [['#f95396', '#a50064'], ['#32beff', '#1f97cf'], ['#ffb52e', '#e0921a'], ['#2fb874', '#1f8f57']];   // a colour for each seat
Object.assign(MP, {ws: null, stage: '', seats: [], you: -1, host: -1, code: '', token: '', balls: [], ops: [], seq: 0, life: 1, dealT: 15, dead: 0, off: null, clock: 0, cityNext: false});
// where the server is, or null where multiplayer cannot work (the copy on claude.ai may not open connections)
function mpUrl() {
  const h = location.hostname;
  if (window.claude) return null;
  if (window.__autoDeal) return 'ws://localhost:8787';                                    // test builds
  if (h === 'localhost' || /^(127|10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(h)) return `ws://${h}:8787`;   // trying it out on your own network
  return h === SHARE_HOST ? 'wss://cache-lan-mp.onrender.com' : null;
}
const mpEsc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), mpClock = () => performance.now() / 1000;
const mpTell = m => { if (MP.ws && MP.ws.readyState === 1) MP.ws.send(m instanceof ArrayBuffer ? m : JSON.stringify(m)); };
const mpM = r => fmtBig(Math.round(r * M_PER_R * 10) / 10) + ' m';

/* ---- the free server sleeps after 15 quiet minutes and needs about one to get up: call it as soon as the game opens, and
   again every 10 minutes while somebody is here (page on screen, touched in the last half hour) ---- */
const MP_WAKE = 600;
let mpWokeAt = -1e9, mpTouchAt = 0;
function mpWake() {
  const u = mpUrl(), now = mpClock(); if (!u || document.hidden || now - mpWokeAt < MP_WAKE || now - mpTouchAt > 1800) return;
  mpWokeAt = now; fetch(u.replace(/^ws/, 'http') + '/health', {mode: 'no-cors', cache: 'no-store'}).catch(() => { mpWokeAt = mpClock() - MP_WAKE + 60; });   // no luck: again in a minute
}
function mpWakeInit() {
  mpTouchAt = mpClock(); const touched = () => { mpTouchAt = mpClock(); mpWake(); };
  ['pointerdown', 'keydown'].forEach(t => addEventListener(t, touched, {capture: true, passive: true})); document.addEventListener('visibilitychange', mpWake); setInterval(mpWake, 30000); mpWake();
}

/* ---- the connection ---- */
const MP_WHY = {full: 'Server đang kín phòng. Đợi vài phút rồi thử lại nhé.', roomfull: 'Phòng này đã đủ 4 người.', noroom: 'Không tìm thấy phòng. Kiểm tra lại mã nhé.', playing: 'Phòng đang chơi dở. Đợi hết ván rồi vào lại nhé.',
  version: 'Game vừa có bản mới. Tải lại trang rồi chơi tiếp nhé.', restart: 'Server vừa khởi động lại nên ván này phải dừng.', crash: 'Phòng gặp lỗi nên phải dừng. Tạo phòng mới giúp nhé.', cupbusy: 'Giải này đã bắt đầu rồi. Vào phòng khác chơi trong lúc chờ nhé.', cupfull: 'Giải đã đủ người.', cupidle: 'Giải đã đóng vì để lâu quá.', lost: 'Mất kết nối với server. Kiểm tra mạng rồi thử lại nhé.', wake: 'Chưa gọi được server. Kiểm tra mạng rồi thử lại nhé.'};
// the free server goes to sleep when nobody plays and takes about a minute to wake up, so keep knocking for a while
function mpConnect(hello, wait = 90) {
  mpHang(); MP.stage = 'connect'; const until = mpClock() + wait, t0 = mpClock(), my = MP.try = {};
  const go = () => {
    if (MP.try !== my) return; let ws, open = false; try { ws = new WebSocket(mpUrl()); } catch (e) { return mpFail('wake'); } MP.ws = ws; ws.binaryType = 'arraybuffer';
    ws.onopen = () => { if (MP.try !== my) return ws.close(); open = true; mpTell({t: 'hello', proto: MP_PROTO}); mpTell(hello); };
    ws.onmessage = e => { if (MP.ws !== ws) return; if (typeof e.data === 'string') mpHear(JSON.parse(e.data)); else mpBytes(e.data); };
    ws.onclose = () => { if (MP.ws !== ws || MP.try !== my) return; MP.ws = null;
      if (open && MP.stage !== 'connect') return mpLost();
      if (mpClock() > until) return mpFail(hello.t === 'resume' ? 'lost' : 'wake');
      if (mpClock() - t0 > 2.5 && $('#mpWait')) $('#mpWait').textContent = 'Đang gọi server dậy, có thể mất khoảng 1 phút…'; setTimeout(go, 1500); };
  };
  go();
}
function mpHang() { MP.try = null; const ws = MP.ws; MP.ws = null; if (ws) { ws.onclose = ws.onmessage = null; ws.close(); } }
function mpLost() {   // the line dropped. The server keeps the seat for 20 s and a bot rolls the ball meanwhile
  if (!MP.token || MP.stage === 'lobby') return mpFail('lost'); const c = MP.cup, inGame = MP.stage === 'game';
  mpNote('Mất kết nối, đang nối lại…'); mpConnect({t: 'resume', code: MP.code, token: MP.token, need: !MP.on || MP.cityNext || !!c && !inGame, round: c ? c.round : 0}, c && !inGame ? 60 : 18);
}
function mpFail(why) { mpQuit(); mpMenu(MP_WHY[why] || MP_WHY.lost); }
// leave for good: hang up, throw the match away, give the single-player game its city back
function mpQuit() {
  mpTell({t: 'leave'}); mpHang(); MP.stage = ''; MP.token = ''; MP.cup = MP.rows = null; mpNote(''); if (missDeal.close) missDeal.close(); $('#count').hidden = true; const bd = $('#mpBoard'); if (bd) bd.hidden = true;
  if (MP.on) { rivals = MP.balls.filter(b => b && b !== B); MP.balls = []; MP.on = false; DUR = 60; MS.list = []; document.body.classList.remove('danger', 'mp'); G.dangerOn = false; buildCity(); resetBalls(); }
}
function mpNote(text) { let el = $('#mpNote'); if (!el) { if (!text) return; el = document.createElement('div'); el.id = 'mpNote'; el.className = 'mpNote'; document.body.appendChild(el); } el.textContent = text; el.hidden = !text; }

/* ---- what the server says ---- */
function mpHear(m) {
  if (m.seats) { MP.seats = m.seats; MP.host = m.host; MP.code = m.code; MP.pub = m.pub; MP.auto = m.auto; MP.autoAt = mpClock(); }
  const rv = k => MP.balls[k], t = m.t;
  if (t === 'no') return mpFail(m.why);
  if (t === 'cup') { const old = MP.cup; MP.cup = m; MP.code = m.code; MP.cupAt = mpClock(); if (m.state === 'play' && (!old || old.round !== m.round)) MP.rows = null; if (m.back || MP.stage === 'cup' || MP.stage === 'results') mpCup(m.back); return; }
  if (t === 'joined' && m.cup) { MP.token = m.token; store.set('mpName', m.name); if (location.hash) history.replaceState(null, '', location.pathname + location.search); return; }
  if (t === 'joined') { MP.you = m.you; MP.token = m.token; store.set('mpName', m.name); if (location.hash) history.replaceState(null, '', location.pathname + location.search); mpLobby(); return; }
  if (t === 'room') { MP.seats.forEach((s, k) => { if (s && MP.balls[k]) MP.balls[k].name = s.name; }); if (MP.stage === 'lobby') mpLobby(); return; }
  if (t === 'resumed') { MP.you = m.you; mpNote(''); if (m.state === 'lobby') { if (MP.on) G.mode = 'end'; mpLobby(); } return; }
  if (t === 'start') { MP.you = m.you; MP.dur = m.dur; MP.dealT = Math.max(4, Math.round(m.left) - 3); MP.first = m.balls; if (m.again) mpRejoin(m); else MP.cityNext = true; return; }
  if (!MP.on) return;
  if (t === 'count') { if (missDeal.close) missDeal.close(); mpCount(); }
  else if (t === 'go') { $('#count').hidden = true; if (missDeal.close) missDeal.close(); G.mode = 'play'; if (DESK || !store.get('seen', false)) $('#hint').hidden = false; callout('Lăn!', 'gold', true); tone(880, .12, 'triangle', .12, 1.05); if (MP.cup) toast(MP.cup.final ? 'CHUNG KẾT' : `VÒNG ${MP.cup.round}`, MP.cup.final ? 'Ai lớn nhất là quán quân!' : 'Hai người đứng đầu đi tiếp', 'lvl'); }
  else if (t === 'fix') { B.x = m.x; B.z = m.z; B.vx = B.vz = 0; seek.on = false; }
  else if (t === 'bump' || t === 'bite') mpHit(m);
  else if (t === 'gulp') mpGulp(m);
  else if (t === 'spawn') {
    const e = rv(m.s); e.q = []; e.x = m.x; e.z = m.z; e.vx = e.vz = 0; e.r = .05; e.rT = m.r; e.gone = false; e.ballG.visible = true; e.blob.visible = LITE;
    if (e === B) { MP.dead = 0; MP.life = m.life; MP.ops = []; B.srv = m.r; seek.on = false; mpNote(''); tone(660, .1, 'triangle', .1, 1.5); callout('Lăn tiếp!', 'gold', true); G.tapNudge = 0; seek.ended = G.clock; }
  }
  else if (t === 'time') mpTime();
  else if (t === 'end') mpResults(m.rows);
}
function mpBytes(buf) {
  const d = new DataView(buf);
  if (MP.cityNext) { MP.cityNext = false; mpBuild(buf, d); return; }
  if (!MP.on) return;
  if (d.getUint8(0) === 3) { for (const o of city.byId) { const a = d.getUint8(1 + (o.id >> 3)) >> (o.id & 7) & 1; if (a && !o.alive) { mpBack(o); } else if (!a && o.alive) { o.alive = false; hideInst(o); } } return; }
  if (d.getUint8(0) !== 2) return;
  const ack = d.getUint16(1, true), nk = d.getUint8(3); let o = 4;
  for (let k = 0; k < nk; k++, o += 2) { const x = city.byId[d.getUint16(o, true)]; if (x && !x.alive) mpBack(x); }
  const t = d.getUint32(o, true) / 1000, now = mpClock(), off = now - t; o += 4; MP.clock = t;
  MP.off = MP.off == null || off < MP.off || off > MP.off + 2 ? off : MP.off + (off - MP.off) * .02;   // the fastest message tells the time best
  MP.top = 0; for (let n = d.getUint8(o), k = 0; k < n; k++) MP.top = Math.max(MP.top, d.getUint16(o + 7 + k * 8, true) / 5000);   // the biggest ball: the further behind it you are, the more things count
  for (let n = d.getUint8(o++); n > 0; n--, o += 8) {
    const e = MP.balls[d.getUint8(o)]; if (!e) continue; const fl = d.getUint8(o + 1), r = d.getUint16(o + 6, true) / 5000; e.safe = !!(fl & 2); e.shield = !!(fl & 16);
    if (e === B) { MP.ops = MP.ops.filter(p => (p.n - ack & 65535) < 32768 && p.n !== ack); B.srv = r; B.rT = MP.ops.reduce((v, p) => p.s ? Math.sqrt(v * v + growK({rT: v}) * catchUp(v, MP.top) * p.s * p.s) : v * (1 - p.f), r); if (MP.dead) B.rT = r; }
    else { e.rT = r; e.dash = fl & 4 ? .1 : 0; if (!(fl & 1) && !e.gone) { e.q.push([t, d.getInt16(o + 2, true) * MP_FACTOR, d.getInt16(o + 4, true) * MP_FACTOR]); if (e.q.length > 12) e.q.shift(); } }
  }
  for (let n = d.getUint16(o, true), q = (o += 2); n > 0; n--, o += 3) { const x = city.byId[d.getUint16(o, true)], k = d.getUint8(o + 2); if (!x || !x.alive) continue; if (k === MP.you) { x.alive = false; hideInst(x); } else mpTheirs(MP.balls[k], x); }
  for (let n = d.getUint16(o, true), q = (o += 2); n > 0; n--, o += 2) { const x = city.byId[d.getUint16(o, true)]; if (x && !x.alive) mpBack(x); }
  for (let n = d.getUint8(o++); n > 0; n--, o += 6) { const c = city.byId[MP.car0 + d.getUint8(o)]; if (!c) continue; const q = c.mov.q; q.push([t, d.getInt16(o + 1, true) * MP_FACTOR, d.getInt16(o + 3, true) * MP_FACTOR, d.getUint8(o + 5) / 256 * Math.PI * 2]); if (q.length > 6) q.shift(); }
}
function mpBack(o) { if (!o.mov) { o.x = o.x0; o.z = o.z0; hashMove(o); } floaters.delete(o); comeBack(o); }
function mpTheirs(e, o) {   // somebody else swallowed it: it flies to their ball
  o.alive = false; hideInst(o); if (!e || e.gone) return; e.eaten++;
  if (o.s < e.r * .1 || Math.hypot(e.x - B.x, e.z - B.z) > 30 + B.r * 14) return;                      // too small or too far to notice
  const m = new THREE.Mesh(o.k.geo, MAT); m.scale.setScalar(o.sc); stick(e, m, o.s, o.k.label, o.k.cat, new THREE.Vector3(o.x, o.y || 0, o.z), _wq.setFromAxisAngle(UPV, o.ry).clone(), o.k.h * o.sc, o.s >= .5);
}

/* ---- what you did: told to the server about 15 times a second ---- */
const mpOp = p => { p.n = MP.seq = MP.seq + 1 & 65535; MP.ops.push(p); };
function mpAte(o) { mpOp({id: o.id, s: o.s}); }
function mpLoss(f) { mpOp({f: Math.min(.1, f)}); }
function mpSend() {
  const list = MP.ops.filter(p => !p.sent).slice(0, 200), b = new ArrayBuffer(10 + list.reduce((n, p) => n + (p.s ? 2 : 4), 0) || 10), d = new DataView(b.byteLength < 11 ? new ArrayBuffer(11) : b);
  d.setUint8(0, 1); d.setUint8(1, MP.life); d.setUint8(2, (B.dash > 0 ? 1 : 0) | (B.fever > 0 ? 2 : 0)); d.setInt16(3, Math.round(B.x / MP_FACTOR), true); d.setInt16(5, Math.round(B.z / MP_FACTOR), true);
  const wait = MP.ops.find(p => !p.sent && !list.includes(p)); d.setUint16(7, wait ? wait.n - 1 & 65535 : MP.seq, true); d.setUint8(9, list.length); let o = 10;
  for (const p of list) { p.sent = true; if (p.s) { d.setUint16(o, p.id, true); o += 2; } else { d.setUint16(o, 65535, true); d.setUint16(o + 2, Math.round(p.f * 1e4), true); o += 4; } }
  mpTell(d.buffer);
}

/* ---- a match ---- */
function mpBuild(buf, d) {
  const len = d.getUint32(0, true), hd = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, len))), [n0, n1, n2] = hd.n, kept = [];
  for (let i = 0, o = 4 + len; i < n0 + n1 + n2; i++, o += 7) {
    const x = d.getInt16(o + 1, true) * MP_FACTOR, z = d.getInt16(o + 3, true) * MP_FACTOR;
    kept.push([KIND_LIST[d.getUint8(o)].id, x, z, d.getUint8(o + 5) / 256 * Math.PI * 2, d.getUint8(o + 6) / 100,
      i < n0 ? null : i < n0 + n1 ? {t: 'walk', x0: Math.min(H - S, Math.floor(x / S) * S), z0: Math.min(H - S, Math.floor(z / S) * S), w: S, d: S} : {t: 'drive', q: [], fx: 1, fz: 0}, i]);
  }
  closePanel(); endTutorial(); endCineCleanup(); mpNote(''); MP.balls.forEach(b => b && b !== B && !rivals.includes(b) && removeBall(b));
  MP.on = true; MP.stage = 'game'; MP.car0 = n0 + n1; document.body.classList.add('mp');
  buildCity({kept, lay: {road: Uint8Array.from(hd.road, Number), zone: [...hd.zone].map(c => hd.zones[c.charCodeAt(0) - 97]), blocks: hd.blocks, M0: hd.M0}, start: hd.start, startCell: hd.startCell, ponds: hd.ponds, plazas: hd.plazas, primaryCells: hd.primaryCells});
  city.byId = []; city.objs.forEach(o => { city.byId[o.id] = o; });
  if (B) removeBall(B); rivals.forEach(removeBall); rivals = []; MP.balls = MP.first.map((f, k) => {
    const e = makeBall(...MP_COL[k]), s = MP.seats[k]; Object.assign(e, {k, x: f.x, z: f.z, r: f.r, rT: f.r, name: s ? s.name : 'Cache', pers: 'player', q: [], gone: false}); e.ballG.position.set(e.x, e.r, e.z);
    if (k === MP.you) { B = e; return e; }
    e.tag = document.createElement('div'); e.tag.className = 'rtag'; e.tag.style.setProperty('--c', e.color); $('#tags').appendChild(e.tag); rivals.push(e); return e;
  });
  Object.assign(B, {isPlayer: true, lastDrop: 0, bumpTip: true, bigTip: true, combo: 0, comboT: 0, fever: 0, dashCd: 0, srv: B.r}); MP.ops = []; MP.seq = 0; MP.top = 0; MP.life = MP.first[MP.you].life; MP.dead = 0; MP.off = null; MP.clock = 0; MP.sendT = 0;
  DUR = MP.dur; Object.assign(G, {t: DUR, lastSec: DUR + 1, mode: 'count', ended: 0, dead: null, tut: false, rivalsEaten: 0, quizM: 0, missM: 0, path: [], pathT: 0, slow: 0, seek: null, tapNudge: 0, fevers: 0, bites: 0, rage: 0, counters: 0, rageAt: 0, phewAt: -9, camD: camDist(), moved: 0, respawn: [], shake: 0, punch: 0});
  seek.on = false; seek.ended = 0; wallTip = false; collNew = 0; hudKey = ''; callEl.hidden = true; comboEl.hidden = true; endFever(); input.keys.clear(); $('#tags').hidden = false; $('#hud').classList.remove('off'); rageUI(); { const mb = $('#missBar'); if (mb) mb.hidden = true; }
  updateCamera(0, true); hud(); missPick(); missDeal.close = null;
  missDeal(() => { missDeal.close = null; if (G.mode === 'count' && MP.on) { mpTell({t: 'ready'}); if ($('#count').hidden) mpNote('Chờ mọi người chọn nhiệm vụ…'); } });
}
function mpRejoin(m) {   // back after a dropped connection: the server's picture of things wins
  MP.stage = 'game'; mpNote(''); MP.ops = []; MP.off = null;
  m.balls.forEach((f, k) => { const e = MP.balls[k]; e.q = []; e.gone = f.dead > 0; e.ballG.visible = !e.gone; if (e === B) { Object.assign(B, {x: f.x, z: f.z, vx: 0, vz: 0, srv: f.r, rT: f.r}); MP.life = f.life; MP.dead = f.dead; seek.on = false; } });
  if (m.state === 'deal') return;   // (still picking a mission)
  if (missDeal.close) missDeal.close(); $('#count').hidden = true;
  G.mode = m.state === 'play' ? 'play' : m.state === 'end' ? 'end' : 'count';
}
function mpCount() {
  mpNote(''); const c = $('#count'); let n = 3; c.hidden = false;
  const step = () => { if (!MP.on || G.mode !== 'count') { c.hidden = true; return; } if (n < 1) return; c.innerHTML = `<span>${n}</span>`; tone(520, .12, 'triangle', .12, 1.05); n--; setTimeout(step, 1000); }; step();
}
function mpTime() {
  if (G.mode === 'end') return; const last = MP.dead; G.mode = 'end'; G.ended = G.clock; if (B.ballG.visible && !last) mpSend(); document.body.classList.remove('danger'); G.dangerOn = false; mpNote('');
  sfx.end(); buzz([30, 60, 30]); comboEl.hidden = true; endFever(); input.active = false; input.x = input.y = 0; joy.hidden = true; $('#dashBtn').hidden = true; $('#hint').hidden = true; closePanel(); seek.on = false; store.set('seen', true);
  missScore(); mpTell({t: 'bonus', m: G.missM}); toast('HẾT GIỜ', 'Đang cộng điểm…', 'lvl');
}
function mpUpdate(dt) {
  G.clock += dt; G.frame = (G.frame || 0) + 1; G.slow = 0;                                      // (no slow motion: everybody shares one clock)
  if (MP.dead > 0 && G.mode === 'play') { MP.dead = Math.max(.01, MP.dead - dt); mpNote(`Hồi sinh sau ${Math.ceil(MP.dead)}…`); }
  if (G.mode === 'play' && MP.off != null) {
    G.t = Math.max(0, DUR - (mpClock() - MP.off)); const sec = Math.ceil(G.t);
    if (sec !== G.lastSec) { G.lastSec = sec; if (sec === 10) { callout('10 GIÂY CUỐI!', 'gold', true); buzz(30); } if (sec <= 10 && sec > 0) sfx.tick(sec <= 5); }
  }
  const playing = G.mode === 'play' && !MP.dead;
  if (!B.gone) rollPlayer(dt, playing);
  const rt = mpClock() - (MP.off ?? 0) - MP_LAG;
  for (const e of rivals) { if (e.gone) continue; const ox = e.x, oz = e.z, p = mpAt(e.q, rt); if (p) { e.x = p[0]; e.z = p[1]; e.vx = (e.x - ox) / Math.max(dt, .001); e.vz = (e.z - oz) / Math.max(dt, .001); } rollBall(e, ox, oz, dt); }
  for (const e of MP.balls) if (!e.gone) e.core.visible = !(e.safe && (e !== B || !(B.fever > 0)) && G.mode === 'play' && Math.floor(G.clock * 9) % 3 === 0);   // blinking: cannot be hurt just now
  dangerEdge(playing); playerTimers(dt);
  for (const d of city.debris) if (d.landed && (d.old = (d.old || 0) + dt) > 2.5) { d.dead = true; world.remove(d.m); }
  city.debris = city.debris.filter(d => !d.dead); settleFloaters(dt); updateFx(dt); moveCity(dt); popIn(dt); B.lastDrop += dt; G.shake = Math.max(0, G.shake - dt); G.punch = Math.max(0, G.punch - dt);
  if (playing && (MP.sendT += dt) >= MP_SEND) { MP.sendT = 0; mpSend(); }
  if (G.clock - (MP.boardAt || 0) > .3 || G.clock < (MP.boardAt || 0)) { MP.boardAt = G.clock; mpBoard(); }
}
// where something was at server time t, from its last few reports [time, x, z, turn]
function mpAt(q, t) {
  if (!q.length) return null; let i = q.length - 1; while (i > 0 && q[i - 1][0] > t) i--; const b = q[i], a = q[i - 1] || b; if (b === a) return [b[1], b[2], b[3]];
  const k = Math.max(0, Math.min(1 + .12 / Math.max(.01, b[0] - a[0]), (t - a[0]) / Math.max(.01, b[0] - a[0]))); let turn = b[3];
  if (turn != null) { const w = ((b[3] - a[3] + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; turn = a[3] + w * Math.min(1, k); }
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, turn];
}
function mpCar(o) { const p = mpAt(o.mov.q, mpClock() - (MP.off ?? 0) - MP_LAG - .07); if (p) { o.x = p[0]; o.z = p[1]; o.ry = p[2]; } else if (o.mov.q0 !== city) { o.mov.q0 = city; } }

/* ---- balls meeting: the server decides, this shows it ---- */
function mpHit(m) {
  const a = MP.balls[m.by], b = MP.balls[m.s], mine = a === B || b === B; if (!a || !b) return;
  if (!mine) { if (m.t === 'bite' && !b.gone) knockOff(b, 5); return; } if (B.gone) return;
  const o = a === B ? b : a, sg = a === B ? -1 : 1, v = (3 + o.r) * o.r / (o.r + B.r) * 2; B.vx += m.nx * sg * v; B.vz += m.nz * sg * v;
  if (m.t === 'bump') { fxBump(o, -m.nx * sg, -m.nz * sg); G.shake = Math.max(G.shake, .15); return; }
  if (b === B) { G.bites++; B.inv = 1.5; fxBite(o, true); knockOff(B, B.r > 2 ? 14 : 8); sfx.bite(); buzz([40, 30, 40]); G.shake = .35; G.punch = .2; callout(m.how === 'back' ? 'Bị cắn ngược!' : 'Bị cắn!', 'small', true); floatLabel('4 giây không bị nuốt', true); shoutAt(o.x, o.r * 2.2, o.z, pick(['Lêu lêu!', 'Ngon!', 'Hí hí!'])); }
  else { knockOff(o, 8); sfx.bite(); buzz(25); G.punch = .15; floatLabel((m.how === 'back' ? 'Cắn ngược ' : 'Cắn trúng ') + o.name + '!', true, true); if (m.how === 'back') callout('CẮN NGƯỢC!', 'gold', true); }
}
function mpGulp(m) {
  const by = MP.balls[m.by], s = MP.balls[m.s]; if (!by || !s) return; s.gone = true; s.q = []; s.ballG.visible = false; s.blob.visible = false; if (s.tag) s.tag.hidden = true;
  const load = s.items.filter(i => i.s > m.r * .5); load.forEach(i => s.rollG.remove(i.m)); s.items = s.items.filter(i => !load.includes(i));   // a smaller ball carries less
  if (s === B) {
    MP.dead = 3; MP.ops = []; B.rT = m.r; B.vx = B.vz = 0; B.combo = 0; B.comboT = 0; comboEl.hidden = true; endFever(); seek.on = false; sfx.gulp(); fxSwallow(by); buzz([80, 40, 160]); G.punch = .5; G.shake = .5; callout('BỊ NUỐT!', '', true); shoutAt(by.x, by.r * 2.2, by.z, pick(['Ngon quá!', 'Măm măm!', 'Cảm ơn nha!']));
  } else if (by === B) { G.rivalsEaten++; knockout(s); G.slow = 0; }
  else callout(`${by.name} nuốt ${s.name}!`, 'small', true);
}

/* ---- who is ahead, all match long ---- */
function mpBoard() {
  let el = $('#mpBoard'); if (!el) { el = document.createElement('div'); el.id = 'mpBoard'; el.className = 'mpBoard'; document.body.appendChild(el); }
  el.hidden = G.mode !== 'play'; if (el.hidden) return;
  const html = MP.balls.slice().sort((a, b) => b.rT - a.rT).map(e => `<div class="${e === B ? 'me' : ''}"><i style="background:${e.color}"></i><span>${e === B ? 'Bạn' : mpEsc(e.name)}</span><b>${PH ? fmtM(e.rT).slice(0, -2) : mpM(e.rT)}</b></div>`).join(''); if (el._h !== html) el.innerHTML = el._h = html;
}

/* ---- screens ---- */
const mpRow = (c, name, note = '') => `<div class="mpSeat"><i style="background:${c}"></i><span>${name}</span>${note ? `<small>${note}</small>` : ''}</div>`;
function mpMenu(err = '', code = '') {
  if (G.mode !== 'title') title();   // the city and the title behind it
  panel(`<div class="kicker">CHƠI CÙNG BẠN BÈ</div><h2>Ai nuốt to nhất?</h2><p>Tối đa <b>4 người</b> chung một thành phố, <b>2 phút</b>. To hơn hẳn thì nuốt, to hơn chút thì cắn. <b>Lướt</b> trúng người ngang cỡ hoặc to hơn chút để cắn họ!</p>
    ${err ? `<div class="mpErr" role="alert">${mpEsc(err)}</div>` : ''}
    <label class="mpField"><span>Tên của bạn</span><input id="mpName" maxlength="16" autocomplete="nickname" spellcheck="false" placeholder="Biệt danh, tối đa 16 ký tự"></label>
    <div class="mpJoin"><label class="mpField"><span>Mã phòng hoặc giải</span><input id="mpCode" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD"></label><button class="go" id="mpIn" type="button">Vào phòng</button></div>
    <div class="row2"><button class="go alt" id="mpNew" type="button">Tạo phòng</button><button class="go alt" id="mpQuick" type="button">Ghép ngẫu nhiên</button></div>
    <button class="go alt" id="mpCupNew" type="button">Mở giải đấu</button>
    <button class="linkbtn" id="mpBack" type="button">Quay lại</button>`);
  const nm = $('#mpName'), cd = $('#mpCode'); nm.value = store.get('mpName', ''); cd.value = code;
  [nm, cd].forEach(i => ['keydown', 'keyup'].forEach(ev => i.addEventListener(ev, e => { e.stopPropagation(); if (ev === 'keydown' && e.key === 'Enter' && !e.isComposing && i === cd) $('#mpIn').click(); })));   // (typing must not steer the game)
  const go = hello => { ac(); const name = nm.value.trim(); if (name) store.set('mpName', name); mpWaiting(); mpConnect({...hello, name}); };
  $('#mpIn').onclick = () => { const c = cd.value.trim().toUpperCase(); if (c.length !== 4) { cd.focus(); cd.classList.add('bad'); setTimeout(() => cd.classList.remove('bad'), 600); return; } go({t: 'join', code: c, cups: 1}); };
  $('#mpCupNew').onclick = () => go({t: 'cup'}); $('#mpNew').onclick = () => go({t: 'create'}); $('#mpQuick').onclick = () => go({t: 'quick'}); $('#mpBack').onclick = () => { mpQuit(); title(); };
}
function mpWaiting() { panel(`<div class="kicker">CHƠI CÙNG BẠN BÈ</div><h2>Đang kết nối</h2><p id="mpWait" role="status">Đang tìm server…</p><button class="go alt" id="mpStop" type="button">Thôi</button>`); $('#mpStop').onclick = () => { mpQuit(); mpMenu(); }; }
const mpLink = () => (location.hostname === SHARE_HOST || !/^http/.test(location.protocol) ? SHARE_URL : location.origin + location.pathname) + '#p=' + MP.code;
function mpQR() { if (typeof qrcode !== 'function') return ''; const q = qrcode(0, 'M'); q.addData(mpLink()); q.make(); const n = q.getModuleCount(); let p = ''; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) p += `M${c} ${r}h1v1h-1z`; return `<svg class="mpQR" viewBox="-2 -2 ${n + 4} ${n + 4}" role="img" aria-label="Mã QR vào phòng ${MP.code}"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" rx="2" fill="#fff"/><path d="${p}" fill="#1d1a22"/></svg>`; }
const mpCodeRow = label => `<div class="mpCodeRow">${mpQR()}<div><small>${label}</small><strong>${MP.code}</strong><button class="go out" id="mpShare" type="button">${MINI.share}<span class="lbl">Gửi link</span></button></div></div>`;
function mpShare(text) { const bt = $('#mpShare'); if (bt) bt.onclick = async () => { const url = mpLink(), lb = $('#mpShare .lbl'); try { if (navigator.share && !DESK) { await navigator.share({title: 'Cache Lăn', text, url}); return; } await navigator.clipboard.writeText(url); lb.textContent = 'Đã chép link'; } catch (e) { if (e.name !== 'AbortError') lb.textContent = 'Đọc mã cho bạn bè nhé'; } }; }
function mpLobby() {
  MP.stage = 'lobby'; const host = MP.host === MP.you, n = MP.seats.filter(s => s && !s.bot).length; $('#hud').classList.add('off'); $('#tags').hidden = true; { const mb = $('#missBar'); if (mb) mb.hidden = true; document.body.classList.remove('hasMiss'); }
  panel(`<div class="kicker">${MP.pub ? 'GHÉP NGẪU NHIÊN' : 'PHÒNG CHƠI'}</div>
    ${MP.pub ? '<h2>Đang tìm người chơi</h2>' : `${mpCodeRow('Mã phòng')}`}
    <div class="mpSeats">${[0, 1, 2, 3].map(k => { const s = MP.seats[k]; return s && !s.bot ? mpRow(MP_COL[k][0], mpEsc(s.name), k === MP.you ? 'bạn' : k === MP.host && !MP.pub ? 'chủ phòng' : '') : mpRow('#dcd6e8', 'Còn trống', 'máy chơi thay'); }).join('')}</div>
    ${MP.pub ? '<p class="mpAuto" id="mpAuto" role="status"></p>' : host ? `<button class="go" id="mpGo" type="button">${n > 1 ? `Bắt đầu với ${n} người` : 'Chơi với máy'}</button>` : `<p class="mpAuto" role="status">Chờ ${mpEsc((MP.seats[MP.host] || {}).name || 'chủ phòng')} bắt đầu…</p>`}
    <button class="linkbtn" id="mpOut" type="button">Rời phòng</button>`);
  $('#mpOut').onclick = () => { mpQuit(); mpMenu(); }; if ($('#mpGo')) $('#mpGo').onclick = () => { ac(); $('#mpGo').disabled = true; mpTell({t: 'start'}); };
  mpShare(`Vào phòng ${MP.code} chơi Cache Lăn với mình!`);
  clearInterval(MP.autoIv); const tick = () => { const el = $('#mpAuto'); if (!el) { clearInterval(MP.autoIv); return; } const s = Math.max(0, Math.ceil(MP.auto - (mpClock() - MP.autoAt))); el.textContent = s ? `Bắt đầu sau ${s} giây. Ghế trống do máy chơi.` : 'Đang vào ván…'; }; if (MP.pub) { tick(); MP.autoIv = setInterval(tick, 500); }
}
function mpMenuInGame() {   // the match goes on behind it
  if (document.hidden || G.mode !== 'play') return; if (!veil.hidden) { closePanel(); return; }
  panel(`<div class="kicker">VÁN VẪN ĐANG CHẠY</div><h2>Tuỳ chọn</h2><label class="tog"><span>Âm thanh</span><input type="checkbox" id="sndT" ${G.sound ? 'checked' : ''}><i></i></label>
    ${DESK ? '' : `<div class="ctl"><span>Điều khiển</span><div class="seg"><button id="ctlP" class="${CTL === 'tap' ? 'on' : ''}">Chạm để đi</button><button id="ctlS" class="${CTL === 'stick' ? 'on' : ''}">Cần gạt</button></div></div>`}
    <button class="go" id="resume" type="button">Chơi tiếp</button><button class="linkbtn" id="mpOut" type="button">${MP.cup ? 'Bỏ cuộc, rời giải' : 'Rời ván'}</button>`);
  $('#sndT').onchange = e => { G.sound = e.target.checked; store.set('sound', G.sound); }; $('#resume').onclick = closePanel; $('#mpOut').onclick = () => { mpQuit(); title(); };
  if (!DESK) { const setC = c => { CTL = c; store.set('ctl', c); $('#ctlP').classList.toggle('on', c === 'tap'); $('#ctlS').classList.toggle('on', c === 'stick'); seek.on = false; setHint(); }; $('#ctlP').onclick = () => setC('tap'); $('#ctlS').onclick = () => setC('stick'); }
}
const mpRank = rows => `<div class="mpRank">${rows.map((r, i) => `<div class="${r.slot === MP.you ? 'me' : ''}" style="--i:${i}"><em>${i + 1}</em><i style="background:${MP_COL[r.slot][0]}"></i><span>${mpEsc(r.name)}<small>${[`${r.eaten} món`, r.swallows && `nuốt ${r.swallows} Cache`, r.deaths && `bị nuốt ${r.deaths} lần`, r.bonus && `nhiệm vụ ${r.bonus > 0 ? '+' : '−'}${fmtBig(Math.abs(r.bonus))} m`].filter(Boolean).join(' · ')}</small></span><b>${fmtBig(r.m)} m</b></div>`).join('')}</div>`;

/* ---- the knockout cup (server/cup.js): the waiting room, between two rounds, knocked out, and the champion ---- */
const mpRounds = n => { let r = 1; while (n > 4) { n = 2 * Math.ceil(n / 4); r++; } return r; };
function mpCup(fresh) {
  const c = MP.cup, o = c.out, done = c.state === 'done', lobby = c.state === 'lobby'; MP.stage = lobby ? 'cup' : 'results'; mpNote('');
  const view = lobby ? 'lobby' : done ? 'done' : o ? 'out' : c.lost ? 'lost' : c.state === 'break' ? 'on' : MP.rows ? 'wait' : 'next', live = () => { const el = $('#mpLive'); if (!el) { clearInterval(MP.autoIv); return; } const k = MP.cup, s = Math.max(0, Math.ceil(k.left - (mpClock() - MP.cupAt)));
    el.textContent = k.state === 'break' ? (s ? `Còn ${k.live} người. ${k.live <= 4 ? 'Chung kết' : `Vòng ${k.round + 1}`} bắt đầu sau ${s} giây.` : 'Đang chia phòng…') : view === 'wait' ? 'Chờ các phòng khác xong…' : view === 'next' ? 'Đang chia phòng…' : k.final ? `Đang đấu chung kết, ${k.live} người.` : `Giải đang ở vòng ${k.round}, còn ${k.live} người.`; };
  if (!fresh && !lobby && MP.cupView === view + c.round && !veil.hidden) { live(); return; }   // only the line at the bottom is new
  const first = MP.cupView !== view + c.round; MP.cupView = view + c.round; if (MP.on) G.mode = 'end'; if (missDeal.close) missDeal.close(); $('#count').hidden = true; $('#hud').classList.add('off'); $('#tags').hidden = true; { const mb = $('#missBar'); if (mb) mb.hidden = true; document.body.classList.remove('hasMiss'); }
  const was = $('.mpNames') ? $('.mpNames').scrollTop : 0, r = mpRounds(c.n), champ = o && o.rank === 1, winner = done && c.top[0];
  panel(lobby ? `<div class="kicker">GIẢI ĐẤU</div>${mpCodeRow('Mã giải')}
    <p class="mpAuto" role="status">${c.n} người đã vào</p><div class="mpNames">${c.names.map(n => `<span>${mpEsc(n)}</span>`).join('')}</div>
    <p>Mỗi phòng 4 người, <b>2 người đứng đầu đi tiếp</b>, tới khi còn một quán quân.${c.n > 1 ? ` Với ${c.n} người là ${r > 1 ? r + ' vòng' : 'một trận chung kết'}, khoảng ${Math.round(r * 2.6)} phút.` : ''}</p>
    ${c.host ? `<button class="go" id="mpGo" type="button" ${c.n < 2 ? 'disabled' : ''}>${c.n < 2 ? 'Cần ít nhất 2 người' : `Bắt đầu với ${c.n} người`}</button>` : '<p class="mpAuto">Chờ người mở giải bắt đầu…</p>'}<button class="linkbtn" id="mpOut" type="button">Rời giải</button>`
  : done ? `<div class="kicker">GIẢI ĐẤU · KẾT THÚC</div><h2>${champ ? 'Bạn là quán quân!' : winner ? `Quán quân: ${mpEsc(winner.name)}` : 'Giải kết thúc'}</h2>${o && o.rank > 4 ? `<p>Bạn hạng <b>${o.rank}</b> trong ${c.n} người.</p>` : ''}
    <div class="mpRank mpTop">${c.top.map((w, i) => `<div class="${o && o.rank === w.rank ? 'me' : ''}" style="--i:${i}"><em>${w.rank}</em><span>${mpEsc(w.name)}</span><b>${fmtBig(w.m)} m</b></div>`).join('')}</div>
    ${c.host ? '<button class="go" id="mpAgain" type="button">Mở giải nữa</button>' : ''}<button class="go alt" id="mpHome" type="button">Màn chính</button>`
  : `<div class="kicker">GIẢI ĐẤU · ${c.final ? 'CHUNG KẾT' : 'VÒNG ' + c.round}</div><h2>${view === 'on' ? 'Bạn đi tiếp!' : view === 'out' ? `Bạn dừng ở vòng ${o.round}` : view === 'lost' ? 'Bạn vắng quá 20 giây' : view === 'next' ? 'Sắp bắt đầu!' : 'Hết giờ!'}</h2>${view === 'out' ? `<p>Hạng <b>${o.rank}</b> trong ${c.n} người. Ở lại đây để xem ai là quán quân nhé.</p>` : view === 'lost' ? '<p>Máy đã chơi thay nên bạn không đi tiếp được. Ở lại để xem kết quả nhé.</p>' : ''}
    ${MP.rows && view !== 'lost' ? mpRank(MP.rows) + missResults(false) : ''}<p class="mpAuto" id="mpLive" role="status"></p>${view === 'out' || view === 'lost' ? '<button class="go alt" id="mpElse" type="button">Chơi phòng khác</button>' : ''}<button class="linkbtn" id="mpOut" type="button">Rời giải</button>`);
  if ($('.mpNames')) $('.mpNames').scrollTop = was; mpShare(`Vào giải Cache Lăn với mình! Mã ${c.code}`); if (MP.rows) setTimeout(openBoxes, 500);
  const on = (id, f) => { if ($(id)) $(id).onclick = f; }; on('#mpGo', () => { ac(); $('#mpGo').disabled = true; mpTell({t: 'start'}); }); on('#mpAgain', () => mpTell({t: 'again'})); on('#mpElse', () => { mpQuit(); mpMenu(); }); on('#mpHome', () => { mpQuit(); title(); }); on('#mpOut', () => { mpQuit(); if (lobby) mpMenu(); else title(); });
  clearInterval(MP.autoIv); if ($('#mpLive')) { live(); MP.autoIv = setInterval(live, 500); }
  if (first && (view === 'on' || done && champ)) { sfx.level(); const b = panelEl.getBoundingClientRect(); for (let k = 0; k < (champ ? 26 : 12); k++) sparkle(b.left + b.width / 2, b.top + 60, true, 120, 60); }
}
function mpResults(rows) {
  G.mode = 'end'; MP.stage = 'results'; $('#tags').hidden = true; $('#hud').classList.add('off'); mpNote(''); $('#count').hidden = true; { const mb = $('#missBar'); if (mb) mb.hidden = true; } const me = rows.findIndex(r => r.slot === MP.you), mine = rows[me]; if (!mine) return;
  if (MP.cup) { MP.rows = rows; mpCup(true); return; }
  panel(`<div class="kicker">HẾT GIỜ · CHƠI CÙNG BẠN BÈ</div><h2>${me === 0 ? 'Bạn nuốt to nhất!' : me === 1 ? 'Suýt nữa thì nhất!' : `Bạn về thứ ${me + 1}`}</h2>
    ${mpRank(rows)}
    ${missResults(false)}<button class="go" id="mpMore" type="button">Ván nữa</button><button class="go alt" id="mpHome" type="button">Màn chính</button>`);
  $('#mpMore').onclick = () => mpLobby(); $('#mpHome').onclick = () => { mpQuit(); title(); }; setTimeout(openBoxes, 500);
  if (me === 0) { const r = panelEl.getBoundingClientRect(); for (let k = 0; k < 16; k++) sparkle(r.left + r.width / 2, r.top + 60, true, 120, 60); sfx.level(); }
}
// opened from a room's link or QR code (…#p=ABCD): straight to the join screen
function mpBoot() { lbBoot(); mpWakeInit(); const m = /^#p=([A-Za-z]{4})$/.exec(location.hash); if (m && mpUrl()) mpMenu('', m[1].toUpperCase()); }
