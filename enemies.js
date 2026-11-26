// ---------- enemy archetypes (DP = difficulty points) ----------
const HEALTH = [
  { n: 'Low', dp: .5, hp: 22, r: 13 },
  { n: 'Standard', dp: 1, hp: 45, r: 18 },
  { n: 'High', dp: 3, hp: 135, r: 26 },
  { n: 'Boss', dp: 10, hp: 560, r: 44 },
];
const SPEED = [
  { n: 'Slow', dp: 1, v: 140, col: '#2a7de1' },
  { n: 'Standard', dp: 1.5, v: 245, col: '#16a36a' },
  { n: 'Fast', dp: 2, v: 360, col: '#ff8a00' },
  { n: 'Very Fast', dp: 2.5, v: 500, col: '#e5245e' },
];
const MOVE = [{ n: 'Ground', dp: 0 }, { n: 'Flying', dp: 2 }];
const EWEAP = [
  { n: 'Sword', dp: 0, range: 46, kind: 'melee', dmg: 22, cd: .7, wind: .2, reach: 48 },
  { n: 'Spear', dp: 1, range: 104, kind: 'melee', dmg: 28, cd: .9, wind: .28, reach: 108 },
  { n: 'Flamer/Shotgun', dp: 1.5, range: 220, kind: 'short', dmg: 9, cd: 1.0, wind: .18 },
  { n: 'Rifle', dp: 2.5, range: 560, kind: 'rifle', dmg: 11, cd: .8, wind: .14 },
  { n: 'Sniper', dp: 3, range: 950, kind: 'sniper', dmg: 45, cd: 1.7, wind: .55 },
];
const BOOST = [{ m: 1, from: 1 }, { m: 1.5, from: 6 }, { m: 2, from: 10 }];
const E_JUMP = 820, E_REACH = 270; // enemy jump speed and the platform height it can reach

// Every legal combination for a level, with its DP cost
function buildCards(level) {
  const cards = [];
  HEALTH.forEach((h, hi) => {
    if ((hi === 2 && level < 2) || (hi === 3 && level < 4)) return;
    SPEED.forEach(s => MOVE.forEach(m => EWEAP.forEach(w => BOOST.forEach(b => {
      if (level < b.from) return;
      const cost = (h.dp + s.dp + m.dp + w.dp) * b.m * b.m;
      // keep costs on the 0.5 grid so a subwave can always hit its threshold exactly
      if (Math.abs(cost * 2 - Math.round(cost * 2)) > 1e-6) return;
      cards.push({ h, hi, s, m, w, b, cost: Math.round(cost * 2) / 2 });
    }))));
  });
  return cards;
}

// Fill a subwave so its enemies' DP sums exactly to the threshold.
// The cheapest enemy costs 1.5, so never leave a remainder of 0.5 or 1 that nothing could fill.
function genWave(threshold, level) {
  const cards = buildCards(level), out = [];
  let rem = threshold;
  while (rem > 1e-6) {
    const fit = cards.filter(c => { const left = rem - c.cost; return left > -1e-6 && (left < 1e-6 || left >= 1.5 - 1e-6); });
    if (!fit.length) break;
    let c;
    if (out.length < 12) c = pick(fit);
    else { fit.sort((a, b) => b.cost - a.cost); c = pick(fit.slice(0, 6)); }
    out.push(c); rem -= c.cost;
  }
  return out;
}

function levelPlan(level) {
  const subs = Math.min(3 + Math.floor((level - 1) / 2), 7);
  const base = 6 + 4.5 * (level - 1) + Math.max(0, level - 5) * 2.5;
  return Array.from({ length: subs }, (_, i) => Math.max(1.5, Math.round(base * (1 + .3 * i) * 2) / 2));
}

function makeEnemy(card, x, y, id) {
  const b = card.b.m, r = card.h.r * (1 + (b - 1) * .3);
  const flying = card.m.n === 'Flying';
  return {
    id: id || ++G.nextId,
    card, x, y, py: y, vx: 0, vy: 0, r, w: r * 2, h: r * 2, vault: r * 2 + 4, noClimb: 0, climbT: 0, dropT: 0,
    hp: card.h.hp * b, maxHp: card.h.hp * b, spd: card.s.v * Math.sqrt(b) * (flying ? .8 : 1),
    flying, wp: card.w, dm: b, goal: null, step: null, stepT: 0, thinkT: Math.random() * .3,
    variant: card.w.kind === 'short' ? (Math.random() < .5 ? 'flamer' : 'shotgun') : null,
    cd: rand(.4, 1.1), wind: 0, state: 'idle', fire: 0, burst: 0, burstT: 0,
    aim: 0, face: 1, flash: 0, t: Math.random() * 10,
  };
}

