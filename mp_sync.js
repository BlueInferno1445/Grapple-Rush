// ---------- multiplayer part 2: message handling, co-op, PvP, per-frame sync ----------
const enemyById = id => G.enemies.find(e => e.id === id);

function onNetMsg(peer, m) {
  const r = G.remotes.get(peer.id);
  switch (m.t) {
    // lobby
    case 'lobby':
      MP.lobby = m.players; Net.hostId = m.host;
      if (MP.mode !== m.mode) { MP.mode = m.mode; G.mode = m.mode; computeStats(); }
      for (const p of MP.lobby) { const rr = G.remotes.get(p.id); if (rr) { rr.color = p.color; rr.name = p.name; } }
      if (G.state === 'lobby') showLobby();
      break;
    case 'reject': leaveMp(true); mpFail(m.why); break;
    case 'tolobby': backToLobby(); break;
    case 'color': if (Net.isHost && claimColor(peer.id, m.c)) broadcastLobby(); break;

    // player state and cosmetic effects from other players
    case 'ps':
      if (!r) break;
      if (r.tx === undefined || hyp(m.x - r.x, m.y - r.y) > 600) { r.x = m.x; r.y = m.y; r.trail = []; }
      Object.assign(r, { tx: m.x, ty: m.y, vx: m.vx, vy: m.vy, aim: m.a, wkey: m.w, hp: m.hp, maxHp: m.mh, alive: !!m.al, fl: m.fl, ge: m.ge, age: 0 });
      r.grapple = m.g ? { x: m.g[0], y: m.g[1] } : null;
      r.beam = m.b ? { x2: m.b[0], y2: m.b[1] } : null;
      break;
    case 'pf': G.projs.push({ x: m.x, y: m.y, vx: m.vx, vy: m.vy, r: m.r, col: m.c, kind: m.k, radius: m.rad, life: m.k === 'rocket' ? 3 : .9, owner: 'r', dmg: 0 }); break;
    case 'sw': if (r) G.fx.push({ kind: 'swing', x: r.x, y: r.y, a: m.a, arc: m.arc, range: m.r, t: .13, max: .13, col: m.c, follow: r }); break;
    case 'boom': explodeFx(m.x, m.y, m.r); break;
    case 'hit': hurtPlayer(m.d, .06, m.kx, m.ky, peer.id); break;
    case 'dead':
      if (r) { r.alive = false; spark(r.x, r.y, r.color, 40, 500); }
      if (m.by === Net.id) banner('Eliminated', lobbyName(peer.id));
      if (MP.mode === 'pvp' && Net.isHost) PVP.dead.add(peer.id);
      break;

    // host -> everyone: world state
    case 'snap': {
      const seen = new Set();
      for (const s of m.e) {
        const e = enemyById(s[0]); if (!e) continue;
        seen.add(e.id);
        e.tx = s[1]; e.ty = s[2]; e.vx = s[3]; e.vy = s[4]; e.aim = s[5]; e.state = STATE_CODES[s[6]] || 'idle'; e.wind = s[7]; e.hp = s[8]; e.phase = s[9] || 1; e.age = 0;
      }
      for (const e of G.enemies) if (!seen.has(e.id) && (e.born = (e.born || 0) + 1) > 30) e.dead = true; // missed kill message
      G.coins = m.c;
      break;
    }
    case 'spawn': {
      if (enemyById(m.id)) break;
      const e = m.boss ? makeBoss(m.boss, m.x, m.y, m.id, m.mh) : makeEnemy(cardFrom(m.c), m.x, m.y, m.id);
      if (m.v) e.variant = m.v;
      e.tx = m.x; e.ty = m.y; e.born = 0;
      G.enemies.push(e); spark(m.x, m.y, e.card.s.col, 14, 300);
      break;
    }
    case 'sq': G.spawning.push({ card: cardFrom(m.c), x: m.x, y: m.y, t: m.tt, visual: true }); break;
    case 'kill': { const e = enemyById(m.id); if (e) { e.dead = true; killFx(e, m.c); } break; }
    case 'ep': for (const s of m.l) G.projs.push({ x: s[0], y: s[1], vx: s[2], vy: s[3], dmg: s[4], r: s[5], kind: s[6] ? 'snipe' : 'bullet', life: 1.6, owner: 'e', col: '#e5245e' }); break;
    case 'em': meleeCheck(m.x, m.y, m.a, m.r, m.d); G.fx.push({ kind: 'swing', x: m.x, y: m.y, a: m.a, arc: 1.8, range: m.r - 18, t: .14, max: .14, col: '#e5245e' }); break;
    case 'ef': { const e = enemyById(m.id); if (e) e.state = 'fire'; break; }
    case 'hz': m.h.t = 0; G.hazards.push(m.h); break;
    case 'bn': banner(m.a, m.b); break;
    case 'pk+': if (!G.pickups.some(k => k.id === m.id)) G.pickups.push({ id: m.id, x: m.x, y: m.y, key: m.k, t: 0, life: 45 }); break;
    case 'pk-': {
      const k = G.pickups.find(k => k.id === m.id);
      if (k) { k.life = -10; if (m.by === Net.id) takePickup(k); }
      break;
    }

    // co-op flow
    case 'cstart': onCoopStart(m); break;
    case 'wave': onWave(m); break;
    case 'inter': onInter(m); break;
    case 'shop':
      G.coins = m.coins; G.up = m.up; MP.voteView = m.votes; MP.readyCount = m.ready; computeStats();
      if (m.bought) MP.myVotes.delete(m.bought);
      if (G.state === 'inter') showInter();
      break;

    // PvP flow
    case 'pstart': onPvpStart(m); break;
    case 'round': onRound(m); break;

    // client -> host requests
    case 'de': if (Net.isHost) for (const [id, d, kx, ky] of m.l) { const e = enemyById(id); if (e) applyEnemyDamage(e, d, kx, ky); } break;
    case 'pkr':
      if (Net.isHost) {
        const k = G.pickups.find(k => k.id === m.id && k.life > 0);
        if (k) { k.life = 0; k.sent = true; netEmit({ t: 'pk-', id: k.id, by: peer.id }); }
      }
      break;
    case 'vote':
      if (Net.isHost) { (MP.votes[m.k] = MP.votes[m.k] || new Set())[m.on ? 'add' : 'delete'](peer.id); tryBuyAll(); pushShop(); }
      break;
    case 'ready':
      if (Net.isHost) { MP.ready[m.on ? 'add' : 'delete'](peer.id); pushShop(); checkReady(); }
      break;
    case 'wvote': if (Net.isHost && MP.wipeVotes) { MP.wipeVotes.set(peer.id, m.v); checkWipe(); } break;
    case 'wtally': MP.wipeTally = { retry: m.retry, menu: m.menu }; if (G.state === 'inter' && MP.inter.why === 'wipe') showWipe(); break;
    case 'tomenu': leaveMp(); break;
  }
}

