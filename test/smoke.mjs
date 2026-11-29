import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert';
import { compile, toBytes } from '../web/playground.js';
import { createWorld } from '../web/world.js';
import { examples } from '../web/examples.js';
import { parseSources, evalExpr } from '../web/tdparse.js';
import { parseProgram, expand, playerDims } from '../web/vars.js';
import { analyze } from '../web/hints.js';
import { parseIncludes } from '../web/editor.js';
import { detectSetup } from '../web/project.js';
import { newTextdraw, layout, drawList, hitTest } from '../web/textdraw.js';
import { runSteps, compareRuns, describeStep } from '../web/scenario.js';
import { diffTextdraw, detectStyle, applyEdits, createBlock, nextHandle, findDeclaration, deleteRange, hunks } from '../web/tdwrite.js';

const dir = new URL('../web/include/', import.meta.url);
const includes = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]));

const src = `
#include <a_samp>
#include <zcmd>
#include <sscanf2>

new Contador;

main() print("Olá do Pawn!");

public OnGameModeInit()
{
	new s[64], Float:x = 1.5;
	format(s, sizeof s, "%d + %.2f = %.1f | %05d | %s", 2, x, 2 + x, 42, "ação");
	print(s);
	SetTimerEx("Tick", 10, false, "is", 7, "oi");
	return 1;
}

forward Tick(valor, const texto[]);
public Tick(valor, const texto[])
{
	printf("tick %d %s", valor, texto);
}

public OnPlayerConnect(playerid)
{
	new nome[MAX_PLAYER_NAME];
	GetPlayerName(playerid, nome, sizeof nome);
	printf("conectou %s (%d)", nome, playerid);
	ShowPlayerDialog(playerid, 1, DIALOG_STYLE_LIST, "Menu", "Opção A\\nOpção B", "Ok", "Sair");
	return 1;
}

public OnDialogResponse(playerid, dialogid, response, listitem, inputtext[])
{
	printf("dialog %d %d %d %s", dialogid, response, listitem, inputtext);
	return 1;
}

CMD:pagar(playerid, params[])
{
	new alvo, valor;
	if (sscanf(params, "ui", alvo, valor)) return SendClientMessage(playerid, -1, "Use: /pagar [id] [valor]");
	if (alvo == INVALID_PLAYER_ID) return SendClientMessage(playerid, -1, "Jogador não encontrado.");
	GivePlayerMoney(alvo, valor);
	Contador++;
	return 1;
}

CMD:quebrar(playerid, params[])
{
	new arr[3], i = 5;
	arr[i] = 1;
	return 1;
}
`;

const scratch = (code) => compile({ files: [{ path: 'gamemode.pwn', data: toBytes(code) }], main: 'gamemode.pwn', flags: '-;+ -(+', builtin: includes });

const r = await scratch(src);
assert.ok(r.ok, 'compilação falhou:\n' + JSON.stringify(r.messages, null, 1));

const events = [];
const world = await createWorld((type, data) => events.push([type, data]), { cwd: r.cwd });
const printed = () => events.filter(([t]) => t === 'console').map(([, d]) => d.text);
const chatOf = (id) => events.filter(([t, d]) => t === 'chat' && d.to === id).map(([, d]) => d.text);

await world.load(r.amx);
const a = world.connect('Gabriel');
const b = world.connect('Lucas');
world.dialogResponse(a, 1, true, 1, '');
world.chat(a, '/pagar luc 500');
world.chat(a, '/pagar');
world.chat(a, '/naoexiste');
world.chat(a, '/quebrar');
await new Promise((res) => setTimeout(res, 50));
world.stop();

