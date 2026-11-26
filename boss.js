// ---------- co-op bosses ----------
const BOSSES = {
  warden: {
    name: 'The Warden', r: 58, hp: 2600, spd: 230, col: '#5b3cff', cost: 60, chargeDmg: 30,
    pats: ph => ph === 1 ? ['ring', 'spiral', 'snipe', 'charge'] : ['ring', 'spiral', 'snipe', 'charge', 'snipe', 'ring'],
    cd: ph => ph === 1 ? 1.1 : .6,
  },
  colossus: {
    name: 'The Summit Colossus', r: 92, hp: 9500, spd: 150, col: '#e5245e', cost: 200, chargeDmg: 45,
    pats: ph => ph === 1 ? ['ring', 'snipe', 'meteor', 'spiral']
      : ph === 2 ? ['ring', 'snipe', 'meteor', 'charge', 'well', 'spiral']
      : ['sweep', 'meteor', 'ring', 'charge', 'well', 'snipe'],
    cd: ph => [0, 1, .7, .45][ph],
  },
};
const STATE_CODES = ['idle', 'wind', 'fire', 'burst', 'charge', 'chargeWind', 'rooted'];

function makeBoss(kind, x, y, id, maxHp) {
  const B = BOSSES[kind];
  const hp = maxHp || B.hp * (1 + .7 * (playerCount() - 1));
  return {
    id: id || ++G.nextId, boss: kind, x, y, py: y, vx: 0, vy: 0, r: B.r, w: B.r * 2, h: B.r * 2,
    card: { h: { r: B.r }, hi: 3, s: { col: B.col, dp: 0 }, m: MOVE[1], w: EWEAP[0], b: BOOST[0], cost: B.cost },
    hp, maxHp: hp, flying: true, wp: { range: 9999, kind: 'boss' }, dm: 1, spd: B.spd,
    state: 'idle', cd: 2, pat: null, phase: 1, summonT: 6, t: 0, flash: 0, aim: 0, face: 1, wind: 0,
  };
}

function spawnBoss(kind) {
  const e = makeBoss(kind, G.map.W / 2, 420);
  G.enemies.push(e);
  netEmit({ t: 'spawn', id: e.id, boss: kind, x: Math.round(e.x), y: Math.round(e.y), mh: Math.round(e.maxHp) });
  announce(BOSSES[kind].name, kind === 'colossus' ? 'Final summit' : 'Guardian of level 5');
  spark(e.x, e.y, BOSSES[kind].col, 60, 600);
}

function addHazard(h) {
  h.t = 0; G.hazards.push(h);
  netEmit({ t: 'hz', h });
}

function bossShot(e, a, s, dmg, r = 7) { enemyShot(e, a, s, dmg, r); }

// host only: movement and attack patterns
function updateBoss(e, dt) {
  const B = BOSSES[e.boss], col = e.boss === 'colossus';
  e.t += dt; e.flash -= dt;
  e.tgt = nearestTarget(e);
  const frac = e.hp / e.maxHp;
  const ph = col ? (frac > .66 ? 1 : frac > .33 ? 2 : 3) : (frac > .5 ? 1 : 2);
  if (ph !== e.phase) {
    e.phase = ph; e.cd = 1.2; e.pat = null; e.state = 'idle';
    announce(B.name, 'Phase ' + ph);
    if (col) summonMinions(e, 10 + 4 * playerCount());
  }
  const p = e.tgt;
  // movement
  if (e.state === 'chargeWind') {
    e.vx *= .85; e.vy *= .85; e.wind -= dt;
    if (e.wind <= 0) { e.state = 'charge'; e.chargeT = .75; const s = col ? 1700 : 1500 + (ph - 1) * 400; e.vx = Math.cos(e.aim) * s; e.vy = Math.sin(e.aim) * s; }
  } else if (e.state === 'charge') {
    e.chargeT -= dt;
    if (e.chargeT <= 0) { e.state = 'idle'; e.vx *= .2; e.vy *= .2; e.cd = B.cd(ph); }
  } else if (e.state === 'rooted') {
    e.vx *= .85; e.vy *= .85;
  } else {
    const tx = p ? p.x + Math.sin(e.t * .5) * 320 : G.map.W / 2, ty = p ? p.y - 280 : 500;
    const dx = tx - e.x, dy = ty - e.y, d = hyp(dx, dy) || 1, k = Math.min(1, d / 200);
    e.vx += (dx / d * B.spd * k - e.vx) * Math.min(1, 1.5 * dt);
    e.vy += (dy / d * B.spd * k - e.vy) * Math.min(1, 1.5 * dt);
  }
  const steps = Math.max(1, Math.ceil(hyp(e.vx, e.vy) * dt / 14));
  for (let i = 0; i < steps; i++) {
    e.py = e.y; e.x += e.vx * dt / steps; e.y += e.vy * dt / steps;
    collide(e, G.map.rects);
    if (e.state === 'charge' && (e.wall || e.onGround)) { e.state = 'idle'; e.cd = B.cd(ph); G.shake = 10; spark(e.x, e.y, B.col, 20, 400); }
  }
  e.x = clamp(e.x, e.r, G.map.W - e.r); e.y = clamp(e.y, e.r, G.map.H - 80 - e.r);

  // minions on a timer for the final boss
  if (col) {
    e.summonT -= dt;
    if (e.summonT <= 0) { e.summonT = 13 - ph * 2; if (G.enemies.length + G.spawning.length < 6 + playerCount() * 2) summonMinions(e, 6 + 3 * playerCount() + ph * 3); }
  }

  if (!p) return;
  if (e.pat) runPattern(e, dt, ph);
  else if (e.state === 'idle') {
    e.cd -= dt;
    if (e.cd <= 0) { startPattern(e, pick(B.pats(ph)), ph); }
  }
}

