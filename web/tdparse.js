import { newTextdraw } from './textdraw.js';

export const PROPS = {
  LetterSize: { fields: ['letterW', 'letterH'], type: 'float' },
  TextSize: { fields: ['textW', 'textH'], type: 'float' },
  Alignment: { fields: ['align'], type: 'align' },
  Color: { fields: ['color'], type: 'color' },
  Colour: { fields: ['color'], type: 'color' },
  UseBox: { fields: ['box'], type: 'bool' },
  BoxColor: { fields: ['boxColor'], type: 'color' },
  BoxColour: { fields: ['boxColor'], type: 'color' },
  SetShadow: { fields: ['shadow'], type: 'int' },
  SetOutline: { fields: ['outline'], type: 'int' },
  BackgroundColor: { fields: ['bgColor'], type: 'color' },
  BackgroundColour: { fields: ['bgColor'], type: 'color' },
  Font: { fields: ['font'], type: 'font' },
  SetProportional: { fields: ['proportional'], type: 'bool' },
  SetSelectable: { fields: ['selectable'], type: 'bool' },
  SetPreviewModel: { fields: ['model'], type: 'int' },
  SetPreviewRot: { fields: ['rotX', 'rotY', 'rotZ', 'zoom'], type: 'float' },
  SetPreviewVehCol: { fields: ['vc1', 'vc2'], type: 'int' },
  SetPreviewVehicleColours: { fields: ['vc1', 'vc2'], type: 'int' },
};

export const CONSTANTS = {
  TEXT_DRAW_FONT_0: 0, TEXT_DRAW_FONT_1: 1, TEXT_DRAW_FONT_2: 2, TEXT_DRAW_FONT_3: 3,
  TEXT_DRAW_FONT_SPRITE_DRAW: 4, TEXT_DRAW_FONT_MODEL_PREVIEW: 5,
  TEXT_DRAW_ALIGN_LEFT: 1, TEXT_DRAW_ALIGN_CENTER: 2, TEXT_DRAW_ALIGN_CENTRE: 2, TEXT_DRAW_ALIGN_RIGHT: 3,
  true: 1, false: 0,
};

