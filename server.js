'use strict';
/*
 * Dharma Yuddh - room server.
 *
 * Responsibilities (deliberately small):
 *   1. Serve the game page (public/index.html) so both players can open one URL.
 *   2. Hold "rooms" of two players: create / join by code, fighter pick, ready flags.
 *   3. Relay opaque in-match messages between the two players. The HOST's browser runs the
 *      game simulation; the guest sends inputs and renders host snapshots. The server never
 *      simulates the game.
 *   4. Keep a room alive for a grace period when someone drops, so they can rejoin.
 *
 * Configuration (all optional, via environment variables - there are no secrets):
 *   PORT                  listen port (default 3000)
 *   ALLOWED_ORIGINS       comma-separated browser origins allowed to connect from a page
 *                         that is NOT served by this server (default: any)
 *   RECONNECT_GRACE_MS    how long a dropped player's seat is held (default 30000)
 *   MAX_ROOMS             hard cap on simultaneous rooms (default 500)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const GRACE = parseInt(process.env.RECONNECT_GRACE_MS, 10) || 30000;
const MAX_ROOMS = parseInt(process.env.MAX_ROOMS, 10) || 500;
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
const ROSTER = ['ram', 'lakshman', 'hanuman', 'angad', 'sugriva', 'vibhishan', 'garuda',
  'ravana', 'meghnad', 'kumbhakarna', 'ahiravan', 'atikaya', 'akshayakumara', 'maricha'];
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O/1/I/L
const pickFile = (name) => [path.join(__dirname, 'public', name), path.join(__dirname, name)].find(p => fs.existsSync(p)) || path.join(__dirname, 'public', name);
const GAME_FILE = pickFile('index.html'); // works whether index.html is in public/ or the repo root
const POWER_FILE = pickFile('power.js');

/* ---------- static hosting: only the game page and /healthz ---------- */
let cache = { mtime: 0, raw: null, gz: null };
function loadGame() {
  const st = fs.statSync(GAME_FILE);
  if (st.mtimeMs !== cache.mtime) {
    const raw = fs.readFileSync(GAME_FILE);
    cache = { mtime: st.mtimeMs, raw, gz: zlib.gzipSync(raw, { level: 6 }) };
  }
  return cache;
}
const httpServer = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok'); return; }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
  if (url === '/power.js') { // character power table, editable without touching the big game file
    fs.readFile(POWER_FILE, (e, d) => {
      if (e) { res.writeHead(200, { 'Content-Type': 'application/javascript' }); res.end('/* no power.js */'); return; }
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(d);
    });
    return;
  }
  if (url === '/' || url === '/index.html') {
    try {
      const g = loadGame();
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      const h = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
      if (gz) h['Content-Encoding'] = 'gzip';
      const body = gz ? g.gz : g.raw;
      h['Content-Length'] = body.length;
      res.writeHead(200, h);
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch (e) { res.writeHead(500); res.end('Game file missing'); }
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found');
});

