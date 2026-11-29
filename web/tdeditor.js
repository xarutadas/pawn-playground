import { SCREEN_W, SCREEN_H, FONTS, spriteNames, spriteCatalog, spriteUrl, onSprites, LINE_PER_UNIT, BOX_PAD, ALIGN, newTextdraw, drawList, bounds, layout, hitTest } from './textdraw.js';
import { parseSources } from './tdparse.js';
import { diffTextdraw, detectStyle, createBlock, nextHandle, findDeclaration, deleteRange, hunks, applyEdits, EDITABLE } from './tdwrite.js';
import { exportCode } from './tdexport.js';
import { decodeText } from './project.js';

const TOOLS = [
  { id: 'select', key: '1', label: 'Selecionar', hint: 'Selecionar e mover' },
  { id: 'text', key: '2', label: 'Texto', hint: 'Clique no palco para criar um texto' },
  { id: 'box', key: '3', label: 'Caixa', hint: 'Arraste no palco para desenhar uma caixa' },
  { id: 'sprite', key: '4', label: 'Sprite', hint: 'Arraste no palco para desenhar um sprite' },
  { id: 'model', key: '5', label: 'Modelo', hint: 'Arraste no palco para desenhar um preview de modelo' },
];
const BACKGROUNDS = [['cidade', 'Cidade'], ['escuro', 'Escuro'], ['claro', 'Claro'], ['xadrez', 'Xadrez'], ['imagem', 'Print do jogo…']];
const IMPORTS_KEY = 'pawn-playground:td-imports';
const SWATCHES = [0xffffffff, 0x000000ff, 0x1c1c1cff, 0x696969ff, 0xe1e1e1ff, 0xe2894bff, 0xff6ba7ff, 0xb4191dff, 0x36682cff, 0x32376fff, 0xe2c063ff, 0xa84bc7ff];

function loadImports() {
  try {
    const list = JSON.parse(localStorage.getItem(IMPORTS_KEY) || '[]');
    return new Map(Array.isArray(list) ? list.filter((x) => Array.isArray(x) && typeof x[1] === 'string') : []);
  } catch {
    return new Map();
  }
}
const NAME_RULE = /^[A-Za-z_][\w]{0,30}$/;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k === 'style') node.style.cssText = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const touch = matchMedia('(pointer: coarse)').matches;
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const sameValues = (a, b) => EDITABLE.every((f) => (typeof a[f] === 'number' && typeof b[f] === 'number' ? Math.abs(a[f] - b[f]) < 1e-6 : a[f] === b[f]));
const toHex6 = (c) => '#' + ((c >>> 8) & 0xffffff).toString(16).padStart(6, '0');
const hex8 = (c) => '0x' + (c >>> 0).toString(16).toUpperCase().padStart(8, '0');