const TWO_CHAR = new Set(['==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '|=', '&=', '^=', '++', '--', '&&', '||', '<<', '>>', '::']);

export function tokenize(src) {
  const toks = [];
  const n = src.length;
  let i = 0;
  let lineStart = true;
  while (i < n) {
    const c = src[i];
    if (c === '\n') { lineStart = true; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === '#' && lineStart) {
      let e = i;
      while (e < n && !(src[e] === '\n' && src[e - 1] !== '\\')) e++;
      toks.push({ t: 'dir', v: src.slice(i, e), s: i, e });
      i = e;
      continue;
    }
    lineStart = false;
    if (c === '"' || ((c === '!' || c === '\\') && src[i + 1] === '"')) {
      let e = c === '"' ? i + 1 : i + 2;
      while (e < n && src[e] !== '"' && src[e] !== '\n') e += src[e] === '\\' ? 2 : 1;
      e = Math.min(n, e + 1);
      toks.push({ t: 'str', v: src.slice(i, e), s: i, e });
      i = e;
      continue;
    }
    if (c === "'") {
      let e = i + 1;
      while (e < n && src[e] !== "'" && src[e] !== '\n') e += src[e] === '\\' ? 2 : 1;
      e = Math.min(n, e + 1);
      toks.push({ t: 'chr', v: src.slice(i, e), s: i, e });
      i = e;
      continue;
    }
    if ((c >= '0' && c <= '9') || (c === '.' && src[i + 1] >= '0' && src[i + 1] <= '9')) {
      const m = /^(0x[0-9a-fA-F_]+|0b[01_]+|[0-9][0-9_]*(\.[0-9_]*)?([eE][-+]?[0-9]+)?|\.[0-9]+)/.exec(src.slice(i, i + 64));
      const e = i + m[0].length;
      toks.push({ t: 'num', v: m[0], s: i, e });
      i = e;
      continue;
    }
    if (/[A-Za-z_@]/.test(c)) {
      let e = i + 1;
      while (e < n && /[\w@]/.test(src[e])) e++;
      toks.push({ t: 'id', v: src.slice(i, e), s: i, e });
      i = e;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (TWO_CHAR.has(two)) { toks.push({ t: 'p', v: two, s: i, e: i + 2 }); i += 2; continue; }
    toks.push({ t: 'p', v: c, s: i, e: i + 1 });
    i++;
  }
  return toks;
}

export function unescapeString(lit) {
  let body = lit.replace(/^[!\\]?"/, '').replace(/"$/, '');
  return body.replace(/\\(x[0-9a-fA-F]+;?|\d+;?|.)/g, (all, esc) => {
    if (esc[0] === 'x') return String.fromCharCode(parseInt(esc.slice(1).replace(';', ''), 16));
    if (/^\d/.test(esc)) return String.fromCharCode(parseInt(esc.replace(';', ''), 10));
    return { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v', '0': '\0' }[esc] ?? esc;
  });
}

export function evalExpr(text, defines = {}, depth = 0) {
  let t = String(text).trim();
  if (!t || depth > 8) return null;
  while (/^\(.*\)$/.test(t) && balanced(t.slice(1, -1))) t = t.slice(1, -1).trim();
  t = t.replace(/^_:/, '').replace(/^(Float|bool|Text|PlayerText|TEXT_DRAW_\w+):/, '');
  if (/^[-+]?\s*\d[\d_]*$/.test(t)) return parseInt(t.replace(/[\s_]/g, ''), 10);
  if (/^[-+]?\s*(\d[\d_]*\.\d*|\.\d+)([eE][-+]?\d+)?$/.test(t) || /^[-+]?\s*\d+[eE][-+]?\d+$/.test(t)) return parseFloat(t.replace(/[\s_]/g, ''));
  if (/^[-+]?\s*0x[0-9a-fA-F_]+$/.test(t)) {
    const neg = t.startsWith('-');
    const v = parseInt(t.replace(/[-+\s_]|0x/g, ''), 16) >>> 0;
    return neg ? -v | 0 : v;
  }
  if (/^0b[01_]+$/.test(t)) return parseInt(t.slice(2).replace(/_/g, ''), 2);
  if (/^'(\\.|[^'\\])'$/.test(t)) return unescapeString('"' + t.slice(1, -1) + '"').charCodeAt(0);
  if (/^[!\\]?".*"$/.test(t)) return unescapeString(t);
  if (Object.hasOwn(CONSTANTS, t)) return CONSTANTS[t];
  if (Object.hasOwn(defines, t)) return evalExpr(defines[t], defines, depth + 1);
  if (/^-\s*\w+$/.test(t)) {
    const v = evalExpr(t.slice(1), defines, depth + 1);
    return typeof v === 'number' ? -v : null;
  }
  if (/^float\s*\((.*)\)$/.test(t)) {
    const v = evalExpr(t.replace(/^float\s*\(|\)$/g, ''), defines, depth + 1);
    return typeof v === 'number' ? v : null;
  }
  return null;
}

function balanced(s) {
  let d = 0;
  for (const c of s) {
    if (c === '(') d++;
    if (c === ')' && --d < 0) return false;
  }
  return d === 0;
}

export function collectDefines(toks, into = {}) {
  for (const tk of toks) {
    if (tk.t !== 'dir') continue;
    const m = /^#\s*define\s+([A-Za-z_]\w*)\s+(.+?)\s*$/s.exec(tk.v.replace(/\\\r?\n/g, ' '));
    if (m && !m[2].includes('%')) into[m[1]] = m[2].replace(/\/\/.*$/, '').trim();
  }
  return into;
}

export function includesOf(toks) {
  const out = [];
  for (const tk of toks) {
    if (tk.t !== 'dir') continue;
    const m = /^#\s*(?:try)?include\s*(?:<([^>]+)>|"([^"]+)")/.exec(tk.v);
    if (m) out.push({ path: (m[1] || m[2]).replace(/\\/g, '/'), quoted: !!m[2] });
  }
  return out;
}

function splitArgs(toks, open, src) {
  const args = [];
  let depth = 0;
  let start = open + 1;
  let i = open + 1;
  for (; i < toks.length; i++) {
    const v = toks[i].v;
    if (toks[i].t === 'p' && (v === '(' || v === '[' || v === '{')) depth++;
    else if (toks[i].t === 'p' && (v === ')' || v === ']' || v === '}')) {
      if (depth === 0) break;
      depth--;
    } else if (toks[i].t === 'p' && v === ',' && depth === 0) {
      args.push(range(toks, start, i, src));
      start = i + 1;
    }
  }
  if (i > start) args.push(range(toks, start, i, src));
  return { args, close: i };
}

function range(toks, a, b, src) {
  const s = toks[a].s;
  const e = toks[b - 1].e;
  return { s, e, text: src.slice(s, e) };
}

const norm = (text) => text.replace(/\s+/g, '');

function stmtStart(toks, i) {
  let depth = 0;
  for (let j = i - 1; j >= 0; j--) {
    const v = toks[j].v;
    if (toks[j].t !== 'p' && toks[j].t !== 'dir') continue;
    if (toks[j].t === 'dir') return j + 1;
    if (v === ')' || v === ']') depth++;
    else if (v === '(' || v === '[') { if (depth === 0) return j + 1; depth--; }
    else if (depth === 0 && (v === ';' || v === '{' || v === '}')) return j + 1;
  }
  return 0;
}

function stmtEnd(toks, i) {
  for (let j = i; j < toks.length; j++) if (toks[j].v === ';' && toks[j].t === 'p') return toks[j].e;
  return toks[toks.length - 1].e;
}

function lineOf(src, offset, cache) {
  if (!cache.starts) {
    cache.starts = [0];
    for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) cache.starts.push(i + 1);
  }
  const s = cache.starts;
  let lo = 0;
  let hi = s.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid] <= offset) lo = mid; else hi = mid - 1;
  }
  return lo + 1;
}

