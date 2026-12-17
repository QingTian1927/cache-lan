'use strict';
/* One multiplayer room: up to 4 players, bots in the empty seats. No sockets in here: index.js feeds it messages and
   gives each player a send(), so tests can run a whole match in a few milliseconds.

   Who decides what: each phone moves its own ball and says what it swallowed; the room checks the claim (is it still there?
   small enough? close enough? is the ball moving at a possible speed?), and alone decides sizes, bites, who swallows whom,
   bots, traffic and what grows back. */
const {R0, EAT, GROW, M_PER_R, CS, S, EDGE, H, hkey, cellX, rnd, pick, growK, catchUp, nextCell, placeCar, BITE_Q, SWALLOW_Q, GRACE} = require('../src/sim.js');
const {KIND_LIST, getCity, readCity} = require('./city.js');
const HZ = 15, SEATS = 4, DUR = +process.env.MP_DUR || 120, DEAL_T = 18, COUNT_T = 3, END_T = 1.3, DEAD_T = 3, SAFE_T = 3, SHIELD_T = 4, AGAIN_T = 30, GONE_T = 20, PUBLIC_WAIT = 15;
const REGROW_FROM = 10 / M_PER_R, BIG = 10 / M_PER_R;
const BOTS = ['Cache Hồng', 'Cache Xanh', 'Cache Vàng', 'Cache Lá'], BOT_BAND = [.8, .9, 1.05, 1.2];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), maxV = r => 2.4 + r * 1.55;

class Room {
  constructor(code, pub = false) {
    Object.assign(this, {code, pub, seats: new Array(SEATS).fill(null), state: 'lobby', left: 0, host: -1, empty: 0, auto: pub ? PUBLIC_WAIT : 0, tickN: 0});
  }
  get humans() { return this.seats.filter(p => p && !p.bot); }
  get online() { return this.humans.filter(p => p.send); }
  get full() { return this.humans.length >= SEATS; }
  get busy() { return this.state !== 'lobby'; }

  /* ---- people ---- */
  join(name, token, send) {
    const slot = this.seats.findIndex(p => !p || p.bot && !this.busy); if (slot < 0 || this.full) return null;
    const p = this.seats[slot] = {slot, name, token, send, bot: false, away: 0, ball: null};
    if (this.host < 0 || !this.seats[this.host] || this.seats[this.host].bot) this.host = slot;
    this.roster(); return p;
  }
  leave(p) {
    if (this.seats[p.slot] !== p) return; p.send = null;
    if (p.ball && this.busy) { p.bot = true; p.token = null; p.name = BOTS[p.slot]; } else this.seats[p.slot] = null;   // mid-game the ball plays on as a bot
    this.newHost(); this.roster();
  }
  drop(p) { p.send = null; p.away = 0; this.newHost(); this.roster(); }   // the connection went; the seat is kept for a while and a bot steers
  resume(p, send, need) {   // need: the phone never got the city
    p.send = send; p.away = 0; this.newHost();
    if (p.ball && this.busy) { p.ball.life = (p.ball.life + 1) & 255; p.ball.budget = 3; }   // whatever was still on its way from the old connection no longer counts
    send(this.info({t: 'resumed', you: p.slot})); this.roster();
    if (this.busy && p.ball) { send({...this.start(p), again: !need}); if (need) send(this.cityBuf); send(this.snapshot()); }
  }
  newHost() { const h = this.seats[this.host]; if (h && !h.bot && h.send) return; const q = this.online[0]; this.host = q ? q.slot : this.host; }
  info(o) { return {...o, code: this.code, pub: this.pub, host: this.host, state: this.state, auto: Math.ceil(this.auto), seats: this.seats.map(p => p && {name: p.name, bot: p.bot, on: !!p.send})}; }
  roster() { this.all(this.info({t: 'room'})); }
  all(m) { for (const p of this.seats) if (p && p.send) p.send(m); }

