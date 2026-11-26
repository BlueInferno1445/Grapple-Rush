// ---------- player movement: high top speed, slow acceleration ----------
const PHYS = {
  RUN_MAX: 540, RUN_ACC: 560, AIR_ACC: 430, GROUND_FRIC: 2100, OVER_DRAG: 650,
  GRAV: 1150, JUMP: 680, MAX_SPEED: 2700,
  REEL: 360, ROPE_K: 27, ROPE_DAMP: 3.8, ROPE_MAX: 190, GRAPPLE_RANGE: 760,
};

function makePlayer(x, y) {
  return {
    x, y, py: y, vx: 0, vy: 0, w: 28, h: 46, vault: 44, hp: G.stats.maxHp, alive: true, onGround: false, wall: 0, wallT: 0, wallDir: 0,
    dropT: 0, airJump: 1, aim: 0, grapple: null, wkey: 'fists', ammo: Infinity, cd: 0, beam: null,
    iframes: 0, coyote: 0, jumpBuf: 0, lastHit: 99, trail: [],
  };
}

function updatePlayer(dt) {
  const p = G.player, S = G.stats;
  if (!p.alive) { p.grapple = null; p.beam = null; p.flaming = false; return; }
  const m = screenToWorld(Input.mouse.x, Input.mouse.y);
  p.aim = Math.atan2(m.y - p.y, m.x - p.x);
  const move = (keyDown('KeyD', 'ArrowRight') ? 1 : 0) - (keyDown('KeyA', 'ArrowLeft') ? 1 : 0);
  const downKey = keyDown('KeyS', 'ArrowDown', 'ControlLeft');
  if (keyHit('Space', 'KeyW', 'ArrowUp')) p.jumpBuf = .13;

  p.iframes -= dt; p.lastHit += dt; p.jumpBuf -= dt; p.coyote -= dt; p.wallT -= dt; p.dropT -= dt;
  if (p.lastHit > 3 && S.regen) p.hp = Math.min(S.maxHp, p.hp + S.regen * dt);
  if (p.onGround) { p.coyote = .1; p.airJump = 1; }

  // down: drop through a platform when standing on one, dive when airborne
  if (downKey && p.onGround && p.groundRect && p.groundRect.plat) { p.dropT = .25; p.onGround = false; p.coyote = 0; }

  const acc = PHYS.RUN_ACC * S.accel, runMax = PHYS.RUN_MAX * (1 + (S.accel - 1) * .4);
  if (p.onGround) {
    if (move) {
      if (p.vx * move < 0) p.vx += move * PHYS.GROUND_FRIC * dt;
      else if (Math.abs(p.vx) < runMax) p.vx = move * Math.min(runMax, Math.abs(p.vx) + acc * dt);
      else p.vx = move * Math.max(runMax, Math.abs(p.vx) - PHYS.OVER_DRAG * dt);
    } else p.vx -= Math.sign(p.vx) * Math.min(Math.abs(p.vx), PHYS.GROUND_FRIC * dt);
  } else {
    if (move && p.vx * move < runMax * .9) p.vx += move * PHYS.AIR_ACC * dt;
    p.vx *= 1 - .03 * dt;
    if (downKey) p.vy += 1500 * dt;
  }
  p.vy += PHYS.GRAV * dt;

  // jumping: rope jump (uses the air jump), normal, wall jump, then air jump
  if (p.jumpBuf > 0) {
    if (p.grapple) {
      p.grapple = null; p.airJump = 0; p.jumpBuf = 0;
      p.vy = Math.min(-PHYS.JUMP, Math.min(p.vy, 0) - PHYS.JUMP * .6);
      spark(p.x, p.y + 20, '#c9d4e2', 6, 160);
    }
    else if (p.coyote > 0) { p.vy = -PHYS.JUMP; p.coyote = 0; p.jumpBuf = 0; }
    else if (p.wallT > 0) {
      p.vy = -PHYS.JUMP * .92; p.vx = -p.wallDir * Math.max(480, Math.abs(p.vx) * .8);
      p.jumpBuf = 0; p.wallT = 0; spark(p.x + p.wallDir * 14, p.y, '#c9d4e2', 6, 160);
    }
    else if (p.airJump > 0) {
      p.airJump = 0; p.jumpBuf = 0; p.vy = Math.min(p.vy, 0) * .3 - PHYS.JUMP * .9;
      spark(p.x, p.y + 20, ACCENT, 10, 220);
    }
  }

  // grappling hook (right mouse, or hold Q/F): latches to any surface or enemy; weapons stay usable while attached
  if (Input.mouse.rPressed || keyHit('KeyQ', 'KeyF')) fireGrapple(p);
  if (!Input.mouse.r && !keyDown('KeyQ', 'KeyF')) p.grapple = null;

  const sp = hyp(p.vx, p.vy);
  if (sp > PHYS.MAX_SPEED) { p.vx *= PHYS.MAX_SPEED / sp; p.vy *= PHYS.MAX_SPEED / sp; }
  const steps = clamp(Math.ceil(sp * dt / 10), 1, 16), sdt = dt / steps;
  for (let i = 0; i < steps; i++) {
    p.py = p.y;
    if (p.grapple) grappleStep(p, sdt);
    p.x += p.vx * sdt; p.y += p.vy * sdt;
    collide(p, G.map.rects);
    if (p.wall && !p.onGround) { p.wallT = .12; p.wallDir = p.wall; }
  }

  p.trail.push({ x: p.x, y: p.y });
  if (p.trail.length > 14) p.trail.shift();
  playerFire(p, dt);
}

