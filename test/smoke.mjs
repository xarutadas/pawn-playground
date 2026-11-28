import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert';
import { compile } from '../web/playground.js';
import { createWorld } from '../web/world.js';
import { examples } from '../web/examples.js';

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

const r = await compile(src, includes);
assert.ok(r.ok, 'compilação falhou:\n' + JSON.stringify(r.messages, null, 1));

const events = [];
const world = await createWorld((type, data) => events.push([type, data]));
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

const bad = await compile('#include <a_samp>\nmain() { x = 1; }', includes);
assert.ok(!bad.ok);
assert.deepStrictEqual(bad.messages.filter((m) => m.kind === 'error').map(({ line, kind, code }) => ({ line, kind, code })), [{ line: 2, kind: 'error', code: 17 }]);

for (const ex of examples) {
  const c = await compile(ex.code, includes);
  const problems = c.messages.filter((m) => m.kind === 'error' || m.kind === 'warning');
  assert.ok(c.ok && !problems.length, ex.id + ': ' + JSON.stringify(problems));
}

console.log('ok');
