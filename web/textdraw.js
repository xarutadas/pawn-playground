import { modelPreview, onModels } from './model3d.js';

export const SCREEN_W = 640;
export const SCREEN_H = 448;
export const LINE_PER_UNIT = 9;
export const CAP_PER_UNIT = 5;
export const BASELINE_PER_UNIT = 7.7;
export const WIDTH_PER_UNIT = 28;
export const GAP_PER_UNIT = 2.5;
export const SPACE_EXTRA = 0.13;
export const BOX_PAD = 2;

export const FONTS = [
  { id: 0, name: 'Gótica', family: 'Georgia, "Times New Roman", serif', weight: 700, style: 'italic', upper: false, cap: 0.69 },
  { id: 1, name: 'Padrão', family: 'Jost, "Century Gothic", Futura, Arial, sans-serif', weight: 700, style: 'normal', upper: false, cap: 0.7 },
  { id: 2, name: 'Maiúsculas', family: 'Jost, "Century Gothic", Futura, Arial, sans-serif', weight: 700, style: 'normal', upper: true, cap: 0.7 },
  { id: 3, name: 'Título', family: '"Big Shoulders Display", Impact, sans-serif', weight: 800, style: 'normal', upper: false, cap: 0.75 },
  { id: 4, name: 'Sprite', sprite: true },
  { id: 5, name: 'Modelo 3D', model: true },
];

export const ALIGN = { LEFT: 1, CENTER: 2, RIGHT: 3 };

export const SPRITES = [
  'LD_SPAC:white', 'LD_SPAC:black', 'LD_BEAT:chit', 'LD_POOL:ball', 'LD_BUM:blkdot', 'LD_POKE:cd1d', 'PARTICLE:lamp_shad_64', 'LD_DUAL:white', 'LD_OTB2:butnA',
  'LD_BEAT:cring', 'LD_BEAT:up', 'LD_BEAT:down', 'LD_BEAT:left', 'LD_BEAT:right', 'LD_DRV:tvcorn', 'LD_DRV:silboard',
  'hud:radar_burgerShot', 'hud:radar_police', 'hud:radar_hostpital', 'hud:radar_gangB', 'hud:radar_ammugun', 'hud:radar_cash',
];

const sprites = { index: null, loading: null, images: new Map(), tinted: new Map(), listeners: new Set() };
const canLoad = typeof Image !== 'undefined' && typeof fetch !== 'undefined' && typeof document !== 'undefined';

export function onSprites(fn) {
  sprites.listeners.add(fn);
}

const notify = () => sprites.listeners.forEach((fn) => fn());
onModels(notify);

function loadIndex() {
  if (!canLoad || sprites.loading) return;
  sprites.loading = fetch(new URL('./sprites/index.json', import.meta.url))
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}))
    .then((index) => { sprites.index = index; notify(); });
}

export function spriteNames() {
  loadIndex();
  if (!sprites.index) return SPRITES;
  const all = [];
  for (const [lib, names] of Object.entries(sprites.index)) for (const n of Object.keys(names)) all.push(`${lib}:${n}`);
  return all;
}

export function spriteCatalog() {
  loadIndex();
  return sprites.index;
}

export function spriteUrl(name) {
  const [lib, tex] = String(name).toLowerCase().split(':');
  return new URL(`./sprites/${lib}/${tex}.png`, import.meta.url).href;
}

function spriteImage(name) {
  loadIndex();
  const [lib, tex] = name.split(':');
  if (!sprites.index?.[lib]?.[tex]) return null;
  let img = sprites.images.get(name);
  if (!img) {
    img = new Image();
    img.onload = notify;
    img.src = new URL(`./sprites/${lib}/${tex}.png`, import.meta.url).href;
    sprites.images.set(name, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

function tinted(name, img, color) {
  const key = `${name}|${color >>> 0}`;
  let c = sprites.tinted.get(key);
  if (c) return c;
  c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0);
  const data = x.getImageData(0, 0, c.width, c.height);
  const k = [(color >>> 24) & 255, (color >>> 16) & 255, (color >>> 8) & 255, color & 255].map((v) => v / 255);
  const d = data.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] *= k[0];
    d[i + 1] *= k[1];
    d[i + 2] *= k[2];
    d[i + 3] *= k[3];
  }
  x.putImageData(data, 0, 0);
  if (sprites.tinted.size > 400) sprites.tinted.clear();
  sprites.tinted.set(key, c);
  return c;
}

