// Background export: renders full-resolution photos without freezing the editor.
import { render, sharpenImg } from './engine.js';
import { mk, ctx } from './util.js';

const OUT_SHARP = { none: null, screen: [0.25, 0.6], matte: [0.55, 1.0], glossy: [0.4, 0.8] };

self.onmessage = async ({ data: m }) => {
  try {
    const { job, image, fmt, q, maxEdge, w: cw, h: ch, sharp, wm } = m;
    let W = image.width, H = image.height;
    if (cw && ch) { const k = Math.min(cw / W, ch / H, 1); W = Math.round(W * k); H = Math.round(H * k); }
    else if (maxEdge && Math.max(W, H) > maxEdge) { const k = maxEdge / Math.max(W, H); W = Math.round(W * k); H = Math.round(H * k); }
    let src = image; if (image instanceof ImageData) { src = mk(image.width, image.height); ctx(src).putImageData(image, 0, 0); }
    const im = render(job, W, H, src, null);
    const os = OUT_SHARP[sharp]; if (os) sharpenImg(im.data, W, H, os[0], os[1] * Math.max(1, Math.max(W, H) / 3000), 0.5);
    const c = mk(W, H), x = ctx(c); x.putImageData(im, 0, 0);
    if (wm && (wm.text || wm.logo)) drawWatermark(x, W, H, wm);
    if (fmt === 'tif') { const d = x.getImageData(0, 0, W, H).data; self.postMessage({ ok: true, rgba: d.buffer, W, H }, [d.buffer]); return; }
    const blob = await c.convertToBlob({ type: fmt === 'png' ? 'image/png' : 'image/jpeg', quality: q / 100 });
    self.postMessage({ ok: true, blob, W, H });
  } catch (e) { self.postMessage({ ok: false, error: String(e && e.stack || e) }); }
};
function drawWatermark(x, W, H, wm) {
  const pad = Math.round(Math.min(W, H) * 0.03); x.globalAlpha = wm.opacity / 100;
  let w = 0, h = 0;
  if (wm.logo) { w = W * wm.size / 100; h = w * wm.logo.height / wm.logo.width; }
  else { const fs = Math.max(10, Math.round(W * wm.size / 100 / 6)); x.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`; w = x.measureText(wm.text).width; h = fs; }
  const pos = wm.pos || 'br'; const X = pos.includes('l') ? pad : pos === 'c' ? (W - w) / 2 : W - pad - w; const Y = pos.includes('t') ? pad : pos === 'c' ? (H - h) / 2 : H - pad - h;
  if (wm.logo) x.drawImage(wm.logo, X, Y, w, h);
  else { x.textBaseline = 'top'; x.shadowColor = 'rgba(0,0,0,.35)'; x.shadowBlur = h * 0.15; x.fillStyle = wm.color || '#ffffff'; x.fillText(wm.text, X, Y); }
  x.globalAlpha = 1;
}
