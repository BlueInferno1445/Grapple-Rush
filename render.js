// ---------- canvas & camera ----------
const cvs = document.getElementById('c'), ctx = cvs.getContext('2d');
let CW = 0, CH = 0, DPR = 1;
function resize() {
  DPR = Math.min(devicePixelRatio || 1, 2);
  CW = innerWidth; CH = innerHeight;
  cvs.width = CW * DPR; cvs.height = CH * DPR;
}
addEventListener('resize', resize); resize();

// alpine morning palette
const INK = '#1b2233', PAPER = '#ffffff', ACCENT = '#5b3cff', FIRE = '#ff6a2b', GOLD = '#f2b705';
const HERO = '#ffcc00', STONE = '#4b5d7a', STONE_DK = '#36445c', LEDGE = '#7d93b5';
const FONT = '"Century Gothic", Futura, "Avenir Next", "Trebuchet MS", sans-serif';

function screenToWorld(sx, sy) {
  const c = G.cam;
  return { x: (sx - CW / 2) / c.zoom + c.x, y: (sy - CH / 2) / c.zoom + c.y };
}
function updateCamera(dt) {
  const p = camFocus(), c = G.cam, sp = hyp(p.vx, p.vy);
  const k = 1 - Math.exp(-7 * dt);
  c.x = lerp(c.x, p.x + p.vx * .16, k); c.y = lerp(c.y, p.y + p.vy * .1 - 40, k);
  const tz = (CH / 1050) * (1 - Math.min(sp / PHYS.MAX_SPEED, 1) * .3);
  c.zoom = lerp(c.zoom, tz, 1 - Math.exp(-2.5 * dt));
  G.shake = Math.max(0, G.shake - 30 * dt);
}

// ---------- sky ----------
function drawSky() {
  const c = G.cam, g = ctx.createLinearGradient(0, 0, 0, CH);
  g.addColorStop(0, '#9fcdf0'); g.addColorStop(.62, '#dcebf5'); g.addColorStop(1, '#fbe9d7');
  ctx.fillStyle = g; ctx.fillRect(0, 0, CW, CH);
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.beginPath(); ctx.arc(CW * .78 - c.x * .02, CH * .24, 70, 0, TAU); ctx.fill();
  const layers = [[.06, '#c3d8ec', .58, 1], [.12, '#a9c2dd', .68, 1.7], [.22, '#8ea9c9', .8, 2.6]];
  for (const [f, col, base, seed] of layers) {
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, CH);
    for (let sx = 0; sx <= CW + 20; sx += 20) {
      const wx = (sx + c.x * f) * .004;
      const h = Math.sin(wx * seed) * 60 + Math.sin(wx * 2.3 + seed) * 35 + Math.abs(Math.sin(wx * .7 + seed * 3)) * 90;
      ctx.lineTo(sx, CH * base - h - (c.y - 950) * f * .4);
    }
    ctx.lineTo(CW, CH); ctx.closePath(); ctx.fill();
  }
}