  /* ---- a match ---- */
  begin() {
    if (this.busy || !this.online.length && !this.cup) return;
    if (!this.cup) this.humans.filter(p => !p.send).forEach(p => { this.seats[p.slot] = null; });
    this.cityBuf = getCity(); const c = this.city = readCity(this.cityBuf), [n0, n1] = c.head.n;
    this.hash = new Map(); for (let i = 0; i < n0 + n1; i++) { const k = hkey(Math.floor(c.x[i] / CS), Math.floor(c.z[i] / CS)); (this.hash.get(k) || this.hash.set(k, []).get(k)).push(i); }
    this.walk0 = n0; this.car0 = n0 + n1;
    this.cars = c.head.cars.map((m, k) => { const id = this.car0 + k, o = {id, s: c.s[id], x: 0, z: 0, ry: 0, mov: {...m, to: nextCell(m.cell, m.from, c.road), wait: 0, ghost: 0, cur: m.sp}}; placeCar(o); return o; });
    this.gone = []; this.eats = []; this.grown = []; this.regrowAcc = 0; this.clock = 0; this.tickN = 0; this.hits = new Map(); this.ate = new Map();
    const at = [];
    this.seats = this.seats.map((p, slot) => {
      p = p || {slot, name: BOTS[slot], bot: true, send: null, away: 0};
      const [x, z] = at.length ? this.roadSpot(at.map(([a, b]) => [a, b, 22])) : c.head.start; at.push([x, z]);
      p.ball = {slot, x, z, vx: 0, vz: 0, r: R0, rs: R0, life: 1, dead: 0, inv: 0, shield: 0, dash: false, dashT: 0, fever: false, eaten: 0, swallows: 0, deaths: 0, ack: 0, nack: [], budget: 3, think: 0, goal: null, stuck: 0, bonus: 0, seen: 0};
      return p;
    });
    this.state = 'deal'; this.left = DEAL_T; this.auto = 0; this.roster();
    for (const p of this.seats) if (p.send) { p.send(this.start(p)); p.send(this.cityBuf); }
  }
  start(p) { return this.info({t: 'start', you: p.slot, dur: DUR, left: this.left, clock: this.clock, balls: this.seats.map(q => ({x: q.ball.x, z: q.ball.z, r: q.ball.r, life: q.ball.life, dead: q.ball.dead}))}); }
  snapshot() { const c = this.city, b = Buffer.alloc(1 + Math.ceil(c.N / 8)); b[0] = 3; for (let i = 0; i < c.N; i++) if (c.alive[i]) b[1 + (i >> 3)] |= 1 << (i & 7); return b; }
  ready(p) { if (this.state !== 'deal') return; p.ready = true; if (!this.hold && this.online.every(q => q.ready)) this.left = Math.min(this.left, .05); }
  standings() {
    return this.seats.filter(p => p && p.ball).sort((a, b) => b.ball.r - a.ball.r).map(({slot, name, bot, ball: b}) => ({slot, name, bot, m: Math.max(0, Math.round((b.r * M_PER_R + b.bonus) * 10) / 10), bonus: b.bonus, eaten: b.eaten, swallows: b.swallows, deaths: b.deaths})).sort((a, b) => b.m - a.m);
  }
  finish() {
    const rows = this.rows = this.standings();
    this.state = 'lobby'; this.seats = this.seats.map(p => p.bot ? null : p); this.seats.forEach(p => { if (p) { p.ball = null; p.ready = false; } });
    this.city = this.hash = this.cars = null; this.auto = this.pub ? PUBLIC_WAIT + 10 : 0; this.newHost(); this.all({t: 'end', rows}); this.roster();
  }

