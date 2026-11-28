import PawnCC from './pawncc.js';
import AMXModule from './amx.js';

const ERRORS = {
  1: 'saída forçada', 2: 'assert falhou', 3: 'a pilha colidiu com o heap', 4: 'índice fora dos limites do array',
  5: 'acesso inválido à memória', 6: 'instrução inválida', 7: 'estouro de pilha', 8: 'estouro de heap',
  9: 'callback inválido', 10: 'erro em função nativa', 11: 'divisão por zero', 13: 'estado inválido',
  16: 'memória insuficiente', 17: 'arquivo .amx inválido', 18: 'versão do .amx incompatível',
  19: 'função não encontrada', 20: 'índice de entrada inválido', 25: 'parâmetros inválidos', 27: 'erro geral',
};

export const runtimeError = (code) => `Run time error ${code}: "${ERRORS[code] || 'desconhecido'}"`;

export const toBytes = (s) => Uint8Array.from(s, (c) => (c.charCodeAt(0) < 256 ? c.charCodeAt(0) : 63));

const ROOT = '/srv';
const BUILTIN = '/pg-include';

export function projectPath(raw, cwd) {
  let p = raw.replace(/\\/g, '/');
  if (p.startsWith(BUILTIN + '/')) return { path: p.slice(BUILTIN.length + 1), builtin: true };
  if (!p.startsWith('/')) p = cwd + '/' + p;
  const out = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  if (out[0] === ROOT.slice(1)) out.shift();
  return { path: out.join('/'), builtin: false };
}

const splitFlags = (flags) => (flags || '').split(/\s+/).filter(Boolean);

export async function compile({ files, main, includeDirs = [], flags = '', builtin = {} }) {
  const output = [];
  const cc = await PawnCC({ print: (l) => output.push(l), printErr: (l) => output.push(l) });
  const lazy = typeof FileReaderSync !== 'undefined' && files.some((f) => f.data instanceof Blob);
  cc.FS.mkdir(ROOT);
  if (lazy) {
    cc.FS.mount(cc.WORKERFS, { blobs: files.map((f) => ({ name: f.path, data: f.data instanceof Blob ? f.data : new Blob([f.data]) })) }, ROOT);
  } else {
    for (const f of files) {
      const full = `${ROOT}/${f.path}`;
      cc.FS.mkdirTree(full.slice(0, full.lastIndexOf('/')));
      cc.FS.writeFile(full, f.data instanceof Blob ? new Uint8Array(await f.data.arrayBuffer()) : f.data);
    }
  }
  cc.FS.mkdir(BUILTIN);
  for (const [name, text] of Object.entries(builtin)) cc.FS.writeFile(`${BUILTIN}/${name}`, toBytes(text));
  cc.FS.mkdir('/out');
  const dir = main.includes('/') ? main.slice(0, main.lastIndexOf('/')) : '';
  const cwd = dir ? `${ROOT}/${dir}` : ROOT;
  const name = main.slice(main.lastIndexOf('/') + 1);
  const out = `/out/${name.replace(/\.[^.]+$/, '')}.amx`;
  cc.FS.chdir(cwd);
  const args = [...includeDirs.map((d) => `-i${ROOT}/${d}`), `-i${BUILTIN}`, `-o${out}`, '-d3', '-Z+', ...splitFlags(flags), name];
  const t0 = performance.now();
  let status = 0;
  try {
    status = cc.callMain(args);
  } catch (e) {
    status = e.status ?? 1;
    if (!('status' in e)) output.push(String(e));
  }
  let amx = null;
  try { amx = cc.FS.readFile(out); } catch {}
  return {
    ok: !!amx && !status,
    amx,
    ms: Math.round(performance.now() - t0),
    cwd,
    output: output.join('\n'),
    messages: parseCompilerOutput(output, cwd),
  };
}

