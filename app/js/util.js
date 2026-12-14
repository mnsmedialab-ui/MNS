// Small helpers shared by the page and the export worker (no DOM here).
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const sst = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const mk = (w, h) => new OffscreenCanvas(Math.max(1, Math.round(w)), Math.max(1, Math.round(h)));
export const ctx = (c) => c.getContext('2d', { willReadFrequently: true });
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const cen = (a) => { let x = 0, y = 0; for (const p of a) { x += p.x; y += p.y; } return { x: x / a.length, y: y / a.length }; };
export const grow = (a, k) => { const c = cen(a); return a.map((p) => ({ x: c.x + (p.x - c.x) * k, y: c.y + (p.y - c.y) * k })); };
export const pts = (lm, ids) => ids.map((i) => lm[i]);
export const deep = (o) => JSON.parse(JSON.stringify(o));
export const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