const indentAt = (src, offset) => {
  const ls = src.lastIndexOf('\n', offset - 1) + 1;
  return /^[ \t]*/.exec(src.slice(ls, offset))[0];
};

export function parseFile(file, src, defines = {}, { loose = false } = {}) {
  const toks = tokenize(src);
  const cache = {};
  const tds = [];
  const byHandle = new Map();
  let depth = 0;
  let func = null;
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    if (tk.t === 'p' && tk.v === '{') {
      if (depth === 0) func = functionName(toks, i);
      depth++;
      continue;
    }
    if (tk.t === 'p' && tk.v === '}') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) { func = null; byHandle.clear(); }
      continue;
    }
    if ((depth === 0 && !loose) || tk.t !== 'id' || toks[i + 1]?.v !== '(') continue;
    if (tk.v === 'TextDrawCreate' || tk.v === 'CreatePlayerTextDraw') {
      const player = tk.v === 'CreatePlayerTextDraw';
      const eq = toks[i - 1];
      if (!eq || eq.v !== '=') continue;
      let a = stmtStart(toks, i - 1);
      if (toks[a]?.v === 'new' || toks[a]?.v === 'static') {
        a++;
        if (toks[a]?.v === 'const') a++;
        if (toks[a + 1]?.v === ':') a += 2;
      }
      if (a >= i - 1) continue;
      const lhs = range(toks, a, i - 1, src);
      const { args, close } = splitArgs(toks, i + 1, src);
      if (args.length < (player ? 4 : 3)) continue;
      const createArgs = player ? args.slice(1) : args;
      const start = toks[stmtStart(toks, i - 1)].s;
      const end = stmtEnd(toks, close);
      const handle = norm(lhs.text);
      const base = /^[A-Za-z_@][\w@]*/.exec(handle)?.[0] || handle;
      const indices = [...handle.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1]);
      const playeridText = player ? norm(args[0].text) : null;
      const repeated = indices.some((ix) => evalExpr(ix, defines) === null && ix !== playeridText);
      const td = {
        uid: null,
        file, func: func || (loose ? file.replace(/^.*\//, '').replace(/\.\w+$/, '') : '?'), base, handle, handleText: lhs.text, kind: player ? 'player' : 'global',
        playerid: player ? args[0].text : null,
        line: lineOf(src, start, cache), start, end, blockEnd: end, indent: indentAt(src, start),
        create: { s: tk.s, x: createArgs[0], y: createArgs[1], text: createArgs[2] },
        calls: [], src: {}, dynamic: new Set(), repeated, indices,
        values: newTextdraw({ text: '' }),
      };
      setField(td, 'x', createArgs[0], 'float', defines);
      setField(td, 'y', createArgs[1], 'float', defines);
      setField(td, 'text', createArgs[2], 'string', defines);
      tds.push(td);
      byHandle.set(handle, td);
      i = close;
      continue;
    }
    const m = /^(Player)?TextDraw(\w+)$/.exec(tk.v);
    if (!m || !PROPS[m[2]]) continue;
    const player = !!m[1];
    const { args, close } = splitArgs(toks, i + 1, src);
    const handleArg = args[player ? 1 : 0];
    if (!handleArg) continue;
    const td = byHandle.get(norm(handleArg.text));
    if (!td || td.kind !== (player ? 'player' : 'global')) continue;
    const prop = PROPS[m[2]];
    const valueArgs = args.slice(player ? 2 : 1);
    const call = { name: tk.v, prop: m[2], s: toks[stmtStart(toks, i)].s, e: stmtEnd(toks, close), args: valueArgs, line: lineOf(src, tk.s, cache) };
    td.calls.push(call);
    td.blockEnd = Math.max(td.blockEnd, call.e);
    prop.fields.forEach((field, k) => {
      if (valueArgs[k]) setField(td, field, valueArgs[k], prop.type, defines, call, k);
    });
    i = close;
  }
  const seen = new Map();
  for (const td of tds) {
    const key = `${file}|${td.func}|${td.handle}`;
    const n = seen.get(key) || 0;
    seen.set(key, n + 1);
    td.uid = `${key}|${n}`;
  }
  return { tds, toks };
}