function parseCompilerOutput(lines, cwd) {
  const messages = [];
  for (const line of lines) {
    const m = line.match(/^(.+?)\((\d+)(?:\s--\s(\d+))?\)\s:\s(error|warning|fatal error)\s(\d+):\s(.*)$/);
    if (m) {
      const { path, builtin } = projectPath(m[1], cwd);
      messages.push({ file: path, builtin, line: +(m[3] || m[2]), kind: m[4] === 'warning' ? 'warning' : 'error', code: +m[5], text: m[6] });
    } else if (/\b(error|fatal)\b/i.test(line) && !/^\d+ Errors?\.?$/.test(line.trim())) {
      messages.push({ file: '', line: 0, kind: 'error', code: 0, text: line.trim() });
    }
  }
  return messages;
}

export async function createVM({ natives, onError, onLogpoint = () => {}, cwd = ROOT }) {
  const m = await AMXModule();
  const f32 = new Float32Array(1);
  const i32 = new Int32Array(f32.buffer);
  const heap = () => m.HEAP32;

  const vm = {
    f2c: (f) => ((f32[0] = f), i32[0]),
    c2f: (c) => ((i32[0] = c), f32[0]),
    cell: (addr) => heap()[m._pg_addr(addr) >> 2],
    setCell: (addr, v) => { heap()[m._pg_addr(addr) >> 2] = v; },
    float: (addr) => vm.c2f(vm.cell(addr)),
    setFloat: (addr, f) => vm.setCell(addr, vm.f2c(f)),
    string(addr) {
      const h = heap();
      let p = m._pg_addr(addr) >> 2;
      let s = '';
      if ((h[p] >>> 0) > 0xffffff) {
        for (;; p++) {
          for (let shift = 24; shift >= 0; shift -= 8) {
            const c = (h[p] >>> shift) & 0xff;
            if (!c) return s;
            s += String.fromCharCode(c);
          }
        }
      }
      for (let c; (c = h[p]) !== 0; p++) s += String.fromCharCode(c & 0xff);
      return s;
    },
    setString(addr, str, size) {
      if (size <= 0) return;
      const h = heap();
      const p = m._pg_addr(addr) >> 2;
      const n = Math.min(str.length, size - 1);
      for (let i = 0; i < n; i++) h[p + i] = str.charCodeAt(i) & 0xff;
      h[p + n] = 0;
    },
    publics: [],
    nativeNames: [],
    missing: [],
  };

  const withCString = (s, fn) => {
    const b = toBytes(s);
    const ptr = m._malloc(b.length + 1);
    m.HEAPU8.set(b, ptr);
    m.HEAPU8[ptr + b.length] = 0;
    try { return fn(ptr); } finally { m._free(ptr); }
  };

  const where = () => {
    const [file, line, fn] = m.UTF8ToString(m._pg_where()).split('|');
    if (!file) return null;
    const { path, builtin } = projectPath(file, cwd);
    return { file: path, builtin, line: +line, fn };
  };

  let reported = false;

  m.onNative = (_amx, index, paramsPtr) => {
    const base = paramsPtr >> 2;
    const p = heap().slice(base, base + heap()[base] / 4 + 1);
    const name = vm.nativeNames[index];
    const fn = natives[name];
    try {
      if (!fn) throw Object.assign(new Error(`a função ${name} ainda não existe no Playground`), { missing: name });
      return fn(p) | 0;
    } catch (e) {
      onError({ native: name, message: e.message, missing: e.missing, where: where() });
      reported = true;
      m._pg_raise(10);
      return 0;
    }
  };

  vm.load = (bytes) => {
    const ptr = m._malloc(bytes.length);
    m.HEAPU8.set(bytes, ptr);
    const err = m._pg_load(ptr, bytes.length);
    m._free(ptr);
    if (err) throw new Error(runtimeError(err));
    vm.nativeNames = Array.from({ length: m._pg_num_natives() }, (_, i) => m.UTF8ToString(m._pg_native_name(i)));
    vm.publics = Array.from({ length: m._pg_num_publics() }, (_, i) => m.UTF8ToString(m._pg_public_name(i)));
    vm.missing = vm.nativeNames.filter((n, i) => !m._pg_native_is_c(i) && !natives[n]);
    loadDebug();
  };

  vm.has = (name) => (name === 'main' ? !!m._pg_has_main() : vm.publics.includes(name));

  vm.call = (name, ...args) => {
    const index = name === 'main' ? -1 : withCString(name, (p) => m._pg_find_public(p));
    if (index === -2 || (name === 'main' && !m._pg_has_main())) return undefined;
    const mark = m._pg_begin();
    for (let i = args.length - 1; i >= 0; i--) {
      const a = args[i];
      if (typeof a === 'string') withCString(a, (p) => m._pg_push_string(p));
      else if (typeof a === 'object') m._pg_push(vm.f2c(a.float));
      else m._pg_push(a | 0);
    }
    reported = false;
    const err = m._pg_exec(index, mark);
    if (err && !(err === 10 && reported)) onError({ code: err, message: runtimeError(err), callback: name, where: where() });
    return err ? undefined : m._pg_retval();
  };

  const scratch = m._malloc(64);
  const tagNames = new Map();
  const tagName = (tag) => {
    if (!tagNames.has(tag)) { const n = m.UTF8ToString(m._pg_tag_name(tag)); tagNames.set(tag, n === '_' ? '' : n); }
    return tagNames.get(tag);
  };
  const ARRAY_LIMIT = 256;
  const ROW_LIMIT = 64;

  function loadDebug() {
    const h = () => heap();
    vm.symbols = Array.from({ length: m._pg_sym_count() }, (_, i) => {
      m._pg_sym_info(i, scratch);
      const o = scratch >> 2;
      const hp = h();
      const dim = hp[o + 6];
      return {
        name: m.UTF8ToString(m._pg_sym_name(i)),
        address: hp[o], tag: tagName(hp[o + 1]), codestart: hp[o + 2] >>> 0, codeend: hp[o + 3] >>> 0,
        ident: hp[o + 4], vclass: hp[o + 5], dims: Array.from({ length: Math.min(dim, 4) }, (_, k) => hp[o + 7 + k]),
        dimTags: Array.from({ length: Math.min(dim, 4) }, (_, k) => tagName(hp[o + 11 + k])),
      };
    });
    vm.files = Array.from({ length: m._pg_file_count() }, (_, i) => {
      const name = m.UTF8ToString(m._pg_file_name(i));
      return { index: i, name, path: projectPath(name, cwd).path, address: m._pg_file_address(i) >>> 0 };
    }).sort((a, b) => a.address - b.address);
  }

  function readArray(addr, dims, pick) {
    if (dims.length <= 1) {
      const n = dims[0] > 0 ? Math.min(dims[0], ARRAY_LIMIT) : 128;
      const p = m._pg_addr(addr) >> 2;
      return Array.from(heap().subarray(p, p + n));
    }
    if (pick !== undefined && pick !== null) {
      if (pick < 0 || pick >= dims[0]) return null;
      const slot = addr + pick * 4;
      return readArray(slot + vm.cell(slot), dims.slice(1));
    }
    const rows = [];
    for (let i = 0; i < Math.min(dims[0], ROW_LIMIT); i++) {
      const slot = addr + i * 4;
      rows.push(readArray(slot + vm.cell(slot), dims.slice(1)));
    }
    return rows;
  }

  vm.readSymbol = (sym, base, pick) => {
    try {
      if (sym.ident === 1) return vm.cell(base);
      if (sym.ident === 2) return vm.cell(vm.cell(base));
      if (sym.ident === 3) return readArray(base, sym.dims, pick);
      if (sym.ident === 4) return readArray(vm.cell(base), sym.dims, pick);
    } catch {}
    return null;
  };

  const describe = (sym) => ({ name: sym.name, tag: sym.tag, ident: sym.ident, dims: sym.dims, dimTags: sym.dimTags });

  vm.globals = () => vm.symbols.filter((s) => s.vclass === 0 && (s.ident === 1 || s.ident === 3));

  vm.readGlobals = (pickFor) => vm.globals().map((sym) => {
    const pick = pickFor(sym);
    if (pick !== null && pick !== undefined && sym.ident === 3 && sym.dims.length === 1) {
      const ok = pick >= 0 && pick < sym.dims[0];
      return { ...describe(sym), ident: 1, pick, value: ok ? vm.cell(sym.address + pick * 4) : null };
    }
    return { ...describe(sym), pick, value: vm.readSymbol(sym, sym.address, pick) };
  });

  vm.setCoverage = (on) => m._pg_coverage(on ? 1 : 0);

  function fileFor(addr) {
    let f = null;
    for (const file of vm.files) { if (file.address <= addr) f = file; else break; }
    return f;
  }

  vm.coverage = () => {
    const hits = new Uint32Array(m.HEAPU8.buffer, m._pg_hits(), m._pg_hits_len());
    const out = {};
    const n = m._pg_line_count();
    for (let i = 0; i < n; i++) {
      m._pg_line(i, scratch);
      const addr = heap()[scratch >> 2] >>> 0;
      const line = heap()[(scratch >> 2) + 1] + 1;
      const file = fileFor(addr);
      if (!file) continue;
      const map = (out[file.path] ??= {});
      map[line] = (map[line] || 0) + (hits[addr >> 2] || 0);
    }
    return out;
  };

  vm.setLogpoints = (list) => {
    m._pg_bp_clear();
    let set = 0;
    for (const { file, line } of list) {
      const f = vm.files.find((x) => x.path === file);
      if (!f) continue;
      const addr = m._pg_line_address(line - 1, f.index);
      if (addr >= 0) { m._pg_bp_add(addr); set++; }
    }
    return set;
  };

  m.onLogpoint = (cip, frm) => {
    const at = cip >>> 0;
    const vars = [];
    for (const sym of vm.symbols) {
      if ((sym.vclass !== 1 && sym.vclass !== 2) || sym.ident === 9) continue;
      if (at < sym.codestart || at > sym.codeend) continue;
      const base = sym.vclass === 1 ? frm + sym.address : sym.address;
      vars.push({ ...describe(sym), value: vm.readSymbol(sym, base) });
    }
    onLogpoint({ where: where(), vars });
  };

  return vm;
}

