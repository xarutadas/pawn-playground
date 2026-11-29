import { examples } from './examples.js';
import { loadIncludes } from './includes.js';
import { createEditor, parseIncludes } from './editor.js';
import { drawScene, hitTest, onSprites, SCREEN_W, SCREEN_H } from './textdraw.js';
import { tokenize, reachableFiles } from './tdparse.js';
import { createTdEditor } from './tdeditor.js';
import { parseProgram, expand, playerDims } from './vars.js';
import { analyze } from './hints.js';
import { compareRuns, describeStep } from './scenario.js';
import { fromDirectoryHandle, fromFileList, fromEntries, fromZip, entriesOf, fileOf, readText, writeToDisk, encodeText, detectSetup, isText, isSource, ext, dirname, basename, remember, recall } from './project.js';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'pawn-playground:code';
const SCRATCH = 'gamemode.pwn';
const TREE_LIMIT = 4000;
const HANG_MS = 4000;
const CHAT_LINES = 10;
const NAMES = ['Joao_Silva', 'Ana_Souza', 'Pedro_Lima', 'Bia_Santos', 'Rafa_Costa', 'Lu_Ferreira', 'Caio_Alves', 'Duda_Rocha'];
const NAME_RULE = /^[\w[\]$@=().]{3,24}$/;
const STATES = { 0: 'Seleção de classe', 1: 'A pé', 2: 'Dirigindo', 3: 'Passageiro', 7: 'Morto', 8: 'Spawnado' };
const WEAPONS = { 0: 'Punhos', 4: 'Faca', 22: 'Colt 45', 24: 'Desert Eagle', 25: 'Shotgun', 29: 'MP5', 30: 'AK-47', 31: 'M4', 34: 'Sniper' };
const RUNTIME_HELP = {
  3: 'A pilha encostou no heap. Arrays locais muito grandes costumam causar isso: use static ou variáveis globais para dados grandes.',
  4: 'O código acessou uma posição que não existe no array. Antes de usar um índice, confira se ele está entre 0 e sizeof(array) - 1.',
  7: 'A pilha estourou. Normalmente é uma função que chama a si mesma sem parar, ou arrays locais grandes demais.',
  11: 'Divisão por zero. Confira o valor antes de dividir.',
  19: 'Uma função chamada pelo nome (CallLocalFunction, SetTimer) não existe como public.',
};
const COMPILER_HELP = {
  1: 'Falta um símbolo esperado, geralmente ponto e vírgula, parêntese ou chave.',
  10: 'Declaração inválida. Confira se a linha está dentro de uma função.',
  17: 'Esse nome não foi declarado. Confira a grafia e se a variável foi criada com new.',
  21: 'Esse nome já foi declarado antes.',
  25: 'O cabeçalho da função é diferente do forward/native declarado.',
  29: 'Expressão inválida. Confira operadores e parênteses.',
  33: 'Array usado onde se esperava um valor simples (ou o contrário).',
  35: 'Tipo de argumento errado. Ex.: passar um número onde a função espera um texto.',
  40: 'Dois case com o mesmo valor no switch. Valor 63 é o caractere ?, e costuma ser acento que se perdeu quando o arquivo foi salvo em outra codificação.',
  47: 'Os tamanhos dos arrays não batem.',
  202: 'Número de argumentos diferente do que a função espera.',
  203: 'Variável declarada e nunca usada.',
  204: 'Variável recebe valor mas nunca é lida.',
  209: 'A função deveria retornar um valor (ex.: return 1;).',
  213: 'Tag diferente da esperada. Ex.: Float onde se espera inteiro. Use float() ou floatround().',
  217: 'Indentação inconsistente (misturando espaços e tabs).',
  219: 'Variável local com o mesmo nome de uma global.',
  225: 'Código que nunca é executado (depois de um return).',
};
const GT_COLORS = { r: '#d8383b', g: '#4fa13c', b: '#5560c8', y: '#e2c063', p: '#a86ed8', w: '#e1e1e1', s: '#e1e1e1', l: '#0b0b0b' };

const ui = {
  editor: null,
  worker: null,
  running: false,
  compiled: false,
  everRan: false,
  booting: false,
  snapshot: null,
  lastNames: [],
  selected: null,
  pendingSelect: null,
  chats: new Map(),
  dialogs: new Map(),
  gametexts: new Map(),
  amx: null,
  history: [],
  historyPos: 0,
  hangTimer: 0,
  saveTimer: 0,
  runtimeMarks: [],
  compileOnly: false,
  preparing: false,
  compiledName: 'gamemode.amx',
  project: null,
  setup: null,
  tree: null,
  expanded: new Set(),
  filter: '',
  tabs: [],
  encodings: new Map(),
  closeArmed: 0,
  tdHover: null,
  mode: 'code',
  tde: null,
  program: null,
  coverage: false,
  logpoints: new Map(),
  varsPrev: new Map(),
  varsTimer: 0,
  covTimer: 0,
  varsBlock: null,
  lpWarned: false,
  tests: [],
  recording: null,
  testWait: new Map(),
  testSeq: 0,
};

const RECORDABLE = new Set(['connect', 'chat', 'dialog', 'clicktd', 'canceltd', 'spawn', 'kill', 'disconnect', 'admin']);

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
$('run-kbd').textContent = isMac ? '⌘ ↵' : 'Ctrl ↵';

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function colored(text, base = null) {
  const frag = document.createDocumentFragment();
  const parts = text.split(/\{([0-9a-fA-F]{6})\}/);
  let color = base;
  parts.forEach((part, i) => {
    if (i % 2) { color = '#' + part; return; }
    if (part) frag.append(color ? el('span', { style: `color:${color}` }, part) : document.createTextNode(part));
  });
  return frag;
}

