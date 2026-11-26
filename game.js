// ---------- state ----------
const G = {
  state: 'title', mode: 'solo', level: 1, subIdx: 0, plan: [], map: null, player: null,
  enemies: [], projs: [], parts: [], fx: [], texts: [], pickups: [], spawning: [], hazards: [],
  remotes: new Map(), nextId: 0,
  pickTimer: 0, waveDelay: 0, waveActive: false, cam: { x: 0, y: 0, zoom: 1 }, shake: 0, hurtFlash: 0,
  coins: 0, runCoins: 0, best: 1, up: {}, stats: {}, menuOpen: false,
};

const UPGRADES = [
  { k: 'hp', n: 'Vitality', d: '+20 max health', base: 25, max: 10 },
  { k: 'dmg', n: 'Power', d: '+12% damage with every weapon', base: 30, max: 10 },
  { k: 'spawn', n: 'Armory', d: 'Weapons drop 25% more often', base: 25, max: 8 },
  { k: 'grapple', n: 'Long Line', d: '+10% grapple range and reel speed', base: 20, max: 8 },
  { k: 'accel', n: 'Sprinter', d: '+12% acceleration, +5% run speed', base: 25, max: 8 },
  { k: 'coin', n: 'Greed', d: '+15% coins from kills', base: 35, max: 8 },
  { k: 'regen', n: 'Second Wind', d: 'Heal 2 hp/s after 3s unhurt', base: 40, max: 6 },
  { k: 'start', n: 'Loadout', d: 'Start every attempt holding a random weapon', base: 60, max: 1 },
];
const upCost = u => Math.round(u.base * Math.pow(1.55, G.up[u.k] || 0));

function computeStats() {
  const u = k => G.up[k] || 0;
  G.stats = {
    maxHp: (G.mode === 'pvp' ? 150 : 100) + 20 * u('hp'), dmg: 1 + .12 * u('dmg'), spawn: 1 + .25 * u('spawn'),
    grapple: 1 + .1 * u('grapple'), accel: 1 + .12 * u('accel'), coin: 1 + .15 * u('coin'), regen: 2 * u('regen'),
  };
}
const SAVE_KEY = 'grappleRush.v1';
function save() { if (G.mode !== 'solo') return; try { localStorage.setItem(SAVE_KEY, JSON.stringify({ level: G.level, coins: G.coins, up: G.up, best: G.best })); } catch (e) {} }
function load() {
  Object.assign(G, { level: 1, coins: 0, up: {}, best: 1 });
  try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); if (s) Object.assign(G, { level: s.level || 1, coins: s.coins || 0, up: s.up || {}, best: s.best || 1 }); } catch (e) {}
  computeStats();
}

// ---------- multiplayer-aware helpers ----------
const isAuth = () => G.mode === 'solo' || Net.isHost;            // this machine runs enemies, waves and pickups
const playerCount = () => 1 + G.remotes.size;
function allTargets() {
  const t = [];
  if (G.player && G.player.alive) t.push(G.player);
  for (const r of G.remotes.values()) if (r.alive) t.push(r);
  return t;
}
function nearestTarget(e) {
  let best = null, bd = Infinity;
  for (const t of allTargets()) { const d = hyp(t.x - e.x, t.y - e.y); if (d < bd) { bd = d; best = t; } }
  return best;
}
function camFocus() {
  if (G.player.alive || G.mode === 'solo') return G.player;
  return [...G.remotes.values()].find(r => r.alive) || G.player;
}
function announce(t, s) { banner(t, s); netEmit({ t: 'bn', a: t, b: s }); }

// PvP: damage another player. Batched per frame so beams and flames don't flood the connection.
function hitRemote(r, dmg, kx, ky) {
  const b = Net.hitBatch[r.id] || (Net.hitBatch[r.id] = { d: 0, kx: 0, ky: 0 });
  b.d += dmg; b.kx += kx; b.ky += ky;
  r.flash = .06;
}

// ---------- shared effects ----------
function spark(x, y, col, n, spd) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU, s = Math.random() * spd;
    G.parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: rand(.25, .55), max: .55, col, size: rand(3, 7) });
  }
}
function floatText(x, y, s, col) { G.texts.push({ x, y, s, col, life: 1 }); }