// ---------- pathing ----------
// Picks a goal point a few times a second: melee chase the player, ranged look for a spot with line of sight.
function think(e) {
  const p = e.tgt, rects = G.map.rects, ranged = e.wp.kind !== 'melee', range = e.wp.range;
  if (!p) { e.goal = null; return; }
  const dist = hyp(p.x - e.x, p.y - e.y), los = lineOfSight(e.x, e.y, p.x, p.y, rects);
  if (e.flying) {
    if (!ranged && los) { e.goal = { x: p.x, y: p.y }; return; }
    if (ranged && los && dist < range * .9) { e.goal = null; return; }
    let best = null, bs = Infinity;
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * TAU, rr = ranged ? range * rand(.4, .8) : rand(90, 280);
      const x = p.x + Math.cos(a) * rr, y = p.y + Math.sin(a) * rr - (ranged ? 80 : 0);
      if (x < 40 || x > G.map.W - 40 || y < 40 || y > G.map.H - 120) continue;
      if (!pointFree(x, y, e.r + 6, rects) || !lineOfSight(x, y, p.x, p.y, rects)) continue;
      const s = hyp(x - e.x, y - e.y) + (lineOfSight(e.x, e.y, x, y, rects) ? 0 : 900);
      if (s < bs) { bs = s; best = { x, y }; }
    }
    e.goal = best || { x: p.x, y: p.y - 160 };
    return;
  }
  if (!ranged) { e.goal = { x: p.x, y: p.y }; return; }
  if (los && dist < range * .95) { e.goal = null; return; }
  // ranged ground: nearest standing spot that sees the player and is within range
  let best = null, bs = Infinity;
  for (const r of G.map.surfs) {
    const xs = r.floor ? [p.x - range * .6, p.x - range * .3, p.x + range * .3, p.x + range * .6, e.x]
      : [r.x + 14, r.x + r.w / 2, r.x + r.w - 14];
    for (const x of xs) {
      if (x < r.x + 10 || x > r.x + r.w - 10 || x < 40 || x > G.map.W - 40) continue;
      const y = r.y - e.h / 2 - 2, d = hyp(x - p.x, y - p.y);
      if (d > range * .9 || d < 70 || !pointFree(x, y, e.r * .9, rects) || !lineOfSight(x, y, p.x, p.y, rects)) continue;
      const s = Math.abs(x - e.x) + Math.max(0, e.y - y) * 2 + Math.max(0, y - e.y) * .5;
      if (s < bs) { bs = s; best = { x, y }; }
    }
  }
  e.goal = best || { x: p.x, y: p.y };
}

// Choose a platform or pillar top to hop onto that brings the enemy closer to its goal.
function pickStep(e, g) {
  const bottom = e.y + e.h / 2, here = hyp(g.x - e.x, g.y - e.y);
  let best = null, bs = Infinity;
  for (const r of G.map.surfs) {
    if (r === e.groundRect || r.floor) continue;
    const rise = bottom - r.y;
    if (rise < 30 || (r.plat && rise > E_REACH)) continue; // pillars can be climbed at any height
    const x = clamp(g.x, r.x + 15, r.x + r.w - 15);
    const s = hyp(x - g.x, r.y - g.y) + Math.abs(x - e.x) * .5;
    if (s < bs) { bs = s; best = { x, r }; }
  }
  return best && bs < here + 60 ? best : null;
}

function groundNav(e) {
  const p = e.tgt || e, g = e.goal;
  if (!g) { const dx = p.x - e.x; return { dir: Math.abs(dx) < e.wp.range * .35 ? -Math.sign(dx) : 0, jump: false }; }
  const gx = g.x - e.x, gy = g.y - e.y;
  let dir = Math.abs(gx) > 18 ? Math.sign(gx) : 0, jump = false;
  if (e.onGround) {
    if (gy < -60) {
      if (!e.step || e.stepT <= 0) { e.step = pickStep(e, g); e.stepT = .5; }
      const s = e.step;
      if (s) {
        dir = Math.abs(s.x - e.x) > 12 ? Math.sign(s.x - e.x) : 0;
        if (s.r.plat && e.x > s.r.x - 10 && e.x < s.r.x + s.r.w + 10) jump = true;
      }
    } else {
      e.step = null;
      if (gy > 60 && e.groundRect && e.groundRect.plat && Math.abs(gx) < 300) e.dropT = .3;
    }
  } else if (e.step) dir = Math.abs(e.step.x - e.x) > 12 ? Math.sign(e.step.x - e.x) : dir;
  return { dir, jump };
}