const out = printed();
assert.ok(out.includes('Olá do Pawn!'), out);
assert.ok(out.includes('2 + 1.50 = 3.5 | 00042 | ação'), out);
assert.ok(out.includes('conectou Gabriel (0)'), out);
assert.ok(out.includes('dialog 1 1 1 Opção B'), out);
assert.ok(out.includes('tick 7 oi'), out);
assert.strictEqual(world.snapshot().players.find((p) => p.id === b).money, 500);
assert.deepStrictEqual(chatOf(a), ['Use: /pagar [id] [valor]', 'SERVER: Unknown command.', 'SERVER: Unknown command.']);

const err = events.find(([t, d]) => t === 'error' && d.code === 4);
assert.ok(err, 'sem runtime error 4');
assert.strictEqual(err[1].where.file, 'gamemode.pwn');
assert.strictEqual(err[1].where.line, src.split('\n').findIndex((l) => l.includes('arr[i] = 1')) + 1);

const bad = await scratch('#include <a_samp>\nmain() { x = 1; }');
assert.ok(!bad.ok);
assert.deepStrictEqual(bad.messages.filter((m) => m.kind === 'error').map(({ line, kind, code }) => ({ line, kind, code })), [{ line: 2, kind: 'error', code: 17 }]);

for (const ex of examples) {
  const c = await scratch(ex.code);
  const problems = c.messages.filter((m) => m.kind === 'error' || m.kind === 'warning');
  assert.ok(c.ok && !problems.length, ex.id + ': ' + JSON.stringify(problems));
}

const project = await compile({
  main: 'gamemodes/rp.pwn',
  includeDirs: ['qawno/include'],
  builtin: includes,
  files: [
    { path: 'gamemodes/rp.pwn', data: toBytes('#include <a_samp>\n#include <Sistemas\\banco>\n#include "modulos/casas.pwn"\nmain() { Banco(); Casas(); }\n') },
    { path: 'gamemodes/modulos/casas.pwn', data: new Blob([toBytes('stock Casas()\n{\n\tnew a[2];\n\tnew i = 3;\n\ta[i] = 1;\n\tprint("casas");\n}\n')]) },
    { path: 'qawno/include/Sistemas/banco.inc', data: toBytes('stock Banco()\n{\n\treturn y;\n}\n') },
  ],
});
assert.ok(!project.ok);
assert.deepStrictEqual(project.messages.filter((m) => m.kind === 'error').map(({ file, line, code }) => ({ file, line, code })), [{ file: 'qawno/include/Sistemas/banco.inc', line: 3, code: 17 }]);

const fixed = await compile({
  main: 'gamemodes/rp.pwn',
  includeDirs: ['qawno/include'],
  builtin: includes,
  files: [
    { path: 'gamemodes/rp.pwn', data: toBytes('#include <a_samp>\n#include <Sistemas\\banco>\n#include "modulos/casas.pwn"\nmain() { Banco(); Casas(); }\n') },
    { path: 'gamemodes/modulos/casas.pwn', data: toBytes('stock Casas()\n{\n\tnew a[2];\n\tnew i = 3;\n\ta[i] = 1;\n\tprint("casas");\n}\n') },
    { path: 'qawno/include/Sistemas/banco.inc', data: toBytes('stock Banco() print("banco");\n') },
  ],
});
assert.ok(fixed.ok, fixed.output);
const pevents = [];
const pworld = await createWorld((type, data) => pevents.push([type, data]), { cwd: fixed.cwd });
await pworld.load(fixed.amx);
const perr = pevents.find(([t, d]) => t === 'error' && d.code === 4);
assert.deepStrictEqual({ file: perr[1].where.file, line: perr[1].where.line }, { file: 'gamemodes/modulos/casas.pwn', line: 5 });

