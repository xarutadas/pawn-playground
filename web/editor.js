const MONACO = 'https://cdn.jsdelivr.net/npm/monaco-editor@0.52.2/min';

const KEYWORDS = ['new', 'static', 'stock', 'public', 'forward', 'native', 'const', 'enum', 'if', 'else', 'for', 'while', 'do',
  'switch', 'case', 'default', 'return', 'break', 'continue', 'goto', 'sizeof', 'tagof', 'state', 'sleep', 'exit', 'assert',
  'char', 'defined', 'operator', 'true', 'false'];

function splitParams(text) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const c of text) {
    if (c === '{' || c === '(' || c === '[') depth++;
    if (c === '}' || c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export function parseIncludes(includes) {
  const natives = new Map();
  const callbacks = new Map();
  const constants = new Set();
  for (const text of Object.values(includes)) {
    for (const m of text.matchAll(/^native\s+(?:\w+:)?(\w+)\s*\(([^)]*)\)/gm)) natives.set(m[1], splitParams(m[2]));
    for (const m of text.matchAll(/^forward\s+(On\w+)\s*\(([^)]*)\)/gm)) callbacks.set(m[1], splitParams(m[2]));
    for (const m of text.matchAll(/^#define\s+([A-Z][A-Z0-9_]+)\b/gm)) if (!m[1].startsWith('_')) constants.add(m[1]);
  }
  for (const text of Object.values(includes)) {
    for (const m of text.matchAll(/^#define\s+([A-Z]\w*[a-z]\w*)\s+(\w+)\s*$/gm)) if (natives.has(m[2])) natives.set(m[1], natives.get(m[2]));
  }
  return { natives, callbacks, constants };
}

function loadMonaco() {
  return new Promise((resolve, reject) => {
    if (!window.require) return reject(new Error('loader'));
    const timer = setTimeout(() => reject(new Error('timeout')), 15000);
    window.MonacoEnvironment = {
      getWorkerUrl: () => `data:text/javascript;charset=utf-8,${encodeURIComponent(`self.MonacoEnvironment={baseUrl:'${MONACO}/'};importScripts('${MONACO}/vs/base/worker/workerMain.js');`)}`,
    };
    window.require.config({ paths: { vs: MONACO + '/vs' } });
    window.require(['vs/editor/editor.main'], () => { clearTimeout(timer); resolve(window.monaco); }, reject);
  });
}

const hintStore = new Map();

function definePawn(monaco, api) {
  monaco.languages.registerCodeActionProvider('pawn', {
    provideCodeActions(model, range, context) {
      const entry = hintStore.get(model.uri.toString());
      if (!entry || entry.version !== model.getAlternativeVersionId()) return { actions: [], dispose() {} };
      const actions = [];
      for (const h of entry.hints) {
        if (!h.fixes.length) continue;
        const a = model.getPositionAt(h.s);
        const b = model.getPositionAt(h.e);
        if (b.lineNumber < range.startLineNumber || a.lineNumber > range.endLineNumber) continue;
        for (const fix of h.fixes) {
          actions.push({
            title: fix.title,
            kind: 'quickfix',
            isPreferred: true,
            diagnostics: context.markers.filter((m) => m.code === h.code),
            edit: {
              edits: fix.edits.map((ed) => {
                const p = model.getPositionAt(ed.s);
                const q = model.getPositionAt(ed.e);
                return { resource: model.uri, textEdit: { range: new monaco.Range(p.lineNumber, p.column, q.lineNumber, q.column), text: ed.text }, versionId: model.getVersionId() };
              }),
            },
          });
        }
      }
      return { actions, dispose() {} };
    },
  }, { providedCodeActionKinds: ['quickfix'] });

  monaco.languages.register({ id: 'pawn', extensions: ['.pwn', '.inc'] });
  monaco.languages.setLanguageConfiguration('pawn', {
    comments: { lineComment: '//', blockComment: ['/*', '*/'] },
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '"', close: '"', notIn: ['string'] }, { open: "'", close: "'", notIn: ['string'] }],
    surroundingPairs: [{ open: '(', close: ')' }, { open: '"', close: '"' }, { open: '{', close: '}' }],
    indentationRules: { increaseIndentPattern: /^.*\{[^}"']*$/, decreaseIndentPattern: /^\s*\}/ },
  });
  monaco.languages.setMonarchTokensProvider('pawn', {
    keywords: KEYWORDS,
    tokenizer: {
      root: [
        [/^\s*#\s*include\b/, 'directive', '@include'],
        [/^\s*#\s*\w+/, 'directive'],
        [/\b(?:CMD|COMMAND|YCMD)(?=:)/, 'keyword'],
        [/\b(?:bool|Float|_|[A-Z]\w*)(?=:[^:])/, 'type'],
        [/\bOn[A-Z]\w*(?=\s*\()/, 'callback'],
        [/[a-zA-Z_@][\w@]*/, { cases: { '@keywords': 'keyword', '@default': 'identifier' } }],
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/"/, 'string', '@string'],
        [/'(?:\\.|[^'\\])'/, 'string'],
        [/0x[0-9a-fA-F]+/, 'number'],
        [/0b[01]+/, 'number'],
        [/\d+\.\d+(?:e[-+]?\d+)?/, 'number'],
        [/\d+/, 'number'],
        [/[{}()[\]]/, '@brackets'],
      ],
      include: [
        [/\s+/, ''],
        [/<[^>]*>|"[^"]*"/, 'string', '@pop'],
        [/$/, '', '@pop'],
      ],
      comment: [[/[^*/]+/, 'comment'], [/\*\//, 'comment', '@pop'], [/[*/]/, 'comment']],
      string: [
        [/\{[0-9A-Fa-f]{6}\}/, 'string.color'],
        [/[^\\"{]+/, 'string'],
        [/\\./, 'string.escape'],
        [/\{/, 'string'],
        [/"/, 'string', '@pop'],
      ],
    },
  });

  monaco.editor.defineTheme('pawn-dusk', {
    base: 'vs-dark',
    inherit: true,
    rules: [
      { token: '', foreground: 'e6e0d6' },
      { token: 'comment', foreground: '6f6a78', fontStyle: 'italic' },
      { token: 'keyword', foreground: 'e2894b' },
      { token: 'directive', foreground: 'c792d8' },
      { token: 'string', foreground: 'a9c4e4' },
      { token: 'string.color', foreground: 'e8c46a' },
      { token: 'string.escape', foreground: 'e8c46a' },
      { token: 'number', foreground: 'e8c46a' },
      { token: 'type', foreground: '7cc7bd' },
      { token: 'callback', foreground: 'f2b57f' },
    ],
    colors: {
      'editor.background': '#131218',
      'editor.foreground': '#e6e0d6',
      'editor.lineHighlightBackground': '#1b1a22',
      'editor.lineHighlightBorder': '#1b1a22',
      'editorLineNumber.foreground': '#4a4652',
      'editorLineNumber.activeForeground': '#b7b0a5',
      'editor.selectionBackground': '#e2894b40',
      'editor.inactiveSelectionBackground': '#e2894b22',
      'editorCursor.foreground': '#e2894b',
      'editorIndentGuide.background1': '#22212a',
      'editorIndentGuide.activeBackground1': '#3a3844',
      'editorWidget.background': '#1c1b22',
      'editorWidget.border': '#302e38',
      'editorSuggestWidget.background': '#1c1b22',
      'editorSuggestWidget.border': '#302e38',
      'editorSuggestWidget.selectedBackground': '#2c2a34',
      'editorHoverWidget.background': '#1c1b22',
      'editorHoverWidget.border': '#302e38',
      'editorBracketMatch.background': '#e2894b22',
      'editorBracketMatch.border': '#e2894b66',
      'scrollbarSlider.background': '#ffffff12',
      'scrollbarSlider.hoverBackground': '#ffffff22',
      'editorError.foreground': '#ef6a5a',
      'editorWarning.foreground': '#e8c46a',
    },
  });

  const { natives, callbacks, constants } = api;
  const K = monaco.languages.CompletionItemKind;
  const snippet = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
  monaco.languages.registerCompletionItemProvider('pawn', {
    provideCompletionItems(model, position) {
      const word = model.getWordUntilPosition(position);
      const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
      const suggestions = [];
      for (const [name, params] of natives) {
        suggestions.push({ label: name, kind: K.Function, detail: `${name}(${params.join(', ')})`, insertText: `${name}($0)`, insertTextRules: snippet, range });
      }
      for (const [name, params] of callbacks) {
        suggestions.push({ label: name, kind: K.Event, detail: 'callback', insertText: `public ${name}(${params.join(', ')})\n{\n\t$0\n\treturn 1;\n}`, insertTextRules: snippet, range });
      }
      for (const name of constants) suggestions.push({ label: name, kind: K.Constant, insertText: name, range });
      for (const name of KEYWORDS) suggestions.push({ label: name, kind: K.Keyword, insertText: name, range });
      return { suggestions };
    },
  });

  monaco.languages.registerHoverProvider('pawn', {
    provideHover(model, position) {
      const word = model.getWordAtPosition(position);
      if (!word) return null;
      const params = natives.get(word.word) || callbacks.get(word.word);
      if (!params) return null;
      const kind = natives.has(word.word) ? 'native' : 'forward';
      return { contents: [{ value: '```pawn\n' + `${kind} ${word.word}(${params.join(', ')});` + '\n```' }] };
    },
  });

  monaco.languages.registerSignatureHelpProvider('pawn', {
    signatureHelpTriggerCharacters: ['(', ','],
    provideSignatureHelp(model, position) {
      const text = model.getValueInRange({ startLineNumber: Math.max(1, position.lineNumber - 8), startColumn: 1, endLineNumber: position.lineNumber, endColumn: position.column });
      let depth = 0;
      let commas = 0;
      let inString = false;
      for (let i = text.length - 1; i >= 0; i--) {
        const c = text[i];
        if (c === '"' && text[i - 1] !== '\\') inString = !inString;
        if (inString) continue;
        if (c === ')' || c === ']' || c === '}') depth++;
        else if ((c === '(' || c === '[' || c === '{') && depth > 0) depth--;
        else if (c === ',' && depth === 0) commas++;
        else if (c === '(') {
          const name = text.slice(0, i).match(/(\w+)\s*$/)?.[1];
          const params = name && natives.get(name);
          if (!params) return null;
          const label = `${name}(${params.join(', ')})`;
          let at = name.length + 1;
          const parameters = params.map((p) => { const r = { label: [at, at + p.length] }; at += p.length + 2; return r; });
          return { value: { signatures: [{ label, parameters }], activeSignature: 0, activeParameter: Math.min(commas, params.length - 1) }, dispose() {} };
        }
      }
      return null;
    },
  });

  monaco.languages.registerColorProvider('pawn', {
    provideDocumentColors(model) {
      const out = [];
      const text = model.getValue();
      const push = (index, length, hex, alpha) => {
        const start = model.getPositionAt(index);
        const end = model.getPositionAt(index + length);
        out.push({
          range: { startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column },
          color: { red: parseInt(hex.slice(0, 2), 16) / 255, green: parseInt(hex.slice(2, 4), 16) / 255, blue: parseInt(hex.slice(4, 6), 16) / 255, alpha },
        });
      };
      for (const m of text.matchAll(/\{([0-9A-Fa-f]{6})\}/g)) push(m.index, m[0].length, m[1], 1);
      for (const m of text.matchAll(/0x([0-9A-Fa-f]{8})\b/g)) push(m.index, m[0].length, m[1].slice(0, 6), parseInt(m[1].slice(6), 16) / 255);
      return out;
    },
    provideColorPresentations(model, { color, range }) {
      const h = (v) => Math.round(v * 255).toString(16).toUpperCase().padStart(2, '0');
      const rgb = h(color.red) + h(color.green) + h(color.blue);
      const original = model.getValueInRange(range);
      return [{ label: original.startsWith('{') ? `{${rgb}}` : `0x${rgb}${h(color.alpha)}` }];
    },
  });
}

const LANGUAGES = {
  pwn: 'pawn', inc: 'pawn', p: 'pawn', pawn: 'pawn', json: 'json', md: 'markdown', ini: 'ini', cfg: 'ini', sql: 'sql',
  xml: 'xml', yml: 'yaml', yaml: 'yaml', sh: 'shell', bat: 'bat', py: 'python', js: 'javascript', html: 'html', css: 'css',
};
const languageOf = (path) => LANGUAGES[path.slice(path.lastIndexOf('.') + 1).toLowerCase()] || 'plaintext';

export async function createEditor(host, { api, onChange, onRun, onSave, onGutter = () => {} }) {
  const marks = new Map();
  try {
    const monaco = await loadMonaco();
    definePawn(monaco, api);
    await document.fonts?.load('14px "JetBrains Mono"').catch(() => {});
    const editor = monaco.editor.create(host, {
      model: null,
      theme: 'pawn-dusk',
      fontFamily: "'JetBrains Mono', ui-monospace, Menlo, monospace",
      fontSize: 14,
      lineHeight: 22,
      tabSize: 4,
      insertSpaces: false,
      detectIndentation: false,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      padding: { top: 14, bottom: 14 },
      automaticLayout: true,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      renderLineHighlight: 'line',
      overviewRulerBorder: false,
      fixedOverflowWidgets: true,
      colorDecorators: true,
      guides: { indentation: true, bracketPairs: false },
      bracketPairColorization: { enabled: false },
      glyphMargin: true,
    });
    const models = new Map();
    const decos = new Map();
    const decoIds = new Map();
    const applyDecos = (path) => {
      const model = models.get(path);
      if (!model) return;
      for (const [owner, byPath] of decos) {
        const key = `${owner}|${path}`;
        const list = (byPath[path] || []).filter((d) => d.line >= 1 && d.line <= model.getLineCount()).map((d) => ({
          range: new monaco.Range(d.line, 1, d.line, 1),
          options: {
            isWholeLine: true,
            linesDecorationsClassName: d.lines || undefined,
            glyphMarginClassName: d.glyph || undefined,
            className: d.cls || undefined,
            glyphMarginHoverMessage: d.hover ? { value: d.hover } : undefined,
            hoverMessage: d.lineHover ? { value: d.lineHover } : undefined,
            stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          },
        }));
        decoIds.set(key, model.deltaDecorations(decoIds.get(key) || [], list));
      }
    };
    editor.onMouseDown((e) => {
      const t = e.target.type;
      if ((t === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN || t === monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS) && active && e.target.position) {
        onGutter(active, e.target.position.lineNumber);
      }
    });
    const views = new Map();
    const saved = new Map();
    const original = new Map();
    let active = null;
    const uri = (path) => monaco.Uri.from({ scheme: 'file', path: '/' + path });
    const severity = (kind) => (kind === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Error);
    const applyMarks = (path) => {
      const model = models.get(path);
      if (!model) return;
      for (const [owner, list] of marks) {
        monaco.editor.setModelMarkers(model, owner, list.filter((m) => m.file === path && m.line).map((m) => {
          const line = Math.min(m.line, model.getLineCount());
          return { startLineNumber: line, endLineNumber: line, startColumn: 1, endColumn: model.getLineMaxColumn(line), message: m.text, severity: severity(m.kind) };
        }));
      }
    };
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, onRun);
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => active && onSave(active));

    const api_ = {
      open(path, text, { readOnly = false } = {}) {
        let model = models.get(path);
        if (!model) {
          model = monaco.editor.createModel(text, languageOf(path), uri(path));
          models.set(path, model);
          saved.set(path, model.getAlternativeVersionId());
          original.set(path, model.getAlternativeVersionId());
          model.onDidChangeContent(() => onChange(path, model.getValue()));
          applyMarks(path);
          applyDecos(path);
        }
        if (active && models.has(active)) views.set(active, editor.saveViewState());
        active = path;
        editor.setModel(model);
        editor.updateOptions({ readOnly });
        if (views.has(path)) editor.restoreViewState(views.get(path));
        editor.focus();
      },
      has: (path) => models.has(path),
      active: () => active,
      text: (path = active) => models.get(path)?.getValue() ?? null,
      get: () => (active ? models.get(active).getValue() : ''),
      dirty: (path) => models.has(path) && models.get(path).getAlternativeVersionId() !== saved.get(path),
      edited: (path) => models.has(path) && models.get(path).getAlternativeVersionId() !== original.get(path),
      markSaved(path) { if (models.has(path)) saved.set(path, models.get(path).getAlternativeVersionId()); },
      close(path) {
        const model = models.get(path);
        if (!model) return;
        if (api_.edited(path)) return;
        model.dispose();
        models.delete(path);
        views.delete(path);
        if (active === path) { active = null; editor.setModel(null); }
      },
      closeAll() {
        for (const model of models.values()) model.dispose();
        models.clear(); views.clear(); saved.clear(); original.clear(); decoIds.clear();
        active = null;
        editor.setModel(null);
      },
      replace(text) {
        const model = models.get(active);
        if (!model) return;
        editor.pushUndoStop();
        editor.executeEdits('example', [{ range: model.getFullModelRange(), text }]);
        editor.pushUndoStop();
        editor.setScrollTop(0);
        editor.setPosition({ lineNumber: 1, column: 1 });
      },
      reveal(line) {
        const model = models.get(active);
        if (!model) return;
        const l = Math.min(line, model.getLineCount());
        editor.revealLineInCenter(l);
        editor.setPosition({ lineNumber: l, column: model.getLineFirstNonWhitespaceColumn(l) || 1 });
        editor.focus();
      },
      markers(owner, list) {
        marks.set(owner, list);
        for (const path of models.keys()) applyMarks(path);
      },
      setHints(path, hints) {
        const model = models.get(path);
        if (!model) return;
        hintStore.set(model.uri.toString(), { version: model.getAlternativeVersionId(), hints });
        monaco.editor.setModelMarkers(model, 'hints', hints.map((h) => {
          const a = model.getPositionAt(h.s);
          const b = model.getPositionAt(h.e);
          return {
            startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column,
            message: h.message + (h.fixes.length ? `\n\nCorreção rápida: ${h.fixes.map((f) => f.title).join(' / ')} (${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘.' : 'Ctrl+.'})` : ''),
            severity: h.severity === 'warning' ? monaco.MarkerSeverity.Warning : monaco.MarkerSeverity.Info,
            source: 'dica', code: h.code,
          };
        }));
      },
      decorate(owner, byPath) {
        decos.set(owner, byPath);
        for (const path of models.keys()) applyDecos(path);
      },
      applyEdits(path, edits) {
        const model = models.get(path);
        if (!model) return false;
        const ops = edits.map((ed) => {
          const a = model.getPositionAt(ed.s);
          const b = model.getPositionAt(ed.e);
          return { range: new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column), text: ed.text, forceMoveMarkers: true };
        });
        model.pushStackElement();
        model.pushEditOperations([], ops, () => null);
        model.pushStackElement();
        return true;
      },
      focus: () => editor.focus(),
      layout: () => editor.layout(),
    };
    return api_;
  } catch {
    const area = document.createElement('textarea');
    area.className = 'editor-fallback';
    area.spellcheck = false;
    area.setAttribute('aria-label', 'Código');
    host.append(area);
    const texts = new Map();
    const original = new Map();
    const saved = new Map();
    let active = null;
    area.addEventListener('input', () => {
      texts.set(active, area.value);
      onChange(active, area.value);
    });
    area.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); onRun(); }
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); onSave(active); }
      if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '\t'); }
    });
    return {
      open(path, text, { readOnly = false } = {}) {
        if (!texts.has(path)) { texts.set(path, text); original.set(path, text); saved.set(path, text); }
        active = path;
        area.value = texts.get(path);
        area.readOnly = readOnly;
      },
      has: (path) => texts.has(path),
      active: () => active,
      text: (path = active) => texts.get(path) ?? null,
      get: () => texts.get(active) ?? '',
      dirty: (path) => texts.get(path) !== saved.get(path),
      edited: (path) => texts.get(path) !== original.get(path),
      markSaved(path) { saved.set(path, texts.get(path)); },
      close(path) { if (texts.get(path) === original.get(path)) texts.delete(path); if (active === path) { active = null; area.value = ''; } },
      closeAll() { texts.clear(); original.clear(); saved.clear(); active = null; area.value = ''; },
      replace(text) { texts.set(active, text); area.value = text; onChange(active, text); },
      reveal(line) {
        const lines = area.value.split('\n');
        const pos = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
        area.focus();
        area.setSelectionRange(pos, pos + (lines[line - 1] || '').length);
      },
      markers() {},
      setHints() {},
      decorate() {},
      applyEdits(path, edits) {
        if (!texts.has(path)) return false;
        let out = texts.get(path);
        for (const ed of [...edits].sort((a, b) => b.s - a.s)) out = out.slice(0, ed.s) + ed.text + out.slice(ed.e);
        texts.set(path, out);
        if (active === path) area.value = out;
        onChange(path, out);
        return true;
      },
      focus: () => area.focus(),
      layout() {},
    };
  }
}