function updateEnemy(e, dt) {
  if (e.boss) return updateBoss(e, dt);
  const rects = G.map.rects, wp = e.wp;
  e.t += dt; e.flash -= dt; e.dropT -= dt; e.stepT -= dt; e.thinkT -= dt;
  e.tgt = nearestTarget(e);
  if (e.thinkT <= 0) { think(e); e.thinkT = rand(.3, .45); }
  const p = e.tgt || { x: e.x, y: e.y - 1 };
  const dx = p.x - e.x, dy = p.y - e.y, dist = hyp(dx, dy), sx = Math.sign(dx) || 1;
  const los = !!e.tgt && dist < wp.range + 200 && lineOfSight(e.x, e.y, p.x, p.y, rects);
  e.face = sx;
  // movement
  if (e.flying) {
    const g = e.goal || { x: e.x + Math.sin(e.t) * 40, y: e.y + Math.sin(e.t * 1.7) * 30 };
    const ddx = g.x - e.x, ddy = g.y - e.y, dd = hyp(ddx, ddy) || 1;
    const k = Math.min(1, dd / 120);
    e.vx += (ddx / dd * e.spd * k - e.vx) * Math.min(1, 2.5 * dt);
    e.vy += (ddy / dd * e.spd * k - e.vy) * Math.min(1, 2.5 * dt);
  } else {
    const nav = groundNav(e);
    e.vx += clamp(nav.dir * e.spd - e.vx, -1500 * dt, 1500 * dt);
    // wall climbing: walk up any wall in the way, vault over the top (handled in collide)
    e.noClimb -= dt;
    if (nav.dir && e.wall === nav.dir && e.noClimb <= 0) {
      e.vy = -Math.max(170, e.spd * .8); e.climbT += dt;
      if (e.climbT > 3) { e.noClimb = 1.5; e.climbT = 0; } // stuck under a ceiling: let go
    } else {
      e.climbT = 0;
      e.vy += PHYS.GRAV * dt;
      if (nav.jump && e.onGround) e.vy = -E_JUMP;
    }
  }
  const steps = Math.max(1, Math.ceil(hyp(e.vx, e.vy) * dt / 12));
  let wall = 0, ground = false, gr = null;
  for (let i = 0; i < steps; i++) {
    e.py = e.y;
    e.x += e.vx * dt / steps; e.y += e.vy * dt / steps; collide(e, rects);
    if (e.wall) wall = e.wall; if (e.onGround) { ground = true; gr = e.groundRect; }
  }
  e.wall = wall; e.onGround = ground; e.groundRect = gr;

  // attacks
  e.cd -= dt;
  if (e.state === 'idle' && e.cd <= 0 && los && dist < wp.range + e.r + 16) {
    e.state = 'wind'; e.wind = wp.wind; e.aim = Math.atan2(dy, dx);
  }
  if (e.state === 'wind') {
    if (!(wp.kind === 'sniper' && e.wind < .12)) e.aim = Math.atan2(dy, dx);
    e.wind -= dt;
    if (e.wind <= 0) { enemyAttack(e); e.cd = wp.cd * rand(.8, 1.2); }
  }
  if (e.state === 'fire') {
    e.fire -= dt; e.aim = Math.atan2(dy, dx);
    emitFlames(e);
    if (e.fire <= 0) e.state = 'idle';
  }
  if (e.state === 'burst') {
    e.burstT -= dt;
    if (e.burstT <= 0) {
      e.aim = Math.atan2(dy, dx);
      enemyShot(e, e.aim + rand(-.04, .04), 1650, wp.dmg * e.dm, 5);
      e.burst--; e.burstT = .08;
      if (e.burst <= 0) e.state = 'idle';
    }
  }
}

// flame particles are simulated on every machine; each one only checks its own player
function emitFlames(e) {
  for (let i = 0; i < 2; i++) {
    const a = e.aim + rand(-.2, .2), s = rand(420, 560);
    G.projs.push({ x: e.x + Math.cos(a) * e.r, y: e.y + Math.sin(a) * e.r, vx: Math.cos(a) * s + e.vx * .5, vy: Math.sin(a) * s + e.vy * .5, dmg: 1.4 * e.dm, r: 6, life: .45, owner: 'e', kind: 'flame', col: '#ff7a2f' });
  }
}

