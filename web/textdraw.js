export const SCREEN_W = 640;
export const SCREEN_H = 448;
export const LINE_PER_UNIT = 9;
export const FONT_PX_PER_UNIT = 11;
export const BASELINE = 0.92;
export const NATURAL_ASPECT = 0.45;
export const BOX_PAD = 2;

export const FONTS = [
  { id: 0, name: 'Gótica', family: 'Georgia, "Times New Roman", serif', weight: 700, style: 'italic', upper: false },
  { id: 1, name: 'Padrão', family: 'Arial, Helvetica, sans-serif', weight: 700, style: 'normal', upper: false },
  { id: 2, name: 'Maiúsculas', family: 'Arial, Helvetica, sans-serif', weight: 700, style: 'normal', upper: true, spacing: 0.06 },
  { id: 3, name: 'Título', family: '"Big Shoulders Display", Impact, sans-serif', weight: 800, style: 'normal', upper: false },
  { id: 4, name: 'Sprite', sprite: true },
  { id: 5, name: 'Modelo 3D', model: true },
];

export const ALIGN = { LEFT: 1, CENTER: 2, RIGHT: 3 };

export const SPRITES = [
  'LD_SPAC:white', 'LD_SPAC:black', 'LD_BEAT:chit', 'LD_POOL:ball', 'LD_BUM:blkdot', 'LD_DUAL:white', 'LD_OTB2:butnA',
  'LD_BEAT:cring', 'LD_BEAT:up', 'LD_BEAT:down', 'LD_BEAT:left', 'LD_BEAT:right', 'LD_DRV:tvcorn', 'LD_DRV:silboard',
  'hud:radar_burgerShot', 'hud:radar_police', 'hud:radar_hostpital', 'hud:radar_gangB', 'hud:radar_ammugun', 'hud:radar_cash',
];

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
  const lineH = Math.abs(td.letterH) * LINE_PER_UNIT;
  const fontPx = Math.max(0.5, Math.abs(td.letterH) * FONT_PX_PER_UNIT);
  const sx = td.letterH ? Math.abs(td.letterW / td.letterH) / NATURAL_ASPECT : 1;
  const lines = parseRuns(td.text, td.color, f.upper);
  ctx.font = fontCss(f, fontPx);
  const spacing = (f.spacing || 0) * fontPx;
  const widths = lines.map((runs) => runs.reduce((w, r) => w + (ctx.measureText(r.text).width + spacing * r.text.length) * sx, 0));
  const textWidth = Math.max(0, ...widths);
  const height = Math.max(1, lines.length) * lineH;
  let left;
  if (td.align === ALIGN.CENTER) left = td.x - textWidth / 2;
  else if (td.align === ALIGN.RIGHT) left = td.x - textWidth;
  else left = td.x;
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
    box = { x: bx0 - BOX_PAD, y: td.y - BOX_PAD, w: bx1 - bx0 + BOX_PAD * 2, h: height + BOX_PAD * 2 };
  }
  const textBox = { x: left, y: td.y, w: textWidth, h: height };
  return { kind: 'text', font: f, fontPx, lineH, sx, spacing, lines, widths, left, box, textBox };
}

export function bounds(ctx, td) {
  const l = layout(ctx, td);
  if (l.kind !== 'text') return l.box;
  const b = l.box || l.textBox;
  if (!b.w || !b.h) return { x: b.x - 4, y: b.y - 4, w: Math.max(8, b.w), h: Math.max(8, b.h) };
  return b;
}

function drawSprite(ctx, td, box) {
  const name = String(td.text).toLowerCase();
  ctx.fillStyle = rgba(td.color);
  const { x, y, w, h } = box;
  if (/ld_beat:chit|ld_pool:ball|ld_bum:blkdot|ld_beat:cring/.test(name)) {
    ctx.beginPath();
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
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
  ctx.fillRect(x, y, w, h);
  const known = /ld_spac:white|ld_spac:black|ld_dual:white|ld_otb2:butna|ld_drv:silboard/.test(name);
  if (!known) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,.25)';
    ctx.lineWidth = 1;
    for (let i = -h; i < w; i += 6) { ctx.beginPath(); ctx.moveTo(x + i, y + h); ctx.lineTo(x + i + h, y); ctx.stroke(); }
    ctx.fillStyle = 'rgba(0,0,0,.65)';
    ctx.font = '600 6px Arial, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(td.text, x + 2, y + 2, Math.max(4, w - 4));
    ctx.restore();
  }
}

