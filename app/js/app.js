// Lumora Studio — the editor: import, AI analysis cache, preview rendering, panels, culling, studio, export.
import { clamp, esc, mk, ctx, deep, lum } from './util.js';
import { D, PORTRAIT, BODY, G, fresh, SL, LOOKS, LOOK_KEYS, EXPORT_PRESETS } from './settings.js';
import { render, stats, faceSettings } from './engine.js';
import { loadAI, analyse, aiInfo } from './ai.js';
import { decode, readMeta, baseName, isRaw } from './io.js';
import { ExportQueue, fileName } from './export.js';

const $ = (id) => document.getElementById(id);
const mns = window.mns;
const SEP = mns.sep;
const AI_VER = 2;

// ---------------- state ----------------
const st = {
  photos: [], cur: -1, sel: new Set(), anchor: -1, tab: 'portrait', face: -1,
  filter: 'all', sort: 'name', group: 'none', tool: null, brush: 4,
  cmp: false, cmpPos: 50, zoom: false, clipOn: false, facesOn: false,
  project: 'My shoot', projectPath: null, secNames: {}, lookAmt: 100,
  tether: { dir: null, on: false, look: '', retouch: true, follow: true },
  cullUndo: null, batchAmt: 80
};
let prefs = { looks: [], presets: [], bgLib: [], ex: null };
let DATA = '';
let nextId = 1;
const cur = () => st.photos[st.cur] || null;

// ---------------- small UI helpers ----------------
let toastT = 0;
function toast(msg, ms = 3200) { const t = $('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => (t.style.display = 'none'), ms); }
const status = (m) => ($('status').textContent = m || '');
const fmtDate = (t) => (t ? new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
function hashStr(s) { let h1 = 0x811c9dc5, h2 = 0x01000193; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822519); } return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0'); }
const cdir = (ph) => DATA + SEP + 'cache' + SEP + hashStr(ph.key);
async function readJSON(p) { try { if (!(await mns.exists(p))) return null; return JSON.parse(new TextDecoder().decode(await mns.readFile(p))); } catch (e) { console.warn(p, e); return null; } }
const writeJSON = (p, o) => mns.writeFile(p, new TextEncoder().encode(JSON.stringify(o)));
async function blobOf(c, type = 'image/jpeg', q = 0.92) { if (c.convertToBlob) return c.convertToBlob({ type, quality: q }); return new Promise((r) => c.toBlob(r, type, q)); }
async function saveCanvas(p, c, type, q) { const b = await blobOf(c, type, q); await mns.writeFile(p, new Uint8Array(await b.arrayBuffer())); }
async function loadBitmap(p) { if (!(await mns.exists(p))) return null; return createImageBitmap(new Blob([await mns.readFile(p)])); }
const round5 = (v) => Math.round(v * 1e5) / 1e5;

// ---------------- AI ----------------
let aiOk = false;
const aiReady = loadAI((m) => ($('ai').textContent = m)).then((info) => {
  aiOk = true; const a = $('ai'); a.textContent = `AI ready · ${info.mode === 'GPU' ? 'graphics card' : 'processor'}`; a.classList.add('ok');
  a.title = `Faces: ${info.face ? 'yes' : 'no'} · People and background: ${info.seg ? 'yes' : 'no'} · Body: ${info.pose ? 'yes' : 'no'}`;
}).catch((e) => { console.error(e); $('ai').textContent = 'AI off'; $('ai').title = String(e.message || e); toast(String(e.message || e), 6000); });

// ---------------- preview cache (LRU of decoded previews and masks) ----------------
const PV = new Map(); const PV_MAX = 10;
function pvPut(id, v) { PV.delete(id); PV.set(id, v); while (PV.size > PV_MAX) { const [k, o] = PV.entries().next().value; if (k === cur()?.id) { PV.delete(k); PV.set(k, o); if (PV.size <= PV_MAX + 1) break; continue; } PV.delete(k); o.bm?.close?.(); } }
async function getPreview(ph) {
  if (PV.has(ph.id)) { const v = PV.get(ph.id); pvPut(ph.id, v); return v; }
  const d = cdir(ph);
  let bm = await loadBitmap(d + SEP + 'preview.jpg');
  if (!bm) { const r = await decode(ph.path, 2048); bm = r.bitmap; const c = mk(bm.width, bm.height); ctx(c).drawImage(bm, 0, 0); saveCanvas(d + SEP + 'preview.jpg', c, 'image/jpeg', 0.93).catch(console.warn); }
  const v = { bm, maskA: await loadBitmap(d + SEP + 'maskA.png'), maskB: await loadBitmap(d + SEP + 'maskB.png') };
  pvPut(ph.id, v); return v;
}
const BGI = new Map();
async function bgBitmap(p) { if (!p) return null; if (!BGI.has(p)) { try { BGI.set(p, await createImageBitmap(new Blob([await mns.readFile(p)]))); } catch (e) { console.warn(e); return null; } } return BGI.get(p); }

// ---------------- import ----------------
let importQ = Promise.resolve(), importTotal = 0, importDone = 0;
function newPhoto(path) { return { id: nextId++, path, name: baseName(path), key: '', W: 0, H: 0, meta: {}, s: fresh(), hist: [], fut: [], rating: 0, flag: 0, tags: [], suggest: null, best: false, burst: 0, ai: null, status: 'loading', thumb: '', missing: false }; }
function importPaths(paths, opt = {}) {
  const known = new Set(st.photos.map((p) => p.path));
  const list = paths.filter((p) => !known.has(p)).map((p) => { const ph = newPhoto(p); if (opt.saved) Object.assign(ph, opt.saved[p] || {}); return ph; });
  if (!list.length) { if (paths.length) toast('Those photos are already in this shoot'); return []; }
  st.photos.push(...list); importTotal += list.length; sortPhotos(); drawStrip(); showEmpty();
  if (st.cur < 0) select(st.photos.indexOf(list[0]));
  for (const ph of list) importQ = importQ.then(() => loadPhoto(ph, opt)).catch(console.error);
  importQ = importQ.then(() => { if (importDone >= importTotal) { status(`${st.photos.length} photos`); importTotal = importDone = 0; drawStrip(); if (st.tab === 'cull') drawPanel(); autosave(); } });
  return list;
}
async function loadPhoto(ph, opt) {
  status(`Reading ${importDone + 1} of ${importTotal}: ${ph.name}`);
  try {
    const sti = await mns.stat(ph.path); if (!sti) { ph.missing = true; ph.status = 'error'; throw new Error('File not found'); }
    ph.key = `${ph.path}|${sti.size}|${Math.round(sti.mtime)}`;
    const d = cdir(ph); let info = await readJSON(d + SEP + 'ai.json');
    if (info && info.v === AI_VER && (info.analysed || !aiOk)) {
      Object.assign(ph, { W: info.W, H: info.H, meta: info.meta, ai: info.ai });
      const v = await getPreview(ph); await makeThumb(ph, v.bm);
    } else {
      const r = await decode(ph.path, 2048);
      ph.W = r.origW || r.bitmap.width; ph.H = r.origH || r.bitmap.height;
      ph.meta = await readMeta(ph.path, r.bytes, r.meta);
      await aiReady.catch(() => {});
      const c = mk(r.bitmap.width, r.bitmap.height); ctx(c).drawImage(r.bitmap, 0, 0);
      let a = null, maskA = null, maskB = null;
      if (aiOk) { status(`Finding people in ${ph.name}`); const out = analyse(c); maskA = out.maskA; maskB = out.maskB;
        a = { faces: out.faces.map((f) => ({ lm: f.lm.map((p) => ({ x: round5(p.x), y: round5(p.y) })), box: f.box })), poses: out.poses, faceInfo: out.faceInfo, close: out.close, person: out.person,
          sharp: out.sharp, motion: out.motion, mean: out.mean, clipHi: out.clipHi, clipLo: out.clipLo, outdoorHint: out.outdoorHint, hash: out.hash.join('') }; }
      ph.ai = a;
      await saveCanvas(d + SEP + 'preview.jpg', c, 'image/jpeg', 0.93);
      if (maskA) await saveCanvas(d + SEP + 'maskA.png', maskA, 'image/png');
      if (maskB) await saveCanvas(d + SEP + 'maskB.png', maskB, 'image/png');
      await writeJSON(d + SEP + 'ai.json', { v: AI_VER, analysed: aiOk, W: ph.W, H: ph.H, meta: ph.meta, ai: a });
      const old = PV.get(ph.id); if (old) old.bm?.close?.();
      pvPut(ph.id, { bm: r.bitmap, maskA, maskB });
      await makeThumb(ph, r.bitmap);
    }
    ph.status = 'ready';
    if (opt.tether) await onTetherReady(ph);
  } catch (e) { console.error(ph.path, e); ph.status = 'error'; ph.err = String(e.message || e); }
  importDone++; drawThumb(ph);
  if (ph === cur()) { updateTools(); schedule(); drawPanel(); }
}
async function makeThumb(ph, bm) {
  const k = 260 / Math.max(bm.width, bm.height), c = mk(bm.width * k, bm.height * k); ctx(c).drawImage(bm, 0, 0, c.width, c.height);
  const b = await blobOf(c, 'image/jpeg', 0.82); if (ph.thumb) URL.revokeObjectURL(ph.thumb); ph.thumb = URL.createObjectURL(b);
}
let thumbT = 0;
function refreshThumbFromView() { clearTimeout(thumbT); const ph = cur(); thumbT = setTimeout(async () => { if (!ph || ph !== cur()) return; await makeThumb(ph, $('cv')); drawThumb(ph); }, 900); }

// ---------------- strip, sorting, filters, grouping ----------------
function score(ph) {
  const a = ph.ai; if (!a) return 0; const med = medianSharp();
  let q = Math.min(1, a.sharp / (med || 1)) * 45; const fi = a.faceInfo || [];
  if (fi.length) { q += fi.filter((f) => !f.closed && !f.half).length / fi.length * 30; q += Math.min(1, fi.reduce((s, f) => s + f.smile, 0) / fi.length * 1.6) * 10; q -= fi.filter((f) => f.away).length / fi.length * 8; } else q += 30;
  q += (1 - Math.min(1, (a.clipHi + a.clipLo) * 8)) * 15; if (a.motion > 0.6) q -= 10;
  return Math.round(clamp(q, 0, 100));
}
let medCache = { n: -1, v: 0 };
function medianSharp() { const n = st.photos.length; if (medCache.n === n) return medCache.v; const v = st.photos.filter((p) => p.ai).map((p) => p.ai.sharp).sort((a, b) => a - b); medCache = { n, v: v.length ? v[v.length >> 1] : 0 }; return medCache.v; }
function sortPhotos() {
  const c = cur();
  const by = { name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }), time: (a, b) => (a.meta?.date || 0) - (b.meta?.date || 0) || a.name.localeCompare(b.name), quality: (a, b) => score(b) - score(a) }[st.sort];
  st.photos.sort(by); if (c) st.cur = st.photos.indexOf(c);
}
const FILTERS = { all: ['All', () => true], picks: ['Picks', (p) => p.flag > 0], rejects: ['Rejects', (p) => p.flag < 0], unflagged: ['Unflagged', (p) => !p.flag], suggested: ['Suggestions', (p) => !!p.suggest], stars: ['3★ and up', (p) => p.rating >= 3], best: ['Best shots', (p) => p.best] };
const visible = () => st.photos.filter(FILTERS[st.filter][1]);
function peopleCat(ph) { const n = ph.ai?.faces?.length || 0; return n === 0 ? 'No people' : n === 1 ? 'Portraits' : n === 2 ? 'Couples and pairs' : 'Groups'; }
function timeSections() {
  const list = [...st.photos].sort((a, b) => (a.meta?.date || 0) - (b.meta?.date || 0)); const secs = []; let last = -Infinity;
  for (const p of list) { const t = p.meta?.date || 0; if (t - last > 30 * 60000 || !secs.length) secs.push({ id: String(p.id), first: t, photos: [] }); secs[secs.length - 1].photos.push(p); last = t; }
  secs.forEach((s, i) => (s.name = st.secNames[s.id] || `Part ${i + 1} · ${s.first ? new Date(s.first).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''}`)); return secs;
}
function groupOf(ph, secMap) {
  switch (st.group) {
    case 'date': return ph.meta?.date ? new Date(ph.meta.date).toLocaleDateString(undefined, { dateStyle: 'medium' }) : 'No date';
    case 'camera': return ph.meta?.camera || 'Unknown camera';
    case 'people': return peopleCat(ph);
    case 'scene': return ph.ai ? (ph.ai.outdoorHint ? 'Outdoor' : 'Indoor') : 'Not analysed';
    case 'time': return secMap.get(ph) || '';
    default: return '';
  }
}
function drawStrip() {
  const el = $('strip'); const vis = visible(); let html = '', lastG = null;
  const secMap = new Map(); if (st.group === 'time') for (const s of timeSections()) for (const p of s.photos) secMap.set(p, s.name);
  let list = vis;
  if (st.group !== 'none') { const order = new Map(); list = [...vis].sort((a, b) => { const ga = groupOf(a, secMap), gb = groupOf(b, secMap); if (!order.has(ga)) order.set(ga, st.photos.indexOf(a)); if (!order.has(gb)) order.set(gb, st.photos.indexOf(b)); return ga === gb ? st.photos.indexOf(a) - st.photos.indexOf(b) : ga.localeCompare(gb, undefined, { numeric: true }); }); }
  for (const ph of list) { const g = groupOf(ph, secMap); if (st.group !== 'none' && g !== lastG) { html += `<div class="stripsec">${esc(g)}</div>`; lastG = g; } html += `<div class="th" id="t${ph.id}" data-id="${ph.id}" tabindex="0" role="button" aria-label="${esc(ph.name)}"></div>`; }
  if (!vis.length && st.photos.length) html = '<div class="note">No photos match this filter.</div>';
  el.innerHTML = html; for (const ph of list) drawThumb(ph);
}
function drawThumb(ph) {
  const t = $('t' + ph.id); if (!t) return;
  const i = st.photos.indexOf(ph); t.className = 'th' + (i === st.cur ? ' cur' : '') + (st.sel.has(ph.id) ? ' sel' : '') + (ph.flag < 0 ? ' rej' : '');
  const b = [];
  if (ph.status === 'loading') b.push('<span>…</span>'); if (ph.status === 'error') b.push('<span class="x">!</span>');
  if (ph.flag > 0) b.push('<span class="p">Pick</span>'); if (ph.flag < 0) b.push('<span class="x">Reject</span>');
  if (ph.rating) b.push(`<span>${'★'.repeat(ph.rating)}</span>`); if (ph.best) b.push('<span class="best">Best</span>');
  if (ph.suggest && !ph.flag) b.push(`<span class="w" title="${esc(ph.suggest.why)}">${ph.suggest.flag < 0 ? 'Check' : 'Keep'}</span>`);
  t.title = ph.name + (ph.err ? ' — ' + ph.err : '') + (ph.suggest ? ' — ' + ph.suggest.why : '');
  t.innerHTML = (ph.thumb ? `<img src="${ph.thumb}" alt="">` : '') + `<div class="b">${b.join('')}</div>`;
}
$('strip').addEventListener('click', (e) => {
  const t = e.target.closest('.th'); if (!t) return; const ph = st.photos.find((p) => p.id === +t.dataset.id); const i = st.photos.indexOf(ph);
  if (e.ctrlKey || e.metaKey) { if (st.sel.has(ph.id)) st.sel.delete(ph.id); else st.sel.add(ph.id); if (st.cur >= 0) st.sel.add(cur().id); drawStrip(); updateTools(); return; }
  if (e.shiftKey && st.cur >= 0) { const vis = visible(); const a = vis.indexOf(cur()), b = vis.indexOf(ph); for (let k = Math.min(a, b); k <= Math.max(a, b); k++) st.sel.add(vis[k].id); drawStrip(); updateTools(); return; }
  st.sel.clear(); select(i);
});
$('strip').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.closest('.th')?.click(); });