function mpLocalDeath() {
  const p = G.player;
  p.grapple = null;
  netEmit({ t: 'dead', by: p.lastBy || '' });
  if (MP.mode === 'pvp') { if (Net.isHost) PVP.dead.add(Net.id); banner('Eliminated', p.lastBy ? 'by ' + lobbyName(p.lastBy) : ''); }
  else banner('You fell', 'Back when the subwave is cleared');
}

// ---------- co-op ----------
function coopPlan(level) {
  if (level === COOP_LEVELS) return ['colossus'];
  const n = playerCount();
  const plan = levelPlan(level).map(d => Math.round(d * (1 + .5 * (n - 1)) * 2) / 2);
  if (level === 5) plan[plan.length - 1] = 'warden';
  return plan;
}
function coopBegin(level, fresh) { // host
  MP.started = true; MP.ready.clear(); MP.votes = {};
  if (fresh) { G.coins = 0; G.up = {}; }
  const msg = { t: 'cstart', level, coins: G.coins, up: G.up, plan: coopPlan(level) };
  netEmit(msg); onCoopStart(msg);
}
function onCoopStart(m) {
  MP.started = true; MP.myVotes.clear(); MP.myReady = false;
  G.level = m.level; G.coins = m.coins; G.up = m.up; computeStats();
  resetWorld(1000 + m.level); G.plan = m.plan; G.subIdx = 0;
  const idx = Math.max(0, MP.lobby.findIndex(p => p.id === Net.id));
  placePlayer(G.map.W / 2 - 320 + idx * 90, G.map.H - 140);
  if (G.up.start) equip(G.player, pick(SPAWNABLE));
  for (const r of G.remotes.values()) r.alive = true;
  G.waveDelay = 2.5; G.waveActive = false; G.pickTimer = 3;
  hideCard(); G.state = 'play'; G.menuOpen = false;
  banner('Level ' + m.level, m.level === COOP_LEVELS ? 'The summit' : m.plan.length + ' subwaves');
  if (Net.isHost) { spawnPickup(); spawnPickup(); }
}
function coopTick(dt) { // host
  if (G.waveDelay > 0) {
    G.waveDelay -= dt;
    if (G.waveDelay <= 0) {
      const cur = G.plan[G.subIdx];
      typeof cur === 'string' ? spawnBoss(cur) : queueWave(cur);
      G.waveActive = true;
    }
  } else if (G.waveActive && !G.enemies.length && !G.spawning.length) {
    G.waveActive = false;
    if (G.subIdx + 1 >= G.plan.length) return coopLevelDone(true);
    const m = { t: 'wave', s: G.subIdx + 1 };
    netEmit(m); onWave(m);
  }
  if (!allTargets().length) coopLevelDone(false);
}
function onWave(m) {
  G.subIdx = m.s; G.waveDelay = 2;
  const p = G.player;
  if (!p.alive) {
    const buddy = [...G.remotes.values()].find(r => r.alive) || { x: G.map.W / 2, y: G.map.H - 140 };
    p.alive = true; p.hp = G.stats.maxHp; p.x = buddy.x; p.y = buddy.y - 40; p.vx = p.vy = 0; p.iframes = 1.5;
  }
  const cur = G.plan[G.subIdx];
  banner('Subwave ' + (G.subIdx + 1), typeof cur === 'string' ? 'Boss incoming' : cur + ' DP incoming');
}
function coopLevelDone(win) { // host
  const why = win ? (G.level >= COOP_LEVELS ? 'victory' : 'clear') : 'wipe';
  // unlike solo, a co-op wipe throws away the run: back to level 1 with nothing
  const m = win ? { t: 'inter', why, level: G.level + 1, coins: G.coins, up: G.up } : { t: 'inter', why, level: 1, coins: 0, up: {}, reached: G.level };
  netEmit(m); onInter(m);
}
function onInter(m) {
  G.state = 'inter'; MP.inter = m; G.coins = m.coins; G.up = m.up; computeStats();
  MP.myVotes.clear(); MP.myReady = false; MP.voteView = {}; MP.readyCount = 0;
  MP.myWipe = ''; MP.wipeTally = { retry: 0, menu: 0 };
  G.player.grapple = null; G.projs = []; G.hazards = [];
  if (Net.isHost) { MP.votes = {}; MP.ready.clear(); MP.wipeVotes = new Map(); }
  showInter();
}
function showWipe() {
  const m = MP.inter, n = MP.lobby.length || playerCount(), need = Math.floor(n / 2) + 1, t = MP.wipeTally;
  const opt = (v, label, sub) => `<button class="up" data-act="mp-wvote" data-v="${v}" style="${MP.myWipe === v ? 'border-color:#5b3cff;box-shadow:0 0 0 3px rgba(91,60,255,.2)' : ''}">
    <div class="n">${label}</div><div class="d">${sub}</div><div class="c"><span>${t[v]}/${need} votes</span><span>${MP.myWipe === v ? 'YOUR VOTE' : ''}</span></div></button>`;
  showCard(`<span class="tag">Squad wiped</span>
    <h1>The climb <em>ends</em> here</h1>
    <div class="stat"><div><b>${m.reached}</b>level reached</div><div><b>${n}</b>players</div></div>
    <p>Co-op runs don't keep progress. Vote on what's next: once more than half the lobby (${need} of ${n}) agrees, it happens. A tie once everyone has voted means a retry.</p>
    <div class="shop">
      ${opt('retry', 'Retry from level 1', 'Fresh run, shared coins and upgrades reset')}
      ${opt('menu', 'Return to main menu', 'Closes the lobby for everyone')}
    </div>
    <button class="btn alt" data-act="mp-leave">Leave now</button>`);
}
function checkWipe() { // host
  if (G.state !== 'inter' || MP.inter.why !== 'wipe') return;
  const n = MP.lobby.length, need = Math.floor(n / 2) + 1, tally = { retry: 0, menu: 0 };
  for (const [pid, v] of MP.wipeVotes) if (MP.lobby.some(p => p.id === pid)) tally[v]++;
  const m = { t: 'wtally', ...tally };
  netEmit(m); onNetMsg({ id: Net.id }, m);
  if (tally.menu >= need) { netEmit({ t: 'tomenu' }); setTimeout(() => leaveMp(), 400); }
  else if (tally.retry >= need || tally.retry + tally.menu >= n) coopBegin(1, true);
}
function showInter() {
  const m = MP.inter, n = MP.lobby.length || playerCount(), need = Math.floor(n / 2) + 1;
  if (m.why === 'wipe') return showWipe();
  if (m.why === 'victory') {
    return showCard(`<span class="tag">Co-op complete</span><h1>Summit <em>conquered</em></h1>
      <p>All ${COOP_LEVELS} levels cleared, Colossus included. That's the climb.</p>
      ${Net.isHost ? '<button class="btn" data-act="mp-tolobby">Back to lobby</button>' : '<p>Waiting for the host…</p>'}<button class="btn alt" data-act="mp-leave">Leave</button>`);
  }
  const shop = UPGRADES.map(u => {
    const lv = G.up[u.k] || 0, maxed = lv >= u.max, cost = upCost(u), votes = MP.voteView[u.k] || 0, mine = MP.myVotes.has(u.k);
    return `<button class="up" data-act="mp-vote" data-k="${u.k}" ${maxed ? 'disabled' : ''} style="${mine ? 'border-color:#5b3cff;box-shadow:0 0 0 3px rgba(91,60,255,.2)' : ''}">
      <div class="n">${u.n}</div><div class="d">${u.d}</div>
      <div class="c"><span>${maxed ? 'MAXED' : '◎ ' + cost}</span><span>${votes}/${need} votes</span></div></button>`;
  }).join('');
  showCard(`<span class="tag">Level ${m.level - 1} cleared</span>
    <h1>Next up: <em>level ${m.level}</em></h1>
    <div class="stat"><div><b>◎ ${G.coins}</b>shared coins</div><div><b>${MP.readyCount}/${n}</b>ready</div></div>
    <p>Vote for upgrades. One is bought from the shared pot as soon as more than half the lobby (${need} of ${n}) votes for it and there are enough coins.</p>
    <div class="shop">${shop}</div>
    <button class="btn" data-act="mp-ready">${MP.myReady ? 'Not ready' : 'Ready'}</button>
    ${Net.isHost ? '<button class="btn alt" data-act="mp-force">Start now</button>' : ''}
    <button class="btn alt" data-act="mp-leave">Leave</button>`);
}
function tryBuyAll() { // host
  const need = Math.floor(MP.lobby.length / 2) + 1;
  for (const u of UPGRADES) {
    const v = MP.votes[u.k];
    if (!v || v.size < need) continue;
    const cost = upCost(u);
    if (G.coins >= cost && (G.up[u.k] || 0) < u.max) {
      G.coins -= cost; G.up[u.k] = (G.up[u.k] || 0) + 1; v.clear();
      pushShop(u.k);
    }
  }
}
function pushShop(bought) { // host
  const votes = {}; for (const k in MP.votes) votes[k] = MP.votes[k].size;
  const m = { t: 'shop', coins: G.coins, up: G.up, votes, ready: MP.ready.size, bought };
  netEmit(m); onNetMsg({ id: Net.id }, m);
}
function checkReady() { // host
  if (G.state === 'inter' && MP.inter.why === 'clear' && MP.ready.size >= MP.lobby.length) coopBegin(MP.inter.level);
}