export function createTdEditor(root, host) {
  const st = {
    sources: new Map(), parsed: null, groups: [], groupKey: null, filter: '',
    work: new Map(), created: [], deleted: new Set(), sel: new Set(), hidden: new Set(),
    undo: [], redo: [], tool: 'select', grid: true, context: false, aspect: 4 / 3, bg: 'cidade', zoom: 1,
    drag: null, hover: null, seq: 0, editing: false, size: { w: 0, h: 0 }, lastApplied: null,
    imports: loadImports(), bgImage: null,
  };

  const ui = {};
  root.replaceChildren(
    el('div', { class: 'tdw' },
      el('aside', { class: 'tdw-side', 'aria-label': 'Grupos de textdraws' },
        el('div', { class: 'tdw-side-head' }, el('strong', { text: 'Textdraws' })),
        el('div', { class: 'tdw-actions' },
          ui.importBtn = el('button', { class: 'btn', type: 'button', text: 'Importar', title: 'Colar código ou abrir um arquivo com textdraws' }),
          ui.exportBtn = el('button', { class: 'btn', type: 'button', text: 'Exportar', title: 'Gerar o código do grupo aberto' }),
          ui.newGroupBtn = el('button', { class: 'btn', type: 'button', text: 'Novo grupo' })),
        ui.newGroup = el('form', { class: 'tdw-newgroup', hidden: true, autocomplete: 'off' },
          ui.newName = el('input', { class: 'input', placeholder: 'NomeDoGrupo', maxlength: '31', 'aria-label': 'Nome do grupo', spellcheck: 'false' }),
          ui.newKind = el('select', { class: 'select', 'aria-label': 'Tipo' }, el('option', { value: 'player', text: 'Do jogador' }), el('option', { value: 'global', text: 'Global' })),
          el('button', { class: 'btn', text: 'Criar' })),
        ui.filter = el('input', { class: 'input filter', type: 'search', placeholder: 'Buscar grupo', 'aria-label': 'Buscar grupo' }),
        ui.groups = el('div', { class: 'tdw-groups' }),
        el('div', { class: 'tdw-sep' }, el('span', { text: 'Camadas' }), ui.layerCount = el('span', { class: 'tdw-muted' })),
        ui.layers = el('div', { class: 'tdw-layers' })),
      el('section', { class: 'tdw-center' },
        ui.toolbar = el('div', { class: 'tdw-toolbar', role: 'toolbar', 'aria-label': 'Ferramentas' }),
        ui.stage = el('div', { class: 'tdw-stage' }, ui.canvas = el('canvas', { tabindex: '0', 'aria-label': 'Palco do editor de textdraws' })),
        ui.empty = el('div', { class: 'tdw-empty' })),
      ui.props = el('aside', { class: 'tdw-props', 'aria-label': 'Propriedades' }),
      ui.bgFile = el('input', { type: 'file', accept: 'image/*', hidden: true }),
      ui.importFile = el('input', { type: 'file', accept: '.pwn,.inc,.txt,.p,.pawn', hidden: true }),
      el('footer', { class: 'tdw-foot' },
        ui.summary = el('span', { class: 'tdw-summary' }),
        ui.saveBtn = el('button', { class: 'btn', type: 'button', hidden: true, text: 'Salvar arquivos' }),
        ui.discard = el('button', { class: 'btn', type: 'button', text: 'Descartar' }),
        ui.review = el('button', { class: 'btn btn-run', type: 'button', text: 'Revisar e aplicar' }))),
    ui.modal = el('div', { class: 'tdw-modal', hidden: true, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Revisar alterações' }),
  );
  const ctx = ui.canvas.getContext('2d');

  const groupOf = (key = st.groupKey) => st.groups.find((g) => g.key === key) || null;
  const tdByUid = new Map();

  function items(key = st.groupKey) {
    const g = groupOf(key);
    if (!g) return [];
    const list = g.tds.filter((td) => !st.deleted.has(td.uid)).map((td) => ({ id: td.uid, td, values: st.work.get(td.uid) || td.values, isNew: false }));
    for (const c of st.created) if (c.groupKey === key) list.push({ id: c.id, td: null, values: c.values, isNew: true });
    return list;
  }
  const itemById = (id) => items().find((it) => it.id === id) || null;
  const selected = () => items().filter((it) => st.sel.has(it.id));

  function setValues(id, values) {
    const c = st.created.find((x) => x.id === id);
    if (c) c.values = values;
    else st.work.set(id, values);
  }

  const snapshot = () => JSON.stringify({ work: [...st.work], created: st.created, deleted: [...st.deleted] });
  function restore(json) {
    const s = JSON.parse(json);
    st.work = new Map(s.work);
    st.created = s.created;
    st.deleted = new Set(s.deleted);
    st.sel = new Set([...st.sel].filter((id) => itemById(id)));
  }
  function checkpoint() {
    st.undo.push(snapshot());
    if (st.undo.length > 200) st.undo.shift();
    st.redo = [];
  }
  function undo() {
    if (!st.undo.length) return;
    st.redo.push(snapshot());
    restore(st.undo.pop());
    renderAll();
  }
  function redo() {
    if (!st.redo.length) return;
    st.undo.push(snapshot());
    restore(st.redo.pop());
    renderAll();
  }

  function changeStats() {
    let changed = 0;
    for (const [uid, v] of st.work) {
      const td = tdByUid.get(uid);
      if (td && !st.deleted.has(uid) && !sameValues(td.values, v)) changed++;
    }
    return { changed, created: st.created.length, deleted: st.deleted.size };
  }
  const hasChanges = () => { const s = changeStats(); return s.changed + s.created + s.deleted > 0; };

  async function load({ keepWork = false } = {}) {
    const keepGroup = st.groupKey;
    st.sources = new Map([...(await host.loadSources()), ...st.imports]);
    st.parsed = parseSources([...st.sources], { loose: new Set(st.imports.keys()) });
    st.groups = st.parsed.groups;
    tdByUid.clear();
    for (const td of st.parsed.tds) tdByUid.set(td.uid, td);
    if (keepWork) {
      for (const uid of [...st.work.keys()]) if (!tdByUid.has(uid)) st.work.delete(uid);
      for (const uid of [...st.deleted]) if (!tdByUid.has(uid)) st.deleted.delete(uid);
      st.created = st.created.filter((c) => st.groups.some((g) => g.key === c.groupKey));
    } else {
      st.work.clear();
      st.created = [];
      st.deleted.clear();
      st.undo = [];
      st.redo = [];
      st.sel.clear();
    }
    st.groupKey = st.groups.some((g) => g.key === keepGroup) ? keepGroup : st.groups[0]?.key ?? null;
    renderAll();
  }

  function selectGroup(key) {
    if (st.groupKey === key) return;
    st.groupKey = key;
    st.sel.clear();
    st.hidden.clear();
    renderAll();
  }

  function renderGroups() {
    const q = st.filter.trim().toLowerCase();
    const list = st.groups.filter((g) => !q || `${g.label} ${g.func} ${g.file} ${g.tds.map((t) => t.base).join(' ')}`.toLowerCase().includes(q));
    const dirty = new Set();
    for (const [uid, v] of st.work) { const td = tdByUid.get(uid); if (td && !sameValues(td.values, v)) dirty.add(td.group); }
    for (const uid of st.deleted) { const td = tdByUid.get(uid); if (td) dirty.add(td.group); }
    for (const c of st.created) dirty.add(c.groupKey);
    ui.groups.replaceChildren(...(list.length ? list.map((g) => {
      const count = g.tds.length - g.tds.filter((t) => st.deleted.has(t.uid)).length + st.created.filter((c) => c.groupKey === g.key).length;
      return el('button', { class: 'tdw-group', type: 'button', 'aria-current': String(g.key === st.groupKey), onclick: () => selectGroup(g.key), title: `${g.file}:${g.line}` },
        el('span', { class: 'tdw-group-name' }, g.label, dirty.has(g.key) ? el('i', { class: 'tdw-dot', 'aria-label': 'alterado', text: '●' }) : null),
        el('span', { class: 'tdw-group-meta', text: `${count} · ${g.kind === 'player' ? 'jogador' : g.kind === 'global' ? 'global' : 'misto'} · ${g.indexed ? g.func : 'variáveis soltas'}` }),
        el('span', { class: 'tdw-group-file', text: `${g.file.split('/').pop()}:${g.line}` }));
    }) : [el('p', { class: 'empty', text: st.groups.length ? 'Nenhum grupo com esse nome.' : 'Nenhum textdraw encontrado no código.' })]));
  }

  function itemLabel(it) {
    if (!it.td) return 'novo';
    const h = it.td.handleText.trim();
    if (!groupOf()?.indexed) return it.td.base;
    const idx = /\[([^\]]*)\]\s*$/.exec(h)?.[1];
    return idx !== undefined ? `[${idx}]` : h;
  }

  function renderLayers() {
    const list = items();
    ui.layerCount.textContent = list.length ? String(list.length) : '';
    ui.layers.replaceChildren(...list.map((it) => {
      const v = it.values;
      const font = FONTS[v.font] || FONTS[1];
      const preview = font.sprite ? v.text : font.model ? `modelo ${v.model}` : v.text === '_' || !v.text.replace(/~\w~/g, '').trim() ? (v.box ? 'caixa' : '(vazio)') : v.text.replace(/~\w~/g, ' ').replace(/_/g, ' ');
      const tags = [];
      if (it.isNew) tags.push('novo');
      else if (!sameValues(it.td.values, v)) tags.push('alterado');
      if (it.td?.dynamic.size) tags.push('calculado');
      if (it.td?.repeated) tags.push('laço');
      return el('div', { class: 'tdw-layer', 'aria-current': String(st.sel.has(it.id)) },
        el('button', { class: 'tdw-eye', type: 'button', 'aria-pressed': String(!st.hidden.has(it.id)), title: st.hidden.has(it.id) ? 'Mostrar no palco' : 'Esconder no palco', onclick: () => { st.hidden.has(it.id) ? st.hidden.delete(it.id) : st.hidden.add(it.id); renderLayers(); renderStage(); } }),
        el('button', { class: 'tdw-layer-main', type: 'button', onclick: (e) => selectItem(it.id, e.shiftKey) },
          el('span', { class: 'tdw-layer-idx', text: itemLabel(it) }),
          el('span', { class: 'tdw-layer-text', text: preview }),
          tags.length ? el('span', { class: 'tdw-tags', text: tags.join(' · ') }) : null));
    }));
  }

  function selectItem(id, additive = false) {
    if (additive) st.sel.has(id) ? st.sel.delete(id) : st.sel.add(id);
    else st.sel = new Set([id]);
    renderLayers();
    renderProps();
    renderStage();
  }

  function renderToolbar() {
    const btn = (props, label, kbd) => el('button', { type: 'button', ...props }, label, kbd ? el('kbd', { text: kbd }) : null);
    ui.toolbar.replaceChildren(
      el('div', { class: 'tdw-tools' }, ...TOOLS.map((t) => btn({ class: 'tdw-tool', 'aria-pressed': String(st.tool === t.id), title: t.hint, onclick: () => setTool(t.id) }, t.label, t.key))),
      el('div', { class: 'tdw-tools' },
      el('span', { class: 'tdw-divider' }),
      btn({ class: 'tdw-tool', 'aria-pressed': String(st.grid), title: 'Grade (G)', onclick: () => { st.grid = !st.grid; renderToolbar(); renderStage(); } }, 'Grade'),
      btn({ class: 'tdw-tool', 'aria-pressed': String(st.context), title: 'Mostrar, apagados, os outros textdraws criados na mesma função', onclick: () => { st.context = !st.context; renderToolbar(); renderStage(); } }, 'Contexto'),
      btn({ class: 'tdw-tool', title: 'Proporção da tela do jogador', onclick: () => { st.aspect = st.aspect === 4 / 3 ? 16 / 9 : 4 / 3; renderToolbar(); renderStage(); } }, st.aspect === 4 / 3 ? '4:3' : '16:9'),
      el('label', { class: 'tdw-bg' }, el('span', { class: 'sr-only', text: 'Fundo' }),
        el('select', { class: 'select', onchange: (e) => { if (e.target.value === 'imagem-nova' || (e.target.value === 'imagem' && !st.bgImage)) { e.target.value = st.bg; ui.bgFile.click(); return; } st.bg = e.target.value; renderStage(); } }, ...[...BACKGROUNDS, ...(st.bgImage ? [['imagem-nova', 'Outra print…']] : [])].map(([v, l]) => el('option', { value: v, text: l, selected: st.bg === v }))))),
      el('div', { class: 'tdw-tools' },
      el('span', { class: 'tdw-divider' }),
      btn({ class: 'tdw-tool', title: 'Diminuir zoom', onclick: () => zoomTo(st.zoom / 1.25) }, '−'),
      btn({ class: 'tdw-tool tdw-zoom', title: 'Ajustar à tela (F)', onclick: () => zoomTo(1) }, st.zoom === 1 ? 'Ajustar' : `${Math.round(st.zoom * 100)}%`),
      btn({ class: 'tdw-tool', title: 'Aumentar zoom', onclick: () => zoomTo(st.zoom * 1.25) }, '+'),
      el('span', { class: 'tdw-divider' }),
      icon(btn({ class: 'tdw-tool tdw-icon', title: 'Desfazer (Ctrl+Z)', 'aria-label': 'Desfazer', disabled: !st.undo.length, onclick: undo }), 'M5 4 2 7l3 3M2.5 7H10a4 4 0 0 1 0 8H7'),
      icon(btn({ class: 'tdw-tool tdw-icon', title: 'Refazer (Ctrl+Shift+Z)', 'aria-label': 'Refazer', disabled: !st.redo.length, onclick: redo }), 'M11 4l3 3-3 3M13.5 7H6a4 4 0 0 0 0 8h3')),
    );
  }

  function icon(button, d) {
    button.innerHTML = `<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    return button;
  }

  function setTool(id) {
    st.tool = id;
    renderToolbar();
    ui.canvas.style.cursor = id === 'select' ? 'default' : 'crosshair';
  }

  function zoomTo(z) {
    st.zoom = Math.max(0.5, Math.min(4, z));
    if (Math.abs(st.zoom - 1) < 0.02) st.zoom = 1;
    renderToolbar();
    renderStage();
  }

  function stageSize() {
    const r = ui.stage.getBoundingClientRect();
    const fitW = Math.max(200, Math.min(r.width - 40, (r.height - 40) * st.aspect));
    const w = Math.round(fitW * st.zoom);
    return { w, h: Math.round(w / st.aspect) };
  }

  function drawBackground(w, h) {
    if (st.bg === 'imagem' && st.bgImage) { ctx.drawImage(st.bgImage, 0, 0, w, h); return; }
    if (st.bg === 'escuro') { ctx.fillStyle = '#101014'; ctx.fillRect(0, 0, w, h); return; }
    if (st.bg === 'claro') { ctx.fillStyle = '#d9d4cb'; ctx.fillRect(0, 0, w, h); return; }
    if (st.bg === 'xadrez') {
      const s = 12;
      for (let y = 0; y < h; y += s) for (let x = 0; x < w; x += s) {
        ctx.fillStyle = ((x + y) / s) % 2 ? '#2a2830' : '#202027';
        ctx.fillRect(x, y, s, s);
      }
      return;
    }
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#221f36');
    sky.addColorStop(0.3, '#43304a');
    sky.addColorStop(0.58, '#8e4f45');
    sky.addColorStop(0.78, '#c9733f');
    sky.addColorStop(1, '#e2a462');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);
    let seed = 1337;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (const [fill, minH, maxH] of [['#5a3446', 0.08, 0.3], ['#2c1b2b', 0.06, 0.38], ['#160f18', 0.04, 0.28]]) {
      ctx.fillStyle = fill;
      for (let x = -10; x < w + 10;) {
        const bw = (26 + rand() * 62) * (w / 1200);
        const center = 1 - Math.min(1, Math.abs(x / w - 0.63) / 0.43);
        const bh = h * (minH + rand() * (maxH - minH) * (0.45 + center));
        ctx.fillRect(x, h - bh, bw + 1, bh);
        x += bw;
      }
    }
  }

  function handlesFor(it) {
    const b = bounds(ctx, it.values);
    const l = layout(ctx, it.values);
    const r = (touch ? 7 : 5) * (SCREEN_W / st.size.w);
    const hs = [];
    if (l.kind !== 'text' || l.box) {
      if (l.kind === 'text' && it.values.align === ALIGN.RIGHT) hs.push({ id: 'w', x: b.x, y: b.y + b.h / 2 });
      else hs.push({ id: 'e', x: b.x + b.w, y: b.y + b.h / 2 });
      hs.push({ id: 's', x: b.x + b.w / 2, y: b.y + b.h });
    }
    hs.push({ id: 'se', x: b.x + b.w, y: b.y + b.h });
    return hs.map((h) => ({ ...h, r }));
  }

  function renderStage() {
    ui.stage.style.setProperty('--ar', st.aspect);
    const { w, h } = stageSize();
    st.size = { w, h };
    const dpr = window.devicePixelRatio || 1;
    if (ui.canvas.width !== Math.round(w * dpr) || ui.canvas.height !== Math.round(h * dpr)) {
      ui.canvas.width = Math.round(w * dpr);
      ui.canvas.height = Math.round(h * dpr);
      ui.canvas.style.width = `${w}px`;
      ui.canvas.style.height = `${h}px`;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawBackground(w, h);
    ctx.save();
    ctx.scale(w / SCREEN_W, h / SCREEN_H);
    const px = SCREEN_W / w;
    if (st.grid) {
      ctx.lineWidth = px;
      for (let x = 0; x <= SCREEN_W; x += 10) {
        ctx.strokeStyle = x % 40 ? 'rgba(255,255,255,.045)' : 'rgba(255,255,255,.1)';
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, SCREEN_H); ctx.stroke();
      }
      for (let y = 0; y <= SCREEN_H; y += 10) {
        ctx.strokeStyle = y % 40 ? 'rgba(255,255,255,.045)' : 'rgba(255,255,255,.1)';
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(SCREEN_W, y); ctx.stroke();
      }
    }
    const list = items();
    const current = groupOf();
    if (st.context && current) {
      ctx.save();
      ctx.globalAlpha = 0.28;
      drawList(ctx, [
        ...st.parsed.tds.filter((td) => td.group !== current.key && td.file === current.file && td.func === current.func && !st.deleted.has(td.uid)).map((td) => st.work.get(td.uid) || td.values),
        ...st.created.filter((c) => c.groupKey !== current.key).map((c) => c.values),
      ]);
      ctx.restore();
    }
    drawList(ctx, list.filter((it) => !st.hidden.has(it.id)).map((it) => it.values));
    ctx.setLineDash([4 * px, 3 * px]);
    ctx.lineWidth = px;
    if (st.hover && !st.sel.has(st.hover)) {
      const it = list.find((x) => x.id === st.hover);
      if (it) { const b = bounds(ctx, it.values); ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.strokeRect(b.x, b.y, b.w, b.h); }
    }
    const sel = list.filter((it) => st.sel.has(it.id));
    ctx.strokeStyle = '#e2894b';
    for (const it of sel) { const b = bounds(ctx, it.values); ctx.strokeRect(b.x, b.y, b.w, b.h); }
    ctx.setLineDash([]);
    if (sel.length === 1) {
      for (const hd of handlesFor(sel[0])) {
        ctx.fillStyle = '#e2894b';
        ctx.fillRect(hd.x - hd.r * 0.7, hd.y - hd.r * 0.7, hd.r * 1.4, hd.r * 1.4);
        ctx.strokeStyle = '#1d1209';
        ctx.lineWidth = px;
        ctx.strokeRect(hd.x - hd.r * 0.7, hd.y - hd.r * 0.7, hd.r * 1.4, hd.r * 1.4);
      }
    }
    if (st.drag?.mode === 'create') {
      const d = st.drag;
      ctx.strokeStyle = '#e2894b';
      ctx.setLineDash([3 * px, 2 * px]);
      ctx.strokeRect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
      ctx.setLineDash([]);
    }
    ctx.restore();
    const g = groupOf();
    ui.empty.hidden = !!g;
    if (!g) {
      ui.empty.hidden = false;
      ui.empty.replaceChildren(el('strong', { text: st.groups.length ? 'Escolha um grupo' : 'Nenhum textdraw no código' }),
        el('span', { text: st.groups.length ? 'Os grupos ficam na lista à esquerda.' : 'Crie um grupo para começar. O código é gerado no fim do arquivo principal.' }));
    }
  }

  function toVirtual(e) {
    const r = ui.canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * SCREEN_W, y: ((e.clientY - r.top) / r.height) * SCREEN_H };
  }

  const snap = (v) => (st.grid ? Math.round(v) : round(v, 1));

  ui.canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    ui.canvas.focus();
    const p = toVirtual(e);
    const g = groupOf();
    if (st.tool !== 'select') {
      if (!g) return host.notify('hint', 'Escolha um grupo', 'O textdraw novo entra no grupo selecionado.');
      if (!canCreate(g)) return;
      st.drag = { mode: 'create', x0: p.x, y0: p.y, x1: p.x, y1: p.y };
      ui.canvas.setPointerCapture(e.pointerId);
      return;
    }
    const sel = selected();
    if (sel.length === 1) {
      const reach = e.pointerType === 'touch' ? 2.2 : 1;
      const hd = handlesFor(sel[0]).find((h) => Math.abs(p.x - h.x) <= h.r * reach && Math.abs(p.y - h.y) <= h.r * reach);
      if (hd) {
        if (sel[0].td && ['letterW', 'letterH', 'textW', 'textH'].some((f) => sel[0].td.dynamic.has(f))) host.notify('hint', 'Tamanho calculado no código', 'Parte do tamanho deste textdraw vem de uma expressão e não pode ser alterada aqui.');
        checkpoint();
        st.drag = { mode: 'resize', handle: hd.id, id: sel[0].id, start: { ...sel[0].values }, p0: p, b0: bounds(ctx, sel[0].values), lines: layout(ctx, sel[0].values).lines?.length || 1 };
        ui.canvas.setPointerCapture(e.pointerId);
        return;
      }
    }
    const list = items().filter((it) => !st.hidden.has(it.id));
    const hit = hitTest(ctx, list.map((it) => it.values), p.x, p.y);
    const it = hit ? list.find((x) => x.values === hit) : null;
    if (!it) {
      if (!e.shiftKey) { st.sel.clear(); renderLayers(); renderProps(); renderStage(); }
      return;
    }
    if (e.shiftKey) { selectItem(it.id, true); return; }
    if (!st.sel.has(it.id)) selectItem(it.id);
    checkpoint();
    st.drag = { mode: 'move', p0: p, starts: selected().map((s) => ({ id: s.id, x: s.values.x, y: s.values.y })), moved: false };
    ui.canvas.setPointerCapture(e.pointerId);
  });

  ui.canvas.addEventListener('pointermove', (e) => {
    const p = toVirtual(e);
    const d = st.drag;
    if (!d) {
      const list = items().filter((it) => !st.hidden.has(it.id));
      const hit = hitTest(ctx, list.map((it) => it.values), p.x, p.y);
      const id = hit ? list.find((x) => x.values === hit)?.id : null;
      if (id !== st.hover) { st.hover = id; renderStage(); }
      return;
    }
    if (d.mode === 'create') { d.x1 = p.x; d.y1 = p.y; renderStage(); return; }
    if (d.mode === 'move') {
      const dx = p.x - d.p0.x;
      const dy = p.y - d.p0.y;
      if (!d.moved && Math.hypot(dx, dy) < 1.2) return;
      d.moved = true;
      for (const s of d.starts) {
        const it = itemById(s.id);
        if (!it || (it.td && (it.td.dynamic.has('x') || it.td.dynamic.has('y')))) continue;
        setValues(s.id, { ...it.values, x: snap(s.x + dx), y: snap(s.y + dy) });
      }
      renderStage();
      syncProps();
      return;
    }
    if (d.mode === 'resize') resizeTo(d, p);
  });

  ui.canvas.addEventListener('pointerup', (e) => {
    const d = st.drag;
    st.drag = null;
    if (!d) return;
    if (d.mode === 'create') return finishCreate(d);
    if (d.mode === 'move' && !d.moved) st.undo.pop();
    renderAll();
  });

  ui.canvas.addEventListener('pointerleave', () => {
    if (st.hover && !st.drag) { st.hover = null; renderStage(); }
  });

  ui.canvas.addEventListener('wheel', (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomTo(st.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
  }, { passive: false });

  function resizeTo(d, p) {
    const it = itemById(d.id);
    if (!it) return;
    const v = { ...d.start };
    const l = layout(ctx, d.start);
    const dyn = it.td?.dynamic || new Set();
    const set = (field, value) => { if (!dyn.has(field)) v[field] = value; };
    if (l.kind !== 'text') {
      if (d.handle === 'e' || d.handle === 'se') set('textW', Math.max(1, round(p.x - v.x, 1)));
      if (d.handle === 's' || d.handle === 'se') set('textH', Math.max(1, round(p.y - v.y, 1)));
    } else if (l.box && d.handle !== 'se') {
      if (d.handle === 'e') {
        if (v.align === ALIGN.CENTER) set('textH', Math.max(2, round(Math.abs(p.x - v.x) * 2 - BOX_PAD * 2, 1)));
        else set('textW', round(p.x - BOX_PAD, 1));
      }
      if (d.handle === 'w') set('textW', round(p.x + BOX_PAD, 1));
      if (d.handle === 's') set('letterH', Math.max(0, round((p.y - v.y - BOX_PAD) / LINE_PER_UNIT / d.lines, 3)));
    } else {
      const f = Math.max(0.05, (p.y - d.b0.y) / Math.max(1, d.b0.h));
      set('letterW', round(d.start.letterW * f, 3));
      set('letterH', round(d.start.letterH * f, 3));
    }
    setValues(d.id, v);
    renderStage();
    syncProps();
  }

  function canCreate(g) {
    if (!g.tds.length || nextHandle(g)) return true;
    host.notify('hint', 'Este grupo não usa array', `Os textdraws de ${g.label} são variáveis soltas, então não dá para gerar o próximo nome automaticamente. Use Novo grupo para criar um conjunto em array.`);
    return false;
  }

  function finishCreate(d) {
    const g = groupOf();
    const x0 = Math.min(d.x0, d.x1);
    const y0 = Math.min(d.y0, d.y1);
    const w = Math.abs(d.x1 - d.x0);
    const h = Math.abs(d.y1 - d.y0);
    let values;
    if (st.tool === 'text') {
      values = newTextdraw({ x: snap(d.x0), y: snap(d.y0), text: 'Texto', font: 1, letterW: 0.3, letterH: 1.5, color: 0xffffffff, shadow: 0, outline: 1, bgColor: 0x000000ff });
    } else {
      const bw = w < 4 ? 120 : w;
      const bh = h < 4 ? 60 : h;
      if (st.tool === 'box') values = newTextdraw({ x: snap(x0), y: snap(y0), text: '_', letterW: 0, letterH: round(Math.max(0.1, (bh - BOX_PAD * 2) / LINE_PER_UNIT), 3), textW: snap(x0 + bw), textH: 0, box: true, boxColor: 0x000000aa, color: 0xffffffff, shadow: 0, outline: 0 });
      if (st.tool === 'sprite') values = newTextdraw({ x: snap(x0), y: snap(y0), text: 'LD_SPAC:white', font: 4, textW: round(bw, 1), textH: round(bh, 1), color: 0xffffffff, shadow: 0, outline: 0 });
      if (st.tool === 'model') values = newTextdraw({ x: snap(x0), y: snap(y0), text: '_', font: 5, model: 411, textW: round(bw, 1), textH: round(bh, 1), bgColor: 0x00000066, color: 0xffffffff, rotX: -10, rotY: 0, rotZ: -20, zoom: 1, shadow: 0, outline: 0 });
    }
    checkpoint();
    const id = `novo-${++st.seq}`;
    st.created.push({ id, groupKey: g.key, values });
    st.sel = new Set([id]);
    setTool('select');
    renderAll();
  }

  function duplicateSelected() {
    const g = groupOf();
    const sel = selected();
    if (!g || !sel.length || !canCreate(g)) return;
    checkpoint();
    const ids = [];
    for (const it of sel) {
      const id = `novo-${++st.seq}`;
      st.created.push({ id, groupKey: g.key, values: { ...it.values, x: it.values.x + 10, y: it.values.y + 10 } });
      ids.push(id);
    }
    st.sel = new Set(ids);
    renderAll();
  }

  function deleteSelected() {
    const sel = selected();
    if (!sel.length) return;
    checkpoint();
    for (const it of sel) {
      if (it.isNew) st.created = st.created.filter((c) => c.id !== it.id);
      else st.deleted.add(it.id);
    }
    st.sel.clear();
    renderAll();
  }

  function nudge(dx, dy) {
    const sel = selected().filter((it) => !(it.td && (it.td.dynamic.has('x') || it.td.dynamic.has('y'))));
    if (!sel.length) return;
    checkpoint();
    for (const it of sel) setValues(it.id, { ...it.values, x: round(it.values.x + dx, 2), y: round(it.values.y + dy, 2) });
    renderStage();
    syncProps();
    renderLayers();
    renderFooter();
  }

  root.addEventListener('keydown', (e) => {
    if (root.hidden || !ui.modal.hidden) return;
    if (e.target.closest('input, textarea, select')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (mod && k.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && k.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (mod && k.toLowerCase() === 'd') { e.preventDefault(); duplicateSelected(); return; }
    if (mod && k.toLowerCase() === 'a') { e.preventDefault(); st.sel = new Set(items().map((it) => it.id)); renderAll(); return; }
    if (mod) return;
    const step = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
    if (k === 'ArrowLeft') { e.preventDefault(); nudge(-step, 0); return; }
    if (k === 'ArrowRight') { e.preventDefault(); nudge(step, 0); return; }
    if (k === 'ArrowUp') { e.preventDefault(); nudge(0, -step); return; }
    if (k === 'ArrowDown') { e.preventDefault(); nudge(0, step); return; }
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
    if (k === 'Escape') { st.sel.clear(); setTool('select'); renderAll(); return; }
    const tool = TOOLS.find((t) => t.key === k);
    if (tool) { setTool(tool.id); return; }
    if (k === 'g' || k === 'G') { st.grid = !st.grid; renderToolbar(); renderStage(); return; }
    if (k === 'f' || k === 'F') zoomTo(1);
  });

  function field(label, control, note = null) {
    return el('label', { class: 'tdw-field' }, el('span', { class: 'tdw-label', text: label }), control, note);
  }

  function renderProps() {
    const sel = selected();
    ui.props.replaceChildren();
    if (!sel.length) {
      const g = groupOf();
      ui.props.append(el('div', { class: 'tdw-props-empty' },
        el('strong', { text: g ? g.label : 'Nada selecionado' }),
        g ? el('p', { text: `${g.kind === 'player' ? 'Textdraws do jogador' : g.kind === 'global' ? 'Textdraws globais' : 'Grupo misto'} ${isImported(g.file) ? `importados de ${g.file}` : `criados em ${g.func}`}.` }) : null,
        g ? fileLink(g.file, g.line) : null,
        g && isImported(g.file) ? el('button', { class: 'link tdw-remove', type: 'button', text: 'Remover este código importado', onclick: async () => { if (hasChanges()) return host.notify('hint', 'Aplique antes', 'Aplique ou descarte as alterações antes de remover.'); st.imports.delete(g.file); saveImports(); await load(); } }) : null,
        el('p', { class: 'tdw-help', text: touch ? 'Toque num textdraw no palco ou na lista de camadas para editar.' : 'Clique num textdraw no palco ou na lista de camadas para editar. Shift+clique seleciona vários.' }),
        el('dl', { class: 'tdw-keys' },
          ...[['1 a 5', 'ferramentas'], ['Setas', 'mover 1 (Shift: 10)'], ['Ctrl+D', 'duplicar'], ['Delete', 'apagar'], ['Ctrl+Z', 'desfazer'], ['G', 'grade'], ['F', 'ajustar zoom']]
            .map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: v }))))));
      return;
    }
    if (sel.length > 1) {
      ui.props.append(el('div', { class: 'tdw-props-empty' },
        el('strong', { text: `${sel.length} selecionados` }),
        el('p', { class: 'tdw-help', text: 'Arraste no palco ou use as setas para mover todos juntos.' }),
        el('div', { class: 'tdw-row' },
          el('button', { class: 'btn', type: 'button', text: 'Duplicar', onclick: duplicateSelected }),
          el('button', { class: 'btn', type: 'button', text: 'Apagar', onclick: deleteSelected }))));
      return;
    }
    const it = sel[0];
    const v = it.values;
    const dyn = it.td?.dynamic || new Set();
    const font = FONTS[v.font] || FONTS[1];
    const controls = [];
    const bind = (name, input, parse) => {
      input.dataset.field = name;
      if (dyn.has(name)) {
        input.disabled = true;
        input.title = `Calculado no código: ${it.td.src[name]?.arg.text}`;
      }
      input.addEventListener('focus', () => { st.editing = false; });
      const apply = () => {
        const val = parse(input);
        if (val === undefined || (typeof val === 'number' && Number.isNaN(val))) return;
        if (!st.editing) { checkpoint(); st.editing = true; }
        setValues(it.id, { ...itemById(it.id).values, [name]: val });
        renderStage();
        renderFooter();
        renderLayersSoon();
      };
      input.addEventListener(input.type === 'checkbox' || input.tagName === 'SELECT' ? 'change' : 'input', apply);
      input.addEventListener('blur', () => { st.editing = false; });
      controls.push(input);
      return input;
    };
    const num = (name, step = 0.1) => bind(name, el('input', { class: 'input', type: 'number', step: String(step), value: String(v[name]) }), (i) => (i.value === '' ? undefined : parseFloat(i.value)));
    const int = (name) => bind(name, el('input', { class: 'input', type: 'number', step: '1', value: String(v[name]) }), (i) => (i.value === '' ? undefined : parseInt(i.value, 10)));
    const check = (name, label) => el('label', { class: 'tdw-check' }, bind(name, el('input', { type: 'checkbox', checked: !!v[name] }), (i) => i.checked), el('span', { text: label }));
    const color = (name, label) => {
      const c = v[name] >>> 0;
      const pick = el('input', { type: 'color', value: toHex6(c), 'aria-label': `${label}: cor` });
      const alpha = el('input', { type: 'range', min: '0', max: '255', value: String(c & 255), 'aria-label': `${label}: transparência` });
      const text = el('input', { class: 'input mono', value: hex8(c), spellcheck: 'false', 'aria-label': `${label}: valor` });
      const swatches = el('div', { class: 'tdw-swatches' }, ...SWATCHES.map((sw) => el('button', { type: 'button', class: 'tdw-swatch', style: `--c:${toHex6(sw)}`, title: hex8(sw), 'aria-label': `Cor ${hex8(sw)}`, disabled: dyn.has(name), onclick: (e) => { e.preventDefault(); commit(((sw & 0xffffff00) | (parseInt(alpha.value, 10) & 255)) >>> 0); st.editing = false; } })));
      const wrap = el('div', { class: 'tdw-color' }, pick, alpha, text, swatches);
      wrap.dataset.field = name;
      if (dyn.has(name)) { pick.disabled = alpha.disabled = text.disabled = true; wrap.title = `Calculado no código: ${it.td.src[name]?.arg.text}`; }
      const commit = (value) => {
        if (!st.editing) { checkpoint(); st.editing = true; }
        setValues(it.id, { ...itemById(it.id).values, [name]: value >>> 0 });
        pick.value = toHex6(value);
        alpha.value = String(value & 255);
        if (document.activeElement !== text) text.value = hex8(value);
        renderStage();
        renderFooter();
        renderLayersSoon();
      };
      const fromParts = () => ((parseInt(pick.value.slice(1), 16) << 8) | (parseInt(alpha.value, 10) & 255)) >>> 0;
      pick.addEventListener('input', () => commit(fromParts()));
      alpha.addEventListener('input', () => commit(fromParts()));
      text.addEventListener('input', () => { const m = /^(?:0x|#)?([0-9a-f]{8})$/i.exec(text.value.trim()); if (m) commit(parseInt(m[1], 16)); });
      for (const x of [pick, alpha, text]) x.addEventListener('blur', () => { st.editing = false; });
      return field(label, wrap);
    };

    const fontSel = bind('font', el('select', { class: 'select' }, ...FONTS.map((f) => el('option', { value: String(f.id), text: `${f.id} · ${f.name}`, selected: f.id === v.font }))), (i) => parseInt(i.value, 10));
    const alignSeg = el('div', { class: 'tdw-seg', role: 'group', 'aria-label': 'Alinhamento' },
      ...[[1, 'Esquerda'], [2, 'Centro'], [3, 'Direita']].map(([a, label]) => el('button', {
        type: 'button', 'aria-pressed': String(v.align === a), disabled: dyn.has('align'), text: label,
        onclick: () => { checkpoint(); setValues(it.id, { ...itemById(it.id).values, align: a }); renderAll(); },
      })));
    const textInput = bind('text', el('input', { class: 'input mono', value: v.text, spellcheck: 'false' }), (i) => i.value);
    if (font.sprite) textInput.setAttribute('list', 'tdw-sprites');

    const sizeHelp = font.sprite || font.model
      ? 'Largura e altura do sprite/modelo.'
      : v.align === ALIGN.CENTER ? 'Centro: Y é a largura da caixa e da área clicável.'
      : v.align === ALIGN.RIGHT ? 'Direita: X é onde a caixa começa.' : 'Esquerda: X é onde a caixa termina.';

    const head = el('div', { class: 'tdw-props-head' },
      el('strong', { text: it.td ? it.td.handleText.trim() : 'Textdraw novo' }),
      it.td ? fileLink(it.td.file, it.td.line) : el('span', { class: 'tdw-muted', text: 'entra no fim do grupo' }));
    const notes = [];
    if (dyn.size) notes.push(el('p', { class: 'tdw-note', text: `Campos calculados no código (${[...dyn].join(', ')}) aparecem bloqueados.` }));
    if (it.td?.repeated) notes.push(el('p', { class: 'tdw-note', text: 'Criado dentro de um laço: a mudança vale para todos os textdraws gerados por esta linha.' }));

    const parts = [head, ...notes,
      el('div', { class: 'tdw-grid2' }, field('X', num('x', 1)), field('Y', num('y', 1))),
      field(font.sprite ? 'Sprite' : font.model ? 'Texto (não aparece)' : 'Texto', font.sprite ? el('div', { class: 'tdw-sprite-field' }, textInput, el('button', { class: 'btn', type: 'button', text: 'Escolher', disabled: dyn.has('text'), onclick: (e) => { e.preventDefault(); openSpritePicker(it.id); } })) : textInput, font.sprite ? null : el('small', { class: 'tdw-hint', text: '~n~ quebra linha, ~r~ ~g~ ~y~ ~w~ mudam a cor, _ vira espaço' })),
      field('Fonte', fontSel),
      font.sprite || font.model ? null : field('Alinhamento', alignSeg),
      font.sprite || font.model ? null : el('div', { class: 'tdw-grid2' }, field('Letra (largura)', num('letterW', 0.01)), field('Letra (altura)', num('letterH', 0.01))),
      el('div', { class: 'tdw-grid2' }, field(font.sprite || font.model ? 'Largura' : 'TextSize X', num('textW', 1)), field(font.sprite || font.model ? 'Altura' : 'TextSize Y', num('textH', 1))),
      el('small', { class: 'tdw-hint', text: sizeHelp }),
      color('color', font.model ? 'Cor' : 'Cor do texto'),
      font.sprite || font.model ? null : el('div', { class: 'tdw-checks' }, check('box', 'Caixa'), check('proportional', 'Proporcional')),
      v.box && !font.sprite && !font.model ? color('boxColor', 'Cor da caixa') : null,
      font.sprite ? null : color('bgColor', font.model ? 'Fundo do modelo' : 'Cor do contorno/sombra'),
      font.sprite || font.model ? null : el('div', { class: 'tdw-grid2' }, field('Contorno', int('outline')), field('Sombra', int('shadow'))),
      font.model ? el('div', { class: 'tdw-grid2' }, field('Modelo', int('model')), field('Zoom', num('zoom', 0.05))) : null,
      font.model ? el('div', { class: 'tdw-grid3' }, field('Rot X', num('rotX', 1)), field('Rot Y', num('rotY', 1)), field('Rot Z', num('rotZ', 1))) : null,
      font.model ? el('div', { class: 'tdw-grid2' }, field('Cor veículo 1', int('vc1')), field('Cor veículo 2', int('vc2'))) : null,
      el('div', { class: 'tdw-checks' }, check('selectable', 'Clicável (SelectTextDraw)')),
      el('div', { class: 'tdw-row' },
        el('button', { class: 'btn', type: 'button', text: 'Duplicar', onclick: duplicateSelected }),
        el('button', { class: 'btn', type: 'button', text: 'Apagar', onclick: deleteSelected })),
      el('datalist', { id: 'tdw-sprites' }, ...spriteNames().map((s) => el('option', { value: s })))];
    ui.props.append(...parts.filter(Boolean));
  }

  let layersTimer = 0;
  function renderLayersSoon() {
    clearTimeout(layersTimer);
    layersTimer = setTimeout(() => { renderLayers(); renderGroups(); }, 150);
  }

  function syncProps() {
    const it = selected()[0];
    if (!it || selected().length !== 1) return;
    for (const input of ui.props.querySelectorAll('input[data-field]')) {
      if (input === document.activeElement || input.type === 'checkbox') continue;
      const val = it.values[input.dataset.field];
      if (typeof val === 'number') input.value = String(round(val, 4));
    }
  }

  function renderFooter() {
    const s = changeStats();
    const parts = [];
    if (s.changed) parts.push(`${s.changed} ${s.changed === 1 ? 'alterado' : 'alterados'}`);
    if (s.created) parts.push(`${s.created} ${s.created === 1 ? 'novo' : 'novos'}`);
    if (s.deleted) parts.push(`${s.deleted} ${s.deleted === 1 ? 'apagado' : 'apagados'}`);
    ui.summary.textContent = parts.length ? parts.join(' · ') : st.lastApplied || 'Nenhuma alteração';
    ui.review.disabled = !parts.length;
    ui.discard.disabled = !parts.length;
    ui.saveBtn.hidden = !(st.lastApplied && host.canSave() && host.unsavedFiles().length);
  }

  function renderAll() {
    renderToolbar();
    renderGroups();
    renderLayers();
    renderProps();
    renderStage();
    renderFooter();
  }

  function saveImports() {
    try {
      localStorage.setItem(IMPORTS_KEY, JSON.stringify([...st.imports]));
    } catch {
      host.notify('hint', 'Importado só nesta aba', 'O código é grande demais para guardar no navegador. Ele some ao recarregar a página.');
    }
  }

  const isImported = (file) => st.imports.has(file);
  const fileLink = (file, line) => (isImported(file)
    ? el('span', { class: 'tdw-muted', text: `${file} (importado)` })
    : el('button', { class: 'link', type: 'button', text: `${file.split('/').pop()}:${line}`, onclick: () => host.openAt(file, line) }));

  function modal(title, subtitle, body, foot, label = title) {
    const close = () => { ui.modal.hidden = true; ui.canvas.focus(); };
    ui.modal.setAttribute('aria-label', label);
    ui.modal.replaceChildren(el('div', { class: 'tdw-modal-card' },
      el('div', { class: 'tdw-modal-head' }, el('strong', { text: title }), subtitle ? el('span', { class: 'tdw-muted', text: subtitle }) : null),
      body,
      el('div', { class: 'tdw-modal-foot' }, ...foot(close))));
    ui.modal.hidden = false;
    return close;
  }

  async function importText(name, text) {
    const found = parseSources([[name, text]], { loose: new Set([name]) });
    if (!found.tds.length) {
      host.notify('hint', 'Nenhum textdraw encontrado', 'Confira se o código tem TextDrawCreate ou CreatePlayerTextDraw.');
      return false;
    }
    let file = name;
    for (let n = 2; st.imports.has(file) || st.sources.has(file); n++) file = name.replace(/(\.\w+)?$/, `-${n}$1`);
    st.imports.set(file, text);
    saveImports();
    await load({ keepWork: true });
    const g = st.groups.find((x) => x.file === file);
    if (g) selectGroup(g.key);
    host.notify('hint', `${found.tds.length} ${found.tds.length === 1 ? 'textdraw importado' : 'textdraws importados'}`, `${found.groups.length} ${found.groups.length === 1 ? 'grupo' : 'grupos'} em ${file}. Edite à vontade e use Exportar para levar o código.`);
    return true;
  }

  function openImport() {
    const name = el('input', { class: 'input mono', value: 'importado.pwn', spellcheck: 'false', 'aria-label': 'Nome' });
    const area = el('textarea', { class: 'input mono tdw-code-in', spellcheck: 'false', placeholder: 'new PlayerText: Banco[MAX_PLAYERS][8];\n\nBanco[playerid][0] = CreatePlayerTextDraw(playerid, 258.0, 99.9, "Texto");\nPlayerTextDrawLetterSize(playerid, Banco[playerid][0], 0.17, 0.898);\n...', 'aria-label': 'Código dos textdraws' });
    const pick = el('button', { class: 'btn', type: 'button', text: 'Abrir arquivo…' });
    const readFile = async (file) => {
      const { text } = decodeText(new Uint8Array(await file.arrayBuffer()));
      area.value = text;
      name.value = file.name;
    };
    pick.addEventListener('click', () => ui.importFile.click());
    ui.importFile.onchange = async () => { const f = ui.importFile.files?.[0]; ui.importFile.value = ''; if (f) await readFile(f); };
    area.addEventListener('dragover', (e) => e.preventDefault());
    area.addEventListener('drop', async (e) => { const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault(); e.stopPropagation(); await readFile(f); });
    const body = el('div', { class: 'tdw-modal-body tdw-import' },
      el('p', { class: 'tdw-help', text: 'Cole o código dos textdraws, vindo de outro editor ou do seu gamemode, ou abra um arquivo .pwn, .txt ou .inc. Pode ser código solto, fora de função. O código importado fica guardado neste navegador.' }),
      el('div', { class: 'tdw-import-row' }, field('Nome', name), pick),
      area);
    const close = modal('Importar textdraws', null, body, (done) => [
      el('button', { class: 'btn', type: 'button', text: 'Cancelar', onclick: done }),
      el('button', { class: 'btn btn-run', type: 'button', text: 'Importar', onclick: async () => {
        const n = (name.value.trim() || 'importado.pwn').replace(/[\\/]/g, '_');
        if (await importText(/\.\w+$/.test(n) ? n : `${n}.pwn`, area.value)) done();
      } }),
    ]);
    area.focus();
    return close;
  }

  function openExport() {
    const g = groupOf();
    if (!g) return host.notify('hint', 'Escolha um grupo', 'Abra um grupo de textdraws para exportar.');
    const list = items().map((it) => it.values);
    const style = detectStyle(st.sources.get(g.file) || '');
    const opts = { name: (g.base || g.label).replace(/[^\w]/g, '_'), kind: g.kind === 'global' ? 'global' : 'player', api: style.british || style.constants ? 'omp' : 'samp', layout: 'array', hex: true, decimals: 3, mode: 'functions' };
    const out = el('pre', { class: 'tdw-code-out' });
    const select = (key, choices) => {
      const s = el('select', { class: 'select' }, ...choices.map(([v, l]) => el('option', { value: v, text: l, selected: String(opts[key]) === v })));
      s.addEventListener('change', () => { opts[key] = s.value === 'true' ? true : s.value === 'false' ? false : /^\d+$/.test(s.value) ? +s.value : s.value; update(); });
      return s;
    };
    const nameIn = el('input', { class: 'input mono', value: opts.name, maxlength: '31', spellcheck: 'false' });
    nameIn.addEventListener('input', () => { if (NAME_RULE.test(nameIn.value.trim())) { opts.name = nameIn.value.trim(); update(); } });
    const code = () => exportCode(list, { ...opts, functions: opts.mode !== 'plain', script: opts.mode === 'script' });
    function update() { out.textContent = code(); }
    update();
    const body = el('div', { class: 'tdw-modal-body tdw-export' },
      el('div', { class: 'tdw-export-opts' },
        field('Nome da variável', nameIn),
        field('Conteúdo', select('mode', [['plain', 'Só os textdraws'], ['functions', 'Com funções'], ['script', 'Filterscript de teste']])),
        field('Tipo', select('kind', [['player', 'Do jogador'], ['global', 'Global']])),
        field('Variáveis', select('layout', [['array', 'Array'], ['single', 'Uma por textdraw']])),
        field('Padrão', select('api', [['omp', 'open.mp'], ['samp', 'SA-MP']])),
        field('Cores', select('hex', [['true', 'Hexadecimal'], ['false', 'Decimal']])),
        field('Casas decimais', select('decimals', [['1', '1'], ['2', '2'], ['3', '3'], ['6', '6']]))),
      el('p', { class: 'tdw-help', text: `${list.length} ${list.length === 1 ? 'textdraw' : 'textdraws'} na ordem das camadas, com as alterações ainda não aplicadas. Com funções gera ${opts.name}_Criar, _Mostrar, _Esconder e _Destruir; o filterscript de teste mostra e esconde com /${opts.name.toLowerCase()}. open.mp usa Colour e TEXT_DRAW_*; SA-MP usa Color e números.` }),
      out);
    modal('Exportar textdraws', g.label, body, (done) => [
      el('button', { class: 'btn', type: 'button', text: 'Fechar', onclick: done }),
      el('button', { class: 'btn', type: 'button', text: 'Baixar .pwn', onclick: () => {
        const url = URL.createObjectURL(new Blob([code()], { type: 'text/plain' }));
        el('a', { href: url, download: `${opts.name}.pwn` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } }),
      el('button', { class: 'btn btn-run', type: 'button', text: 'Copiar código', onclick: async (e) => {
        try { await navigator.clipboard.writeText(code()); e.target.textContent = 'Copiado'; } catch { e.target.textContent = 'Selecione e copie'; }
        setTimeout(() => (e.target.textContent = 'Copiar código'), 1800);
      } }),
    ]);
  }

  function openSpritePicker(id) {
    const search = el('input', { class: 'input', type: 'search', placeholder: 'Buscar sprite (ex.: chit, radar, white)', 'aria-label': 'Buscar sprite' });
    const lib = el('select', { class: 'select', 'aria-label': 'Biblioteca' });
    const grid = el('div', { class: 'tdw-sprites' });
    const render = () => {
      const cat = spriteCatalog();
      if (!cat) { grid.replaceChildren(el('p', { class: 'empty', text: 'Carregando os sprites…' })); return; }
      if (!lib.options.length) lib.append(el('option', { value: '', text: 'Todas as bibliotecas' }), ...Object.keys(cat).sort().map((k) => el('option', { value: k, text: k.toUpperCase() })));
      const q = search.value.trim().toLowerCase();
      const all = [];
      for (const [l, names] of Object.entries(cat)) {
        if (lib.value && l !== lib.value) continue;
        for (const [n, [w, h]] of Object.entries(names)) if (!q || `${l}:${n}`.includes(q)) all.push({ name: `${l.toUpperCase()}:${n}`, w, h });
      }
      grid.replaceChildren(...all.slice(0, 400).map((sp) => el('button', { class: 'tdw-sprite', type: 'button', title: `${sp.name} (${sp.w}×${sp.h})`, onclick: () => {
        checkpoint();
        setValues(id, { ...itemById(id).values, text: sp.name });
        close();
        renderAll();
      } }, el('img', { src: spriteUrl(sp.name), alt: '', loading: 'lazy' }), el('span', { text: sp.name }))),
      all.length > 400 ? el('p', { class: 'tdw-help', text: `Mostrando 400 de ${all.length}. Busque pelo nome para achar o resto.` }) : null,
      !all.length ? el('p', { class: 'empty', text: 'Nenhum sprite com esse nome.' }) : null);
    };
    search.addEventListener('input', render);
    lib.addEventListener('change', render);
    const body = el('div', { class: 'tdw-modal-body' }, el('div', { class: 'tdw-sprite-bar' }, search, lib), grid);
    const close = modal('Escolher sprite', 'texturas do jogo', body, (done) => [el('button', { class: 'btn', type: 'button', text: 'Fechar', onclick: done })]);
    render();
    if (!spriteCatalog()) onSprites(() => { if (!ui.modal.hidden && grid.isConnected) render(); });
    search.focus();
  }

  function styleFor(file, td) {
    return detectStyle(st.sources.get(file) || '', td);
  }

  function buildPlan() {
    const files = new Map();
    const skipped = [];
    const warnings = [];
    const add = (file, edit) => {
      if (!files.has(file)) files.set(file, []);
      files.get(file).push(edit);
    };
    for (const td of st.parsed.tds) {
      if (st.deleted.has(td.uid)) {
        const src = st.sources.get(td.file);
        const r = deleteRange(src, td);
        add(td.file, { s: r.s, e: r.e, text: '' });
        const pattern = new RegExp(td.handle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\[/g, '\\s*\\[\\s*').replace(/\\\]/g, '\\s*\\]'), 'g');
        for (const [file, text] of st.sources) {
          for (const m of text.matchAll(pattern)) {
            if (file === td.file && m.index >= r.s && m.index < r.e) continue;
            const line = text.slice(0, m.index).split('\n').length;
            warnings.push({ file, line, text: `${td.handle} ainda é usado aqui.` });
            if (warnings.length > 40) break;
          }
        }
        continue;
      }
      const next = st.work.get(td.uid);
      if (!next || sameValues(td.values, next)) continue;
      const { edits, skipped: sk } = diffTextdraw(td, next, styleFor(td.file, td));
      for (const ed of edits) add(ed.file, ed);
      for (const k of sk) skipped.push({ file: td.file, line: k.line, text: `${td.handle}: ${k.field} é calculado no código (${k.expr}) e não foi alterado.` });
    }
    const byGroup = new Map();
    for (const c of st.created) {
      if (!byGroup.has(c.groupKey)) byGroup.set(c.groupKey, []);
      byGroup.get(c.groupKey).push(c);
    }
    for (const [key, list] of byGroup) {
      const g = groupOf(key);
      if (!g) continue;
      const alive = g.tds.filter((t) => !st.deleted.has(t.uid));
      const anchor = alive[alive.length - 1] || g.tds[g.tds.length - 1];
      const style = styleFor(anchor.file, anchor);
      let maxIndex = -1;
      const blocks = list.map((c, i) => {
        const nh = nextHandle(g, i);
        maxIndex = Math.max(maxIndex, nh.index);
        return createBlock({ ...anchor, handleText: nh.handleText }, c.values, style);
      });
      if (st.deleted.has(anchor.uid)) {
        const r = deleteRange(st.sources.get(anchor.file), anchor);
        const del = files.get(anchor.file).find((ed) => ed.s === r.s && ed.e === r.e);
        del.text = blocks.join('\n\n') + '\n';
      } else {
        add(anchor.file, { s: anchor.blockEnd, e: anchor.blockEnd, text: '\n\n' + blocks.join('\n\n') });
      }
      for (const [file, text] of st.sources) {
        const decl = findDeclaration(text, g.base);
        if (!decl) continue;
        const last = decl.dims[decl.dims.length - 1];
        const size = parseInt(last.text.trim(), 10);
        if (Number.isFinite(size) && /^\s*\d+\s*$/.test(last.text)) {
          if (maxIndex + 1 > size) add(file, { s: last.s, e: last.e, text: String(maxIndex + 1) });
        } else if (last.text.trim()) {
          warnings.push({ file, line: text.slice(0, last.s).split('\n').length, text: `O tamanho de ${g.base} é ${last.text.trim()}. Confira se cabe o índice ${maxIndex}.` });
        }
        break;
      }
    }
    const merged = [...files].map(([file, edits]) => {
      const out = [];
      for (const ed of [...edits].sort((a, b) => a.s - b.s || a.e - b.e)) {
        const prev = out[out.length - 1];
        if (prev && prev.s === ed.s && prev.e === prev.s && ed.e === ed.s) prev.text += ed.text;
        else out.push({ ...ed });
      }
      return [file, out];
    });
    return { files: merged.map(([file, edits]) => ({ file, edits, hunks: hunks(st.sources.get(file), edits) })), skipped, warnings };
  }

  async function openReview() {
    await load({ keepWork: true });
    const plan = buildPlan();
    const total = plan.files.reduce((n, f) => n + f.edits.length, 0);
    const close = () => { ui.modal.hidden = true; ui.canvas.focus(); };
    const body = el('div', { class: 'tdw-modal-body' });
    if (!total) body.append(el('p', { class: 'empty', text: 'Nada para aplicar.' }));
    for (const f of plan.files) {
      body.append(el('h3', { class: 'tdw-file', text: f.file }));
      for (const h of f.hunks) {
        body.append(el('div', { class: 'tdw-hunk' },
          el('div', { class: 'tdw-hunk-head', text: `linha ${h.line}` }),
          ...h.lines.map((l) => el('pre', { class: l.t === '-' ? 'del' : l.t === '+' ? 'add' : 'ctx', text: `${l.t} ${l.text}` }))));
      }
    }
    const notes = [...plan.skipped.map((s) => ({ ...s, kind: 'skip' })), ...plan.warnings.map((w) => ({ ...w, kind: 'warn' }))];
    if (notes.length) {
      body.append(el('h3', { class: 'tdw-file', text: 'Atenção' }), ...notes.slice(0, 30).map((n) => el('p', { class: 'tdw-note' },
        el('button', { class: 'link', type: 'button', text: `${n.file.split('/').pop()}:${n.line}`, onclick: () => { close(); host.openAt(n.file, n.line); } }), ' ', n.text)));
    }
    ui.modal.replaceChildren(el('div', { class: 'tdw-modal-card' },
      el('div', { class: 'tdw-modal-head' }, el('strong', { text: 'Revisar alterações no código' }), el('span', { class: 'tdw-muted', text: `${total} ${total === 1 ? 'trecho' : 'trechos'} em ${plan.files.length} ${plan.files.length === 1 ? 'arquivo' : 'arquivos'}` })),
      body,
      el('div', { class: 'tdw-modal-foot' },
        el('button', { class: 'btn', type: 'button', text: 'Voltar', onclick: close }),
        el('button', { class: 'btn btn-run', type: 'button', text: 'Aplicar no código', disabled: !total, onclick: () => apply(plan, close) }))));
    ui.modal.hidden = false;
    ui.modal.querySelector('.btn-run')?.focus();
  }

  async function apply(plan, close) {
    const done = [];
    for (const f of plan.files) {
      if (st.imports.has(f.file)) {
        st.imports.set(f.file, applyEdits(st.imports.get(f.file), f.edits));
        saveImports();
        done.push(f.file);
        continue;
      }
      if (await host.applyFileEdits(f.file, f.edits)) done.push(f.file);
      else host.notify('error', 'Não foi possível alterar', f.file);
    }
    close();
    st.lastApplied = done.length ? `Aplicado em ${done.length} ${done.length === 1 ? 'arquivo' : 'arquivos'}${host.canSave() ? '' : '. Os arquivos ficam alterados no editor'}` : null;
    host.notify('hint', 'Textdraws aplicados no código', `${done.join(', ')}. ${host.canSave() ? 'Use Salvar arquivos (ou Ctrl+S em cada aba) para gravar no disco.' : 'Compile para conferir.'}`);
    await load();
  }

  ui.review.addEventListener('click', openReview);
  ui.importBtn.addEventListener('click', openImport);
  ui.exportBtn.addEventListener('click', openExport);
  ui.bgFile.addEventListener('change', async () => {
    const f = ui.bgFile.files?.[0];
    ui.bgFile.value = '';
    if (!f) return;
    try {
      st.bgImage = await createImageBitmap(f);
    } catch {
      return host.notify('error', 'Imagem inválida', 'Não consegui abrir essa imagem.');
    }
    st.bg = 'imagem';
    const ratio = st.bgImage.width / st.bgImage.height;
    st.aspect = Math.abs(ratio - 16 / 9) < Math.abs(ratio - 4 / 3) ? 16 / 9 : 4 / 3;
    renderToolbar();
    renderStage();
  });
  ui.discard.addEventListener('click', () => {
    if (!hasChanges()) return;
    checkpoint();
    st.work.clear();
    st.created = [];
    st.deleted.clear();
    st.sel.clear();
    renderAll();
  });
  ui.saveBtn.addEventListener('click', async () => {
    await host.saveFiles(host.unsavedFiles());
    st.lastApplied = 'Arquivos salvos';
    renderFooter();
  });
  ui.filter.addEventListener('input', () => { st.filter = ui.filter.value; renderGroups(); });
  ui.modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') { ui.modal.hidden = true; ui.canvas.focus(); } });
  ui.newGroupBtn.addEventListener('click', () => { ui.newGroup.hidden = !ui.newGroup.hidden; if (!ui.newGroup.hidden) ui.newName.focus(); });
  ui.newGroup.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = ui.newName.value.trim();
    if (!NAME_RULE.test(name)) return host.notify('hint', 'Nome inválido', 'Use letras, números e _, começando por letra.');
    if (st.groups.some((g) => g.base === name) || [...st.sources.values()].some((t) => new RegExp(`\\b${name}\\b`).test(t))) return host.notify('hint', 'Nome em uso', `${name} já existe no código.`);
    const target = host.newGroupTarget();
    if (!target) return host.notify('hint', 'Abra um arquivo', 'Não encontrei onde colocar o grupo novo.');
    if (hasChanges()) return host.notify('hint', 'Aplique antes', 'Revise e aplique (ou descarte) as alterações atuais antes de criar um grupo.');
    const player = ui.newKind.value === 'player';
    const src = st.sources.get(target) || '';
    const style = detectStyle(src);
    const tpl = { kind: player ? 'player' : 'global', indent: '\t', handleText: player ? `${name}[playerid][0]` : `${name}[0]`, playerid: 'playerid' };
    const block = createBlock(tpl, newTextdraw({ text: name, font: 1, letterW: 0.3, letterH: 1.5, color: 0xffffffff, shadow: 0, outline: 1, align: 2, x: 320, y: 200 }), style);
    const show = player ? `PlayerTextDrawShow(playerid, ${name}[playerid][i])` : `TextDrawShowForPlayer(playerid, ${name}[i])`;
    const hide = player ? `PlayerTextDrawHide(playerid, ${name}[playerid][i])` : `TextDrawHideForPlayer(playerid, ${name}[i])`;
    const size = player ? `sizeof ${name}[]` : `sizeof ${name}`;
    const code = [
      '', '',
      player ? `new PlayerText:${name}[MAX_PLAYERS][1];` : `new Text:${name}[1];`,
      '',
      `stock ${name}_Criar(${player ? 'playerid' : ''})`, '{', block, '\treturn 1;', '}',
      '',
      `stock ${name}_Mostrar(playerid)`, '{', `\tfor (new i = 0; i < ${size}; i++) ${show};`, '\treturn 1;', '}',
      '',
      `stock ${name}_Esconder(playerid)`, '{', `\tfor (new i = 0; i < ${size}; i++) ${hide};`, '\treturn 1;', '}',
      '',
    ].join('\n');
    const at = src.replace(/\s+$/, '').length;
    if (!(await host.applyFileEdits(target, [{ s: at, e: src.length, text: code }]))) return;
    ui.newGroup.hidden = true;
    ui.newName.value = '';
    host.notify('hint', `Grupo ${name} criado`, `O código foi gerado no fim de ${target}. Chame ${name}_Criar(${player ? 'playerid' : ''}) em ${player ? 'OnPlayerConnect' : 'OnGameModeInit'} e ${name}_Mostrar(playerid) para exibir.`);
    await load();
    const g = st.groups.find((x) => x.base === name || x.label === name);
    if (g) selectGroup(g.key);
  });

  new ResizeObserver(() => { if (!root.hidden) renderStage(); }).observe(ui.stage);
  onSprites(() => { if (!root.hidden) renderStage(); });
  document.fonts?.load('700 16px Jost').then(() => { if (!root.hidden) renderStage(); }, () => {});

  return {
    async open() {
      await load({ keepWork: true });
      ui.canvas.focus();
    },
    hasChanges,
    refresh: () => renderAll(),
  };
}
