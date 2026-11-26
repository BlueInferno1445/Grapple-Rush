// ---------- player weapons ----------
const WEAPONS = {
  fists:   { name: 'Fists',       col: '#8a8578', type: 'melee',  ammo: Infinity, cd: .3,  dmg: 10, range: 62,  arc: 1.6, speedScale: .8 },
  sword:   { name: 'Sword',       col: '#2f63d6', type: 'melee',  ammo: 40, cd: .26, dmg: 26, range: 112, arc: 2.4, speedScale: 1.6, parry: true },
  shotgun: { name: 'Shotgun',     col: '#e8932a', type: 'pellets', ammo: 12, cd: .7, dmg: 9, pellets: 8, spread: .32, speed: 1500, recoil: 560 },
  rifle:   { name: 'Pulse Rifle', col: '#2f9e5b', type: 'bullet', ammo: 70, cd: .085, dmg: 10, spread: .035, speed: 2100, recoil: 16 },
  laser:   { name: 'Laser',       col: '#d8336a', type: 'beam',   ammo: 6, dps: 85, range: 1250 },
  rocket:  { name: 'Rockets',     col: '#7a3fc4', type: 'rocket', ammo: 6, cd: .9, dmg: 80, radius: 150, speed: 980, recoil: 120 },
  flamer:  { name: 'Flamethrower', col: '#ff6a2b', type: 'flame', ammo: 5, dmg: 1.7 },
  sniper:  { name: 'Sniper',      col: '#0f8b8d', type: 'bullet', ammo: 8, cd: 1.0, dmg: 110, spread: 0, speed: 4200, recoil: 320, pierce: true, kind: 'snipe' },
};
const SPAWNABLE = ['sword', 'shotgun', 'rifle', 'laser', 'rocket', 'flamer', 'sniper'];
const PICKUP_RANGE = 88;
const PVP_DMG = .6; // player weapons do less to other players than to enemies

function equip(p, key) {
  p.wkey = key; p.ammo = WEAPONS[key].ammo; p.cd = .15;
}

function angDiff(a, b) { let d = (a - b) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return Math.abs(d); }

// other players that can be hurt by our attacks (PvP only)
function pvpTargets() { return G.mode === 'pvp' ? [...G.remotes.values()].filter(r => r.alive) : []; }

function firePlayerProj(pr) {
  G.projs.push(pr);
  netEmit({ t: 'pf', k: pr.kind, x: Math.round(pr.x), y: Math.round(pr.y), vx: Math.round(pr.vx), vy: Math.round(pr.vy), c: pr.col, r: pr.r, rad: pr.radius || 0 });
}