// ---------- PvP ----------
function pvpBeginMatch() { // host
  MP.started = true; PVP.scores = {}; for (const p of MP.lobby) PVP.scores[p.id] = 0; PVP.round = 0;
  pvpNextRound();
}
function pvpNextRound() { // host
  const ids = MP.lobby.map(p => p.id).sort(() => Math.random() - .5), spawns = {};
  ids.forEach((id, i) => spawns[id] = [Math.round(300 + 4000 * (i + .5) / ids.length), 1500]);
  const m = { t: 'pstart', seed: 2000 + Math.floor(Math.random() * 9000), round: PVP.round + 1, spawns, scores: PVP.scores };
  netEmit(m); onPvpStart(m);
}
function onPvpStart(m) {
  MP.started = true;
  G.up = {}; computeStats(); resetWorld(m.seed);
  const s = m.spawns[Net.id] || [G.map.W / 2, G.map.H - 200];
  placePlayer(s[0], s[1]);
  equip(G.player, PVP.save.unlocked.includes(PVP.save.pick) ? PVP.save.pick : 'fists');
  PVP.scores = m.scores; PVP.round = m.round; PVP.roundOver = false; PVP.dead = new Set(); PVP.started = performance.now();
  for (const r of G.remotes.values()) { r.alive = true; r.hp = G.stats.maxHp; }
  G.plan = []; G.waveDelay = 0; G.pickTimer = 3;
  hideCard(); G.state = 'play'; G.menuOpen = false;
  banner('Round ' + m.round, 'First to ' + PVP_WIN);
  if (Net.isHost) { spawnPickup(); spawnPickup(); spawnPickup(); }
}
function pvpTick() { // host
  if (MP.lobby.length < 2) { MP.started = false; netEmit({ t: 'tolobby' }); backToLobby(); return; }
  if (PVP.roundOver || performance.now() - PVP.started < 1500) return;
  const alive = MP.lobby.filter(p => !PVP.dead.has(p.id) && (p.id === Net.id || G.remotes.has(p.id)));
  if (alive.length > 1) return;
  PVP.roundOver = true;
  const winner = alive.length ? alive[0].id : '';
  if (winner) PVP.scores[winner] = (PVP.scores[winner] || 0) + 1;
  const champ = Object.keys(PVP.scores).find(id => PVP.scores[id] >= PVP_WIN) || '';
  const m = { t: 'round', winner, scores: PVP.scores, champ };
  netEmit(m); onRound(m);
  if (!champ) setTimeout(() => { if (Net.on && MP.started) pvpNextRound(); }, 3500);
}
function onRound(m) {
  PVP.scores = m.scores; PVP.roundOver = true;
  PVP.save.coins += 1; if (m.champ === Net.id) PVP.save.coins += 5; savePvp();
  banner(m.winner ? (m.winner === Net.id ? 'You' : lobbyName(m.winner)) + ' take the round' : 'Nobody survived', m.champ ? 'Match over' : 'Next round soon · +1 PvP coin');
  if (m.champ) setTimeout(() => {
    G.state = 'inter';
    const rows = MP.lobby.slice().sort((a, b) => (m.scores[b.id] || 0) - (m.scores[a.id] || 0))
      .map(p => `<div style="color:${p.color};-webkit-text-stroke:.4px #1b2233"><b>${m.scores[p.id] || 0}</b>${esc(p.name)}</div>`).join('');
    showCard(`<span class="tag">Match over</span><h1>${m.champ === Net.id ? 'You <em>win</em>' : esc(lobbyName(m.champ)) + ' <em>wins</em>'}</h1>
      <div class="stat">${rows}</div>
      <p>${m.champ === Net.id ? '+5 PvP coins for the win, plus 1 per round played.' : '+1 PvP coin per round played.'} You have ◎ ${PVP.save.coins} to spend on weapon unlocks in the lobby.</p>
      ${Net.isHost ? '<button class="btn" data-act="mp-tolobby">Back to lobby</button>' : '<p>Waiting for the host…</p>'}<button class="btn alt" data-act="mp-leave">Leave</button>`);
  }, 1800);
}
function pvpHUD() {
  $('lvl').textContent = 'ROUND ' + (PVP.round || 1);
  const mine = PVP.scores[Net.id] || 0;
  $('pips').innerHTML = Array.from({ length: PVP_WIN }, (_, i) => `<i class="${i < mine ? 'done' : ''}"></i>`).join('');
  $('subw').innerHTML = MP.lobby.map(p => `<span style="color:${p.color};-webkit-text-stroke:.3px #1b2233">${esc(p.id === Net.id ? 'You' : p.name)} ${PVP.scores[p.id] || 0}</span>`).join(' · ');
  const alive = allTargets().length;
  $('left').textContent = G.player.alive ? alive + ' alive · first to ' + PVP_WIN : 'Spectating until next round';
}

