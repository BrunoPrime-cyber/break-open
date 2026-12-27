/* online.js - playing with friends: name, room code, waiting room, and the match on every phone.
   Needs client-net.js (the line to the server), ui.js (WarUI.follow) and window.App from index.html. */
(function (root) {
  'use strict';
  const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NAME = 'breakopen.name', base = location.pathname.replace(/\/[^/]*$/, ''), asked = (new URLSearchParams(location.search).get('r') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
  let A, net, last = null, ui = null, matchNo = -1, busy = false, note = '', code = asked, name = '', over = null, seatsBefore = null, copied = false;
  const linkTo = c => `${location.origin}${location.pathname}?r=${c}`;
  const Online = {
    on: false,
    about: () => last && last.room.status === 'playing' ? `<p>Room code <b>${esc(last.room.code)}</b>. If you leave, a bot plays your army until you come back with this code.</p>` : '',
    boot() {
      A = root.App; name = A.store.get(NAME) || '';
      net = root.Net.create({ url: base, slot: 'breakopen.seat', onView: seen, onStatus: status, onUpdate: () => location.reload() });
      back(asked).then(had => { if (!had && asked) door(); });      // a link to another room: the seat you have is kept until you really join there
      document.addEventListener('input', e => { if (e.target.id === 'nm') { name = e.target.value.slice(0, 16); A.store.set(NAME, name); } if (e.target.id === 'cd') { e.target.value = code = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4); } });
      document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'cd') join(); });
      root.addEventListener('offline', () => { if (Online.on) banner('No connection. Trying again…'); });      // cleared when the line is back
    },
    click(go, b) {
      if (go === 'back' && Online.on && last && last.room.status === 'lobby') { lobby(last); return true; }
      if (b.dataset.net) { set(b.dataset.net, b.dataset.v); return true; }
      const f = { online: () => { note = ''; back().then(had => { if (!had) door(); }); }, create, join, share, netstart: () => room('start'), netagain: rematch, netarmy: () => { A.pick.faction = b.dataset.v; A.keep(); room('faction', { faction: b.dataset.v }); }, netleave: () => leave(b), netfree: () => room('free', { seat: b.dataset.seat }), netlook: () => { looking = true; A.hide(); } }[go];
      if (!f) return false; f(); return true;
    }
  };
  const back = async only => { const had = await net.resume(only); if (had) { Online.on = true; if (!last) wait('Returning to your room…'); } return had; };
  const fail = e => { note = e.message || 'Something went wrong. Try again.'; };

  /* ---------- the way in ---------- */
  function door() {
    A.paint(A.MAPS[A.pick.map].data);
    A.card(`<h2>${asked && code === asked ? 'Join your friends' : 'Play with friends'}</h2><p class="msg">${esc(note)}</p>
      <label>Your name<input id="nm" maxlength="16" autocomplete="nickname" value="${esc(name)}" placeholder="Name"></label>
      <div class="joinrow"><label>Room code<input id="cd" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(code)}" placeholder="ABCD"></label><button class="go" data-go="join" ${busy ? 'disabled' : ''}>Join</button></div>
      <button class="${asked ? 'alt' : 'go'}" data-go="create" ${busy ? 'disabled' : ''}>Create a new room</button><button class="alt" data-go="home">Back</button>`);
  }
  const wait = t => A.card(`<h2>${esc(t)}</h2><p>The server may need about a minute to wake up if nobody has played for a while.</p><button class="alt" data-go="netleave">Cancel</button>`);
  async function enter(work, text) {
    if (busy) return; busy = true; note = ''; wait(text);
    try { await work(); Online.on = true; history.replaceState(null, '', `?r=${net.code()}`); } catch (e) { if (e.cancelled) return; fail(e); busy = false; if (!Online.on) door(); return; } busy = false;
  }
  const create = () => enter(() => net.newRoom(name || 'Player', { map: A.pick.map, seats: +A.pick.rivals + 1, botLevel: A.pick.level }, A.pick.faction), 'Opening a room…');
  const join = () => { if (code.length !== 4) { note = 'A room code has 4 letters.'; return door(); } enter(() => net.join(code, name || 'Player', A.pick.faction), 'Joining…'); };
  async function room(op, more) { try { await net.room(op, more); note = ''; } catch (e) { fail(e); if (ui && last && last.game) ui.toast(note); else if (last) lobby(last); } }
  const set = (key, v) => room('settings', { settings: { [key]: /^\d+$/.test(v) ? +v : v } });
  /* in a running match one stray tap must not hand your army to a bot */
  function leave(b) { if (b && b.closest('.extra') && last && last.room.status === 'playing' && !b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to leave'; return; } net.room('leave').catch(() => {}); gone(''); }
  async function share() {
    const url = linkTo(last.room.code), text = `Play Break Open with me. Room ${last.room.code}`;
    try { if (navigator.share) { await navigator.share({ title: 'Break Open', text, url }); return; } } catch (e) { if (e.name === 'AbortError') return; }
    try { await navigator.clipboard.writeText(url); copied = true; } catch (e) { copied = false; note = url; } lobby(last); setTimeout(() => { copied = false; if (last && last.room.status === 'lobby') lobby(last); }, 2500);
  }

  /* ---------- the waiting room ---------- */
  function lobby(m) {
    const r = m.room, s = r.settings, host = m.me.host, seg = (key, now, items) => `<div class="seg">${items.map(([v, t]) => `<button data-go="set" data-net="${key}" data-v="${v}" aria-pressed="${String(now) === String(v)}" ${host ? '' : 'disabled'}>${t}</button>`).join('')}</div>`;
    const empty = Math.max(0, s.seats - r.seats.length), mins = Math.round(s.turnSecs / 60);
    A.paint(A.MAPS[s.map].data);
    A.card(`<div class="code"><div><span>Room code</span><b>${esc(r.code)}</b></div><button class="alt" data-go="share" style="width:auto;border-color:#fff;padding:0 14px">${copied ? 'Copied' : 'Invite'}</button></div><p class="msg">${esc(note)}</p>
      <ul class="people">${r.seats.map(p => `<li><i style="background:${esc(p.color)}"></i><div><b>${esc(p.name)}</b><small>${root.Icons.svg(p.faction, { size: 16 })}${esc(A.armyOf(p.faction).name)}</small></div><span>${p.id === m.me.seat ? 'You' : p.connected ? '' : 'Offline'}${p.id === r.host ? (p.id === m.me.seat ? ', host' : 'Host') : ''}</span></li>`).join('')}${empty ? `<li class="empty">${empty === 1 ? '1 free place' : empty + ' free places'}. A bot plays there if nobody joins.</li>` : ''}</ul>
      <fieldset><legend>Your army</legend>${A.armySeg((r.seats.find(p => p.id === m.me.seat) || {}).faction, 'data-go="netarmy"')}</fieldset>
      ${host ? `<fieldset><legend>Map</legend>${seg('map', s.map, [['realm', 'Six Realms'], ['world', 'The World']])}</fieldset>
      <fieldset><legend>Players in the match, bots included</legend>${seg('seats', s.seats, [[2, 2], [3, 3], [4, 4], [5, 5]].filter(q => q[0] >= r.seats.length))}</fieldset>
      <fieldset><legend>Time for each turn</legend>${seg('turnSecs', s.turnSecs, [[60, '1 min'], [120, '2'], [180, '3'], [300, '5']])}</fieldset>
      ${empty ? `<fieldset><legend>Bots play</legend>${seg('botLevel', s.botLevel, [['easy', 'Easy'], ['normal', 'Normal']])}</fieldset>` : ''}
      <button class="go stick" data-go="netstart">Start the match</button>` : `<p>${esc(A.MAPS[s.map].name)}, ${s.seats} players, ${mins} ${mins === 1 ? 'minute' : 'minutes'} a turn. The host starts the match.</p>`}
      <button class="alt" data-go="how">How to play</button><button class="alt" data-go="netleave">Leave room</button>`);
  }

  /* ---------- messages from the server ---------- */
  function seen(m) {
    const was = last; last = m; Online.on = true; banner('');
    if (m.room.status === 'lobby' || !m.game) { if (!over || !final || next) return enterRoom(m); if (looking && was && was.room.status !== 'lobby') ui.toast('The room is open again', { label: 'Play again', run: rematch }); return result(); }
    const g = m.game, me = m.me.player;
    if (matchNo !== m.room.matchNo || !ui) {
      matchNo = m.room.matchNo; over = final = null; looking = next = false; if (ui) ui.end(); const box = A.box(), colors = g.state.players.map(p => p.color), map = A.matchMap(g.map, g.homes, colors);
      const slim = Object.assign({}, map, { territories: map.territories.map(t => { const c = Object.assign({}, t); delete c.path; return c; }) });
      data = { map: slim, troops: A.TROOPS, factions: A.ARMIES, rules: Object.assign({}, DATA.rules, { capitalsToWin: g.homes.length }) }; full(m); A.as(me); A.hide();
      Feel.setup({ troops: A.TROOPS, map, me, color: o => o == null ? null : colors[o] });
      ui = root.ui = WarUI.follow(box, Engine, m, { map, troops: A.TROOPS, factions: A.ARMIES, rules: data.rules, me, extra: A.extra, tips: A.tips, send: a => net.send(a), onEvents: A.hear,
        onRound: (r, el) => Feel.play(Object.assign({ type: 'round' }, r), el), onBattle: f => { if (f.winner === 'atk' && f.kind !== 'strike') Sound.play(map.territories.find(t => t.id === f.to).capital ? 'capital' : 'capture'); }, onOver: s => { over = s; looking = false; setTimeout(() => result(), 700); },
        putAway: { was: t => A.store.get('breakopen.recap') === [m.room.code, matchNo, t].join(), now: t => A.store.set('breakopen.recap', [m.room.code, matchNo, t].join()) } });
      Sound.bed(true);
      if (g.state.phase === 'over') { over = g.state; result(); }
      else ui.toast(was && g.state.turn === 1 && g.waiting.includes(me) ? 'You start. Good luck!' : g.waiting.includes(me) ? 'Your turn' : `${g.state.players[g.state.player].name} is playing`);
    } else { full(m); ui.push(m); if (over && m.room.status === 'over') result(); }
    /* someone's line dropped or came back */
    if (was && was.room.matchNo === m.room.matchNo) m.room.seats.forEach(p => { const q = was.room.seats.find(x => x.id === p.id); if (!q || p.id === m.me.seat) return; if (!q.bot && p.bot) ui.toast(`${p.name} left.${m.room.status === 'playing' ? ' A bot takes over.' : ''}`); else if (q.bot && !p.bot) ui.toast(`${p.name} is back in.`); else if (!p.bot && q.connected && !p.connected) ui.toast(`${p.name} lost the connection`); else if (!p.bot && !q.connected && p.connected) ui.toast(`${p.name} is back`); });
    if (m.room.fault) banner(m.room.fault);
  }
  let data = null; const full = m => { m.game.state.data = data; m.game.state.rng = 0; };   // the board and the rules never travel: the page has them
  /* The end: the same screen as offline. It stays until this player has seen enough, even when somebody has opened the room for the next match. */
  let final = null, looking = false, next = false;        // final = {html, won, me}: made once, because the match itself is gone when the room is open again
  function result() {
    const s = over; if (!s || !last || looking) return;
    if (!final) { const me = last.me.player; final = { me, won: s.winner === me, html: WarUI.ending(Engine, s, { map: data.map, me }) }; }
    const open = last.room.status === 'lobby', here = last.room.seats.filter(p => !p.bot).length;
    A.card(`${final.html}${open ? '<p><b>The room is open again</b> for the next match.</p>' : ''}<p class="msg">${esc(note)}</p><button class="go stick" data-go="netagain">Play again<small>${here > 1 ? `Same room, same ${here === 2 ? 'friend' : 'friends'}` : 'Same room'}</small></button><div class="two"><button class="alt" data-go="netlook">See the final map</button><button class="alt" data-go="netleave">Leave room</button></div>`);
    if (!result.done || result.done !== matchNo) { result.done = matchNo; Feel.play({ type: final.won ? 'win' : 'loss', player: final.won ? final.me : s.winner }, null, { still: true }); }
  }
  /* anybody may open the room again; whoever comes later walks in */
  async function rematch() { if (last && last.room.status === 'lobby') return enterRoom(last); next = true; await room('again'); if (note) { next = false; result(); } }
  function enterRoom(m) { if (ui) { ui.end(); ui = null; A.box(); } matchNo = -1; over = final = null; looking = next = false; lobby(m); }
  function gone(text) {
    Online.on = busy = false; last = null; matchNo = -1; over = final = null; looking = next = false; banner(''); if (ui) { ui.end(); ui = null; } A.box(); Sound.bed(false); note = text; code = '';
    if (location.search) history.replaceState(null, '', location.pathname); if (text) door(); else A.home();
  }
  let late = 0;
  function status(s) {
    if (s.state === 'reconnecting') { if (ui) ui.reset(); late = late || setTimeout(() => banner('Connection lost. Trying again…'), 1500); return; }      // every try says this again
    clearTimeout(late); late = 0;
    if (s.state === 'online') return banner('');
    if (s.state === 'replaced') return banner('You opened this match somewhere else. Reload to play here.');
    if (s.state === 'removed') return gone(last && last.room ? '' : 'You are no longer in that room.');
    if (s.state === 'gone') return gone('That room is closed. Create a new one.');
  }
  function banner(t) { const n = document.getElementById('net'); n.textContent = t; n.hidden = !t; }
  root.Online = Online;
})(window);
