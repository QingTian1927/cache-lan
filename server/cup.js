'use strict';
/* A knockout cup: everybody joins with one code, the cup splits them into rooms of 4 (bots in the empty seats), the best two
   people of each room go on, and so on until one final room decides. Bots never go on and never count in the order.
   Like room.js there are no sockets in here, so tests can play a whole cup in a moment. All rooms of a round start and end together. */
const {Room, SEATS, DEAL_T, GONE_T} = require('./room.js');
const THROUGH = 2, BREAK_T = 12, LOBBY_GONE = 120, IDLE_T = 3600, DONE_T = 900;
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

class Cup {
  constructor(code) { Object.assign(this, {code, people: [], host: null, state: 'lobby', round: 0, final: false, rooms: [], queue: [], left: 0, n: 0, top: [], age: 0, empty: 0, news: 0, dirty: false, dealing: false}); }
  get online() { return this.people.filter(c => c.send); }
  get live() { return this.people.filter(c => !c.out && !c.gone); }
  get over() { return !this.people.length || this.empty > 60 || this.state === 'done' && this.age > DONE_T || this.state === 'lobby' && this.age > IDLE_T; }

  /* ---- people. A phone that drops keeps its place: 20 s in a match, 2 minutes in the waiting room ---- */
  join(name, token, send) {
    if (this.state !== 'lobby') return null; const c = {name, token, send, away: 0, out: null, gone: false, room: null, seat: null, m: 0};
    this.people.push(c); if (!this.host) this.host = c; this.dirty = true; return c;
  }
  playing(c) { return !!c.room && c.room.busy && c.room.seats[c.seat.slot] === c.seat && !c.seat.bot; }
  leave(c) {
    c.send = null; c.gone = true; if (c.room) c.room.leave(c.seat);
    if (this.state === 'lobby' || this.state === 'done') this.people = this.people.filter(q => q !== c); else if (!c.out && !c.room) c.out = {round: this.round, rank: this.live.length + 1};
    this.newHost(); this.dirty = true;
  }
  drop(c) { c.send = null; c.away = 0; if (this.playing(c)) c.room.drop(c.seat); this.newHost(); this.dirty = true; }
  resume(c, send, need, round) {
    c.send = send; c.away = 0; this.newHost();
    if (this.playing(c)) { send(this.info(c)); c.room.resume(c.seat, send, need || round !== this.round); }
    else { if (c.room && c.room.seats[c.seat.slot] === c.seat && !c.seat.bot) c.seat.send = send; send(this.info(c, true)); }
    this.dirty = true;
  }
  newHost() { if (!this.host || this.host.gone || !this.host.send) this.host = this.online[0] || this.host; }
  // back: show it even if the phone was in the middle of something
  info(c, back = false) {
    return {t: 'cup', back, code: this.code, state: this.state, round: this.round, final: this.final, n: this.state === 'lobby' ? this.people.length : this.n, live: this.live.length, left: Math.max(0, Math.ceil(this.left)), host: c === this.host,
      out: c.out, lost: !!c.room && !this.playing(c) && this.state === 'play', names: this.state === 'lobby' ? this.people.map(q => q.name) : undefined, top: this.state === 'done' ? this.top : undefined};
  }
  tell() { this.dirty = false; this.news = 0; for (const c of this.people) if (c.send) c.send(this.info(c)); }
  all(m) { for (const c of this.people) if (c.send) c.send(m); }