/* ---------- rooms ---------- */
const rooms = new Map();
const now = () => Date.now();
const mkPlayer = (ws) => ({ ws, tok: crypto.randomBytes(16).toString('hex'), conn: true, k: null, ready: false, gone: null });
function genCode() {
  for (let n = 0; n < 50; n++) {
    let c = '';
    for (let i = 0; i < 5; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
    if (!rooms.has(c)) return c;
  }
  return null;
}
const send = (ws, o) => { if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(o)); } catch (e) { /* ignore */ } } };
const view = (p) => p ? { conn: p.conn, k: p.k, ready: p.ready } : null;
function roomMsg(r) { return { t: 'room', code: r.code, phase: r.phase, mi: r.mi, players: [view(r.players[0]), view(r.players[1])] }; }
function broadcast(r) { const m = roomMsg(r); r.players.forEach(p => p && p.conn && send(p.ws, m)); r.last = now(); }
function tokEq(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function closeRoom(r, msg) {
  r.players.forEach(p => { if (!p) return; clearTimeout(p.gone); if (p.ws) { send(p.ws, { t: 'closed', msg }); if (p.ws.ctx) p.ws.ctx = null; } });
  rooms.delete(r.code);
}
function detach(ws) { const c = ws.ctx; ws.ctx = null; return c; }
function removeGuest(r) {
  const g = r.players[1]; if (!g) return;
  clearTimeout(g.gone); if (g.ws && g.ws.ctx) g.ws.ctx = null;
  r.players[1] = null; r.players[0].ready = false; r.phase = 'lobby';
}
function expire(r, idx) {
  if (!rooms.has(r.code)) return;
  if (idx === 0) closeRoom(r, 'The host disconnected and did not return, so the room was closed.');
  else { removeGuest(r); broadcast(r); }
}
function leave(ws, voluntary) {
  const c = detach(ws); if (!c) return;
  const r = rooms.get(c.code); if (!r) return;
  const p = r.players[c.idx]; if (!p || p.ws !== ws) return;
  if (voluntary) {
    if (c.idx === 0) closeRoom(r, 'The host left, so the room was closed.');
    else { removeGuest(r); broadcast(r); }
  } else {
    p.conn = false; p.ws = null; p.ready = false;
    clearTimeout(p.gone); p.gone = setTimeout(() => expire(r, c.idx), GRACE);
    broadcast(r);
  }
}
const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
const err = (ws, code, msg) => send(ws, { t: 'err', code, msg });

function handle(ws, m) {
  const t = m && m.t;
  if (t === 'ping') { send(ws, { t: 'pong', c: m.c }); return; }
  if (t === 'create') {
    if (ws.ctx) leave(ws, true);
    if (rooms.size >= MAX_ROOMS) return err(ws, 'busy', 'The server is full right now. Try again in a minute.');
    const code = genCode(); if (!code) return err(ws, 'busy', 'Could not create a room. Try again.');
    const p = mkPlayer(ws);
    const r = { code, phase: 'lobby', mi: 0, players: [p, null], last: now() };
    rooms.set(code, r); ws.ctx = { code, idx: 0 };
    send(ws, { t: 'created', code, tok: p.tok, me: 0 }); broadcast(r); return;
  }
  if (t === 'join') {
    const code = normCode(m.code);
    const r = rooms.get(code);
    if (!r) return err(ws, 'no_room', 'Room "' + code + '" was not found. Check the code with your friend.');
    if (r.players[1]) return err(ws, 'room_full', 'That room already has two players.');
    if (ws.ctx) leave(ws, true);
    const p = mkPlayer(ws); r.players[1] = p; ws.ctx = { code, idx: 1 };
    send(ws, { t: 'joined', code, tok: p.tok, me: 1 }); broadcast(r); return;
  }
  if (t === 'rejoin') {
    const r = rooms.get(normCode(m.code));
    const idx = r ? r.players.findIndex(p => p && tokEq(p.tok, m.tok)) : -1;
    if (!r || idx < 0) return err(ws, 'expired', 'That room no longer exists or your seat expired.');
    const p = r.players[idx];
    if (p.ws && p.ws !== ws) { p.ws.ctx = null; try { p.ws.close(4000, 'replaced'); } catch (e) { /* ignore */ } }
    clearTimeout(p.gone); p.gone = null; p.ws = ws; p.conn = true; ws.ctx = { code: r.code, idx };
    send(ws, { t: 'rejoined', code: r.code, me: idx, phase: r.phase, mi: r.mi, chars: [r.players[0].k, r.players[1] && r.players[1].k] });
    broadcast(r); return;
  }
  const c = ws.ctx; const r = c && rooms.get(c.code); const me = r && r.players[c.idx];
  if (!r || !me) return err(ws, 'no_room', 'You are not in a room.');
  r.last = now();
  if (t === 'g') { // opaque in-match relay (inputs one way, snapshots the other)
    if (r.phase !== 'playing' || !m.d || typeof m.d !== 'object') return;
    const o = r.players[1 - c.idx]; if (o && o.conn) send(o.ws, { t: 'g', d: m.d });
    return;
  }
  if (t === 'pick') {
    if (r.phase !== 'lobby' || !ROSTER.includes(m.k)) return;
    me.k = m.k; r.players.forEach(p => p && (p.ready = false)); broadcast(r); return;
  }
  if (t === 'ready') {
    if (r.phase !== 'lobby' || !me.k || !r.players[1]) return;
    me.ready = !!m.on;
    const [a, b] = r.players;
    if (a.ready && b.ready && a.conn && b.conn) {
      r.phase = 'playing'; r.mi++; a.ready = b.ready = false;
      const s = { t: 'start', mi: r.mi, chars: [a.k, b.k] };
      send(a.ws, s); send(b.ws, s);
    }
    broadcast(r); return;
  }
  if (t === 'over') { // host reports the match finished (or aborts after a reload)
    if (c.idx !== 0 || r.phase !== 'playing') return;
    r.phase = 'lobby'; r.players.forEach(p => p && (p.ready = false)); broadcast(r); return;
  }
  if (t === 'leave') { leave(ws, true); return; }
}

const wss = new WebSocketServer({
  server: httpServer, maxPayload: 64 * 1024,
  verifyClient: (info, cb) => {
    if (!ORIGINS.length) return cb(true);
    const o = (info.origin || '').replace(/\/$/, '');
    let same = false;
    try { same = o && new URL(o).host === info.req.headers.host; } catch (e) { /* ignore */ }
    if (same || ORIGINS.includes(o)) return cb(true);
    cb(false, 403, 'Origin not allowed');
  }
});
wss.on('connection', (ws) => {
  ws.alive = true; ws.ctx = null; ws.cnt = 0;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('message', (data, isBinary) => {
    if (isBinary || ++ws.cnt > 400) { if (ws.cnt > 400) ws.close(1008, 'rate limit'); return; }
    let m; try { m = JSON.parse(data.toString()); } catch (e) { return; }
    if (m && typeof m === 'object') { try { handle(ws, m); } catch (e) { console.error('handler error', e); } }
  });
  ws.on('close', () => { leave(ws, false); });
  ws.on('error', () => { /* close follows */ });
});
const hb = setInterval(() => {
  wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; try { ws.ping(); } catch (e) { /* ignore */ } });
}, 10000);
const rate = setInterval(() => wss.clients.forEach(ws => { ws.cnt = 0; }), 1000);
const gc = setInterval(() => { const t = now(); rooms.forEach(r => { if (t - r.last > 3 * 3600 * 1000) closeRoom(r, 'The room timed out from inactivity.'); }); }, 60000);
[hb, rate, gc].forEach(i => i.unref && i.unref());

function start(port) {
  return new Promise((resolve) => httpServer.listen(port, () => resolve(httpServer.address().port)));
}
function stop() { clearInterval(hb); clearInterval(rate); clearInterval(gc); wss.clients.forEach(c => c.terminate()); return new Promise(r => httpServer.close(r)); }
module.exports = { start, stop, rooms };
if (require.main === module) {
  start(PORT).then(p => {
    console.log('Dharma Yuddh server listening on port ' + p + ' (reconnect grace ' + GRACE + ' ms)');
    process.on('SIGTERM', () => { stop().then(() => process.exit(0)); });
  });
}