// ---------- per-frame sync ----------
function interpEnemies(dt) {
  for (const e of G.enemies) {
    e.t += dt; e.flash -= dt;
    if (e.tx === undefined) continue;
    e.age = (e.age || 0) + dt;
    const k = Math.min(1, dt * 12), lead = Math.min(e.age, .2);
    e.x += (e.tx + e.vx * lead - e.x) * k; e.y += (e.ty + e.vy * lead - e.y) * k;
    if (e.state === 'fire' && !e.boss) emitFlames(e);
  }
}

function mpTick(dt) {
  for (const r of G.remotes.values()) {
    if (r.tx === undefined) continue;
    r.age += dt; r.flash -= dt;
    const lead = Math.min(r.age, .2), k = Math.min(1, dt * 15);
    r.x += (r.tx + r.vx * lead - r.x) * k; r.y += (r.ty + r.vy * lead - r.y) * k;
    r.trail.push({ x: r.x, y: r.y }); if (r.trail.length > 14) r.trail.shift();
    if (G.state !== 'play' || !r.alive) continue;
    if (r.fl) for (let i = 0; i < 2; i++) {
      const a = r.aim + rand(-.18, .18), s = rand(620, 780);
      G.projs.push({ x: r.x + Math.cos(r.aim) * 24, y: r.y + Math.sin(r.aim) * 24, vx: Math.cos(a) * s + r.vx * .6, vy: Math.sin(a) * s + r.vy * .6, dmg: 0, r: 7, life: .5, owner: 'r', kind: 'flame', col: WEAPONS.flamer.col });
    }
    if (Net.isHost && r.ge) { // their grapple yanks light enemies toward them
      const e = enemyById(r.ge);
      if (e && !e.boss && e.card.hi < 2) { const dx = r.x - e.x, dy = r.y - e.y, d = hyp(dx, dy) || 1; e.vx += dx / d * 2600 * dt; e.vy += dy / d * 2600 * dt; }
    }
  }
  if (!Net.isHost && G.waveDelay > 0) G.waveDelay -= dt;
  if (G.state === 'play') {
    const p = G.player;
    MP.sendT -= dt;
    if (MP.sendT <= 0) {
      MP.sendT = 1 / 30;
      const g = p.grapple;
      const gx = g ? (g.e ? g.e.x : g.rp ? g.rp.x : g.x) : 0, gy = g ? (g.e ? g.e.y : g.rp ? g.rp.y : g.y) : 0;
      sendAll({
        t: 'ps', x: Math.round(p.x), y: Math.round(p.y), vx: Math.round(p.vx), vy: Math.round(p.vy), a: +p.aim.toFixed(3), w: p.wkey,
        hp: Math.ceil(Math.max(0, p.hp)), mh: G.stats.maxHp, al: p.alive ? 1 : 0, fl: p.flaming ? 1 : 0,
        g: g ? [Math.round(gx), Math.round(gy)] : 0, ge: g && g.e ? g.e.id : 0, b: p.beam ? [Math.round(p.beam.x2), Math.round(p.beam.y2)] : 0,
      }, false);
    }
    if (Net.isHost) {
      MP.snapT -= dt;
      if (MP.snapT <= 0 && G.enemies.length) {
        MP.snapT = 1 / 15;
        sendAll({ t: 'snap', c: G.coins, e: G.enemies.map(e => [e.id, Math.round(e.x), Math.round(e.y), Math.round(e.vx), Math.round(e.vy), +e.aim.toFixed(2), Math.max(0, STATE_CODES.indexOf(e.state)), +(e.wind || 0).toFixed(2), Math.round(e.hp), e.phase || 0]) }, false);
      }
      if (MP.mode === 'coop') coopTick(dt); else pvpTick();
    }
  }
  // flush batched messages
  const de = Object.entries(Net.dmgBatch);
  if (de.length) { sendHost({ t: 'de', l: de.map(([id, b]) => [+id, +b.d.toFixed(1), Math.round(b.kx), Math.round(b.ky)]) }); Net.dmgBatch = {}; }
  for (const [id, b] of Object.entries(Net.hitBatch)) sendTo(id, { t: 'hit', d: +b.d.toFixed(1), kx: Math.round(b.kx), ky: Math.round(b.ky) });
  Net.hitBatch = {};
  if (Net.epBatch.length) { sendAll({ t: 'ep', l: Net.epBatch }); Net.epBatch = []; }
}
