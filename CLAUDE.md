# Black House · Props NBA

Sistema de props da NBA para tipster brasileiro. Responder sempre em **português do Brasil**, direto, em linguagem de apostador (unidades, green/red, odd, linha, over/under).

## Peças
- **Coleta** (`collector/`, `node collector/build.js`): NBA stats, ESPN, relatório oficial de lesões (PDF lido por `collector/pdftext.py`), escalações, Kalshi, odds.
  - Grava `public/data/*.json` (slate, bot, strategies, kalshi...).
- **Modelo** (`public/engine.js`): `buildProps`, `evaluate` (Modelo BH misturado ao mercado, w = 0,4) e `parlayProb` (correlação do próprio jogador no histórico).
- **App** (PWA no GitHub Pages, `public/`): `index.html`, `resultados.html` (painel do canal).
- **Pauta dos canais** (`scripts/canal.mjs`): desenha os cards com Playwright e grava `public/data/canal.json`.
  - Métodos de teste:
    - `scripts/alavanca.mjs`: valor contra a Kalshi + duplas e triplas;
    - `scripts/criar.mjs`: Criar Aposta de um jogador, só over.
  - `scripts/escadas.mjs`: as 🪜 Escadas do bot.
- **Funções Supabase** (`bot/`):
  - `telegram` (bot @blackhouse_props_bot);
  - `canal` (posta nos canais, liquida, fechamento/CLV, endpoint `?resultados`);
  - `estrategias`;
  - `c99-ingest` (recebe as odds da 99play).
- **Pipeline** (`.github/workflows/atualizar.yml`):
  - job `coletar`: coleta e commita `data public/data`;
  - job `publicar`: roda `escadas.mjs` e depois `canal.mjs`.
- **Odds da 99play (NBA):** desde 03/12 vêm do feed da ClearEdge (`CE_URL`/`parseFeed` em `collector/casa99.js`, chave no secret `CLEAREDGE_KEY`, só no header `X-API-Key`; 30 chamadas/min, retrato a cada ~30 min, só pré-jogo). Ele passa por cima da foto do leitor; sem a chave ou com o feed fora, vale a foto do Tampermonkey como antes. O feed não tem id da Altenar: o `ev` do jogo (link dos posts e bilhete automático) ainda sai da foto do leitor, que serve até 4 dias. `ladders` (X ou mais) e `team_lines` ainda não são usados.
- **Script Tampermonkey (leitor99):** o feed tem uma linha por mercado. Domínio atual: **99play.icu** (30/11; antes .im/.io/.xin). O leitor (1.9) roda em qualquer `99play.<tld>` (`@include` por regex e `isTop` sem lista fixa); links do bot e do canal usam `DOM_99` da `bot_config` se existir, senão `https://99play.icu`.
  A 1.6 chegou a ler a Finta, mas a página da Finta bloqueia envios para outros sites (CSP); desde a 1.7 isso ficou só no `finta.user.js` 1.2, que envia pelo `GM_xmlhttpRequest`. Desde a 1.4 (28/11) o mesmo script também lê as linhas de futebol da 99play (9 ligas, próximas 48 h desde a 1.8, para ter o dia seguinte; o pedido de leitura no bot também dispara o futebol; chutes, no gol, defesas; 1º tempo e faltas desde a 1.5; time e jogo) de 30 em 30 min e manda para a função `linhas` do projeto Black House Futebol (`mccxlgtiulpknubdiyrz`) com o C99_TOKEN; o futebol confere o token chamando `c99-ingest/leitor99.user.js` (não guarda o token).