function summonMinions(e, dp) {
  const tg = allTargets();
  for (const card of genWave(Math.round(dp * 2) / 2, 9)) queueSpawn(card, tg);
}

function startPattern(e, name, ph) {
  const col = e.boss === 'colossus', p = e.tgt;
  e.pat = { name, t: 0, i: 0, next: 0 };
  e.aim = Math.atan2(p.y - e.y, p.x - e.x);
  if (name === 'charge') { e.state = 'chargeWind'; e.wind = col ? .55 : .7; e.pat = null; }
  if (name === 'sweep') {
    e.state = 'rooted';
    const base = Math.atan2(p.y - e.y, p.x - e.x) + Math.PI / 2;
    for (let k = 0; k < 2; k++) addHazard({ kind: 'beam', x: Math.round(e.x), y: Math.round(e.y), a: base + k * Math.PI, rot: 1.05, len: 3200, w: 34, warn: .9, life: 3.6, dps: 140 });
  }
  if (name === 'well') addHazard({ kind: 'well', x: Math.round(e.x), y: Math.round(e.y), r: 950, str: 1300, warn: .3, life: 3 });
  if (name === 'meteor') {
    for (const t of allTargets()) for (let k = 0; k < (col ? 2 + ph : 2); k++)
      addHazard({ kind: 'meteor', x: Math.round(t.x + rand(-260, 260)), y: Math.round(t.y + rand(-200, 120)), r: 115, warn: rand(.8, 1.4), life: .3, dmg: 40 });
  }
}

function endPattern(e, ph) {
  e.pat = null; e.cd = BOSSES[e.boss].cd(ph) * rand(.85, 1.15);
  if (e.state === 'rooted' || e.state === 'wind') e.state = 'idle';
}

function runPattern(e, dt, ph) {
  const P = e.pat, col = e.boss === 'colossus', p = e.tgt;
  P.t += dt; P.next -= dt;
  if (P.name === 'ring') {
    const waves = col ? 3 + ph : 3, n = col ? 22 + ph * 4 : 20 + (ph - 1) * 6;
    if (P.next <= 0) {
      for (let k = 0; k < n; k++) bossShot(e, (k + (P.i % 2) * .5) / n * TAU + e.t * .3, col ? 560 : 650, col ? 16 : 14);
      P.i++; P.next = .38;
      if (P.i >= waves) endPattern(e, ph);
    }
  } else if (P.name === 'spiral') {
    const arms = col ? 3 + (ph > 1 ? 1 : 0) : ph === 1 ? 2 : 3, dur = 2.6;
    if (P.next <= 0) {
      P.next = .07;
      for (let k = 0; k < arms; k++) bossShot(e, P.t * 2.6 + k / arms * TAU, 500, 10, 6);
    }
    if (P.t > dur) endPattern(e, ph);
  } else if (P.name === 'snipe') {
    const shots = col ? 2 + ph : ph === 1 ? 3 : 4;
    if (P.next <= 0) {
      const a = Math.atan2(p.y - e.y, p.x - e.x), fan = col ? [-.25, 0, .25] : [0];
      for (const f of fan) addHazard({ kind: 'beam', x: Math.round(e.x), y: Math.round(e.y), a: a + f, rot: 0, len: 3000, w: 26, warn: col ? .6 : .7, life: .22, dps: 240 });
      P.i++; P.next = .42;
      if (P.i >= shots) endPattern(e, ph);
    }
  } else if (P.name === 'sweep') {
    if (P.t > 4.6) endPattern(e, ph);
    else if (P.next <= 0 && ph === 3) { P.next = .9; for (let k = 0; k < 12; k++) bossShot(e, k / 12 * TAU + P.t, 420, 12, 6); }
  } else if (P.name === 'well') {
    if (P.next <= 0) { P.next = .5; for (let k = 0; k < 16; k++) bossShot(e, k / 16 * TAU + P.i * .2, 380, 12, 6); P.i++; }
    if (P.t > 3) endPattern(e, ph);
  } else if (P.name === 'meteor') {
    if (P.t > 1.6) endPattern(e, ph);
  }
}