function damageEnemy(e, dmg, kx, ky, quiet) {
  if (e.dead) return;
  e.flash = .06;
  if (!quiet) spark(e.x, e.y, e.card.s.col, 3, 200);
  if (!isAuth()) {
    // clients report damage to the host, which owns enemy health
    const b = Net.dmgBatch[e.id] || (Net.dmgBatch[e.id] = { d: 0, kx: 0, ky: 0 });
    b.d += dmg; b.kx += kx; b.ky += ky;
    return;
  }
  applyEnemyDamage(e, dmg, kx, ky);
}
function applyEnemyDamage(e, dmg, kx, ky) {
  if (e.dead) return;
  e.hp -= dmg; e.flash = .06;
  const k = e.boss ? .1 : 18 / e.r;
  e.vx += kx * k; e.vy += ky * k;
  if (e.hp > 0) return;
  e.dead = true;
  const c = Math.ceil(e.card.cost * 3 * G.stats.coin);
  G.coins += c; G.runCoins += c;
  killFx(e, c);
  netEmit({ t: 'kill', id: e.id, c });
  if (e.boss === 'colossus') for (const o of G.enemies) if (!o.dead) { o.dead = true; killFx(o, 0); netEmit({ t: 'kill', id: o.id, c: 0 }); }
}
function killFx(e, c) {
  if (c) floatText(e.x, e.y - e.r - 10, '+' + c + ' ◎', '#b77d00');
  spark(e.x, e.y, e.card.s.col, Math.min(80, 18 + e.r), 420); spark(e.x, e.y, GOLD, 6, 260);
  G.shake = Math.max(G.shake, 4 + e.r / 6);
}

function hurtPlayer(dmg, ifr, kx, ky, by) {
  const p = G.player;
  if (G.state !== 'play' || !p.alive || (ifr > 0 && p.iframes > 0)) return;
  p.hp -= dmg; p.lastHit = 0;
  if (by) p.lastBy = by;
  if (ifr > 0) { p.iframes = ifr; p.vx += kx * .25; p.vy += ky * .25; G.shake = Math.max(G.shake, 7); G.hurtFlash = .25; }
  if (p.hp <= 0) {
    if (G.mode === 'solo') die();
    else { p.alive = false; p.hp = 0; spark(p.x, p.y, myColor(), 40, 500); mpLocalDeath(); }
  }
}

function explode(x, y, R, dmg) {
  for (const e of G.enemies) {
    const d = hyp(e.x - x, e.y - y);
    if (d < R + e.r) damageEnemy(e, dmg * (1 - .5 * d / (R + e.r)), (e.x - x) / (d || 1) * 500, (e.y - y) / (d || 1) * 500 - 150);
  }
  for (const r of pvpTargets()) {
    const d = hyp(r.x - x, r.y - y);
    if (d < R + 16) hitRemote(r, dmg * PVP_DMG * (1 - .5 * d / (R + 16)), (r.x - x) / (d || 1) * 900, (r.y - y) / (d || 1) * 900 - 300);
  }
  const p = G.player, d = hyp(p.x - x, p.y - y);
  if (d < R) { const f = 1150 * (1 - d / R) + 250; p.vx += (p.x - x) / (d || 1) * f; p.vy += (p.y - y) / (d || 1) * f; } // rocket jump, no self damage
  explodeFx(x, y, R);
  netEmit({ t: 'boom', x: Math.round(x), y: Math.round(y), r: R });
}
function explodeFx(x, y, R) {
  G.fx.push({ kind: 'boom', x, y, r: R, t: .3, max: .3 });
  spark(x, y, FIRE, 26, 520); spark(x, y, GOLD, 10, 300);
  G.shake = Math.max(G.shake, 12);
}

function resetWorld(seed) {
  G.map = genMap(seed);
  G.enemies = []; G.projs = []; G.parts = []; G.fx = []; G.texts = []; G.pickups = []; G.spawning = []; G.hazards = [];
}
function placePlayer(x, y) {
  while (!pointFree(x, y, 30, G.map.rects)) x += 40;
  G.player = makePlayer(x, y);
  G.cam.x = x; G.cam.y = y; G.cam.zoom = CH / 1050;
}