  /* ---- what a phone sends while playing: where its ball is and what it swallowed ----
     u8 1, u8 life, u8 flags (1 dash, 2 frenzy), i16 x, i16 z (1/500), u16 running number of the last thing below,
     u8 n, then n things: u16 id, or 65535 and u16 share of its size it lost in a crash (1/10000) */
  move(p, buf) {
    const b = p.ball; if (this.state !== 'play' || !b || buf.length < 11 || buf[0] !== 1 || buf[1] !== b.life || b.dead > 0) return;
    b.seen = this.clock; b.dash = !!(buf[2] & 1); if (b.dash) b.dashT = this.clock + .15; b.fever = !!(buf[2] & 2);
    const lim = EDGE - b.r * .5, x = clamp(buf.readInt16LE(3) / 500, -lim, lim), z = clamp(buf.readInt16LE(5) / 500, -lim, lim), d = Math.hypot(x - b.x, z - b.z);
    if (d > b.budget) { if (!b.fixAt || this.clock - b.fixAt > .3) { b.fixAt = this.clock; p.send({t: 'fix', x: b.x, z: b.z}); } }
    else { b.budget -= d; b.x = x; b.z = z; }
    const n = buf[9]; let o = 10;
    for (let k = 0; k < n && o + 2 <= buf.length; k++) {
      const id = buf.readUInt16LE(o); o += 2;
      if (id === 65535) { if (o + 2 > buf.length) break; const f = clamp(buf.readUInt16LE(o) / 1e4, 0, .1); o += 2; if (b.r > BIG) b.r = Math.max(BIG * .9, b.r * (1 - f)); continue; }
      if (id < this.city.N && !this.tryEat(p, id, true) && this.city.alive[id]) b.nack.push(id);   // refused, though it is still there: the phone has to put it back
    }
    b.ack = buf.readUInt16LE(7);
  }
  top() { return Math.max(...this.seats.map(q => q.ball.r)); }
  tryEat(p, id, claim) {
    const c = this.city, b = p.ball; if (!c.alive[id]) return false; const s = c.s[id];
    if (s > b.r * EAT * (claim ? 1.1 : 1) + (claim ? .01 : 0)) return false;
    if (claim) {   // the frenzy pulls things in from further off; people wander about their own patch on each phone
      const reach = b.r * 3.6 + s + 4 + (id >= this.walk0 ? 4 : 0), car = id >= this.car0 ? this.cars[id - this.car0] : null;
      if (Math.hypot((car ? car.x : c.x[id]) - b.x, (car ? car.z : c.z[id]) - b.z) > reach) return false;
    }
    c.alive[id] = 0; b.r = Math.sqrt(b.r * b.r + growK({rT: b.r}) * catchUp(b.r, this.top()) * s * s); b.eaten++; this.eats.push(id, p.slot);
    if (!KIND_LIST[c.kind[id]].landmark) this.gone.push(id); return true;
  }

