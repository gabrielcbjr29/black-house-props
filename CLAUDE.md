# Black House · Props NBA

Sistema de props da NBA para tipster brasileiro. Responder sempre em **português do Brasil**, direto, em linguagem de apostador (unidades, green/red, odd, linha, over/under).
Este arquivo é o **estado atual e as regras**. O porquê de cada peça (datas, testes, números) está em `docs/historico-ate-21-12.md`: procure lá com `grep` antes de mexer numa peça antiga. Mudou algo que vale para sempre? Atualize AQUI em uma linha, não acumule história.

## O que está ligado (21/12/2026)
Lista única em **`public/ativos.js`** (`PAUSADOS`), lida pelo pipeline (`scripts/ativos.mjs`), pela saúde, pelos bots e pelo site. Religar = apagar a linha do método lá, só com o "sim" do dono.
- **Ligado:** estatísticas (site e bot de Props), 🎯 Foco (`ATIVAS` em `collector/rebuild-bot.js`), canal GREENDOG (só under de FTA e RA), 🛒 Caça-odd (só "linha caiu"; "preço andou" desligado em 21/12, `CACA.motivos` em `public/caca.js`), bot do tipster, gabarito do canal principal, webhook externo, saúde.
- **Pausado em 14/12 a pedido do dono:** Placar da verdade, Radar +EV, Under, +EV, Arbitragem, e as outras estratégias.
- `ev/ev99.mjs` (linhas da 99play com nome e jogo) é **dado**, não método: fica ligado porque o Caça-odd lê.

## Peças
- **Coleta** (`collector/`, `node collector/build.js`): ESPN (stats, placares, jogada a jogada), relatório oficial de lesões (`pdftext.py`), Kalshi, The Odds API, Golazo, **99play pela API da ClearEdge** (`casa99.js`, secret `CLEAREDGE_KEY`). Grava `public/data/*.json`.
- **Modelo** (`public/engine.js`): `buildProps`, `evaluate` (w = 0,4), `parlayProb`. O EV do modelo não prova valor; preço justo de fora = Kalshi → casas dos EUA (2+ na linha) → Novig.
- **App** (PWA, `public/`): `index.html` + `app.js`, `jogador.html`, `matriz.html`, `radar.html`, `resultados.html`, `tipster.html` (mini app). Mudou o shell? Suba `CACHE` em `sw.js`. QA visual: `npm run qa`.
- **Pipeline:** `relogio.yml` dispara `atualizar.yml` todo :50 (job `coletar` → commit → job `publicar`: escadas, `canal.mjs`, OCR do gabarito, Pages). `ler-print.yml` a cada 5 min só trabalha com print na fila.
- **Funções Supabase** (projeto `brtexfomhlvltdsuezsi`, `bot/`): `telegram` (bot de Props; publicada como `telegram-bot`), `canal` (posta, corrige, CLV, `?resultados`), `estrategias`, `tipster`, `under-bot`, `caca`, `ev-radar`, `golazo`, `saude`, `c99-ingest`. Todas respondem `?ping=1` com o hash; exceção vira `ERR_<fn>` na `bot_config` (`_shared/guarda.ts`). Chamada interna: cabeçalho `x-bh-key`; Actions: token OIDC com `aud` por função.
- **Saúde** (`bot/saude`, a cada 10 min): coleta, passos, volume da 99play, fontes, gravação, créditos, erros e **Black House Futebol** (idade dos dados e motivo). Avisa uma vez quando quebra e uma quando volta.

## Gabarito do canal principal (refeito em 21/12)
O bot só LÊ o canal (nunca posta nem responde lá). Post → `channel_posts` `band='gab'` → OCR (`scripts/gabarito-ocr.mjs`) → correção na função `canal`.
- Jogador da NBA: `parseEntry` (`public/gabarito.js`), com a liga inteira (`seq.json` + `results.json`), nome inteiro antes de sobrenome, dia impresso no bilhete.
- Time da NBA (vencedor, handicap, total, 1º tempo): `public/nbajogo.js`, placar por quarto da ESPN.
- Futebol: `gradeBilhete` (`public/futebol.js`): cada seleção com mercado, período, minuto, time 1/2 e linha; 1º tempo e minutos pelo lance a lance da ESPN (`commentary`). Placar do dia sempre com `limit=500`.
- Regras: green só com TODAS as seleções lidas; na dúvida fica pendente com o motivo; mercado parecido e não suportado (fora da área, jogador e substituto, escanteios 1x2) nunca é corrigido como o básico. Grade de jogos e aviso = `cap.aviso`, fora do placar. Correção de histórico guarda o valor antigo em `cap.antes`.
- Mudou o leitor? Rode contra bilhetes reais e compare com o que já estava corrigido antes de publicar.

