// ---------- helpers ----------
const TAU = Math.PI * 2;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const hyp = Math.hypot;
function mulberry(seed) {
  return function () {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ---------- input ----------
const Input = { keys: {}, pressed: {}, mouse: { x: 0, y: 0, l: false, r: false, rPressed: false } };
addEventListener('keydown', e => {
  if (e.target && e.target.tagName === 'INPUT') return; // typing a name or lobby code
  if (!Input.keys[e.code]) Input.pressed[e.code] = true;
  Input.keys[e.code] = true;
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => { Input.keys[e.code] = false; });
addEventListener('blur', () => { Input.keys = {}; Input.mouse.l = Input.mouse.r = false; });
// read the full button bitmask on every event so holding both buttons at once never drops one
const syncButtons = e => { Input.mouse.l = !!(e.buttons & 1); Input.mouse.r = !!(e.buttons & 2); };
addEventListener('mousemove', e => { Input.mouse.x = e.clientX; Input.mouse.y = e.clientY; syncButtons(e); });
addEventListener('mousedown', e => { syncButtons(e); if (e.button === 2) Input.mouse.rPressed = true; });
addEventListener('mouseup', syncButtons);
addEventListener('contextmenu', e => e.preventDefault());
const keyDown = (...c) => c.some(k => Input.keys[k]);
const keyHit = (...c) => c.some(k => Input.pressed[k]);

// ---------- map ----------
function genMap(level) {
  const R = mulberry(level * 9973 + 17);
  const W = 4600, H = 1900, rects = [];
  rects.push({ x: -300, y: H - 80, w: W + 600, h: 400, floor: true });
  rects.push({ x: -300, y: -300, w: 300, h: H + 600 });
  rects.push({ x: W, y: -300, w: 300, h: H + 600 });
  rects.push({ x: -300, y: -300, w: W + 600, h: 300 });
  const overlaps = (a, pad) => rects.some(b =>
    a.x < b.x + b.w + pad && a.x + a.w + pad > b.x && a.y < b.y + b.h + pad && a.y + a.h + pad > b.y);
  // pillars rising from the floor
  for (let i = 0; i < 6; i++) {
    const h = 160 + R() * 460, w = 50 + R() * 70;
    const x = 450 + i * (W - 900) / 5 + (R() - .5) * 260;
    rects.push({ x, y: H - 80 - h, w, h, pillar: true });
  }
  // blocks hanging from the ceiling
  for (let i = 0; i < 6; i++) {
    const w = 80 + R() * 160, h = 120 + R() * 320;
    const r = { x: 200 + R() * (W - 400 - w), y: 0, w, h };
    if (!overlaps(r, 120)) rects.push(r);
  }
  // floating platforms
  let tries = 0, n = 0;
  while (n < 24 && tries++ < 400) {
    const w = 140 + R() * 300, h = 26 + R() * 18;
    const r = { x: 60 + R() * (W - 120 - w), y: 260 + R() * (H - 560), w, h, plat: true };
    if (!overlaps(r, 110)) { rects.push(r); n++; }
  }
  return { W, H, rects, surfs: rects.filter(r => r.plat || r.floor || r.pillar) };
}

function pointFree(x, y, rad, rects) {
  return !rects.some(r => x + rad > r.x && x - rad < r.x + r.w && y + rad > r.y && y - rad < r.y + r.h);
}

// ---------- physics: centre based AABB, resolved by minimum penetration ----------
// Floating platforms (r.plat) are one sided: you pass up through them and land on top.
// Entities set e.py (y before the move) so we know whether they came from above.
function collide(e, rects) {
  e.onGround = false; e.wall = 0; e.groundRect = null;
  const hw = e.w / 2, hh = e.h / 2;
  for (const r of rects) {
    const ox = Math.min(e.x + hw, r.x + r.w) - Math.max(e.x - hw, r.x);
    const oy = Math.min(e.y + hh, r.y + r.h) - Math.max(e.y - hh, r.y);
    if (ox <= 0 || oy <= 0) continue;
    if (r.plat) {
      if (e.flying || e.dropT > 0 || e.vy < 0 || e.py + hh > r.y + 2) continue;
      e.y = r.y - hh; e.vy = 0; e.onGround = true; e.groundRect = r;
      continue;
    }
    if (ox < oy) {
      // vault: if a wall's top edge is level with your lower body, hop onto it and keep momentum
      const lift = e.y + hh - r.y, toward = e.x < r.x + r.w / 2 ? e.vx >= 0 : e.vx <= 0;
      if (e.vault && lift > 0 && lift <= Math.min(e.vault, e.h * .8) && toward && boxFree(e.x, r.y - hh - .5, hw, hh, rects)) {
        e.y = r.y - hh - .5; if (e.vy > 0) e.vy = 0; e.onGround = true; e.groundRect = r;
        continue;
      }
      if (e.x < r.x + r.w / 2) { e.x -= ox; if (e.vx > 0) e.vx = 0; e.wall = 1; }
      else { e.x += ox; if (e.vx < 0) e.vx = 0; e.wall = -1; }
    } else {
      if (e.y < r.y + r.h / 2) { e.y -= oy; if (e.vy > 0) e.vy = 0; e.onGround = true; e.groundRect = r; }
      else { e.y += oy; if (e.vy < 0) e.vy = 0; }
    }
  }
  // probe 1px beneath so standing still still counts as grounded
  if (!e.onGround) {
    for (const r of rects) {
      if (r.plat && e.dropT > 0) continue;
      if (e.x + hw > r.x && e.x - hw < r.x + r.w && Math.abs(e.y + hh - r.y) < 1.5) { e.onGround = true; e.groundRect = r; break; }
    }
  }
}

function boxFree(x, y, hw, hh, rects) {
  return !rects.some(r => !r.plat && x + hw > r.x && x - hw < r.x + r.w && y + hh > r.y && y - hh < r.y + r.h);
}

// ray vs AABB, returns distance along unit direction or null
function rayRect(ox, oy, dx, dy, r) {
  let tmin = -Infinity, tmax = Infinity;
  if (dx !== 0) {
    const a = (r.x - ox) / dx, b = (r.x + r.w - ox) / dx;
    tmin = Math.max(tmin, Math.min(a, b)); tmax = Math.min(tmax, Math.max(a, b));
  } else if (ox < r.x || ox > r.x + r.w) return null;
  if (dy !== 0) {
    const a = (r.y - oy) / dy, b = (r.y + r.h - oy) / dy;
    tmin = Math.max(tmin, Math.min(a, b)); tmax = Math.min(tmax, Math.max(a, b));
  } else if (oy < r.y || oy > r.y + r.h) return null;
  if (tmax < 0 || tmin > tmax) return null;
  return Math.max(tmin, 0);
}
function rayRects(ox, oy, dx, dy, maxD, rects) {
  let best = maxD, hit = null;
  for (const r of rects) {
    const t = rayRect(ox, oy, dx, dy, r);
    if (t !== null && t < best) { best = t; hit = r; }
  }
  return { t: best, hit };
}
function rayCircle(ox, oy, dx, dy, cx, cy, rad) {
  const fx = ox - cx, fy = oy - cy;
  const b = fx * dx + fy * dy, c = fx * fx + fy * fy - rad * rad;
  const disc = b * b - c;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : (c < 0 ? 0 : null);
}
function lineOfSight(ax, ay, bx, by, rects) {
  const d = hyp(bx - ax, by - ay);
  if (d < 1) return true;
  return rayRects(ax, ay, (bx - ax) / d, (by - ay) / d, d, rects).hit === null;
}
// distance from point to segment
function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy;
  const t = l2 ? clamp(((px - ax) * vx + (py - ay) * vy) / l2, 0, 1) : 0;
  return hyp(px - ax - vx * t, py - ay - vy * t);
}