function playerFire(p, dt) {
  const W = WEAPONS[p.wkey];
  p.cd -= dt; p.beam = null; p.flaming = false;
  const ca = Math.cos(p.aim), sa = Math.sin(p.aim);
  const dmgMult = G.stats.dmg;
  if (!Input.mouse.l || !p.alive) return;
  if (W.type === 'beam') {
    if (p.ammo <= 0) return outOfAmmo(p);
    p.ammo -= dt;
    const ray = rayRects(p.x, p.y, ca, sa, W.range, G.map.rects);
    const ex = p.x + ca * ray.t, ey = p.y + sa * ray.t;
    for (const e of G.enemies) if (segDist(e.x, e.y, p.x, p.y, ex, ey) < e.r + 6) damageEnemy(e, W.dps * dt * dmgMult, ca * 30, sa * 30, true);
    for (const r of pvpTargets()) if (segDist(r.x, r.y, p.x, p.y, ex, ey) < 20) hitRemote(r, W.dps * dt * PVP_DMG, 0, 0);
    p.beam = { x2: ex, y2: ey };
    if (Math.random() < .5) spark(ex, ey, W.col, 1, 200);
    return;
  }
  if (W.type === 'flame') {
    if (p.ammo <= 0) return outOfAmmo(p);
    p.ammo -= dt; p.flaming = true;
    for (let i = 0; i < 2; i++) {
      const a = p.aim + rand(-.18, .18), s = rand(620, 780);
      G.projs.push({ x: p.x + ca * 24, y: p.y + sa * 24, vx: Math.cos(a) * s + p.vx * .6, vy: Math.sin(a) * s + p.vy * .6, dmg: W.dmg * dmgMult, r: 7, life: .5, owner: 'p', kind: 'flame', col: W.col });
    }
    return;
  }
  if (p.cd > 0) return;
  if (p.ammo <= 0) return outOfAmmo(p);
  p.cd = W.cd; p.ammo--;
  const spd = hyp(p.vx, p.vy);
  if (W.type === 'melee') {
    const dmg = W.dmg * dmgMult * (1 + spd / 1000 * W.speedScale);
    let hitAny = false;
    const inArc = (x, y, rad) => { const dx = x - p.x, dy = y - p.y; return hyp(dx, dy) - rad <= W.range && angDiff(Math.atan2(dy, dx), p.aim) <= W.arc / 2; };
    for (const e of G.enemies) {
      if (!inArc(e.x, e.y, e.r)) continue;
      damageEnemy(e, dmg, ca * 380 + p.vx * .3, sa * 380 + p.vy * .3);
      hitAny = true;
    }
    for (const r of pvpTargets()) if (inArc(r.x, r.y, 16)) { hitRemote(r, dmg * PVP_DMG, ca * 380 + p.vx * .3, sa * 380 + p.vy * .3); hitAny = true; }
    if (W.parry) for (const pr of G.projs) {
      if (pr.owner !== 'e') continue;
      const dx = pr.x - p.x, dy = pr.y - p.y;
      if (hyp(dx, dy) > W.range + 10 || angDiff(Math.atan2(dy, dx), p.aim) > W.arc / 2) continue;
      const s = Math.max(hyp(pr.vx, pr.vy), 900) * 1.3;
      pr.owner = 'p'; pr.vx = ca * s; pr.vy = sa * s; pr.dmg *= 2.5; pr.life = 1.2;
      spark(pr.x, pr.y, '#2f63d6', 6, 300);
    }
    if (hitAny) G.shake = Math.max(G.shake, 6);
    G.fx.push({ kind: 'swing', x: p.x, y: p.y, a: p.aim, arc: W.arc, range: W.range, t: .13, max: .13, col: W.col, follow: p });
    netEmit({ t: 'sw', id: Net.id, a: +p.aim.toFixed(3), arc: W.arc, r: W.range, c: W.col });
    return;
  }
  const mx = p.x + ca * 26, my = p.y + sa * 26;
  if (W.type === 'pellets' || W.type === 'bullet') {
    const n = W.pellets || 1;
    for (let i = 0; i < n; i++) {
      const a = p.aim + (Math.random() - .5) * 2 * W.spread, s = W.speed * rand(.85, 1.1);
      firePlayerProj({ x: mx, y: my, vx: Math.cos(a) * s, vy: Math.sin(a) * s, dmg: W.dmg * dmgMult, r: W.pierce ? 5 : 4, life: .9, owner: 'p', kind: W.kind || 'bullet', col: W.col, hits: W.pierce ? [] : null });
    }
  } else if (W.type === 'rocket') {
    firePlayerProj({ x: mx, y: my, vx: ca * W.speed, vy: sa * W.speed, dmg: W.dmg * dmgMult, r: 8, life: 3, owner: 'p', kind: 'rocket', col: W.col, radius: W.radius });
  }
  // recoil is a movement tool: shotgun blast downward to launch yourself
  p.vx -= ca * W.recoil; p.vy -= sa * W.recoil;
  G.shake = Math.max(G.shake, W.type === 'bullet' ? 1.5 : 5);
}

function outOfAmmo(p) {
  if (p.wkey === 'fists') return;
  floatText(p.x, p.y - 40, 'OUT OF AMMO', INK);
  equip(p, 'fists');
}

