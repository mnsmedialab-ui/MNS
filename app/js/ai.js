// AI analysis: faces (with landmarks), body pose, person / skin / clothes / hair masks, and quality metrics.
// Runs locally with MediaPipe; uses the graphics card when it can.
import { mk, ctx, dist, lum, clamp } from './util.js';

let FL = null, SEG = null, POSE = null, mode = '';
export const aiInfo = () => ({ face: !!FL, seg: !!SEG, pose: !!POSE, mode });

async function create(Cls, fileset, model, opts) {
  for (const delegate of ['GPU', 'CPU']) {
    try { const m = await Cls.createFromOptions(fileset, { baseOptions: { modelAssetPath: model, delegate }, runningMode: 'IMAGE', ...opts }); mode = mode || delegate; return m; }
    catch (e) { console.warn(model, delegate, e); }
  }
  return null;
}
export async function loadAI(onStatus) {
  const tc = new OffscreenCanvas(4, 4); if (!(tc.getContext('webgl2') || tc.getContext('webgl'))) throw new Error('AI needs WebGL (graphics acceleration), which is switched off on this PC');
  const v = await import('../vendor/mediapipe/vision_bundle.mjs');
  const base = new URL('../vendor/mediapipe/wasm/', import.meta.url).href;
  const fileset = { wasmLoaderPath: base + 'vision_wasm_internal.js', wasmBinaryPath: base + 'vision_wasm_internal.wasm' };
  const M = (f) => new URL('../models/' + f, import.meta.url).href;
  onStatus && onStatus('Starting face AI…');
  FL = await create(v.FaceLandmarker, fileset, M('face_landmarker.task'), { numFaces: 12, outputFaceBlendshapes: true, minFaceDetectionConfidence: 0.35, minFacePresenceConfidence: 0.35 });
  onStatus && onStatus('Starting person AI…');
  SEG = await create(v.ImageSegmenter, fileset, M('selfie_multiclass.tflite'), { outputConfidenceMasks: true, outputCategoryMask: false });
  onStatus && onStatus('Starting body AI…');
  POSE = await create(v.PoseLandmarker, fileset, M('pose_landmarker_full.task'), { numPoses: 6, minPoseDetectionConfidence: 0.5 });
  if (!FL) throw new Error('Face AI could not start');
  return aiInfo();
}

function boxOf(lm) { let a = 1, b = 1, c = 0, d = 0; for (const p of lm) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); d = Math.max(d, p.y); } return { x: a, y: b, w: c - a, h: d - b }; }
const iou = (A, B) => { const x = Math.max(0, Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x)), y = Math.max(0, Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y)); const i = x * y; return i / (A.w * A.h + B.w * B.h - i); };
const blendOf = (b) => { const o = {}; for (const c of b?.categories || []) o[c.categoryName] = c.score; return o; };

// Faces: the whole frame first, then overlapping tiles so small faces in group photos are found too.
function detectFaces(canvas) {
  const W = canvas.width, H = canvas.height; const faces = [];
  const add = (lm, bl, tile) => {
    const g = tile ? lm.map((p) => ({ x: (tile.x + p.x * tile.w) / W, y: (tile.y + p.y * tile.h) / H, z: p.z })) : lm.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    const bx = boxOf(g);
    if (tile) { const m = 0.02, tx0 = tile.x / W, ty0 = tile.y / H, tx1 = (tile.x + tile.w) / W, ty1 = (tile.y + tile.h) / H;
      if ((tx0 > 0 && bx.x < tx0 + m) || (ty0 > 0 && bx.y < ty0 + m) || (tx1 < 1 && bx.x + bx.w > tx1 - m) || (ty1 < 1 && bx.y + bx.h > ty1 - m)) return; }
    if (faces.some((f) => iou(f.box, bx) > 0.25)) return;
    faces.push({ lm: g, blend: blendOf(bl), box: bx });
  };
  const r = FL.detect(canvas); (r.faceLandmarks || []).forEach((lm, i) => add(lm, r.faceBlendshapes?.[i]));
  for (const n of Math.max(W, H) > 1200 ? [2, 3] : [2]) {
    const tw = W / n * 1.35, th = H / n * 1.35;
    for (let iy = 0; iy < n; iy++) for (let ix = 0; ix < n; ix++) {
      const x = clamp(ix * W / n - (tw - W / n) / 2, 0, W - tw), y = clamp(iy * H / n - (th - H / n) / 2, 0, H - th);
      const t = mk(tw, th); ctx(t).drawImage(canvas, x, y, tw, th, 0, 0, t.width, t.height);
      const rr = FL.detect(t); (rr.faceLandmarks || []).forEach((lm, i) => add(lm, rr.faceBlendshapes?.[i], { x, y, w: tw, h: th }));
    }
  }
  return faces.sort((a, b) => a.box.x - b.box.x);
}

