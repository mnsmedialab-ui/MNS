// Export queue: full-resolution rendering in a background worker, metadata, watermarks, naming, TIFF.
import { decode, baseName, isRaw } from './io.js';

const pad2 = (n) => String(n).padStart(2, '0');
export function fileName(tpl, ph, n, project) {
  const d = new Date(ph.meta?.date || Date.now());
  const map = { name: baseName(ph.path).replace(/\.[^.]+$/, ''), n: String(n).padStart(4, '0'), date: `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`, time: `${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`, camera: ph.meta?.camera || 'camera', rating: String(ph.rating || 0), project: project || 'shoot' };
  return (tpl || '{name}-edit').replace(/\{(\w+)\}/g, (m, k) => (k in map ? map[k] : m)).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'photo';
}
const toBin = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return s; };
const fromBin = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 255; return u; };
function withExif(jpg, ph, origBytes, W, H) {
  const P = globalThis.piexif; if (!P) return jpg;
  try {
    let ex;
    if (origBytes && !isRaw(ph.path) && origBytes[0] === 0xff && origBytes[1] === 0xd8) { ex = P.load(toBin(origBytes.subarray(0, Math.min(origBytes.length, 262144)))); }
    else { ex = { '0th': {}, Exif: {}, GPS: {}, '1st': {}, thumbnail: null }; const m = ph.meta || {}; const [mk, ...md] = (m.camera || '').split(' ');
      if (mk) ex['0th'][P.ImageIFD.Make] = mk; if (md.length) ex['0th'][P.ImageIFD.Model] = md.join(' ');
      if (m.date) { const d = new Date(m.date); const t = `${d.getFullYear()}:${pad2(d.getMonth() + 1)}:${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; ex.Exif[P.ExifIFD.DateTimeOriginal] = t; }
      if (m.iso) ex.Exif[P.ExifIFD.ISOSpeedRatings] = Math.round(m.iso); }
    ex['0th'][P.ImageIFD.Orientation] = 1; ex['0th'][P.ImageIFD.Software] = 'Lumora Studio';
    ex.Exif[P.ExifIFD.PixelXDimension] = W; ex.Exif[P.ExifIFD.PixelYDimension] = H; ex.thumbnail = null; ex['1st'] = {};
    return fromBin(P.insert(P.dump(ex), toBin(jpg)));
  } catch (e) { console.warn('exif', e); return jpg; }
}

export class ExportQueue {
  constructor(onUpdate) { this.jobs = []; this.running = false; this.onUpdate = onUpdate; this.worker = null; }
  get status() { const t = this.jobs.reduce((a, j) => a + j.list.length, 0), d = this.jobs.reduce((a, j) => a + j.done, 0); return { total: t, done: d, running: this.running, jobs: this.jobs }; }
  add(list, opts, payloadFor) { const j = { list, opts, payloadFor, done: 0, errors: [], used: new Set(), started: Date.now() }; this.jobs.push(j); this.onUpdate(); this.pump(); return j; }
  run(msg, transfer) {
    if (!this.worker) this.worker = new Worker(new URL('./export-worker.js', import.meta.url), { type: 'module' });
    return new Promise((res, rej) => { this.worker.onmessage = ({ data }) => (data.ok ? res(data) : rej(new Error(data.error))); this.worker.onerror = (e) => rej(new Error(e.message || 'Export worker failed')); this.worker.postMessage(msg, transfer); });
  }
  async pump() {
    if (this.running) return; this.running = true;
    while (this.jobs.some((j) => j.done < j.list.length)) {
      const j = this.jobs.find((x) => x.done < x.list.length); const ph = j.list[j.done], o = j.opts;
      try {
        const { bitmap, bytes } = await decode(ph.path, 0);
        const pl = await j.payloadFor(ph);
        const msg = { job: pl.job, image: bitmap, fmt: o.fmt, q: o.q, maxEdge: o.size, w: o.cw, h: o.ch, sharp: o.sharp, wm: o.wm ? { ...o.wm, logo: o.wmLogo ? await createImageBitmap(o.wmLogo) : null } : null };
        const tr = [bitmap, ...pl.transfer]; if (msg.wm && msg.wm.logo) tr.push(msg.wm.logo);
        const r = await this.run(msg, tr);
        let out, ext = o.fmt === 'tif' ? 'tif' : o.fmt === 'png' ? 'png' : 'jpg';
        if (o.fmt === 'tif') out = new Uint8Array(globalThis.UTIF.encodeImage(new Uint8Array(r.rgba), r.W, r.H));
        else { out = new Uint8Array(await r.blob.arrayBuffer()); if (ext === 'jpg' && o.meta) out = withExif(out, ph, bytes, r.W, r.H); }
        let name = fileName(o.naming, ph, j.done + 1, o.project), k = 2; while (j.used.has(name.toLowerCase())) name = name.replace(/(-\d+)?$/, '-' + k++);
        j.used.add(name.toLowerCase());
        const sep = window.mns.sep, dir = o.sub ? o.folder + sep + o.sub : o.folder;
        await window.mns.writeFile(dir + sep + name + '.' + ext, out);
      } catch (e) { console.error(e); j.errors.push(baseName(ph.path) + ': ' + (e.message || e).split('\n')[0]); }
      j.done++; this.onUpdate();
    }
    this.running = false; this.onUpdate();
  }
}
