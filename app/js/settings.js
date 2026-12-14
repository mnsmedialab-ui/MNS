// Every edit is a number or small value in a settings object: originals are never changed.
export const PORTRAIT = {
  smooth: 0, texture: 60, blemish: 0, even: 0, redness: 0, shine: 0,
  faceFill: 0, faceBright: 0,
  underDark: 0, underBags: 0, underBright: 0, underLines: 0,
  eyes: 0, eyeWhite: 0, iris: 0, eyeSharp: 0, redEye: 0, catch: 0,
  teeth: 0, teethBright: 0,
  slim: 0, jaw: 0, cheek: 0, chin: 0, forehead: 0, nose: 0, eyeSize: 0, symmetry: 0, smile: 0
};
export const BODY = { waist: 0, arms: 0, shoulders: 0, legs: 0, legLen: 0, posture: 0 };
export const D = {
  exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, clarity: 0,
  temp: 0, tint: 0, vibrance: 0, saturation: 0, shHue: 210, shSat: 0, hiHue: 40, hiSat: 0,
  vignette: 0, grain: 0, match: null,
  nr: 0, nrColor: 0, nrDetail: 50, sharpen: 0, sharpRadius: 30, sharpMask: 40,
  ...PORTRAIT, adaptive: true, faces: {},
  ...BODY,
  clothColor: '#1f2f5a', clothAmt: 0, clothSeeds: [],
  spots: [],
  bgMode: 'none', bgBlur: 50, bgDepth: 50, bgBokeh: 20, bgColor: '#f2f2f2', bgImg: null, bgEdge: 0, bgStrokes: [], bgMatch: 30,
  shadow: 0, shadowAngle: 20, shadowLen: 30, shadowSoft: 50
};
export const G = {
  tone: ['exposure', 'contrast', 'highlights', 'shadows', 'whites', 'blacks', 'clarity'],
  col: ['temp', 'tint', 'vibrance', 'saturation', 'shHue', 'shSat', 'hiHue', 'hiSat', 'vignette', 'grain', 'match'],
  detail: ['nr', 'nrColor', 'nrDetail', 'sharpen', 'sharpRadius', 'sharpMask'],
  por: [...Object.keys(PORTRAIT), 'adaptive'],
  body: Object.keys(BODY),
  bg: ['bgMode', 'bgBlur', 'bgDepth', 'bgBokeh', 'bgColor', 'bgImg', 'bgEdge', 'bgMatch', 'shadow', 'shadowAngle', 'shadowLen', 'shadowSoft'],
  cloth: ['clothColor', 'clothAmt']
};
// settings that change stage A (geometry and local retouch); everything else is cheap to re-run
export const A_KEYS = [...G.por, 'faces', ...G.body, 'clothColor', 'clothAmt', 'clothSeeds', 'spots', 'nr', 'nrColor', 'nrDetail'];
export const fresh = () => JSON.parse(JSON.stringify(D));