// ---------------- selection, undo ----------------
function select(i) {
  if (i < 0 || i >= st.photos.length) return; const prev = cur(); st.cur = i; st.face = -1; st.tool = null; R.fast.key = R.full.key = null;
  if (prev) drawThumb(prev); drawThumb(cur()); $('t' + cur().id)?.scrollIntoView({ block: 'nearest' });
  $('nm').textContent = cur().name + (cur().W ? ` · ${cur().W}×${cur().H}` : '') + (cur().meta?.camera ? ' · ' + cur().meta.camera : '');
  updateTools(); drawPanel(); schedule(); showEmpty();
}
function step(d) { const vis = visible(); if (!vis.length) return; let k = vis.indexOf(cur()); k = clamp(k + d, 0, vis.length - 1); st.sel.clear(); select(st.photos.indexOf(vis[k])); }
function snap(ph = cur()) { if (!ph) return; ph.hist.push(deep(ph.s)); if (ph.hist.length > 80) ph.hist.shift(); ph.fut = []; updateTools(); }
function edit(fn, ph = cur()) { if (!ph) return; snap(ph); fn(ph.s); changed(ph); }
function changed(ph = cur()) { if (ph === cur()) { schedule(); updateTools(); } autosave(); }
function undo() { const ph = cur(); if (!ph || !ph.hist.length) return; ph.fut.push(deep(ph.s)); ph.s = ph.hist.pop(); changed(); drawPanel(); }
function redo() { const ph = cur(); if (!ph || !ph.fut.length) return; ph.hist.push(deep(ph.s)); ph.s = ph.fut.pop(); changed(); drawPanel(); }
function updateTools() {
  const ph = cur(), on = !!ph && ph.status === 'ready';
  for (const id of ['bCmp', 'bZoom', 'b100', 'bReset', 'bClip']) $(id).disabled = !on;
  $('bFaces').disabled = !on || !ph.ai?.faces?.length; $('bUndo').disabled = !ph || !ph.hist.length; $('bRedo').disabled = !ph || !ph.fut.length;
  $('bSync').disabled = !on || st.photos.length < 2; $('bExport').disabled = !st.photos.some((p) => p.status === 'ready');
  $('bCmp').classList.toggle('on', st.cmp); $('bZoom').classList.toggle('on', st.zoom); $('bFaces').classList.toggle('on', st.facesOn); $('bClip').classList.toggle('on', st.clipOn);
}
function showEmpty() { $('empty').style.display = st.photos.length ? 'none' : ''; }

