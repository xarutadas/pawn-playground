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

## Includes disponíveis

| Include | Observação |
|---|---|
| `a_samp`, `open.mp` | Natives mais usadas de jogadores, chat, diálogos, timers, veículos, PVars e SVars |
| `core`, `float`, `string` | Completas |
| `zcmd`, `izcmd` | Implementação própria, compatível com `CMD:nome(playerid, params[])` |
| `sscanf2` | Especificadores `i d h x b o n l c f g u r q s z`, opcionais com valor padrão, `p<>` e `{}` |

O que ainda não é simulado: objetos, textdraws, pickups, checkpoints (as funções existem mas não fazem nada), MySQL e plugins fora o sscanf. Quando o script chama uma native que não existe aqui, o console avisa qual é.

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
