# Pawn Playground

Escreva e compile Pawn no navegador, e edite os textdraws do seu gamemode visualmente, sem instalar servidor, sem GTA e sem compilador na máquina.

Fiz isso pensando em quem está começando no SA-MP. As vezes montar o ambiente costuma levar mais tempo que escrever o primeiro comando.

**Acesse:** https://xarutadas.github.io/pawn-playground/

## Começando

1. Escreva no rascunho ou abra a pasta do seu servidor em **Abrir pasta** (ou um `.zip`, ou arraste a pasta para a página).
2. Aperte **Compilar** (Ctrl+Enter ou ⌘+Enter). Os erros aparecem na aba **Problemas**; clique num deles para ir até a linha.
3. Baixe o `.amx` em **Baixar .amx**.
4. Para mexer nos textdraws, troque para a aba **Textdraws** no topo.

## O que dá para fazer

- Escrever o script com realce de sintaxe, autocomplete das natives, assinatura das funções e seletor de cor.
- Compilar com o compilador Pawn 3.10.11 (o mesmo da comunidade open.mp), rodando dentro do navegador.
- Ver os erros e avisos com arquivo e linha, e clicar para ir direto ao ponto.
- Baixar o `.amx` compilado.
- Compartilhar o código por link. O código vai comprimido na própria URL, não fica salvo em servidor nenhum.

### Servidor inteiro

Dá para abrir a pasta do servidor (ou um `.zip` sem senha, ou arrastar para a página). O arquivo principal é detectado pelo `config.json` ou `server.cfg`, mesmo quando o servidor está dentro de outra pasta, os includes pelo `qawno/include` ou `pawno/include`, e a compilação usa os seus includes de verdade. Nomes de até 63 caracteres e includes com barra invertida (`<YSI_Coding\y_va>`) funcionam como no compilador do qawno. Os arquivos são lidos só quando precisam ser lidos, então pasta com backups e `.amx` grandes abre normalmente. No Chrome e no Edge, Ctrl+S grava direto no disco.

### Editor de textdraws

Na aba **Textdraws**, os textdraws do código aparecem agrupados (arrays por variável, variáveis soltas por função). Dá para arrastar, redimensionar, mudar cor, fonte, caixa, sprite e modelo, criar caixas, textos, sprites e previews, duplicar e apagar. Antes de mexer no código aparece a revisão com as linhas que vão mudar; ao confirmar, só os argumentos alterados são trocados, mantendo o estilo do arquivo (casas decimais, `Color`/`Colour`, constantes `TEXT_DRAW_*`). Valores calculados no código ficam bloqueados. **Novo grupo** gera o array e as funções `_Criar`, `_Mostrar` e `_Esconder`.

Também dá para trabalhar sem abrir o servidor:

- **Importar:** cole o código dos textdraws (de outro editor ou do seu gamemode) ou abra um `.pwn`, `.txt` ou `.inc`. Pode ser código solto, fora de função. O que for importado fica guardado no navegador.
- **Exportar:** gera o código do grupo aberto, para copiar ou baixar. Dá para escolher open.mp ou SA-MP, global ou do jogador, array ou uma variável por textdraw, cor em hexadecimal ou decimal, e incluir as funções `_Criar`, `_Mostrar`, `_Esconder` e `_Destruir` ou um filterscript de teste com comando.
- **Escolher sprite:** navegador visual com todas as texturas do jogo, com busca.
- **Print do jogo como fundo:** carregue uma print do seu GTA para alinhar os textdraws com o que aparece na tela.

Atalhos no palco: `1` a `5` trocam a ferramenta (selecionar, texto, caixa, sprite, modelo), setas movem 1 ponto (Shift: 10), `Ctrl+D` duplica, `Delete` apaga, `Ctrl+Z` desfaz, `G` liga a grade e `F` ajusta o zoom. Shift+clique seleciona vários.

