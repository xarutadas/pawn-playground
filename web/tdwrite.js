import { PROPS } from './tdparse.js';
import { newTextdraw } from './textdraw.js';

const FIELD_PROP = {
  letterW: 'LetterSize', letterH: 'LetterSize', textW: 'TextSize', textH: 'TextSize', align: 'Alignment', color: 'Color',
  box: 'UseBox', boxColor: 'BoxColor', shadow: 'SetShadow', outline: 'SetOutline', bgColor: 'BackgroundColor', font: 'Font',
  proportional: 'SetProportional', selectable: 'SetSelectable', model: 'SetPreviewModel', rotX: 'SetPreviewRot',
  rotY: 'SetPreviewRot', rotZ: 'SetPreviewRot', zoom: 'SetPreviewRot', vc1: 'SetPreviewVehCol', vc2: 'SetPreviewVehCol',
};
const BRITISH = { Color: 'Colour', BoxColor: 'BoxColour', BackgroundColor: 'BackgroundColour', SetPreviewVehCol: 'SetPreviewVehicleColours' };
const FONT_NAMES = ['TEXT_DRAW_FONT_0', 'TEXT_DRAW_FONT_1', 'TEXT_DRAW_FONT_2', 'TEXT_DRAW_FONT_3', 'TEXT_DRAW_FONT_SPRITE_DRAW', 'TEXT_DRAW_FONT_MODEL_PREVIEW'];
const ORDER = ['Font', 'LetterSize', 'TextSize', 'Alignment', 'Color', 'UseBox', 'BoxColor', 'SetShadow', 'SetOutline', 'BackgroundColor', 'SetProportional', 'SetSelectable', 'SetPreviewModel', 'SetPreviewRot', 'SetPreviewVehCol'];
export const EDITABLE = ['x', 'y', 'text', ...Object.keys(FIELD_PROP)];

const FIELD_TYPE = {
  x: 'float', y: 'float', text: 'string', letterW: 'float', letterH: 'float', textW: 'float', textH: 'float', align: 'align',
  color: 'color', box: 'bool', boxColor: 'color', shadow: 'int', outline: 'int', bgColor: 'color', font: 'font',
  proportional: 'bool', selectable: 'bool', model: 'int', rotX: 'float', rotY: 'float', rotZ: 'float', zoom: 'float', vc1: 'int', vc2: 'int',
};

export function escapeString(s) {
  return '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n') + '"';
}

export function detectStyle(src, td = null) {
  const sample = td ? td.calls.map((c) => c.args.map((a) => a.text).join(',')).join(',') + ',' + (td.create.x?.text || '') : src.slice(0, 200000);
  const floats = [...sample.matchAll(/-?\d+\.(\d+)/g)].map((m) => m[1].length);
  const decimals = floats.length ? mode(floats) : /\d+\.\d{6}\b/.test(src.slice(0, 200000)) ? 6 : 1;
  const area = td ? td.calls.map((c) => c.name).join(' ') : src.slice(0, 400000);
  const fileArea = src.slice(0, 400000);
  return {
    decimals,
    british: /TextDraw\w*Colour/.test(area) || (!/TextDraw\w*Color\b/.test(area) && /TextDraw\w*Colour/.test(fileArea)),
    hex: td ? td.calls.some((c) => PROPS[c.prop].type === 'color' && /0x/i.test(c.args[0]?.text || '')) || !td.calls.some((c) => PROPS[c.prop].type === 'color') : true,
    constants: /TEXT_DRAW_(FONT|ALIGN)_/.test(td ? area + sample : fileArea),
    bools: /\b(true|false)\b/.test(sample) || (!td && /TextDraw\w*\(.*\b(true|false)\)/.test(fileArea)),
  };
}

