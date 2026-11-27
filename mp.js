// ---------- multiplayer: lobbies, co-op and PvP flow, state sync ----------
const COOP_LEVELS = 10, PVP_WIN = 5;
const PCOLORS = ['#ffcc00', '#00c2a8', '#ff5fa2', '#7cd23c', '#4cc3ff', '#ff8a00', '#b48cff', '#e8e8e8'];
const PVP_UNLOCK = { fists: 0, sword: 0, shotgun: 8, rifle: 10, flamer: 12, rocket: 15, laser: 15, sniper: 20 };
const PVP_KEY = 'grappleRush.pvp';
const PVP = { save: { coins: 0, unlocked: ['fists', 'sword'], pick: 'sword' }, scores: {}, round: 0, roundOver: false, dead: new Set(), started: 0 };
const MP = { mode: '', lobby: [], started: false, votes: {}, voteView: {}, ready: new Set(), readyCount: 0, myVotes: new Set(), myReady: false, inter: null, sendT: 0, snapT: 0, name: '' };

try { const s = JSON.parse(localStorage.getItem(PVP_KEY)); if (s) Object.assign(PVP.save, s); } catch (e) {}
MP.name = localStorage.getItem('grappleRush.name') || '';
MP.color = PCOLORS.includes(localStorage.getItem('grappleRush.color')) ? localStorage.getItem('grappleRush.color') : PCOLORS[0];
const savePvp = () => { try { localStorage.setItem(PVP_KEY, JSON.stringify(PVP.save)); } catch (e) {} };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const lobbyName = id => (MP.lobby.find(p => p.id === id) || {}).name || 'Someone';
const lobbyColor = id => (MP.lobby.find(p => p.id === id) || {}).color || '#ccc';
// in a lobby your colour is whatever the host confirmed; solo uses your saved choice
function myColor() { return Net.on && MP.lobby.some(p => p.id === Net.id) ? lobbyColor(Net.id) : MP.color; }

// colour swatches; in a lobby, colours other players hold are crossed out
function colorPickerHTML() {
  const mine = myColor(), taken = Net.on ? MP.lobby.filter(p => p.id !== Net.id).map(p => p.color) : [];
  return `<h2>Your colour</h2><div class="swatches">${PCOLORS.map(c => {
    const used = taken.includes(c);
    return `<button class="sw${c === mine ? ' on' : ''}" data-act="pick-color" data-c="${c}" ${used ? 'disabled title="Taken"' : ''} style="background:${c}">${used ? '×' : ''}</button>`;
  }).join('')}</div>`;
}
function setColor(c) {
  if (!PCOLORS.includes(c)) return;
  MP.color = c;
  try { localStorage.setItem('grappleRush.color', c); } catch (e) {}
  if (Net.on && !MP.started) sendHost({ t: 'color', c });
  if (G.state === 'title') showTitle();
  else if (G.state === 'lobby') showLobby();
  else if (G.state === 'mpmenu') showMpMenu(MP.mode);
}
// host: give a player the colour they asked for if nobody else has it
function claimColor(pid, c) {
  const entry = MP.lobby.find(p => p.id === pid);
  if (!entry || MP.started || !PCOLORS.includes(c) || MP.lobby.some(p => p.id !== pid && p.color === c)) return false;
  entry.color = c; return true;
}

// ---------- menus ----------
function mpAction(act, b) {
  if (act === 'mp-coop' || act === 'mp-pvp') return showMpMenu(act === 'mp-coop' ? 'coop' : 'pvp');
  if (act === 'mp-back') return showTitle();
  if (act === 'mp-create') return joinLobby(Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.floor(Math.random() * 24)]).join(''), true);
  if (act === 'mp-join') { const c = ($('mpCode').value || '').trim().toUpperCase(); if (c.length === 4) joinLobby(c, false); return; }
  if (act === 'mp-leave') return leaveMp();
  if (act === 'mp-start' && Net.isHost) return MP.mode === 'coop' ? coopBegin(1, true) : pvpBeginMatch();
  if (act === 'mp-tolobby' && Net.isHost) { MP.started = false; netEmit({ t: 'tolobby' }); return backToLobby(); }
  if (act === 'mp-vote') { const k = b.dataset.k, on = !MP.myVotes.has(k); on ? MP.myVotes.add(k) : MP.myVotes.delete(k); sendHost({ t: 'vote', k, on }); return showInter(); }
  if (act === 'mp-ready') { MP.myReady = !MP.myReady; sendHost({ t: 'ready', on: MP.myReady }); return showInter(); }
  if (act === 'mp-wvote') { MP.myWipe = b.dataset.v; sendHost({ t: 'wvote', v: MP.myWipe }); return showWipe(); }
  if (act === 'mp-force' && Net.isHost) return coopBegin(MP.inter.level);
  if (act === 'mp-pick') { PVP.save.pick = b.dataset.w; savePvp(); return showLobby(); }
  if (act === 'mp-unlock') {
    const w = b.dataset.w, cost = PVP_UNLOCK[w];
    if (PVP.save.coins >= cost && !PVP.save.unlocked.includes(w)) { PVP.save.coins -= cost; PVP.save.unlocked.push(w); PVP.save.pick = w; savePvp(); }
    return showLobby();
  }
}

