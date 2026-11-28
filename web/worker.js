import { compile } from './playground.js';
import { createWorld } from './world.js';
import { loadIncludes } from './includes.js';

let includes = null;
let world = null;

const post = (type, data) => postMessage({ type, data });

async function run({ source, players }) {
  world?.stop();
  world = null;
  includes ??= await loadIncludes(import.meta.url);
  const t0 = performance.now();
  const result = await compile(source, includes);
  post('compiled', { ok: result.ok, messages: result.messages, amx: result.amx, ms: Math.round(performance.now() - t0) });
  if (!result.ok) return;
  world = await createWorld(post);
  await world.load(result.amx);
  for (const name of players) world.connect(name);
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
  dialog: ({ id, dialogid, response, listitem, inputtext }) => world?.dialogResponse(id, dialogid, response, listitem, inputtext),
};

onmessage = async ({ data }) => {
  try {
    await actions[data.type]?.(data);
  } catch (e) {
    post('error', { message: e.message || String(e) });
    post('idle');
  }
};