Os sprites (`LD_SPAC:white`, `LD_POKE:cd1d`, `PARTICLE:lamp_shad_64`, `samaps:gtasamapbit1`, `hud:radar_cash`...) usam as texturas do próprio jogo, que ficam em `web/sprites`. Para gerar de novo a partir de uma instalação do GTA:

```sh
node tools/sprites.mjs "C:/Games/GTA San Andreas" web/sprites
```

### Dicas com correção rápida

O editor aponta bugs comuns de SA-MP enquanto você escreve e oferece a correção (Ctrl+. ou ⌘.):

- número digitado pelo jogador usado como índice sem conferir o limite (o famoso `Run time error 4`);
- `%s` no `mysql_format` (injeção de SQL), trocando por `%e`;
- `format` com tamanho maior que o array, trocando por `sizeof`;
- dois `DIALOG_*` com o mesmo número;
- `Kick` logo depois de mensagem, atrasando com um timer;
- laço até `MAX_PLAYERS`, trocando por `GetPlayerPoolSize()`;
- `strcmp` com texto que pode estar vazio.

## Includes do Playground

No rascunho (sem abrir pasta), o Playground já traz estes includes. Num projeto aberto, valem os includes do próprio servidor.

| Include | Observação |
|---|---|
| `a_samp`, `open.mp` | Natives e callbacks mais usados de jogadores, chat, diálogos, timers, veículos, textdraws, PVars e SVars |
| `core`, `float`, `string` | Completas |
| `zcmd`, `izcmd` | Implementação própria, compatível com `CMD:nome(playerid, params[])` |
| `sscanf2` | Declarações do plugin sscanf |

## Rodando localmente

Só precisa servir a pasta `web/`:

```sh
python3 -m http.server 8000 --directory web
```

e abrir `http://localhost:8000`.

## Compilando o WebAssembly

O compilador é compilado com o [Emscripten](https://emscripten.org):

```sh
git submodule update --init
./build.sh
```

Isso gera `web/pawncc.js` e `web/pawncc.wasm`. O `runtime/sc2.patch` ajusta o compilador para aceitar barra invertida nos includes sem o modo de compatibilidade.

Testes:

```sh
npm test
```

## Como funciona

```
editor (Monaco) ──► worker ──► pawncc.wasm ──► gamemode.amx
textdraws do código ──► editor visual ──► só os argumentos alterados voltam para o código
```

- O compilador roda num Web Worker, então compilar um gamemode grande não trava a página.
- Os arquivos do projeto são lidos direto do disco ou do `.zip`, sem passar por nenhum servidor.

## Arquivos

| Caminho | O que tem |
|---|---|
| `web/app.js` | Interface: projeto, abas, compilação, console e problemas |
| `web/editor.js` | Editor de código (Monaco), autocomplete e correções rápidas |
| `web/playground.js`, `web/worker.js` | Chamada do compilador em WebAssembly |
| `web/project.js` | Abrir pasta e `.zip`, detectar o arquivo principal e os includes |
| `web/hints.js` | Regras das dicas |
| `web/tdeditor.js` | Editor de textdraws |
| `web/tdparse.js`, `web/tdwrite.js`, `web/tdexport.js` | Leitura, alteração e exportação de textdraws no código |
| `web/textdraw.js` | Desenho dos textdraws na tela |
| `web/include/` | Includes do rascunho |
| `tools/` | Geração dos sprites e dos modelos a partir do jogo |

## Contribuindo

Exemplos novos são bem-vindos em `web/examples.js`, e regras novas de dicas em `web/hints.js`. Natives que faltam nos includes do Playground ficam em `web/include/`.

## Créditos e licença

O código deste projeto está sob a licença MIT.

O compilador Pawn é da ITB CompuPhase, com as melhorias da comunidade em [pawn-lang/compiler](https://github.com/pawn-lang/compiler) e [openmultiplayer/compiler](https://github.com/openmultiplayer/compiler), distribuídos sob a licença zLib (veja `web/LICENSE-pawn.txt`).

As texturas em `web/sprites` e os modelos do pawn-playground-assets são do GTA San Andreas (Rockstar Games) e do SA-MP, e pertencem aos seus donos.