const hexColor = (rgba) => '#' + ((rgba >>> 8) & 0xffffff).toString(16).padStart(6, '0');
const clock = () => new Date().toTimeString().slice(0, 8);
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const bytes = (n) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1).replace('.', ',')} KB`);
const selectedPlayer = () => ui.snapshot?.players.find((p) => p.id === ui.selected) || null;

function post(type, data = {}) {
  if (ui.recording && RECORDABLE.has(type) && ui.worker) {
    const who = ui.snapshot?.players.find((p) => p.id === data.id)?.name;
    ui.recording.steps.push({ type, ...data, ...(who ? { who } : {}) });
    renderTests();
  }
  ui.worker?.postMessage({ type, ...data });
}

function spawnWorker() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => handle(data.type, data.data);
  worker.postMessage({ type: 'logpoints', list: logpointList() });
  worker.postMessage({ type: 'coverage', on: ui.coverage });
  worker.onerror = (e) => {
    e.preventDefault();
    note('error', 'Falha ao iniciar o servidor', e.message || 'Recarregue a página e tente de novo.');
  };
  return worker;
}

async function projectJob() {
  const files = [];
  for (const entry of ui.project.files.values()) {
    if (!isSource(entry.path)) continue;
    const data = ui.editor.edited(entry.path)
      ? new Blob([encodeText(ui.editor.text(entry.path), ui.encodings.get(entry.path) || 'windows-1252')])
      : await entry.file();
    files.push({ path: entry.path, data });
  }
  return { files, main: ui.setup.main, includeDirs: ui.setup.includeDirs, flags: ui.setup.flags };
}

async function currentJob() {
  if (ui.project) return { project: await projectJob() };
  return { source: ui.editor.text(SCRATCH) ?? '' };
}

async function run(compileOnly = false, opts = {}) {
  if (!ui.editor || ui.preparing || ui.booting) return;
  if (Array.isArray(opts.players)) {
    ui.lastNames = opts.players;
    ui.everRan = true;
    ui.snapshot = null;
  }
  if (ui.project && !ui.setup.main) {
    note('error', 'Escolha o arquivo principal', 'Na barra lateral, selecione qual .pwn deve ser compilado.');
    return;
  }
  ui.worker ??= spawnWorker();
  ui.compileOnly = compileOnly;
  if (!compileOnly) {
    if (ui.snapshot && !Array.isArray(opts.players)) ui.lastNames = ui.snapshot.players.map((p) => p.name);
    if (!ui.everRan) ui.lastNames = [NAMES[0]];
    ui.everRan = true;
    ui.chats.clear();
    ui.dialogs.clear();
    clearGameText();
    ui.runtimeMarks = [];
    ui.editor.markers('runtime', []);
    ui.pendingSelect = ui.selected;
  }
  ui.booting = true;
  setRunState('compiling');
  if (ui.project) {
    ui.preparing = true;
    let job;
    try {
      job = await projectJob();
    } catch (e) {
      ui.booting = false;
      setRunState('idle');
      note('error', 'Não foi possível ler os arquivos', e.message);
      return;
    } finally {
      ui.preparing = false;
    }
    line(`Compilando ${ui.setup.main}`, 'system');
    post('run', { project: job, players: ui.lastNames, compileOnly });
  } else {
    line(`Compilando ${SCRATCH}`, 'system');
    post('run', { source: ui.editor.text(SCRATCH) ?? '', players: ui.lastNames, compileOnly });
  }
}

function setRunState(state) {
  const btn = $('run');
  if (state === 'compiling') btn.dataset.busy = '';
  else delete btn.dataset.busy;
  $('run-label').textContent = state === 'compiling' ? 'Compilando' : ui.running ? 'Reiniciar' : 'Rodar';
}

function hang() {
  ui.worker?.terminate();
  ui.worker = null;
  if (!ui.booting && ui.snapshot) ui.lastNames = ui.snapshot.players.map((p) => p.name);
  ui.booting = false;
  ui.running = false;
  ui.snapshot = null;
  ui.dialogs.clear();
  clearGameText();
  setRunState('idle');
  renderAll();
  note('error', 'O servidor travou e foi desligado', 'O código ficou mais de 4 segundos sem terminar. Quase sempre é um laço (while/for) que nunca para. Corrija e rode de novo.');
  selectTab('console');
}

function handle(type, data) {
  switch (type) {
    case 'compiled': return onCompiled(data);
    case 'busy':
      clearTimeout(ui.hangTimer);
      ui.hangTimer = setTimeout(hang, HANG_MS);
      return;
    case 'idle': return clearTimeout(ui.hangTimer);
    case 'ready':
      ui.booting = false;
      return;
    case 'state':
      ui.running = true;
      ui.snapshot = data;
      setRunState('idle');
      scheduleVars();
      scheduleCoverage();
      return renderAll();
    case 'vars': return renderVars(data);
    case 'scenario': {
      const wait = ui.testWait.get(data.id);
      ui.testWait.delete(data.id);
      return wait?.(data);
    }
    case 'coverage': return applyCoverage(data);
    case 'logpoint': return logpointLine(data);
    case 'logpoints':
      if (data.set < data.total && !ui.lpWarned && ui.running) {
        ui.lpWarned = true;
        note('hint', 'Ponto de log sem código', 'Algum ponto de log está numa linha sem instrução (vazia, chave ou declaração). Coloque numa linha com código.');
      }
      return;
    case 'console': return data.kind === 'hint' ? note('hint', 'Dica', data.text) : line(data.text, data.kind);
    case 'chat': {
      const list = ui.chats.get(data.to) || [];
      list.push(data);
      if (list.length > 100) list.shift();
      ui.chats.set(data.to, list);
      if (data.to === ui.selected) renderChat();
      return;
    }
    case 'dialog':
      if (data.dialog) ui.dialogs.set(data.playerid, data.dialog);
      else ui.dialogs.delete(data.playerid);
      if (data.playerid === ui.selected) { renderDialog(); renderViewport(); }
      return;
    case 'gametext':
      ui.gametexts.set(data.to, { ...data, at: performance.now() });
      if (data.to === ui.selected) showGameText(data);
      return;
    case 'error': return onRuntimeError(data);
    case 'missing':
      return note('hint', 'Funções ainda não simuladas', `${data.join(', ')}. Elas existem no servidor real, mas aqui o callback para quando uma delas é chamada.`);
    case 'stopped':
      ui.running = false;
      ui.snapshot = null;
      return renderAll();
  }
}

function logpointList() {
  const list = [];
  for (const [file, lines] of ui.logpoints) for (const line of lines) list.push({ file, line });
  return list;
}

function renderLogpoints() {
  const byPath = {};
  for (const [file, lines] of ui.logpoints) {
    byPath[file] = [...lines].map((line) => ({ line, glyph: 'lp-glyph', hover: 'Ponto de log: quando esta linha rodar, as variáveis locais aparecem no console. Clique para remover.' }));
  }
  ui.editor.decorate('logpoints', byPath);
}

function toggleLogpoint(path, line) {
  if (!ui.logpoints.has(path)) ui.logpoints.set(path, new Set());
  const set = ui.logpoints.get(path);
  if (set.has(line)) set.delete(line); else set.add(line);
  if (!set.size) ui.logpoints.delete(path);
  ui.lpWarned = false;
  renderLogpoints();
  post('logpoints', { list: logpointList() });
}

function logpointLine({ where, vars }) {
  const parts = ui.program ? vars.flatMap((v) => expand(v, ui.program)) : vars.map((v) => ({ name: v.name, value: String(v.value) }));
  const text = parts.length ? parts.map((r) => `${r.name} = ${r.value}`).join('   ') : 'sem variáveis locais aqui';
  const panel = $('console');
  scrollPinned(panel, () => panel.append(el('div', { class: 'line lp' }, el('time', {}, clock()),
    el('span', {}, where ? el('button', { class: 'loc', type: 'button', onclick: () => openAt(where.file, where.line) }, `${where.file}:${where.line}`) : null, ' ', text))));
}

const HINT_LIMIT = 3 * 1024 * 1024;
const hintTimers = new Map();
function scheduleHints(path) {
  if (!/\.(pwn|inc|p)$/i.test(path)) return;
  clearTimeout(hintTimers.get(path));
  hintTimers.set(path, setTimeout(() => {
    const text = ui.editor.text(path);
    if (text == null || text.length > HINT_LIMIT) return;
    try { ui.editor.setHints(path, analyze(text)); } catch {}
  }, 500));
}

const testsKey = () => `pawn-playground:tests:${ui.project ? ui.project.name : 'rascunho'}`;

function loadTests() {
  try { ui.tests = JSON.parse(localStorage.getItem(testsKey()) || '[]'); } catch { ui.tests = []; }
  ui.recording = null;
  renderTests();
}

function saveTests() {
  try { localStorage.setItem(testsKey(), JSON.stringify(ui.tests)); } catch { toast('error', 'Não foi possível salvar os testes', 'O armazenamento do navegador está cheio.'); }
}

async function runScenario(test, purpose) {
  ui.worker ??= spawnWorker();
  const id = `t${++ui.testSeq}`;
  const job = await currentJob();
  return new Promise((resolve) => {
    ui.testWait.set(id, resolve);
    post('scenario', { ...job, steps: test.steps, id, purpose });
  });
}

function startRecording() {
  if (!ui.editor || ui.recording) return;
  ui.recording = { steps: [] };
  run(false, { players: [] });
  selectTab('tests');
  renderTests();
  toast('hint', 'Gravando um teste', 'O servidor reiniciou sem jogadores. Conecte, digite comandos e responda diálogos normalmente. Depois clique em Parar e salvar.');
}

async function stopRecording(name) {
  const rec = ui.recording;
  ui.recording = null;
  if (!rec || !rec.steps.length) { renderTests(); return; }
  const test = { id: Date.now().toString(36), name: name || `Teste ${ui.tests.length + 1}`, steps: rec.steps, expected: null, result: null };
  ui.tests.push(test);
  renderTests();
  const res = await runScenario(test, 'baseline');
  if (!res.ok) {
    ui.tests = ui.tests.filter((t) => t !== test);
    toast('error', 'Não foi possível salvar o teste', res.error);
  } else {
    test.expected = res.outputs;
    test.result = { ok: true, at: Date.now(), diffs: [] };
  }
  saveTests();
  renderTests();
}

async function checkTest(test) {
  test.running = true;
  renderTests();
  const res = await runScenario(test, 'check');
  test.running = false;
  if (!res.ok) test.result = { ok: false, at: Date.now(), error: res.error, diffs: [] };
  else {
    const diffs = compareRuns(test.expected || [], res.outputs);
    test.result = { ok: !diffs.length, at: Date.now(), diffs, got: res.outputs };
  }
  saveTests();
  renderTests();
  return test.result.ok;
}

async function checkAll() {
  let fail = 0;
  for (const t of ui.tests) if (!(await checkTest(t))) fail++;
  toast(fail ? 'error' : 'hint', fail ? `${fail} ${fail === 1 ? 'teste mudou' : 'testes mudaram'}` : 'Todos os testes passaram', fail ? 'Veja na aba Testes o que mudou em cada passo.' : `${ui.tests.length} ${ui.tests.length === 1 ? 'teste' : 'testes'} com o mesmo resultado de antes.`);
}

function renderTests() {
  const panel = $('tests');
  if (!panel) return;
  const count = $('tests-count');
  const failing = ui.tests.filter((t) => t.result && !t.result.ok).length;
  count.textContent = ui.recording ? '●' : failing || '';
  count.className = ui.recording || failing ? 'count' : 'count warn';
  const head = el('div', { class: 'tests-head' });
  if (ui.recording) {
    const name = el('input', { class: 'input', placeholder: `Teste ${ui.tests.length + 1}`, 'aria-label': 'Nome do teste', maxlength: '60' });
    head.append(
      el('span', { class: 'rec' }, el('i'), `Gravando · ${ui.recording.steps.length} ${ui.recording.steps.length === 1 ? 'passo' : 'passos'}`),
      name,
      el('button', { class: 'btn btn-run', type: 'button', onclick: () => stopRecording(name.value.trim()) }, 'Parar e salvar'),
      el('button', { class: 'link', type: 'button', onclick: () => { ui.recording = null; renderTests(); } }, 'Cancelar'));
  } else {
    head.append(
      el('button', { class: 'btn', type: 'button', onclick: startRecording }, el('i', { class: 'rec-dot' }), 'Gravar teste'),
      ui.tests.length ? el('button', { class: 'btn', type: 'button', onclick: checkAll }, 'Rodar todos') : null,
      el('span', { class: 'tests-help' }, 'Grave uma sessão e repita depois de mudar o código para ver o que mudou.'));
  }
  const list = el('div', { class: 'tests-list' });
  if (ui.recording && ui.recording.steps.length) {
    list.append(el('ol', { class: 'steps live' }, ...ui.recording.steps.map((st) => el('li', {}, describeStep(st)))));
  }
  for (const t of ui.tests) {
    const r = t.result;
    const status = t.running ? 'rodando' : !r ? 'sem resultado' : r.ok ? 'passou' : r.error ? 'erro' : 'mudou';
    const item = el('details', { class: `test ${t.running ? '' : r ? (r.ok ? 'ok' : 'fail') : ''}`, open: r && !r.ok ? true : null },
      el('summary', {},
        el('span', { class: 'test-status' }, status),
        el('strong', {}, t.name),
        el('span', { class: 'tests-help' }, `${t.steps.length} ${t.steps.length === 1 ? 'passo' : 'passos'}${r ? ` · ${new Date(r.at).toLocaleTimeString('pt-BR').slice(0, 5)}` : ''}`),
        el('span', { class: 'test-actions' },
          el('button', { class: 'link', type: 'button', onclick: (e) => { e.preventDefault(); checkTest(t); } }, 'Repetir'),
          r && !r.ok && r.got ? el('button', { class: 'link', type: 'button', title: 'Aceitar o resultado novo como o esperado', onclick: (e) => { e.preventDefault(); t.expected = r.got; t.result = { ok: true, at: Date.now(), diffs: [] }; saveTests(); renderTests(); } }, 'Aceitar novo') : null,
          el('button', { class: 'link danger', type: 'button', onclick: (e) => { e.preventDefault(); ui.tests = ui.tests.filter((x) => x !== t); saveTests(); renderTests(); } }, 'Apagar'))),
      el('ol', { class: 'steps' }, ...t.steps.map((st, i) => {
        const d = r?.diffs?.find((x) => x.step === i);
        return el('li', { class: d ? 'changed' : '' }, describeStep(st),
          d ? el('div', { class: 'diff' }, ...d.removed.map((l) => el('pre', { class: 'del' }, '- ' + l)), ...d.added.map((l) => el('pre', { class: 'add' }, '+ ' + l))) : null);
      })),
      r?.diffs?.find((x) => x.step === -1) ? el('div', { class: 'diff' }, el('p', { class: 'tests-help' }, 'Ao ligar o servidor:'), ...r.diffs.find((x) => x.step === -1).removed.map((l) => el('pre', { class: 'del' }, '- ' + l)), ...r.diffs.find((x) => x.step === -1).added.map((l) => el('pre', { class: 'add' }, '+ ' + l))) : null,
      r?.error ? el('p', { class: 'tests-help' }, r.error) : null);
    list.append(item);
  }
  if (!ui.tests.length && !ui.recording) list.append(el('p', { class: 'empty' }, 'Nenhum teste gravado ainda.'));
  panel.replaceChildren(head, list);
}

async function refreshProgram() {
  try {
    ui.program = parseProgram(await tdHost.loadSources());
  } catch {
    ui.program = null;
  }
}

function scheduleVars() {
  if ($('inspector').hidden || !ui.running) return;
  clearTimeout(ui.varsTimer);
  ui.varsTimer = setTimeout(() => post('vars', { id: ui.selected ?? -1, playerDims: ui.program ? playerDims(ui.program) : [50, 100, 200, 300, 500, 1000] }), 120);
}

function scheduleCoverage() {
  if (!ui.coverage || !ui.running) return;
  clearTimeout(ui.covTimer);
  ui.covTimer = setTimeout(() => post('covget'), 200);
}

function applyCoverage(map) {
  if (!ui.coverage) return;
  const byPath = {};
  for (const [path, lines] of Object.entries(map)) {
    byPath[path] = Object.entries(lines).map(([line, n]) => ({ line: +line, lines: n ? 'cov-hit' : 'cov-miss', lineHover: n ? `Executou ${n} ${n === 1 ? 'vez' : 'vezes'}` : 'Ainda não executou' }));
  }
  ui.editor.decorate('coverage', byPath);
}

function varsBlock() {
  if (ui.varsBlock) return ui.varsBlock;
  const filter = el('input', { class: 'input', type: 'search', placeholder: 'Filtrar variáveis', 'aria-label': 'Filtrar variáveis' });
  const body = el('div', { class: 'vars-body' });
  ui.varsBlock = el('section', { class: 'vars' }, el('div', { class: 'vars-head' }, el('h3', {}, 'Variáveis'), filter), body);
  ui.varsBlock.body = body;
  ui.varsBlock.filter = filter;
  filter.addEventListener('input', () => ui.varsLast && renderVars(ui.varsLast, false));
  return ui.varsBlock;
}

function renderVars(data, flash = true) {
  ui.varsLast = data;
  const block = varsBlock();
  const q = block.filter.value.trim().toLowerCase();
  const own = ui.program?.globals;
  const list = data.list.filter((v) => !own || own.has(v.name));
  const rows = list.flatMap((v) => expand(v, ui.program || { enums: new Map() }).map((r) => ({ ...r, player: v.pick !== null && v.pick !== undefined })));
  const shown = rows.filter((r) => !q || r.name.toLowerCase().includes(q));
  const p = selectedPlayer();
  const section = (title, items) => items.length ? [el('h4', {}, title), ...items.map((r) => {
    const changed = flash && ui.varsPrev.has(r.name) && ui.varsPrev.get(r.name) !== r.value;
    return el('div', { class: `var${changed ? ' changed' : ''}` }, el('span', { class: 'vn', title: r.name }, r.name), el('span', { class: 'vv', title: r.value }, r.value));
  })] : [];
  const playerRows = shown.filter((r) => r.player);
  const globalRows = shown.filter((r) => !r.player);
  block.body.replaceChildren(
    ...section(p ? `Do jogador ${p.name} (${p.id})` : 'Do jogador', playerRows),
    ...section('Globais', globalRows),
    ...(shown.length ? [] : [el('p', { class: 'empty' }, rows.length ? 'Nenhuma variável com esse nome.' : 'Nenhuma variável global no código ainda.')]),
  );
  for (const r of rows) ui.varsPrev.set(r.name, r.value);
}

function onCompiled({ ok, messages, amx, ms, name }) {
  if (ok) refreshProgram();
  ui.compiled = true;
  ui.amx = ok ? amx : null;
  ui.compiledName = name || 'gamemode.amx';
  $('download').disabled = !ok;
  $('download').title = ok ? `Baixar ${ui.compiledName}` : 'Baixar o .amx compilado';
  const errors = messages.filter((m) => m.kind === 'error');
  const warnings = messages.filter((m) => m.kind === 'warning');
  ui.editor.markers('pawn', messages.filter((m) => !m.builtin && m.line));
  renderProblems(messages);
  if (ok) {
    const w = warnings.length ? `, ${warnings.length} ${warnings.length === 1 ? 'aviso' : 'avisos'}` : '';
    line(`${ui.compiledName} compilado em ${ms} ms (${bytes(amx.length)})${w}`, 'ok');
    $('status-build').textContent = `Compilado em ${ms} ms · ${bytes(amx.length)}`;
    if (ui.compileOnly) {
      setRunState('idle');
      if (warnings.length) selectTab('problems');
    } else if (!ui.snapshot) ui.running = true;
  } else {
    ui.booting = false;
    setRunState('idle');
    if (!ui.compileOnly) {
      ui.running = false;
      ui.snapshot = null;
      renderAll();
    }
    const n = errors.length || 1;
    note('error', `Não compilou: ${n} ${n === 1 ? 'erro' : 'erros'}`, 'Veja a aba Problemas. Clique em um erro para ir até a linha.');
    $('status-build').textContent = `${n} ${n === 1 ? 'erro' : 'erros'} de compilação`;
    selectTab('problems');
  }
}

function onRuntimeError(e) {
  if (!e.where && !e.code && !e.native) return note('error', 'Erro', e.message);
  const title = e.native ? `Erro em ${e.native}` : e.message;
  const help = e.missing
    ? `${e.native} existe no servidor real, mas ainda não é simulada aqui. O callback parou nesta chamada.`
    : e.native ? e.message : RUNTIME_HELP[e.code] || '';
  const where = e.where && e.where.line ? e.where : null;
  note('error', title, help, where);
  if (where && !where.builtin) {
    ui.runtimeMarks.push({ file: where.file, line: where.line, kind: 'error', text: `${title}${help ? '\n' + help : ''}` });
    ui.editor.markers('runtime', ui.runtimeMarks);
  }
}

function scrollPinned(panel, fn) {
  const pinned = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 40;
  fn();
  while (panel.childElementCount > 600) panel.firstElementChild.remove();
  if (pinned) panel.scrollTop = panel.scrollHeight;
}

function line(text, kind = 'print') {
  const panel = $('console');
  scrollPinned(panel, () => panel.append(el('div', { class: `line ${kind}` }, el('time', {}, clock()), el('span', {}, text))));
}

function note(kind, title, text, where = null) {
  const panel = $('console');
  const loc = where && el('button', { class: 'loc', type: 'button', onclick: () => openAt(where.file, where.line), disabled: where.builtin },
    `${where.file}:${where.line}${where.fn && where.fn !== '?' ? ` em ${where.fn}` : ''}`);
  scrollPinned(panel, () => panel.append(el('div', { class: `note ${kind}`, role: kind === 'error' ? 'alert' : null },
    el('strong', {}, title), loc, text ? el('p', {}, text) : null)));
}

function renderProblems(messages) {
  const panel = $('problems');
  const count = $('problem-count');
  const errors = messages.filter((m) => m.kind === 'error').length;
  const warnings = messages.length - errors;
  count.textContent = errors || warnings || '';
  count.className = errors ? 'count' : 'count warn';
  panel.replaceChildren();
  if (!messages.length) {
    panel.append(el('p', { class: 'empty' }, 'Nenhum erro ou aviso do compilador.'));
    return;
  }
  for (const m of messages) {
    const own = m.file === ui.editor.active();
    const where = m.file && !own ? el('small', { class: 'file' }, m.builtin ? `${m.file} (include do Playground)` : m.file) : null;
    panel.append(el('button', { class: `problem ${m.kind}`, type: 'button', onclick: () => !m.builtin && m.line && openAt(m.file, m.line) },
      el('span', { class: 'k' }, m.kind === 'error' ? 'erro' : 'aviso'),
      el('span', { class: 'l' }, m.line ? `linha ${m.line}` : ''),
      el('span', {}, where, m.text, COMPILER_HELP[m.code] ? el('small', {}, COMPILER_HELP[m.code]) : null)));
  }
}

function renderAll() {
  const players = ui.snapshot?.players || [];
  if (ui.pendingSelect !== null && players.some((p) => p.id === ui.pendingSelect)) {
    ui.selected = ui.pendingSelect;
    ui.pendingSelect = null;
  }
  if (!players.some((p) => p.id === ui.selected)) ui.selected = players[0]?.id ?? null;
  renderPlayers();
  renderViewport();
  renderChat();
  renderDialog();
  renderInspector();
  renderStatus();
}

function select(id) {
  if (ui.selected === id) return;
  ui.selected = id;
  clearGameText();
  const gt = ui.gametexts.get(id);
  if (gt && performance.now() - gt.at < gt.time) showGameText({ ...gt, time: gt.time - (performance.now() - gt.at) });
  renderAll();
}

function renderPlayers() {
  const players = ui.snapshot?.players || [];
  $('player-list').replaceChildren(...players.map((p) => el('li', {},
    el('button', { class: 'chip', type: 'button', 'aria-pressed': String(p.id === ui.selected), style: `--c:${hexColor(p.color)}`, onclick: () => select(p.id), title: `Ver o jogo como ${p.name}` },
      el('i'), p.name, el('b', {}, p.id)))));
  const input = $('connect-name');
  input.disabled = !ui.running;
  input.nextElementSibling.disabled = !ui.running;
  const used = new Set(players.map((p) => p.name));
  input.placeholder = NAMES.find((n) => !used.has(n)) || 'Nome_Sobrenome';
  const p = selectedPlayer();
  $('player-actions').hidden = !p;
  if (p) {
    const [spawn, kill, admin] = $('player-actions').children;
    spawn.disabled = p.state !== 0;
    kill.disabled = p.state === 0 || p.state === 7;
    admin.setAttribute('aria-pressed', String(!!p.admin));
  }
}

function renderViewport() {
  const p = selectedPlayer();
  const players = ui.snapshot?.players || [];
  const empty = $('vp-empty');
  const action = $('vp-action');
  if (!ui.running) {
    empty.hidden = false;
    $('vp-title').textContent = 'Servidor desligado';
    $('vp-text').textContent = 'Escreva seu script e aperte Rodar para compilar e ligar o servidor.';
    action.textContent = 'Rodar';
    action.onclick = run;
  } else if (!players.length) {
    empty.hidden = false;
    $('vp-title').textContent = 'Ninguém conectado';
    $('vp-text').textContent = 'Conecte um jogador para testar comandos, chat e diálogos.';
    action.textContent = 'Conectar jogador';
    action.onclick = () => connect();
  } else empty.hidden = true;

  const vp = $('viewport');
  if (p?.state === 7) vp.dataset.dead = ''; else delete vp.dataset.dead;
  $('hud').hidden = !p;
  if (p) {
    $('hud-money').textContent = `${p.money < 0 ? '-' : ''}$${String(Math.abs(p.money)).padStart(8, '0')}`;
    $('hud-money').classList.toggle('neg', p.money < 0);
    $('hud-health').firstElementChild.style.width = `${Math.max(0, Math.min(100, p.health))}%`;
    $('hud-armour').hidden = p.armour <= 0;
    $('hud-armour').firstElementChild.style.width = `${Math.max(0, Math.min(100, p.armour))}%`;
    $('hud-meta').textContent = `${p.name} · id ${p.id}`;
  }
  $('classbar').hidden = !p || p.state !== 0 || ui.dialogs.has(p.id);
  renderTextdraws();
  const input = $('chat-input');
  input.disabled = !p;
  $('chat-label').textContent = p ? `${p.name}:` : 'Chat';
}

const tdKey = (td) => (td ? `${td.kind}:${td.id}` : null);

document.fonts?.load('700 16px Jost').then(() => renderTextdraws(), () => {});
onSprites(() => renderTextdraws());

function renderTextdraws() {
  const canvas = $('td-canvas');
  const vp = $('viewport');
  const p = selectedPlayer();
  const w = vp.clientWidth;
  const h = vp.clientHeight;
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const selecting = !!p && p.tdSelect !== null && p.tdSelect !== undefined;
  canvas.classList.toggle('selecting', selecting);
  if (!selecting) ui.tdHover = null;
  canvas.classList.toggle('hovering', !!ui.tdHover);
  if (!p?.textdraws?.length) return;
  const hover = p.textdraws.find((td) => tdKey(td) === ui.tdHover) || null;
  drawScene(ctx, p.textdraws, { width: w, height: h, hover, hoverColor: selecting ? p.tdSelect : null });
}

function tdAt(e) {
  const p = selectedPlayer();
  if (!p?.textdraws?.length) return null;
  const canvas = $('td-canvas');
  const r = canvas.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * SCREEN_W;
  const y = ((e.clientY - r.top) / r.height) * SCREEN_H;
  return hitTest(canvas.getContext('2d'), p.textdraws, x, y, (td) => td.selectable);
}

function renderChat() {
  const list = (ui.chats.get(ui.selected) || []).slice(-CHAT_LINES);
  $('chat').replaceChildren(...list.map((m) => el('li', {}, colored(m.text, '#' + m.color))));
}

function renderDialog() {
  const layer = $('dialog-layer');
  layer.replaceChildren();
  const d = ui.dialogs.get(ui.selected);
  if (!d) return;
  const pid = ui.selected;
  const isList = d.style === 2 || d.style === 4 || d.style === 5;
  const rows = d.info.replace(/\n+$/, '').split('\n');
  let chosen = 0;
  let input = null;
  let listEl = null;

  const respond = (response) => {
    const inputtext = input ? input.value : '';
    post('dialog', { id: pid, dialogid: d.id, response, listitem: isList ? chosen : -1, inputtext });
    ui.dialogs.delete(pid);
    renderDialog();
    renderViewport();
  };

  const body = el('div', { class: 'dialog-body' });
  if (isList) {
    const header = d.style === 5 ? rows.shift() : null;
    const cols = Math.max(1, ...rows.map((r) => r.split('\t').length), header ? header.split('\t').length : 1);
    const template = cols > 1 ? `minmax(0, 1.6fr) repeat(${cols - 1}, minmax(0, 1fr))` : '1fr';
    const cells = (row) => row.split('\t').map((c) => el('span', {}, colored(c)));
    listEl = el('ul', { class: 'dialog-list', role: 'listbox', tabindex: '0', 'aria-label': d.caption, style: `--cols:${template}` });
    if (header) body.append(el('ul', { class: 'dialog-list', style: `--cols:${template};padding-bottom:0` }, el('li', { class: 'head' }, cells(header))));
    const items = rows.map((row, i) => el('li', {
      role: 'option',
      'aria-selected': String(i === 0),
      onclick: () => setChosen(i),
      ondblclick: () => respond(1),
    }, cells(row)));
    const setChosen = (i) => {
      chosen = Math.max(0, Math.min(items.length - 1, i));
      items.forEach((it, j) => it.setAttribute('aria-selected', String(j === chosen)));
      items[chosen]?.scrollIntoView({ block: 'nearest' });
    };
    listEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); setChosen(chosen + 1); }
      if (e.key === 'ArrowUp') { e.preventDefault(); setChosen(chosen - 1); }
    });
    listEl.append(...items);
    body.style.padding = '4px 0';
    body.append(listEl);
  } else {
    body.append(colored(d.info));
    if (d.style === 1 || d.style === 3) {
      input = el('input', { class: 'dialog-input', type: d.style === 3 ? 'password' : 'text', 'aria-label': d.caption, maxlength: '128', spellcheck: 'false' });
      body.append(input);
    }
  }

  const buttons = el('div', { class: 'dialog-buttons' },
    el('button', { type: 'button', onclick: () => respond(1) }, colored(d.button1 || 'OK')),
    d.button2 ? el('button', { type: 'button', onclick: () => respond(0) }, colored(d.button2)) : null);

  const box = el('div', { class: 'dialog', role: 'dialog', 'aria-label': d.caption.replace(/\{[0-9a-fA-F]{6}\}/g, '') },
    el('div', { class: 'dialog-caption' }, colored(d.caption)), body, buttons);
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); respond(1); }
    if (e.key === 'Escape') { e.preventDefault(); respond(0); }
  });
  layer.append(box);
  (input || listEl || buttons.firstElementChild).focus({ preventScroll: true });
}

function tilde(text) {
  const frag = document.createDocumentFragment();
  let color = GT_COLORS.w;
  let light = 0;
  for (const part of text.split(/(~[a-zA-Z]~)/)) {
    const code = part.match(/^~([a-zA-Z])~$/)?.[1]?.toLowerCase();
    if (code) {
      if (code === 'n') frag.append(el('br'));
      else if (code === 'h') light++;
      else if (GT_COLORS[code]) { color = GT_COLORS[code]; light = 0; }
      continue;
    }
    if (part) frag.append(el('span', { style: `color:${color};filter:brightness(${1 + light * 0.25})` }, part));
  }
  return frag;
}

function clearGameText() {
  $('gametext').replaceChildren();
}

function showGameText({ text, time, style }) {
  const slot = style === 0 || style === 2 ? 'big' : style === 6 ? 'top' : 'low';
  const host = $('gametext');
  host.querySelector(`.gt.${slot}`)?.remove();
  const node = el('p', { class: `gt ${slot}`, 'aria-live': 'polite' }, tilde(text));
  host.append(node);
  setTimeout(() => node.classList.add('out'), Math.max(100, time - 350));
  setTimeout(() => node.remove(), Math.max(200, time));
}

function renderInspector() {
  const panel = $('inspector');
  panel.replaceChildren();
  const s = ui.snapshot;
  if (!s) {
    panel.append(el('p', { class: 'empty' }, 'Ligue o servidor para ver o estado dos jogadores.'));
    return;
  }
  const grid = el('dl', { class: 'inspector' });
  const row = (k, v) => grid.append(el('div', {}, el('dt', {}, k), el('dd', {}, String(v))));
  const p = selectedPlayer();
  if (p) {
    grid.append(el('h3', {}, `Jogador ${p.id}`));
    row('Nome', p.name);
    row('Estado', STATES[p.state] ?? p.state);
    row('Dinheiro', `$${p.money}`);
    row('Vida', fmt(p.health));
    row('Colete', fmt(p.armour));
    row('Score', p.score);
    row('Skin', p.skin);
    row('Posição', `${fmt(p.x)}, ${fmt(p.y)}, ${fmt(p.z)}`);
    row('Ângulo', fmt(p.angle));
    row('Interior', p.interior);
    row('Mundo virtual', p.world);
    row('Veículo', p.vehicle || 'nenhum');
    row('Arma', WEAPONS[p.weapon] ?? p.weapon);
    row('Cor', hexColor(p.color).toUpperCase());
    row('Admin RCON', p.admin ? 'sim' : 'não');
    row('Procurado', p.wanted);
    const pvars = Object.entries(p.pvars);
    grid.append(el('h3', {}, 'PVars'));
    if (!pvars.length) row('nenhuma', '');
    for (const [k, v] of pvars) row(k, typeof v === 'object' ? fmt(v.float) : typeof v === 'string' ? `"${v}"` : v);
  }
  grid.append(el('h3', {}, 'Servidor'));
  row('Modo de jogo', s.gamemodeText);
  row('Jogadores', s.players.length);
  row('Timers ativos', s.timers);
  row('Veículos', s.vehicles);
  panel.append(varsBlock(), grid);
}

function renderStatus() {
  const n = ui.snapshot?.players.length || 0;
  const status = $('status-server');
  status.className = ui.running ? 'on' : '';
  status.textContent = ui.running ? `Servidor ligado · ${n} ${n === 1 ? 'jogador' : 'jogadores'}` : 'Servidor desligado';
}

function selectTab(name) {
  if (name === 'inspector') setTimeout(scheduleVars);
  for (const tab of document.querySelectorAll('.dock [role="tab"]')) {
    const on = tab.getAttribute('aria-controls') === name;
    tab.setAttribute('aria-selected', String(on));
    $(tab.getAttribute('aria-controls')).hidden = !on;
  }
  $('clear').hidden = name !== 'console';
}

function connect(name) {
  if (!ui.running) return;
  const used = new Set((ui.snapshot?.players || []).map((p) => p.name.toLowerCase()));
  name = (name || $('connect-name').value.trim() || $('connect-name').placeholder).trim();
  if (!NAME_RULE.test(name)) return note('hint', 'Nome inválido', 'Use de 3 a 24 caracteres: letras, números e _ [ ] ( ) $ @ . =');
  if (used.has(name.toLowerCase())) return note('hint', 'Nome em uso', `Já existe um jogador chamado ${name}.`);
  $('connect-name').value = '';
  const free = [...Array(50).keys()].find((i) => !(ui.snapshot?.players || []).some((p) => p.id === i));
  ui.pendingSelect = free ?? null;
  post('connect', { name });
}

async function encode(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const buf = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = '';
  for (const b of buf) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function decode(code) {
  const bin = atob(code.replace(/-/g, '+').replace(/_/g, '/'));
  const stream = new Blob([Uint8Array.from(bin, (c) => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

function drawSkyline() {
  const svg = $('skyline');
  const ns = 'http://www.w3.org/2000/svg';
  let seed = 1337;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const layer = (fill, minH, maxH, peak, windows) => {
    const g = document.createElementNS(ns, 'g');
    for (let x = -10; x < 1210;) {
      const w = 26 + rand() * 62;
      const center = 1 - Math.min(1, Math.abs(x - 760) / 520);
      const h = minH + rand() * (maxH - minH) * (0.45 + center * peak);
      const r = document.createElementNS(ns, 'rect');
      Object.entries({ x, y: 240 - h, width: w + 1, height: h, fill }).forEach(([k, v]) => r.setAttribute(k, v));
      g.append(r);
      if (windows) {
        for (let wy = 240 - h + 8; wy < 232; wy += 9) {
          for (let wx = x + 5; wx < x + w - 6; wx += 8) {
            if (rand() < 0.1) {
              const lit = document.createElementNS(ns, 'rect');
              Object.entries({ x: wx, y: wy, width: 3, height: 4, fill: '#f6c57a', opacity: (0.35 + rand() * 0.4).toFixed(2) }).forEach(([k, v]) => lit.setAttribute(k, v));
              g.append(lit);
            }
          }
        }
      }
      if (rand() < 0.08 && h > 120) {
        const mast = document.createElementNS(ns, 'rect');
        Object.entries({ x: x + w / 2, y: 240 - h - 22, width: 2, height: 22, fill }).forEach(([k, v]) => mast.setAttribute(k, v));
        g.append(mast);
      }
      x += w + (rand() < 0.2 ? 6 : 0);
    }
    svg.append(g);
  };
  layer('#5a3446', 30, 120, 0.9, false);
  layer('#2c1b2b', 22, 150, 1.4, false);
  layer('#160f18', 14, 110, 1.1, true);
}

function flash(text) {
  $('saved').textContent = text;
  clearTimeout(ui.flashTimer);
  ui.flashTimer = setTimeout(() => ($('saved').textContent = ''), 4000);
}

function sortPaths(a, b) {
  return a.localeCompare(b, 'pt-BR', { sensitivity: 'base', numeric: true });
}

function buildTree(paths) {
  const root = { name: '', path: '', dirs: new Map(), files: [] };
  for (const path of paths) {
    const parts = path.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const sub = parts.slice(0, i + 1).join('/');
      if (!node.dirs.has(parts[i])) node.dirs.set(parts[i], { name: parts[i], path: sub, dirs: new Map(), files: [] });
      node = node.dirs.get(parts[i]);
    }
    node.files.push(path);
  }
  return root;
}

function fileRow(path, depth, label = basename(path)) {
  const entry = ui.project.files.get(path);
  const text = isText(entry);
  const isMain = path === ui.setup.main;
  const dirty = ui.editor.dirty(path);
  return el('button', {
    class: `row${text ? '' : ' binary'}`,
    type: 'button',
    role: 'treeitem',
    style: `--d:${depth}`,
    'aria-current': String(path === ui.editor.active()),
    title: text ? (ext(path) === 'pwn' ? `${path}\nBotão direito: definir como arquivo principal` : path) : `${path} (não dá para abrir aqui)`,
    onclick: () => text && openFile(path),
    oncontextmenu: (e) => {
      if (ext(path) !== 'pwn') return;
      e.preventDefault();
      setMain(path);
    },
  },
  el('span', { class: 'spacer' }),
  el('span', { class: 'name' }, label),
  dirty ? el('span', { class: 'dot', 'aria-label': 'alterado' }, '●') : null,
  isMain ? el('span', { class: 'main' }, 'principal') : text ? null : el('span', { class: 'meta' }, size(entry.size)));
}

function size(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

function renderTree() {
  if (!ui.project) return;
  const tree = $('tree');
  const rows = [];
  const q = ui.filter.trim().toLowerCase();
  if (q) {
    const hits = [...ui.project.files.keys()].filter((p) => p.toLowerCase().includes(q)).sort(sortPaths);
    for (const path of hits.slice(0, 400)) {
      const row = fileRow(path, 0);
      row.querySelector('.name').after(el('span', { class: 'path' }, dirname(path)));
      rows.push(row);
    }
    if (!hits.length) rows.push(el('p', { class: 'empty' }, 'Nenhum arquivo com esse nome.'));
    if (hits.length > 400) rows.push(el('p', { class: 'empty' }, `Mostrando 400 de ${hits.length}. Refine o filtro.`));
  } else {
    const walk = (node, depth) => {
      for (const dir of [...node.dirs.values()].sort((a, b) => sortPaths(a.name, b.name))) {
        if (rows.length > TREE_LIMIT) return;
        const open = ui.expanded.has(dir.path);
        rows.push(el('button', {
          class: 'row dir', type: 'button', role: 'treeitem', style: `--d:${depth}`, 'aria-expanded': String(open),
          onclick: () => { if (open) ui.expanded.delete(dir.path); else ui.expanded.add(dir.path); renderTree(); },
        }, el('span', { class: 'caret', 'aria-hidden': 'true' }), el('span', { class: 'name' }, dir.name)));
        if (open) walk(dir, depth + 1);
      }
      for (const path of node.files.sort(sortPaths)) {
        if (rows.length > TREE_LIMIT) return;
        rows.push(fileRow(path, depth));
      }
    };
    walk(ui.tree, 0);
    if (rows.length > TREE_LIMIT) rows.push(el('p', { class: 'empty' }, 'Pasta grande demais para listar inteira. Use o filtro.'));
  }
  const top = tree.scrollTop;
  tree.replaceChildren(...rows);
  tree.scrollTop = top;
}

function renderTabs() {
  const host = $('tabs');
  const tabs = ui.project ? ui.tabs : [SCRATCH];
  const active = ui.editor.active();
  host.replaceChildren(...tabs.map((path) => {
    const dirty = ui.project && ui.editor.dirty(path);
    return el('button', {
      class: `ftab${dirty ? ' dirty' : ''}`, role: 'tab', type: 'button', 'aria-selected': String(path === active), title: path,
      onclick: (e) => {
        if (e.target.closest('.x')) return closeTab(path);
        if (ui.project) openFile(path);
      },
      onauxclick: (e) => e.button === 1 && ui.project && closeTab(path),
    }, basename(path), ui.project ? el('span', { class: 'x', 'aria-label': `Fechar ${basename(path)}` }, el('span', {}, '×')) : null);
  }));
  host.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  $('download-file').hidden = !ui.project || ui.project.source === 'disk' || !active;
}

async function openFile(path) {
  const entry = ui.project?.files.get(path);
  if (!entry || !isText(entry)) return false;
  if (!ui.editor.has(path)) {
    let read;
    try {
      read = await readText(entry);
    } catch (e) {
      note('error', `Não foi possível abrir ${basename(path)}`, e.message || String(e));
      return false;
    }
    const { text, encoding } = read;
    ui.encodings.set(path, encoding);
    ui.editor.open(path, text);
    scheduleHints(path);
  } else ui.editor.open(path);
  if (!ui.tabs.includes(path)) ui.tabs.push(path);
  for (let d = dirname(path); d; d = dirname(d)) ui.expanded.add(d);
  renderTabs();
  renderTree();
  return true;
}

async function openAt(path, line) {
  if (!path) return;
  if (!ui.project) {
    if (path === SCRATCH) ui.editor.reveal(line);
    return;
  }
  if (await openFile(path)) ui.editor.reveal(line);
}

function closeTab(path) {
  const i = ui.tabs.indexOf(path);
  if (i < 0) return;
  ui.tabs.splice(i, 1);
  ui.editor.close(path);
  if (ui.editor.active() === path || !ui.editor.active()) {
    const next = ui.tabs[Math.min(i, ui.tabs.length - 1)];
    if (next) openFile(next);
  }
  renderTabs();
  renderTree();
}

async function save(path) {
  if (!ui.project || !path) return;
  const entry = ui.project.files.get(path);
  if (!entry) return;
  if (ui.project.source === 'disk') {
    try {
      const ok = await writeToDisk(entry, encodeText(ui.editor.text(path), ui.encodings.get(path) || 'windows-1252'));
      if (!ok) return flash('Sem permissão para gravar na pasta');
      ui.editor.markSaved(path);
      entry.size = (await entry.file()).size;
      flash(`${basename(path)} salvo no disco`);
    } catch (e) {
      note('error', `Não foi possível salvar ${basename(path)}`, e.message);
    }
  } else {
    ui.editor.markSaved(path);
    flash('Guardado nesta aba. Use Baixar arquivo para levar ao computador.');
  }
  renderTabs();
  renderTree();
}

function downloadFile(path) {
  const text = ui.editor.text(path);
  if (text == null) return;
  const url = URL.createObjectURL(new Blob([encodeText(text, ui.encodings.get(path) || 'windows-1252')]));
  el('a', { href: url, download: basename(path) }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const setupKey = (name) => `pawn-playground:project:${name}`;
function persistSetup() {
  localStorage.setItem(setupKey(ui.project.name), JSON.stringify({ main: ui.setup.main, flags: ui.setup.flags }));
}

function setMain(path) {
  ui.setup.main = path;
  $('main-file').value = path;
  persistSetup();
  renderTree();
  flash(`Principal: ${path}`);
}

function renderMainSelect() {
  const pwn = [...ui.project.files.keys()].filter((p) => ext(p) === 'pwn').sort((a, b) => {
    const rank = (p) => (/^gamemodes\/[^/]+$/.test(p) ? 0 : /^(gamemodes|filterscripts)\//.test(p) ? 1 : 2);
    return rank(a) - rank(b) || sortPaths(a, b);
  });
  const select = $('main-file');
  select.replaceChildren(...(pwn.length ? pwn.map((p) => el('option', { value: p }, p)) : [el('option', { value: '' }, 'Nenhum .pwn encontrado')]));
  select.value = ui.setup.main || '';
}

async function openProject(load) {
  if (ui.project && !(await closeProject({ scratch: false }))) return;
  if (!ui.project && ui.editor.has(SCRATCH)) localStorage.setItem(STORAGE_KEY, ui.editor.text(SCRATCH));
  line('Lendo os arquivos do projeto', 'system');
  let project;
  try {
    project = await load();
  } catch (e) {
    if (e?.name !== 'AbortError') note('error', 'Não foi possível abrir o projeto', e.message || String(e));
    return;
  }
  if (!project || !project.files.size) {
    note('hint', 'Pasta vazia', 'Não encontrei arquivos nessa pasta.');
    return;
  }
  const detected = await detectSetup(project);
  const stored = JSON.parse(localStorage.getItem(setupKey(project.name)) || 'null');
  ui.project = project;
  ui.setup = {
    main: stored?.main && project.files.has(stored.main) ? stored.main : detected.main,
    includeDirs: detected.includeDirs,
    flags: stored?.flags ?? detected.flags,
  };
  ui.tree = buildTree([...project.files.keys()]);
  ui.expanded = new Set();
  ui.filter = '';
  ui.tabs = [];
  ui.encodings.clear();
  ui.editor.closeAll();
  stopServer();
  document.body.classList.add('project');
  $('editor-pane').classList.add('has-project');
  $('files').hidden = false;
  $('project-name').textContent = project.name;
  $('project-name').title = project.name;
  $('flags').value = ui.setup.flags;
  $('file-filter').value = '';
  $('files-foot').textContent = `${project.files.size.toLocaleString('pt-BR')} arquivos · ${project.source === 'disk' ? 'Ctrl+S salva direto no disco' : 'edições ficam só nesta aba'}${project.truncated ? ' · lista cortada' : ''}`;
  renderMainSelect();
  if (ui.setup.main) await openFile(ui.setup.main);
  else renderTree();
  renderTabs();
  $('status-right').textContent = project.name;
  const inc = ui.setup.includeDirs.length ? ui.setup.includeDirs.join(', ') : 'nenhuma pasta de includes encontrada';
  line(`Projeto ${project.name}: ${project.files.size} arquivos. Principal: ${ui.setup.main || 'não encontrado'}. Includes: ${inc}.`, 'system');
  note('hint', 'Os arquivos não saem do seu computador', 'Tudo é lido e compilado aqui no navegador. Compilar gera o .amx e mostra os erros. Rodar liga o servidor simulado, mas funções de plugins (MySQL, streamer...) não são simuladas.');
  if (project.dirHandle) remember('lastDir', project.dirHandle);
  renderReopen();
  loadTests();
  if (ui.mode === 'td') ui.tde?.open();
}

async function closeProject({ scratch = true } = {}) {
  if (!ui.project) return true;
  const dirty = ui.tabs.filter((p) => ui.editor.dirty(p));
  if (dirty.length && Date.now() - ui.closeArmed > 4000) {
    ui.closeArmed = Date.now();
    $('close-project').textContent = 'Descartar alterações?';
    setTimeout(() => ($('close-project').textContent = 'Fechar'), 4000);
    flash(`${dirty.length} ${dirty.length === 1 ? 'arquivo não salvo' : 'arquivos não salvos'}`);
    return false;
  }
  ui.closeArmed = 0;
  $('close-project').textContent = 'Fechar';
  ui.project = null;
  ui.setup = null;
  ui.tabs = [];
  ui.editor.closeAll();
  stopServer();
  document.body.classList.remove('project');
  $('editor-pane').classList.remove('has-project');
  $('files').hidden = true;
  $('status-right').textContent = 'Pawn 3.10.11 · compatível com SA-MP e open.mp';
  if (scratch) {
    ui.editor.open(SCRATCH, localStorage.getItem(STORAGE_KEY) || examples[0].code);
    scheduleHints(SCRATCH);
    renderTabs();
    loadTests();
    if (ui.mode === 'td') ui.tde?.open();
  }
  return true;
}

function stopServer() {
  post('stop');
  ui.running = false;
  ui.snapshot = null;
  ui.chats.clear();
  ui.dialogs.clear();
  clearGameText();
  ui.editor.markers('pawn', []);
  ui.editor.markers('runtime', []);
  ui.runtimeMarks = [];
  $('download').disabled = true;
  renderProblems([]);
  setRunState('idle');
  renderAll();
}

async function renderReopen() {
  const old = $('reopen');
  old?.remove();
  if (ui.project || !window.showDirectoryPicker) return;
  const handle = await recall('lastDir');
  if (!handle) return;
  $('open-zip').after(el('button', {
    id: 'reopen', class: 'btn btn-quiet', type: 'button', title: `Reabrir a pasta ${handle.name}`,
    onclick: () => openProject(async () => {
      if ((await handle.queryPermission({ mode: 'read' })) !== 'granted' && (await handle.requestPermission({ mode: 'read' })) !== 'granted') {
        throw Object.assign(new Error('Permissão negada'), { name: 'AbortError' });
      }
      return fromDirectoryHandle(handle);
    }),
  }, `Reabrir ${handle.name}`));
}

function toast(kind, title, text) {
  const node = el('div', { class: `toast ${kind === 'error' ? 'error' : ''}`, role: kind === 'error' ? 'alert' : 'status' }, el('strong', {}, title), text ? el('p', {}, text) : null);
  $('toasts').append(node);
  setTimeout(() => node.remove(), kind === 'error' ? 9000 : 6000);
}

const tdHost = {
  async loadSources() {
    if (!ui.project) return [[SCRATCH, ui.editor.text(SCRATCH) ?? '']];
    if (!ui.setup.main) return [];
    const texts = new Map();
    const read = async (path) => {
      if (texts.has(path)) return texts.get(path);
      let text = null;
      if (ui.editor.has(path)) text = ui.editor.text(path);
      else {
        const entry = ui.project.files.get(path);
        if (entry && isText(entry)) {
          const r = await readText(entry);
          ui.encodings.set(path, r.encoding);
          text = r.text;
        }
      }
      texts.set(path, text);
      return text;
    };
    const files = await reachableFiles(ui.setup.main, async (p) => {
      const t = await read(p);
      return t == null ? null : tokenize(t);
    }, (p) => ui.project.files.has(p), ui.setup.includeDirs);
    return files.filter((f) => texts.get(f) != null).map((f) => [f, texts.get(f)]);
  },
  newGroupTarget: () => (ui.project ? ui.setup.main : SCRATCH),
  async applyFileEdits(file, edits) {
    if (!ui.project) return ui.editor.applyEdits(SCRATCH, edits);
    if (!ui.editor.has(file) && !(await openFile(file))) return false;
    if (!ui.tabs.includes(file)) ui.tabs.push(file);
    const ok = ui.editor.applyEdits(file, edits);
    renderTabs();
    renderTree();
    return ok;
  },
  openAt(file, line) {
    setMode('code');
    openAt(file, line);
  },
  notify(kind, title, text) {
    toast(kind, title, text);
    note(kind === 'error' ? 'error' : 'hint', title, text);
  },
  canSave: () => !!ui.project && ui.project.source === 'disk',
  unsavedFiles: () => (ui.project ? ui.tabs.filter((p) => ui.editor.dirty(p)) : []),
  async saveFiles(files) {
    for (const f of files) await save(f);
  },
};

async function setMode(mode) {
  if (mode === ui.mode || !ui.editor) return;
  ui.mode = mode;
  $('mode-code').setAttribute('aria-selected', String(mode === 'code'));
  $('mode-td').setAttribute('aria-selected', String(mode === 'td'));
  document.querySelector('main.layout').hidden = mode !== 'code';
  $('td-workspace').hidden = mode !== 'td';
  if (mode === 'td') {
    ui.tde ??= createTdEditor($('td-workspace'), tdHost);
    try {
      await ui.tde.open();
    } catch (e) {
      toast('error', 'Não foi possível ler os textdraws', e.message);
    }
  } else {
    ui.editor.layout();
    ui.editor.focus();
  }
}

function bind() {
  $('mode-code').addEventListener('click', () => setMode('code'));
  $('cov-toggle').addEventListener('click', () => {
    ui.coverage = !ui.coverage;
    $('cov-toggle').setAttribute('aria-pressed', String(ui.coverage));
    post('coverage', { on: ui.coverage });
    if (ui.coverage) {
      scheduleCoverage();
      if (!ui.running) flash('Cobertura ligada: rode o código para ver as linhas executadas');
    } else ui.editor.decorate('coverage', {});
  });
  $('mode-td').addEventListener('click', () => setMode('td'));
  $('run').addEventListener('click', () => run());
  $('compile').addEventListener('click', () => run(true));
  $('download').addEventListener('click', () => {
    if (!ui.amx) return;
    const url = URL.createObjectURL(new Blob([ui.amx], { type: 'application/octet-stream' }));
    el('a', { href: url, download: ui.compiledName }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('share').addEventListener('click', async () => {
    const label = $('share').querySelector('.btn-share-label');
    if (!ui.editor || ui.project) return;
    const url = `${location.origin}${location.pathname}#c=${await encode(ui.editor.text(SCRATCH) ?? '')}`;
    history.replaceState(null, '', url);
    try {
      await navigator.clipboard.writeText(url);
      label.textContent = 'Link copiado';
    } catch {
      label.textContent = 'Link na barra de endereço';
    }
    setTimeout(() => (label.textContent = 'Compartilhar'), 2200);
  });

  const select = $('examples');
  select.append(el('option', { value: '' }, 'Exemplos'), ...examples.map((e) => el('option', { value: e.id }, e.title)));
  select.addEventListener('change', () => {
    const ex = examples.find((e) => e.id === select.value);
    select.value = '';
    if (!ex || !ui.editor || ui.project) return;
    ui.editor.open(SCRATCH);
    ui.editor.replace(ex.code);
    line(`Exemplo aberto: ${ex.title}. Ctrl+Z volta ao código anterior.`, 'system');
    run();
  });

  $('open-folder').addEventListener('click', () => {
    if (window.showDirectoryPicker) openProject(async () => fromDirectoryHandle(await window.showDirectoryPicker({ id: 'pawn-server', mode: 'read' })));
    else $('pick-dir').click();
  });
  $('open-zip').addEventListener('click', () => $('pick-zip').click());
  $('pick-dir').addEventListener('change', (e) => {
    const list = e.target.files;
    if (list?.length) openProject(async () => fromFileList(list));
    e.target.value = '';
  });
  $('pick-zip').addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) openProject(() => fromZip(file));
    e.target.value = '';
  });
  $('close-project').addEventListener('click', () => closeProject());
  $('main-file').addEventListener('change', (e) => setMain(e.target.value));
  $('flags').addEventListener('change', (e) => {
    ui.setup.flags = e.target.value.trim();
    persistSetup();
  });
  $('file-filter').addEventListener('input', (e) => {
    ui.filter = e.target.value;
    renderTree();
  });
  $('download-file').addEventListener('click', () => downloadFile(ui.editor.active()));

  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    $('drop').hidden = false;
  });
  window.addEventListener('dragleave', () => {
    if (--dragDepth <= 0) { dragDepth = 0; $('drop').hidden = true; }
  });
  window.addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault());
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $('drop').hidden = true;
    const entries = entriesOf(e.dataTransfer.items);
    const single = entries.length === 1 && entries[0].isFile ? entries[0] : null;
    if (single && /\.(pwn|inc|p)$/i.test(single.name) && !ui.project) {
      fileOf(single).then((f) => f.text()).then((text) => {
        ui.editor.open(SCRATCH);
        ui.editor.replace(text);
        line(`${single.name} aberto no rascunho. Ctrl+Z volta ao código anterior.`, 'system');
      });
      return;
    }
    openProject(() => fromEntries(entries));
  });

  window.addEventListener('beforeunload', (e) => {
    if (ui.project && ui.tabs.some((p) => ui.editor.dirty(p))) e.preventDefault();
  });

  const tdCanvas = $('td-canvas');
  tdCanvas.addEventListener('mousemove', (e) => {
    const key = tdKey(tdAt(e));
    if (key !== ui.tdHover) {
      ui.tdHover = key;
      renderTextdraws();
    }
  });
  tdCanvas.addEventListener('mouseleave', () => {
    ui.tdHover = null;
    renderTextdraws();
  });
  tdCanvas.addEventListener('click', (e) => {
    const td = tdAt(e);
    if (td && ui.selected !== null) post('clicktd', { id: ui.selected, kind: td.kind, tdid: td.id });
  });
  new ResizeObserver(() => renderTextdraws()).observe($('viewport'));

  for (const tab of document.querySelectorAll('.dock [role="tab"]')) tab.addEventListener('click', () => selectTab(tab.getAttribute('aria-controls')));
  $('clear').addEventListener('click', () => $('console').replaceChildren());

  $('chatbar').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = $('chat-input');
    const text = input.value.trim();
    if (!text || ui.selected === null) return;
    ui.history.push(text);
    ui.historyPos = ui.history.length;
    post('chat', { id: ui.selected, text });
    input.value = '';
  });
  $('chat-input').addEventListener('keydown', (e) => {
    const input = e.currentTarget;
    if (e.key === 'ArrowUp' && ui.history.length) {
      e.preventDefault();
      ui.historyPos = Math.max(0, ui.historyPos - 1);
      input.value = ui.history[ui.historyPos];
    } else if (e.key === 'ArrowDown' && ui.history.length) {
      e.preventDefault();
      ui.historyPos = Math.min(ui.history.length, ui.historyPos + 1);
      input.value = ui.history[ui.historyPos] || '';
    } else if (e.key === 'Escape') input.blur();
  });

  $('connect').addEventListener('submit', (e) => {
    e.preventDefault();
    connect();
  });
  $('classbar-spawn').addEventListener('click', () => post('spawn', { id: ui.selected }));
  $('player-actions').addEventListener('click', (e) => {
    const act = e.target.closest('button')?.dataset.act;
    const p = selectedPlayer();
    if (!act || !p) return;
    if (act === 'admin') post('admin', { id: p.id, value: !p.admin });
    else post(act, { id: p.id });
  });

  document.addEventListener('keydown', (e) => {
    const typing = e.target.closest('input, textarea, select, .monaco-editor, .dialog');
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.target.closest('.monaco-editor')) {
      e.preventDefault();
      run();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !e.target.closest('.monaco-editor')) {
      e.preventDefault();
      save(ui.editor?.active());
    } else if (e.key === 'Escape' && !typing && selectedPlayer()?.tdSelect != null) {
      post('canceltd', { id: ui.selected });
    } else if (ui.mode === 'code' && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 't' || e.key === 'T') && !$('chat-input').disabled) {
      e.preventDefault();
      $('chat-input').focus();
    }
  });
}