// ---------------- preview rendering ----------------
const R = { fast: { key: null }, full: { key: null }, last: null, t: 0, raf: 0, busy: false };
function jobFor(ph, P, bgImg) { return { s: ph.s, faces: (ph.ai?.faces || []).map((f) => ({ lm: f.lm })), poses: ph.ai?.poses || [], maskA: P.maskA, maskB: P.maskB, bgImg }; }
function schedule(fast = false) {
  cancelAnimationFrame(R.raf); clearTimeout(R.t);
  if (fast) R.raf = requestAnimationFrame(() => draw('fast'));
  R.t = setTimeout(() => draw('full'), fast ? 260 : 10);
}
function fitBox(w, h) { const s = $('stage'); const k = Math.min((s.clientWidth - 24) / w, (s.clientHeight - 24) / h, 1e9); return { w: Math.max(1, Math.floor(w * k)), h: Math.max(1, Math.floor(h * k)) }; }
async function draw(mode) {
  const ph = cur(); if (!ph || ph.status !== 'ready') { if (ph && ph.status === 'error') { $('cv').width = 1; toast(`Could not open ${ph.name}: ${ph.err}`); } return; }
  if (R.busy) { R.again = mode; return; } R.busy = true;
  try {
    const P = await getPreview(ph); if (ph !== cur()) return;
    const bg = ph.s.bgMode === 'image' ? await bgBitmap(ph.s.bgImg) : null;
    const bw = P.bm.width, bh = P.bm.height, fit = fitBox(bw, bh), dpr = devicePixelRatio || 1;
    const lim = mode === 'fast' ? Math.min(900, Math.max(fit.w, fit.h) * dpr) : st.zoom ? Math.max(bw, bh) : Math.min(Math.max(bw, bh), Math.max(fit.w, fit.h) * dpr);
    const k = Math.min(1, lim / Math.max(bw, bh)), W = Math.max(1, Math.round(bw * k)), H = Math.max(1, Math.round(bh * k));
    const cache = mode === 'fast' ? R.fast : R.full; if (cache.id !== ph.id) { cache.key = null; cache.id = ph.id; }
    const im = render(jobFor(ph, P, bg), W, H, P.bm, cache);
    const cv = $('cv'); cv.width = W; cv.height = H; ctx(cv).putImageData(im, 0, 0);
    const cw = st.zoom ? Math.round(bw / dpr) : fit.w, ch = st.zoom ? Math.round(bh / dpr) : fit.h;
    for (const id of ['cv', 'co', 'clip']) { const c = $(id); c.style.width = cw + 'px'; c.style.height = ch + 'px'; }
    $('wrap').classList.toggle('chk', ph.s.bgMode === 'cut');
    if (st.cmp) { const co = $('co'); co.width = W; co.height = H; ctx(co).drawImage(P.bm, 0, 0, W, H); }
    if (mode === 'full') { R.last = im; drawClip(); drawHist(); refreshThumbFromView(); }
    drawBoxes();
  } catch (e) { console.error(e); toast('Preview failed: ' + (e.message || e)); }
  finally { R.busy = false; if (R.again) { const m = R.again; R.again = null; draw(m); } }
}
function drawClip() {
  const c = $('clip'); c.style.display = st.clipOn && R.last ? 'block' : 'none'; if (!st.clipOn || !R.last) return;
  const im = R.last, o = new ImageData(im.width, im.height); c.width = im.width; c.height = im.height; const d = im.data;
  for (let i = 0; i < d.length; i += 4) { if (d[i] >= 254 && d[i + 1] >= 254 && d[i + 2] >= 254) { o.data[i] = 255; o.data[i + 1] = 40; o.data[i + 2] = 60; o.data[i + 3] = 210; } else if (d[i] <= 1 && d[i + 1] <= 1 && d[i + 2] <= 1) { o.data[i + 2] = 255; o.data[i + 1] = 90; o.data[i + 3] = 210; } }
  ctx(c).putImageData(o, 0, 0);
}
function clipInfo() { const d = R.last?.data; if (!d) return null; let hi = 0, lo = 0, n = 0; for (let i = 0; i < d.length; i += 16) { if (d[i] >= 254 && d[i + 1] >= 254 && d[i + 2] >= 254) hi++; else if (d[i] <= 1 && d[i + 1] <= 1 && d[i + 2] <= 1) lo++; n++; } return { hi: hi / n, lo: lo / n }; }
function drawHist() {
  const c = $('hist'); if (!c || !R.last) return; const d = R.last.data, h = [new Uint32Array(64), new Uint32Array(64), new Uint32Array(64)];
  for (let i = 0; i < d.length; i += 12) { h[0][d[i] >> 2]++; h[1][d[i + 1] >> 2]++; h[2][d[i + 2] >> 2]++; }
  const W = c.width = c.clientWidth * 2 || 600, H = c.height = 140, x = c.getContext('2d'); let m = 1; for (const a of h) for (let i = 1; i < 63; i++) m = Math.max(m, a[i]);
  x.globalCompositeOperation = 'lighter'; ['#ff4d4d', '#4dff88', '#4d8bff'].forEach((col, ci) => { x.fillStyle = col + '99'; x.beginPath(); x.moveTo(0, H); for (let i = 0; i < 64; i++) x.lineTo(i / 63 * W, H - Math.min(1, h[ci][i] / m) * H); x.lineTo(W, H); x.fill(); });
  const ci = clipInfo(); const n = $('clipNote'); if (n && ci) { n.textContent = ci.hi > 0.002 || ci.lo > 0.004 ? `${(ci.hi * 100).toFixed(1)}% pure white, ${(ci.lo * 100).toFixed(1)}% pure black.` : 'No clipped highlights or shadows.'; n.className = 'note' + (ci.hi > 0.01 || ci.lo > 0.02 ? ' w' : ''); }
}
function drawBoxes() {
  const el = $('boxes'), ph = cur(); el.classList.toggle('on', st.facesOn || st.tab === 'portrait' && st.face >= 0);
  if (!ph?.ai?.faces) { el.innerHTML = ''; return; }
  el.innerHTML = ph.ai.faces.map((f, i) => { const b = f.box; const off = ph.s.faces?.[i]?.off; return `<div data-f="${i}" class="${i === st.face ? 'on' : ''}" style="left:${b.x * 100}%;top:${b.y * 100}%;width:${b.w * 100}%;height:${b.h * 100}%"><span>Person ${i + 1}${off ? ' (skipped)' : ''}</span></div>`; }).join('');
}
$('boxes').addEventListener('click', (e) => { const d = e.target.closest('[data-f]'); if (!d) return; st.face = +d.dataset.f; setTab('portrait'); drawBoxes(); });
addEventListener('resize', () => schedule());

// before / after divider
function setCmp(on) { st.cmp = on; for (const id of ['div', 'lb1', 'lb2']) $(id).style.display = on ? 'block' : 'none'; $('co').style.display = on ? 'block' : 'none'; placeDiv(); updateTools(); schedule(); }
function placeDiv() { $('div').style.left = st.cmpPos + '%'; $('co').style.clipPath = `inset(0 ${100 - st.cmpPos}% 0 0)`; }
$('div').addEventListener('pointerdown', (e) => { e.preventDefault(); const r = $('wrap').getBoundingClientRect(); const mv = (ev) => { st.cmpPos = clamp((ev.clientX - r.left) / r.width * 100, 0, 100); placeDiv(); }; const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up); });

// ---------------- tools on the photo (spot heal, garment pick, background brush) ----------------
const TOOLS = { spot: 'Click blemishes or spots to heal them. Esc to finish.', garment: 'Click the garment to recolour. Esc to finish.', bgAdd: 'Paint areas that belong to the background. Esc to finish.', bgSub: 'Paint areas that belong to the person. Esc to finish.' };
function setTool(t) { st.tool = st.tool === t ? null : t; const h = $('toolhint'); h.style.display = st.tool ? 'block' : 'none'; h.textContent = TOOLS[st.tool] || ''; $('cv').style.cursor = st.tool ? 'crosshair' : ''; $('brush').style.display = 'none'; drawPanel(); }
function relPos(e) { const r = $('cv').getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, r }; }
$('cv').addEventListener('pointermove', (e) => {
  const b = $('brush'); if (!st.tool || st.tool === 'garment') { b.style.display = 'none'; return; }
  const p = relPos(e), d = st.brush / 100 * p.r.width * 2; Object.assign(b.style, { display: 'block', left: p.x * 100 + '%', top: p.y * 100 + '%', width: d + 'px', height: d + 'px' });
});
$('cv').addEventListener('pointerleave', () => ($('brush').style.display = 'none'));
$('cv').addEventListener('pointerdown', (e) => {
  const ph = cur(); if (!st.tool || !ph) return; e.preventDefault(); const p0 = relPos(e);
  if (st.tool === 'spot') { edit((s) => s.spots.push({ x: round5(p0.x), y: round5(p0.y), r: st.brush / 100 })); return; }
  if (st.tool === 'garment') { edit((s) => { s.clothSeeds.push({ x: round5(p0.x), y: round5(p0.y) }); if (!s.clothAmt) s.clothAmt = 70; }); drawPanel(); return; }
  snap(); const a = st.tool === 'bgAdd' ? 1 : -1, r = st.brush / 100; let last = p0;
  ph.s.bgStrokes.push({ x: round5(p0.x), y: round5(p0.y), r, a }); schedule(true);
  const mv = (ev) => { const p = relPos(ev); if (Math.hypot(p.x - last.x, (p.y - last.y) * p.r.height / p.r.width) < r * 0.4) return; last = p; ph.s.bgStrokes.push({ x: round5(p.x), y: round5(p.y), r, a }); schedule(true); };
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); changed(ph); };
  addEventListener('pointermove', mv); addEventListener('pointerup', up);
});

// ---------------- panels ----------------
const TABS = [['portrait', 'Portrait'], ['body', 'Body'], ['adjust', 'Adjust'], ['bg', 'Background'], ['looks', 'Looks'], ['cull', 'Cull'], ['studio', 'Studio']];
$('tabs').innerHTML = TABS.map(([k, n]) => `<button role="tab" data-tab="${k}">${n}</button>`).join('');
$('tabs').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
function setTab(t) { st.tab = t; if (st.tool && !((t === 'portrait' && st.tool === 'spot') || (t === 'body' && st.tool === 'garment') || (t === 'bg' && st.tool.startsWith('bg')))) setTool(null); drawPanel(); drawBoxes(); }
const open = {}; // which sections are open
function sec(id, title, body, def = false) { const o = id in open ? open[id] : def; return `<details class="sec" data-sec="${id}"${o ? ' open' : ''}><summary>${title}</summary>${body}</details>`; }
function val(k) { const ph = cur(); if (st.face >= 0 && k in PORTRAIT) { const f = ph.s.faces?.[st.face]; if (f && k in f) return f[k]; } return k === 'matchAmt' ? ph.s.match?.amt ?? 60 : ph.s[k]; }
function isOv(k) { return st.face >= 0 && k in PORTRAIT && cur().s.faces?.[st.face] && k in cur().s.faces[st.face]; }
function rows(defs) { return defs.map(([k, label, a, b]) => `<div class="row${isOv(k) ? ' ov' : ''}"><label for="r_${k}" title="Double-click to reset">${label}</label><output id="o_${k}">${val(k)}</output><input type="range" id="r_${k}" data-k="${k}" min="${a}" max="${b}" value="${val(k)}"></div>`).join(''); }
function setVal(k, v) {
  const s = cur().s;
  if (k === 'matchAmt') { if (s.match) s.match.amt = v; return; }
  if (st.face >= 0 && k in PORTRAIT) { s.faces = s.faces || {}; const f = (s.faces[st.face] = s.faces[st.face] || {}); f[k] = v; } else s[k] = v;
}
let sliding = false;
$('panel').addEventListener('input', (e) => {
  const t = e.target; const ph = cur(); if (!ph) return;
  if (t.dataset.k) { if (!sliding) { snap(); sliding = true; } setVal(t.dataset.k, +t.value); const o = $('o_' + t.dataset.k); if (o) o.textContent = t.value; schedule(true); if (st.face >= 0) t.closest('.row')?.classList.toggle('ov', isOv(t.dataset.k)); }
  else if (t.dataset.set) { edit((s) => (s[t.dataset.set] = t.type === 'checkbox' ? t.checked : t.value)); if (t.dataset.redraw) drawPanel(); }
  else if (t.dataset.st) { const v = t.type === 'checkbox' ? t.checked : t.type === 'range' ? +t.value : t.value; st[t.dataset.st] = v; const o = $('o_' + t.dataset.st); if (o) o.textContent = v; if (t.dataset.st === 'brush') return; if (t.dataset.redraw) drawPanel(); }
  else if (t.dataset.tether) { st.tether[t.dataset.tether] = t.type === 'checkbox' ? t.checked : t.value; autosave(); }
  else if (t.dataset.secname) { st.secNames[t.dataset.secname] = t.value; if (st.group === 'time') drawStrip(); autosave(); }
});
$('panel').addEventListener('change', (e) => { if (e.target.dataset.k) { sliding = false; changed(); } });
$('panel').addEventListener('dblclick', (e) => {
  const l = e.target.closest('.row label'); if (!l) return; const k = l.htmlFor.slice(2); const ph = cur();
  edit((s) => { if (k === 'matchAmt') { if (s.match) s.match.amt = 60; } else if (st.face >= 0 && k in PORTRAIT && s.faces?.[st.face]) delete s.faces[st.face][k]; else s[k] = D[k]; });
  const r = $('r_' + k); if (r) { r.value = val(k); $('o_' + k).textContent = val(k); l.parentElement.classList.toggle('ov', isOv(k)); } void ph;
});
$('panel').addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.sec) open[d.dataset.sec] = d.open; }, true);
$('panel').addEventListener('click', (e) => { const b = e.target.closest('[data-act]'); if (b && !b.disabled) ACT[b.dataset.act]?.(b.dataset.v, b, e); });

