import { compile, toBytes } from './playground.js';
import { createWorld } from './world.js';
import { loadIncludes } from './includes.js';

let includes = null;
let world = null;
let logpoints = [];
let coverage = false;

const post = (type, data) => postMessage({ type, data });

async function run({ source, project, players, compileOnly }) {
  if (!compileOnly) {
    world?.stop();
    world = null;
  }
  includes ??= await loadIncludes(import.meta.url);
  const job = project
    ? { ...project, builtin: includes }
    : { files: [{ path: 'gamemode.pwn', data: toBytes(source) }], main: 'gamemode.pwn', flags: '-;+ -(+', builtin: includes };
  const result = await compile(job);
  const name = job.main.slice(job.main.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '') + '.amx';
  post('compiled', { ok: result.ok, messages: result.messages, amx: result.amx, ms: result.ms, name });
  if (!result.ok || compileOnly) {
    post('ready');
    return;
  }
  world = await createWorld(post, { cwd: result.cwd, logpoints, coverage });
  await world.load(result.amx);
  for (const player of players) world.connect(player);
  post('state', world.snapshot());
  post('ready');
}

const actions = {
  run,
  stop() {
    world?.stop();
    world = null;
    post('stopped');
  },
  connect: ({ name }) => world?.connect(name),
  disconnect: ({ id }) => world?.disconnect(id),
  chat: ({ id, text }) => world?.chat(id, text),
  spawn: ({ id }) => world?.requestSpawn(id),
  kill: ({ id }) => world?.kill(id),
  admin: ({ id, value }) => world?.setAdmin(id, value),
  clicktd: ({ id, kind, tdid }) => world?.clickTextdraw(id, kind, tdid),
  vars: ({ id, playerDims }) => world && post('vars', { id, list: world.readVars(id, playerDims) }),
  logpoints: ({ list }) => {
    logpoints = list;
    post('logpoints', { set: world ? world.setLogpoints(list) : 0, total: list.length });
  },
  coverage: ({ on }) => {
    coverage = on;
    world?.setCoverage(on);
  },
  covget: () => world && post('coverage', world.coverage()),
  canceltd: ({ id }) => world?.cancelSelect(id),
  dialog: ({ id, dialogid, response, listitem, inputtext }) => world?.dialogResponse(id, dialogid, response, listitem, inputtext),
};

onmessage = async ({ data }) => {
  try {
    await actions[data.type]?.(data);
  } catch (e) {
    post('error', { message: e.message || String(e) });
    post('idle');
    post('ready');
  }
};
