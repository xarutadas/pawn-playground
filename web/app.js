import { examples } from './examples.js';
import { loadIncludes } from './includes.js';
import { createEditor, parseIncludes } from './editor.js';
import { tokenize, reachableFiles } from './tdparse.js';
import { createTdEditor } from './tdeditor.js';
import { analyze } from './hints.js';
import { fromDirectoryHandle, fromFileList, fromEntries, fromZip, entriesOf, fileOf, readText, writeToDisk, encodeText, detectSetup, isText, isSource, ext, dirname, basename, remember, recall } from './project.js';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'pawn-playground:code';
const SCRATCH = 'gamemode.pwn';
const TREE_LIMIT = 4000;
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

const ui = {
  editor: null,
  worker: null,
  compiling: false,
  amx: null,
  saveTimer: 0,
  flashTimer: 0,
  compiledName: 'gamemode.amx',
  project: null,
  setup: null,
  tree: null,
  expanded: new Set(),
  filter: '',
  tabs: [],
  encodings: new Map(),
  closeArmed: 0,
  mode: 'code',
  tde: null,
};

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
$('compile-kbd').textContent = isMac ? '⌘ ↵' : 'Ctrl ↵';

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

const clock = () => new Date().toTimeString().slice(0, 8);
const bytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1).replace('.', ',')} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`);

function spawnWorker() {
  const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => (data.type === 'compiled' ? onCompiled(data.data) : onFailed(data.data));
  worker.onerror = (e) => {
    e.preventDefault();
    onFailed({ message: e.message || 'Recarregue a página e tente de novo.' });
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

async function compile() {
  if (!ui.editor || ui.compiling) return;
  if (ui.project && !ui.setup.main) {
    note('error', 'Escolha o arquivo principal', 'Na barra lateral, selecione qual .pwn deve ser compilado.');
    return;
  }
  ui.worker ??= spawnWorker();
  setBusy(true);
  if (ui.project) {
    let job;
    try {
      job = await projectJob();
    } catch (e) {
      setBusy(false);
      note('error', 'Não foi possível ler os arquivos', e.message);
      return;
    }
    line(`Compilando ${ui.setup.main}`, 'system');
    ui.worker.postMessage({ type: 'compile', project: job });
  } else {
    line(`Compilando ${SCRATCH}`, 'system');
    ui.worker.postMessage({ type: 'compile', source: ui.editor.text(SCRATCH) ?? '' });
  }
}

function setBusy(on) {
  ui.compiling = on;
  const btn = $('compile');
  if (on) btn.dataset.busy = '';
  else delete btn.dataset.busy;
  $('compile-label').textContent = on ? 'Compilando' : 'Compilar';
}

function onFailed({ message }) {
  setBusy(false);
  ui.worker?.terminate();
  ui.worker = null;
  note('error', 'O compilador parou', message);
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

function onCompiled({ ok, messages, amx, ms, name }) {
  setBusy(false);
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
    if (warnings.length) selectTab('problems');
  } else {
    const n = errors.length || 1;
    note('error', `Não compilou: ${n} ${n === 1 ? 'erro' : 'erros'}`, 'Veja a aba Problemas. Clique em um erro para ir até a linha.');
    $('status-build').textContent = `${n} ${n === 1 ? 'erro' : 'erros'} de compilação`;
    selectTab('problems');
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
    const go = () => !m.builtin && m.line && openAt(m.file, m.line);
    panel.append(el('div', {
      class: `problem ${m.kind}`,
      role: 'button',
      tabindex: '0',
      onclick: () => !getSelection().toString() && go(),
      onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), go()),
    },
      el('span', { class: 'k' }, m.kind === 'error' ? 'erro' : 'aviso'),
      el('span', { class: 'l' }, m.line ? `linha ${m.line}` : ''),
      el('span', {}, where, m.text, COMPILER_HELP[m.code] ? el('small', {}, COMPILER_HELP[m.code]) : null)));
  }
}

function selectTab(name) {
  for (const tab of document.querySelectorAll('.dock [role="tab"]')) {
    const on = tab.getAttribute('aria-controls') === name;
    tab.setAttribute('aria-selected', String(on));
    $(tab.getAttribute('aria-controls')).hidden = !on;
  }
  $('clear').hidden = name !== 'console';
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
  resetBuild();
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
  note('hint', 'Os arquivos não saem do seu computador', 'Tudo é lido e compilado aqui no navegador. Compilar gera o .amx com os includes do próprio servidor e mostra os erros.');
  if (project.dirHandle) remember('lastDir', project.dirHandle);
  renderReopen();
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
  resetBuild();
  document.body.classList.remove('project');
  $('editor-pane').classList.remove('has-project');
  $('files').hidden = true;
  $('status-right').textContent = 'Pawn 3.10.11 · compatível com SA-MP e open.mp';
  if (scratch) {
    ui.editor.open(SCRATCH, localStorage.getItem(STORAGE_KEY) ?? '');
    scheduleHints(SCRATCH);
    renderTabs();
    if (ui.mode === 'td') ui.tde?.open();
  }
  return true;
}

function resetBuild() {
  ui.amx = null;
  ui.editor.markers('pawn', []);
  $('download').disabled = true;
  $('status-build').textContent = '';
  renderProblems([]);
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
  $('mode-td').addEventListener('click', () => setMode('td'));
  $('compile').addEventListener('click', () => compile());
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
    if (matchMedia('(pointer: coarse)').matches && navigator.share) {
      try { await navigator.share({ title: 'Pawn Playground', url }); } catch {}
      return;
    }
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
    compile();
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

  for (const tab of document.querySelectorAll('.dock [role="tab"]')) tab.addEventListener('click', () => selectTab(tab.getAttribute('aria-controls')));
  $('clear').addEventListener('click', () => $('console').replaceChildren());

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.target.closest('.monaco-editor')) {
      e.preventDefault();
      compile();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && !e.target.closest('.monaco-editor')) {
      e.preventDefault();
      save(ui.editor?.active());
    }
  });
}

async function initialCode() {
  const hash = location.hash.match(/^#c=([\w-]+)$/);
  if (hash) {
    try { return await decode(hash[1]); } catch {}
  }
  return localStorage.getItem(STORAGE_KEY) ?? '';
}

async function main() {
  bind();
  selectTab('console');
  renderProblems([]);
  $('problems').replaceChildren(el('p', { class: 'empty' }, 'Os erros e avisos do compilador aparecem aqui depois de compilar.'));
  const [code, includes] = await Promise.all([initialCode(), loadIncludes(import.meta.url)]);
  ui.editor = await createEditor($('editor'), {
    api: parseIncludes(includes),
    onRun: () => compile(),
    onSave: (path) => save(path),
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
  renderTabs();
  ui.worker = spawnWorker();
  renderReopen();
  line(matchMedia('(pointer: coarse)').matches ? 'Pronto. Escreva seu script e aperte Compilar, ou abra o .zip do seu servidor.' : `Pronto. Escreva seu script e aperte Compilar (${isMac ? '⌘' : 'Ctrl'}+Enter), ou abra a pasta do seu servidor.`, 'system');
}

main();