// ---------- world ----------
function render() {
  const c = G.cam;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawSky();
  ctx.save();
  ctx.translate(CW / 2 + rand(-1, 1) * G.shake, CH / 2 + rand(-1, 1) * G.shake);
  ctx.scale(c.zoom, c.zoom); ctx.translate(-c.x, -c.y);
  const vw = CW / c.zoom / 2 + 60, vh = CH / c.zoom / 2 + 60;
  const view = { l: c.x - vw, r: c.x + vw, t: c.y - vh, b: c.y + vh };

  for (const r of G.map.rects) {
    if (r.x > view.r || r.x + r.w < view.l || r.y > view.b || r.y + r.h < view.t) continue;
    drawBlock(r);
  }
  for (const k of G.pickups) drawPickup(k);
  for (const s of G.spawning) {
    ctx.strokeStyle = s.card.s.col; ctx.lineWidth = 3; ctx.setLineDash([4, 8]); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.card.h.r + s.t * 50, s.t * 4, s.t * 4 + TAU); ctx.stroke(); ctx.setLineDash([]);
  }
  drawHazards();
  for (const e of G.enemies) e.boss ? drawBoss(e) : drawEnemy(e);
  for (const r of G.remotes.values()) if (r.alive && r.x !== undefined) drawPlayer(r, r.color, r.name);
  if (G.player.alive) drawPlayer(G.player, myColor(), G.mode === 'solo' ? '' : 'YOU');
  for (const pr of G.projs) drawProj(pr);
  for (const f of G.fx) drawFx(f);
  for (const q of G.parts) {
    ctx.globalAlpha = Math.max(0, q.life / q.max); ctx.fillStyle = q.col;
    ctx.beginPath(); ctx.arc(q.x, q.y, q.size / 2, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.textAlign = 'center'; ctx.font = `700 19px ${FONT}`;
  for (const t of G.texts) {
    ctx.globalAlpha = Math.min(1, t.life * 2);
    ctx.lineWidth = 4; ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.strokeText(t.s, t.x, t.y);
    ctx.fillStyle = t.col; ctx.fillText(t.s, t.x, t.y);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  drawIndicators(view);
  drawBossBar();
  drawCrosshair();
}

function drawBlock(r) {
  if (r.plat) {
    // one sided ledge: lighter stone, snow on top, dashed underside
    ctx.fillStyle = 'rgba(27,34,51,.12)'; ctx.beginPath(); ctx.roundRect(r.x + 4, r.y + 12, r.w, r.h, 10); ctx.fill();
    ctx.fillStyle = LEDGE; ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, 10); ctx.fill();
    ctx.fillStyle = PAPER; ctx.beginPath(); ctx.roundRect(r.x - 2, r.y - 3, r.w + 4, 10, 6); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2; ctx.setLineDash([8, 7]);
    ctx.beginPath(); ctx.moveTo(r.x + 10, r.y + r.h - 6); ctx.lineTo(r.x + r.w - 10, r.y + r.h - 6); ctx.stroke(); ctx.setLineDash([]);
    return;
  }
  const big = r.w > 1500 || r.h > 1500;
  ctx.fillStyle = 'rgba(27,34,51,.14)'; ctx.fillRect(r.x + 6, r.y + 14, r.w, r.h);
  ctx.fillStyle = big ? STONE_DK : STONE; ctx.fillRect(r.x, r.y, r.w, r.h);
  if (!big) { ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.fillRect(r.x, r.y, r.w * .35, r.h); }
  if (r.y > 0) { ctx.fillStyle = PAPER; ctx.beginPath(); ctx.roundRect(r.x - 2, r.y - 3, r.w + 4, 9, 5); ctx.fill(); }
}

function drawPickup(k) {
  const W = WEAPONS[k.key], y = k.y + Math.sin(k.t * 3) * 6;
  ctx.globalAlpha = k.life < 6 ? .5 + .5 * Math.sin(k.t * 15) : 1;
  ctx.fillStyle = 'rgba(27,34,51,.15)'; ctx.beginPath(); ctx.ellipse(k.x, k.y + 26, 18, 5, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = PAPER; ctx.strokeStyle = W.col; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(k.x, y, 21, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.save(); ctx.translate(k.x - 12, y); drawGun(k.key, 0, 1, W.col); ctx.restore();
  ctx.globalAlpha = 1;
  if (k.near) {
    const label = 'E · ' + W.name.toUpperCase();
    ctx.font = `700 14px ${FONT}`; const w = ctx.measureText(label).width + 20;
    ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(k.x - w / 2, y - 52, w, 24, 12); ctx.fill();
    ctx.fillStyle = PAPER; ctx.textAlign = 'center'; ctx.fillText(label, k.x, y - 35);
  }
}

// player weapon silhouettes, drawn pointing along +x from the origin
function drawGun(key, a, s, col) {
  ctx.save(); ctx.rotate(a); ctx.scale(s, s); ctx.fillStyle = col; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.lineJoin = 'round';
  const R = (x, y, w, h) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, 2); ctx.fill(); ctx.stroke(); };
  if (key === 'sword') { R(0, -2, 8, 4); R(6, -6, 3, 12); ctx.fillStyle = '#eef3fb'; R(9, -3, 26, 6); }
  else if (key === 'shotgun') { R(0, -4, 12, 8); R(10, -5, 18, 4); R(10, 1, 18, 4); }
  else if (key === 'rifle') { R(0, -4, 22, 7); R(20, -2, 10, 3); R(6, 3, 5, 7); }
  else if (key === 'laser') { R(0, -5, 18, 10); ctx.fillStyle = '#ffd0df'; R(18, -3, 10, 6); }
  else if (key === 'rocket') { R(-4, -6, 30, 12); ctx.fillStyle = FIRE; R(26, -4, 4, 8); }
  else if (key === 'flamer') { R(-2, -7, 14, 14); ctx.fillStyle = '#ffc23d'; R(12, -4, 16, 8); R(27, -6, 4, 12); }
  else if (key === 'sniper') { R(0, -3, 16, 6); R(14, -1.5, 26, 3); ctx.fillStyle = INK; R(4, -9, 12, 5); }
  else { ctx.beginPath(); ctx.arc(10, 0, 6, 0, TAU); ctx.fill(); ctx.stroke(); }
  ctx.restore();
}

function drawPlayer(p, col = HERO, name = '') {
  const sp = hyp(p.vx, p.vy), local = p === G.player;
  if (sp > 500 && p.trail) {
    ctx.globalAlpha = Math.min(.55, (sp - 500) / 1800);
    ctx.strokeStyle = col; ctx.lineWidth = 18; ctx.lineCap = 'round';
    ctx.beginPath(); p.trail.forEach((t, i) => i ? ctx.lineTo(t.x, t.y) : ctx.moveTo(t.x, t.y)); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (p.grapple) {
    const g = p.grapple, ax = g.e ? g.e.x : g.rp ? g.rp.x : g.x, ay = g.e ? g.e.y : g.rp ? g.rp.y : g.y;
    const taut = !g.len || hyp(ax - p.x, ay - p.y) > g.len;
    ctx.strokeStyle = INK; ctx.lineWidth = taut ? 2.5 : 2; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(p.x, p.y);
    if (taut) ctx.lineTo(ax, ay);
    else ctx.quadraticCurveTo((p.x + ax) / 2, (p.y + ay) / 2 + 40, ax, ay); // slack rope sags
    ctx.stroke();
    ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.arc(ax, ay, 6, 0, TAU); ctx.fill();
  }
  if (p.beam) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(216,51,106,.4)'; ctx.lineWidth = 16; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.beam.x2, p.beam.y2); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.stroke();
  }
  if (p.iframes > 0 && Math.floor(p.iframes * 40) % 2) return;
  ctx.save(); ctx.translate(p.x, p.y);
  ctx.rotate(clamp(p.vx / 4000, -.2, .2));
  ctx.fillStyle = p.flash > 0 ? '#fff' : col; ctx.strokeStyle = INK; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.roundRect(-14, -23, 28, 46, 14); ctx.fill(); ctx.stroke();
  const fx = Math.cos(p.aim) > 0 ? 1 : -1;
  ctx.fillStyle = INK; ctx.beginPath(); ctx.roundRect(fx > 0 ? -3 : -13, -15, 16, 7, 3.5); ctx.fill();
  if (local && p.airJump) { ctx.fillStyle = ACCENT; ctx.beginPath(); ctx.arc(0, 14, 3.5, 0, TAU); ctx.fill(); }
  ctx.restore();
  ctx.save(); ctx.translate(p.x, p.y + 4); drawGun(p.wkey, p.aim, 1.1, WEAPONS[p.wkey].col); ctx.restore();
  if (name) {
    ctx.font = `700 13px ${FONT}`; ctx.textAlign = 'center';
    const w = ctx.measureText(name).width + 16;
    ctx.fillStyle = 'rgba(27,34,51,.7)'; ctx.beginPath(); ctx.roundRect(p.x - w / 2, p.y - 56, w, 20, 10); ctx.fill();
    ctx.fillStyle = col; ctx.fillText(name, p.x, p.y - 42);
    if (!local && p.hp !== undefined) {
      ctx.fillStyle = 'rgba(27,34,51,.5)'; ctx.fillRect(p.x - 20, p.y - 33, 40, 4);
      ctx.fillStyle = col; ctx.fillRect(p.x - 20, p.y - 33, 40 * clamp(p.hp / (p.maxHp || 100), 0, 1), 4);
    }
  }
}

function drawEnemy(e) {
  const c = e.card, r = e.r, col = e.flash > 0 ? '#ffffff' : c.s.col;
  ctx.save(); ctx.translate(e.x, e.y);
  if (c.s.dp >= 2 && hyp(e.vx, e.vy) > 80) {
    ctx.strokeStyle = c.s.col; ctx.lineWidth = 2; ctx.lineCap = 'round'; const a = Math.atan2(e.vy, e.vx);
    for (let i = -1; i <= 1; i++) {
      ctx.beginPath(); ctx.moveTo(-Math.cos(a) * (r + 6) + i * Math.sin(a) * r * .6, -Math.sin(a) * (r + 6) - i * Math.cos(a) * r * .6);
      ctx.lineTo(-Math.cos(a) * (r + 22) + i * Math.sin(a) * r * .6, -Math.sin(a) * (r + 22) - i * Math.cos(a) * r * .6); ctx.stroke();
    }
  }
  const tiers = c.b.m === 2 ? 2 : c.b.m === 1.5 ? 1 : 0;
  for (let i = 1; i <= tiers; i++) {
    ctx.strokeStyle = GOLD; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, r + 6 + i * 7, e.t * (i % 2 ? 2 : -2), e.t * (i % 2 ? 2 : -2) + TAU * .8); ctx.stroke();
  }
  ctx.fillStyle = col; ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  if (e.flying) {
    const flap = Math.sin(e.t * 14) * r * .5;
    ctx.beginPath(); ctx.moveTo(-r * .6, 0); ctx.lineTo(-r * 1.7, -r * .4 - flap); ctx.lineTo(-r * .9, r * .3); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(r * .6, 0); ctx.lineTo(r * 1.7, -r * .4 - flap); ctx.lineTo(r * .9, r * .3); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
  } else {
    const step = Math.abs(e.vx) > 20 ? Math.sin(e.t * 16) * 4 : 0;
    ctx.fillStyle = INK; ctx.fillRect(-r * .7, r - 2 + step, r * .5, 6); ctx.fillRect(r * .2, r - 2 - step, r * .5, 6);
    ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(-r, -r, r * 2, r * 2, r * .45); ctx.fill(); ctx.stroke();
  }
  const ea = Math.atan2(G.player.y - e.y, G.player.x - e.x), er = Math.max(4, r * .32);
  ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, -r * .15, er, 0, TAU); ctx.fill(); ctx.stroke();
  ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(Math.cos(ea) * er * .45, -r * .15 + Math.sin(ea) * er * .45, er * .5, 0, TAU); ctx.fill();
  const winding = e.state === 'wind', k = e.wp.kind;
  ctx.save(); ctx.rotate(e.aim || (e.face > 0 ? 0 : Math.PI));
  ctx.fillStyle = winding ? '#fff' : '#2c3550'; ctx.strokeStyle = INK; ctx.lineWidth = 2;
  const R = (x, y, w, h) => { ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h); };
  if (k === 'melee' && e.wp.n === 'Sword') { R(r - 2, -3, 20, 6); R(r - 4, -7, 4, 14); }
  else if (k === 'melee') { ctx.fillStyle = '#8a5a2b'; R(r - 30, -2, 90, 4); ctx.fillStyle = winding ? '#fff' : '#c9d4e2'; ctx.beginPath(); ctx.moveTo(r + 60, -8); ctx.lineTo(r + 76, 0); ctx.lineTo(r + 60, 8); ctx.closePath(); ctx.fill(); ctx.stroke(); }
  else if (e.variant === 'flamer') { ctx.fillStyle = FIRE; R(r - 6, -7, 20, 14); R(r + 12, -4, 8, 8); }
  else if (e.variant === 'shotgun') { R(r - 4, -6, 24, 5); R(r - 4, 1, 24, 5); }
  else if (k === 'rifle') { R(r - 4, -4, 36, 7); R(r + 4, 3, 6, 8); }
  else if (k === 'sniper') { R(r - 4, -2, 62, 4); R(r + 6, -9, 18, 6); }
  ctx.restore();
  ctx.restore();
  if (k === 'sniper' && winding) {
    const ca = Math.cos(e.aim), sa = Math.sin(e.aim), ray = rayRects(e.x, e.y, ca, sa, 2000, G.map.rects);
    const locked = e.wind < .12;
    ctx.strokeStyle = locked ? 'rgba(229,36,94,.95)' : 'rgba(229,36,94,.4)'; ctx.lineWidth = locked ? 3 : 1.5;
    ctx.beginPath(); ctx.moveTo(e.x, e.y); ctx.lineTo(e.x + ca * ray.t, e.y + sa * ray.t); ctx.stroke();
  }
  if (winding && k === 'melee') {
    ctx.strokeStyle = '#e5245e'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(e.x, e.y, r + e.wp.reach * (1 - e.wind / e.wp.wind), 0, TAU); ctx.stroke();
  }
  if (e.hp < e.maxHp) {
    const w = Math.max(30, r * 2);
    ctx.fillStyle = 'rgba(27,34,51,.75)'; ctx.beginPath(); ctx.roundRect(e.x - w / 2 - 2, e.y - r - 18, w + 4, 8, 4); ctx.fill();
    ctx.fillStyle = PAPER; ctx.beginPath(); ctx.roundRect(e.x - w / 2, e.y - r - 16, w * Math.max(0, e.hp / e.maxHp), 4, 2); ctx.fill();
  }
}