function functionName(toks, braceIndex) {
  let j = braceIndex - 1;
  if (toks[j]?.v !== ')') return null;
  let depth = 0;
  for (; j >= 0; j--) {
    if (toks[j].v === ')') depth++;
    else if (toks[j].v === '(' && --depth === 0) break;
  }
  const name = toks[j - 1];
  if (!name || name.t !== 'id') return null;
  if (toks[j - 2]?.v === ':' && /^(CMD|COMMAND|YCMD)$/.test(toks[j - 3]?.v || '')) return `${toks[j - 3].v}:${name.v}`;
  return name.v;
}

function setField(td, field, arg, type, defines, call = null, index = 0) {
  const raw = evalExpr(arg.text, defines);
  td.src[field] = { arg, call, index, type };
  if (raw === null || raw === undefined) {
    td.dynamic.add(field);
    return;
  }
  td.dynamic.delete(field);
  let v = raw;
  if (type === 'color') v = (typeof raw === 'number' ? raw : 0) >>> 0;
  else if (type === 'bool') v = !!raw;
  else if (type === 'string') v = String(raw);
  else if (typeof raw !== 'number') { td.dynamic.add(field); return; }
  td.values[field] = v;
}

export function groupTextdraws(tds) {
  const groups = new Map();
  for (const td of tds) {
    const indexed = /\[\s*\d+\s*\]$/.test(td.handle);
    const key = indexed ? `${td.file}::${td.func}::${td.base}` : `${td.file}::${td.func}::*`;
    td.group = key;
    if (!groups.has(key)) groups.set(key, { key, file: td.file, func: td.func, base: indexed ? td.base : null, label: indexed ? td.base : td.func, indexed, kind: td.kind, line: td.line, tds: [] });
    const g = groups.get(key);
    g.tds.push(td);
    if (td.kind !== g.kind) g.kind = 'misto';
  }
  return [...groups.values()];
}

export function parseSources(sources, { loose = new Set() } = {}) {
  const defines = {};
  const tokenized = new Map();
  for (const [file, src] of sources) {
    const toks = tokenize(src);
    tokenized.set(file, toks);
    collectDefines(toks, defines);
  }
  const tds = [];
  for (const [file, src] of sources) tds.push(...parseFile(file, src, defines, { loose: loose.has(file) }).tds);
  return { tds, groups: groupTextdraws(tds), defines };
}

export async function reachableFiles(main, readToks, exists, includeDirs = []) {
  const seen = new Set();
  const order = [];
  const dir = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const join = (a, b) => {
    const parts = (a ? a + '/' + b : b).split('/');
    const out = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') out.pop(); else out.push(part);
    }
    return out.join('/');
  };
  const resolve = (from, inc) => {
    const cands = [];
    const bases = inc.quoted ? [dir(from), dir(main)] : [dir(from)];
    for (const b of bases) {
      const p = join(b, inc.path);
      cands.push(p, p + '.inc', p + '.pwn', p + '.p');
    }
    return cands.find(exists) || null;
  };
  const inLibrary = (p) => includeDirs.some((d) => p === d || p.startsWith(d + '/'));
  const visit = async (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    order.push(file);
    const toks = await readToks(file);
    if (!toks) return;
    for (const inc of includesOf(toks)) {
      const target = resolve(file, inc);
      if (target && !inLibrary(target)) await visit(target);
    }
  };
  await visit(main);
  return order;
}