function drawPanel() {
  for (const b of $('tabs').children) b.classList.toggle('on', b.dataset.tab === st.tab);
  const ph = cur(), p = $('panel');
  if (st.tab === 'cull') { p.innerHTML = panelCull(); drawHist(); return; }
  if (st.tab === 'studio') { p.innerHTML = panelStudio(); return; }
  if (!ph) { p.innerHTML = '<p class="note">Import photos to start editing.</p>' + keysHelp(); return; }
  if (ph.status === 'loading') { p.innerHTML = '<p class="note">Reading this photo and finding the people in it…</p>'; return; }
  if (ph.status === 'error') { p.innerHTML = `<p class="note w">Could not open this photo: ${esc(ph.err || '')}</p>`; return; }
  p.innerHTML = { portrait: panelPortrait, body: panelBody, adjust: panelAdjust, bg: panelBg, looks: panelLooks }[st.tab]();
  if (st.tab === 'adjust') drawHist();
}
const keysHelp = () => '<div class="keys"><p><kbd>←</kbd> <kbd>→</kbd> previous / next photo</p><p><kbd>P</kbd> pick · <kbd>X</kbd> reject · <kbd>U</kbd> clear · <kbd>0</kbd>–<kbd>5</kbd> stars</p><p><kbd>\\</kbd> before / after · <kbd>Z</kbd> zoom · <kbd>Ctrl</kbd>+<kbd>Z</kbd> undo</p><p><kbd>Ctrl</kbd>+<kbd>S</kbd> save project · <kbd>Ctrl</kbd>+<kbd>E</kbd> export</p></div>';

function faceTags(i) { const f = cur().ai?.faceInfo?.[i]; if (!f) return ''; const t = []; if (f.closed) t.push('<span class="w">eyes closed</span>'); else if (f.half) t.push('<span class="w">half blink</span>'); if (f.laugh) t.push('<span class="g">laughing</span>'); else if (f.smile > 0.4) t.push('<span class="g">smiling</span>'); if (f.away) t.push('<span>looking away</span>'); return t.join(''); }
function panelPortrait() {
  const ph = cur(), faces = ph.ai?.faces || [];
  if (!faces.length) return `<p class="note">${aiOk ? 'No faces found in this photo. Portrait tools need a visible face.' : 'Face AI is not running, so portrait tools are off.'}</p>` + sec('spot', 'Spot healing', spotSec(), true);
  const chips = `<div class="chips" role="group" aria-label="Who to edit"><button data-act="face" data-v="-1" class="${st.face < 0 ? 'on' : ''}">Everyone (${faces.length})</button>${faces.map((_, i) => `<button data-act="face" data-v="${i}" class="${st.face === i ? 'on' : ''}">Person ${i + 1}${ph.s.faces?.[i]?.off ? ' ⦸' : ''}</button>`).join('')}</div>`;
  let who = `<p class="note">Changes apply to everyone. Pick a person to fine-tune just them; their own changes show in colour.</p>`;
  if (st.face >= 0) { const off = ph.s.faces?.[st.face]?.off; who = `<div class="tags">${faceTags(st.face)}</div><div class="btns"><button data-act="faceOff">${off ? 'Retouch this person' : 'Leave this person untouched'}</button><button data-act="faceReset">Reset this person</button></div>`; }
  return chips + who +
    `<div class="btns fill"><button class="pri" data-act="autoRetouch">Auto retouch</button></div>
     <label class="chk"><input type="checkbox" data-set="adaptive" ${ph.s.adaptive ? 'checked' : ''}> Adapt to each face (skin, age, lighting)</label>` +
    sec('skin', 'Skin', rows(SL.skin), true) + sec('light', 'Face lighting', rows(SL.light)) + sec('under', 'Under the eyes', rows(SL.under)) +
    sec('eye', 'Eyes', rows(SL.eye)) + sec('mouth', 'Mouth and teeth', rows(SL.mouth)) + sec('shape', 'Face shape', rows(SL.shape)) + sec('spot', 'Spot healing', spotSec()) +
    sec('batch', 'Retouch the whole shoot', `<p class="note">Copy this photo's skin, eye and mouth retouch to every photo with people. Each face is still treated on its own.</p><div class="row"><label for="r_batchAmt">Strength</label><output id="o_batchAmt">${st.batchAmt}</output><input type="range" id="r_batchAmt" data-st="batchAmt" min="10" max="150" value="${st.batchAmt}"></div><div class="btns fill"><button data-act="batchRetouch">Apply to all photos with people</button></div>`);
}
function spotSec() { const n = cur().s.spots.length; return `<div class="btns"><button data-act="tool" data-v="spot" class="${st.tool === 'spot' ? 'on' : ''}">${st.tool === 'spot' ? 'Done healing' : 'Heal spots'}</button><button data-act="clearSpots" ${n ? '' : 'disabled'}>Clear ${n || ''}</button></div>${brushRow()}`; }
const brushRow = () => `<div class="row"><label for="r_brush">Brush size</label><output id="o_brush">${st.brush}</output><input type="range" id="r_brush" data-st="brush" min="1" max="20" value="${st.brush}"></div>`;