function drawProj(pr) {
  if (pr.kind === 'flame') {
    ctx.globalAlpha = Math.max(0, pr.life / .45) * .7; ctx.fillStyle = pr.life > .22 ? '#ffc23d' : FIRE;
    ctx.beginPath(); ctx.arc(pr.x, pr.y, pr.r, 0, TAU); ctx.fill(); ctx.globalAlpha = 1; return;
  }
  if (pr.kind === 'rocket') {
    ctx.save(); ctx.translate(pr.x, pr.y); ctx.rotate(Math.atan2(pr.vy, pr.vx));
    ctx.fillStyle = pr.col; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(-10, -5, 20, 10, 4); ctx.fill(); ctx.stroke();
    ctx.restore(); return;
  }
  const s = hyp(pr.vx, pr.vy) || 1, len = pr.kind === 'snipe' ? 70 : 18;
  ctx.lineCap = 'round';
  if (pr.owner === 'e') { ctx.strokeStyle = INK; ctx.lineWidth = pr.r * 2 + 3; ctx.beginPath(); ctx.moveTo(pr.x, pr.y); ctx.lineTo(pr.x - pr.vx / s * len, pr.y - pr.vy / s * len); ctx.stroke(); }
  ctx.strokeStyle = pr.owner === 'p' ? pr.col : '#ff4d7d'; ctx.lineWidth = pr.r * 1.3;
  ctx.beginPath(); ctx.moveTo(pr.x, pr.y); ctx.lineTo(pr.x - pr.vx / s * len, pr.y - pr.vy / s * len); ctx.stroke();
}