// ---------- solo level flow ----------
function startLevel() {
  computeStats();
  resetWorld(G.level); G.plan = levelPlan(G.level); G.subIdx = 0;
  G.runCoins = 0;
  placePlayer(G.map.W / 2, G.map.H - 140);
  if (G.up.start) equip(G.player, pick(SPAWNABLE));
  spawnPickup(); spawnPickup(); G.pickTimer = 4;
  G.waveDelay = 2; G.waveActive = false;
}

function updateWaves(dt) {
  if (G.waveDelay > 0) {
    G.waveDelay -= dt;
    if (G.waveDelay <= 0) { queueWave(G.plan[G.subIdx]); G.waveActive = true; }
  } else if (G.waveActive && !G.enemies.length && !G.spawning.length) {
    G.waveActive = false; G.subIdx++;
    if (G.subIdx >= G.plan.length) return levelCleared();
    G.waveDelay = 1.8;
    banner('Subwave ' + (G.subIdx + 1), G.plan[G.subIdx] + ' DP incoming');
  }
}

function die() {
  G.state = 'dead'; G.player.grapple = null; save();
  showCard(`<span class="tag">Attempt over</span>
    <h1>You fell on <em>level ${G.level}</em></h1>
    <div class="stat"><div><b>${G.subIdx + 1}/${G.plan.length}</b>subwave reached</div><div><b>+${G.runCoins}</b>coins this attempt</div><div><b>${G.coins}</b>coins to spend</div></div>
    <p>Your cleared levels stay cleared. The next attempt restarts level ${G.level} from subwave 1.</p>
    ${shopHTML()}
    <button class="btn" data-act="retry">Retry level ${G.level}</button><button class="btn alt" data-act="menu">Menu</button>`);
}

function levelCleared() {
  G.level++; G.best = Math.max(G.best, G.level); G.state = 'cleared'; save();
  showCard(`<span class="tag">Level ${G.level - 1} cleared</span>
    <h1>Onward to <em>level ${G.level}</em></h1>
    <div class="stat"><div><b>+${G.runCoins}</b>coins this level</div><div><b>${G.coins}</b>coins to spend</div><div><b>${levelPlan(G.level).length}</b>subwaves next</div></div>
    ${shopHTML()}
    <button class="btn" data-act="next">Start level ${G.level}</button>`);
}

// ---------- UI ----------
const $ = id => document.getElementById(id);
const overlay = $('overlay'), card = $('card');
let bannerT = 0;
function banner(t, sub) { $('banner').innerHTML = `<span class="big">${t}</span>` + (sub ? `<small>${sub}</small>` : ''); $('banner').style.opacity = 1; bannerT = 1.8; }
function showCard(html) { card.innerHTML = html; overlay.classList.remove('hidden'); }
function hideCard() { overlay.classList.add('hidden'); }

