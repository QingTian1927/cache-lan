'use strict';
/* Cache Lăn multiplayer server: rooms over WebSocket. One process, everything in memory, nothing stored.

   PORT             where to listen (8787)
   MAX_ROOMS        rooms at the same time (16); the next one is told the server is full. Cups (cup.js) hold up to 4 people per room
   ALLOW_ORIGINS    pages that may connect, comma separated (the game on Render). "dev" also lets in localhost,
                    private addresses and files opened from disk

   Text messages are JSON with a type t; binary ones are described in room.js and city.js. */
const http = require('http'), crypto = require('crypto'), {WebSocketServer} = require('ws');
const {Room, HZ} = require('./room.js'), {cleanName} = require('./names.js'), {loadStock} = require('./city.js'), {Cup} = require('./cup.js');
const PORT = +process.env.PORT || 8787, MAX_ROOMS = +process.env.MAX_ROOMS || 16, PROTO = 1;
const ALLOW = (process.env.ALLOW_ORIGINS || 'https://cache-lan.onrender.com').split(',').map(s => s.trim());
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;
const allowed = o => ALLOW.includes(o) || ALLOW.includes('dev') && (!o || o === 'null' || o === 'file://' || LOCAL.test(o));
const MAX_CUPS = 4, rooms = new Map(), cups = new Map(), all = () => [...rooms.values(), ...[...cups.values()].flatMap(c => c.rooms)], cupPeople = () => [...cups.values()].reduce((n, c) => n + c.people.length, 0);
let busyMs = 0, busyAt = Date.now(), load = 0;

const server = http.createServer((req, res) => {
  const o = req.headers.origin; if (o && allowed(o)) res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); res.setHeader('Cache-Control', 'no-store');
  if (req.url.split('?')[0] !== '/health') { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ok: true, proto: PROTO, rooms: all().length, playing: all().filter(r => r.busy).length, cups: cups.size, players: [...rooms.values(), ...cups.values()].reduce((n, r) => n + r.online.length, 0), load: +load.toFixed(3), mb: Math.round(process.memoryUsage().rss / 1e6)}));
});
const wss = new WebSocketServer({server, maxPayload: 4096, perMessageDeflate: false, verifyClient: ({origin}) => allowed(origin)});

