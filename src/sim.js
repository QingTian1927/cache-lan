'use strict';
/* ============================================================================================
   The part of the game with no 3D and no page in it: tuning, the city plan, traffic, growth.
   The browser gets it inlined before game.js (tools/build.py); the multiplayer server loads the same
   file in Node (server/). Keep THREE, document and window out of here.
   ============================================================================================ */
const KINDS = {};   // id -> {id, label, cat, s, h, landmark}: filled by game.js, or from server/kinds.json on the server
const R0 = .3;                  // starting radius (1 world unit = 2.5 m, so the ball starts 1,5 m across)
const EAT = .8;                 // you can swallow anything whose footprint radius is at most EAT x your radius
let GROW = .34;              // r² += GROW · s²  (area-like growth: feels fast early, still rewarding late)
const M_PER_R = 5;              // diameter in metres = r · 5

const S = 4, NC = 30, L = NC * S, H = L / 2, EDGE = H;   // the ball stays on the city
const FOLK = ['personP', 'personB', 'personY', 'personG', 'personR', 'personNon', 'personOld', 'girlY', 'girlB', 'girlAoDai', 'grandma', 'girlY', 'girlB'];
const MEMES = ['memeUncle', 'memeDino', 'memeBanana', 'memeSelfie', 'memeGym', 'memeDeadline', 'memeDab', 'memeMilkTea', 'memeTiktok', 'memeSleepy', 'memeShopping'];
const PETS = ['cat', 'dog', 'cat', 'dog', 'dogBlack', 'dogSpot', 'dogCorgi', 'catBlack', 'catGrey', 'catLoaf', 'catBox'];

const ASW = 2.6, SWW = 3.5, KBW = 3.72;                  // asphalt, sidewalk and kerb widths of a street
const cellX = c => -H + (c + .5) * S;                    // centre of a cell column / row

const CS = 4, hkey = (ix, iz) => (ix + 200) * 1000 + (iz + 200);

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

/* --- planning a city: streets, then what stands where. Returns plain data, no 3D --- */
// kept: [kindId, x, z, ry, scale, mover] for every thing in the city
function cityPlan(lite) {
  const lay = genLayout(), city = {lay, start: null};
  const {road, zone, M0} = lay, isRoad = (r, c) => inG(r, c) && road[cid(r, c)] === 1;
  const plan = [];               // [kindId, x, z, ry, scale, mover]
  const put = (id, x, z, ry = rnd(0, Math.PI * 2), sc = rnd(.92, 1.08), mov = null) => plan.push([id, x, z, ry, sc, mov]);
  const small = ['cup', 'cone', 'coin', 'flowerP', 'banhmi', 'can', 'duck', 'cup', 'coin', 'coffee', 'cupT', 'phone', 'gift', 'stool', 'lantern', 'ball'];
  const sprinkle = (x0, z0, w, d, n, list = small) => { n = Math.round(n * (lite ? .6 : .85)); for (let k = 0; k < n; k++) put(pick(list), x0 + rnd(.3, w - .3), z0 + rnd(.3, d - .3)); };
  const people = (x0, z0, w, d, n) => { if (lite && Math.random() < .4) n = Math.max(0, n - 1); for (let k = 0; k < n; k++) put(Math.random() < .16 ? pick(MEMES) : pick(FOLK), x0 + rnd(.5, w - .5), z0 + rnd(.5, d - .5), rnd(0, 6.3), rnd(.92, 1.06), {t: 'walk', x0, z0, w, d}); };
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
      if (pond) { city.ponds.push([x, z]); const ship = Math.random() < .3; if (ship) put('theseus', x, z, rnd(-.3, .3) + (Math.random() < .5 ? Math.PI : 0), 1);   // (the Ship of Theseus floats on a pond, now and then)
        for (let k = 0; k < (ship ? 2 : 3); k++) put('duck', x + rnd(-.8, .8), z + (ship ? pick([-.65, .65]) : rnd(-.6, .6))); put('bench', x + 1.4, z - 1.3, 0); }
      else {
        if (i !== city.startCell) for (let k = 0; k < 2; k++) put(pick(['tree', 'tree', 'pine', 'bush', 'pine2']), x0 + rnd(.6, S - .6), z0 + rnd(.6, S - .6));
        if (Math.random() < .5) put('bench', x + rnd(-1, 1), z + rnd(-1, 1));
        sprinkle(x0, z0, S, S, 5, [...small, 'flowerP', 'flowerY', 'duck']); people(x0, z0, S, S, Math.random() < .6 ? 1 : 0);
        if (Math.random() < .4) { if (Math.random() < .45) pet(x + rnd(-1, 1), z + rnd(-1, 1)); else put(pick(['bike', 'scooter', 'bench', 'kumquat', 'ball']), x + rnd(-1, 1), z + rnd(-1, 1)); }
        if (Math.random() < .1) flock(x0, z0, null, pick(['rabbit', 'pigeon', 'chick']), 2 + (Math.random() < .5));
        if (Math.random() < .045) put('catQ', x + rnd(-1, 1), z + rnd(-1, 1));
        if (Math.random() < .045) put('klein', x + rnd(-1.2, 1.2), z + rnd(-1.2, 1.2));   // (Klein's bottle: as rare as the cat)
        if (Math.random() < .045) put('mobius', x + rnd(-1, 1), z + rnd(-1, 1));   // (and a Möbius strip)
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
  city.kept = kept; return city;
}

/* traffic on the street cells: each car crosses a cell from the edge it came in by to the edge it leaves by,
   along a curve through the cell centre (so it turns smoothly), keeping to the right-hand lane */
function nextCell(cell, from, road) {
  const nb = N4(cell).filter(j => road[j]), opts = nb.filter(j => j !== from);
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

const growK = e => GROW * Math.min(1, Math.pow(Math.max(1, e.rT), -.6));

// what happens when a rival and you touch, by how big it is next to you

// multiplayer only: what somebody well behind the leader (`top`) swallows counts for more, up to 60 % at 2.5x smaller
const catchUp = (r, top) => 1 + .6 * Math.min(1, Math.max(0, (top / r - 1.25) / 1.25));
const BITE_Q = 1.25, SWALLOW_Q = 1.6, GRACE = 10;   // no swallowing in the first 10 seconds

if (typeof module !== 'undefined') module.exports = {KINDS, R0, EAT, GROW, M_PER_R, S, NC, L, H, EDGE, CS, hkey, cellX, rnd, pick, cid, inG, N4, genLayout, cityPlan, nextCell, placeCar, growK, catchUp, BITE_Q, SWALLOW_Q, GRACE};