export const SL = {
  skin: [['smooth', 'Smooth skin', 0, 100], ['texture', 'Keep pore texture', 0, 100], ['blemish', 'Remove blemishes', 0, 100], ['even', 'Even skin tone', 0, 100], ['redness', 'Reduce redness', 0, 100], ['shine', 'Reduce shine', 0, 100]],
  light: [['faceFill', 'Fill face shadows', 0, 100], ['faceBright', 'Face brightness', -50, 50]],
  under: [['underDark', 'Dark circles', 0, 100], ['underBags', 'Eye bags', 0, 100], ['underBright', 'Under-eye brightness', 0, 100], ['underLines', 'Fine lines', 0, 100]],
  eye: [['eyes', 'Brighten eyes', 0, 100], ['eyeWhite', 'Whiten eye whites', 0, 100], ['iris', 'Iris colour and detail', 0, 100], ['eyeSharp', 'Sharpen eyes', 0, 100], ['catch', 'Catchlights', 0, 100], ['redEye', 'Red-eye fix', 0, 100]],
  mouth: [['teeth', 'Whiten teeth', 0, 100], ['teethBright', 'Teeth brightness', 0, 100], ['smile', 'Smile lift', -50, 100]],
  shape: [['slim', 'Face width', -50, 100], ['jaw', 'Jawline', -50, 100], ['cheek', 'Cheek volume', -100, 100], ['chin', 'Chin length', -100, 100], ['forehead', 'Forehead height', -100, 100], ['nose', 'Narrow nose', -50, 100], ['eyeSize', 'Eye size', -50, 100], ['symmetry', 'Symmetry', 0, 100]],
  body: [['waist', 'Waist and tummy', -50, 100], ['arms', 'Slim arms', -50, 100], ['shoulders', 'Shoulder width', -100, 100], ['legs', 'Slim legs', -50, 100], ['legLen', 'Lengthen legs', 0, 100], ['posture', 'Level shoulders', 0, 100]],
  cloth: [['clothAmt', 'Colour strength', 0, 100]],
  lightG: [['exposure', 'Exposure', -100, 100], ['contrast', 'Contrast', -100, 100], ['highlights', 'Highlights', -100, 100], ['shadows', 'Shadows', -100, 100], ['whites', 'Whites', -100, 100], ['blacks', 'Blacks', -100, 100]],
  color: [['temp', 'Temperature', -100, 100], ['tint', 'Tint', -100, 100], ['vibrance', 'Vibrance', -100, 100], ['saturation', 'Saturation', -100, 100]],
  detail: [['sharpen', 'Sharpening', 0, 100], ['sharpRadius', 'Sharpen radius', 0, 100], ['sharpMask', 'Sharpen edges only', 0, 100], ['nr', 'Noise reduction', 0, 100], ['nrDetail', 'Keep detail', 0, 100], ['nrColor', 'Colour noise', 0, 100], ['clarity', 'Clarity', -100, 100]],
  fx: [['vignette', 'Vignette', -100, 100], ['grain', 'Film grain', 0, 100]],
  split: [['shHue', 'Shadow hue', 0, 360], ['shSat', 'Shadow tint', 0, 100], ['hiHue', 'Highlight hue', 0, 360], ['hiSat', 'Highlight tint', 0, 100]],
  bgBlur: [['bgBlur', 'Blur strength', 0, 100], ['bgDepth', 'Depth falloff', 0, 100], ['bgBokeh', 'Bokeh highlights', 0, 100]],
  bgEdge: [['bgEdge', 'Edge tightness', -50, 50]],
  bgMatch: [['bgMatch', 'Blend subject into scene', 0, 100]],
  shadow: [['shadow', 'Ground shadow', 0, 100], ['shadowAngle', 'Shadow direction', -60, 60], ['shadowLen', 'Shadow length', 0, 100], ['shadowSoft', 'Shadow softness', 0, 100]],
  match: [['matchAmt', 'Match strength', 0, 100]]
};

