// Lumora image engine: renders one photo from its original pixels plus its settings.
// Used for the interactive preview (small) and for full-resolution export (in a worker).
import { clamp, sst, mk, ctx, dist, cen, grow, pts, lum } from './util.js';
import { POLY, PORTRAIT, A_KEYS } from './settings.js';

// ---------- blur primitives ----------
export function blurF(a, w, h, c, r, passes = 3) {
  r = Math.max(1, Math.round(r)); const b = new Float32Array(a.length); const iv = 1 / (2 * r + 1);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let ch = 0; ch < c; ch++) {
        let s = a[row * c + ch] * (r + 1);
        for (let i = 1; i <= r; i++) s += a[(row + Math.min(i, w - 1)) * c + ch];
        for (let x = 0; x < w; x++) {
          b[(row + x) * c + ch] = s * iv;
          s += a[(row + Math.min(x + r + 1, w - 1)) * c + ch] - a[(row + Math.max(x - r, 0)) * c + ch];
        }
      }
    }
    for (let x = 0; x < w; x++) {
      for (let ch = 0; ch < c; ch++) {
        let s = b[x * c + ch] * (r + 1);
        for (let i = 1; i <= r; i++) s += b[(Math.min(i, h - 1) * w + x) * c + ch];
        for (let y = 0; y < h; y++) {
          a[(y * w + x) * c + ch] = s * iv;
          s += b[(Math.min(y + r + 1, h - 1) * w + x) * c + ch] - b[(Math.max(y - r, 0) * w + x) * c + ch];
        }
      }
    }
  }
  return a;
}
// Blur RGBA pixels. Large radii run at reduced scale. premult weights colours by alpha; boost brightens highlights (bokeh).
export function blurPx(px, w, h, r, premult = false, boost = 0) {
  const f = r > 6 ? r / 6 : 1;
  let sw = w, sh = h, src = px;
  if (f > 1.3) {
    sw = Math.max(2, Math.round(w / f)); sh = Math.max(2, Math.round(h / f));
    const a = mk(w, h); ctx(a).putImageData(new ImageData(new Uint8ClampedArray(px), w, h), 0, 0);
    const b = mk(sw, sh), bx = ctx(b); bx.imageSmoothingQuality = 'high'; bx.drawImage(a, 0, 0, sw, sh);
    src = bx.getImageData(0, 0, sw, sh).data; r = r / f;
  }
  const n = sw * sh, F = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const al = premult ? src[i * 4 + 3] / 255 : 1;
    for (let c = 0; c < 3; c++) { let v = src[i * 4 + c]; if (boost) v += Math.max(0, v - 185) * boost * 5; F[i * 4 + c] = v * al; }
    F[i * 4 + 3] = al;
  }
  blurF(F, sw, sh, 4, r);
  const o = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) { const al = premult ? Math.max(F[i * 4 + 3], 1e-4) : 1; o[i * 4] = F[i * 4] / al; o[i * 4 + 1] = F[i * 4 + 1] / al; o[i * 4 + 2] = F[i * 4 + 2] / al; o[i * 4 + 3] = 255; }
  if (sw === w && sh === h) return o;
  const s = mk(sw, sh); ctx(s).putImageData(new ImageData(o, sw, sh), 0, 0);
  const t = mk(w, h), tx = ctx(t); tx.imageSmoothingQuality = 'high'; tx.drawImage(s, 0, 0, w, h);
  return tx.getImageData(0, 0, w, h).data;
}
export function blurM(m, w, h, r) {
  if (r < 0.5) return m;
  if (r > 8) { // large radius: through the scaled path
    const px = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < m.length; i++) { px[i * 4] = m[i]; px[i * 4 + 3] = 255; }
    const b = blurPx(px, w, h, r); const o = new Uint8ClampedArray(m.length); for (let i = 0; i < o.length; i++) o[i] = b[i * 4]; return o;
  }
  const F = Float32Array.from(m); blurF(F, w, h, 1, r, 2); const o = new Uint8ClampedArray(m.length); for (let i = 0; i < o.length; i++) o[i] = F[i]; return o;
}

// ---------- masks and regions ----------
function readPlanes(bitmap, W, H) {
  const c = mk(W, H), x = ctx(c); x.imageSmoothingQuality = 'high'; x.drawImage(bitmap, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data; const n = W * H;
  const r = new Uint8ClampedArray(n), g = new Uint8ClampedArray(n), b = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) { r[i] = d[i * 4]; g[i] = d[i * 4 + 1]; b[i] = d[i * 4 + 2]; }
  return [r, g, b];
}
export function bbox(p, W, H, pad) {
  let a = 1e9, b = 1e9, c = -1e9, d = -1e9;
  for (const q of p) { a = Math.min(a, q.x); b = Math.min(b, q.y); c = Math.max(c, q.x); d = Math.max(d, q.y); }
  const x0 = clamp(Math.floor(a - pad), 0, W - 1), y0 = clamp(Math.floor(b - pad), 0, H - 1);
  return { x0, y0, w: Math.max(1, Math.min(W, Math.ceil(c + pad)) - x0), h: Math.max(1, Math.min(H, Math.ceil(d + pad)) - y0) };
}
function polyMask(R, polys, feather, neg) {
  const c = mk(R.w, R.h), x = ctx(c); x.fillStyle = '#fff';
  const path = (p) => { x.beginPath(); p.forEach((q, i) => (i ? x.lineTo(q.x - R.x0, q.y - R.y0) : x.moveTo(q.x - R.x0, q.y - R.y0))); x.closePath(); x.fill(); };
  polys.forEach(path);
  if (neg) { x.globalCompositeOperation = 'destination-out'; neg.forEach(path); }
  const d = x.getImageData(0, 0, R.w, R.h).data; const m = new Uint8ClampedArray(R.w * R.h);
  for (let i = 0; i < m.length; i++) m[i] = d[i * 4 + 3];
  return blurM(m, R.w, R.h, feather);
}
function circleMask(R, c, r, feather) {
  const m = new Uint8ClampedArray(R.w * R.h);
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) { const d = Math.hypot(x + R.x0 - c.x, y + R.y0 - c.y); m[y * R.w + x] = 255 * (1 - sst(r - feather, r + feather, d)); }
  return m;
}
const getR = (d, W, R) => { const o = new Uint8ClampedArray(R.w * R.h * 4); for (let y = 0; y < R.h; y++) o.set(d.subarray(((R.y0 + y) * W + R.x0) * 4, ((R.y0 + y) * W + R.x0 + R.w) * 4), y * R.w * 4); return o; };
const putR = (d, W, R, o) => { for (let y = 0; y < R.h; y++) d.set(o.subarray(y * R.w * 4, (y + 1) * R.w * 4), ((R.y0 + y) * W + R.x0) * 4); };
const cropP = (p, W, R) => { const o = new Uint8ClampedArray(R.w * R.h); for (let y = 0; y < R.h; y++) o.set(p.subarray((R.y0 + y) * W + R.x0, (R.y0 + y) * W + R.x0 + R.w), y * R.w); return o; };