const tdEx = examples.find((e) => e.id === 'textdraws');
const tdBuild = await scratch(tdEx.code);
const tdEvents = [];
const tdWorld = await createWorld((type, data) => tdEvents.push([type, data]), { cwd: tdBuild.cwd });
await tdWorld.load(tdBuild.amx);
const tdPlayer = tdWorld.connect('Gabriel');
let me = tdWorld.snapshot().players[0];
assert.strictEqual(me.textdraws.length, 4);
assert.strictEqual(me.tdSelect, 0xe2894bff);
const jogar = me.textdraws.find((t) => t.kind === 'player' && t.text === 'Jogar');
assert.ok(jogar.selectable && jogar.box && jogar.align === 2);
const titulo = me.textdraws.find((t) => t.kind === 'global' && t.font === 3);
assert.strictEqual(titulo.text, '~y~pawn ~w~playground');
tdWorld.clickTextdraw(tdPlayer, 'player', jogar.id);
me = tdWorld.snapshot().players[0];
assert.strictEqual(me.textdraws.length, 0);
assert.strictEqual(me.tdSelect, null);
assert.strictEqual(me.state, 1);
tdWorld.chat(tdPlayer, '/menu');
tdWorld.cancelSelect(tdPlayer);
assert.ok(tdEvents.some(([t, d]) => t === 'chat' && d.text.startsWith('Menu fechado')));
tdWorld.stop();

const tdSrc = `#define COR_FUNDO 0x000000AA
new PlayerText:Corrida[MAX_PLAYERS][3];

stock CriarCorrida(playerid)
{
	Corrida[playerid][0] = CreatePlayerTextDraw(playerid,407.000000, 297.000000, "_");
	PlayerTextDrawFont(playerid, Corrida[playerid][0], TEXT_DRAW_FONT_1);
	PlayerTextDrawLetterSize(playerid, Corrida[playerid][0], 0.600000, 0.600011);
	PlayerTextDrawTextSize(playerid, Corrida[playerid][0], 298.500000, 28.500000);
	PlayerTextDrawAlignment(playerid, Corrida[playerid][0], TEXT_DRAW_ALIGN_CENTER);
	PlayerTextDrawColour(playerid, Corrida[playerid][0], 255);
	PlayerTextDrawBoxColour(playerid, Corrida[playerid][0], COR_FUNDO);
	PlayerTextDrawUseBox(playerid, Corrida[playerid][0], true);

	Corrida[playerid][1] = CreatePlayerTextDraw(playerid, 320.000000, 100.000000, "Volta ~y~1");
	PlayerTextDrawLetterSize(playerid, Corrida[playerid][1], 0.400000, Altura(playerid));
	return 1;
}

public OnGameModeInit()
{
	Titulo = TextDrawCreate(320.0, 20.0, "Cidade \"Santa\"");
	TextDrawFont(Titulo, 3);
	return 1;
}
`;
const parsed = parseSources([['gm.pwn', tdSrc]]);
assert.strictEqual(parsed.tds.length, 3);
assert.deepStrictEqual(parsed.groups.map((g) => [g.label, g.func, g.tds.length, g.kind, g.indexed]), [['Corrida', 'CriarCorrida', 2, 'player', true], ['OnGameModeInit', 'OnGameModeInit', 1, 'global', false]]);
assert.strictEqual(nextHandle(parsed.groups[1]), null);
const [c0, c1, tit] = parsed.tds;
assert.strictEqual(c0.values.boxColor, 0x000000aa);
assert.strictEqual(c0.values.align, 2);
assert.strictEqual(c0.values.box, true);
assert.ok(c1.dynamic.has('letterH'));
assert.strictEqual(tit.values.text, 'Cidade "Santa"');
assert.strictEqual(evalExpr('-1'), -1);
assert.strictEqual(evalExpr('0xFFFFFFFF') >>> 0, 0xffffffff);