export function sampFormat(vm, fmt, p, start) {
  let ai = start;
  return fmt.replace(/%(-?)(0?)(\d*)(?:\.(\d+))?([diusfcxXboq%])/g, (all, left, zero, width, prec, t) => {
    if (t === '%') return '%';
    if (ai >= p.length) return all;
    const addr = p[ai++];
    let s;
    switch (t) {
      case 'd': case 'i': s = String(vm.cell(addr)); break;
      case 'u': s = String(vm.cell(addr) >>> 0); break;
      case 's': case 'q': s = vm.string(addr); if (prec) s = s.slice(0, +prec); break;
      case 'f': s = vm.float(addr).toFixed(prec ? +prec : 6); break;
      case 'c': s = String.fromCharCode(vm.cell(addr) & 0xff); break;
      case 'x': case 'X': s = (vm.cell(addr) >>> 0).toString(16).toUpperCase(); break;
      case 'b': s = (vm.cell(addr) >>> 0).toString(2); break;
      case 'o': s = (vm.cell(addr) >>> 0).toString(8); break;
    }
    const w = +width || 0;
    if (s.length >= w) return s;
    if (left) return s.padEnd(w);
    if (zero && t !== 's') return s[0] === '-' ? '-' + s.slice(1).padStart(w - 1, '0') : s.padStart(w, '0');
    return s.padStart(w);
  });
}