// ---------- per-face settings ----------
export function faceSettings(s, i) { const o = {}; for (const k in PORTRAIT) o[k] = s[k]; const f = s.faces && s.faces[i]; if (f) Object.assign(o, f); return o; }

// ---------- geometry: faces and bodies ----------
function faceOps(lm, fs, ops) {
  const fw = dist(lm[234], lm[454]), fh = dist(lm[10], lm[152]);
  const down = { x: (lm[152].x - lm[10].x) / fh, y: (lm[152].y - lm[10].y) / fh };
  const right = { x: down.y, y: -down.x };
  const c = { x: (lm[234].x + lm[454].x) / 2, y: (lm[234].y + lm[454].y) / 2 };
  const proj = (p, o = c) => (p.x - o.x) * right.x + (p.y - o.y) * right.y;
  const push = (p, R, vx, vy) => ops.push({ t: 0, c: p, R, vx, vy });
  const K = (v) => v / 100;
  if (fs.slim) for (const i of [132, 58, 172, 136, 150, 361, 288, 397, 365, 379, 93, 323]) { const p = lm[i], q = -proj(p) * K(fs.slim) * 0.075; push(p, fw * 0.17, right.x * q, right.y * q); }
  if (fs.jaw) for (const i of [172, 136, 150, 397, 365, 379]) { const p = lm[i], q = -proj(p) * K(fs.jaw) * 0.06, u = -fh * 0.02 * K(fs.jaw); push(p, fw * 0.14, right.x * q + down.x * u, right.y * q + down.y * u); }
  if (fs.cheek) for (const i of [93, 132, 323, 361]) { const p = lm[i], q = proj(p) * K(fs.cheek) * 0.05; push(p, fw * 0.15, right.x * q, right.y * q); }
  if (fs.chin) for (const i of [152, 148, 377, 176, 400]) { const u = fh * 0.06 * K(fs.chin); push(lm[i], fw * 0.18, down.x * u, down.y * u); }
  if (fs.forehead) for (const i of [10, 109, 338, 67, 297, 103, 332]) { const u = -fh * 0.05 * K(fs.forehead); push(lm[i], fw * 0.2, down.x * u, down.y * u); }
  if (fs.nose) { const nw = dist(lm[64], lm[294]); for (const i of [64, 294, 129, 358, 98, 327]) { const p = lm[i], q = -proj(p, lm[4]) * K(fs.nose) * 0.3; push(p, nw * 0.45, right.x * q, right.y * q); } }
  if (fs.eyeSize) for (const e of [POLY.le, POLY.re]) ops.push({ t: 1, c: cen(pts(lm, e)), R: dist(lm[e[0]], lm[e[8]]) * 1.15, a: K(fs.eyeSize) * 0.28 });
  if (fs.smile) for (const i of [61, 291]) { const p = lm[i], sg = Math.sign(proj(p)); const u = -fh * 0.025 * K(fs.smile), q = sg * fw * 0.008 * K(fs.smile); push(p, fw * 0.1, down.x * u + right.x * q, down.y * u + right.y * q); }
  if (fs.symmetry) {
    const m0 = lm[168];
    const refl = (p) => { const qx = p.x - m0.x, qy = p.y - m0.y; const al = qx * down.x + qy * down.y, ac = qx * right.x + qy * right.y; return { x: m0.x + down.x * al - right.x * ac, y: m0.y + down.y * al - right.y * ac }; };
    for (const [a, b] of [[33, 263], [133, 362], [105, 334], [61, 291], [172, 397], [234, 454], [64, 294], [50, 280]]) {
      const pa = lm[a], pb = lm[b], ra = refl(pb), rb = refl(pa), k = K(fs.symmetry) * 0.5;
      push(pa, fw * 0.1, (ra.x - pa.x) * k, (ra.y - pa.y) * k); push(pb, fw * 0.1, (rb.x - pb.x) * k, (rb.y - pb.y) * k);
    }
  }
}
function bodyOps(L, s, fg, W, H, ops, legs) {
  const vis = (i) => L[i] && (L[i].visibility ?? 1) > 0.5 && L[i].x >= 0 && L[i].x < W && L[i].y >= 0 && L[i].y < H;
  if (!vis(11) || !vis(12)) return;
  const sw = dist(L[11], L[12]); if (sw < 8) return;
  const at = (x, y) => { x |= 0; y |= 0; return x < 0 || y < 0 || x >= W || y >= H ? 0 : fg[y * W + x]; };
  const edge = (c, dx, dy, maxD) => { if (at(c.x, c.y) < 128) return null; const st = Math.max(1, maxD / 300); for (let t = st; t < maxD; t += st) { const x = c.x + dx * t, y = c.y + dy * t; if (at(x, y) < 128) return { x, y, d: t }; } return null; };
  const push = (p, R, vx, vy) => ops.push({ t: 0, c: { x: p.x, y: p.y }, R, vx, vy });
  const limb = (a, b, k, maxF, f) => {
    if (!k || !vis(a) || !vis(b)) return; const A = L[a], B = L[b], len = dist(A, B); if (len < 4) return;
    const dx = (B.x - A.x) / len, dy = (B.y - A.y) / len, nx = -dy, ny = dx;
    for (const t of [0.2, 0.4, 0.6, 0.8]) { const c = { x: A.x + dx * len * t, y: A.y + dy * len * t };
      for (const sd of [-1, 1]) { const e = edge(c, nx * sd, ny * sd, sw * maxF); if (!e) continue; const m = e.d * k * f; push(e, Math.max(e.d * 1.6, len * 0.22), -nx * sd * m, -ny * sd * m); } }
  };
  if (s.waist && vis(23) && vis(24)) {
    const ms = { x: (L[11].x + L[12].x) / 2, y: (L[11].y + L[12].y) / 2 }, mh = { x: (L[23].x + L[24].x) / 2, y: (L[23].y + L[24].y) / 2 };
    const len = dist(ms, mh), ax = (mh.x - ms.x) / len, ay = (mh.y - ms.y) / len, nx = -ay, ny = ax;
    for (const t of [0.5, 0.62, 0.74, 0.86, 0.98]) { const c = { x: ms.x + ax * len * t, y: ms.y + ay * len * t }, w = 1 - Math.abs(t - 0.74) * 1.6;
      for (const sd of [-1, 1]) { const e = edge(c, nx * sd, ny * sd, sw * 1.1); if (!e) continue; const m = e.d * (s.waist / 100) * 0.11 * w; push(e, e.d * 0.6, -nx * sd * m, -ny * sd * m); } }
  }
  limb(11, 13, s.arms / 100, 0.35, 0.28); limb(13, 15, s.arms / 100, 0.3, 0.22); limb(12, 14, s.arms / 100, 0.35, 0.28); limb(14, 16, s.arms / 100, 0.3, 0.22);
  limb(23, 25, s.legs / 100, 0.45, 0.22); limb(25, 27, s.legs / 100, 0.35, 0.2); limb(24, 26, s.legs / 100, 0.45, 0.22); limb(26, 28, s.legs / 100, 0.35, 0.2);
  if (s.shoulders) for (const [a, b] of [[11, 12], [12, 11]]) { const dx = (L[a].x - L[b].x) / sw, dy = (L[a].y - L[b].y) / sw; const e = edge(L[a], dx, dy, sw * 0.45) || { x: L[a].x + dx * sw * 0.12, y: L[a].y + dy * sw * 0.12 }; const m = sw * 0.045 * s.shoulders / 100; push(e, sw * 0.24, dx * m, dy * m); }
  if (s.posture) { const dy = L[11].y - L[12].y; if (Math.abs(dy) > 1) { const hi = dy < 0 ? 11 : 12, lo = dy < 0 ? 12 : 11, m = Math.abs(dy) * 0.5 * s.posture / 100; push(L[hi], sw * 0.4, 0, m); push(L[lo], sw * 0.4, 0, -m); } }
  if (s.legLen && vis(23) && vis(24) && (vis(27) || vis(28) || vis(25))) { const hip = Math.max(L[23].y, L[24].y), kn = vis(25) ? L[25].y : hip + sw; const y0 = hip + (kn - hip) * 0.15; if (!legs.k || y0 < legs.y0) { legs.y0 = y0; legs.k = s.legLen / 100 * 0.12; } }
}
function warp(d, W, H, ops, planes) {
  for (const o of ops) { o.x0 = o.c.x - o.R; o.x1 = o.c.x + o.R; o.y0 = o.c.y - o.R; o.y1 = o.c.y + o.R; o.R2 = o.R * o.R; }
  const R = bbox(ops.flatMap((o) => [{ x: o.x0, y: o.y0 }, { x: o.x1, y: o.y1 }]), W, H, 1);
  const o = new Uint8ClampedArray(d); const po = planes.map((p) => new Uint8ClampedArray(p));
  for (let y = R.y0; y < R.y0 + R.h; y++) {
    const act = ops.filter((q) => y >= q.y0 && y <= q.y1); if (!act.length) continue;
    for (let x = R.x0; x < R.x0 + R.w; x++) {
      let dx = 0, dy = 0;
      for (const q of act) { if (x < q.x0 || x > q.x1) continue; const ex = x - q.c.x, ey = y - q.c.y, r2 = (ex * ex + ey * ey) / q.R2; if (r2 < 1) { const w = (1 - r2) * (1 - r2); if (q.t) { dx += ex * q.a * w; dy += ey * q.a * w; } else { dx += q.vx * w; dy += q.vy * w; } } }
      if (!dx && !dy) continue;
      const sx = clamp(x - dx, 0, W - 1.001), sy = clamp(y - dy, 0, H - 1.001), x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0;
      const i00 = y0 * W + x0, j = y * W + x;
      for (let c = 0; c < 3; c++) o[j * 4 + c] = (d[i00 * 4 + c] * (1 - fx) + d[i00 * 4 + 4 + c] * fx) * (1 - fy) + (d[(i00 + W) * 4 + c] * (1 - fx) + d[(i00 + W) * 4 + 4 + c] * fx) * fy;
      for (let k = 0; k < planes.length; k++) { const p = planes[k]; po[k][j] = (p[i00] * (1 - fx) + p[i00 + 1] * fx) * (1 - fy) + (p[i00 + W] * (1 - fx) + p[i00 + W + 1] * fx) * fy; }
    }
  }
  return [o, po];
}
function stretchLegs(d, W, H, y0, k, planes) {
  y0 = Math.max(0, Math.floor(y0)); const src = new Uint8ClampedArray(d); const ps = planes.map((p) => new Uint8ClampedArray(p));
  for (let y = y0; y < H; y++) {
    const sy = y0 + (y - y0) / (1 + k), a = Math.floor(sy), f = sy - a, b = Math.min(H - 1, a + 1);
    for (let x = 0; x < W; x++) { const j = (y * W + x), ia = a * W + x, ib = b * W + x;
      for (let c = 0; c < 3; c++) d[j * 4 + c] = src[ia * 4 + c] * (1 - f) + src[ib * 4 + c] * f;
      for (let q = 0; q < planes.length; q++) planes[q][j] = ps[q][ia] * (1 - f) + ps[q][ib] * f; }
  }
}