const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ';
function newCode() { let code; do code = Array.from({length: 4}, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''); while (rooms.has(code) || cups.has(code)); return code; }
function newRoom(pub) { if (all().length >= MAX_ROOMS) return null; const r = new Room(newCode(), pub); rooms.set(r.code, r); return r; }
function newCup() { if (cups.size >= MAX_CUPS) return null; const c = new Cup(newCode()); cups.set(c.code, c); return c; }
wss.on('connection', ws => {
  let p = null, room = null, cup = null, me = null, quota = 60, tries = 0; ws.alive = true;
  const send = m => { if (ws.readyState !== 1) return; if (ws.bufferedAmount > 400000) { ws.terminate(); return; } ws.send(Buffer.isBuffer(m) ? m : JSON.stringify(m)); };
  const no = why => send({t: 'no', why});
  const enter = (r, name) => { if (p) return; if (!r) return no('full'); const q = r.join(cleanName(name), crypto.randomBytes(12).toString('hex'), send); if (!q) return no('roomfull');
    p = q; room = r; send(r.info({t: 'joined', you: p.slot, name: p.name, token: p.token})); };
  const enterCup = (c, name) => { if (!c || cupPeople() >= MAX_ROOMS * 4) return no(c && c.people.length ? 'cupfull' : 'full'); const q = c.join(cleanName(name), crypto.randomBytes(12).toString('hex'), send); if (!q) return no('cupbusy');
    cup = c; me = q; send({t: 'joined', cup: true, name: q.name, token: q.token}); send(c.info(q, true)); };
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.quota = () => { quota = Math.min(90, quota + 45); };   // messages a second, refilled below
  ws.on('message', (data, bin) => {
    if (quota-- <= 0) { if (quota < -300) ws.terminate(); return; }
    if (bin) { if (me) { if (me.send === send && me.room) me.room.move(me.seat, data); } else if (p && p.send === send) room.move(p, data); return; }
    let m; try { m = JSON.parse(data); } catch (e) { return; } if (!m || typeof m !== 'object') return;
    if (m.t === 'ping') return send({t: 'pong', n: +m.n || 0});
    if (m.t === 'hello') { if (m.proto !== PROTO) no('version'); return; }
    if (me) {
      if (me.send !== send) return; const host = cup.host === me;
      if (m.t === 'start') { if (host) cup.start(); } else if (m.t === 'again') { if (host) cup.again(); }
      else if (m.t === 'ready') { if (me.room) me.room.ready(me.seat); } else if (m.t === 'bonus') { if (cup.playing(me)) me.room.bonus(me.seat, m.m); }
      else if (m.t === 'leave') { const c = me; me = null; cup.leave(c); cup = null; }
      return;
    }
    if (!p) {
      if (m.t === 'create') enter(newRoom(false), m.name);
      else if (m.t === 'cup') enterCup(newCup(), m.name);
      else if (m.t === 'quick') enter([...rooms.values()].find(r => r.pub && !r.full && !r.busy) || newRoom(true), m.name);
      else if (m.t === 'join' || m.t === 'resume') {
        if (++tries > 12) return ws.terminate();   // guessing room codes
        const code = String(m.code || '').toUpperCase(), c = cups.get(code);
        if (c) { if (m.t === 'join') return m.cups ? enterCup(c, m.name) : no('version'); const q = c.people.find(h => h.token === m.token && !h.gone); if (!q) return no('noroom'); cup = c; me = q; c.resume(q, send, !!m.need, +m.round || 0); return; }
        const r = rooms.get(code); if (!r) return no('noroom');
        if (m.t === 'resume') { const q = r.humans.find(h => h.token === m.token); if (!q) return no('noroom'); p = q; room = r; r.resume(q, send, !!m.need); }
        else if (r.busy) no('playing'); else enter(r, m.name);
      }
      return;
    }
    if (p.send !== send) return;   // this seat has moved on to a newer connection
    if (m.t === 'start') { if (!room.pub && room.host === p.slot) room.begin(); }
    else if (m.t === 'ready') room.ready(p);
    else if (m.t === 'bonus') room.bonus(p, m.m);
    else if (m.t === 'leave') { const r = room; room = null; const q = p; p = null; r.leave(q); }
  });
  ws.on('close', () => { if (me) { if (me.send === send) cup.drop(me); return; } if (p && p.send === send) { if (room.busy) room.drop(p); else room.leave(p); } });
});

let last = performance.now();
const loop = setInterval(() => {
  const now = performance.now(), dt = Math.min(.25, (now - last) / 1000); last = now;
  for (const [code, r] of rooms) { try { r.tick(dt); } catch (e) { console.error('room', code, e); r.all({t: 'no', why: 'crash'}); rooms.delete(code); continue; } if (!r.humans.length || r.empty > 25) rooms.delete(code); }
  for (const [code, c] of cups) { try { c.tick(dt); } catch (e) { console.error('cup', code, e); c.all({t: 'no', why: 'crash'}); cups.delete(code); continue; } if (c.over) { c.all({t: 'no', why: 'cupidle'}); cups.delete(code); } }
  busyMs += performance.now() - now;
}, 1000 / HZ);
const second = setInterval(() => { for (const ws of wss.clients) ws.quota && ws.quota(); const t = Date.now(); load = load * .8 + busyMs / Math.max(1, t - busyAt) * .2; busyMs = 0; busyAt = t; }, 1000);
const beat = setInterval(() => { for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); } }, 15000);
function stop() { clearInterval(loop); clearInterval(second); clearInterval(beat); for (const r of [...rooms.values(), ...cups.values()]) r.all({t: 'no', why: 'restart'}); for (const ws of wss.clients) ws.close(1012); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 2000).unref(); }
process.on('SIGTERM', stop); process.on('SIGINT', stop);
const stock = loadStock(); server.listen(PORT, () => console.log(`Cache Lăn server: cổng ${PORT}, ${stock} thành phố dựng sẵn, tối đa ${MAX_ROOMS} phòng`));