// every machine: damage our own player from boss charges and hazards
function updateHazards(dt) {
  const p = G.player;
  for (const e of G.enemies) {
    if (!e.boss || e.state !== 'charge' || !p.alive) continue;
    if (hyp(p.x - e.x, p.y - e.y) < e.r + 20) hurtPlayer(BOSSES[e.boss].chargeDmg, .5, e.vx * .6, e.vy * .6);
  }
  for (const h of G.hazards) {
    h.t += dt;
    const live = h.t >= h.warn && h.t < h.warn + h.life;
    if (h.kind === 'beam') {
      h.ang = h.a + (h.rot || 0) * h.t;
      if (live && p.alive) {
        const x2 = h.x + Math.cos(h.ang) * h.len, y2 = h.y + Math.sin(h.ang) * h.len;
        if (segDist(p.x, p.y, h.x, h.y, x2, y2) < h.w / 2 + 14) hurtPlayer(h.dps * dt, 0, 0, 0);
      }
    } else if (h.kind === 'meteor') {
      if (h.t >= h.warn && !h.done) {
        h.done = true;
        G.fx.push({ kind: 'boom', x: h.x, y: h.y, r: h.r, t: .35, max: .35 });
        spark(h.x, h.y, FIRE, 24, 480); G.shake = Math.max(G.shake, 6);
        const d = hyp(p.x - h.x, p.y - h.y);
        if (p.alive && d < h.r) hurtPlayer(h.dmg, .2, (p.x - h.x) / (d || 1) * 700, -500);
      }
    } else if (h.kind === 'well' && live && p.alive) {
      const dx = h.x - p.x, dy = h.y - p.y, d = hyp(dx, dy);
      if (d < h.r && d > 1) { const f = h.str * (1 - d / h.r); p.vx += dx / d * f * dt; p.vy += dy / d * f * dt; }
    }
  }
  G.hazards = G.hazards.filter(h => h.t < h.warn + h.life + .3);
}