function drawFx(f) {
  const a = f.t / f.max;
  if (f.kind === 'swing') {
    const x = f.follow ? f.follow.x : f.x, y = f.follow ? f.follow.y : f.y;
    ctx.globalAlpha = a * .5; ctx.fillStyle = f.col;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, f.range, f.a - f.arc / 2, f.a + f.arc / 2); ctx.closePath(); ctx.fill();
  } else if (f.kind === 'miss') {
    ctx.globalAlpha = a; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.setLineDash([3, 9]); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(f.x, f.y); ctx.lineTo(f.x2, f.y2); ctx.stroke(); ctx.setLineDash([]);
  } else if (f.kind === 'boom') {
    ctx.globalAlpha = a; ctx.strokeStyle = FIRE; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r * (1.1 - a * .6), 0, TAU); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

// Edge arrows for things off screen: enemies get small red chevrons, other players get a badge in their colour.
function drawIndicators(view) {
  const c = G.cam, m = 44, hx = CW / 2 - m, hy = CH / 2 - m;
  const edge = (x, y) => {
    if (x > view.l + 60 && x < view.r - 60 && y > view.t + 60 && y < view.b - 60) return null;
    const a = Math.atan2(y - c.y, x - c.x);
    const t = Math.min(hx / Math.abs(Math.cos(a) || 1e-6), hy / Math.abs(Math.sin(a) || 1e-6));
    return { a, x: CW / 2 + Math.cos(a) * t, y: CH / 2 + Math.sin(a) * t };
  };
  for (const e of G.enemies) {
    const s = edge(e.x, e.y); if (!s) continue;
    ctx.save(); ctx.translate(s.x, s.y); ctx.rotate(s.a);
    ctx.fillStyle = '#e5245e'; ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = 2; ctx.lineJoin = 'round';
    const k = e.boss ? 1.8 : 1;
    ctx.beginPath(); ctx.moveTo(9 * k, 0); ctx.lineTo(-6 * k, -8 * k); ctx.lineTo(-2 * k, 0); ctx.lineTo(-6 * k, 8 * k); ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.restore();
  }
  for (const r of G.remotes.values()) {
    if (!r.alive || r.x === undefined) continue;
    const s = edge(r.x, r.y); if (!s) continue;
    // badge pulled slightly inward so it never overlaps the enemy chevrons on the edge
    const x = s.x - Math.cos(s.a) * 14, y = s.y - Math.sin(s.a) * 14;
    ctx.fillStyle = PAPER; ctx.strokeStyle = r.color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(x, y, 15, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.save(); ctx.translate(x, y); ctx.rotate(s.a);
    ctx.fillStyle = r.color; ctx.strokeStyle = INK; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-5, -7); ctx.lineTo(-5, 7); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    ctx.font = `700 11px ${FONT}`; ctx.textAlign = 'center'; ctx.fillStyle = INK;
    ctx.fillText((r.name || '?').slice(0, 10), x - Math.cos(s.a) * 30, y - Math.sin(s.a) * 30 + 4);
  }
}