function enemyShot(e, a, s, dmg, r, kind = 'bullet') {
  const x = e.x + Math.cos(a) * (e.r + 6), y = e.y + Math.sin(a) * (e.r + 6), vx = Math.cos(a) * s, vy = Math.sin(a) * s;
  G.projs.push({ x, y, vx, vy, dmg, r, life: 1.6, owner: 'e', kind, col: '#e5245e' });
  if (Net.on) Net.epBatch.push([Math.round(x), Math.round(y), Math.round(vx), Math.round(vy), +dmg.toFixed(1), r, kind === 'snipe' ? 1 : 0]);
}

// melee hits are checked by each player against their own body
function enemyMelee(x, y, a, reach, dmg) {
  meleeCheck(x, y, a, reach, dmg);
  netEmit({ t: 'em', x: Math.round(x), y: Math.round(y), a: +a.toFixed(3), r: Math.round(reach), d: +dmg.toFixed(1) });
}
function meleeCheck(x, y, a, reach, dmg) {
  const p = G.player; if (!p.alive) return;
  const dx = p.x - x, dy = p.y - y;
  if (hyp(dx, dy) <= reach && angDiff(Math.atan2(dy, dx), a) < 1.1) hurtPlayer(dmg, .12, Math.cos(a) * 500, Math.sin(a) * 500);
}

function enemyAttack(e) {
  const wp = e.wp, a = e.aim;
  e.state = 'idle';
  if (wp.kind === 'melee') {
    e.vx += Math.cos(a) * 300; e.vy += Math.sin(a) * (e.flying ? 300 : 80);
    enemyMelee(e.x, e.y, a, wp.reach + e.r + 18, wp.dmg * e.dm);
    G.fx.push({ kind: 'swing', x: e.x, y: e.y, a, arc: 1.8, range: wp.reach + e.r, t: .14, max: .14, col: '#e5245e', follow: e });
  } else if (wp.kind === 'short') {
    if (e.variant === 'flamer') { e.state = 'fire'; e.fire = .9; netEmit({ t: 'ef', id: e.id }); }
    else for (let i = 0; i < 6; i++) enemyShot(e, a + rand(-.36, .36), rand(1100, 1300), wp.dmg * e.dm, 4);
  } else if (wp.kind === 'rifle') { e.state = 'burst'; e.burst = 3; e.burstT = 0; }
  else if (wp.kind === 'sniper') enemyShot(e, a, 3600, wp.dmg * e.dm, 5, 'snipe');
}

// ---------- spawning ----------
function queueWave(threshold) {
  const M = G.map, tg = allTargets();
  for (const card of genWave(threshold, G.level)) queueSpawn(card, tg);
}
function queueSpawn(card, tg) {
  const M = G.map;
  let x, y, ok = false;
  for (let i = 0; i < 60 && !ok; i++) {
    x = rand(150, M.W - 150); y = rand(200, M.H - 200);
    ok = pointFree(x, y, card.h.r * 2 + 10, M.rects) && tg.every(p => hyp(x - p.x, y - p.y) > 650);
  }
  const s = { card, x, y, t: rand(.8, 1.4) };
  G.spawning.push(s);
  netEmit({ t: 'sq', x: Math.round(x), y: Math.round(y), c: cardCode(card), tt: +s.t.toFixed(2) });
}
const cardCode = c => [HEALTH.indexOf(c.h), SPEED.indexOf(c.s), MOVE.indexOf(c.m), EWEAP.indexOf(c.w), BOOST.indexOf(c.b)];
function cardFrom(code) {
  const [h, s, m, w, b] = code, card = { h: HEALTH[h], hi: h, s: SPEED[s], m: MOVE[m], w: EWEAP[w], b: BOOST[b] };
  card.cost = (card.h.dp + card.s.dp + card.m.dp + card.w.dp) * card.b.m * card.b.m;
  return card;
}
function updateSpawning(dt) {
  for (const s of G.spawning) {
    s.t -= dt;
    if (s.t <= 0 && !s.visual) {
      const e = makeEnemy(s.card, s.x, s.y);
      G.enemies.push(e);
      netEmit({ t: 'spawn', id: e.id, c: cardCode(s.card), v: e.variant, x: Math.round(s.x), y: Math.round(s.y) });
    }
    if (s.t <= 0) spark(s.x, s.y, s.card.s.col, 14, 300);
  }
  G.spawning = G.spawning.filter(s => s.t > 0);
}