export function newTextdraw(overrides = {}) {
  return {
    x: 320, y: 200, text: 'Texto', font: 1, letterW: 0.48, letterH: 1.12, textW: 1280, textH: 1280,
    align: 1, color: 0xe1e1e1ff, box: false, boxColor: 0x80808080, shadow: 2, outline: 0, bgColor: 0x000000ff,
    proportional: true, selectable: false, model: 0, rotX: 0, rotY: 0, rotZ: 0, zoom: 1, vc1: -1, vc2: -1,
    ...overrides,
  };
}

export function rgba(color) {
  const c = color >>> 0;
  return `rgba(${(c >>> 24) & 255},${(c >>> 16) & 255},${(c >>> 8) & 255},${((c & 255) / 255).toFixed(3)})`;
}

export const hex8 = (color) => '0x' + (color >>> 0).toString(16).toUpperCase().padStart(8, '0');

const TILDE = { r: 0xb4191dff, g: 0x36682cff, b: 0x32376fff, y: 0xe2c063ff, p: 0xa84bc7ff, w: 0xe1e1e1ff, s: 0xe1e1e1ff, l: 0x000000ff };
const ARROWS = { u: '▲', d: '▼', '<': '◀', '>': '▶' };

function lighten(color, steps) {
  if (!steps) return color;
  const ch = (shift) => Math.min(255, Math.round(((color >>> shift) & 255) * (1 + 0.5 * steps)));
  return ((ch(24) << 24) | (ch(16) << 16) | (ch(8) << 8) | (color & 255)) >>> 0;
}

export function parseRuns(text, baseColor, upper) {
  const lines = [[]];
  let color = baseColor >>> 0;
  let light = 0;
  const push = (str) => {
    if (!str) return;
    const s = (upper ? str.toUpperCase() : str).replace(/_/g, ' ');
    lines.at(-1).push({ text: s, color: lighten(color, light) });
  };
  const re = /~([a-zA-Z<>])~|~k~~[^~]+~/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index));
    last = re.lastIndex;
    if (!m[1]) { push('[TECLA]'); continue; }
    const code = m[1].toLowerCase();
    if (code === 'n') lines.push([]);
    else if (code === 'h') light++;
    else if (TILDE[code] !== undefined) { color = (TILDE[code] & 0xffffff00 | (baseColor & 255)) >>> 0; light = 0; }
    else if (ARROWS[m[1]]) push(ARROWS[m[1]]);
  }
  push(text.slice(last));
  return lines;
}

const fontOf = (td) => FONTS[td.font] || FONTS[1];

function fontCss(f, px) {
  return `${f.style} ${f.weight} ${px.toFixed(2)}px ${f.family}`;
}

export function layout(ctx, td) {
  const f = fontOf(td);
  if (f.sprite || f.model) {
    const w = td.textW;
    const h = td.textH;
    return { kind: f.sprite ? 'sprite' : 'model', box: { x: Math.min(td.x, td.x + w), y: Math.min(td.y, td.y + h), w: Math.abs(w), h: Math.abs(h) } };
  }
  const lw = Math.abs(td.letterW);
  const lh = Math.abs(td.letterH);
  const flipX = td.letterW < 0 ? -1 : 1;
  const flipY = td.letterH < 0 ? -1 : 1;
  const lineH = lh * LINE_PER_UNIT;
  const fontPx = Math.max(0.5, (lh * CAP_PER_UNIT) / f.cap);
  const sx = (WIDTH_PER_UNIT * lw) / fontPx;
  const gap = GAP_PER_UNIT * lw;
  const lines = parseRuns(td.text, td.color, f.upper);
  ctx.font = fontCss(f, fontPx);
  const advance = (ch) => (ctx.measureText(ch).width + (ch === ' ' ? SPACE_EXTRA * fontPx : 0)) * sx + gap;
  for (const runs of lines) for (const r of runs) r.adv = [...r.text].map(advance);
  const widths = lines.map((runs) => Math.max(0, runs.reduce((w, r) => w + r.adv.reduce((a, x) => a + x, 0), 0) - gap));
  const textWidth = Math.max(0, ...widths);
  const height = Math.max(1, lines.length) * lineH;
  let left;
  if (td.align === ALIGN.CENTER) left = td.x - textWidth / 2;
  else if (td.align === ALIGN.RIGHT) left = td.x - textWidth;
  else left = td.x;
  const top = flipY < 0 ? td.y - height : td.y;
  let box = null;
  if (td.box) {
    let bx0;
    let bx1;
    if (td.align === ALIGN.CENTER) {
      const w = td.textH > 0 && td.textH < 1280 ? td.textH : textWidth;
      bx0 = td.x - w / 2;
      bx1 = td.x + w / 2;
    } else if (td.align === ALIGN.RIGHT) {
      bx0 = td.textW < td.x ? td.textW : td.x - textWidth;
      bx1 = td.x;
    } else {
      bx0 = td.x;
      bx1 = td.textW > td.x ? Math.min(td.textW, SCREEN_W * 2) : td.x + textWidth;
    }
    box = { x: bx0 - BOX_PAD, y: top - BOX_PAD, w: bx1 - bx0 + BOX_PAD * 2, h: height + BOX_PAD * 2 };
  }
  const textBox = { x: left, y: top, w: textWidth, h: height };
  return { kind: 'text', font: f, fontPx, lineH, sx, gap, flipX, flipY, lines, widths, left, box, textBox };
}

