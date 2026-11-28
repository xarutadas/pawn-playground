import { createWorld } from './world.js';

const STATE_LABEL = { 0: 'seleção de classe', 1: 'a pé', 2: 'dirigindo', 3: 'passageiro', 7: 'morto' };
const strip = (t) => String(t).replace(/\{[0-9a-fA-F]{6}\}/g, '');

export async function runSteps({ amx, cwd, steps, onSignal = () => {} }) {
  let bucket = [];
  let w = null;
  const nameOf = (pid) => w?.snapshot().players.find((p) => p.id === pid)?.name ?? `id ${pid}`;
  const emit = (type, data) => {
    if (type === 'busy' || type === 'idle') return onSignal(type);
    if (type === 'chat') bucket.push(`chat para ${nameOf(data.to)}: ${strip(data.text)}`);
    else if (type === 'dialog') bucket.push(data.dialog ? `diálogo para ${nameOf(data.playerid)}: ${strip(data.dialog.caption)} | ${strip(data.dialog.info).replace(/\n/g, ' / ')}` : `diálogo fechado para ${nameOf(data.playerid)}`);
    else if (type === 'gametext') bucket.push(`gametext para ${nameOf(data.to)}: ${data.text}`);
    else if (type === 'console' && data.kind !== 'hint') bucket.push(`console: ${data.text}`);
    else if (type === 'error') bucket.push(`erro: ${data.message}${data.where ? ` em ${data.where.file}:${data.where.line}` : ''}`);
  };
  const summary = () => w.snapshot().players.map((p) => `${p.name}: $${p.money} · vida ${Math.round(p.health)} · colete ${Math.round(p.armour)} · score ${p.score} · ${STATE_LABEL[p.state] ?? p.state}${p.dialog ? ` · diálogo ${p.dialog.id}` : ''}`);
  w = await createWorld(emit, { cwd });
  await w.load(amx);
  const outputs = [{ step: -1, lines: bucket }];
  bucket = [];
  steps.forEach((st, i) => {
    if (st.type === 'connect') w.connect(st.name);
    else if (st.type === 'chat') w.chat(st.id, st.text);
    else if (st.type === 'dialog') w.dialogResponse(st.id, st.dialogid, st.response, st.listitem, st.inputtext);
    else if (st.type === 'clicktd') w.clickTextdraw(st.id, st.kind, st.tdid);
    else if (st.type === 'canceltd') w.cancelSelect(st.id);
    else if (st.type === 'spawn') w.requestSpawn(st.id);
    else if (st.type === 'kill') w.kill(st.id);
    else if (st.type === 'disconnect') w.disconnect(st.id);
    else if (st.type === 'admin') w.setAdmin(st.id, st.value);
    outputs.push({ step: i, lines: [...bucket, ...summary()] });
    bucket = [];
  });
  w.stop();
  return outputs;
}

export function compareRuns(expected, got) {
  const diffs = [];
  const n = Math.max(expected.length, got.length);
  for (let i = 0; i < n; i++) {
    const a = expected[i]?.lines || [];
    const b = got[i]?.lines || [];
    if (a.length === b.length && a.every((x, k) => x === b[k])) continue;
    const setB = new Set(b);
    const setA = new Set(a);
    diffs.push({ step: (expected[i] || got[i]).step, removed: a.filter((x) => !setB.has(x)), added: b.filter((x) => !setA.has(x)) });
  }
  return diffs;
}

export function describeStep(st) {
  const who = st.who ? `${st.who}` : `id ${st.id}`;
  switch (st.type) {
    case 'connect': return `conectar ${st.name}`;
    case 'chat': return `${who} digita ${st.text}`;
    case 'dialog': return `${who} responde o diálogo ${st.dialogid} (${st.response ? 'botão 1' : 'botão 2'}${st.listitem >= 0 ? `, item ${st.listitem}` : ''}${st.inputtext ? `, "${st.inputtext}"` : ''})`;
    case 'clicktd': return `${who} clica no textdraw ${st.kind === 'player' ? 'do jogador' : 'global'} ${st.tdid}`;
    case 'canceltd': return `${who} aperta Esc na seleção`;
    case 'spawn': return `${who} spawna`;
    case 'kill': return `${who} morre`;
    case 'disconnect': return `${who} desconecta`;
    case 'admin': return `${who} ${st.value ? 'vira' : 'deixa de ser'} admin`;
    default: return st.type;
  }
}