function drawModel(ctx, td, box) {
  const { x, y, w, h } = box;
  ctx.fillStyle = rgba(td.bgColor);
  ctx.fillRect(x, y, w, h);
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2);
  const s = Math.min(w, h) / 2.6 / Math.max(0.2, td.zoom || 1);
  ctx.rotate(((td.rotZ || 0) * Math.PI) / 180);
  ctx.strokeStyle = 'rgba(255,255,255,.55)';
  ctx.lineWidth = Math.max(0.6, s * 0.06);
  ctx.beginPath();
  ctx.moveTo(-s, s * 0.25);
  ctx.lineTo(-s * 0.55, -s * 0.35);
  ctx.lineTo(s * 0.45, -s * 0.35);
  ctx.lineTo(s, s * 0.25);
  ctx.closePath();
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = 'rgba(255,255,255,.75)';
  ctx.font = `600 ${Math.max(4, Math.min(9, h / 6)).toFixed(1)}px Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillText(`modelo ${td.model}`, x + w / 2, y + h - 2, w - 4);
  ctx.textAlign = 'left';
}

export function draw(ctx, td, { hoverColor = null } = {}) {
  const l = layout(ctx, td);
  if (l.kind === 'sprite') return drawSprite(ctx, hoverColor ? { ...td, color: hoverColor } : td, l.box);
  if (l.kind === 'model') return drawModel(ctx, td, l.box);
  if (l.box) {
    ctx.fillStyle = rgba(td.boxColor);
    ctx.fillRect(l.box.x, l.box.y, l.box.w, l.box.h);
  }
  ctx.font = fontCss(l.font, l.fontPx);
  ctx.textBaseline = 'alphabetic';
  const pass = (dx, dy, colorOf) => {
    l.lines.forEach((runs, i) => {
      let cx = td.align === ALIGN.CENTER ? td.x - l.widths[i] / 2 : td.align === ALIGN.RIGHT ? td.x - l.widths[i] : td.x;
      const cy = td.y + i * l.lineH + l.lineH * BASELINE;
      for (const run of runs) {
        ctx.save();
        ctx.translate(cx + dx, cy + dy);
        ctx.scale(l.sx, 1);
        ctx.fillStyle = colorOf(run);
        if (l.spacing) {
          let px = 0;
          for (const ch of run.text) { ctx.fillText(ch, px, 0); px += ctx.measureText(ch).width + l.spacing; }
        } else ctx.fillText(run.text, 0, 0);
        ctx.restore();
        cx += (ctx.measureText(run.text).width + l.spacing * run.text.length) * l.sx;
      }
    });
  };
  const bg = rgba(td.bgColor);
  const o = Math.max(0, td.outline | 0);
  if (o > 0) {
    const d = o * 0.6;
    for (const [dx, dy] of [[-d, -d], [d, -d], [-d, d], [d, d], [0, -d], [0, d], [-d, 0], [d, 0]]) pass(dx, dy, () => bg);
  } else if ((td.shadow | 0) > 0) {
    const d = (td.shadow | 0) * 0.6;
    pass(d, d, () => bg);
  }
  pass(0, 0, (run) => (hoverColor ? rgba(hoverColor) : rgba(run.color)));
}

export function drawScene(ctx, list, { width, height, hover = null, hoverColor = null } = {}) {
  ctx.save();
  ctx.scale(width / SCREEN_W, height / SCREEN_H);
  for (const td of list) draw(ctx, td, { hoverColor: hover === td && hoverColor ? hoverColor : null });
  ctx.restore();
}

export function hitTest(ctx, list, x, y, filter = () => true) {
  for (let i = list.length - 1; i >= 0; i--) {
    const td = list[i];
    if (!filter(td)) continue;
    const b = bounds(ctx, td);
    if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return td;
  }
  return null;
}