export function bounds(ctx, td) {
  const l = layout(ctx, td);
  if (l.kind !== 'text') return l.box;
  const b = l.box || l.textBox;
  if (!b.w || !b.h) return { x: b.x - 4, y: b.y - 4, w: Math.max(8, b.w), h: Math.max(8, b.h) };
  return b;
}

function mipFor(c, px) {
  c.mips ||= [c];
  let level = c.mips[0];
  for (let i = 1; level.width / 2 >= px && level.width > 1 && level.height > 1; i++) {
    if (!c.mips[i]) {
      const prev = c.mips[i - 1];
      const m = document.createElement('canvas');
      m.width = Math.max(1, prev.width >> 1);
      m.height = Math.max(1, prev.height >> 1);
      m.getContext('2d').drawImage(prev, 0, 0, m.width, m.height);
      c.mips[i] = m;
    }
    level = c.mips[i];
  }
  return level;
}

function drawSprite(ctx, td, box) {
  const name = String(td.text).toLowerCase();
  ctx.fillStyle = rgba(td.color);
  const { x, y, w, h } = box;
  const img = spriteImage(name);
  if (img) {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale(td.textW < 0 ? -1 : 1, td.textH < 0 ? -1 : 1);
    const m = ctx.getTransform();
    const px = Math.max(w * Math.hypot(m.a, m.b), h * Math.hypot(m.c, m.d));
    ctx.drawImage(mipFor(tinted(name, img, td.color), px), -w / 2, -h / 2, w, h);
    ctx.restore();
    return;
  }
  if (/ld_beat:chit|ld_pool:ball|ld_beat:cring/.test(name)) {
    ctx.beginPath();
    const k = name === 'ld_beat:chit' ? 0.35 : 0.5;
    ctx.ellipse(x + w / 2, y + h / 2, w * k, h * k, 0, 0, Math.PI * 2);
    if (name.includes('cring')) { ctx.lineWidth = Math.max(1, Math.min(w, h) * 0.12); ctx.strokeStyle = rgba(td.color); ctx.stroke(); } else ctx.fill();
    return;
  }
  if (/ld_beat:(up|down|left|right)/.test(name)) {
    const dir = name.split(':')[1];
    ctx.beginPath();
    const pts = { up: [[0.5, 0], [1, 1], [0, 1]], down: [[0, 0], [1, 0], [0.5, 1]], left: [[1, 0], [1, 1], [0, 0.5]], right: [[0, 0], [1, 0.5], [0, 1]] }[dir];
    pts.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * w, y + py * h) : ctx.moveTo(x + px * w, y + py * h)));
    ctx.fill();
    return;
  }
  if (name.startsWith('particle:lamp_shad')) {
    const c = td.color >>> 0;
    const a = (c & 255) / 255;
    const base = `${(c >>> 24) & 255},${(c >>> 16) & 255},${(c >>> 8) & 255}`;
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.scale((td.textW < 0 ? -1 : 1) * (w / 2 || 1), (td.textH < 0 ? -1 : 1) * (h || 1));
    const g = ctx.createRadialGradient(0, 0.5, 0, 0, 0.5, 1);
    [[0, 0.75], [0.45, 0.7], [0.75, 0.33], [1, 0]].forEach(([t, k]) => g.addColorStop(t, `rgba(${base},${(a * k).toFixed(3)})`));
    ctx.fillStyle = g;
    ctx.fillRect(-1, -0.5, 2, 1);
    ctx.restore();
    return;
  }
  if (/^ld_poke:cd/.test(name) && name !== 'ld_poke:cdback') {
    const rx = w * 0.08;
    const ry = h * 0.08;
    ctx.beginPath();
    ctx.moveTo(x + rx, y);
    ctx.lineTo(x + w - rx, y);
    ctx.ellipse(x + w - rx, y + ry, rx, ry, 0, -Math.PI / 2, 0);
    ctx.lineTo(x + w, y + h - ry);
    ctx.ellipse(x + w - rx, y + h - ry, rx, ry, 0, 0, Math.PI / 2);
    ctx.lineTo(x + rx, y + h);
    ctx.ellipse(x + rx, y + h - ry, rx, ry, 0, Math.PI / 2, Math.PI);
    ctx.lineTo(x, y + ry);
    ctx.ellipse(x + rx, y + ry, rx, ry, 0, Math.PI, Math.PI * 1.5);
    ctx.fill();
    return;
  }
  if (name === 'ld_spac:black') ctx.fillStyle = `rgba(0,0,0,${((td.color & 255) / 255).toFixed(3)})`;
  if (name === 'ld_drv:tvcorn') {
    ctx.beginPath();
    ctx.moveTo(x, y + h);
    ctx.lineTo(x, y + h * 0.4);
    ctx.quadraticCurveTo(x, y, x + w * 0.6, y);
    ctx.lineTo(x + w, y);
    ctx.lineTo(x + w, y + h);
    ctx.fill();
    return;
  }
  const known = /ld_spac:white|ld_spac:black|ld_bum:blkdot|ld_dual:white|ld_otb2:butna|ld_drv:silboard/.test(name);
  if (known) {
    ctx.fillRect(x, y, w, h);
    return;
  }
  const c = td.color >>> 0;
  const dim = (shift) => Math.round(((c >>> shift) & 255) * 0.3);
  const a = ((c & 255) / 255).toFixed(3);
  ctx.save();
  ctx.fillStyle = `rgba(${dim(24)},${dim(16)},${dim(8)},${a})`;
  ctx.fillRect(x, y, w, h);
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.strokeStyle = `rgba(255,255,255,${(0.1 * a).toFixed(3)})`;
  ctx.lineWidth = 0.6;
  for (let i = -h; i < w; i += 5) { ctx.beginPath(); ctx.moveTo(x + i, y + h); ctx.lineTo(x + i + h, y); ctx.stroke(); }
  ctx.fillStyle = `rgba(255,255,255,${(0.55 * a).toFixed(3)})`;
  ctx.font = '600 5px Arial, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(td.text, x + 2, y + 2, Math.max(4, w - 4));
  ctx.restore();
}