const style = detectStyle(tdSrc, c0);
const next0 = { ...c0.values, x: 410.5, color: 0xff0000ff, align: 1, selectable: true, letterH: 1.2 };
const d0 = diffTextdraw(c0, next0, style);
const d1 = diffTextdraw(c1, { ...c1.values, letterH: 2 }, detectStyle(tdSrc, c1));
assert.strictEqual(d1.edits.length, 0);
assert.deepStrictEqual(d1.skipped.map((k) => k.field), ['letterH']);
const dt = diffTextdraw(tit, { ...tit.values, text: 'Nova "frase"', y: 22 }, detectStyle(tdSrc, tit));
const changed = applyEdits(tdSrc, [...d0.edits, ...dt.edits]);
assert.ok(changed.includes('CreatePlayerTextDraw(playerid,410.500000, 297.000000, "_");'));
assert.ok(changed.includes('PlayerTextDrawColour(playerid, Corrida[playerid][0], 255);') === false);
assert.ok(changed.includes('PlayerTextDrawColour(playerid, Corrida[playerid][0], -16776961);'));
assert.ok(changed.includes('PlayerTextDrawAlignment(playerid, Corrida[playerid][0], TEXT_DRAW_ALIGN_LEFT);'));
assert.ok(changed.includes('\tPlayerTextDrawSetSelectable(playerid, Corrida[playerid][0], true);'));
assert.ok(changed.includes('PlayerTextDrawLetterSize(playerid, Corrida[playerid][0], 0.600000, 1.200000);'));
assert.ok(changed.includes('TextDrawCreate(320.0, 22.0, "Nova \\"frase\\"");'));
const reparsed = parseSources([['gm.pwn', changed]]).tds;
for (const k of ['x', 'color', 'align', 'selectable', 'letterH']) assert.ok(Math.abs(reparsed[0].values[k] - next0[k]) < 1e-6 || reparsed[0].values[k] === next0[k], k);
assert.strictEqual(reparsed[2].values.text, 'Nova "frase"');
const h = hunks(tdSrc, [...d0.edits, ...dt.edits]);
assert.ok(h.length >= 2 && h.every((x) => x.lines.some((l) => l.t === '+')));
assert.ok(h[0].lines.some((l) => l.t === ' '));

const group = parsed.groups[0];
const nh = nextHandle(group);
assert.deepStrictEqual(nh, { handleText: 'Corrida[playerid][2]', index: 2 });
const block = createBlock({ ...c0, handleText: nh.handleText }, { ...c0.values, text: 'Novo', y: 330 }, style);
assert.ok(block.startsWith('\tCorrida[playerid][2] = CreatePlayerTextDraw(playerid, 407.000000, 330.000000, "Novo");'));
assert.ok(block.includes('PlayerTextDrawFont(playerid, Corrida[playerid][2], TEXT_DRAW_FONT_1);'));
const decl = findDeclaration(tdSrc, 'Corrida');
assert.deepStrictEqual(decl.dims.map((d) => d.text), ['MAX_PLAYERS', '3']);
const del = deleteRange(tdSrc, c1);
const without = tdSrc.slice(0, del.s) + tdSrc.slice(del.e);
assert.strictEqual(parseSources([['gm.pwn', without]]).tds.length, 2);
assert.ok(without.includes('return 1;'));