// ---------- local retouching ----------
function healSpots(d, W, H, spots) {
  for (const sp of spots) {
    const cx = sp.x * W, cy = sp.y * H, r = Math.max(2, sp.r * W);
    const ring = (ox, oy) => { const m = [0, 0, 0]; let n = 0; for (let a = 0; a < 24; a++) { const t = a / 24 * Math.PI * 2; for (const rr of [1.15, 1.35]) { const x = Math.round(cx + ox + Math.cos(t) * r * rr), y = Math.round(cy + oy + Math.sin(t) * r * rr); if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = (y * W + x) * 4; m[0] += d[i]; m[1] += d[i + 1]; m[2] += d[i + 2]; n++; } } return n ? m.map((q) => q / n) : null; };
    const tgt = ring(0, 0); if (!tgt) continue;
    let best = null, bs = 1e18;
    for (let a = 0; a < 12; a++) {
      const t = a / 12 * Math.PI * 2, ox = Math.cos(t) * r * 2.3, oy = Math.sin(t) * r * 2.3;
      if (cx + ox - r * 1.3 < 0 || cy + oy - r * 1.3 < 0 || cx + ox + r * 1.3 >= W || cy + oy + r * 1.3 >= H) continue;
      const m = ring(ox, oy); if (!m) continue; let v = 0, n = 0; const st = Math.max(1, r / 6);
      for (let y = -r; y <= r; y += st) for (let x = -r; x <= r; x += st) { const i = (Math.round(cy + oy + y) * W + Math.round(cx + ox + x)) * 4; const l = d[i] + d[i + 1] + d[i + 2] - m[0] - m[1] - m[2]; v += l * l; n++; }
      const sc = (m[0] - tgt[0]) ** 2 + (m[1] - tgt[1]) ** 2 + (m[2] - tgt[2]) ** 2 + v / n * 0.5; if (sc < bs) { bs = sc; best = { ox, oy, m }; }
    }
    if (!best) continue;
    const R2 = r * 1.3, x0 = Math.max(0, Math.floor(cx - R2)), x1 = Math.min(W - 1, Math.ceil(cx + R2)), y0 = Math.max(0, Math.floor(cy - R2)), y1 = Math.min(H - 1, Math.ceil(cy + R2));
    const src = new Uint8ClampedArray(d.subarray(0)); // copy: patch is read before writing
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const w = 1 - sst(r * 0.75, R2, Math.hypot(x - cx, y - cy)); if (w <= 0) continue;
      const sx = Math.round(x + best.ox), sy = Math.round(y + best.oy); if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const i = (y * W + x) * 4, j = (sy * W + sx) * 4;
      for (let c = 0; c < 3; c++) d[i + c] = d[i + c] + (src[j + c] + tgt[c] - best.m[c] - d[i + c]) * w;
    }
  }
}
function retouchFace(d, W, H, lm, fs, adaptive, skinP) {
  const fw = dist(lm[234], lm[454]), fh = dist(lm[10], lm[152]); if (fw < 6) return;
  const oval = pts(lm, POLY.oval);
  const needSkin = fs.smooth || fs.blemish || fs.even || fs.redness || fs.shine;
  if (needSkin) {
    const R = bbox([...oval, { x: lm[152].x, y: lm[152].y + fh * 0.45 }], W, H, fw * 0.12);
    const feats = [grow(pts(lm, POLY.le), 1.35), grow(pts(lm, POLY.re), 1.35), grow(pts(lm, POLY.lb), 1.15), grow(pts(lm, POLY.rb), 1.15), grow(pts(lm, POLY.lips), 1.08), ...POLY.nostrils.map((n) => grow(pts(lm, n), 0.9))];
    let m;
    if (skinP) {
      m = cropP(skinP, W, R); const ex = polyMask(R, feats, fw * 0.012);
      const lim = polyMask(R, [grow(oval, 1.08), [{ x: lm[234].x, y: lm[152].y - fh * 0.2 }, { x: lm[454].x, y: lm[152].y - fh * 0.2 }, { x: lm[454].x + fw * 0.05, y: lm[152].y + fh * 0.5 }, { x: lm[234].x - fw * 0.05, y: lm[152].y + fh * 0.5 }]], fw * 0.04);
      for (let i = 0; i < m.length; i++) m[i] = m[i] * (255 - ex[i]) / 255 * lim[i] / 255;
      m = blurM(m, R.w, R.h, fw * 0.008);
    } else m = polyMask(R, [grow(oval, 0.97)], fw * 0.03, feats);
    const o = getR(d, W, R);
    const lo = blurPx(o, R.w, R.h, fw * 0.03), mid = blurPx(o, R.w, R.h, fw * 0.008), fine = blurPx(o, R.w, R.h, Math.max(1, fw * 0.0035));
    // per-face statistics: every face gets corrections fitted to its own skin
    let mr = 0, mg = 0, mb = 0, mn = 0, rho = 0, s1 = 0, s2 = 0;
    for (let i = 0; i < m.length; i += 3) if (m[i] > 200) { const j = i * 4; mr += lo[j]; mg += lo[j + 1]; mb += lo[j + 2]; const dl = lum(mid[j], mid[j + 1], mid[j + 2]) - lum(lo[j], lo[j + 1], lo[j + 2]); rho += Math.abs(dl); s1 += dl; s2 += dl * dl; mn++; }
    if (!mn) return;
    mr /= mn; mg /= mn; mb /= mn; rho /= mn; const sd = Math.sqrt(Math.max(1, s2 / mn - (s1 / mn) ** 2)); const ml = (mr + mg + mb) / 3, mri = mr - (mg + mb) / 2;
    const ad = adaptive ? clamp(rho / 4, 0.6, 1.7) : 1;
    let bm = null;
    if (fs.blemish) {
      bm = new Uint8ClampedArray(m.length);
      for (let i = 0; i < m.length; i++) { if (m[i] < 20) continue; const j = i * 4; const dl = lum(mid[j], mid[j + 1], mid[j + 2]) - lum(lo[j], lo[j + 1], lo[j + 2]); const red = (mid[j] - (mid[j + 1] + mid[j + 2]) / 2) - (lo[j] - (lo[j + 1] + lo[j + 2]) / 2);
        bm[i] = Math.min(255, (sst(sd * 1.1, sd * 2.8, -dl) + 0.6 * sst(5, 20, red)) * 255) * m[i] / 255; }
      bm = blurM(bm, R.w, R.h, Math.max(1, fw * 0.005)); for (let i = 0; i < bm.length; i++) bm[i] = Math.min(255, bm[i] * 1.8);
    }
    const sm = fs.smooth / 100 * ad, t = 0.15 + 0.85 * fs.texture / 100, ev = fs.even / 100, rd = fs.redness / 100, sh = fs.shine / 100, bl = fs.blemish / 100;
    for (let i = 0; i < m.length; i++) {
      const w = m[i] / 255; if (w < 0.01) continue; const j = i * 4;
      let r = o[j], g = o[j + 1], b = o[j + 2];
      const tr = lo[j] + (o[j] - fine[j]) * t, tg = lo[j + 1] + (o[j + 1] - fine[j + 1]) * t, tb = lo[j + 2] + (o[j + 2] - fine[j + 2]) * t;
      if (bm) { const k = bm[i] / 255 * bl; r += (tr - r) * k; g += (tg - g) * k; b += (tb - b) * k; }
      if (sm) { const L = (r + g + b) / 3, Ll = (lo[j] + lo[j + 1] + lo[j + 2]) / 3; const k = Math.min(1, sm * (1 - sst(28, 70, Math.abs(L - Ll)))); r += (tr - r) * k; g += (tg - g) * k; b += (tb - b) * k; }
      if (ev) { const L = (r + g + b) / 3; r += ((mr - ml) - (r - L)) * ev * 0.6; g += ((mg - ml) - (g - L)) * ev * 0.6; b += ((mb - ml) - (b - L)) * ev * 0.6; }
      if (rd) { const ri = r - (g + b) / 2; if (ri > mri) { const q = (ri - mri) * rd * 0.6; r -= q * 0.7; g += q * 0.15; b += q * 0.15; } }
      if (sh) { const L = (r + g + b) / 3; const k = sst(165, 235, L) * sh * 0.45; if (L > 0) { const f = 1 - k * (L - 150) / L; r *= f; g *= f; b *= f; } }
      o[j] += (r - o[j]) * w; o[j + 1] += (g - o[j + 1]) * w; o[j + 2] += (b - o[j + 2]) * w;
    }
    putR(d, W, R, o);
  }
  if (fs.faceFill || fs.faceBright) {
    const R = bbox(oval, W, H, fw * 0.05), m = polyMask(R, [oval], fw * 0.05), o = getR(d, W, R), big = blurPx(o, R.w, R.h, fw * 0.08);
    const Ls = []; for (let i = 0; i < m.length; i += 5) if (m[i] > 200) Ls.push(lum(big[i * 4], big[i * 4 + 1], big[i * 4 + 2]));
    Ls.sort((a, b) => a - b); const T = Ls.length ? Ls[Math.floor(Ls.length * 0.75)] : 128;
    for (let i = 0; i < m.length; i++) { const w = m[i] / 255; if (w < 0.01) continue; const j = i * 4; const Lb = lum(big[j], big[j + 1], big[j + 2]), L = Math.max(1, lum(o[j], o[j + 1], o[j + 2]));
      const add = (Math.max(0, T - Lb) * fs.faceFill / 100 * 0.8 + fs.faceBright / 100 * 40) * w; const f = (L + add) / L; o[j] *= f; o[j + 1] *= f; o[j + 2] *= f; }
    putR(d, W, R, o);
  }
  if (fs.underDark || fs.underBags || fs.underBright || fs.underLines) {
    for (const ids of [POLY.ll, POLY.rl]) {
      const p = pts(lm, ids), eh = fw * 0.06; const top = p.map((q) => ({ x: q.x, y: q.y + eh * 0.3 })), bot = p.map((q) => ({ x: q.x, y: q.y + eh * 1.6 })).reverse();
      const poly = [...top, ...bot], R = bbox(poly, W, H, fw * 0.05), m = polyMask(R, [poly], fw * 0.02), o = getR(d, W, R);
      const lo = blurPx(o, R.w, R.h, fw * 0.02), mid = blurPx(o, R.w, R.h, fw * 0.006), fine = blurPx(o, R.w, R.h, 1);
      // cheek reference colour just below the dark circle
      const cc = cen(p), ref = [0, 0, 0]; let n = 0; const rr = fw * 0.04, cy = cc.y + eh * 2.6;
      for (let y = Math.max(0, Math.round(cy - rr)); y < Math.min(H, cy + rr); y += 2) for (let x = Math.max(0, Math.round(cc.x - rr)); x < Math.min(W, cc.x + rr); x += 2) { const i = (y * W + x) * 4; ref[0] += d[i]; ref[1] += d[i + 1]; ref[2] += d[i + 2]; n++; }
      if (n) for (let c = 0; c < 3; c++) ref[c] /= n;
      for (let i = 0; i < m.length; i++) { const w = m[i] / 255; if (w < 0.01) continue; const j = i * 4;
        for (let c = 0; c < 3; c++) { let v = o[j + c];
          if (fs.underDark && n) v += (ref[c] - lo[j + c]) * fs.underDark / 100 * 0.8;
          if (fs.underBags) v += (lo[j + c] + (o[j + c] - mid[j + c]) * 0.55 - o[j + c]) * fs.underBags / 100;
          if (fs.underLines) v += (mid[j + c] + (o[j + c] - fine[j + c]) * 0.5 - o[j + c]) * fs.underLines / 100 * 0.8;
          if (fs.underBright) v += (255 - v) * 0.12 * fs.underBright / 100;
          o[j + c] += (v - o[j + c]) * w; } }
      putR(d, W, R, o);
    }
  }
  if (fs.eyes || fs.eyeWhite || fs.iris || fs.eyeSharp || fs.catch || fs.redEye) {
    for (const [ids, ic, ir] of [[POLY.le, 468, [469, 470, 471, 472]], [POLY.re, 473, [474, 475, 476, 477]]]) {
      const poly = grow(pts(lm, ids), 1.05), R = bbox(poly, W, H, fw * 0.05);
      const em = polyMask(R, [poly], Math.max(0.6, fw * 0.004));
      const hasIris = lm.length > 477; const icp = hasIris ? lm[ic] : cen(poly); const irad = hasIris ? ir.reduce((a, i) => a + dist(lm[i], icp), 0) / 4 : dist(lm[ids[0]], lm[ids[8]]) * 0.22;
      const im = circleMask(R, icp, irad, Math.max(0.6, irad * 0.15)); for (let i = 0; i < im.length; i++) im[i] = im[i] * em[i] / 255;
      const o = getR(d, W, R), lo = blurPx(o, R.w, R.h, Math.max(1, irad * 0.5));
      let iL = 0, iL2 = 0, iN = 0; for (let i = 0; i < im.length; i++) if (im[i] > 180) { const L = lum(o[i * 4], o[i * 4 + 1], o[i * 4 + 2]); iL += L; iL2 += L * L; iN++; }
      const imean = iN ? iL / iN : 0, isd = iN ? Math.sqrt(Math.max(1, iL2 / iN - imean * imean)) : 1;
      let sharpM = null, bl = null; if (fs.eyeSharp) { sharpM = polyMask(R, [grow(pts(lm, ids), 1.35)], fw * 0.01); bl = blurPx(o, R.w, R.h, Math.max(1, fw * 0.004)); }
      for (let i = 0; i < em.length; i++) {
        const j = i * 4, we = em[i] / 255, wi = im[i] / 255, ws = Math.max(0, we - wi * 1.2);
        let r = o[j], g = o[j + 1], b = o[j + 2];
        if (sharpM && sharpM[i]) { const k = sharpM[i] / 255 * fs.eyeSharp / 100 * 1.6; r += (r - bl[j]) * k; g += (g - bl[j + 1]) * k; b += (b - bl[j + 2]) * k; }
        if (we > 0.01) {
          const L = lum(r, g, b);
          if (fs.eyes) { const a = fs.eyes / 100, lift = (255 - L) * 0.2 * a * sst(20, 90, L) * we; r = L + (r + lift - L) * (1 + 0.3 * a * we); g = L + (g + lift - L) * (1 + 0.3 * a * we); b = L + (b + lift - L) * (1 + 0.3 * a * we); }
          if (fs.eyeWhite && ws > 0.01) { const a = fs.eyeWhite / 100 * ws, ri = r - (g + b) / 2; if (ri > 0) r -= ri * 0.7 * a; const L2 = lum(r, g, b); r = L2 + (r - L2) * (1 - 0.35 * a) + (255 - L2) * 0.18 * a; g = L2 + (g - L2) * (1 - 0.35 * a) + (255 - L2) * 0.18 * a; b = L2 + (b - L2) * (1 - 0.35 * a) + (255 - L2) * 0.18 * a; }
          if (wi > 0.01) {
            if (fs.redEye && r > 1.4 * Math.max(g, b) && r > 50) { const a = fs.redEye / 100 * wi; r += (Math.max(g, b) * 0.9 - r) * a; g *= 1 - 0.15 * a; b *= 1 - 0.15 * a; }
            if (fs.iris) { const a = fs.iris / 100 * wi, L3 = lum(r, g, b); r = L3 + (r - L3) * (1 + 0.6 * a); g = L3 + (g - L3) * (1 + 0.6 * a); b = L3 + (b - L3) * (1 + 0.6 * a); const ml = lum(lo[j], lo[j + 1], lo[j + 2]); const k = 1 + 0.5 * a; r = ml + (r - ml) * k + (r - ml) * 0; g = ml + (g - ml) * k; b = ml + (b - ml) * k; }
            if (fs.catch) { const L4 = lum(r, g, b), a = fs.catch / 100 * wi * sst(imean + isd * 1.5, imean + isd * 3, L4); r += (255 - r) * 0.6 * a; g += (255 - g) * 0.6 * a; b += (255 - b) * 0.6 * a; }
          }
        }
        o[j] = r; o[j + 1] = g; o[j + 2] = b;
      }
      putR(d, W, R, o);
    }
  }
  if (fs.teeth || fs.teethBright) {
    const p = pts(lm, POLY.inner), R = bbox(p, W, H, fw * 0.02), m = polyMask(R, [p], Math.max(0.6, fw * 0.004)), o = getR(d, W, R);
    for (let i = 0; i < m.length; i++) { const w0 = m[i] / 255; if (!w0) continue; const j = i * 4; let r = o[j], g = o[j + 1], b = o[j + 2]; const L = lum(r, g, b), mx = Math.max(r, g, b), mn = Math.min(r, g, b), sat = mx ? (mx - mn) / mx : 0;
      const tw = w0 * sst(60, 130, L) * (1 - sst(0.35, 0.6, sat) * 0.8); if (tw < 0.01) continue;
      if (fs.teeth) { const a = fs.teeth / 100 * tw, y = (r + g) / 2 - b; let nr = r, ng = g, nb = b; if (y > 0) { nb += y * 0.75; nr -= y * 0.1; } nr = L + (nr - L) * 0.6; ng = L + (ng - L) * 0.6; nb = L + (nb - L) * 0.6; r += (nr - r) * a; g += (ng - g) * a; b += (nb - b) * a; }
      if (fs.teethBright) { const a = fs.teethBright / 100 * tw; r += (255 - r) * 0.18 * a; g += (255 - g) * 0.18 * a; b += (255 - b) * 0.18 * a; }
      o[j] = r; o[j + 1] = g; o[j + 2] = b; }
    putR(d, W, R, o);
  }
}
function recolorClothes(d, W, H, clothP, seeds, hex, amt) {
  const n = W * H; let sel;
  if (seeds && seeds.length) {
    sel = new Uint8ClampedArray(n); const q = new Int32Array(n); let qh = 0, qt = 0;
    for (const s of seeds) { const x = Math.round(s.x * W), y = Math.round(s.y * H); if (x < 0 || y < 0 || x >= W || y >= H) continue; const i = y * W + x; if (clothP[i] > 110 && !sel[i]) { sel[i] = 255; q[qt++] = i; } }
    while (qh < qt) { const i = q[qh++], x = i % W; for (const j of [i - 1, i + 1, i - W, i + W]) { if (j < 0 || j >= n || (j === i - 1 && x === 0) || (j === i + 1 && x === W - 1)) continue; if (!sel[j] && clothP[j] > 110) { sel[j] = 255; q[qt++] = j; } } }
    sel = blurM(sel, W, H, Math.max(1, Math.max(W, H) * 0.0008)); for (let i = 0; i < n; i++) sel[i] = Math.min(sel[i], clothP[i] * 1.3);
  } else sel = clothP;
  const v = parseInt(hex.slice(1), 16), T = [v >> 16 & 255, v >> 8 & 255, v & 255];
  let sL = 0, sn = 0; for (let i = 0; i < n; i += 3) if (sel[i] > 180) { sL += lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); sn++; }
  if (!sn) return; const mL = Math.max(4, sL / sn), a = amt / 100;
  for (let i = 0; i < n; i++) { const w = sel[i] / 255 * a; if (w < 0.01) continue; const j = i * 4; const ratio = lum(d[j], d[j + 1], d[j + 2]) / mL;
    for (let c = 0; c < 3; c++) d[j + c] += (T[c] * ratio - d[j + c]) * w; }
}