function segment(canvas) {
  if (!SEG) return null;
  const r = SEG.segment(canvas); const cm = r.confidenceMasks; if (!cm || cm.length < 5) { r.close?.(); return null; }
  const w = cm[0].width, h = cm[0].height; const [bg, hair, body, face, cloth] = [0, 1, 2, 3, 4].map((i) => cm[i].getAsFloat32Array());
  const A = mk(w, h), B = mk(w, h), ia = new ImageData(w, h), ib = new ImageData(w, h);
  let fg = 0;
  for (let i = 0; i < bg.length; i++) { const j = i * 4;
    ia.data[j] = bg[i] * 255; ia.data[j + 1] = Math.min(1, face[i] + body[i]) * 255; ia.data[j + 2] = face[i] * 255; ia.data[j + 3] = 255;
    ib.data[j] = hair[i] * 255; ib.data[j + 1] = cloth[i] * 255; ib.data[j + 2] = body[i] * 255; ib.data[j + 3] = 255; if (bg[i] < 0.5) fg++; }
  ctx(A).putImageData(ia, 0, 0); ctx(B).putImageData(ib, 0, 0); r.close?.();
  return { maskA: A, maskB: B, person: fg / bg.length };
}

function gray(c, w, h, sx = 0, sy = 0, sw = c.width, sh = c.height) { const t = mk(w, h), x = ctx(t); x.drawImage(c, sx, sy, sw, sh, 0, 0, w, h); const d = x.getImageData(0, 0, w, h).data; const g = new Float32Array(w * h); for (let i = 0; i < g.length; i++) g[i] = lum(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]); return g; }
export function dhash(c) { const g = gray(c, 9, 8); const h = []; for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) h.push(g[y * 9 + x] > g[y * 9 + x + 1] ? 1 : 0); return h; }
function focus(c, faces) {
  let sx = c.width * 0.2, sy = c.height * 0.15, sw = c.width * 0.6, sh = c.height * 0.6;
  if (faces.length) { const b = faces.reduce((a, f) => (f.box.w * f.box.h > a.box.w * a.box.h ? f : a)).box; sx = b.x * c.width; sy = b.y * c.height; sw = b.w * c.width; sh = b.h * c.height; }
  const k = Math.min(1, 320 / Math.max(sw, sh, 1)); const w = Math.max(8, Math.round(sw * k)), h = Math.max(8, Math.round(sh * k));
  const g = gray(c, w, h, sx, sy, sw, sh); let m = 0, q = 0, n = 0, ex = 0, ey = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; m += l; q += l * l; n++; const gx = g[i + 1] - g[i - 1], gy = g[i + w] - g[i - w]; ex += gx * gx; ey += gy * gy; }
  m /= n; return { sharp: Math.sqrt(Math.max(0, q / n - m * m)), motion: Math.abs(ex - ey) / (ex + ey + 1e-6) };
}
function exposure(c) {
  const g = gray(c, 160, Math.max(8, Math.round(160 * c.height / c.width))); let s = 0, hi = 0, lo = 0;
  for (const v of g) { s += v; if (v >= 250) hi++; if (v <= 5) lo++; }
  const t = mk(64, 16), x = ctx(t); x.drawImage(c, 0, 0, c.width, c.height * 0.25, 0, 0, 64, 16); const d = x.getImageData(0, 0, 64, 16).data; let r = 0, gg = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; } const n = d.length / 4; r /= n; gg /= n; b /= n;
  const sky = b > r * 1.05 && lum(r, gg, b) > 140, green = gg > r && gg > b * 1.05;
  return { mean: s / g.length / 255, clipHi: hi / g.length, clipLo: lo / g.length, outdoorHint: sky || green ? 1 : 0 };
}

export function analyse(canvas) {
  const out = { faces: [], poses: [], maskA: null, maskB: null, person: 0 };
  if (FL) out.faces = detectFaces(canvas);
  const sg = segment(canvas); if (sg) Object.assign(out, sg);
  if (POSE) { try { const r = POSE.detect(canvas); out.poses = (r.landmarks || []).map((lm) => lm.map((p) => ({ x: p.x, y: p.y, visibility: p.visibility ?? 1 }))); } catch (e) { console.warn(e); } }
  Object.assign(out, focus(canvas, out.faces), exposure(canvas));
  out.hash = dhash(canvas);
  // expression and moment cues per face
  out.faceInfo = out.faces.map((f) => { const b = f.blend, lm = f.lm; const blink = Math.min(b.eyeBlinkLeft || 0, b.eyeBlinkRight || 0), half = Math.max(b.eyeBlinkLeft || 0, b.eyeBlinkRight || 0);
    const smile = ((b.mouthSmileLeft || 0) + (b.mouthSmileRight || 0)) / 2, jaw = b.jawOpen || 0;
    const yaw = (lm[1].x - lm[234].x) / Math.max(1e-6, lm[454].x - lm[234].x) - 0.5;
    return { closed: blink > 0.5, half: half > 0.35 && blink <= 0.5, smile, laugh: smile > 0.45 && jaw > 0.25, away: Math.abs(yaw) > 0.22, size: f.box.w }; });
  let close = false; for (let i = 0; i < out.faces.length; i++) for (let j = i + 1; j < out.faces.length; j++) { const a = out.faces[i].box, b = out.faces[j].box; const d = Math.hypot(a.x + a.w / 2 - b.x - b.w / 2, (a.y + a.h / 2 - b.y - b.h / 2) * canvas.height / canvas.width); if (d < (a.w + b.w) * 0.85) close = true; }
  out.close = close;
  return out;
}
export { dist };