const varSrc = `#include <a_samp>
#include <zcmd>

enum E_CONTA
{
	cDinheiro,
	Float:cVida,
	cNome[16],
	bool:cLogado
}
new Conta[MAX_PLAYERS][E_CONTA];
new Senha[MAX_PLAYERS][32];
new bool:Aberto = true;
new Float:Taxa = 1.5;
new Total;

main() {}

public OnPlayerConnect(playerid)
{
	Conta[playerid][cDinheiro] = 750;
	Conta[playerid][cVida] = Aberto ? 87.5 : Taxa;
	format(Conta[playerid][cNome], 16, "Gabriel");
	Conta[playerid][cLogado] = true;
	format(Senha[playerid], 32, "abcd");
	return 1;
}

CMD:somar(playerid, params[])
{
	new valor = strval(params);
	new Float:dobro = valor * 2.0;
	Total += valor;
	return 1;
}
`;
const vb = await scratch(varSrc);
assert.ok(vb.ok, vb.output);
const ve = [];
const vw = await createWorld((type, data) => ve.push([type, data]), { cwd: vb.cwd, logpoints: [{ file: 'gamemode.pwn', line: varSrc.split('\n').findIndex((l) => l.includes('Total += valor')) + 1 }], coverage: true });
await vw.load(vb.amx);
const vp = vw.connect('Gabriel');
vw.chat(vp, '/somar 21');
const program = parseProgram([['gamemode.pwn', varSrc]]);
assert.deepStrictEqual(program.enums.get('E_CONTA').map((f) => [f.name, f.offset, f.size]), [['cDinheiro', 0, 1], ['cVida', 1, 1], ['cNome', 2, 16], ['cLogado', 18, 1]]);
const rows = vw.readVars(vp, playerDims(program)).filter((v) => program.globals.has(v.name)).flatMap((v) => expand(v, program));
const get = (n) => rows.find((r) => r.name === n)?.value;
assert.strictEqual(get('Conta[0][cDinheiro]'), '750');
assert.strictEqual(get('Conta[0][cVida]'), '87.5');
assert.strictEqual(get('Conta[0][cNome]'), '"Gabriel"');
assert.strictEqual(get('Conta[0][cLogado]'), 'true');
assert.strictEqual(get('Senha[0]'), '"abcd"');
assert.strictEqual(get('Aberto'), 'true');
assert.strictEqual(get('Taxa'), '1.5');
assert.strictEqual(get('Total'), '21');
const lp = ve.find(([t]) => t === 'logpoint');
assert.ok(lp, 'ponto de log não disparou');
const locals = Object.fromEntries(lp[1].vars.flatMap((v) => expand(v, program)).map((r) => [r.name, r.value]));
assert.strictEqual(locals.valor, '21');
assert.strictEqual(locals.dobro, '42.0');
assert.strictEqual(locals.params, '"21"');
assert.strictEqual(lp[1].where.line, varSrc.split('\n').findIndex((l) => l.includes('Total += valor')) + 1);
const cov = vw.coverage()['gamemode.pwn'];
const covLine = (txt) => cov[varSrc.split('\n').findIndex((l) => l.includes(txt)) + 1];
assert.ok(covLine('Conta[playerid][cDinheiro] = 750') >= 1);
assert.ok(covLine('Total += valor') >= 1);
vw.stop();