  /* ---- the tick ---- */
  tick(dt) {
    for (const p of this.humans) if (!p.send) { p.away += dt; if (p.away > GONE_T) this.leave(p); }
    if (!this.online.length && !this.cup) { this.empty += dt; return; } this.empty = 0;
    if (this.state === 'lobby') {
      if (this.pub && (this.auto -= dt) <= 0) this.begin(); else if (this.pub && this.full && this.auto > 3) { this.auto = 3; this.roster(); }
      return;
    }
    if (this.state !== 'play') {
      if (this.hold && this.state === 'deal') return;   // a cup starts all its rooms together (cup.js)
      this.left -= dt; if (this.left > 0) return;
      if (this.state === 'deal') { this.state = 'count'; this.left = COUNT_T; this.all({t: 'count', left: COUNT_T}); }
      else if (this.state === 'count') { this.state = 'play'; this.left = DUR; this.all({t: 'go'}); }
      else this.finish();
      return;
    }
    this.tickN++; this.clock += dt; this.left -= dt;
    for (const p of this.seats) { const b = p.ball; b.inv = Math.max(0, b.inv - dt); b.shield = Math.max(0, b.shield - dt); b.budget = Math.min(b.budget + (maxV(b.r) * 3.1 + 1) * dt * 1.15, 2 + maxV(b.r) * 1.6);
      if (b.dead > 0) { if ((b.dead -= dt) <= 0) this.respawn(p); } else if (!p.send || this.clock - Math.max(b.seen, 1) > 2.5) { b.dash = false; this.steer(p, dt); } }   // nobody at the wheel, or a phone gone quiet (screen off): a bot steers
    this.drive(dt); this.meet(); this.regrow(dt); this.broadcast();
    if (this.left <= 0) { this.state = 'end'; this.left = END_T; this.all({t: 'time'}); }   // a moment for the phones to send in their mission bonus
  }
  forNear(x, z, R, fn) { for (let ix = Math.floor((x - R) / CS); ix <= Math.floor((x + R) / CS); ix++) for (let iz = Math.floor((z - R) / CS); iz <= Math.floor((z + R) / CS); iz++) { const a = this.hash.get(hkey(ix, iz)); if (a) for (let q = 0; q < a.length; q++) fn(a[q]); } }
  roadSpot(away) {   // away: [x, z, how far to stay]
    if (!this.roads) this.roads = []; const c = this.city; if (this.roadsOf !== c) { this.roadsOf = c; this.roads = [...c.road.keys()].filter(i => c.road[i]); }
    let best = null, bs = -1e9; for (let k = 0; k < 60; k++) { const i = pick(this.roads), x = cellX(i % 30), z = cellX(i / 30 | 0), m = Math.min(99, ...away.map(([a, b, d]) => Math.hypot(x - a, z - b) - d)); if (m >= 0) return [x, z]; if (m > bs) { bs = m; best = [x, z]; } } return best;
  }
  respawn(p) {
    const b = p.ball, [x, z] = this.roadSpot(this.seats.filter(q => q !== p && !(q.ball.dead > 0)).map(({ball: q}) => [q.x, q.z, 14 + q.r * 4]));
    Object.assign(b, {x, z, vx: 0, vz: 0, dead: 0, inv: SAFE_T, shield: 0, dash: false, dashT: 0, life: (b.life + 1) & 255, budget: 3, goal: null, think: 0}); this.all({t: 'spawn', s: p.slot, x, z, r: b.r, life: b.life});
  }