// ---------- noise and detail ----------
function denoise(d, W, H, s) {
  const strip = 256, rc = 1 + s.nrColor / 100 * Math.max(W, H) * 0.003, rl = Math.max(1, Math.round(Math.max(W, H) / 1600)), pad = Math.ceil(Math.max(rc, rl) * 3) + 2;
  const eps = (s.nr / 100) ** 2 * 700, keep = s.nrDetail / 100 * 0.6;
  const out = new Uint8ClampedArray(d);
  for (let y0 = 0; y0 < H; y0 += strip) {
    const a = Math.max(0, y0 - pad), b = Math.min(H, y0 + strip + pad), h = b - a, n = W * h;
    const Y = new Float32Array(n), C = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { const j = (a * W + i) * 4, r = d[j], g = d[j + 1], bb = d[j + 2]; const yy = 0.299 * r + 0.587 * g + 0.114 * bb; Y[i] = yy; C[i * 2] = bb - yy; C[i * 2 + 1] = r - yy; }
    if (s.nrColor) blurF(C, W, h, 2, rc, 2);
    let Q = Y;
    if (s.nr) { // guided filter keeps edges while flattening noise
      const mI = Float32Array.from(Y), mII = new Float32Array(n); for (let i = 0; i < n; i++) mII[i] = Y[i] * Y[i];
      blurF(mI, W, h, 1, rl, 1); blurF(mII, W, h, 1, rl, 1);
      const A = new Float32Array(n), B = new Float32Array(n);
      for (let i = 0; i < n; i++) { const v = mII[i] - mI[i] * mI[i]; A[i] = v / (v + eps); B[i] = mI[i] - A[i] * mI[i]; }
      blurF(A, W, h, 1, rl, 1); blurF(B, W, h, 1, rl, 1);
      Q = new Float32Array(n); for (let i = 0; i < n; i++) { const q = A[i] * Y[i] + B[i]; Q[i] = q + (Y[i] - q) * keep; }
    }
    for (let y = y0; y < Math.min(H, y0 + strip); y++) for (let x = 0; x < W; x++) { const i = (y - a) * W + x, j = (y * W + x) * 4; const yy = Q[i], cb = C[i * 2], cr = C[i * 2 + 1];
      out[j] = yy + cr; out[j + 2] = yy + cb; out[j + 1] = (yy - 0.299 * (yy + cr) - 0.114 * (yy + cb)) / 0.587; }
  }
  d.set(out);
}
export function sharpenImg(d, W, H, amount, radius, mask) {
  const strip = 256, pad = Math.ceil(radius * 3) + 3;
  const out = new Uint8ClampedArray(d);
  for (let y0 = 0; y0 < H; y0 += strip) {
    const a = Math.max(0, y0 - pad), b = Math.min(H, y0 + strip + pad), h = b - a, n = W * h;
    const Y = new Float32Array(n); for (let i = 0; i < n; i++) { const j = (a * W + i) * 4; Y[i] = lum(d[j], d[j + 1], d[j + 2]); }
    const Bl = blurF(Float32Array.from(Y), W, h, 1, Math.max(1, radius), radius < 1.5 ? 1 : 2);
    for (let y = y0; y < Math.min(H, y0 + strip); y++) for (let x = 1; x < W - 1; x++) {
      const i = (y - a) * W + x; const up = i - W >= 0 ? Bl[i - W] : Bl[i], dn = i + W < n ? Bl[i + W] : Bl[i];
      const g = Math.abs(Bl[i + 1] - Bl[i - 1]) + Math.abs(dn - up); const w = 1 - mask + mask * sst(1.5, 8, g);
      const add = clamp((Y[i] - Bl[i]) * amount * 2.2, -32, 32) * w; const j = (y * W + x) * 4; out[j] = d[j] + add; out[j + 1] = d[j + 1] + add; out[j + 2] = d[j + 2] + add;
    }
  }
  d.set(out);
}