const hintSrc = `#include <a_samp>
#include <zcmd>
#include <sscanf2>

#define DIALOG_LOGIN 1
#define DIALOG_BANCO 1

new Vips[5];
new Nomes[MAX_PLAYERS][5];

main() {}

CMD:vip(playerid, params[])
{
	new slot = strval(params);
	Vips[slot] = playerid;
	return 1;
}

CMD:nome(playerid, params[])
{
	new idx;
	sscanf(params, "i", idx);
	Nomes[playerid][idx] = 1;
	return 1;
}

CMD:ok(playerid, params[])
{
	new slot = strval(params);
	if (slot < 0 || slot >= sizeof Vips) return 0;
	Vips[slot] = playerid;
	return 1;
}

public OnDialogResponse(playerid, dialogid, response, listitem, inputtext[])
{
	new msg[32], query[128];
	format(msg, 128, "%s", inputtext);
	mysql_format(1, query, sizeof query, "SELECT * FROM contas WHERE nome = '%s'", inputtext);
	if (strcmp(inputtext, "senha") == 0)
	{
		SendClientMessage(playerid, -1, "Tchau");
		Kick(playerid);
	}
	for (new i = 0; i < MAX_PLAYERS; i++) {}
	return 1;
}
`;
const hs = analyze(hintSrc);
const codes = hs.map((h) => h.code);
assert.deepStrictEqual([...new Set(codes)].sort(), ['dialog-id', 'format-size', 'index-input', 'kick-msg', 'max-players-loop', 'sql-s', 'strcmp-empty'].sort());
assert.strictEqual(hs.filter((h) => h.code === 'index-input').length, 2);
const fixAll = (src, hint) => applyEdits(src, hint.fixes[0].edits);
let hfixed = hintSrc;
for (const code of ['index-input', 'dialog-id', 'format-size', 'sql-s', 'kick-msg', 'max-players-loop']) {
  const h = analyze(hfixed).find((x) => x.code === code && x.fixes.length);
  hfixed = fixAll(hfixed, h);
}
assert.ok(hfixed.includes('if (slot < 0 || slot >= sizeof Vips) return SendClientMessage(playerid, -1, "Valor inválido.");'));
assert.ok(hfixed.includes('#define DIALOG_BANCO 2'));
assert.ok(hfixed.includes('format(msg, sizeof msg,'));
assert.ok(hfixed.includes("nome = '%e'"));
assert.ok(hfixed.includes('SetTimerEx("KickAtrasado", 200, false, "i", playerid);'));
assert.ok(hfixed.includes('public KickAtrasado(playerid)'));
assert.ok(hfixed.includes('i <= GetPlayerPoolSize()'));
const again = analyze(hfixed).map((h) => h.code);
assert.ok(!again.includes('dialog-id') && !again.includes('format-size') && !again.includes('sql-s') && !again.includes('max-players-loop'));
assert.strictEqual(again.filter((c) => c === 'index-input').length, 1);
for (const ex of examples) assert.deepStrictEqual(analyze(ex.code).filter((h) => h.severity === 'warning' && ex.id !== 'bug').map((h) => h.code), [], ex.id);
assert.deepStrictEqual(analyze(examples.find((e) => e.id === 'bug').code).map((h) => h.code), ['index-input']);

const payEx = examples.find((e) => e.id === 'zcmd-sscanf').code;
const steps = [
  { type: 'connect', name: 'Ana_Souza' },
  { type: 'connect', name: 'Pedro_Lima' },
  { type: 'chat', id: 0, who: 'Ana_Souza', text: '/pagar Pedro 1500' },
  { type: 'chat', id: 1, who: 'Pedro_Lima', text: '/saldo' },
];
const b1 = await scratch(payEx);
const base = await runSteps({ amx: b1.amx, cwd: b1.cwd, steps });
assert.strictEqual(base.length, steps.length + 1);
assert.ok(base[3].lines.includes('chat para Ana_Souza: Você pagou $1500 para Pedro_Lima.'), base[3].lines.join('\n'));
assert.ok(base[3].lines.includes('Pedro_Lima: $6500 · vida 100 · colete 0 · score 0 · seleção de classe'));
assert.ok(base[4].lines.includes('chat para Pedro_Lima: Seu saldo: $6500'));
const same = await runSteps({ amx: b1.amx, cwd: b1.cwd, steps });
assert.deepStrictEqual(compareRuns(base, same), []);
const b2 = await scratch(payEx.replace('GivePlayerMoney(playerid, 5000);', 'GivePlayerMoney(playerid, 4000);'));
const scDiff = compareRuns(base, await runSteps({ amx: b2.amx, cwd: b2.cwd, steps }));
assert.ok(scDiff.length >= 3);
const s3 = scDiff.find((d) => d.step === 2);
assert.ok(s3.removed.includes('Pedro_Lima: $6500 · vida 100 · colete 0 · score 0 · seleção de classe'));
assert.ok(s3.added.includes('Pedro_Lima: $5500 · vida 100 · colete 0 · score 0 · seleção de classe'));
assert.strictEqual(describeStep(steps[2]), 'Ana_Souza digita /pagar Pedro 1500');

