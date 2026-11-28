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

export async function compile(source, includes) {
  const output = [];
  const cc = await PawnCC({ print: (l) => output.push(l), printErr: (l) => output.push(l) });
  cc.FS.mkdir('/include');
  for (const [name, text] of Object.entries(includes)) cc.FS.writeFile('/include/' + name, toBytes(text));
  cc.FS.writeFile('/gamemode.pwn', toBytes(source));
  let status = 0;
  try {
    status = cc.callMain(['-i/include', '-o/gamemode.amx', '-d3', '-;+', '-(+', '/gamemode.pwn']);
  } catch (e) {
    status = e.status ?? 1;
    if (!('status' in e)) output.push(String(e));
  }
  let amx = null;
  try { amx = cc.FS.readFile('/gamemode.amx'); } catch {}
  return { ok: !!amx && !status, amx, messages: parseCompilerOutput(output) };
}

function parseCompilerOutput(lines) {
  const messages = [];
  for (const line of lines) {
    const m = line.match(/^\/?(?:include\/)?(.+?)\((\d+)(?:\s--\s(\d+))?\)\s:\s(error|warning|fatal error)\s(\d+):\s(.*)$/);
    if (m) {
      messages.push({ file: m[1], line: +(m[3] || m[2]), kind: m[4] === 'warning' ? 'warning' : 'error', code: +m[5], text: m[6] });
    } else if (/\b(error|fatal)\b/i.test(line) && !/^\d+ Errors?\.?$/.test(line.trim())) {
      messages.push({ file: '', line: 0, kind: 'error', code: 0, text: line.trim() });
    }
  }
  return messages;
}

export async function createVM({ natives, onError }) {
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
    return file ? { file: file.replace(/^\/(include\/)?/, ''), line: +line, fn } : null;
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