function fireGrapple(p) {
  const range = PHYS.GRAPPLE_RANGE * G.stats.grapple;
  const dx = Math.cos(p.aim), dy = Math.sin(p.aim);
  const ray = rayRects(p.x, p.y, dx, dy, range, G.map.rects);
  let best = ray.hit ? ray.t : Infinity, target = null, rp = null;
  for (const e of G.enemies) {
    const t = rayCircle(p.x, p.y, dx, dy, e.x, e.y, e.r + 8);
    if (t !== null && t < best && t < range) { best = t; target = e; }
  }
  for (const r of G.remotes.values()) {
    if (!r.alive) continue;
    const t = rayCircle(p.x, p.y, dx, dy, r.x, r.y, 24);
    if (t !== null && t < best && t < range) { best = t; target = null; rp = r; }
  }
  if (best === Infinity) {
    G.fx.push({ kind: 'miss', x: p.x, y: p.y, x2: p.x + dx * range, y2: p.y + dy * range, t: .15, max: .15 });
    return;
  }
  p.grapple = target ? { e: target, len: best }
    : rp ? { rp, len: best }
    : { x: p.x + dx * best, y: p.y + dy * best, len: best };
  p.airJump = 1;
  spark(p.x + dx * best, p.y + dy * best, INK, 5, 140);
}

function grappleStep(p, dt) {
  const g = p.grapple, e = g.e, rp = g.rp;
  if ((e && e.dead) || (rp && (!rp.alive || !G.remotes.has(rp.id)))) { p.grapple = null; return; }
  const ax = e ? e.x : rp ? rp.x : g.x, ay = e ? e.y : rp ? rp.y : g.y;
  const dx = ax - p.x, dy = ay - p.y, d = hyp(dx, dy) || 1, nx = dx / d, ny = dy / d;
  const S = G.stats.grapple;
  // light enemies also get yanked toward you (the host applies this for other players); reel speed is the same for everything
  const light = e && e.card.hi < 2;
  if (light && isAuth()) { e.vx -= nx * 2600 * dt; e.vy -= ny * 2600 * dt; }
  g.len = Math.max(40, g.len - PHYS.REEL * S * dt);
  const stretch = d - g.len;
  if (stretch > 0) {
    // elastic rope: a spring along the rope, damped only when flying outward, so swings keep their speed
    const vr = p.vx * nx + p.vy * ny;
    const a = PHYS.ROPE_K * stretch - (vr < 0 ? PHYS.ROPE_DAMP * vr : 0);
    p.vx += nx * a * dt; p.vy += ny * a * dt;
    if (stretch > PHYS.ROPE_MAX) {
      p.x += nx * (stretch - PHYS.ROPE_MAX); p.y += ny * (stretch - PHYS.ROPE_MAX);
      if (vr < 0) { p.vx -= vr * nx; p.vy -= vr * ny; }
    }
  }
  if ((e || rp) && d < (e ? e.r : 16) + 26) p.grapple = null; // arrived: let momentum carry you through
}