function showMpMenu(mode) {
  MP.mode = mode; G.state = 'mpmenu';
  const setup = netConfigured() ? '' : `<div class="legend" style="margin-top:14px"><b>Setup needed.</b> Multiplayer runs on the hosted version of this game. Add your Supabase project URL and anon key at the top of <b>net.js</b>, then publish the folder to GitHub Pages. Solo play works everywhere.</div>`;
  showCard(`<span class="tag">${mode === 'coop' ? 'Co-op · levels 1 to 10' : 'PvP · first to ' + PVP_WIN}</span>
    <h1>${mode === 'coop' ? 'Climb <em>together</em>' : 'Last one <em>standing</em>'}</h1>
    <p>${mode === 'coop'
      ? 'Up to 8 players share coins and vote on upgrades. A boss guards the end of level 5, and the final summit on level 10 is one long boss fight.'
      : 'No upgrades. Pick a starting weapon, grab drops, and be the last player alive to score a point. You earn 1 PvP coin per round and 5 more for winning the match.'}</p>
    ${setup}
    ${colorPickerHTML()}
    <div class="form">
      <label>Your name<input id="mpName" maxlength="14" value="${esc(MP.name)}" placeholder="Player"></label>
      <button class="btn" data-act="mp-create">Create lobby</button>
      <label>Lobby code<input id="mpCode" maxlength="4" placeholder="ABCD" style="text-transform:uppercase;width:120px"></label>
      <button class="btn alt" data-act="mp-join">Join</button>
    </div>
    <button class="btn alt" data-act="mp-back">Back</button>`);
}

function mpFail(msg) {
  showCard(`<span class="tag">Multiplayer</span><h1>Couldn't <em>connect</em></h1><p>${esc(msg)}</p><button class="btn alt" data-act="mp-back">Back to menu</button>`);
}

async function joinLobby(code, host) {
  const input = $('mpName');
  MP.name = ((input && input.value) || MP.name || 'Player').trim().slice(0, 14) || 'Player';
  try { localStorage.setItem('grappleRush.name', MP.name); } catch (e) {}
  showCard(`<span class="tag">Connecting</span><h1>Lobby <em>${code}</em></h1><p id="mpStatus">${host ? 'Opening the lobby…' : 'Looking for the host…'}</p>`);
  Net.handler = onNetMsg; Net.onPeerOpen = onPeerOpen; Net.onPeerLeave = onPeerLeave;
  Net.onStatus = (stage, text) => {
    const el = $('mpStatus'); if (el) el.textContent = text;
    if (stage === 'failed' && !host) { leaveMp(true); mpFail(text + ' Try a different network (for example, not school or work Wi-Fi), or ask me to add a relay server.'); }
  };
  MP.lobby = [];
  Net.onFull = () => { leaveMp(true); mpFail('That lobby is full (8 players).'); };
  try { await netJoin(code, MP.name, host, MP.mode); }
  catch (err) { netLeave(); return mpFail(err.message); }
  G.mode = MP.mode; G.remotes.clear(); MP.started = false;
  Object.assign(G, { level: 1, coins: 0, up: {} }); computeStats();
  G.state = 'lobby';
  if (host) { MP.lobby = [{ id: Net.id, name: MP.name, color: MP.color }]; showLobby(); return; }
  setTimeout(() => {
    if (!Net.on || G.state !== 'lobby' || MP.lobby.length) return;
    const why = {
      hello: 'The lobby server is working, but no host with code ' + code + ' answered. Check the code, and make sure the host\'s game tab is open and in front (not minimised or behind another tab).',
      offer: 'The host answered, but the connection never finished.',
      ice: 'The host answered, but a direct connection couldn\'t be made between your networks.',
    }[Net.stage] || 'No lobby with code ' + code + ' answered.';
    leaveMp(true); mpFail(why);
  }, 15000);
}

function leaveMp(silent) {
  netLeave();
  G.mode = 'solo'; G.remotes.clear(); MP.lobby = []; MP.started = false;
  load(); startLevel();
  if (!silent) showTitle();
}

function backToLobby() {
  G.state = 'lobby'; MP.started = false; G.enemies = []; G.projs = []; G.hazards = [];
  for (const r of G.remotes.values()) r.alive = false;
  showLobby();
}