// ---------- global tone and colour ----------
export function stats(d, step = 16) { let m = [0, 0, 0], q = [0, 0, 0], n = 0; for (let i = 0; i < d.length; i += 4 * step) { for (let c = 0; c < 3; c++) { m[c] += d[i + c]; q[c] += d[i + c] * d[i + c]; } n++; } m = m.map((v) => v / n); return { mean: m, std: q.map((v, c) => Math.sqrt(Math.max(1, v / n - m[c] * m[c]))) }; }
function hue(h) { h = ((h % 360) + 360) % 360 / 60; const x = 1 - Math.abs(h % 2 - 1); const t = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][Math.floor(h) % 6]; const m = (t[0] + t[1] + t[2]) / 3; return t.map((v) => v - m); }
function stageB(d, W, H, s, srcStats) {
  const lut = new Float32Array(256), ex = 2 ** (s.exposure / 60);
  for (let i = 0; i < 256; i++) {
    let v = i / 255 * ex;
    v += s.shadows / 100 * 0.28 * (1 - v) * (1 - v) * Math.min(1, v * 5);
    v += s.highlights / 100 * 0.25 * sst(0.45, 1, v) * (s.highlights < 0 ? v : 1 - v) * 1.6;
    v += s.whites / 100 * 0.15 * sst(0.55, 1, v); v += s.blacks / 100 * 0.12 * (1 - sst(0, 0.35, v));
    const k = s.contrast / 100; if (k) { v = clamp(v, 0, 1); const sc = v < 0.5 ? 0.5 * Math.pow(2 * v, 1 + k) : 1 - 0.5 * Math.pow(2 * (1 - v), 1 + k); v = sc; }
    lut[i] = clamp(v, 0, 1) * 255;
  }
  const rm = 1 + s.temp / 100 * 0.14 + s.tint / 100 * 0.04, gm = 1 - s.tint / 100 * 0.1, bm = 1 - s.temp / 100 * 0.14 + s.tint / 100 * 0.04;
  const sat = 1 + s.saturation / 100, vib = s.vibrance / 100;
  const sh = hue(s.shHue).map((v) => v * s.shSat / 100 * 60), hi = hue(s.hiHue).map((v) => v * s.hiSat / 100 * 60);
  const M = s.match && srcStats ? s.match : null, ma = M ? M.amt / 100 : 0;
  const ca = s.clarity / 100, cl = ca ? blurPx(d, W, H, Math.max(W, H) * 0.012) : null;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];
    if (M) { r += ((r - srcStats.mean[0]) * M.std[0] / srcStats.std[0] + M.mean[0] - r) * ma; g += ((g - srcStats.mean[1]) * M.std[1] / srcStats.std[1] + M.mean[1] - g) * ma; b += ((b - srcStats.mean[2]) * M.std[2] / srcStats.std[2] + M.mean[2] - b) * ma; }
    if (cl) { const L = (r + g + b) / 3, Lb = (cl[i] + cl[i + 1] + cl[i + 2]) / 3; const dd = (L - Lb) * ca * 1.2 * (1 - Math.abs(L / 127.5 - 1) * 0.6); r += dd; g += dd; b += dd; }
    r = lut[clamp(r * rm, 0, 255) | 0]; g = lut[clamp(g * gm, 0, 255) | 0]; b = lut[clamp(b * bm, 0, 255) | 0];
    const L = 0.299 * r + 0.587 * g + 0.114 * b;
    if (sat !== 1 || vib) { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const st = mx ? (mx - mn) / mx : 0; const skinish = r > g && g > b ? 0.5 : 1; const f = sat * (1 + vib * (1 - st) * (vib > 0 ? skinish : 1)); r = L + (r - L) * f; g = L + (g - L) * f; b = L + (b - L) * f; }
    if (s.shSat || s.hiSat) { const t = L / 255, ws = (1 - t) * (1 - t), wh = t * t; r += sh[0] * ws + hi[0] * wh; g += sh[1] * ws + hi[1] * wh; b += sh[2] * ws + hi[2] * wh; }
    d[i] = r; d[i + 1] = g; d[i + 2] = b;
  }
}