async function initialCode() {
  const hash = location.hash.match(/^#c=([\w-]+)$/);
  if (hash) {
    try { return await decode(hash[1]); } catch {}
  }
  return localStorage.getItem(STORAGE_KEY) || examples[0].code;
}

async function main() {
  drawSkyline();
  bind();
  selectTab('console');
  renderAll();
  renderProblems([]);
  $('problems').replaceChildren(el('p', { class: 'empty' }, 'Os erros e avisos do compilador aparecem aqui depois de compilar.'));
  const [code, includes] = await Promise.all([initialCode(), loadIncludes(import.meta.url)]);
  ui.editor = await createEditor($('editor'), {
    api: parseIncludes(includes),
    onRun: () => run(),
    onSave: (path) => save(path),
    onGutter: (path, line) => toggleLogpoint(path, line),
    onChange(path, text) {
      scheduleHints(path);
      if (path !== SCRATCH || ui.project) {
        renderTabs();
        if (ui.editor.dirty(path) !== ui.wasDirty?.[path]) {
          ui.wasDirty = { ...ui.wasDirty, [path]: ui.editor.dirty(path) };
          renderTree();
        }
        return;
      }
      clearTimeout(ui.saveTimer);
      $('saved').textContent = '';
      ui.saveTimer = setTimeout(() => {
        localStorage.setItem(STORAGE_KEY, text);
        $('saved').textContent = 'salvo neste navegador';
      }, 500);
    },
  });
  ui.editor.open(SCRATCH, code);
  scheduleHints(SCRATCH);
  loadTests();
  renderTabs();
  ui.worker = spawnWorker();
  renderReopen();
  line('Pronto. Aperte Rodar para compilar e ligar o servidor, ou abra a pasta do seu servidor.', 'system');
}

main();