function mode(list) {
  const count = new Map();
  for (const v of list) count.set(v, (count.get(v) || 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

function formatFloat(v, decimals) {
  const s = Number(v).toFixed(decimals);
  return /^-0\.?0*$/.test(s) ? s.slice(1) : s;
}

export function formatValue(field, value, original, style) {
  const type = FIELD_TYPE[field];
  const orig = original?.trim() || '';
  if (type === 'string') return escapeString(value);
  if (type === 'float') {
    const d = /\.(\d+)/.exec(orig)?.[1].length ?? (orig && /^-?\d+$/.test(orig) ? 0 : style.decimals);
    return d === 0 ? (Number.isInteger(value) ? String(value) : formatFloat(value, style.decimals)) : formatFloat(value, d);
  }
  if (type === 'color') {
    const hex = orig ? /0x/i.test(orig) : style.hex;
    if (hex) return '0x' + (value >>> 0).toString(16).toUpperCase().padStart(8, '0');
    return String(value | 0);
  }
  if (type === 'bool') {
    const words = orig ? /^(true|false)$/.test(orig) : style.bools;
    return words ? (value ? 'true' : 'false') : value ? '1' : '0';
  }
  if (type === 'font') {
    const named = orig ? /^TEXT_DRAW_FONT/.test(orig) : style.constants;
    return named && FONT_NAMES[value] ? FONT_NAMES[value] : String(value | 0);
  }
  if (type === 'align') {
    const named = orig ? /^TEXT_DRAW_ALIGN/.test(orig) : style.constants;
    if (!named) return String(value | 0);
    const centre = /CENTRE/.test(orig);
    return ['TEXT_DRAW_ALIGN_LEFT', 'TEXT_DRAW_ALIGN_LEFT', centre ? 'TEXT_DRAW_ALIGN_CENTRE' : 'TEXT_DRAW_ALIGN_CENTER', 'TEXT_DRAW_ALIGN_RIGHT'][value] || String(value | 0);
  }
  return String(Math.round(value) | 0);
}

const same = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 1e-6 : a === b);

function propName(prop, td, style) {
  const base = style.british && BRITISH[prop] ? BRITISH[prop] : prop;
  return (td.kind === 'player' ? 'PlayerTextDraw' : 'TextDraw') + base;
}

function handleArgs(td) {
  return td.kind === 'player' ? `${td.playerid.trim()}, ${td.handleText.trim()}` : td.handleText.trim();
}

function callLine(td, prop, values, style) {
  const fields = PROPS[prop].fields;
  const args = fields.map((f) => formatValue(f, values[f], '', style));
  return `${td.indent}${propName(prop, td, style)}(${handleArgs(td)}, ${args.join(', ')});`;
}

export function diffTextdraw(td, next, style) {
  const edits = [];
  const skipped = [];
  const missing = new Set();
  for (const field of EDITABLE) {
    if (same(td.values[field], next[field])) continue;
    const src = td.src[field];
    if (td.dynamic.has(field)) {
      skipped.push({ field, line: src?.call?.line || td.line, expr: src?.arg.text });
      continue;
    }
    if (src) {
      edits.push({ file: td.file, s: src.arg.s, e: src.arg.e, text: formatValue(field, next[field], src.arg.text, style) });
    } else {
      missing.add(FIELD_PROP[field]);
    }
  }
  if (missing.size) {
    const lines = ORDER.filter((p) => missing.has(p)).map((p) => callLine(td, p, next, style));
    edits.push({ file: td.file, s: td.blockEnd, e: td.blockEnd, text: '\n' + lines.join('\n') });
  }
  return { edits, skipped };
}

export function createBlock(td, values, style) {
  const create = td.kind === 'player'
    ? `${td.indent}${td.handleText.trim()} = CreatePlayerTextDraw(${td.playerid.trim()}, ${formatValue('x', values.x, '', style)}, ${formatValue('y', values.y, '', style)}, ${escapeString(values.text)});`
    : `${td.indent}${td.handleText.trim()} = TextDrawCreate(${formatValue('x', values.x, '', style)}, ${formatValue('y', values.y, '', style)}, ${escapeString(values.text)});`;
  const defaults = newTextdraw();
  const props = ORDER.filter((p) => {
    if (p === 'LetterSize') return values.font < 4;
    if (p === 'Font' || p === 'Alignment' || p === 'Color' || p === 'SetShadow' || p === 'SetOutline' || p === 'BackgroundColor' || p === 'SetProportional') return true;
    if (p === 'TextSize') return values.box || values.selectable || values.font >= 4 || values.textW !== defaults.textW;
    if (p === 'UseBox' || p === 'BoxColor') return values.box;
    if (p === 'SetSelectable') return values.selectable;
    if (p === 'SetPreviewModel' || p === 'SetPreviewRot' || p === 'SetPreviewVehCol') return values.font === 5;
    return false;
  });
  return [create, ...props.map((p) => callLine(td, p, values, style))].join('\n');
}

export function nextHandle(group, extra = 0) {
  if (group.indexed === false) return null;
  const last = group.tds[group.tds.length - 1];
  const m = /^(.*\[)\s*(\d+)\s*(\]\s*)$/.exec(last.handleText.trim());
  if (!m) return null;
  let max = -1;
  for (const td of group.tds) {
    const k = /\[\s*(\d+)\s*\]\s*$/.exec(td.handleText.trim());
    if (k) max = Math.max(max, +k[1]);
  }
  const index = max + 1 + extra;
  return { handleText: `${m[1]}${index}${m[3]}`, index };
}

export function findDeclaration(src, base) {
  const re = new RegExp(`\\b(?:new|static)\\s+(?:(?:Text|PlayerText)\\s*:\\s*)?${base.replace(/[@$]/g, '\\$&')}\\s*((?:\\[[^\\]]*\\]\\s*)+)`, 'g');
  const m = re.exec(src);
  if (!m) return null;
  const dimsStart = m.index + m[0].length - m[1].length;
  const dims = [...m[1].matchAll(/\[([^\]]*)\]/g)].map((d) => ({ text: d[1], s: dimsStart + d.index + 1, e: dimsStart + d.index + 1 + d[1].length }));
  return { s: m.index, dims };
}

export function deleteRange(src, td) {
  const s = src.lastIndexOf('\n', td.start - 1) + 1;
  let e = src.indexOf('\n', td.blockEnd);
  e = e < 0 ? src.length : e + 1;
  return { s, e };
}

export function applyEdits(src, edits) {
  let out = src;
  for (const ed of [...edits].sort((a, b) => b.s - a.s || b.e - a.e)) out = out.slice(0, ed.s) + ed.text + out.slice(ed.e);
  return out;
}

export function hunks(src, edits, context = 1) {
  const lines = src.split('\n');
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  const lineAt = (off) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= off) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  const sorted = [...edits].sort((a, b) => a.s - b.s);
  const groups = [];
  for (const ed of sorted) {
    const a = Math.max(0, lineAt(ed.s) - context);
    const b = Math.min(lines.length - 1, lineAt(Math.max(ed.s, ed.e - 1)) + context);
    const g = groups[groups.length - 1];
    if (g && a <= g.b + 1) { g.b = Math.max(g.b, b); g.edits.push(ed); } else groups.push({ a, b, edits: [ed] });
  }
  return groups.map((g) => {
    const s = starts[g.a];
    const e = g.b + 1 < starts.length ? starts[g.b + 1] - 1 : src.length;
    const before = src.slice(s, e);
    const local = g.edits.map((ed) => ({ ...ed, s: ed.s - s, e: ed.e - s }));
    const after = applyEdits(before, local);
    const b = before.split('\n');
    const n = after.split('\n');
    let head = 0;
    while (head < b.length && head < n.length && b[head] === n[head]) head++;
    let tail = 0;
    while (tail < b.length - head && tail < n.length - head && b[b.length - 1 - tail] === n[n.length - 1 - tail]) tail++;
    const lines = [
      ...b.slice(0, head).map((text) => ({ t: ' ', text })),
      ...b.slice(head, b.length - tail).map((text) => ({ t: '-', text })),
      ...n.slice(head, n.length - tail).map((text) => ({ t: '+', text })),
      ...b.slice(b.length - tail).map((text) => ({ t: ' ', text })),
    ];
    return { line: g.a + 1, lines };
  });
}