const vehCol = await scratch('#include <open.mp>\nnew PlayerText:pv[MAX_PLAYERS];\nmain() {}\npublic OnPlayerConnect(playerid)\n{\n\tpv[playerid] = CreatePlayerTextDraw(playerid, 10.0, 10.0, "_");\n\tPlayerTextDrawFont(playerid, pv[playerid], TEXT_DRAW_FONT_MODEL_PREVIEW);\n\tPlayerTextDrawSetPreviewVehicleColours(playerid, pv[playerid], 3, 1);\n\tPlayerTextDrawShow(playerid, pv[playerid]);\n\tSendClientMessage(playerid, -1, "pronto");\n\treturn 1;\n}\n');
assert.deepStrictEqual(vehCol.messages, []);
assert.ok(parseIncludes(includes).natives.get('PlayerTextDrawSetPreviewVehicleColours')?.length === 4);
assert.deepStrictEqual(parseIncludes(includes).natives.get('PlayerTextDrawSetPreviewVehicleColours'), parseIncludes(includes).natives.get('PlayerTextDrawSetPreviewVehCol'));
const vehRun = await runSteps({ amx: vehCol.amx, cwd: vehCol.cwd, steps: [{ type: 'connect', name: 'Ana_Souza' }] });
assert.ok(vehRun[1].lines.includes('chat para Ana_Souza: pronto'), vehRun[1].lines.join('\n'));

const calls = [];
const fakeCtx = new Proxy({ measureText: (t) => ({ width: t.length * 5 }), createRadialGradient: () => ({ addColorStop() {} }) }, {
  get: (o, k) => (k in o ? o[k] : (...a) => calls.push(k)),
  set: () => true,
});
const label = newTextdraw({ x: 100, y: 100, text: 'Oi', letterW: 0.2, letterH: 1 });
const panel = newTextdraw({ x: 50, y: 50, text: 'LD_SPAC:white', font: 4, textW: 200, textH: 200 });
drawList(fakeCtx, [label, panel]);
assert.ok(calls.lastIndexOf('fillRect') < calls.indexOf('fillText'));
assert.strictEqual(hitTest(fakeCtx, [label, panel], 102, 104), label);
assert.strictEqual(hitTest(fakeCtx, [label, panel], 60, 60), panel);
const flipped = layout(fakeCtx, newTextdraw({ x: 10, y: 50, text: 'V', letterW: 0.3, letterH: -1 }));
assert.strictEqual(flipped.textBox.y, 50 - 9);

const fakeEntry = (path, text = '') => [path, { path, size: text.length, file: async () => new Blob([text]) }];
const nested = await detectSetup({ files: new Map([
  fakeEntry('Servidor/config.json', JSON.stringify({ pawn: { main_scripts: ['SPC'] } })),
  fakeEntry('Servidor/filterscripts/CA.pwn'),
  fakeEntry('Servidor/gamemodes/SPC.pwn'),
  fakeEntry('Servidor/qawno/include/a_samp.inc'),
]) });
assert.strictEqual(nested.main, 'Servidor/gamemodes/SPC.pwn');
assert.deepStrictEqual(nested.includeDirs, ['Servidor/qawno/include']);

const longNames = await compile({
  files: [
    { path: 'gamemodes/main.pwn', data: toBytes('#include <a_samp>\n#include "..\\gamemodes\\modulos\\variaveis_player.pwn"\n#include "..\\gamemodes\\modulos\\variaveis_globais.pwn"\nmain() { if (ListaJogador) print(NomeDeFuncaoBemMaiorQueTrintaEUmCaracteres()); }\n') },
    { path: 'gamemodes/modulos/variaveis_player.pwn', data: toBytes('new ListaJogador = 1;\n') },
    { path: 'gamemodes/modulos/variaveis_globais.pwn', data: toBytes('new const ListaGlobal[] = "ok";\nstock NomeDeFuncaoBemMaiorQueTrintaEUmCaracteres() return ListaGlobal;\n') },
  ],
  main: 'gamemodes/main.pwn',
  builtin: includes,
});
assert.ok(longNames.ok, JSON.stringify(longNames.messages));
assert.deepStrictEqual(longNames.messages, []);

console.log('ok');
