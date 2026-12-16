/* A slow line for the multiplayer tests: passes TCP through with a delay each way.
   node tests/lag.js <listen port> <server port> <ms each way> [<extra random ms>] */
const net = require('net'), [from, to, ms, jit = 0] = process.argv.slice(2).map(Number);
net.createServer(a => {
  const b = net.connect(to, '127.0.0.1');
  const pipe = (x, y) => { let at = 0; x.on('data', d => { at = Math.max(at, Date.now() + ms + Math.random() * jit); setTimeout(() => y.destroyed || y.write(d), at - Date.now()); }); x.on('close', () => setTimeout(() => y.destroy(), ms)); x.on('error', () => {}); };
  pipe(a, b); pipe(b, a);
}).listen(from, () => console.log('lag ready'));
