import { tokenize, collectDefines, evalExpr } from './tdparse.js';

const f32 = new Float32Array(1);
const i32 = new Int32Array(f32.buffer);
const asFloat = (c) => ((i32[0] = c), f32[0]);
const fixed = (v) => (Number.isInteger(v) ? v.toFixed(1) : String(Math.round(v * 10000) / 10000));

export function parseProgram(sources) {
  const defines = {};
  const enums = new Map();
  const globals = new Set();
  const all = [...sources].map(([file, src]) => [file, tokenize(src)]);
  for (const [, toks] of all) collectDefines(toks, defines);
  for (const [, toks] of all) {
    let depth = 0;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (t.v === '{' && t.t === 'p') { depth++; continue; }
      if (t.v === '}' && t.t === 'p') { depth = Math.max(0, depth - 1); continue; }
      if (depth !== 0 || t.t !== 'id') continue;
      if (t.v === 'new' || t.v === 'static') {
        for (let j = i + 1; j < toks.length && toks[j].v !== ';'; j++) {
          const tk = toks[j];
          if (tk.t === 'id' && toks[j + 1]?.v !== ':' && tk.v !== 'const' && tk.v !== 'new' && tk.v !== 'static') {
            globals.add(tk.v);
            let d = 0;
            for (j++; j < toks.length; j++) {
              const v = toks[j].v;
              if (v === '[' || v === '(' || v === '{') d++;
              else if (v === ']' || v === ')' || v === '}') d--;
              else if (d === 0 && (v === ',' || v === ';')) break;
            }
            if (toks[j]?.v === ';') break;
          }
        }
        continue;
      }
      if (t.v === 'enum') {
        let j = i + 1;
        let name = null;
        if (toks[j]?.t === 'id') { name = toks[j].v; j++; }
        if (toks[j]?.v === ':') j++;
        if (toks[j]?.v === '(') { while (j < toks.length && toks[j].v !== ')') j++; j++; }
        if (toks[j]?.v !== '{') continue;
        const fields = [];
        let offset = 0;
        j++;
        while (j < toks.length && toks[j].v !== '}') {
          let tag = '';
          if (toks[j].t === 'id' && toks[j + 1]?.v === ':') { tag = toks[j].v; j += 2; }
          if (toks[j]?.t !== 'id') { j++; continue; }
          const field = toks[j].v;
          j++;
          let size = 1;
          if (toks[j]?.v === '[') {
            const start = j + 1;
            while (j < toks.length && toks[j].v !== ']') j++;
            const expr = toks.slice(start, j).map((x) => x.v).join('');
            size = Math.max(1, Number(evalExpr(expr, defines)) || 1);
            j++;
          }
          if (toks[j]?.v === '=') {
            const start = j + 1;
            while (j < toks.length && toks[j].v !== ',' && toks[j].v !== '}') j++;
            const v = evalExpr(toks.slice(start, j).map((x) => x.v).join(''), defines);
            if (typeof v === 'number') offset = v;
          }
          fields.push({ name: field, tag, offset, size });
          offset += size;
          if (toks[j]?.v === ',') j++;
        }
        if (name) enums.set(name, fields);
        i = j;
      }
    }
  }
  return { defines, enums, globals };
}

export function isText(cells) {
  if (!Array.isArray(cells) || !cells.length) return false;
  const z = cells.indexOf(0);
  if (z <= 0) return false;
  for (let i = 0; i < z; i++) {
    const c = cells[i];
    if (c < 9 || c > 255 || (c < 32 && c !== 9 && c !== 10)) return false;
  }
  return true;
}

const toText = (cells) => {
  const z = cells.indexOf(0);
  return String.fromCharCode(...cells.slice(0, z < 0 ? cells.length : z).map((c) => c & 255));
};

export function formatCell(c, tag) {
  if (tag === 'Float') return fixed(asFloat(c));
  if (tag === 'bool') return c ? 'true' : 'false';
  if ((tag === 'Text' || tag === 'PlayerText') && (c & 0xffff) === 0xffff) return 'inválido';
  return String(c | 0);
}

export function formatArray(cells, tag) {
  if (!cells) return '—';
  if (!tag && isText(cells)) return JSON.stringify(toText(cells));
  if (!tag && cells.every((c) => c === 0)) return `[${cells.length} × 0]`;
  const shown = cells.slice(0, 10).map((c) => formatCell(c, tag));
  return `[${shown.join(', ')}${cells.length > 10 ? `, … ${cells.length}` : ''}]`;
}

export function expand(v, program) {
  const rows = [];
  const label = v.pick !== null && v.pick !== undefined ? `${v.name}[${v.pick}]` : v.name;
  if (v.value === null || v.value === undefined) {
    rows.push({ name: label, value: '—' });
    return rows;
  }
  if (v.ident === 1 || v.ident === 2) {
    rows.push({ name: label, value: formatCell(v.value, v.tag) });
    return rows;
  }
  const lastTag = v.dimTags[v.dimTags.length - 1];
  const fields = lastTag ? program.enums.get(lastTag) : null;
  const leaf = (cells, name) => {
    if (fields) {
      for (const f of fields) {
        const part = cells.slice(f.offset, f.offset + f.size);
        rows.push({ name: `${name}[${f.name}]`, value: f.size > 1 ? formatArray(part, f.tag) : formatCell(part[0] ?? 0, f.tag) });
      }
    } else rows.push({ name, value: formatArray(cells, v.tag) });
  };
  const walk = (val, name, depth) => {
    if (!Array.isArray(val)) return;
    if (!Array.isArray(val[0])) return leaf(val, name);
    val.slice(0, 8).forEach((row, i) => walk(row, `${name}[${i}]`, depth + 1));
    if (val.length > 8) rows.push({ name: `${name}[…]`, value: `mais ${val.length - 8}` });
  };
  walk(v.value, label, 0);
  return rows;
}

export function playerDims(program) {
  const dims = new Set([50, 100, 200, 300, 500, 1000]);
  const mp = evalExpr('MAX_PLAYERS', program.defines);
  if (typeof mp === 'number') dims.add(mp);
  return [...dims];
}
