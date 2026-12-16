'use strict';
/* A city as bytes: planned once here, then sent to every phone in the room, so everyone rolls through the same one.
   (A seed alone is not enough: Safari and Chrome round sin/cos and sort differently, so they would plan different cities.)
   Layout: u32 length of the JSON head, the head, then 7 bytes a thing: kind u8, x i16, z i16 (1/500), turn u8, scale u8 (1/100).
   Things that stand still come first, then people and animals, then traffic. src/mp.js reads the same layout. */
const fs = require('fs'), path = require('path'), sim = require('../src/sim.js');
const KIND_LIST = require('./kinds.json'); KIND_LIST.forEach(k => { sim.KINDS[k.id] = k; });
const IDX = new Map(KIND_LIST.map((k, i) => [k.id, i])), TAU = Math.PI * 2, FILE = path.join(__dirname, 'cities.bin');

function makeCity() {
  const c = sim.cityPlan(true), rank = p => !p[5] ? 0 : p[5].t === 'walk' ? 1 : 2;   // (the light city: fewer bits and bobs, so it runs on every phone)
  const kept = c.kept.slice().sort((a, b) => rank(a) - rank(b)), n = [0, 1, 2].map(r => kept.filter(p => rank(p) === r).length);
  const zones = [...new Set(c.lay.zone)], cars = kept.filter(p => rank(p) === 2).map(({5: m}) => ({cell: m.cell, from: m.from, u: +m.u.toFixed(3), sp: +m.sp.toFixed(2)}));
  const head = Buffer.from(JSON.stringify({n, road: Array.from(c.lay.road).join(''), zones, zone: c.lay.zone.map(z => String.fromCharCode(97 + zones.indexOf(z))).join(''),
    blocks: c.lay.blocks, M0: c.lay.M0, start: c.start, startCell: c.startCell, ponds: c.ponds, plazas: c.plazas, primaryCells: c.primaryCells, cars}));
  const buf = Buffer.alloc(4 + head.length + kept.length * 7); buf.writeUInt32LE(head.length, 0); head.copy(buf, 4);
  kept.forEach((p, i) => { const o = 4 + head.length + i * 7; buf[o] = IDX.get(p[0]); buf.writeInt16LE(Math.round(p[1] * 500), o + 1); buf.writeInt16LE(Math.round(p[2] * 500), o + 3);
    buf[o + 5] = Math.round((p[3] / TAU % 1 + 1) % 1 * 256) & 255; buf[o + 6] = Math.round(p[4] * 100); });
  return buf;
}
function readCity(buf) {
  const len = buf.readUInt32LE(0), head = JSON.parse(buf.toString('utf8', 4, 4 + len)), N = head.n[0] + head.n[1] + head.n[2];
  const c = {head, N, road: Uint8Array.from(head.road, Number), x: new Float32Array(N), z: new Float32Array(N), s: new Float32Array(N), kind: new Uint8Array(N), alive: new Uint8Array(N).fill(1)};
  for (let i = 0; i < N; i++) { const o = 4 + len + i * 7; c.kind[i] = buf[o]; c.x[i] = buf.readInt16LE(o + 1) / 500; c.z[i] = buf.readInt16LE(o + 3) / 500; c.s[i] = KIND_LIST[c.kind[i]].s * buf[o + 6] / 100; }
  return c;
}
// planning a city blocks the server for a while on a small instance, so a stock of them is made when it is built
let stock = null;
function loadStock() {
  stock = []; try { const f = fs.readFileSync(FILE); for (let o = 0; o < f.length;) { const n = f.readUInt32LE(o); stock.push(f.subarray(o + 4, o + 4 + n)); o += 4 + n; } } catch (e) { if (e.code !== 'ENOENT') throw e; }
  return stock.length;
}
const getCity = () => { if (!stock) loadStock(); return stock.length ? stock[Math.random() * stock.length | 0] : makeCity(); };
if (require.main === module) {
  const n = +process.argv[2] || 60, out = []; for (let i = 0; i < n; i++) { const c = makeCity(), l = Buffer.alloc(4); l.writeUInt32LE(c.length, 0); out.push(l, c); }
  fs.writeFileSync(FILE, Buffer.concat(out)); console.log(n, 'cities,', Math.round(Buffer.concat(out).length / 1024), 'KB');
}
module.exports = {KIND_LIST, makeCity, readCity, getCity, loadStock};
