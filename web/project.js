const SKIP_DIRS = new Set(['.git', 'node_modules', '.svn', '__MACOSX']);
const TEXT_EXT = new Set(['pwn', 'inc', 'p', 'pawn', 'txt', 'md', 'json', 'cfg', 'ini', 'sql', 'xml', 'log', 'yml', 'yaml', 'toml', 'csv', 'sh', 'bat', 'py', 'js', 'html', 'css']);
const SOURCE_EXT = new Set(['pwn', 'inc', 'p', 'pawn', '']);
const MAX_FILES = 60000;
const MAX_TEXT_BYTES = 40 * 1024 * 1024;

export const ext = (path) => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
};
export const isText = (entry) => TEXT_EXT.has(ext(entry.path)) && entry.size <= MAX_TEXT_BYTES;
export const isSource = (path) => SOURCE_EXT.has(ext(path));
export const dirname = (path) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');
export const basename = (path) => path.slice(path.lastIndexOf('/') + 1);

const CP1252 = { 0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x2c6, 0x89: 0x2030, 0x8a: 0x160, 0x8b: 0x2039, 0x8c: 0x152, 0x8e: 0x17d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x2dc, 0x99: 0x2122, 0x9a: 0x161, 0x9b: 0x203a, 0x9c: 0x153, 0x9e: 0x17e, 0x9f: 0x178 };
const CP1252_BACK = Object.fromEntries(Object.entries(CP1252).map(([b, u]) => [u, +b]));

export function decodeText(bytes) {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'windows-1252' };
  }
}

export function encodeText(text, encoding) {
  if (encoding === 'utf-8') return new TextEncoder().encode(text);
  return Uint8Array.from(text, (ch) => {
    const c = ch.charCodeAt(0);
    return c < 256 ? c : CP1252_BACK[c] ?? 63;
  });
}

function makeProject(name, entries, source) {
  const files = new Map();
  for (const e of entries) {
    if (files.size >= MAX_FILES) break;
    files.set(e.path, e);
  }
  return { name, files, source, truncated: entries.length > MAX_FILES };
}

function stripCommonRoot(entries) {
  const first = entries[0]?.path.split('/')[0];
  if (!first || !entries.every((e) => e.path.startsWith(first + '/'))) return { root: null, entries };
  return { root: first, entries: entries.map((e) => ({ ...e, path: e.path.slice(first.length + 1) })) };
}

export async function fromDirectoryHandle(dir) {
  const entries = [];
  const walk = async (handle, prefix) => {
    for await (const child of handle.values()) {
      if (entries.length > MAX_FILES) return;
      const path = prefix + child.name;
      if (child.kind === 'directory') {
        if (!SKIP_DIRS.has(child.name)) await walk(child, path + '/');
      } else {
        const file = await child.getFile();
        entries.push({ path, size: file.size, handle: child, file: () => child.getFile() });
      }
    }
  };
  await walk(dir, '');
  return { ...makeProject(dir.name, entries, 'disk'), dirHandle: dir };
}

export function fromFileList(list) {
  const all = [...list].filter((f) => !f.webkitRelativePath.split('/').some((part) => SKIP_DIRS.has(part)));
  const raw = all.map((f) => ({ path: f.webkitRelativePath || f.name, size: f.size, file: async () => f }));
  const { root, entries } = stripCommonRoot(raw);
  return makeProject(root || 'Projeto', entries, 'memory');
}