function showLobby() {
  if (G.state !== 'lobby') return;
  const me = MP.lobby.find(p => p.id === Net.id);
  const players = MP.lobby.map(p => `<div style="color:${p.color};-webkit-text-stroke:.4px #1b2233"><b style="font-size:20px">${esc(p.name)}</b>${p.id === Net.hostId ? 'host' : 'player'}${p.id === Net.id ? ' · you' : ''}</div>`).join('');
  const weapons = MP.mode !== 'pvp' ? '' : `<h2>Starting weapon · ◎ ${PVP.save.coins} PvP coins</h2><div class="shop">${Object.keys(PVP_UNLOCK).map(w => {
    const W = WEAPONS[w], owned = PVP.save.unlocked.includes(w), sel = PVP.save.pick === w;
    return owned
      ? `<button class="up" data-act="mp-pick" data-w="${w}" style="${sel ? 'border-color:#5b3cff;box-shadow:0 0 0 3px rgba(91,60,255,.2)' : ''}"><div class="n" style="color:${W.col}">${W.name}</div><div class="c"><span>${sel ? 'SELECTED' : 'Pick'}</span></div></button>`
      : `<button class="up" data-act="mp-unlock" data-w="${w}" ${PVP.save.coins < PVP_UNLOCK[w] ? 'disabled' : ''}><div class="n">${W.name}</div><div class="c"><span>Unlock ◎ ${PVP_UNLOCK[w]}</span></div></button>`;
  }).join('')}</div>`;
  const canStart = Net.isHost && (MP.mode === 'coop' ? MP.lobby.length >= 1 : MP.lobby.length >= 2);
  showCard(`<span class="tag">${MP.mode === 'coop' ? 'Co-op lobby' : 'PvP lobby'} · ${MP.lobby.length}/${NET_CONFIG.MAX_PLAYERS}</span>
    <h1>Code <em>${Net.code}</em></h1>
    <p>Share this code with friends. ${Net.isHost ? 'Start when everyone is in.' : 'Waiting for the host to start.'}</p>
    <div class="stat">${players || '<div><b>…</b>connecting</div>'}</div>
    ${colorPickerHTML()}
    ${weapons}
    ${Net.isHost ? `<button class="btn" data-act="mp-start" ${canStart ? '' : 'disabled style="opacity:.5"'}>Start ${MP.mode === 'coop' ? 'co-op' : 'match'}</button>` : ''}
    <button class="btn alt" data-act="mp-leave">Leave</button>
    ${me ? '' : ''}`);
}

function broadcastLobby() {
  netEmit({ t: 'lobby', players: MP.lobby, mode: MP.mode, host: Net.id });
  for (const p of MP.lobby) { const r = G.remotes.get(p.id); if (r) { r.color = p.color; r.name = p.name; } }
  showLobby();
}

// ---------- connection events ----------
function onPeerOpen(peer) {
  G.remotes.set(peer.id, { id: peer.id, name: peer.name || 'Player', color: '#ccc', alive: false, trail: [], vx: 0, vy: 0, aim: 0, wkey: 'fists', age: 0, flash: 0 });
  if (!Net.isHost) {
    if (peer.id === Net.hostId) sendTo(peer.id, { t: 'color', c: MP.color }); // ask for our saved colour
    return;
  }
  if (MP.started) { sendTo(peer.id, { t: 'reject', why: 'That match has already started. Ask the host to return to the lobby.' }); setTimeout(() => dropPeer(peer.id), 800); return; }
  const used = MP.lobby.map(p => p.color);
  MP.lobby.push({ id: peer.id, name: peer.name || 'Player', color: PCOLORS.find(c => !used.includes(c)) || '#ccc' });
  broadcastLobby();
}

function onPeerLeave(pid) {
  const r = G.remotes.get(pid);
  G.remotes.delete(pid);
  if (pid === Net.hostId) {
    // never got into the lobby: let the join flow report why, rather than "host left"
    if (!MP.lobby.length) return;
    leaveMp(true); return mpFail('The host left, so the lobby closed.');
  }
  if (r && G.state === 'play') floatText(G.player.x, G.player.y - 60, (r.name || 'A player') + ' left', INK);
  if (!Net.isHost) return;
  MP.lobby = MP.lobby.filter(p => p.id !== pid);
  for (const k in MP.votes) MP.votes[k].delete(pid);
  MP.ready.delete(pid);
  broadcastLobby();
  if (G.state === 'inter' && MP.mode === 'coop') {
    if (MP.inter.why === 'wipe') { if (MP.wipeVotes) MP.wipeVotes.delete(pid); checkWipe(); }
    else { tryBuyAll(); pushShop(); checkReady(); }
  }
}