// ---------- projectiles ----------
// owner 'p': ours, we resolve hits. owner 'e': enemy, each machine checks its own player. owner 'r': another player's, visual only.
function updateProjs(dt) {
  const p = G.player, rects = G.map.rects;
  for (const pr of G.projs) {
    const ox = pr.x, oy = pr.y;
    if (pr.kind === 'flame') { pr.vx *= Math.pow(.15, dt); pr.vy *= Math.pow(.15, dt); pr.vy -= 120 * dt; pr.r += 40 * dt; }
    if (pr.kind === 'rocket' && Math.random() < .6) G.parts.push({ x: pr.x, y: pr.y, vx: rand(-40, 40), vy: rand(-40, 40), life: .35, max: .35, col: '#c9d4e2', size: 5 });
    pr.x += pr.vx * dt; pr.y += pr.vy * dt; pr.life -= dt;
    const d = hyp(pr.x - ox, pr.y - oy);
    if (d > 0) {
      const ray = rayRects(ox, oy, (pr.x - ox) / d, (pr.y - oy) / d, d, rects);
      if (ray.hit) {
        pr.x = ox + (pr.x - ox) * ray.t / d; pr.y = oy + (pr.y - oy) * ray.t / d;
        if (pr.kind === 'rocket' && pr.owner === 'p') explode(pr.x, pr.y, pr.radius, pr.dmg);
        else if (pr.kind !== 'flame') spark(pr.x, pr.y, pr.col, 3, 180);
        pr.life = 0; continue;
      }
    }
    if (pr.owner === 'p') {
      for (const e of G.enemies) {
        if (e.dead || (pr.hits && pr.hits.includes(e)) || segDist(e.x, e.y, ox, oy, pr.x, pr.y) > e.r + pr.r) continue;
        if (pr.kind === 'rocket') explode(pr.x, pr.y, pr.radius, pr.dmg);
        else { const kb = pr.kind === 'flame' ? .02 : .12; damageEnemy(e, pr.dmg, pr.vx * kb, pr.vy * kb, pr.kind === 'flame'); }
        if (pr.hits) { pr.hits.push(e); spark(e.x, e.y, pr.col, 8, 320); continue; } // sniper rounds pierce
        pr.life = 0; break;
      }
      if (pr.life > 0) for (const r of pvpTargets()) {
        if ((pr.hits && pr.hits.includes(r)) || segDist(r.x, r.y, ox, oy, pr.x, pr.y) > 16 + pr.r) continue;
        if (pr.kind === 'rocket') { explode(pr.x, pr.y, pr.radius, pr.dmg); pr.life = 0; break; }
        const kb = pr.kind === 'flame' ? .02 : .12;
        hitRemote(r, pr.dmg * PVP_DMG, pr.vx * kb, pr.vy * kb);
        if (pr.hits) { pr.hits.push(r); continue; }
        pr.life = 0; break;
      }
    } else if (pr.owner === 'e' && p.alive && segDist(p.x, p.y, ox, oy, pr.x, pr.y) < 16 + pr.r) {
      hurtPlayer(pr.dmg, pr.kind === 'flame' ? 0 : .06, pr.vx, pr.vy);
      pr.life = 0;
    }
  }
  G.projs = G.projs.filter(pr => pr.life > 0);
}

// ---------- weapon pickups (the host owns them; others ask to take one) ----------
function updatePickups(dt) {
  const auth = isAuth();
  if (auth) {
    G.pickTimer -= dt * G.stats.spawn;
    if (G.pickTimer <= 0) {
      G.pickTimer = 8 / Math.sqrt(playerCount());
      if (G.pickups.length < 4 + playerCount()) spawnPickup();
    }
  }
  const p = G.player;
  // E is buffered briefly so you can press it on the approach and grab the weapon as you fly past
  if (keyHit('KeyE')) p.eBuf = .35;
  p.eBuf = (p.eBuf || 0) - dt;
  for (const k of G.pickups) {
    k.t += dt; k.life -= dt; k.req = Math.max(0, (k.req || 0) - dt);
    if (!p.alive || k.life <= 0) continue;
    const near = hyp(k.x - p.x, k.y - p.y) < PICKUP_RANGE;
    k.near = near && p.wkey !== 'fists';
    if (near && !k.req && (p.wkey === 'fists' || p.eBuf > 0)) {
      p.eBuf = 0;
      if (auth) { k.life = 0; takePickup(k); netEmit({ t: 'pk-', id: k.id, by: Net.id }); }
      else { k.req = .5; sendHost({ t: 'pkr', id: k.id }); }
    }
  }
  if (auth) for (const k of G.pickups) if (k.life <= 0 && !k.sent) { k.sent = true; netEmit({ t: 'pk-', id: k.id, by: '' }); }
  G.pickups = G.pickups.filter(k => k.life > (auth ? 0 : -3));
}
function takePickup(k) {
  equip(G.player, k.key);
  floatText(k.x, k.y - 30, WEAPONS[k.key].name.toUpperCase(), WEAPONS[k.key].col);
  spark(k.x, k.y, WEAPONS[k.key].col, 12, 260);
}
function spawnPickup() {
  const tops = G.map.rects.filter(r => r.plat || r.floor || r.pillar);
  for (let i = 0; i < 20; i++) {
    const r = pick(tops);
    const x = clamp(r.x + 24 + Math.random() * (r.w - 48), 60, G.map.W - 60), y = r.y - 30;
    if (!pointFree(x, y, 18, G.map.rects)) continue;
    const k = { id: ++G.nextId, x, y, key: pick(SPAWNABLE), t: 0, life: 45 };
    G.pickups.push(k);
    netEmit({ t: 'pk+', id: k.id, x: Math.round(x), y: Math.round(y), k: k.key });
    return;
  }
}