## Canais e tipster
- **GREENDOG** (id 3): simples na BR365, 1u, `lado: 'u'`, FTA e RA. Canal teste (id 1) encerrado. Múltiplas não são postadas nos canais.
- **Bot do tipster** (multiusuário; acesso em `TIP_ALLOWED`): bets por print + link, troca do ref pelo do grupo, padrão da legenda por casa, 📡 postagem no grupo só com 📤 e só para `TIP_GRUPO_OK`, 🕸️ redes de disparo (`TIP_REDES`), painel em `tipster.html`. Cada pessoa só vê o que é dela.
- **Webhook externo**: só listas (`top_do_dia`), uma vez por dia a partir das 14h, em partes de até 3 entradas e < 3 KB. `bot/_shared/webhook-core.js` é igual no projeto Futebol: mudou aqui, copie lá.
- **Bilhetes** (`tools/navegador/`): montam o cupom no navegador do dono e param. Domínio da 99play em `DOM_99`.

## Comandos
- Testes: `npm test`, depois `git checkout -q -- public/data` (os testes mexem nos dados). Sintaxe de TS: `npx -y esbuild@0.24.0 <arquivo> --format=esm --log-level=error`.
- **Deploy das funções:** `deploy-funcoes.yml` roda no push (bot/**, `_shared` e os módulos de `public/` listados nele) e confere o hash pelo ping. Reserva: MCP do Supabase com o `index.ts` de uma linha `import 'https://raw.githubusercontent.com/gabrielcbjr29/black-house-props/<hash>/bot/<fn>/index.ts';` e `verify_jwt: false`.
- Pipeline na hora: `gh api -X POST repos/gabrielcbjr29/black-house-props/actions/workflows/atualizar.yml/dispatches -f ref=main`.
- A máquina não alcança supabase.co nem ESPN: teste pelo banco (`net.http_get`, depois `net._http_response`).

## Regras (não negociáveis)
- **Segredos:** nunca commitar chave (repositório público). Ficam nos secrets do GitHub ou em `bot_config`. Não reescrever secrets do GitHub sem pedir. Não repetir segredo em resposta.
- **99play:** sem relay/servidor para contornar o bloqueio; sem print pela nuvem. Bilhete automático só monta e gera o código: **nunca** clicar em Apostar nem confirmar aposta.
- **Imagens:** sem foto de jogador ou pessoa real, sem logo de time da NBA (selos com sigla), sem copiar bilhete com a marca da casa.
- **Banco:** migração só com aprovação do dono. Apagar dados e mensagens só com cuidado e confirmação; mensagem de teste é apagada logo depois.
- **Métodos:** o Claude propõe, o dono decide. Nenhuma regra, status ou pausa muda sem o "sim". Amostra mínima ~30 entradas; o CLV pesa mais que green/red.

## Cofre do Obsidian e notas
- Cofre "Black House" fora do repositório (`Documentos\Black House`; acesso em `.claude/settings.local.json`): `Diário/`, `Jogadores/`, `Times/`, `Métodos/`, `Revisões/`, `Caixa de entrada/`. Antes de analisar jogador, jogo ou método, ler `Regras aprendidas.md` e a ficha.
- Ciclo: toda manhã conferir o diário com `results.json`; toda segunda escrever `Revisões/Revisão DD-MM.md`. Nada muda em `Regras aprendidas.md` sem o "sim".
- Nada do cofre nem de `notas/` vai para o repositório. Análises e decisões ficam no Projeto "Black House | PROPS NBA" do claude.ai.
- Veredito público (CLV agregado): `https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/estrategias?veredito=1`.