function panelBody() {
  const ph = cur(), s = ph.s, hasPose = ph.ai?.poses?.length, hasMask = ph.ai && ph.ai.person > 0;
  const sw = ['#1f2f5a', '#111111', '#f4f1ea', '#7a1e2c', '#2f5d3a', '#c9a227', '#6b4f9e', '#b8b8bd'];
  return (hasPose ? `<p class="note">${ph.ai.poses.length} ${ph.ai.poses.length === 1 ? 'body' : 'bodies'} found. Shaping keeps backgrounds straight.</p>` : `<p class="note w">${aiOk ? 'No full body found, so body shaping is off for this photo.' : 'Body AI is not running.'}</p>`) +
    sec('bshape', 'Body shape', rows(SL.body), true) +
    sec('cloth', 'Clothing colour', hasMask ? `<div class="sw">${sw.map((c) => `<button data-act="cloth" data-v="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}<input type="color" data-set="clothColor" value="${s.clothColor}" aria-label="Any colour"></div>${rows(SL.cloth)}
      <div class="btns"><button data-act="tool" data-v="garment" class="${st.tool === 'garment' ? 'on' : ''}">${st.tool === 'garment' ? 'Done picking' : 'Pick one garment'}</button><button data-act="clearSeeds" ${s.clothSeeds.length ? '' : 'disabled'}>All clothing</button></div>
      <p class="note">${s.clothSeeds.length ? `Recolouring ${s.clothSeeds.length} picked garment${s.clothSeeds.length > 1 ? 's' : ''}.` : 'Recolours all clothing. Pick a garment to limit it.'} Folds and texture are kept.</p>` : '<p class="note">Needs a person in the photo.</p>', true);
}
const WB = [['As shot', 0, 0], ['Daylight', 6, 0], ['Cloudy', 14, 2], ['Shade', 22, 3], ['Tungsten', -40, 4], ['Fluorescent', -22, 18], ['Flash', 10, 0]];
function panelAdjust() {
  return `<canvas id="hist" aria-label="Histogram"></canvas><div class="note" id="clipNote"></div>
   <div class="btns fill"><button class="pri" data-act="autoTone">Auto light</button><button data-act="autoWB">Auto white balance</button><button data-act="recover">Recover clipping</button></div>` +
   sec('lightG', 'Light', rows(SL.lightG), true) +
   sec('color', 'Colour', `<div class="chips">${WB.map(([n], i) => `<button data-act="wb" data-v="${i}">${n}</button>`).join('')}</div>${rows(SL.color)}`, true) +
   sec('detail', 'Detail and noise', rows(SL.detail)) + sec('fx', 'Effects', rows(SL.fx)) + sec('split', 'Split toning', rows(SL.split));
}
function panelBg() {
  const ph = cur(), s = ph.s; if (!ph.ai || !(ph.ai.person > 0)) return `<p class="note">${aiOk ? 'No person found, so background tools are off for this photo.' : 'Person AI is not running.'}</p>`;
  const modes = [['none', 'Original'], ['blur', 'Blur'], ['color', 'Colour'], ['image', 'Image'], ['cut', 'Remove']];
  let body = '';
  if (s.bgMode === 'blur') body = rows(SL.bgBlur) + '<p class="note">Depth falloff keeps the ground near the person sharper, like a real lens.</p>';
  if (s.bgMode === 'color') body = `<div class="sw">${['#f2f2f2', '#ffffff', '#d9d4cc', '#9aa3ad', '#2b2f36', '#111111', '#1f3b5c', '#7d2430'].map((c) => `<button data-act="bgcol" data-v="${c}" style="background:${c}" aria-label="Colour ${c}"></button>`).join('')}<input type="color" data-set="bgColor" value="${s.bgColor}" aria-label="Any colour"></div>`;
  if (s.bgMode === 'image') body = `<div class="btns"><button data-act="bgPick">Choose background image…</button></div>${prefs.bgLib.length ? `<div class="list">${prefs.bgLib.map((p, i) => `<button data-act="bgUse" data-v="${i}" class="${p === s.bgImg ? 'on' : ''}">${esc(baseName(p))}<span>${p === s.bgImg ? 'in use' : ''}</span></button>`).join('')}</div>` : '<p class="note">Your background library is empty.</p>'}`;
  if (s.bgMode === 'cut') body = '<p class="note">Export as PNG to keep the transparent background.</p>';
  if (s.bgMode !== 'none' && s.bgMode !== 'blur') body += sec('shadow', 'Ground shadow', rows(SL.shadow), true) + (s.bgMode !== 'cut' ? sec('match', 'Blend', rows(SL.bgMatch), true) : '');
  if (s.bgMode !== 'none') body += sec('edge', 'Edges and refine', rows(SL.bgEdge) + `<div class="btns"><button data-act="tool" data-v="bgAdd" class="${st.tool === 'bgAdd' ? 'on' : ''}">Paint background</button><button data-act="tool" data-v="bgSub" class="${st.tool === 'bgSub' ? 'on' : ''}">Paint person</button><button data-act="clearStrokes" ${s.bgStrokes.length ? '' : 'disabled'}>Clear</button></div>` + brushRow(), true);
  return `<div class="seg">${modes.map(([k, n]) => `<button data-act="bgMode" data-v="${k}" class="${s.bgMode === k ? 'on' : ''}">${n}</button>`).join('')}</div>` + body;
}
function panelLooks() {
  const ph = cur();
  const card = (n, sub, i, mine) => `<button data-act="${mine ? 'myLook' : 'look'}" data-v="${i}">${esc(n)}<small>${esc(sub)}</small>${mine ? `<span class="del" data-act="delLook" data-v="${i}" role="button" aria-label="Delete">×</span>` : ''}</button>`;
  const others = st.photos.filter((p) => p !== ph && p.status === 'ready');
  return `<div class="row"><label for="r_lookAmt">Look strength</label><output id="o_lookAmt">${st.lookAmt}</output><input type="range" id="r_lookAmt" data-st="lookAmt" min="10" max="150" value="${st.lookAmt}"></div>` +
    sec('mine', 'My looks', `${prefs.looks.length ? `<div class="looks">${prefs.looks.map((l, i) => card(l.name, l.sub || 'Saved look', i, true)).join('')}</div>` : '<p class="note">Save your own looks to reuse them on every shoot.</p>'}
      <div class="f"><span>Name for a new look</span><input type="text" id="lookName" maxlength="40" placeholder="for example Church warm"></div>
      <div class="btns"><button data-act="saveLook">Save this photo's look</button><button data-act="learnStyle">Learn my style</button></div>
      <div class="btns"><button data-act="importLooks">Import looks…</button><button data-act="exportLooks" ${prefs.looks.length ? '' : 'disabled'}>Export my looks…</button></div>
      <p class="note">Learn my style averages your edits on picked or 4★+ photos.</p>`, true) +
    sec('built', 'Profiles', `<div class="looks">${LOOKS.map(([n, sub], i) => card(n, sub, i, false)).join('')}</div>`, true) +
    sec('match', 'Match colours to another photo', others.length ? `<select id="matchSel" aria-label="Reference photo">${others.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select><div class="btns" style="margin-top:8px"><button data-act="match">Match</button><button data-act="unmatch" ${ph.s.match ? '' : 'disabled'}>Remove</button></div>${ph.s.match ? rows(SL.match) : ''}` : '<p class="note">Import more photos to match colours between them.</p>');
}
function panelCull() {
  const P = st.photos, n = P.length, picks = P.filter((p) => p.flag > 0).length, rej = P.filter((p) => p.flag < 0).length, sug = P.filter((p) => p.suggest && !p.flag).length;
  const ph = cur();
  let one = '';
  if (ph && ph.ai) { const a = ph.ai, med = medianSharp() || 1, sc = score(ph);
    const sharp = Math.min(1, a.sharp / med), expo = 1 - Math.min(1, Math.abs(a.mean - 0.47) * 2.2), clip = 1 - Math.min(1, (a.clipHi + a.clipLo) * 8);
    const fi = a.faceInfo || [], eyes = fi.length ? fi.filter((f) => !f.closed && !f.half).length / fi.length : 1;
    one = `<h3>This photo <span>${sc}/100</span></h3><div class="bars">${[['Sharpness', sharp], ['Exposure', expo], ['Highlights', clip], ['Eyes open', eyes]].map(([l, v]) => `<span>${l}</span><div class="bar"><i style="width:${v * 100}%;background:${v < 0.5 ? 'var(--bad)' : v < 0.75 ? 'var(--warn)' : 'var(--ok)'}"></i></div><span>${Math.round(v * 100)}</span>`).join('')}</div>
      <div class="tags">${fi.map((_, i) => faceTags(i)).join('')}${a.motion > 0.6 ? '<span class="w">motion blur</span>' : ''}${ph.best ? '<span class="g">best of its burst</span>' : ''}${ph.suggest ? `<span class="w">${esc(ph.suggest.why)}</span>` : ''}</div>
      <div class="btns stars" role="group" aria-label="Rating">${[0, 1, 2, 3, 4, 5].map((r) => `<button data-act="rate" data-v="${r}" class="${ph.rating === r ? 'on' : ''}">${r ? r + '★' : '–'}</button>`).join('')}</div>
      <div class="btns fill"><button data-act="flag" data-v="1" class="${ph.flag > 0 ? 'on' : ''}">Pick (P)</button><button data-act="flag" data-v="-1" class="${ph.flag < 0 ? 'on' : ''}">Reject (X)</button><button data-act="flag" data-v="0">Clear (U)</button></div>`; }
  return `<div class="stat"><div><b>${n}</b><span>photos</span></div><div><b>${picks}</b><span>picks</span></div><div><b>${rej}</b><span>rejects</span></div></div>
   <div class="btns fill"><button class="pri" data-act="autoCull" ${n ? '' : 'disabled'}>Find weak shots and best shots</button></div>
   ${sug ? `<p class="note">${sug} suggestion${sug > 1 ? 's' : ''} to review (marked “Check” in the strip). Nothing is deleted.</p><div class="btns fill"><button data-act="acceptCull">Reject suggested shots</button><button data-act="clearCull">Dismiss suggestions</button></div>` : ''}
   ${st.cullUndo ? '<div class="btns"><button data-act="undoCull">Undo last cull</button></div>' : ''}
   <h3>Show</h3><div class="chips">${Object.entries(FILTERS).map(([k, [l]]) => `<button data-act="filter" data-v="${k}" class="${st.filter === k ? 'on' : ''}">${l}</button>`).join('')}</div>
   <h3>Order</h3><div class="chips">${[['name', 'File name'], ['time', 'Time taken'], ['quality', 'Best first']].map(([k, l]) => `<button data-act="sort" data-v="${k}" class="${st.sort === k ? 'on' : ''}">${l}</button>`).join('')}</div>` + one;
}
function panelStudio() {
  const secs = st.group === 'time' ? timeSections() : [];
  const groups = [['none', 'No groups'], ['time', 'Parts of the day'], ['people', 'People'], ['scene', 'Indoor / outdoor'], ['date', 'Date'], ['camera', 'Camera']];
  const lookOpts = [['', 'No look'], ['cur', 'Copy edits from the current photo'], ...LOOKS.map((l, i) => ['b' + i, l[0]]), ...prefs.looks.map((l, i) => ['m' + i, 'My look: ' + l.name])];
  const T = st.tether;
  return `<h3>Organise the shoot</h3><div class="chips">${groups.map(([k, l]) => `<button data-act="group" data-v="${k}" class="${st.group === k ? 'on' : ''}">${l}</button>`).join('')}</div>
   ${st.group === 'time' ? `<p class="note">A new part starts after a 30-minute gap (ceremony, portraits, reception…). Rename them:</p><div class="list">${secs.map((s) => `<div class="rn"><input type="text" data-secname="${s.id}" value="${esc(s.name)}" aria-label="Part name"><button data-act="selSec" data-v="${s.id}" title="Select these photos">Select ${s.photos.length}</button></div>`).join('')}</div>` : ''}
   <label class="f"><span>Project name (used in export names)</span><input type="text" id="projName" value="${esc(st.project)}" maxlength="60"></label>
   <h3>Tethered shooting</h3>
   <p class="note">Set your camera's tether software (EOS Utility, Imaging Edge, NX Tether) to save into a folder. Each new shot appears here, analysed and edited.</p>
   <div class="btns"><button data-act="tetherDir">${T.dir ? 'Change folder' : 'Choose folder…'}</button><span class="path">${esc(T.dir || 'No folder')}</span></div>
   <label class="f"><span>Apply to each new shot</span><select data-tether="look">${lookOpts.map(([v, l]) => `<option value="${v}" ${T.look === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
   <label class="chk"><input type="checkbox" data-tether="retouch" ${T.retouch ? 'checked' : ''}> Auto retouch faces</label>
   <label class="chk"><input type="checkbox" data-tether="follow" ${T.follow ? 'checked' : ''}> Show each new shot</label>
   <div class="btns fill"><button class="${T.on ? '' : 'pri'}" data-act="tether" ${T.dir ? '' : 'disabled'}>${T.on ? 'Stop watching' : 'Start tethering'}</button></div>` + keysHelp();
}

// ---------------- actions ----------------
const ACT = {
  face: (v) => { st.face = +v; drawPanel(); drawBoxes(); },
  faceOff: () => edit((s) => { s.faces = s.faces || {}; const f = (s.faces[st.face] = s.faces[st.face] || {}); if (f.off) delete f.off; else f.off = true; drawPanel(); drawBoxes(); }),
  faceReset: () => edit((s) => { if (s.faces) delete s.faces[st.face]; drawPanel(); }),
  autoRetouch: () => edit((s) => { autoRetouch(cur(), s, st.face); drawPanel(); }),
  batchRetouch: () => batchRetouch(),
  tool: (v) => setTool(v),
  clearSpots: () => { edit((s) => (s.spots = [])); drawPanel(); },
  cloth: (v) => { edit((s) => { s.clothColor = v; if (!s.clothAmt) s.clothAmt = 70; }); drawPanel(); },
  clearSeeds: () => { edit((s) => (s.clothSeeds = [])); drawPanel(); },
  autoTone: () => autoTone(), autoWB: () => autoWB(),
  recover: () => { const ci = clipInfo() || { hi: 0, lo: 0 }; edit((s) => { if (ci.hi > 0.001) { s.highlights = Math.min(s.highlights, -40 - Math.min(40, ci.hi * 2000)); s.whites = Math.min(s.whites, -15); } if (ci.lo > 0.002) { s.shadows = Math.max(s.shadows, 25); s.blacks = Math.max(s.blacks, 15); } }); drawPanel(); toast(ci.hi + ci.lo > 0.001 ? 'Recovered clipped areas where detail exists' : 'Nothing is clipped'); },
  wb: (v) => { const [, t, n] = WB[+v]; edit((s) => { s.temp = t; s.tint = n; }); drawPanel(); },
  bgMode: (v) => { edit((s) => (s.bgMode = v)); drawPanel(); },
  bgcol: (v) => { edit((s) => (s.bgColor = v)); drawPanel(); },
  bgPick: async () => { const p = await mns.chooseImage(); if (!p) return; if (!prefs.bgLib.includes(p)) prefs.bgLib.unshift(p); prefs.bgLib = prefs.bgLib.slice(0, 24); savePrefs(); edit((s) => (s.bgImg = p)); drawPanel(); },
  bgUse: (v) => { edit((s) => (s.bgImg = prefs.bgLib[+v])); drawPanel(); },
  clearStrokes: () => { edit((s) => (s.bgStrokes = [])); drawPanel(); },
  look: (v) => applyLook(LOOKS[+v][2]),
  myLook: (v, b, e) => { if (e.target.closest('.del')) return; applyLook(prefs.looks[+v].s); },
  delLook: (v) => { const l = prefs.looks[+v]; if (l && confirm(`Delete the look “${l.name}”?`)) { prefs.looks.splice(+v, 1); savePrefs(); drawPanel(); } },
  saveLook: () => { const n = ($('lookName').value || '').trim() || `Look ${prefs.looks.length + 1}`; const s = cur().s, o = {}; for (const k of LOOK_KEYS) if (s[k] !== D[k]) o[k] = s[k]; prefs.looks.push({ name: n, sub: 'From ' + cur().name, s: o }); savePrefs(); drawPanel(); toast(`Saved “${n}”`); },
  learnStyle: () => learnStyle(),
  exportLooks: async () => { const p = await mns.saveJsonDialog('my-looks.json'); if (p) { await writeJSON(p, { lumoraLooks: 1, looks: prefs.looks }); toast('Looks exported'); } },
  importLooks: async () => { const t = await mns.openJsonDialog(); if (!t) return; try { const o = JSON.parse(t); const L = (o.looks || []).filter((l) => l && typeof l.name === 'string' && l.s && typeof l.s === 'object').map((l) => ({ name: l.name.slice(0, 40), sub: String(l.sub || 'Imported').slice(0, 60), s: Object.fromEntries(Object.entries(l.s).filter(([k, v]) => LOOK_KEYS.includes(k) && typeof v === 'number')) })); prefs.looks.push(...L); savePrefs(); drawPanel(); toast(`Imported ${L.length} look${L.length === 1 ? '' : 's'}`); } catch { toast('That file is not a Lumora looks file'); } },
  match: () => matchTo(+$('matchSel').value),
  unmatch: () => { edit((s) => (s.match = null)); drawPanel(); },
  autoCull: () => autoCull(),
  acceptCull: () => { const ch = []; for (const p of st.photos) if (p.suggest && p.suggest.flag < 0 && !p.flag) { ch.push([p, p.flag]); p.flag = -1; } st.cullUndo = ch; drawStrip(); drawPanel(); autosave(); toast(`${ch.length} shots marked as rejects. They are only hidden from picks, never deleted.`); },
  clearCull: () => { for (const p of st.photos) p.suggest = null; drawStrip(); drawPanel(); autosave(); },
  undoCull: () => { for (const [p, f] of st.cullUndo || []) p.flag = f; st.cullUndo = null; drawStrip(); drawPanel(); autosave(); },
  filter: (v) => { st.filter = v; drawStrip(); drawPanel(); },
  sort: (v) => { st.sort = v; sortPhotos(); drawStrip(); drawPanel(); },
  rate: (v) => setRating(+v), flag: (v) => setFlag(+v),
  group: (v) => { st.group = v; drawStrip(); drawPanel(); autosave(); },
  selSec: (v) => { const s = timeSections().find((x) => x.id === v); if (!s) return; st.sel = new Set(s.photos.map((p) => p.id)); select(st.photos.indexOf(s.photos[0])); for (const p of s.photos) st.sel.add(p.id); drawStrip(); toast(`${s.photos.length} photos selected — use Sync or Export on “Selected photos”`); },
  tetherDir: async () => { const d = await mns.chooseFolder('Choose the tether folder'); if (!d) return; if (st.tether.on) await stopTether(); st.tether.dir = d; drawPanel(); autosave(); },
  tether: async () => { if (st.tether.on) await stopTether(); else { await mns.watchFolder(st.tether.dir); st.tether.on = true; toast('Watching for new shots'); } drawPanel(); }
};
$('panel').addEventListener('change', (e) => { if (e.target.id === 'projName') { st.project = e.target.value.trim() || 'My shoot'; autosave(); } });
async function stopTether() { await mns.unwatchFolder(); st.tether.on = false; }

function setRating(r) { const L = targets(); for (const p of L) p.rating = r; L.forEach(drawThumb); if (st.tab === 'cull') drawPanel(); autosave(); }
function setFlag(f) { const L = targets(); for (const p of L) p.flag = f; L.forEach(drawThumb); if (st.tab === 'cull') drawPanel(); autosave(); if (st.filter !== 'all') drawStrip(); }
const targets = () => (st.sel.size > 1 ? st.photos.filter((p) => st.sel.has(p.id)) : cur() ? [cur()] : []);

// ---------------- smart edits ----------------
function autoRetouch(ph, s, face) {
  const fi = ph.ai?.faceInfo || []; const idx = face >= 0 ? [face] : fi.map((_, i) => i);
  const smile = idx.some((i) => fi[i]?.smile > 0.3), small = idx.every((i) => (fi[i]?.size || 0) < 0.08);
  const v = { smooth: small ? 25 : 35, texture: 65, blemish: 65, even: 25, redness: 25, shine: 30, underDark: 35, underBags: 20, eyes: 20, eyeWhite: 20, iris: 15, catch: 0, teeth: smile ? 30 : 0, teethBright: smile ? 15 : 0, faceFill: (ph.ai?.mean || 0.5) < 0.38 ? 25 : 10 };
  if (face >= 0) { s.faces = s.faces || {}; s.faces[face] = Object.assign(s.faces[face] || {}, v); } else { Object.assign(s, v); s.adaptive = true; }
}
function batchRetouch() {
  const src = cur(); if (!src) return; const k = st.batchAmt / 100; const keys = [...G.por].filter((x) => x !== 'adaptive' && !(x in { slim: 1, jaw: 1, cheek: 1, chin: 1, forehead: 1, nose: 1, eyeSize: 1, symmetry: 1, smile: 1 }));
  let n = 0; for (const p of st.photos) { if (!p.ai?.faces?.length || p.status !== 'ready') continue; snap(p); for (const key of keys) p.s[key] = Math.round(D[key] + (src.s[key] - D[key]) * (p === src ? 1 : k)); p.s.adaptive = src.s.adaptive; n++; }
  changed(); drawPanel(); toast(`Retouched ${n} photo${n === 1 ? '' : 's'} with people at ${st.batchAmt}% strength`);
}
function applyLook(v) {
  const a = st.lookAmt / 100;
  edit((s) => { for (const k of LOOK_KEYS) { const t = k in v ? v[k] : D[k]; s[k] = typeof D[k] === 'number' ? Math.round(D[k] + (t - D[k]) * a) : t; } });
  drawPanel();
}
function learnStyle() {
  const L = st.photos.filter((p) => (p.flag > 0 || p.rating >= 4) && LOOK_KEYS.some((k) => p.s[k] !== D[k]));
  if (L.length < 2) { toast('Pick or give 4★ to at least two edited photos first'); return; }
  const o = {}; for (const k of LOOK_KEYS) { if (typeof D[k] !== 'number') continue; const m = L.reduce((a, p) => a + p.s[k], 0) / L.length; if (Math.abs(m - D[k]) >= 1) o[k] = Math.round(m); }
  const i = prefs.looks.findIndex((l) => l.name === 'My style'); const look = { name: 'My style', sub: `Learned from ${L.length} photos`, s: o };
  if (i >= 0) prefs.looks[i] = look; else prefs.looks.unshift(look); savePrefs(); drawPanel(); toast(`Learned your style from ${L.length} photos`);
}
async function sampleSmall(ph, size = 256) { const P = await getPreview(ph); const k = size / Math.max(P.bm.width, P.bm.height); const c = mk(P.bm.width * k, P.bm.height * k), x = ctx(c); x.drawImage(P.bm, 0, 0, c.width, c.height); let m = null; if (P.maskA) { const mc = mk(c.width, c.height), mx = ctx(mc); mx.drawImage(P.maskA, 0, 0, c.width, c.height); m = mx.getImageData(0, 0, c.width, c.height).data; } return { d: x.getImageData(0, 0, c.width, c.height).data, m, w: c.width, h: c.height }; }
async function autoTone() {
  const ph = cur(); const { d, w, h } = await sampleSmall(ph); const faces = ph.ai?.faces || [];
  let fs = 0, fn = 0, s = 0, n = 0, hi = 0, lo = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4, L = lum(d[i], d[i + 1], d[i + 2]); s += L; n++; if (L > 250) hi++; if (L < 6) lo++;
    for (const f of faces) { const b = f.box; if (x / w > b.x + b.w * 0.2 && x / w < b.x + b.w * 0.8 && y / h > b.y + b.h * 0.25 && y / h < b.y + b.h * 0.75) { fs += L; fn++; break; } } }
  const cur0 = fn ? fs / fn : s / n, target = fn ? 150 : 118;
  edit((st_) => { st_.exposure = Math.round(clamp(60 * Math.log2(target / Math.max(10, cur0)), -70, 70)); st_.highlights = hi / n > 0.01 ? -45 : -15; st_.shadows = lo / n > 0.02 ? 30 : 12; st_.contrast = 6; st_.whites = hi / n > 0.01 ? -10 : 5; st_.blacks = lo / n > 0.02 ? 10 : -3; });
  drawPanel(); toast(fn ? 'Exposure set for the faces' : 'Exposure set for the scene');
}
async function autoWB() {
  const ph = cur(); const { d, m } = await sampleSmall(ph); let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) { if (m && m[i + 1] > 70) continue; const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); if (mx > 245 || mx < 25 || (mx - mn) / mx > 0.45) continue; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  if (n < 50) { toast('Not enough neutral areas to judge white balance'); return; }
  const a = (b - r) / (r + b), temp = clamp(Math.round(a / 0.0014 * 0.8), -100, 100), tint = clamp(Math.round((1 - (r + b) / 2 / g) / 0.001 * 0.8), -100, 100);
  edit((s) => { s.temp = temp; s.tint = tint; }); drawPanel(); toast('White balance set from neutral areas (skin ignored)');
}
async function matchTo(id) {
  const ref = st.photos.find((p) => p.id === id); if (!ref) return; status('Measuring colours…');
  const P = await getPreview(ref); const k = 512 / Math.max(P.bm.width, P.bm.height), W = Math.round(P.bm.width * k), H = Math.round(P.bm.height * k);
  const im = render(jobFor(ref, P, ref.s.bgMode === 'image' ? await bgBitmap(ref.s.bgImg) : null), W, H, P.bm, null); const sm = stats(im.data, 4);
  edit((s) => (s.match = { mean: sm.mean, std: sm.std, amt: 60, from: ref.name })); status(''); drawPanel(); toast('Colours matched to ' + ref.name);
}
function hamming(a, b) { let n = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) n++; return n; }
function autoCull() {
  const P = st.photos.filter((p) => p.ai && p.status === 'ready'); if (!P.length) { toast('Wait for photos to finish reading'); return; }
  medCache.n = -1; const med = medianSharp();
  for (const p of P) { p.suggest = null; p.best = false; p.burst = 0; }
  const byT = [...P].sort((a, b) => (a.meta?.date || 0) - (b.meta?.date || 0)); let g = 0;
  for (let i = 0; i < byT.length; i++) { const p = byT[i], q = byT[i - 1]; const dt = q ? Math.abs((p.meta?.date || 0) - (q.meta?.date || 0)) : Infinity;
    const same = q && (dt <= 2500 || (dt <= 90000 && hamming(p.ai.hash, q.ai.hash) <= 8)); p.burst = same ? q.burst : ++g; }
  const bursts = new Map(); for (const p of P) { if (!bursts.has(p.burst)) bursts.set(p.burst, []); bursts.get(p.burst).push(p); }
  for (const L of bursts.values()) { if (L.length < 2) continue; const best = L.reduce((a, b) => (score(b) > score(a) ? b : a)); best.best = true; for (const p of L) if (p !== best && score(p) < score(best) - 4) p.suggest = { flag: -1, why: `weaker shot of a burst (best: ${best.name})` }; }
  for (const p of P) { const a = p.ai, why = [];
    if (a.sharp < med * 0.45) why.push('out of focus'); else if (a.motion > 0.65 && a.sharp < med * 0.8) why.push('motion blur');
    const fi = a.faceInfo || []; const closed = fi.filter((f) => f.closed).length; if (closed) why.push(fi.length > 1 ? `${closed} of ${fi.length} people blinking` : 'eyes closed');
    if (a.clipHi > 0.12) why.push('very overexposed'); if (a.mean < 0.08) why.push('very dark');
    if (why.length) p.suggest = { flag: -1, why: why.join(', ') + (p.suggest ? '; ' + p.suggest.why : '') }; }
  const n = P.filter((p) => p.suggest).length, b = P.filter((p) => p.best).length;
  drawStrip(); drawPanel(); autosave(); toast(`${n} shot${n === 1 ? '' : 's'} to check, ${b} best shot${b === 1 ? '' : 's'} marked in bursts`);
}

// ---------------- tethering ----------------
mns.onTetherFile((p) => { if (st.tether.on) importPaths([p], { tether: true }); });
async function onTetherReady(ph) {
  const T = st.tether, src = cur() !== ph ? cur() : null;
  if (T.look === 'cur' && src) { for (const k of [...G.tone, ...G.col, ...G.detail, ...G.por, ...G.body, ...G.bg]) ph.s[k] = deep(src.s[k]); }
  else if (T.look && T.look[0] === 'b') { const v = LOOKS[+T.look.slice(1)]?.[2]; if (v) for (const k of LOOK_KEYS) ph.s[k] = k in v ? v[k] : D[k]; }
  else if (T.look && T.look[0] === 'm') { const v = prefs.looks[+T.look.slice(1)]?.s; if (v) for (const k of LOOK_KEYS) ph.s[k] = k in v ? v[k] : D[k]; }
  if (T.retouch && ph.ai?.faces?.length) autoRetouch(ph, ph.s, -1);
  if (T.follow) setTimeout(() => select(st.photos.indexOf(ph)), 0);
  toast('New shot: ' + ph.name);
}

// ---------------- sync ----------------
const SYNC = { syTone: G.tone, syCol: G.col, syDet: G.detail, syPor: G.por, syBody: [...G.body, ...G.cloth], syBg: G.bg };
function syncList() { const v = $('syTo').value, ph = cur(); const L = v === 'sel' ? st.photos.filter((p) => st.sel.has(p.id)) : v === 'picks' ? st.photos.filter((p) => p.flag > 0) : v === 'view' ? visible() : st.photos; return L.filter((p) => p !== ph && p.status === 'ready'); }
function syncKeys() { return Object.entries(SYNC).filter(([id]) => $(id).checked).flatMap(([, k]) => k); }
function mergedS(p, keys) { const s = deep(p.s); for (const k of keys) s[k] = deep(cur().s[k]); return s; }
$('bSync').onclick = () => { $('syTo').value = st.sel.size > 1 ? 'sel' : 'all'; $('syPrev').innerHTML = ''; $('dSync').showModal(); };
$('syCancel').onclick = () => $('dSync').close();
$('syPreview').onclick = async () => {
  const L = syncList().slice(0, 6), keys = syncKeys(); const el = $('syPrev'); el.innerHTML = L.length ? '<p class="note">Rendering…</p>' : '<p class="note">No photos to copy to.</p>'; if (!L.length) return; const imgs = [];
  for (const p of L) { const P = await getPreview(p); const k = 320 / Math.max(P.bm.width, P.bm.height), W = Math.round(P.bm.width * k), H = Math.round(P.bm.height * k);
    const s = mergedS(p, keys); const im = render({ ...jobFor(p, P, s.bgMode === 'image' ? await bgBitmap(s.bgImg) : null), s }, W, H, P.bm, null); const c = mk(W, H); ctx(c).putImageData(im, 0, 0); imgs.push(URL.createObjectURL(await blobOf(c, 'image/jpeg', 0.85))); }
  el.innerHTML = imgs.map((u, i) => `<img src="${u}" alt="${esc(L[i].name)}" title="${esc(L[i].name)}">`).join('');
};
$('syGo').onclick = () => { const L = syncList(), keys = syncKeys(); for (const p of L) { snap(p); p.s = mergedS(p, keys); } $('dSync').close(); autosave(); toast(`Copied to ${L.length} photo${L.length === 1 ? '' : 's'}`); };

// ---------------- export ----------------
const queue = new ExportQueue(() => {
  const s = queue.status, b = $('bQueue'); b.hidden = !s.total; const errs = s.jobs.reduce((a, j) => a + j.errors.length, 0);
  b.textContent = s.running ? `Exporting ${s.done} of ${s.total}` : `Exported ${s.done - errs} of ${s.total}${errs ? ` · ${errs} failed` : ''}`;
  if (!s.running && s.total) status(errs ? 'Export finished with problems — click the export chip' : 'Export finished');
});
$('bQueue').onclick = () => { const j = queue.jobs[queue.jobs.length - 1]; if (!j) return; const e = queue.jobs.flatMap((x) => x.errors); if (e.length) toast(e.slice(0, 3).join(' · '), 8000); mns.reveal(j.opts.sub ? j.opts.folder + SEP + j.opts.sub : j.opts.folder); };
let ex = { folder: null, logo: null };
function presets() { return [...EXPORT_PRESETS, ...prefs.presets]; }
function fillPresets() { $('exPreset').innerHTML = '<option value="">Choose a preset…</option>' + presets().map((p, i) => `<option value="${i}">${esc(p.name)}</option>`).join(''); }
function applyPreset(p) { $('exFmt').value = p.fmt; $('exQ').value = p.q; $('exQo').textContent = p.q; const opt = [...$('exSize').options].some((o) => o.value === String(p.size)); $('exSize').value = opt ? String(p.size) : 'custom'; if (!opt) { $('exW').value = p.size; $('exH').value = p.size; } $('exSharp').value = p.sharp; $('exWm').checked = !!p.wm; $('exMeta').checked = !!p.meta; if (p.naming) $('exName').value = p.naming; syncExUi(); }
function syncExUi() { $('exCustom').hidden = $('exSize').value !== 'custom'; $('wmBox').hidden = !$('exWm').checked; $('exNamePrev').textContent = cur() ? 'Example: ' + fileName($('exName').value, cur(), 1, st.project) + '.' + ($('exFmt').value === 'tif' ? 'tif' : $('exFmt').value) : ''; $('exFolderP').textContent = ex.folder || 'No folder chosen'; $('exGo').disabled = !ex.folder; $('wmLogoX').hidden = !ex.logo; $('wmLogoB').textContent = ex.logo ? baseName(ex.logo.path) : 'Choose logo…'; }
$('bExport').onclick = () => { fillPresets(); if (prefs.ex) restoreEx(prefs.ex); $('exScope').value = st.sel.size > 1 ? 'sel' : prefs.ex?.scope || 'cur'; syncExUi(); $('exMsg').textContent = 'Exports run in the background, so you can keep editing.'; $('dExport').showModal(); };
$('exPreset').onchange = () => { const p = presets()[+$('exPreset').value]; if (p) applyPreset(p); };
for (const id of ['exSize', 'exWm', 'exName', 'exFmt']) $(id).addEventListener('input', syncExUi);
$('exQ').oninput = () => ($('exQo').textContent = $('exQ').value);
$('exFolder').onclick = async () => { const d = await mns.chooseFolder('Export to'); if (d) { ex.folder = d; syncExUi(); } };
$('wmLogoB').onclick = async () => { const p = await mns.chooseImage(); if (!p) return; ex.logo = { path: p, blob: new Blob([await mns.readFile(p)]) }; syncExUi(); };
$('wmLogoX').onclick = () => { ex.logo = null; syncExUi(); };
$('exCancel').onclick = () => $('dExport').close();
function readEx() {
  const size = $('exSize').value; return { scope: $('exScope').value, fmt: $('exFmt').value, q: +$('exQ').value, size: size === 'custom' ? 0 : +size, cw: size === 'custom' ? +$('exW').value : 0, ch: size === 'custom' ? +$('exH').value : 0,
    sharp: $('exSharp').value, meta: $('exMeta').checked, wmOn: $('exWm').checked, wm: { text: $('wmText').value, pos: $('wmPos').value, size: +$('wmSize').value, opacity: +$('wmOp').value, color: $('wmCol').value }, naming: $('exName').value, sub: $('exSub').value.trim().replace(/[<>:"/\\|?*]/g, '_'), folder: ex.folder, logo: ex.logo?.path || null };
}
function restoreEx(o) { $('exFmt').value = o.fmt; $('exQ').value = o.q; $('exQo').textContent = o.q; $('exSize').value = o.cw ? 'custom' : String(o.size); $('exW').value = o.cw || 3000; $('exH').value = o.ch || 2000; $('exSharp').value = o.sharp; $('exMeta').checked = o.meta; $('exWm').checked = o.wmOn; Object.entries({ wmText: 'text', wmPos: 'pos', wmSize: 'size', wmOp: 'opacity', wmCol: 'color' }).forEach(([id, k]) => (o.wm?.[k] != null) && ($(id).value = o.wm[k])); $('exName').value = o.naming || '{name}-edit'; $('exSub').value = o.sub || ''; if (o.folder && !ex.folder) ex.folder = null; }
$('exSavePreset').onclick = () => { const o = readEx(); const name = `My preset: ${o.fmt.toUpperCase()} ${o.cw ? o.cw + '×' + o.ch : o.size ? o.size + ' px' : 'full size'}${o.wmOn ? ', watermark' : ''}`; prefs.presets.push({ name, fmt: o.fmt, q: o.q, size: o.cw || o.size, sharp: o.sharp, wm: o.wmOn, meta: o.meta, naming: o.naming }); savePrefs(); fillPresets(); $('exMsg').textContent = `Saved “${name}”.`; };
function scopeList(v) { const ok = (p) => p.status === 'ready'; return ({ cur: () => (cur() ? [cur()] : []), sel: () => st.photos.filter((p) => st.sel.has(p.id) || p === cur()), picks: () => st.photos.filter((p) => p.flag > 0), nonrej: () => st.photos.filter((p) => p.flag >= 0), view: visible, all: () => st.photos }[v]()).filter(ok); }
async function payloadFor(ph) {
  const d = cdir(ph); const [A, B] = await Promise.all([loadBitmap(d + SEP + 'maskA.png'), loadBitmap(d + SEP + 'maskB.png')]);
  let bg = null; if (ph.s.bgMode === 'image' && ph.s.bgImg) { try { bg = await createImageBitmap(new Blob([await mns.readFile(ph.s.bgImg)])); } catch (e) { console.warn(e); } }
  return { job: { s: deep(ph.s), faces: (ph.ai?.faces || []).map((f) => ({ lm: f.lm })), poses: ph.ai?.poses || [], maskA: A, maskB: B, bgImg: bg }, transfer: [A, B, bg].filter(Boolean) };
}
$('exGo').onclick = () => {
  const o = readEx(); const L = scopeList(o.scope); if (!L.length) { $('exMsg').textContent = 'No photos to export for that choice.'; return; }
  if (!o.folder) { $('exMsg').textContent = 'Choose a folder first.'; return; }
  prefs.ex = { ...o, folder: null }; savePrefs();
  queue.add(L, { ...o, wm: o.wmOn ? o.wm : null, wmLogo: o.wmOn ? ex.logo?.blob || null : null, project: st.project }, payloadFor);
  $('dExport').close(); toast(`Exporting ${L.length} photo${L.length === 1 ? '' : 's'} in the background`);
};

// ---------------- 100% check ----------------
$('b100').onclick = async () => {
  const ph = cur(); if (!ph) return; const d = $('d100'); d.showModal(); $('m100').textContent = 'Rendering at full resolution…'; const cv = $('cv100'); cv.width = 1; cv.height = 1;
  const w = new Worker(new URL('./export-worker.js', import.meta.url), { type: 'module' });
  try {
    const { bitmap } = await decode(ph.path, 0); const pl = await payloadFor(ph);
    const r = await new Promise((res, rej) => { w.onmessage = ({ data }) => (data.ok ? res(data) : rej(new Error(data.error))); w.onerror = (e) => rej(new Error(e.message)); w.postMessage({ job: pl.job, image: bitmap, fmt: 'jpg', q: 95, maxEdge: 0, sharp: 'none', wm: null }, [bitmap, ...pl.transfer]); });
    if (!d.open) return; const bm = await createImageBitmap(r.blob); cv.width = bm.width; cv.height = bm.height; cv.getContext('2d').drawImage(bm, 0, 0);
    $('m100').textContent = `${r.W} × ${r.H} pixels · every pixel shown`; const f = ph.ai?.faces?.[Math.max(0, st.face)]; const s = $('s100');
    if (f) { s.scrollLeft = (f.box.x + f.box.w / 2) * r.W - s.clientWidth / 2; s.scrollTop = (f.box.y + f.box.h / 2) * r.H - s.clientHeight / 2; } else { s.scrollLeft = (r.W - s.clientWidth) / 2; s.scrollTop = (r.H - s.clientHeight) / 2; }
  } catch (e) { console.error(e); $('m100').textContent = 'Could not render: ' + (e.message || e).split('\n')[0]; }
  finally { w.terminate(); }
};
$('c100').onclick = () => $('d100').close();

// ---------------- projects, autosave, preferences ----------------
function projectJSON() { return { lumora: 1, name: st.project, group: st.group, secNames: st.secNames, tether: { ...st.tether, on: false }, photos: st.photos.map((p) => ({ path: p.path, s: p.s, rating: p.rating, flag: p.flag, suggest: p.suggest, best: p.best })) }; }
let saveT = 0;
function autosave() { clearTimeout(saveT); saveT = setTimeout(() => writeJSON(DATA + SEP + 'autosave.lumora', projectJSON()).catch(console.warn), 1500); }
async function loadProject(o) {
  if (!o || !Array.isArray(o.photos)) throw new Error('Not a Lumora project');
  clearAll(); st.project = String(o.name || 'My shoot'); st.group = o.group || 'none'; st.secNames = o.secNames || {}; Object.assign(st.tether, o.tether || {}, { on: false });
  const paths = o.photos.map((p) => String(p.path)); await mns.allowProjectPhotos(paths);
  const saved = {}; for (const p of o.photos) saved[p.path] = { s: Object.assign(fresh(), p.s || {}), rating: p.rating | 0, flag: p.flag | 0, suggest: p.suggest || null, best: !!p.best };
  importPaths(paths, { saved });
}
function clearAll() { for (const p of st.photos) if (p.thumb) URL.revokeObjectURL(p.thumb); for (const v of PV.values()) v.bm?.close?.(); PV.clear(); st.photos = []; st.cur = -1; st.sel.clear(); st.face = -1; drawStrip(); drawPanel(); showEmpty(); updateTools(); const cv = $('cv'); cv.width = cv.height = 1; $('nm').textContent = ''; }
async function savePrefs() { try { await writeJSON(DATA + SEP + 'prefs.json', prefs); } catch (e) { console.warn(e); } }
const PR = {
  new: () => { if (st.photos.length && !confirm('Start a new project? This one stays in your autosave until you import new photos.')) return; clearAll(); st.project = 'My shoot'; st.projectPath = null; autosave(); },
  open: async () => { const r = await mns.openProjectDialog(); if (!r) return; try { await loadProject(JSON.parse(r.text)); st.projectPath = r.path; toast('Opened ' + baseName(r.path)); } catch (e) { toast('Could not open that project: ' + e.message); } },
  save: async () => { const p = await mns.saveProjectDialog(st.project); if (!p) return; await writeJSON(p, projectJSON()); st.projectPath = p; toast('Saved ' + baseName(p)); }
};

// ---------------- header, menus, keyboard, drop ----------------
function menu(btn, m) { $(btn).onclick = (e) => { e.stopPropagation(); for (const d of document.querySelectorAll('.drop.open')) if (d.id !== m) d.classList.remove('open'); $(m).classList.toggle('open'); }; }
menu('bImport', 'mImport'); menu('bProject', 'mProject');
addEventListener('click', () => { for (const d of document.querySelectorAll('.drop.open')) d.classList.remove('open'); });
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-imp],[data-pr]'); if (!b) return;
  if (b.dataset.pr) return PR[b.dataset.pr]();
  const paths = b.dataset.imp === 'folder' ? await mns.openFolderImages() : await mns.openImages(); if (paths.length) importPaths(paths);
});
$('bUndo').onclick = undo; $('bRedo').onclick = redo;
$('bCmp').onclick = () => setCmp(!st.cmp);
$('bZoom').onclick = () => { st.zoom = !st.zoom; updateTools(); schedule(); };
$('bFaces').onclick = () => { st.facesOn = !st.facesOn; updateTools(); drawBoxes(); };
$('bClip').onclick = () => { st.clipOn = !st.clipOn; updateTools(); drawClip(); };
$('bReset').onclick = () => { if (!confirm('Reset every edit on this photo?')) return; edit((s) => Object.assign(s, fresh())); drawPanel(); };
addEventListener('keydown', (e) => {
  if (e.target.matches('input[type=text],input[type=number],textarea,select') || document.querySelector('dialog[open]')) return;
  const k = e.key, c = e.ctrlKey || e.metaKey;
  if (c && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (c && k.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (c && k.toLowerCase() === 's') { e.preventDefault(); PR.save(); return; }
  if (c && k.toLowerCase() === 'e') { e.preventDefault(); if (!$('bExport').disabled) $('bExport').click(); return; }
  if (c && k.toLowerCase() === 'a') { e.preventDefault(); st.sel = new Set(visible().map((p) => p.id)); drawStrip(); return; }
  if (c) return;
  if (e.target.matches('input[type=range]') && (k === 'ArrowLeft' || k === 'ArrowRight')) return;
  if (k === 'ArrowRight' || k === 'ArrowDown') { e.preventDefault(); step(1); } else if (k === 'ArrowLeft' || k === 'ArrowUp') { e.preventDefault(); step(-1); }
  else if (k === 'p' || k === 'P') setFlag(1); else if (k === 'x' || k === 'X') setFlag(-1); else if (k === 'u' || k === 'U') setFlag(0);
  else if (/^[0-5]$/.test(k)) setRating(+k); else if (k === '\\') setCmp(!st.cmp); else if (k === 'z' || k === 'Z') $('bZoom').click();
  else if (k === 'Escape' && st.tool) setTool(null);
});
addEventListener('dragover', (e) => { e.preventDefault(); });
addEventListener('drop', async (e) => { e.preventDefault(); const paths = await mns.allowDropped(e.dataTransfer.files); if (paths.length) importPaths(paths); else toast('Drop JPEG, TIFF, PNG or RAW files'); });
addEventListener('beforeunload', () => { clearTimeout(saveT); });

// ---------------- start ----------------
(async () => {
  DATA = await mns.dataPath();
  const p = await readJSON(DATA + SEP + 'prefs.json'); if (p) prefs = Object.assign(prefs, p);
  drawPanel(); updateTools(); showEmpty();
  const a = await readJSON(DATA + SEP + 'autosave.lumora');
  if (a && a.photos?.length) { try { await loadProject(a); toast(`Restored your last session (${a.photos.length} photos)`); } catch (e) { console.warn(e); } }
})();
window.__lumora = { st, cur, importPaths, select, ACT, queue, setTab, draw, payloadFor };
void isRaw; void faceSettings;
