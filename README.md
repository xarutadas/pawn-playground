# Pawn Playground

Escreva Pawn no navegador e veja rodando na hora: jogadores conectando, chat, comandos, diálogos, timers e gametext, sem instalar servidor, sem GTA e sem compilador na máquina.

Fiz isso pensando em quem está começando com SA-MP/open.mp. Montar o ambiente costuma levar mais tempo que escrever o primeiro comando, e pedir ajuda fica muito mais fácil quando dá para mandar um link com o código rodando.

## O que dá para fazer

- Escrever o script com realce de sintaxe, autocomplete das natives, assinatura das funções e seletor de cor para `{RRGGBB}` e `0xRRGGBBAA`.
- Compilar com o compilador Pawn 3.10.11 (o mesmo da comunidade open.mp), rodando dentro do navegador.
- Conectar jogadores falsos, falar no chat como cada um e usar comandos.
- Ver os diálogos (msgbox, input, password, list, tablist e tablist com cabeçalho), o chat com cores, o HUD de dinheiro e vida e os gametexts.
- Ver o erro de execução com arquivo e linha, do jeito que o crashdetect mostraria. Ex.: `Run time error 4` em `gamemode.pwn:17 em cmd_vip`.
- Inspecionar o estado de cada jogador (dinheiro, vida, posição, PVars...) e do servidor.
- Baixar o `.amx` compilado.
- Compartilhar o código por link. O código vai comprimido na própria URL, não fica salvo em servidor nenhum.

Se o código entrar num laço infinito, o servidor é desligado depois de 4 segundos e a página continua funcionando.

### Servidor inteiro

Dá para abrir a pasta do servidor (ou um `.zip`, ou arrastar para a página). O arquivo principal é detectado pelo `config.json` ou `server.cfg`, os includes pelo `qawno/include` ou `pawno/include`, e a compilação usa os seus includes de verdade. Os arquivos são lidos só quando precisam ser lidos, então pasta com backups e `.amx` grandes abre normalmente. No Chrome e no Edge, Ctrl+S grava direto no disco.

### Editor de textdraws

Na aba **Textdraws**, os textdraws do código aparecem agrupados (arrays por variável, variáveis soltas por função). Dá para arrastar, redimensionar, mudar cor, fonte, caixa, sprite e modelo, criar caixas, textos, sprites e previews, duplicar e apagar. Antes de mexer no código aparece a revisão com as linhas que vão mudar; ao confirmar, só os argumentos alterados são trocados, mantendo o estilo do arquivo (casas decimais, `Color`/`Colour`, constantes `TEXT_DRAW_*`). Valores calculados no código ficam bloqueados. **Novo grupo** gera o array e as funções `_Criar`, `_Mostrar` e `_Esconder`.

Os textdraws também aparecem na tela do jogo simulado, com `SelectTextDraw` e clique (`OnPlayerClickTextDraw` / `OnPlayerClickPlayerTextDraw`).

Os sprites (`LD_SPAC:white`, `LD_POKE:cd1d`, `PARTICLE:lamp_shad_64`, `samaps:gtasamapbit1`, `hud:radar_cash`...) usam as texturas do próprio jogo, que ficam em `web/sprites`. Para gerar de novo a partir de uma instalação do GTA:

```sh
node tools/sprites.mjs "C:/Games/GTA San Andreas" web/sprites
```

Dá para passar mais de uma pasta do GTA; quando a mesma textura aparece em mais de uma, fica a de maior resolução.