function drawModel(ctx, td, box) {
  const { x, y, w, h } = box;
  ctx.fillStyle = rgba(td.bgColor);
  ctx.fillRect(x, y, w, h);
  const id = td.model | 0;
  if (id === 19300) return;
  const m = ctx.getTransform();
  const shot = modelPreview(td, Math.max(w * Math.hypot(m.a, m.b), h * Math.hypot(m.c, m.d)));
  if (shot) {
    ctx.drawImage(shot, x, y, w, h);
    return;
  }
  const s = Math.min(w, h) / 2 / Math.max(0.3, td.zoom || 1);
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(((td.rotZ || 0) * Math.PI) / 180);
  ctx.strokeStyle = 'rgba(255,255,255,.28)';
  ctx.fillStyle = 'rgba(255,255,255,.12)';
  ctx.lineWidth = Math.max(0.4, s * 0.05);
  ctx.beginPath();
  if (id >= 0 && id <= 311) {
    ctx.arc(0, -s * 0.62, s * 0.16, 0, Math.PI * 2);
    ctx.moveTo(-s * 0.26, -s * 0.38);
    ctx.lineTo(s * 0.26, -s * 0.38);
    ctx.lineTo(s * 0.2, s * 0.85);
    ctx.lineTo(-s * 0.2, s * 0.85);
    ctx.closePath();
  } else if (id >= 400 && id <= 611) {
    ctx.moveTo(-s * 0.8, s * 0.2);
    ctx.lineTo(-s * 0.45, -s * 0.25);
    ctx.lineTo(s * 0.35, -s * 0.25);
    ctx.lineTo(s * 0.8, s * 0.2);
    ctx.closePath();
  } else {
    ctx.rect(-s * 0.35, -s * 0.35, s * 0.7, s * 0.7);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,.4)';
  ctx.font = `600 ${Math.max(3, Math.min(5, h / 7)).toFixed(1)}px Arial, sans-serif`;
  ctx.textBaseline = 'top';
  ctx.fillText(String(id), x + 1.5, y + 1.5, w - 3);
}

