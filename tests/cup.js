/* A whole knockout cup without a network: node tests/cup.js */
process.env.MP_DUR = process.env.MP_DUR || '12';
const {Cup} = require('../server/cup.js'), {HZ} = require('../server/room.js');
let bad = 0; const check = (name, ok, info = '') => { console.log((ok ? 'PASS ' : 'FAIL ') + name, info); if (!ok) bad++; };
const add = (c, n) => Array.from({length: n}, (_, i) => { const log = [], f = m => log.push(m); const q = c.join('P' + i, 'tok' + i, f); q.log = log; return q; });
const run = (c, until, max = 400) => { for (let k = 0; k < max * HZ && !until(); k++) { c.tick(1 / HZ); for (const q of c.people) if (c.playing(q) && q.seat.ball && q.send) { q.seat.ready = true; q.seat.ball.seen = c.state === 'play' ? q.room.clock : 0; } } return until(); };
function play(n) {   // sizes are handed out at random just before the end of each round; returns what each round looked like
  const c = new Cup('CUPS'), P = add(c, n), rounds = []; c.start(); let r = 0;
  while (c.state !== 'done') {
    run(c, () => c.rooms.length && c.rooms.every(q => q.state === 'play')); const went = c.live.slice(), sizes = c.rooms.map(q => q.humans.length), ends = c.rooms.map(q => q.left);
    P.forEach(q => { if (q.room) q.seat.ball.r = .5 + Math.random(); }); const best = c.rooms.map(q => q.humans.slice().sort((a, b) => b.ball.r - a.ball.r).map(s => P.find(x => x.seat === s)));
    c.rooms.forEach(q => { q.steer = () => {}; q.meet = () => {}; q.seats.forEach(s => { if (s.bot) s.ball.r = 9; }); });
    run(c, () => c.state !== 'play'); rounds.push({went: went.length, sizes, sync: new Set(ends.map(e => e.toFixed(3))).size === 1, right: c.final || best.every(b => b.slice(0, 2).every(q => !q.out) && b.slice(2).every(q => q.out))});
    if (c.state === 'break') run(c, () => c.state !== 'break'); if (++r > 9) break;
  }
  return {c, P, rounds};
}
for (const n of [2, 4, 5, 6, 9, 13, 50, 56]) {
  const {c, P, rounds} = play(n), ranks = P.map(q => q.out && q.out.rank).sort((a, b) => a - b);
  check(`${n} people: one champion, every place given once`, c.state === 'done' && ranks.every((x, i) => x === i + 1) && c.top.length === Math.min(4, n), rounds.map(r => r.went).join(' > ') + ' > 1');
  check(`${n} people: fair rooms, top two people go on, all in step`, rounds.every(r => r.right && r.sync && Math.max(...r.sizes) <= 4 && Math.max(...r.sizes) - Math.min(...r.sizes) <= 1));
}
{ const c = new Cup('CUPS'), [a] = add(c, 1); check('one person cannot start', !c.start() && c.state === 'lobby'); add(c, 8); c.start(); check('no joining once it runs', c.join('late', 'x', () => {}) === null);
  run(c, () => c.rooms.every(q => q.state === 'play')); const b = c.people.find(q => q !== a && q.room !== a.room); c.leave(b); check('somebody leaves: a bot takes the ball', b.room.seats.filter(s => s.bot).length === 2);
  c.drop(a); check('the host drops: another one is host', c.host !== a); run(c, () => false, 5); const log = []; c.resume(a, m => log.push(m), false, 1); check('back within 20 s: plays on', c.playing(a) && log.some(m => m.t === 'start' && m.again) && log[0].t === 'cup');
  run(c, () => c.state === 'break'); check('the one who left is out, behind the others', b.out && b.out.rank === 9, b.out); const d = c.live[0]; c.drop(d); run(c, () => false, .5); run(c, () => c.rooms.length && c.rooms.every(q => q.state === 'deal'));
  const l2 = []; c.resume(d, m => l2.push(m), false, 1); check('back in the next round: gets the new city', l2.some(m => m.t === 'start' && !m.again) && l2.filter(Buffer.isBuffer).length === 2); run(c, () => c.state === 'done'); check('it still ends', c.top[0].rank === 1 && c.people.every(q => q.out || q.gone)); }
{ const c = new Cup('CUPS'), P = add(c, 6); c.start(); run(c, () => c.rooms.every(q => q.state === 'play')); P.forEach(q => c.drop(q)); run(c, () => c.over, 120); check('everybody gone: cleaned up', c.over, c.state); }
{ const c = new Cup('CUPS'), P = add(c, 6); c.start(); run(c, () => c.state === 'break'); P.forEach(q => { if (!q.out && c.live.length > 1) c.leave(q); }); run(c, () => c.state === 'done'); check('only one left: champion without a match', c.top[0].rank === 1 && c.top[0].name === P.find(q => !q.gone && q.out.rank === 1).name);
  c.again(); check('another cup with the same people', c.state === 'lobby' && c.people.every(q => !q.out) && c.start()); }
{ const c = new Cup('CUPS'); add(c, 8); c.start(); run(c, () => c.rooms.every(q => q.state === 'play')); const err = console.error; console.error = () => {}; c.rooms[0].drive = () => { throw new Error('test'); }; run(c, () => c.state !== 'play'); console.error = err; check('a room that breaks does not stop the cup', c.state === 'break' && c.live.length === 4); }
console.log(bad ? '\nFAILED' : '\nall passed'); process.exit(bad ? 1 : 0);