// ---------- drawing ----------
function drawBoss(e) {
  const B = BOSSES[e.boss], r = e.r, flash = e.flash > 0, col = flash ? '#fff' : B.col;
  ctx.save(); ctx.translate(e.x, e.y);
  // orbiting shards
  const n = e.boss === 'colossus' ? 8 : 6;
  for (let i = 0; i < n; i++) {
    const a = e.t * (e.boss === 'colossus' ? .8 : 1.4) + i / n * TAU, rr = r + 26 + Math.sin(e.t * 3 + i) * 6;
    ctx.save(); ctx.translate(Math.cos(a) * rr, Math.sin(a) * rr); ctx.rotate(a);
    ctx.fillStyle = i % 2 ? GOLD : PAPER; ctx.strokeStyle = INK; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(-9, 0); ctx.lineTo(0, -6); ctx.lineTo(9, 0); ctx.lineTo(0, 6); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  if (e.state === 'chargeWind' || e.state === 'rooted') {
    ctx.strokeStyle = 'rgba(229,36,94,.8)'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(0, 0, r + 12 + Math.sin(e.t * 30) * 4, 0, TAU); ctx.stroke();
  }
  ctx.fillStyle = col; ctx.strokeStyle = INK; ctx.lineWidth = 4; ctx.lineJoin = 'round';
  if (e.boss === 'warden') {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) { const a = i / 6 * TAU + Math.PI / 6; ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.beginPath(); ctx.arc(0, 0, r * .62, 0, TAU); ctx.fill();
  } else {
    ctx.beginPath(); ctx.roundRect(-r, -r * .85, r * 2, r * 1.7, r * .35); ctx.fill(); ctx.stroke();
    ctx.fillStyle = GOLD;
    for (let i = 0; i < 5; i++) { const x = -r * .7 + i * r * .35; ctx.beginPath(); ctx.moveTo(x - 12, -r * .85); ctx.lineTo(x, -r * 1.25 - (i === 2 ? 14 : 0)); ctx.lineTo(x + 12, -r * .85); ctx.closePath(); ctx.fill(); ctx.stroke(); }
  }
  const tg = G.player, ea = Math.atan2(tg.y - e.y, tg.x - e.x);
  const eyes = e.boss === 'colossus' ? [-r * .45, 0, r * .45] : [0];
  for (const ex of eyes) {
    const er = e.boss === 'colossus' ? r * .17 : r * .3;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(ex, -r * .05, er, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.fillStyle = e.phase > 1 ? '#e5245e' : INK; ctx.beginPath(); ctx.arc(ex + Math.cos(ea) * er * .45, -r * .05 + Math.sin(ea) * er * .45, er * .5, 0, TAU); ctx.fill();
  }
  ctx.restore();
  if (e.state === 'chargeWind') {
    ctx.strokeStyle = 'rgba(229,36,94,.5)'; ctx.lineWidth = r * .9; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + Math.cos(e.aim) * 1100, e.y + Math.sin(e.aim) * 1100); ctx.stroke();
  }
}

function drawHazards() {
  for (const h of G.hazards) {
    const warning = h.t < h.warn;
    if (h.kind === 'beam') {
      const a = h.ang ?? h.a, x2 = h.x + Math.cos(a) * h.len, y2 = h.y + Math.sin(a) * h.len;
      ctx.lineCap = 'round';
      if (warning) { ctx.strokeStyle = `rgba(229,36,94,${.25 + .5 * h.t / h.warn})`; ctx.lineWidth = 3; ctx.setLineDash([14, 10]); }
      else { ctx.strokeStyle = 'rgba(229,36,94,.55)'; ctx.lineWidth = h.w; }
      ctx.beginPath(); ctx.moveTo(h.x, h.y); ctx.lineTo(x2, y2); ctx.stroke(); ctx.setLineDash([]);
      if (!warning) { ctx.strokeStyle = '#fff'; ctx.lineWidth = h.w * .3; ctx.stroke(); }
    } else if (h.kind === 'meteor') {
      const k = Math.min(1, h.t / h.warn);
      ctx.fillStyle = `rgba(255,106,43,${.12 + .2 * k})`; ctx.strokeStyle = FIRE; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(h.x, h.y, h.r, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.fillStyle = FIRE; ctx.beginPath(); ctx.arc(h.x, h.y, h.r * k, 0, TAU); ctx.globalAlpha = .25; ctx.fill(); ctx.globalAlpha = 1;
      if (warning) { const fy = h.y - (1 - k) * 900; ctx.fillStyle = '#ffc23d'; ctx.beginPath(); ctx.arc(h.x + (1 - k) * 200, fy, 18, 0, TAU); ctx.fill(); ctx.strokeStyle = INK; ctx.stroke(); }
    } else if (h.kind === 'well') {
      ctx.strokeStyle = 'rgba(91,60,255,.35)'; ctx.lineWidth = 3;
      for (let i = 0; i < 4; i++) { const rr = ((h.t * 300 + i * h.r / 4) % h.r); ctx.beginPath(); ctx.arc(h.x, h.y, h.r - rr, 0, TAU); ctx.stroke(); }
    }
  }
}

function drawBossBar() {
  const e = G.enemies.find(x => x.boss); if (!e) return;
  const w = Math.min(560, CW * .5), x = (CW - w) / 2, y = 20;
  ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.beginPath(); ctx.roundRect(x - 14, y - 6, w + 28, 46, 16); ctx.fill();
  ctx.fillStyle = INK; ctx.font = `700 13px ${FONT}`; ctx.textAlign = 'left'; ctx.fillText(BOSSES[e.boss].name.toUpperCase(), x, y + 10);
  ctx.textAlign = 'right'; ctx.fillText('PHASE ' + (e.phase || 1), x + w, y + 10);
  ctx.fillStyle = 'rgba(27,34,51,.12)'; ctx.beginPath(); ctx.roundRect(x, y + 18, w, 10, 5); ctx.fill();
  ctx.fillStyle = BOSSES[e.boss].col; ctx.beginPath(); ctx.roundRect(x, y + 18, w * Math.max(0, e.hp / e.maxHp), 10, 5); ctx.fill();
}
