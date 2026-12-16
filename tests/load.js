/* Load test: n pretend phones (default 52) in rooms of 4, each rolling about and swallowing things for a while.
   (for the real server also set ORIGIN=https://cache-lan.onrender.com)
   MAX_ROOMS=20 ALLOW_ORIGINS=dev node server/index.js &   then   node tests/load.js [phones] [seconds] [ws://host:port] */
const WS = require('../server/node_modules/ws'), sim = require('../src/sim.js'), {readCity} = require('../server/city.js');
const CUP = process.argv[2] === 'cup' && process.argv.splice(2, 1);   // node tests/load.js cup [people] [url]: one whole knockout cup (set MP_DUR on the server to make it short)
const N = +process.argv[2] || 52, SEC = +process.argv[3] || 40, URL = process.argv[CUP ? 3 : 4] || 'ws://localhost:8787'; let got = 0, msgs = 0, late = [], playing = 0, errs = {};
function phone(hello, onCode) {
  const ws = new WS(URL, {origin: process.env.ORIGIN || 'http://localhost'}), s = {}; ws.binaryType = 'nodebuffer'; ws.on('error', e => { errs[e.message] = (errs[e.message] || 0) + 1; }); ws.on('open', () => ws.send(JSON.stringify(hello)));
  ws.on('message', (d, bin) => { got += d.length; msgs++;
    if (!bin) { const m = JSON.parse(d); if (m.t === 'no') errs[m.why] = (errs[m.why] || 0) + 1; if (m.t === 'joined' && !m.cup) onCode && onCode(m.code, ws); if (m.t === 'cup') onCode && onCode(m, ws); if (m.t === 'start') { s.b = m.balls[m.you]; s.next = true; } if (m.t === 'spawn' && m.s === m.you) s.b = m; if (m.t === 'go') { playing++; s.at = 0; clearInterval(s.iv); s.iv = setInterval(() => roll(ws, s), 66); } if (m.t === 'end') clearInterval(s.iv); return; }
    if (s.next) { s.next = false; s.c = readCity(d); ws.send('{"t":"ready"}'); return; } if (d[0] === 2) { const n = performance.now(); if (s.at) late.push(n - s.at); s.at = n; } });
  return ws;
}
function roll(ws, s) { const b = s.b, c = s.c, m = Buffer.alloc(14); let id = -1, bd = 1e9; for (let i = 0; i < c.head.n[0]; i++) if (c.alive[i] && c.s[i] < .2) { const d = Math.hypot(c.x[i] - b.x, c.z[i] - b.z); if (d < bd) { bd = d; id = i; } } if (id < 0) return; const k = Math.min(1, .18 / bd); b.x += (c.x[id] - b.x) * k; b.z += (c.z[id] - b.z) * k; m[0] = 1; m[1] = b.life; m.writeInt16LE(Math.round(b.x * 500), 3); m.writeInt16LE(Math.round(b.z * 500), 5); if (bd < .4) { c.alive[id] = 0; m[9] = 1; m.writeUInt16LE(id, 10); } if (ws.readyState === 1) ws.send(m.subarray(0, m[9] ? 12 : 11)); }
if (CUP) {
  let host, code, t0, last = ''; const champs = new Set(), ranks = []; const seen = who => m => { if (m.state === 'done' && !who.done) { who.done = true; ranks.push(m.out.rank); champs.add(m.top[0].name); if (ranks.length === N) end(); } };
  const end = async () => { late.sort((a, b) => a - b); const h = await (await fetch(URL.replace('ws', 'http') + '/health')).json(); console.log({people: N, minutes: +((performance.now() - t0) / 60000).toFixed(1), champion: [...champs], places: ranks.sort((a, b) => a - b).every((r, i) => r === i + 1) ? 'each once' : ranks.join(), gapMs: {median: Math.round(late[late.length >> 1]), p99: Math.round(late[late.length * .99 | 0]), max: Math.round(late[late.length - 1])}, megabytes: +(got / 1e6).toFixed(1), server: h, errs}); process.exit(0); };
  const a = {}, sa = seen(a); host = phone({t: 'cup', name: 'Host'}, (m, ws) => { sa(m); const line = `${m.state} ${m.round}: ${m.live}`; if (line !== last && m.state !== 'lobby') console.log(last = line);
    if (!code) { code = m.code; for (let i = 1; i < N; i++) setTimeout(() => { const s = {}, f = seen(s); phone({t: 'join', code, cups: 1, name: 'N' + i}, f); }, i * 40); } else if (m.state === 'lobby' && m.n === N && !t0) { t0 = performance.now(); ws.send('{"t":"start"}'); } });
  setTimeout(() => { console.log('not finished', ranks.length, errs); process.exit(1); }, 1.5e6);
} else for (let r = 0; r < N / 4; r++) setTimeout(() => phone({t: 'create', name: 'A' + r}, (code, host) => { for (let k = 1; k < 4; k++) phone({t: 'join', code, name: 'B' + k}); setTimeout(() => host.send('{"t":"start"}'), 1500); }), r * 60);
if (!CUP) setTimeout(() => { got = msgs = 0; late = []; const t0 = performance.now(); setTimeout(async () => { const t = (performance.now() - t0) / 1000, h = await (await fetch(URL.replace('ws', 'http') + '/health')).json(); late.sort((a, b) => a - b);
  console.log({phones: N, playing, kbPerPhonePerSecond: +(got / 1024 / t / playing).toFixed(2), gapMs: {median: Math.round(late[late.length >> 1]), p99: Math.round(late[late.length * .99 | 0]), max: Math.round(late[late.length - 1])}, server: h, errs}); process.exit(0); }, SEC * 1000); }, 11000);