export function draw(ctx, td, { hoverColor = null, phase = null } = {}) {
  const l = layout(ctx, td);
  if (phase === 'text' && l.kind !== 'text') return;
  if (l.kind === 'sprite') return drawSprite(ctx, hoverColor ? { ...td, color: hoverColor } : td, l.box);
  if (l.kind === 'model') return drawModel(ctx, td, l.box);
  if (l.box && phase !== 'text') {
    ctx.fillStyle = rgba(td.boxColor);
    ctx.fillRect(l.box.x, l.box.y, l.box.w, l.box.h);
  }
  if (phase === 'back') return;
  ctx.font = fontCss(l.font, l.fontPx);
  ctx.textBaseline = 'alphabetic';
  const lh = Math.abs(td.letterH);
  const pass = (dx, dy, colorOf) => {
    l.lines.forEach((runs, i) => {
      const w = l.widths[i];
      const x0 = td.align === ALIGN.CENTER ? td.x - w / 2 : td.align === ALIGN.RIGHT ? td.x - w : td.x;
      const by = td.y + l.flipY * (i * l.lineH + lh * BASELINE_PER_UNIT);
      let cx = 0;
      for (const run of runs) {
        ctx.fillStyle = colorOf(run);
        [...run.text].forEach((ch, k) => {
          const gx = l.flipX < 0 ? x0 + w - cx : x0 + cx;
          ctx.save();
          ctx.translate(gx + dx, by + dy);
          ctx.scale(l.sx * l.flipX, l.flipY);
          ctx.fillText(ch, 0, 0);
          ctx.restore();
          cx += run.adv[k];
        });
      }
    });
  };
  const bg = rgba(td.bgColor);
  const o = Math.max(0, td.outline | 0);
  if (o > 0) {
    const d = o * 0.5;
    for (const [dx, dy] of [[-d, -d], [d, -d], [-d, d], [d, d], [0, -d], [0, d], [-d, 0], [d, 0]]) pass(dx, dy, () => bg);
  } else if ((td.shadow | 0) > 0) {
    const d = (td.shadow | 0) * 0.5;
    pass(d, d, () => bg);
  }
  pass(0, 0, (run) => (hoverColor ? rgba(hoverColor) : rgba(run.color)));
}

export function drawList(ctx, list, hoverColorOf = () => null) {
  for (const phase of ['back', 'text']) for (const td of list) draw(ctx, td, { hoverColor: hoverColorOf(td), phase });
}

export function drawScene(ctx, list, { width, height, hover = null, hoverColor = null } = {}) {
  ctx.save();
  ctx.scale(width / SCREEN_W, height / SCREEN_H);
  drawList(ctx, list, (td) => (hover === td && hoverColor ? hoverColor : null));
  ctx.restore();
}

export function hitTest(ctx, list, x, y, filter = () => true) {
  const inside = (b) => b && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
  for (let i = list.length - 1; i >= 0; i--) {
    const td = list[i];
    if (!filter(td)) continue;
    const l = layout(ctx, td);
    if (l.kind === 'text' && l.textBox.w > 0 && inside(l.textBox)) return td;
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const td = list[i];
    if (filter(td) && inside(bounds(ctx, td))) return td;
  }
  return null;
}
