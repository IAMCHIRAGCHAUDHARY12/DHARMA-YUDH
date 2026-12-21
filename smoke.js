'use strict';
// Protocol smoke test: run with `npm test`. Starts the server on a random port.
process.env.RECONNECT_GRACE_MS = '700';
const WebSocket = require('ws');
const assert = require('assert');
const srv = require('../server.js');
let n = 0; const ok = (m) => console.log('  ok ' + (++n) + ' - ' + m);
function client(port) {
  return new Promise((res, rej) => {
    const ws = new WebSocket('ws://localhost:' + port); const q = []; let w = null;
    ws.on('message', d => { const m = JSON.parse(d); if (w && w.f(m)) { const x = w; w = null; clearTimeout(x.t); x.r(m); } else q.push(m); });
    ws.on('open', () => res({
      ws, send: o => ws.send(JSON.stringify(o)),
      next(f, ms = 1500) {
        const i = q.findIndex(f); if (i >= 0) return Promise.resolve(q.splice(i, 1)[0]);
        return new Promise((r, j) => { w = { f, r, t: setTimeout(() => j(new Error('timeout waiting for message')), ms) }; });
      },
      none(f, ms = 250) { return new Promise(r => setTimeout(() => r(!q.some(f)), ms)); }
    }));
    ws.on('error', rej);
  });
}
(async () => {
  const port = await srv.start(0);
  const H = await client(port), G = await client(port);
  H.send({ t: 'create' });
  const c = await H.next(m => m.t === 'created'); assert(/^[A-Z2-9]{5}$/.test(c.code)); ok('host creates room ' + c.code);
  let r = await H.next(m => m.t === 'room'); assert(r.players[0].conn && !r.players[1]); ok('host sees waiting room');

  const X = await client(port); X.send({ t: 'join', code: 'ZZZZZ' });
  assert.strictEqual((await X.next(m => m.t === 'err')).code, 'no_room'); ok('bad code -> no_room error');
  G.send({ t: 'join', code: c.code.toLowerCase() });
  const j = await G.next(m => m.t === 'joined'); assert.strictEqual(j.me, 1); ok('guest joins (case-insensitive)');
  r = await H.next(m => m.t === 'room' && m.players[1]); assert(r.players[1].conn); ok('host is told guest joined');
  X.send({ t: 'join', code: c.code }); assert.strictEqual((await X.next(m => m.t === 'err')).code, 'room_full'); ok('third player -> room_full');

  H.send({ t: 'ready', on: true }); await H.none(m => m.t === 'start'); ok('cannot ready before picking');
  H.send({ t: 'pick', k: 'nobody' }); H.send({ t: 'pick', k: 'ram' }); G.send({ t: 'pick', k: 'ravana' });
  await H.next(m => m.t === 'room' && m.players[1].k === 'ravana'); ok('picks validated and shared');
  H.send({ t: 'ready', on: true });
  await G.next(m => m.t === 'room' && m.players[0].ready); assert(await G.none(m => m.t === 'start')); ok('one ready player does not start the match');
  G.send({ t: 'ready', on: true });
  const s1 = await H.next(m => m.t === 'start'), s2 = await G.next(m => m.t === 'start');
  assert.deepStrictEqual(s1.chars, ['ram', 'ravana']); assert.strictEqual(s1.mi, s2.mi); ok('both ready -> both get start together');

  H.send({ t: 'g', d: { n: 1, hello: 'snap' } }); assert.strictEqual((await G.next(m => m.t === 'g')).d.hello, 'snap'); ok('host -> guest relay');
  G.send({ t: 'g', d: { i: 5, e: 1 } }); assert.strictEqual((await H.next(m => m.t === 'g')).d.i, 5); ok('guest -> host relay');

  const tok = j.tok; G.ws.terminate();
  r = await H.next(m => m.t === 'room' && m.players[1] && !m.players[1].conn); ok('host is told guest disconnected');
  const G2 = await client(port); G2.send({ t: 'rejoin', code: c.code, tok: 'bad' });
  assert.strictEqual((await G2.next(m => m.t === 'err')).code, 'expired'); ok('rejoin with wrong token rejected');
  G2.send({ t: 'rejoin', code: c.code, tok });
  const rj = await G2.next(m => m.t === 'rejoined'); assert.strictEqual(rj.me, 1); assert.strictEqual(rj.phase, 'playing'); assert.deepStrictEqual(rj.chars, ['ram', 'ravana']); ok('guest rejoins mid-match with token');
  await H.next(m => m.t === 'room' && m.players[1] && m.players[1].conn); ok('host sees guest back');
  H.send({ t: 'g', d: { n: 2 } }); await G2.next(m => m.t === 'g'); ok('relay works after rejoin');

  H.send({ t: 'over' });
  r = await G2.next(m => m.t === 'room' && m.phase === 'lobby'); ok('host ends match -> lobby');
  H.send({ t: 'ready', on: true }); G2.send({ t: 'ready', on: true });
  const s3 = await G2.next(m => m.t === 'start'); assert(s3.mi > s1.mi); ok('rematch starts new match id');

  G2.ws.terminate();
  const gone = await H.next(m => m.t === 'room' && m.players[1] === null, 3000); assert.strictEqual(gone.phase, 'lobby'); ok('guest seat expires after grace; match returns to lobby');
  const H2 = await client(port); H2.send({ t: 'rejoin', code: c.code, tok: c.tok });
  const hr = await H2.next(m => m.t === 'rejoined'); assert.strictEqual(hr.me, 0); ok('host reconnect with new socket replaces old');

  const G3 = await client(port); G3.send({ t: 'join', code: c.code }); await G3.next(m => m.t === 'joined');
  H2.ws.terminate();
  const cl = await G3.next(m => m.t === 'closed', 3000); assert(/host/i.test(cl.msg)); assert.strictEqual(srv.rooms.size, 0); ok('host gone past grace -> guest told room closed');

  const H4 = await client(port); H4.send({ t: 'create' }); const c4 = await H4.next(m => m.t === 'created');
  const G4 = await client(port); G4.send({ t: 'join', code: c4.code }); await G4.next(m => m.t === 'joined');
  G4.send({ t: 'leave' }); const lr = await H4.next(m => m.t === 'room' && !m.players[1]); ok('guest leaving frees the seat at once');
  H4.send({ t: 'leave' }); await new Promise(r => setTimeout(r, 100)); assert.strictEqual(srv.rooms.size, 0); ok('host leaving deletes the room');

  const http = require('http');
  await new Promise((res, rej) => http.get('http://localhost:' + port + '/healthz', r => { assert.strictEqual(r.statusCode, 200); r.resume(); res(); }).on('error', rej)); ok('/healthz responds');
  console.log('\nALL ' + n + ' CHECKS PASSED'); await srv.stop(); process.exit(0);
})().catch(e => { console.error('\nFAILED:', e); process.exit(1); });