// ---------- background, shadows, finishing ----------
function stageC(d, W, H, s, bgP, bgIm) {
  if (s.sharpen) sharpenImg(d, W, H, s.sharpen / 100, 0.4 + s.sharpRadius / 100 * Math.max(W, H) * 0.0012, s.sharpMask / 100);
  if (s.bgMode !== 'none' && bgP) {
    const n = W * H, m = new Uint8ClampedArray(bgP);
    for (const st of s.bgStrokes || []) { const cx = st.x * W, cy = st.y * H, rr = Math.max(1, st.r * W); for (let y = Math.max(0, Math.floor(cy - rr)); y < Math.min(H, cy + rr); y++) for (let x = Math.max(0, Math.floor(cx - rr)); x < Math.min(W, cx + rr); x++) { const f = 1 - sst(rr * 0.6, rr, Math.hypot(x - cx, y - cy)); if (f <= 0) continue; const i = y * W + x; m[i] = st.a > 0 ? Math.max(m[i], f * 255) : Math.min(m[i], (1 - f) * 255); } }
    const e = s.bgEdge / 100 * 0.25, lo = 0.35 + e, hi = 0.7 + e; const bw = new Float32Array(n); for (let i = 0; i < n; i++) bw[i] = sst(lo, hi, m[i] / 255);
    const md = Math.max(W, H);
    if (s.bgMode === 'blur') {
      const p = new Uint8ClampedArray(d); for (let i = 0; i < n; i++) p[i * 4 + 3] = bw[i] * 255;
      const r1 = md * (0.004 + s.bgBlur / 100 * 0.035), boost = s.bgBokeh / 100;
      const big = blurPx(p, W, H, r1, true, boost); let small = null, near = null;
      if (s.bgDepth) { small = blurPx(p, W, H, r1 * 0.35, true, boost * 0.5); const fm = new Uint8ClampedArray(n); for (let i = 0; i < n; i++) fm[i] = (1 - bw[i]) * 255; near = blurM(fm, W, H, md * 0.06); }
      const dd = s.bgDepth / 100;
      for (let i = 0; i < n; i++) { const w = bw[i]; if (w < 0.003) continue; const j = i * 4; let k = 1; if (near) k = 1 - Math.min(1, near[i] / 255 * 2.2) * dd;
        for (let c = 0; c < 3; c++) { const v = small ? small[j + c] + (big[j + c] - small[j + c]) * k : big[j + c]; d[j + c] += (v - d[j + c]) * w; } }
    } else if (s.bgMode === 'color' || s.bgMode === 'cut' || (s.bgMode === 'image' && bgIm)) {
      let bp = null, solid = null;
      if (s.bgMode === 'color') { const v = parseInt(s.bgColor.slice(1), 16); solid = [v >> 16 & 255, v >> 8 & 255, v & 255]; }
      else if (s.bgMode === 'image') { const c = mk(W, H), x = ctx(c); const k = Math.max(W / bgIm.width, H / bgIm.height); x.drawImage(bgIm, (W - bgIm.width * k) / 2, (H - bgIm.height * k) / 2, bgIm.width * k, bgIm.height * k); bp = x.getImageData(0, 0, W, H).data; }
      let shade = null;
      if (s.shadow) shade = groundShadow(bw, W, H, s);
      if (s.bgMode !== 'cut') {
        // keep subject statistics before replacing, to blend it into the new scene
        let sm = [0, 0, 0], sn = 0, bm = [0, 0, 0], bn = 0;
        for (let i = 0; i < n; i += 7) { const j = i * 4; if (bw[i] < 0.3) { sm[0] += d[j]; sm[1] += d[j + 1]; sm[2] += d[j + 2]; sn++; } }
        for (let i = 0; i < n; i++) { const w = bw[i]; if (w < 0.003) continue; const j = i * 4; for (let c = 0; c < 3; c++) { let v = solid ? solid[c] : bp[j + c]; if (shade) v *= 1 - shade[i]; d[j + c] += (v - d[j + c]) * w; } }
        if (s.bgMatch && sn) {
          for (let i = 0; i < n; i += 7) { const j = i * 4; if (bw[i] > 0.7) { bm[0] += d[j]; bm[1] += d[j + 1]; bm[2] += d[j + 2]; bn++; } }
          if (bn) { const k = s.bgMatch / 100; const sh = [0, 1, 2].map((c) => (bm[c] / bn - sm[c] / sn) * 0.12 * k);
            const soft = blurPx(d, W, H, md * 0.006);
            for (let i = 0; i < n; i++) { const w = bw[i], j = i * 4, sub = 1 - w, edge = 4 * w * (1 - w);
              for (let c = 0; c < 3; c++) { let v = d[j + c] + sh[c] * sub; v += (soft[j + c] - v) * edge * k * 0.6; d[j + c] = v; } } }
        }
      } else {
        for (let i = 0; i < n; i++) d[i * 4 + 3] = 255 * Math.max(1 - bw[i], shade ? shade[i] * bw[i] : 0);
        if (shade) for (let i = 0; i < n; i++) if (bw[i] > 0.5 && shade[i] > 0) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 0; }
      }
    }
  }
  if (s.vignette || s.grain) {
    const cx = W / 2, cy = H / 2, dn = 1 / (cx * cx + cy * cy), v = s.vignette / 100, g = s.grain / 100 * 26, gs = Math.max(1, Math.round(Math.max(W, H) / 1600));
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; let f = 1; if (v) { const r = ((x - cx) ** 2 + (y - cy) ** 2) * dn; f = 1 - v * 0.65 * sst(0.15, 1, r); }
      let nz = 0; if (g) { let h = ((x / gs | 0) * 374761393 + (y / gs | 0) * 668265263) ^ 1274126177; h = Math.imul(h ^ (h >>> 13), 1274126177); nz = ((h & 1023) / 1023 - 0.5) * g; }
      d[i] = d[i] * f + nz; d[i + 1] = d[i + 1] * f + nz; d[i + 2] = d[i + 2] * f + nz; }
  }
}
function groundShadow(bw, W, H, s) {
  const n = W * H; let yb = 0; for (let y = H - 1; y >= 0 && !yb; y--) for (let x = 0; x < W; x += 2) if (bw[y * W + x] < 0.5) { yb = y; break; }
  if (!yb) return null;
  const src = mk(W, H), sx = ctx(src), im = sx.createImageData(W, H); for (let i = 0; i < n; i++) im.data[i * 4 + 3] = (1 - bw[i]) * 255; sx.putImageData(im, 0, 0);
  const sh = mk(W, H), x = ctx(sh); const sy = 0.06 + s.shadowLen / 100 * 0.3, kx = Math.tan(s.shadowAngle * Math.PI / 180) * 1.5;
  x.setTransform(1, 0, kx * sy, sy, -kx * sy * yb, yb * (1 - sy)); x.drawImage(src, 0, 0);
  const a = x.getImageData(0, 0, W, H).data; const px = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) { px[i * 4] = a[i * 4 + 3]; px[i * 4 + 3] = 255; }
  const bl = blurPx(px, W, H, Math.max(W, H) * (0.003 + s.shadowSoft / 100 * 0.02));
  const out = new Float32Array(n), op = s.shadow / 100 * 0.75; for (let i = 0; i < n; i++) out[i] = bl[i * 4] / 255 * op; return out;
}