  /* ---- the rounds ---- */
  start() { if (this.state !== 'lobby' || this.online.length < 2) return false; this.people = this.people.filter(c => c.send || c.away < GONE_T); this.n = this.people.length; this.draw(); return true; }
  again() { if (this.state !== 'done') return; this.people = this.people.filter(c => c.send); this.people.forEach(c => { c.out = null; c.m = 0; }); Object.assign(this, {state: 'lobby', round: 0, final: false, top: [], age: 0}); this.newHost(); for (const c of this.people) c.send(this.info(c, true)); }
  draw() {
    const gone = this.live.filter(c => !c.send && c.away > GONE_T); gone.forEach(c => { c.out = {round: this.round, rank: this.live.length}; });
    const L = shuffle(this.live); if (L.length < 2) { if (L[0]) L[0].out = {round: this.round, rank: 1}; return this.finish(); }
    const k = Math.ceil(L.length / SEATS); this.round++; this.final = k === 1; this.state = 'play'; this.dealing = true; this.left = DEAL_T;
    this.rooms = Array.from({length: k}, () => { const r = new Room(this.code); r.cup = r.hold = true; return r; });
    this.tell();
    L.forEach((c, i) => { c.room = this.rooms[i % k]; c.seat = c.room.join(c.name, c.token, c.send); c.seat.away = c.away; });
    this.queue = this.rooms.slice();   // one city per tick, so that the matches of other people do not stutter
  }
  // a round is over: who goes on, and the place of everybody who does not
  settle() {
    const on = [], off = [], seen = new Set();
    for (const r of this.rooms) (r.rows || []).filter(w => !w.bot).forEach((w, i) => { const c = this.people.find(q => q.room === r && q.seat.slot === w.slot); if (!c || c.gone) return; seen.add(c); c.m = w.m; (i < (this.final ? 1 : THROUGH) ? on : off).push([c, i]); });
    off.sort((a, b) => a[1] - b[1] || b[0].m - a[0].m); const quit = this.people.filter(c => c.room && !seen.has(c));
    [...off.map(a => a[0]), ...quit].forEach((c, i) => { if (!c.out) c.out = {round: this.round, rank: on.length + i + 1}; });
    if (this.final) on.forEach(([c]) => { c.out = {round: this.round, rank: 1}; });
    this.people.forEach(c => { c.room = c.seat = null; }); this.rooms = [];
    if (this.final || !on.length) return this.finish(); this.state = 'break'; this.left = BREAK_T; this.tell();
  }
  finish() { this.state = 'done'; this.age = 0; this.left = 0; this.top = this.people.filter(c => c.out && c.out.rank <= 4).sort((a, b) => a.out.rank - b.out.rank).map(c => ({rank: c.out.rank, name: c.name, m: c.m})); this.tell(); }

  tick(dt) {
    this.age += dt; this.empty = this.online.length ? 0 : this.empty + dt; for (const c of this.people) if (!c.send) c.away += dt;
    if (this.state === 'lobby') { const n = this.people.length; this.people = this.people.filter(c => c.send || c.away < LOBBY_GONE); if (n !== this.people.length) this.dirty = true; }
    this.news += dt; if (this.dirty && this.news > .5) this.tell();
    if (this.state === 'break') { if ((this.left -= dt) <= 0) this.draw(); return; }
    if (this.state !== 'play') return;
    if (this.queue.length) { this.queue.shift().begin(); return; }
    if (this.dealing) {   // everybody picks a mission; all rooms go at the same moment
      this.left -= dt; const here = this.people.filter(c => c.send && this.playing(c)); if (here.every(c => c.seat.ready)) this.left = 0;
      for (const r of this.rooms) r.left = Math.max(0, this.left); if (this.left <= 0) { this.dealing = false; this.rooms.forEach(r => { r.hold = false; }); }
    }
    for (const r of this.rooms) {
      if (r.rows) continue;
      try { r.tick(dt); } catch (e) { console.error('cup room', this.code, e); r.rows = r.standings(); r.state = 'lobby'; r.all({t: 'end', rows: r.rows}); }   // it stops here; the sizes so far count
      if (!r.rows && !r.humans.length) r.rows = [];   // everybody left
    }
    if (this.rooms.every(r => r.rows)) this.settle();
  }
}
module.exports = {Cup, BREAK_T, THROUGH};