export const entriesOf = (items) => [...items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
export const fileOf = (entry) => new Promise((res, rej) => entry.file(res, rej));

export async function fromEntries(roots) {
  if (roots.length === 1 && roots[0].isFile && /\.zip$/i.test(roots[0].name)) {
    const file = await new Promise((res, rej) => roots[0].file(res, rej));
    return fromZip(file);
  }
  const entries = [];
  const readAll = (reader) => new Promise((res, rej) => {
    const out = [];
    const next = () => reader.readEntries((batch) => (batch.length ? (out.push(...batch), next()) : res(out)), rej);
    next();
  });
  const walk = async (entry, prefix) => {
    if (entries.length > MAX_FILES) return;
    if (entry.isDirectory) {
      if (SKIP_DIRS.has(entry.name)) return;
      for (const child of await readAll(entry.createReader())) await walk(child, prefix + entry.name + '/');
    } else {
      const file = await new Promise((res, rej) => entry.file(res, rej));
      entries.push({ path: prefix + entry.name, size: file.size, file: async () => file });
    }
  };
  for (const r of roots) await walk(r, '');
  const { root, entries: stripped } = stripCommonRoot(entries);
  return makeProject(root || (roots.length === 1 ? roots[0].name : 'Projeto'), stripped, 'memory');
}

export async function fromZip(zip) {
  const tailSize = Math.min(zip.size, 65557);
  const tail = new DataView(await zip.slice(zip.size - tailSize).arrayBuffer());
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Esse arquivo não parece ser um .zip válido.');
  const count = tail.getUint16(eocd + 10, true);
  const cdSize = tail.getUint32(eocd + 12, true);
  const cdOffset = tail.getUint32(eocd + 16, true);
  if (cdOffset === 0xffffffff || count === 0xffff) throw new Error('Zip64 não é suportado. Compacte de novo ou abra a pasta direto.');
  const cd = new DataView(await zip.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const raw = [];
  let locked = 0;
  for (let p = 0, n = 0; n < count && cd.getUint32(p, true) === 0x02014b50; n++) {
    const flags = cd.getUint16(p + 8, true);
    const method = cd.getUint16(p + 10, true);
    const compSize = cd.getUint32(p + 20, true);
    const size = cd.getUint32(p + 24, true);
    const nameLen = cd.getUint16(p + 28, true);
    const extraLen = cd.getUint16(p + 30, true);
    const commentLen = cd.getUint16(p + 32, true);
    const local = cd.getUint32(p + 42, true);
    const nameBytes = new Uint8Array(cd.buffer, p + 46, nameLen);
    const path = new TextDecoder(flags & 0x800 ? 'utf-8' : 'windows-1252').decode(nameBytes).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (path.endsWith('/') || path.split('/').some((part) => SKIP_DIRS.has(part))) continue;
    let cached = null;
    if (flags & 1) locked++;
    const file = async () => {
      if (flags & 1) throw new Error(`${path} está protegido por senha no .zip.`);
      if (cached) return cached;
      const lh = new DataView(await zip.slice(local, local + 30).arrayBuffer());
      const start = local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      const data = zip.slice(start, start + compSize);
      if (method === 0) cached = data;
      else if (method === 8) cached = await new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      else throw new Error(`Método de compressão ${method} não suportado em ${path}.`);
      return cached;
    };
    raw.push({ path, size, file });
  }
  if (raw.length && locked === raw.length) throw new Error('Esse .zip está protegido por senha. Extraia os arquivos no seu computador e use Abrir pasta.');
  const { root, entries } = stripCommonRoot(raw);
  return makeProject(root || zip.name.replace(/\.zip$/i, ''), entries, 'zip');
}

export async function readText(entry) {
  const blob = await entry.file();
  return decodeText(new Uint8Array(await blob.arrayBuffer()));
}

export async function writeToDisk(entry, bytes) {
  if (!entry.handle) return false;
  if ((await entry.handle.queryPermission?.({ mode: 'readwrite' })) !== 'granted') {
    if ((await entry.handle.requestPermission?.({ mode: 'readwrite' })) !== 'granted') return false;
  }
  const w = await entry.handle.createWritable();
  await w.write(bytes);
  await w.close();
  return true;
}

export async function detectSetup(project) {
  const keys = [...project.files.keys()];
  const depth = (p) => p.split('/').length;
  const marker = keys.filter((k) => /^(config\.json|server\.cfg|pawn\.json)$/i.test(basename(k))).sort((a, b) => depth(a) - depth(b))[0];
  const gm = keys.filter((k) => /(^|\/)gamemodes\/[^/]+\.pwn$/i.test(k)).sort((a, b) => depth(a) - depth(b))[0];
  const base = marker ? dirname(marker) : gm ? dirname(dirname(gm)) : '';
  const at = (p) => (base ? `${base}/${p}` : p);
  const has = (p) => project.files.has(at(p));
  let main = null;
  let flags = '';
  const cfg = project.files.get(at('config.json'));
  if (cfg) {
    try {
      const json = JSON.parse((await readText(cfg)).text);
      const script = json?.pawn?.main_scripts?.[0]?.split(/\s+/)[0];
      if (script && has(`gamemodes/${script}.pwn`)) main = at(`gamemodes/${script}.pwn`);
    } catch {}
  }
  const scfg = project.files.get(at('server.cfg'));
  if (!main && scfg) {
    const m = (await readText(scfg)).text.match(/^\s*gamemode0\s+(\S+)/m);
    if (m && has(`gamemodes/${m[1]}.pwn`)) main = at(`gamemodes/${m[1]}.pwn`);
  }
  const pj = project.files.get(at('pawn.json'));
  if (pj) {
    try {
      const json = JSON.parse((await readText(pj)).text);
      if (!main && json.entry && has(json.entry)) main = at(json.entry);
      if (Array.isArray(json.build?.args)) flags = json.build.args.join(' ');
    } catch {}
  }
  if (!main) main = gm || keys.find((p) => ext(p) === 'pwn') || null;
  const dirs = new Set(keys.map(dirname));
  const includeDirs = ['qawno/include', 'pawno/include', 'include', 'gamemodes/include', 'dependencies'].map(at).filter((d) => dirs.has(d) || [...dirs].some((x) => x.startsWith(d + '/')));
  return { main, includeDirs, flags };
}

const DB = 'pawn-playground';
function idb(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('kv');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('kv', mode);
      const req = fn(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    };
  });
}
export const remember = (key, value) => idb('readwrite', (s) => s.put(value, key)).catch(() => {});
export const recall = (key) => idb('readonly', (s) => s.get(key)).catch(() => null);
export const forget = (key) => idb('readwrite', (s) => s.delete(key)).catch(() => {});