function shopHTML() {
  return `<h2 style="margin-top:14px">Upgrades</h2><div class="shop">${UPGRADES.map(u => {
    const lv = G.up[u.k] || 0, maxed = lv >= u.max, cost = upCost(u);
    return `<button class="up" data-up="${u.k}" ${maxed || G.coins < cost ? 'disabled' : ''}>
      <div class="n">${u.n}</div><div class="d">${u.d}</div>
      <div class="c"><span>${maxed ? 'MAXED' : '◎ ' + cost}</span><span class="lv">${Array.from({ length: Math.min(u.max, 10) }, (_, i) => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')}</span></div></button>`;
  }).join('')}</div>`;
}

function swatch(c) { return `<span style="display:inline-block;width:12px;height:12px;border-radius:4px;background:${c};vertical-align:-1px"></span>`; }
function showTitle() {
  G.state = 'title';
  showCard(`<span class="tag">A momentum arena</span>
    <h1>Grapple <em>Rush</em></h1>
    <p>Top speed is huge but your legs are slow to get there, and standing still in a crowd gets you killed fast. Keep moving: swing on the hook, chain jumps, and grab whatever weapon drops. Clear every subwave to finish a level; die and you restart that level from subwave 1.</p>
    <div class="cols">
      <div class="keys">
        <kbd>A / D</kbd><span>Run (slow to build, fast at the top)</span>
        <kbd>W / Space</kbd><span>Jump, wall jump, one air jump (jumping off the rope uses it; landing or grappling restores it)</span>
        <kbd>S / Down</kbd><span>Drop through a ledge, dive in the air</span>
        <kbd>Right mouse / Q</kbd><span>Hold to grapple any surface, enemy or player (you can attack while attached)</span>
        <kbd>Left mouse</kbd><span>Use weapon (sword hits harder the faster you move)</span>
        <kbd>E</kbd><span>Swap to a weapon on the floor</span>
        <kbd>Esc</kbd><span>Pause or leave</span>
      </div>
      <div class="legend">
        <b>Reading enemies</b><br>
        <b>Health</b> sets size: small, standard, large, huge boss.<br>
        <b>Speed</b> sets colour: ${swatch('#2a7de1')} slow ${swatch('#16a36a')} standard ${swatch('#ff8a00')} fast ${swatch('#e5245e')} very fast.<br>
        <b>Movement</b> sets shape: blocks with feet walk and climb, winged diamonds fly.<br>
        <b>Weapon</b> is the thing they hold: sword, spear, flamer or twin barrel shotgun, rifle, long scoped sniper (the laser goes solid just before it fires).<br>
        <b>Stat boosts</b> add spinning gold rings, one per tier.<br>
        Light floating ledges can be jumped up through; dark stone is solid.
      </div>
    </div>
    <div class="stat"><div><b>${G.level}</b>solo level</div><div><b>${G.coins}</b>solo coins</div></div>
    ${colorPickerHTML()}
    ${shopHTML()}
    <button class="btn" data-act="play">${G.level > 1 ? 'Continue solo · level ' + G.level : 'Play solo'}</button>
    <button class="btn" data-act="mp-coop" style="background:#16a36a;box-shadow:0 10px 24px rgba(22,163,106,.35)">Co-op</button>
    <button class="btn" data-act="mp-pvp" style="background:#e5245e;box-shadow:0 10px 24px rgba(229,36,94,.35)">PvP</button>
    <button class="btn alt" data-act="reset">Reset solo progress</button>`);
}

card.addEventListener('click', ev => {
  const u = ev.target.closest('[data-up]'), b = ev.target.closest('[data-act]');
  if (u && G.mode === 'solo') {
    const up = UPGRADES.find(x => x.k === u.dataset.up), cost = upCost(up);
    if (G.coins >= cost && (G.up[up.k] || 0) < up.max) {
      G.coins -= cost; G.up[up.k] = (G.up[up.k] || 0) + 1; computeStats(); save();
      ({ dead: die, cleared: () => { G.level--; levelCleared(); }, title: showTitle })[G.state]?.();
    }
    return;
  }
  if (!b) return;
  const act = b.dataset.act;
  Input.mouse.l = false;
  if (act === 'pick-color') return setColor(b.dataset.c);
  if (act.startsWith('mp')) return mpAction(act, b);
  if (act === 'play' || act === 'resume') { if (act === 'play') startLevel(); hideCard(); G.state = 'play'; G.menuOpen = false; if (act === 'play') banner('Level ' + G.level, G.plan.length + ' subwaves'); }
  if (act === 'retry' || act === 'next') { startLevel(); hideCard(); G.state = 'play'; banner('Level ' + G.level, G.plan.length + ' subwaves'); }
  if (act === 'menu') { startLevel(); showTitle(); }
  if (act === 'reset' && confirm('Reset all solo levels, coins and upgrades?')) {
    Object.assign(G, { level: 1, coins: 0, up: {}, best: 1 }); save(); computeStats(); startLevel(); showTitle();
  }
});

function updateHUD(dt) {
  const p = G.player, S = G.stats;
  $('hpfill').style.width = Math.max(0, p.hp / S.maxHp * 100) + '%';
  $('hptext').textContent = (p.alive ? Math.max(0, Math.ceil(p.hp)) : 0) + ' / ' + S.maxHp;
  $('coinv').textContent = G.mode === 'pvp' ? PVP.save.coins : G.coins;
  if (G.mode === 'pvp') pvpHUD();
  else {
    $('lvl').textContent = 'LEVEL ' + G.level + (G.mode === 'coop' ? ' / ' + COOP_LEVELS : '');
    $('pips').innerHTML = G.plan.map((_, i) => `<i class="${i < G.subIdx ? 'done' : i === G.subIdx ? 'cur' : ''}"></i>`).join('');
    const cur = G.plan[G.subIdx];
    $('subw').textContent = 'Subwave ' + Math.min(G.subIdx + 1, G.plan.length) + '/' + G.plan.length + ' · ' + (typeof cur === 'string' ? 'BOSS' : (cur || 0) + ' DP');
    const left = G.enemies.length + G.spawning.length;
    $('left').textContent = !p.alive ? 'Spectating · back when the subwave clears' : G.waveDelay > 0 ? 'Next wave in ' + Math.max(0, G.waveDelay).toFixed(1) + 's' : left + ' enemies left';
  }
  const W = WEAPONS[p.wkey];
  $('wname').textContent = W.name; $('wname').style.color = W.col;
  $('wammo').textContent = p.ammo === Infinity ? '∞' : (W.type === 'beam' || W.type === 'flame') ? p.ammo.toFixed(1) + 's' : p.ammo;
  const sp = hyp(p.vx, p.vy);
  $('spd').textContent = Math.round(sp);
  $('spdbar').style.width = Math.min(100, sp / PHYS.MAX_SPEED * 100) + '%';
  bannerT -= dt; if (bannerT <= 0) $('banner').style.opacity = 0;
}

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(.033, (now - last) / 1000); last = now;
  step(dt, true);
  requestAnimationFrame(frame);
}

// Browsers stop animation frames in hidden tabs, which would freeze the host's enemies for everyone.
// A worker timer isn't paused the same way, so it keeps a multiplayer game ticking (without drawing) while hidden.
try {
  const ticker = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)'], { type: 'text/javascript' })));
  ticker.onmessage = () => {
    if (!document.hidden || !Net.on) return;
    const now = performance.now(), dt = Math.min(.05, (now - last) / 1000); last = now;
    step(dt, false);
  };
} catch (e) { console.warn('Background ticking unavailable', e); }

function step(dt, draw) {
  if (G.state === 'play' && keyHit('Escape', 'KeyP')) {
    if (G.mode === 'solo') {
      G.state = 'paused';
      showCard(`<span class="tag">Paused</span><h1>Catch your <em>breath</em></h1><button class="btn" data-act="resume">Resume</button><button class="btn alt" data-act="menu">Quit to menu</button>`);
    } else if (!G.menuOpen) {
      // multiplayer keeps running underneath
      G.menuOpen = true;
      showCard(`<span class="tag">Match running</span><h1>Still <em>live</em></h1><p>The game keeps going while this is open.</p><button class="btn" data-act="resume">Back to it</button><button class="btn alt" data-act="mp-leave">Leave lobby</button>`);
    }
  }
  if (G.state === 'play') {
    updatePlayer(dt);
    if (isAuth()) for (const e of G.enemies) updateEnemy(e, dt);
    else interpEnemies(dt);
    updateProjs(dt);
    updateHazards(dt);
    G.enemies = G.enemies.filter(e => !e.dead);
    updatePickups(dt);
    if (isAuth()) updateSpawning(dt);
    else { for (const s of G.spawning) s.t -= dt; G.spawning = G.spawning.filter(s => s.t > 0); }
    if (G.mode === 'solo') updateWaves(dt);
  }
  if (Net.on) mpTick(dt);
  if (G.state !== 'title' && G.state !== 'paused') {
    for (const q of G.parts) { q.x += q.vx * dt; q.y += q.vy * dt; q.vx *= .92; q.vy *= .92; q.life -= dt; }
    for (const f of G.fx) f.t -= dt;
    for (const t of G.texts) { t.y -= 40 * dt; t.life -= dt; }
    G.parts = G.parts.filter(q => q.life > 0); G.fx = G.fx.filter(f => f.t > 0); G.texts = G.texts.filter(t => t.life > 0);
  }
  if (draw) {
    updateCamera(dt);
    render();
    if (G.hurtFlash > 0) { G.hurtFlash -= dt; ctx.fillStyle = `rgba(229,36,94,${G.hurtFlash * .8})`; ctx.fillRect(0, 0, CW, CH); }
    updateHUD(dt);
  }
  Input.pressed = {}; Input.mouse.rPressed = false;
}

load();
startLevel();
showTitle();
requestAnimationFrame(frame);
