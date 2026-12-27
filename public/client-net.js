/* Online play for the page. No dependencies. In a browser: window.Net.create({...}); in Node: require('./client-net.js').

  const net = Net.create({ onView(v) {}, onStatus(s) {} });
  await net.resume(code)                  true when this phone still had a seat (call it when the page opens); with a code: only a seat in that room
  await net.newRoom(name, { seats, turnSecs, botLevel })   -> room code
  await net.join(code, name)
  await net.send(action)                  same actions as engine.js; rejects with an Error that has .code and .params for strings.json
  await net.room('start' | 'again' | 'settings' | 'name' | 'free' | 'leave', { ... })
  onView: { room, me, game: { state, legal, waiting, msLeft, endsAt, ... } | null, events }; game.state has the engine's shape without state.data; game.map and game.homes say which board it is
  onStatus: { state: 'idle|connecting|online|reconnecting|replaced|removed|gone', tries }
*/
(function (root, make) {
  if (typeof module === 'object' && module.exports) module.exports = make();
  else root.Net = make();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const secret = (n) => Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');

  const problem = (key, text, more) => Object.assign(new Error(text), { code: key.startsWith('err.') ? key : `err.online.${key}`, params: {} }, more);

  function create(opt) {
    const base = opt.url || '';
    const slot = opt.slot || 'game.seat';
    const memory = {};
    const store = opt.storage || {
      getItem(k) { if (k in memory) return memory[k]; try { return localStorage.getItem(k); } catch (e) { return null; } },
      setItem(k, v) { try { localStorage.setItem(k, v); delete memory[k]; } catch (e) { memory[k] = v; } }, // private mode or a full phone: the seat lives until the page closes
      removeItem(k) { delete memory[k]; try { localStorage.removeItem(k); } catch (e) { /* same */ } },
    };
    let seat = null; // { code, token }
    let page = ''; // which version of the game this page is
    let last = null;
    let lastByte = 0;
    let run = 0; // goes up whenever the current connection must be given up
    let stream = null;
    let wake = null; // ends the pause between two tries
    let tries = 0;
    let state = 'idle';
    let queue = Promise.resolve();
    let hiddenAt = 0;
    let asked = 0;

    const status = (s) => {
      if (s === state && s !== 'reconnecting') return;
      state = s;
      if (opt.onStatus) opt.onStatus({ state: s, tries });
    };

    // One request. A lost connection or a host that is still waking up gives an error with `lost` set.
    async function call(route, body, token, ms = 10000) {
      const stop = new AbortController();
      const t = setTimeout(() => stop.abort(), ms);
      let r;
      let b;
      try {
        r = await fetch(`${base}/api/${route}`, {
          method: 'POST', signal: stop.signal, cache: 'no-store', body: JSON.stringify(body),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        });
        b = await r.json();
      } catch (e) {
        throw problem('lost', 'No connection to the game', { lost: true });
      } finally {
        clearTimeout(t);
      }
      if (r.ok) return b;
      throw problem(b.code || 'err.online.lost', b.error || 'No connection to the game', { params: b.params || {}, lost: r.status === 502 || r.status === 503 || r.status === 504 });
    }

    // Repeats a request until it is answered. Every request may be repeated safely: seats go by token, actions by id.
    async function sure(route, body, token, ms) {
      const end = Date.now() + ms;
      for (let pause = 400, patience = route === 'act' ? 5000 : 10000; ; pause = Math.min(pause * 2, 5000), patience = 10000) { // after a change of network the first try often goes into a dead line
        try {
          return await call(route, body, token, patience);
        } catch (e) {
          if (e.lost && route === 'act') lineLost(body.code);
          if (!e.lost || Date.now() + pause > end) throw e;
          await wait(pause);
        }
      }
    }

    function forget() {
      const now = stored(), other = now && seat && now.token !== seat.token; // another tab has joined another room since
      seat = null;
      last = null;
      if (other) return;
      store.removeItem(slot);
      store.removeItem(`${slot}.save`);
    }

    const stored = () => { try { const s = JSON.parse(store.getItem(slot)); return s && s.code && s.token ? s : null; } catch (e) { return null; } };
    const quit = (s) => sure('room', { code: s.code, op: 'leave' }, s.token, 75000);

    // Creates or joins a room, unless `leave` was tapped before the answer came.
    let entry = 0;
    async function enter(route, body) {
      const mine = ++entry, token = secret(16);
      let r;
      try { r = await sure(route, body, token, 75000); } catch (e) { throw mine === entry ? e : Object.assign(e, { cancelled: true }); } // a sleeping free host needs about a minute
      if (mine === entry) return take(r.code, token);
      quit({ code: r.code, token }).catch(() => {});
      throw problem('gone', 'cancelled', { cancelled: true });
    }

    function take(code, token) {
      const old = stored();
      if (old && old.code !== code) quit(old).catch(() => {}); // one phone, one seat
      seat = { code, token };
      store.setItem(slot, JSON.stringify(seat));
      store.removeItem(`${slot}.save`);
      connect();
      return code;
    }

    function onMessage(m) {
      if (m.t === 'save') {
        store.setItem(`${slot}.save`, m.save);
      } else if (m.t === 'offer') {
        const save = store.getItem(`${slot}.save`);
        if (save) sure('restore', { save }, seat.token, 20000).catch(() => {});
      } else if (m.t === 'view') {
        if (m.game) {
          m.game.endsAt = Date.now() + m.game.msLeft; // by this phone's own clock
        }
        if (!page) page = m.dataId;
        else if (page !== m.dataId && opt.onUpdate) return opt.onUpdate(); // the server has a newer version of the game
        last = m;
        tries = 0;
        status('online');
        try { if (opt.onView) opt.onView(m); } catch (e) { console.error(e); } // a fault on the screen must not cut the line, or it would be cut again and again
      } else if (m.t === 'bye') {
        if (m.reason === 'restarting') return;
        run++;
        if (m.reason !== 'replaced') forget(); // 'removed' by the host or by leaving, or the room is 'gone'
        status(m.reason);
      }
    }

    async function read(mine) {
      const ctl = (stream = new AbortController()), slow = setTimeout(() => ctl.abort(), 7000); // no answer at all: try a new line
      asked = Math.max(asked + 1, Date.now()); // when this line was asked for: an unlocked phone may ask twice at once, and only the last one counts
      const r = await fetch(`${base}/api/stream?code=${encodeURIComponent(seat.code)}&at=${asked}`, {
        headers: { Authorization: `Bearer ${seat.token}`, Accept: 'text/event-stream' }, signal: stream.signal, cache: 'no-store',
      });
      clearTimeout(slow);
      if (mine !== run) return;
      if (!r.ok || !String(r.headers.get('content-type')).startsWith('text/event-stream')) {
        let b = {};
        try { b = await r.json(); } catch (e) { /* the host's own waking-up page */ }
        if (b.code === 'err.online.noRoom' || b.code === 'err.online.noSeat') return bringBack(mine, b.code);
        return;
      }
      const reader = r.body.getReader();
      const decode = new TextDecoder();
      let buffer = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done || mine !== run) return;
        lastByte = Date.now();
        buffer += decode.decode(value, { stream: true });
        for (let i; (i = buffer.indexOf('\n\n')) >= 0 && mine === run; buffer = buffer.slice(i + 2)) {
          if (buffer.startsWith('data: ')) {
            let m;
            try { m = JSON.parse(buffer.slice(6, i)); } catch (e) { continue; }
            onMessage(m);
          }
        }
      }
    }

    // The server restarted and forgot the room, or got it back from a phone whose copy is older than our seat: hand it our sealed copy.
    async function bringBack(mine, code) {
      const save = store.getItem(`${slot}.save`);
      try {
        if (!save) throw problem(code, 'gone');
        await call('restore', { save }, seat.token);
        tries = 0;
      } catch (e) {
        if (mine === run && !e.lost && e.code !== 'err.online.tooFast') onMessage({ t: 'bye', reason: e.code === 'err.online.noSeat' ? 'removed' : 'gone' });
      }
    }

    async function connect() {
      const mine = ++run;
      if (stream) stream.abort();
      if (wake) wake();
      status(state === 'online' ? 'reconnecting' : 'connecting');
      while (mine === run && seat) {
        try { await read(mine); } catch (e) { /* lost */ }
        if (mine !== run || !seat) return;
        tries++;
        status('reconnecting');
        await Promise.race([wait(Math.min(250 * 2 ** tries, 5000) * (0.7 + Math.random() * 0.6)), new Promise((r) => (wake = r))]);
      }
    }

    // Signs of life: tells the server this phone is here (and keeps a free host awake during a match), and notices a dead line.
    const beat = setInterval(() => {
      if (!seat || state === 'replaced') return;
      if (state === 'online' && Date.now() - lastByte > 40000) return connect();
      const { code, token } = seat, at = Date.now();
      call('ping', { code }, token, 8000).then((r) => (r.line ? behind(code, r.v) : lineLost(code)), (e) => { if (e.lost ? lastByte < at : e.code !== 'err.online.tooFast') lineLost(code); }); // no answer and no news since: open a new line
    }, opt.beatMs || 25000);
    if (beat.unref) beat.unref();

    // The server answers but its news does not arrive: the line is dead without looking so.
    function lineLost(code) { if (seat && seat.code === code && state === 'online') connect(); }
    function behind(code, v) { if (last && last.v < v) setTimeout(() => { if (last && last.v < v) lineLost(code); }, 2000); }

    // A phone that was locked or changed network often keeps a dead line that looks alive: start a new one at once.
    const back = () => { if (seat && state !== 'replaced') connect(); };
    const seen = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > 3000) back();
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', seen);
      window.addEventListener('online', back);
      window.addEventListener('pageshow', (e) => { if (e.persisted) back(); });
    }

    return {
      newRoom: (name, settings, faction) => enter('create', { name, settings, faction }),
      join: (code, name, faction) => enter('join', { code: String(code).trim().toUpperCase(), name, faction }),
      async resume(only) {
        const s = seat || stored();
        if (!s || (only && s.code !== only)) return false;
        seat = s;
        connect();
        return true;
      },
      // Sends one action at a time, in order, each bound to the phase the player was looking at when tapping.
      send(action) {
        if (!seat || !last || !last.game) return Promise.reject(problem('noMatch', 'No match is running'));
        const { code, token } = seat;
        const body = { code, id: secret(8), stamp: last.game.stamp, action };
        const job = queue.then(() => sure('act', body, token, 20000)).then((r) => { behind(code, r.v); return r; }, (e) => {
          if (e.code !== 'err.online.noRoom' && e.code !== 'err.online.noSeat') throw e;
          lineLost(code); // a new server answers while our line still hangs on the old one: bring the match over
          throw problem('comingBack', 'The match is coming back. Wait a moment.');
        });
        queue = job.catch(() => {});
        return job;
      },
      room(op, more) {
        if (op === 'leave') { // done at once on this phone, also while the server sleeps: nothing may pull the player back in
          entry++;
          if (!seat) return Promise.resolve();
          const old = seat;
          run++;
          if (stream) stream.abort();
          if (wake) wake();
          forget();
          status('idle');
          return quit(old);
        }
        if (!seat) return Promise.reject(problem('noSeat', 'You are not in a room'));
        return sure('room', Object.assign({}, more, { code: seat.code, op }), seat.token, 20000);
      },
      view: () => last,
      status: () => state,
      code: () => (seat ? seat.code : null),
      close() { // stops the connection; the seat stays stored for resume()
        run++;
        clearInterval(beat);
        if (stream) stream.abort();
        if (wake) wake();
        seat = null;
        status('idle');
      },
    };
  }

  return { create };
});
