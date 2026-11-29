import { createBlock } from './tdwrite.js';

export const EXPORT_DEFAULTS = { name: 'MeuTextdraw', kind: 'player', api: 'omp', layout: 'array', hex: true, decimals: 3, functions: true, script: false };

export function exportCode(list, options = {}) {
  const o = { ...EXPORT_DEFAULTS, ...options };
  const name = o.name;
  const player = o.kind === 'player';
  const n = list.length;
  const omp = o.api === 'omp';
  const style = { decimals: o.decimals, british: omp, hex: o.hex, constants: omp, bools: omp };
  const array = o.layout === 'array';
  const handle = (i) => (array ? (player ? `${name}[playerid][${i}]` : `${name}[${i}]`) : player ? `${name}_${i}[playerid]` : `${name}_${i}`);
  const wrap = o.functions || o.script;
  const indent = wrap ? '\t' : '';
  const blocks = list.map((v, i) => createBlock({ kind: o.kind, indent, handleText: handle(i), playerid: 'playerid' }, v, style)).join('\n\n');
  const declaration = array
    ? player ? `new PlayerText:${name}[MAX_PLAYERS][${n}];` : `new Text:${name}[${n}];`
    : player ? `new ${list.map((_, i) => `PlayerText:${name}_${i}[MAX_PLAYERS]`).join(', ')};` : `new ${list.map((_, i) => `Text:${name}_${i}`).join(', ')};`;
  if (!wrap) return `${declaration}\n\n${blocks}\n`;

  const each = (fn) => (array
    ? [`\tfor (new i = 0; i < ${n}; i++) ${fn(player ? `${name}[playerid][i]` : `${name}[i]`)};`]
    : list.map((_, i) => `\t${fn(handle(i))};`));
  const show = each((h) => (player ? `PlayerTextDrawShow(playerid, ${h})` : `TextDrawShowForPlayer(playerid, ${h})`));
  const hide = each((h) => (player ? `PlayerTextDrawHide(playerid, ${h})` : `TextDrawHideForPlayer(playerid, ${h})`));
  const destroy = each((h) => (player ? `PlayerTextDrawDestroy(playerid, ${h})` : `TextDrawDestroy(${h})`));
  const fn = (title, args, body) => [`stock ${name}_${title}(${args})`, '{', ...body, '\treturn 1;', '}'].join('\n');
  const parts = [
    declaration,
    fn('Criar', player ? 'playerid' : '', [blocks]),
    fn('Mostrar', 'playerid', show),
    fn('Esconder', 'playerid', hide),
    fn('Destruir', player ? 'playerid' : '', destroy),
  ];
  if (!o.script) return parts.join('\n\n') + '\n';

  const selectable = list.some((v) => v.selectable);
  const cmd = name.toLowerCase();
  const header = ['#define FILTERSCRIPT', '', omp ? '#include <open.mp>' : '#include <a_samp>', '', 'new bool:Aberto[MAX_PLAYERS];'].join('\n');
  const lifecycle = player
    ? [
      'public OnPlayerConnect(playerid)', '{', `\t${name}_Criar(playerid);`, '\tAberto[playerid] = false;', '\treturn 1;', '}',
      '', 'public OnPlayerDisconnect(playerid, reason)', '{', `\t${name}_Destruir(playerid);`, '\treturn 1;', '}',
    ]
    : [
      'public OnFilterScriptInit()', '{', `\t${name}_Criar();`, '\treturn 1;', '}',
      '', 'public OnFilterScriptExit()', '{', `\t${name}_Destruir();`, '\treturn 1;', '}',
      '', 'public OnPlayerConnect(playerid)', '{', '\tAberto[playerid] = false;', '\treturn 1;', '}',
    ];
  const command = [
    'public OnPlayerCommandText(playerid, cmdtext[])', '{',
    `\tif (!strcmp(cmdtext, "/${cmd}", true))`, '\t{',
    '\t\tAberto[playerid] = !Aberto[playerid];',
    '\t\tif (Aberto[playerid])', '\t\t{',
    `\t\t\t${name}_Mostrar(playerid);`,
    ...(selectable ? [`\t\t\tSelectTextDraw(playerid, 0xE2894BFF);`] : []),
    '\t\t}', '\t\telse', '\t\t{',
    `\t\t\t${name}_Esconder(playerid);`,
    ...(selectable ? ['\t\t\tCancelSelectTextDraw(playerid);'] : []),
    '\t\t}', '\t\treturn 1;', '\t}', '\treturn 0;', '}',
  ];
  return [header, ...parts, lifecycle.join('\n'), command.join('\n')].join('\n\n') + '\n';
}
