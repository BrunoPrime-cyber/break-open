'use strict';
// Rooms for the version where everyone plays at the same time (public/new). Everything lives in memory: a restart of the server ends its matches.
const crypto = require('node:crypto');
const Rush = require('../public/new/engine.js');
const COLORS = ['#1F55A5', '#C2402A', '#E3AE2B', '#B77BB0', '#2F7D5B'], BOTS = ['Dunmore', 'Verra', 'Ilse', 'Corvin', 'Maren'], LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
class No extends Error { constructor(text, status = 400) { super(text); this.status = status; } }
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');

function createRush(map, opt = {}) {
  const set = { grace: 1200, awayMs: 20e3, emptyMs: 10 * 60e3, reveal: 1, ...opt }, rooms = new Map(), hits = new Map();
  const limit = (key, max, ms) => { const now = Date.now(), h = hits.get(key); if (!h || h.until < now) { hits.set(key, { n: 1, until: now + ms }); return; } if (++h.n > max) throw new No('Too fast. Wait a moment.', 429); };
  const clock = setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (h.until < now) hits.delete(k);
    for (const r of rooms.values()) { const live = r.seats.some((s) => s.line); if (live) r.empty = 0; else if (!r.empty) r.empty = now; else if (now - r.empty > set.emptyMs) drop(r); for (const s of r.seats) if (s.line) s.line.write(': \n'); } }, 15e3); clock.unref();
  const drop = (r) => { clearTimeout(r.timer); for (const s of r.seats) if (s.line) s.line.end(); rooms.delete(r.code); };
  const name = (x) => String(x == null ? '' : x).normalize('NFC').replace(/[\p{C}<>&"'`]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 14);
  const humans = (r) => r.seats.filter((s) => s.hash), play = (r) => r.status === 'play';

  function view(r, seat) {
    const g = r.game; return { room: { code: r.code, status: r.status, set: r.set, host: r.seats[0] && r.host === seat.id, seats: r.seats.map((s) => ({ name: s.name, color: s.color, bot: !s.hash, on: !s.hash || !!s.line, ready: !!s.ready, me: s === seat, host: s.id === r.host })) },
      me: g && seat.p != null ? seat.p : null, game: g ? { no: r.no, seq: r.seq, state: g, stages: r.stages, msLeft: play(r) ? Math.max(0, r.ends - Date.now()) : 0, planMs: r.set.secs * 1000, plan: seat.plan || null, ready: r.seats.filter((s) => s.p != null).map((s) => !!s.ready || !s.hash) } : null };
  }
  const tell = (r, only) => { for (const s of r.seats) if (s.line && (!only || s === only)) s.line.write(`data: ${JSON.stringify(view(r, s))}\n\n`); };
  const soft = (r) => { if (!r.soft) r.soft = setTimeout(() => { r.soft = null; const m = JSON.stringify({ tick: r.seats.filter((s) => s.p != null).map((s) => !!s.ready || !s.hash), seq: r.seq }); for (const s of r.seats) if (s.line) s.line.write(`data: ${m}\n\n`); }, 80); };

  function start(r) {
    r.seats = r.seats.filter((s) => s.hash); const used = new Set(r.seats.map((s) => s.name)); let k = 0;
    while (r.seats.length < r.set.seats) { while (used.has(BOTS[k])) k++; r.seats.push({ id: crypto.randomUUID(), name: BOTS[k++], hash: null, color: COLORS.find((c) => !r.seats.some((s) => s.color === c)) }); }
    r.seats.forEach((s, p) => { s.p = p; s.plan = null; s.ready = false; s.left = false; });
    r.no = (r.no || 0) + 1; r.seq = (r.seq || 0) + 1; r.stages = null; r.status = 'play'; r.rng = Rush.rng(crypto.randomUUID());
    r.game = Rush.newGame({ map, seed: crypto.randomUUID(), players: r.seats.map((s) => ({ name: s.name, color: s.color, bot: !s.hash })) }); again(r, 0); tell(r);
  }
  const again = (r, extra) => { clearTimeout(r.timer); const ms = r.set.secs * 1000 + extra; r.ends = Date.now() + ms; r.timer = setTimeout(() => turn(r), ms + set.grace); };
  function turn(r) {
    if (!play(r)) return; clearTimeout(r.timer); const now = Date.now();
    const plans = r.seats.map((s, p) => (!s.hash || (!s.plan && !s.line && now - (s.gone || 0) > set.awayMs) ? Rush.bot(r.game, p, r.set.level, r.rng, map) : s.plan || { buys: [], orders: [] }));
    const o = Rush.resolve(r.game, plans, map); r.game = o.state; r.stages = o.stages; r.seq++; for (const s of r.seats) { s.plan = null; s.ready = false; }
    if (r.game.over) r.status = 'over'; else again(r, Math.max(...r.seats.map((s, p) => (s.hash ? Rush.time(o.stages, p) : 0))) * set.reveal);
    tell(r);
  }
  const maybe = (r) => { const l = humans(r).filter((s) => s.line && r.game.players[s.p].alive); if (play(r) && l.length && l.every((s) => s.ready)) turn(r); };
  function leave(r, s) { if (s.line) s.line.end(); s.line = null; if (play(r)) { s.hash = null; s.ready = false; s.plan = null; r.game.players[s.p].bot = true; } else r.seats.splice(r.seats.indexOf(s), 1);
    const h = humans(r); if (!h.length) return drop(r); if (!h.some((x) => x.id === r.host)) r.host = h[0].id; tell(r); if (play(r)) maybe(r); }

  async function body(req) { let s = ''; for await (const c of req) { s += c; if (s.length > 20e3) throw new No('Too long', 413); } try { const b = JSON.parse(s || '{}'); return b && typeof b === 'object' ? b : {}; } catch (e) { throw new No('Not understood'); } }
  async function api(req, res, route, url) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), key = /^Bearer ([0-9a-f]{32,64})$/.exec(req.headers.authorization || ''); if (!key) throw new No('Not understood', 401);
    const hash = sha(key[1]), ok = (x) => { const t = JSON.stringify(x || { ok: true }); res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(t); };
    const find = (code) => { const r = rooms.get(String(code || '').toUpperCase()); if (!r) { limit(`code ${ip}`, 30, 60e3); throw new No('No room with this code. Check it, or create a new room.', 404); } return r; }, seatOf = (r) => { const s = r.seats.find((x) => x.hash === hash); if (!s) throw new No('You are not in this room.', 403); return s; };
    if (route === 'stream' && req.method === 'GET') {
      const r = find(url.searchParams.get('code')), s = seatOf(r); limit(`line ${s.id}`, 20, 10e3); if (s.line) s.line.end(); res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' }); s.line = res;
      res.on('close', () => { if (s.line === res) { s.line = null; s.gone = Date.now(); tell(r); if (play(r)) maybe(r); } }); return tell(r);
    }
    if (req.method !== 'POST') throw new No('Not understood', 404); const b = await body(req);
    if (route === 'create') { limit(`new ${ip}`, 20, 600e3); if (rooms.size >= 300) throw new No('The server is full. Try again later.', 503); let code; do code = Array.from({ length: 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join(''); while (rooms.has(code));
      const s = { id: crypto.randomUUID(), name: name(b.name) || 'Host', hash, color: COLORS[0] }; rooms.set(code, { code, status: 'lobby', set: { seats: 4, level: 'easy', secs: 45 }, host: s.id, seats: [s], empty: 0 }); return ok({ code }); }
    const r = find(b.code);
    if (route === 'join') { let s = r.seats.find((x) => x.hash === hash); if (!s) { if (r.status !== 'lobby') throw new No('This match has already started.', 409); if (r.seats.length >= 5) throw new No('This room is full.', 409); let n = name(b.name) || 'Player', k = 2; const n0 = n; while (r.seats.some((x) => x.name === n)) n = `${n0} ${k++}`; s = { id: crypto.randomUUID(), name: n, hash, color: COLORS.find((c) => !r.seats.some((x) => x.color === c)) }; r.seats.push(s); r.set.seats = Math.max(r.set.seats, r.seats.length); tell(r); } return ok({ code: r.code }); }
    const s = seatOf(r); limit(`seat ${s.id}`, 120, 10e3); const host = () => { if (s.id !== r.host) throw new No('Only the host can do this.', 403); };
    if (route === 'plan') { if (!play(r) || b.seq !== r.seq) return ok({ late: true }); s.plan = Rush.clean(r.game, s.p, b.plan, map); const was = !!s.ready; s.ready = !!b.ready; ok(); if (was !== s.ready) { soft(r); maybe(r); } return; }
    if (route === 'set') { host(); if (r.status !== 'lobby') return ok(); if ([2, 3, 4, 5].includes(b.seats)) r.set.seats = Math.max(b.seats, r.seats.length); if (['easy', 'normal'].includes(b.level)) r.set.level = b.level; if ([30, 45, 60].includes(b.secs)) r.set.secs = b.secs; ok(); return tell(r); }
    if (route === 'start') { host(); if (r.status === 'lobby') start(r); return ok(); }
    if (route === 'again') { if (r.status === 'over') { r.seats = r.seats.filter((x) => x.hash); r.status = 'lobby'; r.game = r.stages = null; for (const x of r.seats) x.p = null; tell(r); } return ok(); }
    if (route === 'leave') { leave(r, s); return ok(); }
    throw new No('Not understood', 404);
  }
  async function handle(req, res, url) { try { await api(req, res, url.pathname.slice('/new/api/'.length), url); } catch (e) { if (res.headersSent) return res.destroy(); if (!(e instanceof No)) console.log('new: fault', e); res.writeHead(e.status || 500, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' }); res.end(JSON.stringify({ error: e instanceof No ? e.message : 'Something went wrong. Try again.' })); } }
  return { handle, rooms, stop: () => { clearInterval(clock); for (const r of [...rooms.values()]) drop(r); } };
}
module.exports = { createRush };