- **Gabarito do canal principal** (21/11): o bot entra no canal do usuário SEM permissão de postar (`cfg.gabarito`). Cada post (imagem + legenda) vira `channel_posts` com `band='gab'`; o pipeline lê a imagem (`scripts/gabarito-ocr.mjs`, tesseract; chave = token OIDC da rodada do Actions, sem secret; a imagem vem pelo bot em `?gab=img`) e `public/gabarito.js` separa jogador/mercado/linha/odd. Correção 100% automática (pedido do dono, 21/11): NBA pelo `results.json`; futebol pela ESPN (`public/futebol.js` + `settleFut` na função `canal`: placar `soccer/all/scoreboard` e `summary`). Registro e resultado NÃO notificam o dono (nem resumo do dia); ele pede em `/resultadoscanal`. Nunca postar nem responder nesse canal.
- **Canal GREENDOG - NBA 🏀** (canais id 3, 22/11, aprovado pelo dono): posta só simples na BR365 (`cfg.casa='365'`, link do jogo), lances livres tentados, lances livres convertidos e reb+ast, até 15/dia, 1u fixa, sem múltiplas (`multis: []`), sem botões, estreia `desde: 2026-11-23` às 10h. Legenda = `cfg.tpl` do dono ("🏀 NBA 🏀 / 💰 1 unidade / Sequência: {SEQUENCIA} em citação, os últimos 10 jogos no mercado / 🎟️ Clique aqui para pegar o bilhete pronto / 🔞 18+ · Aposte com responsabilidade"). Card BR365 sem "×", com a odd à direita da 1ª linha (pedido de 23/11), em Roboto. Os bingos o dono posta à mão.
- **Radar +EV** (21/11, `scripts/radar.mjs`, passo do job `coletar`): varre a 99play (mais/menos) a cada coleta (Finta fora desde 29/11). Duas trilhas (21/11, após `scripts/radar-backtest.mjs`): Modelo BH com peso 0,2 (EV 6–30%) e Kalshi como preço justo só até 150 min do jogo (EV 4%+); segunda opinião Novig/Kalshi, travas (1 por jogador, 3 por jogo, 12 por dia), carteira de TESTE com Kelly 1/4 (banca 100u, teto 2u; 1u com odd > 3) e 1u fixa em paralelo, CLV e liquidação pelo boxscore. Estado em `data/radar/`, resumo em `public/data/radar.json`; aba `public/radar.html`, bot `/radar`. Nunca aposta de verdade.
- **Aba Jogador** (23/11, aprovada pelo dono): `collector/jogador.js` (passo do job `coletar`) baixa o jogada a jogada da ESPN de cada jogo encerrado (só os novos, em `data/jogador/jogos/`) e grava `public/data/jogador/<TIME>.json`, `index.json` e `fora.json`. Lógica em `public/jogador-core.js` (arremessos com coordenada, quem passou, rebotes, "quem está fora" com repasse calibrado nos jogos reais). Página `public/jogador.html` (Pontos, 3PM, Rebotes, Assistências, Combinados); a aba Jogos mostra "Quem ganha" com os desfalques do dia. Assistência potencial não existe na ESPN (só no rastreamento da NBA).
- **Visual novo** (24/11, aprovado pelo dono): fundo 3D da quadra no topo das Props (`public/arena3d.js`, Three.js r181 em `public/vendor/three`, só com WebGL e sem "reduzir movimento"; pausa fora da tela); Figurinha da entrada do dia (`renderFigura` em `app.js`, melhor linha de `topPicks`); Linha viva e Prancheta na aba Jogador (`public/vivos.js`, linha da casa vem de `slate.json`). Layout escolhido (24/11): mistura da Opção 2 do Subframe (menu lateral com nomes a partir de 1240 px, faixa de placar `.placar-jogos` com os jogos do dia) com o topo da Arena. Tema claro de volta (`garrafao:theme` no localStorage; o topo com a quadra e as quadras da Prancheta ficam sempre escuros).
- **Abas novas** (30/11, escolha do dono entre 3 protótipos): `public/cenas3d.js` (mesmo Three.js do topo). **Jogos** = opção A (quadra 3D no topo pintada com as cores dos dois times do jogo escolhido nos chips; card do jogo com degradê das cores e anel de chance nas linhas). **Tendências** = opção C (Escada segura e Em sequência viram figurinhas holográficas nas cores do time, baralho que arrasta para o lado, figurinhas 3D flutuando ao fundo; o resto dos painéis segue igual). **Jogador** = opção A (card "Quadra 3D" no topo: colunas verdes = cesta, disco vermelho = erro; rebotes e assistências no mesmo formato; arrasta para girar). Teste visual e de acessibilidade: `npm run qa` (precisa de `npm i --no-save playwright-core axe-core`; saída em `qa-out/`). **Início** (30/11, exemplo 1 aprovado, abertura trocada a pedido do dono): view `inicio` é a página padrão (sem hash); `public/entrada3d.js` = tela escura, a bola sobe e quica no meio da quadra, a quadra acende em onda verde a partir do quique, holofotes ligam e aparecem a chamada (Ver as props / Foco do dia), a melhor linha (Foco nº 1 quando há) e 6 botões com o número do dia (Jogos, Tendências, Jogador, Placar, Matriz, Radar). A abertura roda uma vez por visita; com "reduzir movimento" abre direto na quadra acesa. O logo leva ao Início. Página de apresentação do canal e resultado do mês: protótipos aprovados como ideia, guardados (artifacts e `notas/`), fora do ar.
- **Novig** (21/11): entra na mesma chamada da The Odds API (no lugar da `lowvig`, mesmo custo), mas FORA do consenso (métodos congelados): vai para `public/data/novig.json` e o Radar e o Foco usam.
- **Finta no futebol** (28/11): `tools/navegador/finta.user.js` (1.4 desde 29/11: só futebol; envios pelo `GM_xmlhttpRequest`, porque o CSP da Finta bloqueia o fetch para fora; @connect só para o Black House Futebol) também lê, no navegador do usuário e de 30 em 30 min, o JSON público da Finta (lobby e jogo) para 6 ligas + copas da UEFA e manda as linhas de chutes, no gol, faltas, desarmes e defesas (jogador; time e jogo) para a função `linhas` do Black House Futebol com o C99_TOKEN.
- **Finta fora da NBA** (29/11, pedido do dono: NBA só na 99play): sem coleta (`collector/finta.js` e `combo.js` apagados), sem `fo`/`fin` no bot.json, sem `/finta` e `/combo` no bot, sem Finta no Radar, no fechamento (CLV) e no Placar. O `finta.user.js` (1.4) só lê futebol. O gabarito ainda reconhece link da Finta nos posts do dono.
- **🎯 Foco** (29/11, pedido do dono: "voltar aos trilhos"; o foco do sistema): sequência + matchup (regra da Tendência, `trendOK`) + EV positivo pelo **preço justo de fora** (Kalshi na linha; sem ela, a Novig até 1 ponto de distância), na odd da 99play. O EV do Modelo BH NÃO entra (na Tendência, EV+ do modelo −18,9% em 47; EV ≤ 0, +6,8% em 75). Campos no bot.json: `o9`, `pz`, `zs` (K/N), `ez`, `fc`; `public/data/foco.json` para o app. Estratégia `foco` (1/jogador, até 10, alerta sem corte de EV, o risco pelo modelo não cancela). Bot `/foco` (e `/foco fila` = sequência + matchup sem preço justo), primeiro botão do menu; app: atalho "🎯 Foco" e a Figurinha mostra o Foco nº 1. Medido pelo CLV. **Monitor do Foco** (30/11, pedido do dono): estratégia `foco-fila` (`quiet`, sem alerta, até 80/dia, uma por jogador e mercado) grava toda linha do foco.json (sequência + matchup, com ou sem EV justo) em `strategy_picks`; a liquidação e o CLV são os de sempre. Planilha "Monitor do Foco" (Sheets) BRUTA, sem preço justo (pedido do dono: ver se sequência + matchup vale mais que o método de preço): green/red, lucro, CLV, por faixa de sequência (10/10…7/10) e por lado; atualizada todo dia às 9h38 por tarefa agendada.
- **Acerto por nível de defesa** (29/11, ideia da Propedia): jogos DESTA temporada contra as 10 defesas que mais cedem (fracas), as 10 que menos cedem (fortes) e as parecidas com a de hoje (até 4 posições), no ranking da posição × estatística principal do mercado. `buildProps` grava `pr.tier`; `evaluate` dá `hits.DF/DP/DT`; bot.json `dn`; aparece no card do bot (🧱), no alerta das estratégias, no card e no detalhe do site e na aba Jogador (muda com a linha). Teste em 26.715 linhas (13–28/11): o mercado já precifica quase tudo; "parecidas acima da temporada" teve resíduo +1,5 pt e "abaixo", −1,6 (sem sinal de CLV; regras sozinhas perdem). É estatística e desempate, NÃO regra do Foco sem o "sim" do dono.
- **Matriz de acerto** (29/11, `public/matriz.html`, link "Matriz" no menu): jogo (ou rodada) × estatística (pts, reb, ast, 3pm, PRA, P+R, P+A, R+A, 3 tent., LL tent., 2 tent., roubos, tocos, R+T) × marcos N+; janela temporada/L10/L5/contra o adversário; casa/fora; posição; linha da 99play (borda dourada no marco da linha) e matchup. Só jogadores com 12+ min nos últimos 10; nome abre a aba Jogador. Só estatística, sem modelo.
- **Múltiplas só para ver** (29/11, pedido do dono): `/multipla`, escadas duplas/triplas, pauta e app continuam; os canais não postam múltipla (volta só com `cfg.multisPost = true`). Placar do canal (painel e bot) conta só simples; múltiplas aparecem à parte, "fora do placar".
- **Bilhete automático BR365** (24–28/11, validado ao vivo nos posts #347 e #348): `tools/navegador/bilhete365.user.js` (Tampermonkey, instala por `c99-ingest/bilhete365.user.js?token=`). Painel 🎟️ na br365.io lista os posts de hoje/ontem sem share code (`c99-ingest?bilhetes=1`, sem gabarito), monta o cupom (abre o jogo, acha o mercado e a linha, confere a linha, "Mostrar todos"/abas dos times, "Tentar de novo" até 3x), preenche o valor da unidade (⚙️) e para. O usuário clica em "Fazer Aposta"; o script vai em `#/betHistory`, clica em Compartilhar, pega o código do `Storage/SaveValue` e manda em `c99-ingest?bilhete=<id>&code=`, que chama `canal?relink` e troca o link do post. Botões proibidos no código (`PROIBIDO`): Fazer Aposta, Apostar, Confirmar, Depositar, Sacar, Cash out. Próximo passo combinado: o dono vai pedir funções novas; depois expandir para a 99play.

- **Golazo × 99play** (29/11, pedido do dono; ele aposta nas duas): a Golazo (golazo44.com) é uma exchange sobre a 4casters (`api.4casters.io`, cabeçalho `authorization: <chave>`). Chave SÓ em `bot_config.GOLAZO_KEY` (o dono colou no chat em 29/11; a casa não deixa gerar outra, então fica essa, decisão do dono). Função `golazo` (`bot/golazo`, `?props=1`, OIDC aud `black-house-golazo` ou x-bh-key) lê `getAllProps` (NBA-PROPS: pts, reb, ast, 3pm, roubos, tocos, PRA) e devolve a melhor odd de cada lado (decimal) e o dinheiro nela. Coleta: `collector/golazo.js` → `public/data/golazo.json`. bot.json: `og`/`gq`/`pg` nas linhas e lista `gz` (`eg` = EV da 99play pelo preço justo da Golazo, spread ≤ 8%; `mais` = Golazo paga mais; `ek` = EV da Golazo pela Kalshi/Novig). Preço justo do Foco: Kalshi → Novig (decisão de 29/11: a Golazo só vira juiz se a auditoria provar, teste em ~13/12; até lá é lugar de apostar e de pegar odd melhor, e a `golazo-valor` fica no papel). Estratégia `golazo-valor` (EV ≥ 3% na 99play, chance 30–75%, odd 1,50–3,00; papel, CLV). Bot `/golazo` e `/golazo mais`; site: tag "Golazo @x" no card. Auditoria grava `zq/zo/zu/fzq` para testar a Golazo como preço justo depois de ~2 semanas. Exchange pode cobrar comissão no lucro: conferir antes de comparar odd crua. **Dia sem coleta da 99play** (29/11, pedido do dono): a Golazo não para; lista `gk` no bot.json (odd da Golazo × preço justo Kalshi, senão Novig, EV 3%+) e estratégia `golazo-kalshi` (chance 30–75%, odd 1,50–3,00, 1/jogador, até 10, alerta sem corte de EV, `odd_src='Golazo'`); `/golazo` mostra essa lista nesses dias.
- **/seq** (30/11, pedido do dono): `collector/seq.js` grava `public/data/seq.json` (todos os jogadores da liga com jogo nos últimos 45 dias, últimos 20 jogos com minutos). Bot `/seq <nome> <mercado> [linha]` (ex.: `/seq brunson pontos 24,5`; mercados em português ou sigla): sequência dos últimos 10 com ✅❌, últimos 5 e 20, média, mínimo/máximo, minutos, contra o adversário de hoje e jogo a jogo; sem linha usa a de hoje do bot.json, senão uma pela média; botões de outros mercados e linha ±1; avisa quando o jogador está parado há mais de 5 dias. Botão no menu e no `/jogador`.
- **Chaves das funções** (29/11, revisão de segurança): `bot/_shared/auth.ts` (`safeEq` em tempo constante, `autorizado`, `oidcOk`). Chamadas internas e o pg_cron mandam a chave no cabeçalho `x-bh-key` com `?run=1`/`?record=1`… (o formato antigo `?run=<segredo>` ainda vale). A foto da 99play (`c99-ingest?latest=1`) só sai com token OIDC da rodada do Actions (aud `black-house-c99`, `collector/http.js` `oidcHeaders`) ou a chave do leitor. Mudou `bot/_shared`? Redeployar as 4 funções (o workflow de deploy não percebe).

## Comandos
- Testes: `npm test`. Depois rode `git checkout -q -- public/data`, porque os testes mexem nos dados.
- Checar sintaxe de função/TS: `npx -y esbuild@0.24.0 <arquivo> --format=esm --log-level=error`.
- **Deploy das funções Supabase:**
  - O `index.ts` deployado é uma linha só que carrega o código do commit: `import 'https://raw.githubusercontent.com/gabrielcbjr29/black-house-props/<hash>/bot/<fn>/index.ts';`
  - Fluxo: commit → push → deploy com o hash novo.
  - `verify_jwt: false` em `canal`, `telegram-bot` e `estrategias`.
- **Rodar o pipeline na hora:** `gh api -X POST repos/gabrielcbjr29/black-house-props/actions/workflows/atualizar.yml/dispatches -f ref=main`.

## Regras (não negociáveis)
- **Segredos:**
  - Nunca commitar chaves: o repositório é público.
  - Os segredos ficam nos secrets do GitHub ou em `bot_config` (Supabase, privado).
  - Não reescrever secrets do GitHub sem pedir.
- **99play:**
  - Não criar relay/servidor para contornar o bloqueio de robô da 99play/Altenar.
  - Não tirar print da 99play pela nuvem.
  - Bilhete automático (mudado em 24/11, pedido do dono): a ferramenta pode montar o cupom e gerar o share code/link do bilhete, rodando no navegador do usuário. Nunca clicar em "Apostar" nem confirmar aposta: confirmar fica sempre com o usuário. Começa pela BR365.
- **Imagens:**
  - Sem foto de jogador ou de pessoa real.
  - Sem logo de time da NBA (usar os selos com sigla).
  - Não copiar bilhete com a marca da casa.
- **Banco:**
  - Migração no Supabase só com aprovação do usuário.
  - Apagar dados e mensagens só com cuidado; mensagem de teste é apagada logo depois.
- **Métodos dos canais:** ficam como estão até a revisão de 24/11.
  - Na revisão: backtest de novo, over × under, Alavanca (chance da Kalshi × acerto, CLV), Criar Aposta (chance prevista × acerto, odd real × estimada).
- **Revisão de 26/11 (aplicada com aprovação do dono, "pode aplicar tudo que melhorar"):** docs `claude/revisao-26-11-metodos-bot.md` e `claude/revisao-26-11-numeros.md` no Projeto.
  - Peso do modelo no bot segue 0,4 (testado 0,1/0,2: só reduz entradas e piora o ROI). App: padrão de 55% para 40%, igual ao bot.
  - Estratégias arquivadas (`off`): Método Minutos, m-3pa, m-3pm, m-fgm e o v2 de pts, reb, ast, 3pm, pra, pa, fgm, 2pm, 3pa, tov.
  - Nova `nucleo-under`: menos de em FTA/PF/SB/BLK, linha 1,5–2,5, chance 55–70%, EV > 0, rotação, sem colega fora; ordem pela chance, até 8 por dia, alerta sem corte de EV. No app: atalho "Núcleo under".
  - Risco novo depois do alerta → entrada `cancelada` ("não entre"): sai da conta do placar, mas o resultado fica gravado.
  - Listas do bot/app: tentativas sem FGM; sem under de RA e de 2PM.
  - Radar: compra só pela trilha Kalshi e só na 99play (trilha BH segue na varredura, sem compra).
  - GREENDOG: `lado: 'u'`, mercados FTA e RA (o over e o FTM perderam).
  - Liquidação: jogador fora do boxscore espera até 2 dias (em 23/11 os IDs da ESPN anularam o dia).

## Cofre do Obsidian e ciclo de aprendizado
- O cofre "Black House" fica **fora do repositório**, em `Documentos\Black House`. O acesso é liberado em `.claude/settings.local.json`, que não é commitado.
  - Pastas: `Diário/` (uma nota por dia, `AAAA-MM-DD.md`), `Jogadores/`, `Times/`, `Métodos/`, `Revisões/`, `Caixa de entrada/`.
- **Antes de analisar jogador, jogo ou método:** ler `Regras aprendidas.md` e a ficha do jogador/time no cofre, se houver.
- **Ciclo** (tarefas agendadas no app do Claude):
  - toda manhã: conferir o diário de ontem com `public/data/results.json` e o veredito, preencher a coluna Resultado e levar as observações para os métodos e fichas;
  - toda segunda: escrever `Revisões/Revisão DD-MM.md` com padrões e propostas.
- **O Claude propõe, o usuário decide:**
  - Nada muda de status em `Regras aprendidas.md`, nem em regra ou código de método, sem o "sim" do usuário.
  - Amostra mínima de ~30 entradas para confirmar uma regra.
  - O CLV pesa mais que green/red.
- Veredito pelo fechamento, público e agregado: `https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/estrategias?veredito=1`.
- Nada do cofre vai para o repositório, porque ele é público. Também não se escreve chave, senha ou token no cofre.

## Notas privadas
- As análises e decisões ficam no Projeto "Black House | PROPS NBA" do claude.ai.
- Cópias locais vão em `notas/`, que está no `.gitignore` e nunca é commitada, porque o repositório é público.
