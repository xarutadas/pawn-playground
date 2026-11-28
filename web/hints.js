import { tokenize, collectDefines, evalExpr } from './tdparse.js';

const COMPARE = new Set(['<', '>', '<=', '>=', '==', '!=']);
const INPUT_NAMES = new Set(['inputtext', 'params', 'cmdtext', 'text']);

function functions(toks) {
  const out = [];
  let depth = 0;
  let current = null;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.t !== 'p') continue;
    if (t.v === '{') {
      if (depth === 0) {
        const header = headerOf(toks, i);
        current = header ? { ...header, open: i } : null;
      }
      depth++;
    } else if (t.v === '}') {
      depth = Math.max(0, depth - 1);
      if (depth === 0 && current) {
        out.push({ ...current, close: i });
        current = null;
      }
    }
  }
  return out;
}

function headerOf(toks, brace) {
  if (toks[brace - 1]?.v !== ')') return null;
  let d = 0;
  let j = brace - 1;
  for (; j >= 0; j--) {
    if (toks[j].v === ')') d++;
    else if (toks[j].v === '(' && --d === 0) break;
  }
  const name = toks[j - 1];
  if (!name || name.t !== 'id') return null;
  const params = [];
  for (let k = j + 1; k < brace - 1; k++) {
    if (toks[k].t === 'id' && (toks[k + 1]?.v === ',' || toks[k + 1]?.v === ')' || toks[k + 1]?.v === '[' || toks[k + 1]?.v === '=')) params.push(toks[k].v);
  }
  return { name: name.v, params };
}

function matchParen(toks, open) {
  let d = 0;
  for (let i = open; i < toks.length; i++) {
    if (toks[i].v === '(' || toks[i].v === '[') d++;
    else if (toks[i].v === ')' || toks[i].v === ']') { if (--d === 0) return i; }
  }
  return toks.length - 1;
}

function callArgs(toks, open) {
  const close = matchParen(toks, open);
  const args = [];
  let d = 0;
  let start = open + 1;
  for (let i = open + 1; i < close; i++) {
    const v = toks[i].v;
    if (v === '(' || v === '[' || v === '{') d++;
    else if (v === ')' || v === ']' || v === '}') d--;
    else if (v === ',' && d === 0) { args.push(toks.slice(start, i)); start = i + 1; }
  }
  if (close > start) args.push(toks.slice(start, close));
  return { args, close };
}

function statementStart(toks, i, floor) {
  for (let j = i - 1; j > floor; j--) {
    const v = toks[j].v;
    if (v === ';' || v === '{' || v === '}') return j + 1;
  }
  return floor + 1;
}

function lineStartOffset(src, offset) {
  return src.lastIndexOf('\n', offset - 1) + 1;
}

function indentOf(src, offset) {
  const s = lineStartOffset(src, offset);
  return /^[ \t]*/.exec(src.slice(s))[0];
}

