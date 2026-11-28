export const examples = [
  {
    id: 'primeiro-script',
    title: 'Primeiro script',
    code: String.raw`#include <a_samp>

main()
{
	print("Servidor ligado. Digite /ajuda no chat do jogo.");
}

public OnGameModeInit()
{
	SetGameModeText("Playground");
	AddPlayerClass(0, 1958.33, 1343.12, 15.36, 270.0, 0, 0, 0, 0, 0, 0);
	return 1;
}

public OnPlayerConnect(playerid)
{
	new nome[MAX_PLAYER_NAME], msg[96];
	GetPlayerName(playerid, nome, sizeof nome);
	format(msg, sizeof msg, "Bem-vindo, {E2894B}%s{FFFFFF}! Clique em Spawnar e digite /ajuda.", nome);
	SendClientMessage(playerid, -1, msg);
	return 1;
}

public OnPlayerSpawn(playerid)
{
	GameTextForPlayer(playerid, "~w~bem-vindo a ~y~los santos", 3000, 1);
	return 1;
}

public OnPlayerCommandText(playerid, cmdtext[])
{
	if (!strcmp(cmdtext, "/ajuda", true))
	{
		SendClientMessage(playerid, 0xA9C4E4FF, "Comandos: /ajuda, /grana, /vida");
		return 1;
	}
	if (!strcmp(cmdtext, "/grana", true))
	{
		GivePlayerMoney(playerid, 1000);
		SendClientMessage(playerid, 0x6FBF5AFF, "Você recebeu $1000.");
		return 1;
	}
	if (!strcmp(cmdtext, "/vida", true))
	{
		SetPlayerHealth(playerid, 100.0);
		SendClientMessage(playerid, -1, "Vida restaurada.");
		return 1;
	}
	return 0;
}
`,
  },
  {
    id: 'zcmd-sscanf',
    title: 'Comandos com zcmd e sscanf',
    code: String.raw`#include <a_samp>
#include <zcmd>
#include <sscanf2>

#define COR_ERRO 0xEF6A5AFF
#define COR_OK 0x6FBF5AFF

main() {}

public OnPlayerConnect(playerid)
{
	GivePlayerMoney(playerid, 5000);
	SendClientMessage(playerid, -1, "Você começou com $5000. Conecte outro jogador e use /pagar.");
	return 1;
}

CMD:pagar(playerid, params[])
{
	new alvo, valor;
	if (sscanf(params, "ui", alvo, valor))
		return SendClientMessage(playerid, COR_ERRO, "Use: /pagar [id ou nome] [valor]");
	if (alvo == INVALID_PLAYER_ID)
		return SendClientMessage(playerid, COR_ERRO, "Jogador não encontrado.");
	if (alvo == playerid)
		return SendClientMessage(playerid, COR_ERRO, "Você não pode pagar a si mesmo.");
	if (valor <= 0 || valor > GetPlayerMoney(playerid))
		return SendClientMessage(playerid, COR_ERRO, "Valor inválido.");

	GivePlayerMoney(playerid, -valor);
	GivePlayerMoney(alvo, valor);

	new nome[MAX_PLAYER_NAME], msg[96];
	GetPlayerName(alvo, nome, sizeof nome);
	format(msg, sizeof msg, "Você pagou $%d para %s.", valor, nome);
	SendClientMessage(playerid, COR_OK, msg);

	GetPlayerName(playerid, nome, sizeof nome);
	format(msg, sizeof msg, "%s te pagou $%d.", nome, valor);
	SendClientMessage(alvo, COR_OK, msg);
	return 1;
}

CMD:saldo(playerid, params[])
{
	new msg[48];
	format(msg, sizeof msg, "Seu saldo: $%d", GetPlayerMoney(playerid));
	return SendClientMessage(playerid, -1, msg);
}
`,
  },
  {
    id: 'login',
    title: 'Registro e login com diálogos',
    code: String.raw`#include <a_samp>

#define DIALOG_REGISTRO 1
#define DIALOG_LOGIN 2

new Senha[MAX_PLAYERS][32];
new bool:Logado[MAX_PLAYERS];
new Tentativas[MAX_PLAYERS];

main() {}

public OnPlayerConnect(playerid)
{
	Logado[playerid] = false;
	Tentativas[playerid] = 0;
	ShowPlayerDialog(playerid, DIALOG_REGISTRO, DIALOG_STYLE_PASSWORD, "Registro",
		"Crie uma senha com pelo menos 4 caracteres:", "Registrar", "Sair");
	return 1;
}

public OnDialogResponse(playerid, dialogid, response, listitem, inputtext[])
{
	switch (dialogid)
	{
		case DIALOG_REGISTRO:
		{
			if (!response) return Kick(playerid);
			if (strlen(inputtext) < 4)
			{
				return ShowPlayerDialog(playerid, DIALOG_REGISTRO, DIALOG_STYLE_PASSWORD, "Registro",
					"{EF6A5A}Senha muito curta.\n{A9C4E4}Crie uma senha com pelo menos 4 caracteres:", "Registrar", "Sair");
			}
			format(Senha[playerid], 32, "%s", inputtext);
			SendClientMessage(playerid, 0x6FBF5AFF, "Conta criada. Agora faça o login.");
			ShowPlayerDialog(playerid, DIALOG_LOGIN, DIALOG_STYLE_PASSWORD, "Login", "Digite sua senha:", "Entrar", "Sair");
		}
		case DIALOG_LOGIN:
		{
			if (!response) return Kick(playerid);
			if (!inputtext[0] || strcmp(inputtext, Senha[playerid]) != 0)
			{
				if (++Tentativas[playerid] >= 3)
				{
					SendClientMessage(playerid, 0xEF6A5AFF, "Você errou a senha 3 vezes.");
					return Kick(playerid);
				}
				return ShowPlayerDialog(playerid, DIALOG_LOGIN, DIALOG_STYLE_PASSWORD, "Login",
					"{EF6A5A}Senha incorreta.\n{A9C4E4}Digite sua senha:", "Entrar", "Sair");
			}
			Logado[playerid] = true;
			SendClientMessage(playerid, 0x6FBF5AFF, "Login feito. Bom jogo!");
			SpawnPlayer(playerid);
		}
	}
	return 1;
}

public OnPlayerRequestSpawn(playerid)
{
	if (!Logado[playerid])
	{
		SendClientMessage(playerid, 0xEF6A5AFF, "Faça o login antes de spawnar.");
		return 0;
	}
	return 1;
}
`,
  },
  {
    id: 'loja',
    title: 'Loja com tablist',
    code: String.raw`#include <a_samp>
#include <zcmd>

#define DIALOG_LOJA 10

enum E_ARMA
{
	ArmaNome[16],
	ArmaId,
	ArmaPreco,
	ArmaMunicao
}

new const Armas[][E_ARMA] =
{
	{"Colt 45", WEAPON_COLT45, 500, 50},
	{"Desert Eagle", WEAPON_DEAGLE, 1200, 30},
	{"Shotgun", WEAPON_SHOTGUN, 1800, 20},
	{"AK-47", WEAPON_AK47, 3500, 120}
};

main() {}

public OnPlayerConnect(playerid)
{
	GivePlayerMoney(playerid, 3000);
	SendClientMessage(playerid, -1, "Digite /loja para abrir a loja de armas.");
	return 1;
}

CMD:loja(playerid, params[])
{
	new lista[512] = "Arma\tPreço\tMunição\n", linha[64];
	for (new i = 0; i < sizeof Armas; i++)
	{
		format(linha, sizeof linha, "%s\t{6FBF5A}$%d\t{FFFFFF}%d\n", Armas[i][ArmaNome], Armas[i][ArmaPreco], Armas[i][ArmaMunicao]);
		strcat(lista, linha);
	}
	ShowPlayerDialog(playerid, DIALOG_LOJA, DIALOG_STYLE_TABLIST_HEADERS, "Loja de armas", lista, "Comprar", "Fechar");
	return 1;
}

public OnDialogResponse(playerid, dialogid, response, listitem, inputtext[])
{
	if (dialogid == DIALOG_LOJA && response)
	{
		if (GetPlayerMoney(playerid) < Armas[listitem][ArmaPreco])
			return SendClientMessage(playerid, 0xEF6A5AFF, "Dinheiro insuficiente.");

		GivePlayerMoney(playerid, -Armas[listitem][ArmaPreco]);
		GivePlayerWeapon(playerid, Armas[listitem][ArmaId], Armas[listitem][ArmaMunicao]);

		new msg[64];
		format(msg, sizeof msg, "Você comprou: %s", Armas[listitem][ArmaNome]);
		SendClientMessage(playerid, 0x6FBF5AFF, msg);
	}
	return 1;
}
`,
  },
  {
    id: 'timers',
    title: 'Timers e contagem regressiva',
    code: String.raw`#include <a_samp>
#include <zcmd>

new TimerContagem[MAX_PLAYERS];
new Segundos[MAX_PLAYERS];

main() {}

public OnGameModeInit()
{
	SetTimer("Anuncio", 15000, true);
	return 1;
}

forward Anuncio();
public Anuncio()
{
	SendClientMessageToAll(0xA9C4E4FF, "[Anúncio] Digite /contagem para começar uma contagem regressiva.");
	return 1;
}

CMD:contagem(playerid, params[])
{
	if (TimerContagem[playerid])
		return SendClientMessage(playerid, 0xEF6A5AFF, "A contagem já está rodando.");

	Segundos[playerid] = 5;
	TimerContagem[playerid] = SetTimerEx("Contar", 1000, true, "i", playerid);
	return 1;
}

forward Contar(playerid);
public Contar(playerid)
{
	if (Segundos[playerid] == 0)
	{
		KillTimer(TimerContagem[playerid]);
		TimerContagem[playerid] = 0;
		GameTextForPlayer(playerid, "~g~vai!", 1500, 3);
		return 1;
	}
	new texto[8];
	format(texto, sizeof texto, "~w~%d", Segundos[playerid]);
	GameTextForPlayer(playerid, texto, 900, 3);
	Segundos[playerid]--;
	return 1;
}

public OnPlayerDisconnect(playerid, reason)
{
	if (TimerContagem[playerid]) KillTimer(TimerContagem[playerid]);
	TimerContagem[playerid] = 0;
	return 1;
}
`,
  },
  {
    id: 'textdraws',
    title: 'Menu com textdraws clicáveis',
    code: String.raw`#include <a_samp>
#include <zcmd>

new Text:FundoMenu;
new Text:TituloMenu;
new PlayerText:BotaoJogar[MAX_PLAYERS];
new PlayerText:BotaoSair[MAX_PLAYERS];

main() {}

public OnGameModeInit()
{
	FundoMenu = TextDrawCreate(220.0, 150.0, "_");
	TextDrawUseBox(FundoMenu, true);
	TextDrawBoxColor(FundoMenu, 0x000000AA);
	TextDrawLetterSize(FundoMenu, 0.0, 15.0);
	TextDrawTextSize(FundoMenu, 420.0, 0.0);

	TituloMenu = TextDrawCreate(320.0, 160.0, "~y~pawn ~w~playground");
	TextDrawAlignment(TituloMenu, 2);
	TextDrawFont(TituloMenu, 3);
	TextDrawLetterSize(TituloMenu, 0.55, 2.2);
	TextDrawSetOutline(TituloMenu, 1);
	return 1;
}

public OnPlayerConnect(playerid)
{
	BotaoJogar[playerid] = CreatePlayerTextDraw(playerid, 320.0, 212.0, "Jogar");
	PlayerTextDrawAlignment(playerid, BotaoJogar[playerid], 2);
	PlayerTextDrawFont(playerid, BotaoJogar[playerid], 2);
	PlayerTextDrawLetterSize(playerid, BotaoJogar[playerid], 0.4, 1.6);
	PlayerTextDrawUseBox(playerid, BotaoJogar[playerid], true);
	PlayerTextDrawBoxColor(playerid, BotaoJogar[playerid], 0x6FBF5AAA);
	PlayerTextDrawTextSize(playerid, BotaoJogar[playerid], 20.0, 140.0);
	PlayerTextDrawSetSelectable(playerid, BotaoJogar[playerid], true);

	BotaoSair[playerid] = CreatePlayerTextDraw(playerid, 320.0, 246.0, "Sair");
	PlayerTextDrawAlignment(playerid, BotaoSair[playerid], 2);
	PlayerTextDrawFont(playerid, BotaoSair[playerid], 2);
	PlayerTextDrawLetterSize(playerid, BotaoSair[playerid], 0.4, 1.6);
	PlayerTextDrawUseBox(playerid, BotaoSair[playerid], true);
	PlayerTextDrawBoxColor(playerid, BotaoSair[playerid], 0xEF6A5AAA);
	PlayerTextDrawTextSize(playerid, BotaoSair[playerid], 20.0, 140.0);
	PlayerTextDrawSetSelectable(playerid, BotaoSair[playerid], true);

	MostrarMenu(playerid);
	return 1;
}

stock MostrarMenu(playerid)
{
	TextDrawShowForPlayer(playerid, FundoMenu);
	TextDrawShowForPlayer(playerid, TituloMenu);
	PlayerTextDrawShow(playerid, BotaoJogar[playerid]);
	PlayerTextDrawShow(playerid, BotaoSair[playerid]);
	SelectTextDraw(playerid, 0xE2894BFF);
}

stock EsconderMenu(playerid)
{
	TextDrawHideForPlayer(playerid, FundoMenu);
	TextDrawHideForPlayer(playerid, TituloMenu);
	PlayerTextDrawHide(playerid, BotaoJogar[playerid]);
	PlayerTextDrawHide(playerid, BotaoSair[playerid]);
	CancelSelectTextDraw(playerid);
}

public OnPlayerClickPlayerTextDraw(playerid, PlayerText:playertextid)
{
	if (playertextid == BotaoJogar[playerid])
	{
		EsconderMenu(playerid);
		SendClientMessage(playerid, 0x6FBF5AFF, "Bom jogo! Digite /menu para abrir de novo.");
		SpawnPlayer(playerid);
		return 1;
	}
	if (playertextid == BotaoSair[playerid])
	{
		SendClientMessage(playerid, -1, "Até a próxima!");
		Kick(playerid);
		return 1;
	}
	return 0;
}

public OnPlayerClickTextDraw(playerid, Text:clickedid)
{
	if (clickedid == INVALID_TEXT_DRAW)
		SendClientMessage(playerid, -1, "Menu fechado. Digite /menu para abrir de novo.");
	return 1;
}

CMD:menu(playerid, params[])
{
	MostrarMenu(playerid);
	return 1;
}
`,
  },
  {
    id: 'bug',
    title: 'Achando um bug',
    code: String.raw`#include <a_samp>
#include <zcmd>

new Vips[5];

main() {}

public OnPlayerConnect(playerid)
{
	SendClientMessage(playerid, -1, "Digite /vip 2 e depois /vip 7. O segundo tem um bug: veja o console.");
	return 1;
}

CMD:vip(playerid, params[])
{
	new slot = strval(params);
	Vips[slot] = playerid;
	SendClientMessage(playerid, 0x6FBF5AFF, "VIP salvo.");
	return 1;
}
`,
  },
];
