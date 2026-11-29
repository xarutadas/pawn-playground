import { compile, toBytes } from './playground.js';
import { loadIncludes } from './includes.js';

let includes = null;

onmessage = async ({ data }) => {
  if (data.type !== 'compile') return;
  try {
    includes ??= await loadIncludes(import.meta.url);
    const job = data.project
      ? { ...data.project, builtin: includes }
      : { files: [{ path: 'gamemode.pwn', data: toBytes(data.source) }], main: 'gamemode.pwn', flags: '-;+ -(+', builtin: includes };
    const result = await compile(job);
    const name = (job.main.split('/').pop() || 'gamemode.pwn').replace(/\.\w+$/, '') + '.amx';
    postMessage({ type: 'compiled', data: { ok: result.ok, messages: result.messages, amx: result.amx, ms: result.ms, name } });
  } catch (e) {
    postMessage({ type: 'failed', data: { message: e.message || String(e) } });
  }
};