// ---------- the whole render ----------
// job: { s, faces:[{lm}], poses:[lm], maskA, maskB, bgImg }  (landmarks normalised 0..1)
export function render(job, W, H, src, cache) {
  const s = job.s;
  const key = JSON.stringify([W, H, A_KEYS.map((k) => s[k])]);
  let A;
  if (cache && cache.key === key) A = cache.A;
  else {
    const c = mk(W, H), x = ctx(c); x.drawImage(src, 0, 0, W, H); let d = x.getImageData(0, 0, W, H).data;
    let bgP = null, skinP = null, faceP = null, clothP = null;
    if (job.maskA) [bgP, skinP, faceP] = readPlanes(job.maskA, W, H);
    if (job.maskB && s.clothAmt) clothP = readPlanes(job.maskB, W, H)[1];
    if (s.nr || s.nrColor) denoise(d, W, H, s);
    const faces = (job.faces || []).map((f) => f.lm.map((p) => ({ x: p.x * W, y: p.y * H })));
    const ops = [], legs = {};
    faces.forEach((lm, i) => { const fs = faceSettings(s, i); if (!fs.off) faceOps(lm, fs, ops); });
    if (bgP && (s.waist || s.arms || s.shoulders || s.legs || s.legLen || s.posture)) {
      const fg = new Uint8ClampedArray(bgP.length); for (let i = 0; i < fg.length; i++) fg[i] = 255 - bgP[i];
      for (const p of job.poses || []) bodyOps(p.map((q) => ({ x: q.x * W, y: q.y * H, visibility: q.visibility })), s, fg, W, H, ops, legs);
    }
    const planes = [bgP, skinP, clothP].filter(Boolean);
    if (ops.length) { const [o, po] = warp(d, W, H, ops, planes); d = o; let k = 0; if (bgP) bgP = po[k++]; if (skinP) skinP = po[k++]; if (clothP) clothP = po[k++]; }
    if (legs.k) stretchLegs(d, W, H, legs.y0, legs.k, [bgP, skinP, clothP].filter(Boolean));
    if (s.spots && s.spots.length) healSpots(d, W, H, s.spots);
    faces.forEach((lm, i) => { const fs = faceSettings(s, i); if (!fs.off) retouchFace(d, W, H, lm, fs, s.adaptive, skinP); });
    if (clothP && s.clothAmt) recolorClothes(d, W, H, clothP, s.clothSeeds, s.clothColor, s.clothAmt);
    A = { d, bgP, st: stats(d) };
    if (cache) { cache.key = key; cache.A = A; }
  }
  const d = new Uint8ClampedArray(A.d);
  stageB(d, W, H, s, A.st);
  stageC(d, W, H, s, A.bgP, job.bgImg);
  return new ImageData(d, W, H);
}
export function stageAStats(cache) { return cache && cache.A ? cache.A.st : null; }