export function analyze(src) {
  const toks = tokenize(src);
  const defines = collectDefines(toks);
  const hints = [];
  const fns = functions(toks);
  const arrays = new Map();
  for (let i = 0; i < toks.length; i++) {
    if ((toks[i].v === 'new' || toks[i].v === 'static') && toks[i].t === 'id') {
      let j = i + 1;
      if (toks[j]?.v === 'const') j++;
      if (toks[j + 1]?.v === ':') j += 2;
      if (toks[j]?.t === 'id' && toks[j + 1]?.v === '[') {
        const close = matchParen(toks, j + 1);
        const size = evalExpr(toks.slice(j + 2, close).map((t) => t.v).join(''), defines);
        if (typeof size === 'number' && toks[close + 1]?.v !== '[') arrays.set(toks[j].v, size);
      }
    }
  }

  const dialogDefines = [];
  for (const t of toks) {
    if (t.t !== 'dir') continue;
    const m = /^#\s*define\s+(DIALOG_\w+|DLG_\w+|D_\w+)\s+\(?\s*(\d+)\s*\)?\s*$/.exec(t.v);
    if (m) dialogDefines.push({ name: m[1], value: +m[2], tok: t, valueAt: t.s + t.v.lastIndexOf(m[2]) });
  }
  const seen = new Map();
  const used = new Set(dialogDefines.map((d) => d.value));
  for (const d of dialogDefines) {
    if (seen.has(d.value)) {
      let free = Math.max(...used) + 1;
      used.add(free);
      hints.push({
        s: d.valueAt, e: d.valueAt + String(d.value).length, severity: 'warning', code: 'dialog-id',
        message: `${d.name} tem o mesmo número de ${seen.get(d.value)} (${d.value}). As respostas dos dois diálogos vão cair no mesmo case do OnDialogResponse.`,
        fixes: [{ title: `Trocar para ${free} (número livre)`, edits: [{ s: d.valueAt, e: d.valueAt + String(d.value).length, text: String(free) }] }],
      });
    } else seen.set(d.value, d.name);
  }

  for (const fn of fns) {
    const body = toks.slice(fn.open + 1, fn.close);
    const offset = fn.open + 1;
    const playerParam = fn.params.includes('playerid');
    const tainted = new Map();
    const checked = new Set();
    const emptyChecked = new Set();
    const taintedText = new Set([...fn.params].filter((p) => INPUT_NAMES.has(p)));

    for (let k = 0; k < body.length; k++) {
      const t = body[k];
      const i = offset + k;
      if (t.t === 'id' && t.v === 'strval' && toks[i + 1]?.v === '(') {
        const prev = toks[i - 1];
        const target = toks[i - 2];
        if (prev?.v === '=' && target?.t === 'id') tainted.set(target.v, i);
      }
      if (t.t === 'id' && (t.v === 'sscanf' || t.v === 'unformat') && toks[i + 1]?.v === '(') {
        const { args } = callArgs(toks, i + 1);
        for (const a of args.slice(2)) if (a.length === 1 && a[0].t === 'id') tainted.set(a[0].v, i);
      }
      if (t.t === 'id' && tainted.has(t.v) && (COMPARE.has(toks[i + 1]?.v) || COMPARE.has(toks[i - 1]?.v))) checked.add(t.v);
      if (t.t === 'id' && (t.v === 'isnull' || t.v === 'strlen') && toks[i + 1]?.v === '(' && toks[i + 2]?.t === 'id') emptyChecked.add(toks[i + 2].v);
      if (t.v === '!' && toks[i + 1]?.t === 'id' && toks[i + 2]?.v === '[' && toks[i + 3]?.v === '0') emptyChecked.add(toks[i + 1].v);
      if (t.v === '[' && t.t === 'p' && toks[i + 1]?.t === 'id' && toks[i + 2]?.v === ']') {
        const name = toks[i + 1].v;
        if (tainted.has(name) && !checked.has(name)) {
          let b = i - 1;
          let level = 0;
          while (toks[b]?.v === ']') {
            let d = 0;
            for (; b >= 0; b--) {
              if (toks[b].v === ']') d++;
              else if (toks[b].v === '[' && --d === 0) break;
            }
            b--;
            level++;
          }
          if (toks[b]?.t === 'id') {
            const arrName = toks[b].v;
            const sz = `sizeof ${arrName}${'[]'.repeat(level)}`;
            const st = statementStart(toks, i, fn.open);
            const at = lineStartOffset(src, toks[st].s);
            const ind = indentOf(src, toks[st].s);
            const reply = playerParam ? `return SendClientMessage(playerid, -1, "Valor inválido.");` : 'return 0;';
            hints.push({
              s: toks[i + 1].s, e: toks[i + 1].e, severity: 'warning', code: 'index-input',
              message: `"${name}" vem do que o jogador digitou e é usado como índice sem conferir o limite. Um número fora de 0 a ${sz} - 1 causa Run time error 4.`,
              fixes: [{ title: `Conferir o limite de ${name} antes de usar`, edits: [{ s: at, e: at, text: `${ind}if (${name} < 0 || ${name} >= ${sz}) ${reply}\n` }] }],
            });
            checked.add(name);
          }
        }
      }
      if (t.t === 'id' && t.v === 'mysql_format' && toks[i + 1]?.v === '(') {
        const { args } = callArgs(toks, i + 1);
        const fmt = args.find((a) => a.length === 1 && a[0].t === 'str');
        if (fmt) {
          const lit = fmt[0];
          for (const m of lit.v.matchAll(/%s/g)) {
            const s = lit.s + m.index;
            hints.push({
              s, e: s + 2, severity: 'warning', code: 'sql-s',
              message: 'Texto entra na consulta sem escape (%s). Se vier do jogador, ele pode injetar SQL. No mysql_format use %e para textos.',
              fixes: [{ title: 'Trocar %s por %e', edits: [{ s, e: s + 2, text: '%e' }] }],
            });
          }
        }
      }
      if (t.t === 'id' && t.v === 'format' && toks[i + 1]?.v === '(') {
        const { args } = callArgs(toks, i + 1);
        const target = args[0];
        const sizeArg = args[1];
        if (target?.length === 1 && target[0].t === 'id' && sizeArg?.length === 1 && sizeArg[0].t === 'num') {
          const declared = arrays.get(target[0].v);
          const given = evalExpr(sizeArg[0].v);
          if (typeof declared === 'number' && typeof given === 'number' && given > declared) {
            hints.push({
              s: sizeArg[0].s, e: sizeArg[0].e, severity: 'warning', code: 'format-size',
              message: `${target[0].v} tem ${declared} posições, mas o format diz ${given}. Um texto grande escreve fora do array.`,
              fixes: [{ title: `Usar sizeof ${target[0].v}`, edits: [{ s: sizeArg[0].s, e: sizeArg[0].e, text: `sizeof ${target[0].v}` }] }],
            });
          }
        }
        const fmt = args[2]?.length === 1 && args[2][0].t === 'str' ? args[2][0] : null;
        if (fmt && /\b(SELECT|INSERT|UPDATE|DELETE)\b/i.test(fmt.v) && /%s/.test(fmt.v)) {
          hints.push({ s: t.s, e: t.e, severity: 'warning', code: 'sql-format', message: 'Consulta SQL montada com format e %s: o texto entra sem escape. Use mysql_format com %e.', fixes: [] });
        }
      }
      if (t.t === 'id' && t.v === 'strcmp' && toks[i + 1]?.v === '(') {
        const { args } = callArgs(toks, i + 1);
        const names = args.slice(0, 2).map((a) => (a.length >= 1 && a[0].t === 'id' ? a[0].v : null));
        const risky = names.find((n) => n && taintedText.has(n) && !emptyChecked.has(n));
        if (risky) {
          hints.push({
            s: t.s, e: t.e, severity: 'info', code: 'strcmp-empty',
            message: `strcmp retorna 0 (igual) quando ${risky} está vazio. Uma senha vazia passaria como correta: confira antes com !${risky}[0] ou isnull(${risky}).`,
            fixes: [],
          });
          emptyChecked.add(risky);
        }
      }
      if (t.t === 'id' && (t.v === 'Kick' || t.v === 'Ban' || t.v === 'BanEx') && toks[i + 1]?.v === '(') {
        const st = statementStart(toks, i, fn.open);
        const prevEnd = st - 1;
        const prevStart = statementStart(toks, prevEnd, fn.open);
        const prev = toks.slice(prevStart, prevEnd).map((x) => x.v);
        const sameBlock = toks[prevEnd]?.v === ';';
        if (sameBlock && prev.some((v) => /^(SendClientMessage|SendClientMessageToAll|ShowPlayerDialog|GameTextForPlayer)$/.test(v))) {
          const { args, close } = callArgs(toks, i + 1);
          const target = args[0] ? src.slice(args[0][0].s, args[0][args[0].length - 1].e) : 'playerid';
          const helper = /\bKickAtrasado\b/.test(src) ? '' : `\n\nforward KickAtrasado(playerid);\npublic KickAtrasado(playerid)\n{\n\tKick(playerid);\n\treturn 1;\n}\n`;
          const fixes = t.v === 'Kick' ? [{
            title: 'Atrasar o Kick com um timer',
            edits: [
              { s: t.s, e: toks[close].e, text: `SetTimerEx("KickAtrasado", 200, false, "i", ${target})` },
              ...(helper ? [{ s: src.replace(/\s+$/, '').length, e: src.length, text: helper }] : []),
            ],
          }] : [];
          hints.push({ s: t.s, e: t.e, severity: 'info', code: 'kick-msg', message: `No servidor real, a mensagem enviada logo antes do ${t.v} costuma não chegar ao jogador, porque a conexão fecha antes.`, fixes });
        }
      }
      if (t.v === 'for' && toks[i + 1]?.v === '(') {
        const close = matchParen(toks, i + 1);
        const inner = toks.slice(i + 2, close);
        const lt = inner.findIndex((x, n) => x.v === '<' && inner[n + 1]?.v === 'MAX_PLAYERS');
        if (lt > 0 && inner[lt - 1].t === 'id') {
          const a = inner[lt - 1];
          const b = inner[lt + 1];
          hints.push({
            s: b.s, e: b.e, severity: 'info', code: 'max-players-loop',
            message: 'Este laço passa por todos os slots de jogador, inclusive vazios. Parar no maior ID em uso é mais rápido.',
            fixes: [{ title: 'Usar GetPlayerPoolSize()', edits: [{ s: a.s, e: b.e, text: `${a.v} <= GetPlayerPoolSize()` }] }],
          });
        }
      }
    }
  }
  return hints.sort((a, b) => a.s - b.s);
}