Os previews de modelo (`TEXT_DRAW_FONT_MODEL_PREVIEW`) mostram o modelo 3D de verdade, com rotação, zoom e cores de veículo: skins na pose parada, veículos, armas e objetos do GTA e do SA-MP. Os modelos ficam em [pawn-playground-assets](https://github.com/xarutadas/pawn-playground-assets) e são baixados só quando aparecem na tela. Para gerar de novo:

```sh
node tools/models.mjs "C:/Games/GTA San Andreas" ../pawn-playground-assets
```

### Depuração sem printf

- **Variáveis ao vivo:** o Inspetor mostra as variáveis globais e as do jogador selecionado (`Logado[playerid]`, `Senha[playerid]`, campos de `enum` como `Conta[playerid][cDinheiro]`), atualizadas a cada ação.
- **Pontos de log:** clique na margem do editor. Quando a linha rodar, as variáveis locais aparecem no console, sem editar o código.
- **Cobertura:** o botão Cobertura marca de verde as linhas que já rodaram e de vermelho as que não rodaram.

### Dicas com correção rápida

O editor aponta bugs comuns de SA-MP enquanto você escreve e oferece a correção (Ctrl+. ou ⌘.):

- número digitado pelo jogador usado como índice sem conferir o limite (o famoso `Run time error 4`);
- `%s` no `mysql_format` (injeção de SQL), trocando por `%e`;
- `format` com tamanho maior que o array, trocando por `sizeof`;
- dois `DIALOG_*` com o mesmo número;
- `Kick` logo depois de mensagem, atrasando com um timer;
- laço até `MAX_PLAYERS`, trocando por `GetPlayerPoolSize()`;
- `strcmp` com texto que pode estar vazio.

### Testes

Na aba **Testes**, clique em Gravar, jogue normalmente (conectar, comandos, diálogos, textdraws) e salve. Depois de mudar o código, Repetir mostra passo a passo o que mudou: mensagens, diálogos, erros e o estado de cada jogador. Se a mudança for intencional, Aceitar novo vira o resultado esperado.

## Includes disponíveis

| Include | Observação |
|---|---|
| `a_samp`, `open.mp` | Natives mais usadas de jogadores, chat, diálogos, timers, veículos, PVars e SVars |
| `core`, `float`, `string` | Completas |
| `zcmd`, `izcmd` | Implementação própria, compatível com `CMD:nome(playerid, params[])` |
| `sscanf2` | Especificadores `i d h x b o n l c f g u r q s z`, opcionais com valor padrão, `p<>` e `{}` |

O que ainda não é simulado: objetos, pickups, checkpoints (as funções existem mas não fazem nada), MySQL e plugins fora o sscanf. Quando o script chama uma native que não existe aqui, o console avisa qual é.

## Rodando localmente

Só precisa servir a pasta `web/`:

```sh
python3 -m http.server 8000 --directory web
```

e abrir `http://localhost:8000`.

## Compilando o WebAssembly

O compilador e a máquina virtual (AMX) são compilados com o [Emscripten](https://emscripten.org):

```sh
git submodule update --init
./build.sh
```

Isso gera `web/pawncc.js`, `web/pawncc.wasm`, `web/amx.js` e `web/amx.wasm`.

Testes:

```sh
npm test
```

## Como funciona

```
editor (Monaco) ──► worker ──► pawncc.wasm ──► gamemode.amx
                       │
                       └──► amx.wasm ──► natives em JS (world.js) ──► tela do jogo
```

- `runtime/pg_amx.c` liga a AMX ao JavaScript. Natives de `core`, `string` e `float` rodam em C; as do servidor (`SendClientMessage`, `ShowPlayerDialog`...) são atendidas em `web/world.js`.
- O código é compilado com `-d3`, e um gancho de debug da AMX guarda a última instrução executada para dizer a linha do erro.
- Tudo roda num Web Worker, então um script travado não congela a página.

## Contribuindo

A forma mais útil de ajudar é implementar natives que faltam. Cada uma é uma função pequena em `web/world.js` mais a declaração em `web/include/a_samp.inc`. Exemplos novos também são bem-vindos em `web/examples.js`.

## Créditos e licença

O código deste projeto está sob a licença MIT.

O compilador e a máquina virtual Pawn são da ITB CompuPhase, com as melhorias da comunidade em [pawn-lang/compiler](https://github.com/pawn-lang/compiler) e [openmultiplayer/compiler](https://github.com/openmultiplayer/compiler), distribuídos sob a licença zLib (veja `web/LICENSE-pawn.txt`).

As texturas em `web/sprites` e os modelos do pawn-playground-assets são do GTA San Andreas (Rockstar Games) e do SA-MP, e pertencem aos seus donos.
