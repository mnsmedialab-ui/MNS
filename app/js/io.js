// Reading photos (JPEG, PNG, WebP, TIFF and camera RAW) and their camera metadata.
import LibRaw from '../vendor/libraw/index.js';
import * as exifr from '../vendor/exifr/full.esm.mjs';

export const RAW_RE = /\.(cr3|cr2|crw|arw|srf|sr2|nef|nrw|dng|raf|orf|rw2|pef|srw|3fr|iiq|x3f|erf|mrw|raw|rwl)$/i;
export const TIF_RE = /\.tiff?$/i;
export const isRaw = (p) => RAW_RE.test(p);
export const baseName = (p) => String(p).split(/[\\/]/).pop();

let rawq = Promise.resolve();
// RAW files go through LibRaw (camera white balance, sRGB, highlight blending). One at a time to bound memory.
function decodeRaw(bytes, half) {
  const job = async () => {
    const raw = new LibRaw();
    try {
      await raw.open(bytes, { useCameraWb: true, outputBps: 8, outputColor: 1, highlight: 2, halfSize: !!half, userQual: half ? 0 : 3, noAutoBright: false, autoBrightThr: 0.005 });
      const meta = await raw.metadata();
      const im = await raw.imageData();
      const n = im.width * im.height, rgba = new Uint8ClampedArray(n * 4), src = im.data, ch = im.colors || 3;
      for (let i = 0; i < n; i++) { rgba[i * 4] = src[i * ch]; rgba[i * 4 + 1] = src[i * ch + 1]; rgba[i * 4 + 2] = src[i * ch + 2]; rgba[i * 4 + 3] = 255; }
      return { image: new ImageData(rgba, im.width, im.height), meta };
    } finally { raw.dispose(); }
  };
  const p = rawq.then(job, job); rawq = p.then(() => {}, () => {}); return p;
}
function decodeTiff(bytes) {
  const U = globalThis.UTIF; const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); const ifds = U.decode(buf);
  const page = ifds.find((f) => f.t256 && f.t257) || ifds[0]; U.decodeImage(buf, page, ifds);
  const rgba = U.toRGBA8(page); return new ImageData(new Uint8ClampedArray(rgba.buffer, 0, page.width * page.height * 4), page.width, page.height);
}
// Returns an ImageBitmap of the photo. maxEdge > 0 gives a smaller preview (faster for RAW).
export async function decode(path, maxEdge = 0) {
  const bytes = await window.mns.readFile(path);
  let bm, meta = null, origW = 0, origH = 0;
  if (isRaw(path)) {
    const r = await decodeRaw(bytes, maxEdge > 0 && maxEdge <= 2600);
    meta = r.meta; bm = await createImageBitmap(r.image);
  } else if (TIF_RE.test(path)) bm = await createImageBitmap(decodeTiff(bytes));
  else bm = await createImageBitmap(new Blob([bytes]), { imageOrientation: 'from-image' });
  origW = bm.width; origH = bm.height;
  if (meta && maxEdge > 0 && maxEdge <= 2600 && meta.width) { origW = (meta.flip & 4) ? meta.height : meta.width; origH = (meta.flip & 4) ? meta.width : meta.height; }
  if (maxEdge && Math.max(bm.width, bm.height) > maxEdge) {
    const k = maxEdge / Math.max(bm.width, bm.height);
    const s = await createImageBitmap(bm, { resizeWidth: Math.round(bm.width * k), resizeHeight: Math.round(bm.height * k), resizeQuality: 'high' });
    bm.close(); bm = s;
  }
  return { bitmap: bm, bytes, meta, origW, origH };
}
// Camera details for organising and for keeping metadata on export.
export async function readMeta(path, bytes, rawMeta) {
  const o = { date: null, camera: '', lens: '', iso: 0, flash: false };
  try {
    if (rawMeta) {
      o.date = rawMeta.timestamp ? new Date(rawMeta.timestamp).getTime() : null; o.camera = [rawMeta.camera_make, rawMeta.camera_model].filter(Boolean).join(' ').trim(); o.iso = rawMeta.iso_speed || 0;
    } else {
      const e = await exifr.parse(bytes, { tiff: true, exif: true, gps: false, xmp: false, icc: false, iptc: false });
      if (e) { const d = e.DateTimeOriginal || e.CreateDate || e.ModifyDate; o.date = d instanceof Date ? d.getTime() : null; o.camera = [e.Make, e.Model].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(); o.lens = e.LensModel || ''; o.iso = e.ISO || 0; o.flash = typeof e.Flash === 'string' ? /fired/i.test(e.Flash) && !/not fire|did not/i.test(e.Flash) : !!(e.Flash & 1); }
    }
  } catch (e) { console.warn('metadata', path, e); }
  if (!o.date) { const st = await window.mns.stat(path); o.date = st ? st.mtime : Date.now(); }
  // a camera brand repeated in the model name reads badly ("Canon Canon EOS R6")
  o.camera = o.camera.replace(/^(\w+)\s+\1\b/i, '$1');
  return o;
}
