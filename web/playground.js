import PawnCC from './pawncc.js';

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
  const args = [...includeDirs.map((d) => `-i${ROOT}/${d}`), `-i${BUILTIN}`, `-o${out}`, '-d3', ...splitFlags(flags), name];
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