function drawCrosshair() {
  const p = G.player, mx = Input.mouse.x, my = Input.mouse.y;
  const range = PHYS.GRAPPLE_RANGE * G.stats.grapple, dx = Math.cos(p.aim), dy = Math.sin(p.aim);
  let inRange = rayRects(p.x, p.y, dx, dy, range, G.map.rects).hit !== null;
  if (!inRange) for (const e of G.enemies) if (rayCircle(p.x, p.y, dx, dy, e.x, e.y, e.r + 8) !== null && hyp(e.x - p.x, e.y - p.y) < range) { inRange = true; break; }
  ctx.lineWidth = 2.5; ctx.strokeStyle = inRange ? ACCENT : 'rgba(27,34,51,.4)';
  ctx.beginPath(); ctx.arc(mx, my, 13, 0, TAU); ctx.stroke();
  ctx.fillStyle = inRange ? ACCENT : 'rgba(27,34,51,.5)'; ctx.beginPath(); ctx.arc(mx, my, 2.5, 0, TAU); ctx.fill();
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    ctx.beginPath(); ctx.moveTo(mx + Math.cos(a) * 17, my + Math.sin(a) * 17); ctx.lineTo(mx + Math.cos(a) * 23, my + Math.sin(a) * 23); ctx.stroke();
  }
}