  /* Two balls touch. Fighting should pay, and losing a fight should not end your game:
     1.6x bigger  swallows the other, who loses less the further behind they were, and half as much when it is the same one again
     1.25x bigger bites the other; but a smaller one who comes in with a dash bites back
     about even   whoever is dashing bites the one who is not (both or neither: they just bounce)
     A bite takes 12 % (10 % from a bigger ball), and then nobody can swallow the bitten one for a few seconds. */
  meet() {
    const L = this.seats.filter(p => !(p.ball.dead > 0)), now = this.clock, dashing = b => b.dash || now < b.dashT;
    for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
      let p = L[i], q = L[j]; if (p.ball.r < q.ball.r) [p, q] = [q, p]; const a = p.ball, b = q.ball;   // a is the bigger one
      if (a.dead > 0 || b.dead > 0) continue; const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), rr = (a.r + b.r) * .92; if (d > rr) continue;
      const k = a.r / b.r, key = Math.min(p.slot, q.slot) * 4 + Math.max(p.slot, q.slot);
      if (k >= SWALLOW_Q && b.inv <= 0 && b.shield <= 0 && now > GRACE) {
        const who = p.slot * 4 + q.slot, again = now - (this.ate.get(who) ?? -99) < AGAIN_T, lose = (k >= 3 ? .15 : k >= 2.2 ? .22 : .3) * (again ? .5 : 1); this.ate.set(who, now);
        a.r = Math.sqrt(a.r * a.r + growK({rT: a.r}) * b.r * b.r * 1.6 * (again ? .3 : 1)); a.swallows++; b.deaths++; b.dead = DEAD_T; b.r = Math.max(R0, b.r * (1 - lose)); b.goal = null;
        this.all({t: 'gulp', by: p.slot, s: q.slot, r: b.r}); continue;
      }
      if (now - (this.hits.get(key) ?? -9) < .45) continue; this.hits.set(key, now);
      let w = null, how = ''; const da = dashing(a), db = dashing(b);   // who bites
      if (now > 3) { if (k >= BITE_Q) { if (!db) w = p; else if (!da && k < SWALLOW_Q) { w = q; how = 'back'; } } else if (da !== db) { w = da ? p : q; how = 'duel'; } }
      const l = w === p ? q : p; if (w && l.ball.inv > 0) w = null;
      if (w) {
        const x = w.ball, y = l.ball, was = y.r; y.r = Math.max(R0, was * (1 - (x.r < was ? .1 : .12))); x.r = Math.min(x.r * 1.15, Math.sqrt(x.r * x.r + .6 * (was * was - y.r * y.r)));   // (the same mouthful means more to a small ball)
        y.inv = 1.5; y.shield = SHIELD_T; if (!l.send) { y.goal = {flee: w}; y.think = 1.5; }
      }
      const nx = d > .01 ? dx / d : 1, nz = d > .01 ? dz / d : 0, f = w === q ? -1 : 1, m = {t: w ? 'bite' : 'bump', by: (w || p).slot, s: (w ? l : q).slot, nx: +(nx * f).toFixed(2), nz: +(nz * f).toFixed(2)}; if (how) m.how = how; this.all(m);
      if (!p.send) { const v = (3 + b.r) * b.r / (a.r + b.r) * 2; a.vx -= nx * v; a.vz -= nz * v; } if (!q.send) { const v = (3 + a.r) * a.r / (a.r + b.r) * 2; b.vx += nx * v; b.vz += nz * v; }
      a.budget += 3 + a.r; b.budget += 3 + b.r;
    }
  }

  /* a bot (or the ball of someone whose connection dropped): eats, runs from what can swallow it, hunts what it can swallow */
  steer(p, dt) {
    const b = p.ball, c = this.city; b.think -= dt;
    if (Math.hypot(b.vx, b.vz) < .4) { if ((b.stuck += dt) > .8) { b.stuck = 0; b.think = 1.2; b.goal = {x: b.x + rnd(-8, 8), z: b.z + rnd(-8, 8)}; } } else b.stuck = 0;
    if (b.think <= 0 || !b.goal) {
      b.think = rnd(.35, .6); b.goal = null; let fear = null, fd = 1e9, prey = null, pd = 1e9;
      for (const q of this.seats) { if (q === p || q.ball.dead > 0) continue; const o = q.ball, d = Math.hypot(o.x - b.x, o.z - b.z) - o.r - b.r; if (o.r > b.r * BITE_Q && d < 3 + o.r * 2 && d < fd) { fd = d; fear = q; } if (b.r > o.r * SWALLOW_Q && o.inv <= 0 && o.shield <= 0 && d < 5 + b.r * 2 && d < pd) { pd = d; prey = q; } }
      if (fear) b.goal = {flee: fear}; else if (prey && Math.random() < .6) b.goal = {hunt: prey};
      else { let bs = -1, best = -1; const R = 6 + Math.min(b.r, 3) * 3; this.forNear(b.x, b.z, R, i => { const s = c.s[i]; if (!c.alive[i] || s > b.r * EAT || KIND_LIST[c.kind[i]].landmark) return; const sc = (s * s + .002) / (Math.hypot(c.x[i] - b.x, c.z[i] - b.z) + .5); if (sc > bs) { bs = sc; best = i; } });
        b.goal = best >= 0 ? {id: best} : {x: rnd(-H, H) * .9, z: rnd(-H, H) * .9}; }
    }
    const g = b.goal; if (g.id >= 0 && !c.alive[g.id]) b.think = 0; const t = g.flee || g.hunt, gx = t ? t.ball.x : g.id >= 0 ? c.x[g.id] : g.x, gz = t ? t.ball.z : g.id >= 0 ? c.z[g.id] : g.z;
    let wx = gx - b.x, wz = gz - b.z; const m = Math.hypot(wx, wz) || 1; wx /= m; wz /= m; if (g.flee) { wx = -wx; wz = -wz; } else if (g.id === undefined && !t && m < 2) b.think = 0;
    // the same push and drag as a ball on the phone (physics in game.js), in small steps
    const V = maxV(b.r) * .88, acc = 7 + b.r * 3.5, lim = EDGE - b.r * .95;
    for (let k = 0; k < 2; k++) { const h = dt / 2; b.vx += wx * acc * h; b.vz += wz * acc * h; const f = Math.min(1, h * 1.1); b.vx -= b.vx * f; b.vz -= b.vz * f; const v = Math.hypot(b.vx, b.vz); if (v > V * 1.6) { b.vx *= V * 1.6 / v; b.vz *= V * 1.6 / v; } else if (v > V) { b.vx *= 1 - h * 4; b.vz *= 1 - h * 4; }
      b.x += b.vx * h; b.z += b.vz * h; if (Math.abs(b.x) > lim) { b.x = Math.sign(b.x) * lim; b.vx *= -.45; } if (Math.abs(b.z) > lim) { b.z = Math.sign(b.z) * lim; b.vz *= -.45; }
      this.forNear(b.x, b.z, b.r + 3.4, i => { if (!c.alive[i]) return; const s = c.s[i], ex = c.x[i] - b.x, ez = c.z[i] - b.z, walk = i >= this.walk0, rr = b.r + s * .85 + (walk ? .6 : 0), d2 = ex * ex + ez * ez; if (d2 > rr * rr) return;
        if (s <= b.r * EAT && !KIND_LIST[c.kind[i]].landmark) { if (this.mayGrow(p) || walk || s < b.r * .25) this.tryEat(p, i); return; }
        if (walk) return; const d = Math.sqrt(d2) || .001, nx = ex / d, nz = ez / d; b.x -= nx * (rr - d); b.z -= nz * (rr - d); const vn = b.vx * nx + b.vz * nz; if (vn > 0) { b.vx -= 1.5 * vn * nx; b.vz -= 1.5 * vn * nz; } }); }
    for (const o of this.cars) if (c.alive[o.id] && o.s <= b.r * EAT && Math.hypot(o.x - b.x, o.z - b.z) < b.r + o.s * .85) this.tryEat(p, o.id);
  }
  mayGrow(p) {   // bots stay about as big as the people playing
    if (!p.bot) return true; const h = this.seats.filter(q => !q.bot), avg = h.length ? h.reduce((t, q) => t + q.ball.r, 0) / h.length : 1; return p.ball.r < Math.max(.45, avg * BOT_BAND[p.slot]);
  }

  drive(dt) {
    const c = this.city;
    for (const o of this.cars) {
      if (!c.alive[o.id]) continue; const m = o.mov; let stop = false;
      for (const p of this.seats) { const b = p.ball; if (b.dead > 0) continue; const bx = b.x - o.x, bz = b.z - o.z, ah = bx * m.fx + bz * m.fz; if (ah > 0 && ah < b.r + o.s + .9 && Math.abs(bx * m.fz - bz * m.fx) < b.r + .5) { stop = true; break; } }
      if (!stop && m.ghost <= 0) for (const q of this.cars) {
        if (q === o || !c.alive[q.id]) continue; const dx = q.x - o.x, dz = q.z - o.z, gap = o.s + q.s + .35, ah = dx * m.fx + dz * m.fz; if (ah <= 0 || ah > gap || Math.abs(dx * m.fz - dz * m.fx) > .85) continue;
        const w = q.mov, a2 = -dx * w.fx - dz * w.fz; if (a2 > 0 && a2 < gap && Math.abs(dx * w.fz - dz * w.fx) < .85 && o.id < q.id) continue; stop = true; break;
      }
      m.wait = stop ? m.wait + dt : 0; m.ghost = Math.max(0, m.ghost - dt); if (m.wait > 3.5) { m.ghost = 1.2; m.wait = 0; }
      m.cur += ((stop ? 0 : m.sp) - m.cur) * Math.min(1, dt * 4); m.u += m.cur * dt / (m.from === m.to ? 6 : S);
      while (m.u >= 1) { m.u -= 1; const nc = m.to; m.from = m.cell; m.cell = nc; m.to = nextCell(nc, m.from, c.road); } placeCar(o);
    }
  }
  // things grow back once someone is big: away from everyone, the biggest that somebody could still swallow first
  regrow(dt) {
    const live = this.seats.filter(p => !(p.ball.dead > 0)).map(p => p.ball), top = Math.max(...live.map(b => b.r), 0), c = this.city; if (top < REGROW_FROM || !this.gone.length) return;
    this.regrowAcc = Math.min(4, this.regrowAcc + dt * Math.min(12, 2 + (top * M_PER_R - 10) * .45));
    for (let t = 0; this.regrowAcc >= 1 && t < 6; t++) {
      const cap = pick(live).r * EAT * .95; let best = -1, bs = -1;
      for (let k = 0; k < 8; k++) { const g = Math.random() * this.gone.length | 0, i = this.gone[g], car = i >= this.car0 ? this.cars[i - this.car0] : null, x = car ? car.x : c.x[i], z = car ? car.z : c.z[i]; if (c.s[i] > cap || live.some(b => Math.hypot(b.x - x, b.z - z) < 9 + b.r * 4 + c.s[i])) continue; const sc = c.s[i] + Math.random() * .3; if (sc > bs) { bs = sc; best = g; } }
      if (best < 0) continue; const i = this.gone[best]; this.gone[best] = this.gone[this.gone.length - 1]; this.gone.pop(); c.alive[i] = 1; this.grown.push(i); this.regrowAcc -= 1;
    }
  }

  /* u8 2, u16 ack, u8 n + n x u16 refused | u32 ms, u8 balls: slot u8, flags u8 (1 gone, 2 safe, 4 dash, 8 frenzy, 16 cannot be swallowed), x, z i16, size u16 (1/5000)
     | u16 n: swallowed id u16 + by u8 | u16 n: grown back id u16 | u8 n: car no. u8, x, z i16, turn u8 (every other tick) */
  broadcast() {
    const c = this.city, cars = this.tickN % 2 ? this.cars.filter(o => c.alive[o.id]) : [], nE = this.eats.length / 2, b = Buffer.alloc(5 + SEATS * 8 + 2 + nE * 3 + 2 + this.grown.length * 2 + 1 + cars.length * 6); let o = 0;
    b.writeUInt32LE(Math.round(this.clock * 1000), o); o += 4; b[o++] = SEATS;
    for (const {slot, ball: q} of this.seats) { b[o] = slot; b[o + 1] = (q.dead > 0 ? 1 : 0) | (q.inv > 0 ? 2 : 0) | (q.dash ? 4 : 0) | (q.fever ? 8 : 0) | (q.shield > 0 ? 16 : 0); b.writeInt16LE(Math.round(q.x * 500), o + 2); b.writeInt16LE(Math.round(q.z * 500), o + 4); b.writeUInt16LE(Math.min(65535, Math.round(q.r * 5000)), o + 6); o += 8; }
    b.writeUInt16LE(nE, o); o += 2; for (let i = 0; i < this.eats.length; i += 2) { b.writeUInt16LE(this.eats[i], o); b[o + 2] = this.eats[i + 1]; o += 3; }
    b.writeUInt16LE(this.grown.length, o); o += 2; for (const i of this.grown) { b.writeUInt16LE(i, o); o += 2; }
    b[o++] = cars.length; for (const q of cars) { b[o] = q.id - this.car0; b.writeInt16LE(Math.round(q.x * 500), o + 1); b.writeInt16LE(Math.round(q.z * 500), o + 3); b[o + 5] = Math.round((q.ry / (Math.PI * 2) % 1 + 1) % 1 * 256) & 255; o += 6; }
    this.eats = []; this.grown = [];
    for (const p of this.seats) { if (!p.send) continue; const q = p.ball, nk = q.nack.splice(0, 250), h = Buffer.alloc(4 + nk.length * 2); h[0] = 2; h.writeUInt16LE(q.ack, 1); h[3] = nk.length; nk.forEach((i, k) => h.writeUInt16LE(i, 4 + k * 2)); p.send(Buffer.concat([h, b])); }
  }
  bonus(p, m) { if (this.state === 'end' || this.state === 'play' && this.left < .5) p.ball.bonus = clamp(Math.round((+m || 0) * 10) / 10, -1, 2.5); }
}
module.exports = {Room, HZ, SEATS, DUR, DEAL_T, COUNT_T, GONE_T};