// Looks and photographer profiles. Values not listed reset to neutral when applied.
export const LOOKS = [
  ['Natural portrait', 'Clean skin, true colour', { smooth: 30, texture: 70, blemish: 60, even: 20, redness: 20, shine: 20, eyes: 20, eyeWhite: 20, underDark: 30, teeth: 20, sharpen: 20 }],
  ['Luxury wedding', 'Bright, warm and refined', { exposure: 8, contrast: 6, highlights: -30, shadows: 20, temp: 8, vibrance: 10, hiHue: 40, hiSat: 10, smooth: 40, texture: 60, blemish: 70, even: 30, redness: 25, shine: 30, eyes: 25, eyeWhite: 25, underDark: 40, underBags: 25, teeth: 30, faceFill: 20, sharpen: 15 }],
  ['Graduation', 'Crisp, even and friendly', { exposure: 5, contrast: 8, shadows: 15, vibrance: 8, smooth: 35, texture: 65, blemish: 75, even: 25, redness: 30, shine: 35, eyes: 20, teeth: 25, faceFill: 15, sharpen: 25 }],
  ['Corporate headshot', 'Neutral, sharp, professional', { contrast: 10, clarity: 10, whites: 8, saturation: -5, smooth: 25, texture: 75, blemish: 70, shine: 45, even: 20, eyes: 20, eyeSharp: 30, underDark: 30, sharpen: 30 }],
  ['Outdoor portrait', 'Warm sun, soft skin', { temp: 10, highlights: -25, shadows: 25, vibrance: 15, smooth: 30, texture: 65, blemish: 60, faceFill: 30, shine: 30, eyes: 20 }],
  ['Indoor event', 'Fixes dim, orange rooms', { temp: -18, highlights: -35, shadows: 35, exposure: 8, vibrance: 10, nr: 35, nrColor: 50, faceFill: 25 }],
  ['Cinematic', 'Teal shadows, warm skin', { contrast: 18, highlights: -20, blacks: -10, saturation: -10, shHue: 195, shSat: 22, hiHue: 35, hiSat: 14, vignette: 20 }],
  ['Editorial', 'Bold, clean contrast', { contrast: 25, clarity: 15, whites: 10, blacks: -10, saturation: -8, smooth: 30, texture: 70, sharpen: 30 }],
  ['Warm romantic', 'Soft glow, golden', { exposure: 6, contrast: -8, highlights: -20, temp: 15, tint: 4, hiHue: 35, hiSat: 15, clarity: -15, smooth: 35 }],
  ['Studio clean', 'Crisp and polished', { clarity: 15, whites: 12, contrast: 8, smooth: 45, texture: 55, blemish: 80, even: 30, shine: 30, eyes: 25, sharpen: 25 }],
  ['Soft film', 'Faded, warm grain', { contrast: 8, blacks: 22, saturation: -10, hiHue: 40, hiSat: 10, shHue: 190, shSat: 10, grain: 25 }],
  ['Documentary', 'Natural and honest', { contrast: 10, vibrance: -5, clarity: 8, sharpen: 15 }],
  ['Moody', 'Deep shadows, muted', { exposure: -8, contrast: 25, highlights: -30, blacks: -15, saturation: -15, shHue: 200, shSat: 18, vignette: 30 }],
  ['Black and white', 'Classic contrast', { saturation: -100, contrast: 25, clarity: 15, grain: 10 }]
];
export const LOOK_KEYS = [...G.tone, ...G.col, ...G.detail, ...G.por].filter((k) => k !== 'match' && k !== 'adaptive');

// MediaPipe face mesh landmark indices
export const POLY = {
  oval: [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109],
  le: [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
  re: [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398],
  lb: [70, 63, 105, 66, 107, 55, 65, 52, 53, 46],
  rb: [300, 293, 334, 296, 336, 285, 295, 282, 283, 276],
  lips: [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
  inner: [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191],
  ll: [33, 7, 163, 144, 145, 153, 154, 155, 133],
  rl: [362, 382, 381, 380, 374, 373, 390, 249, 263],
  nostrils: [[98, 97, 2, 326, 327, 294, 278, 344, 440, 275, 4, 45, 220, 115, 48, 64]]
};
export const EXPORT_PRESETS = [
  { name: 'Client delivery (full size)', fmt: 'jpg', q: 95, size: 0, sharp: 'screen', wm: false, meta: true },
  { name: 'Web and social (2048 px)', fmt: 'jpg', q: 85, size: 2048, sharp: 'screen', wm: true, meta: false },
  { name: 'Instagram (1080 px)', fmt: 'jpg', q: 90, size: 1080, sharp: 'screen', wm: true, meta: false },
  { name: 'Print (TIFF)', fmt: 'tif', q: 100, size: 0, sharp: 'glossy', wm: false, meta: true },
  { name: 'Album (4000 px)', fmt: 'jpg', q: 95, size: 4000, sharp: 'matte', wm: false, meta: true }
];
