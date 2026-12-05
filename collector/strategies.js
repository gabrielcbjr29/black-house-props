// Fábrica de estratégias: cada estratégia é um filtro claro sobre as linhas do dia (bot.json) que gera entradas
// próprias, registradas em papel (tabela strategy_picks) e acompanhadas por ROI e CLV, uma a uma.
// Regras para criar/mudar: uma hipótese por estratégia, com motivo; nunca mudar a regra de uma estratégia que já
// tem histórico (crie uma versão nova, ex. "valor99-v2"), senão o histórico dela deixa de valer.
import { woLock, topEligible, c99Games, trendOK, focoOK } from './botdata.js';
import { OFF_MK } from '../public/engine.js';

// Modelo por mercado (escolha do usuário em 13/11/2026): uma "estratégia" por mercado monitorado, com as melhores
// entradas do Modelo BH naquele mercado, para medir na semana onde o modelo acerta e dá lucro na 99play.
const MKT = [
  ['2PA', 'Tentativas de 2', 'tentativas de arremesso de 2 pontos'],
  ['2PM', 'De 2 convertidos', 'arremessos de 2 pontos convertidos'],
  ['3PA', 'Tentativas de 3', 'tentativas de arremesso de 3 pontos'],
  ['3PM', 'De 3 convertidos', 'arremessos de 3 pontos convertidos'],
  ['FGM', 'Arr. convertidos', 'arremessos convertidos'],
  ['FTA', 'LL tentados', 'tentativas de lance livre'],
  ['FTM', 'LL convertidos', 'lances livres convertidos'],
  ['RA', 'Reb+Ast', 'rebotes + assistências'],
];
export const MK_EST = MKT.map(x => x[0]);
// mercados do Método Minutos, na ordem de preferência (uma entrada por jogador)
export const MIN_MK = ['PRA', 'PTS', 'PR', 'PA', 'REB', 'RA', 'AST'];
const edgeOf = r => r.d ? r.p * r.d - 1 : null; // valor esperado na odd real
const rot = r => (r.mn ?? 0) >= 24 && r.st !== 'questionable';
// só entra com linha e odd da 99play (a casa onde o usuário aposta; o resultado vale nessa odd)
const c99 = r => !!(r.c9 && r.d) && !OFF_MK.has(r.m) && MK_EST.includes(r.m);

// 26/11 (revisão dos números, 13–25/11): tentativas de 3, de 3 convertidos e arremessos convertidos deram prejuízo
// (−11u, −11u e −8u) e a auditoria das 25 mil linhas confirma (over e under negativos). Ficam arquivadas (off).
const M_OFF = new Set(['3PA', '3PM', 'FGM']);
export const STRATEGIES = MKT.map(([mk, name, lb]) => ({
  id: 'm-' + mk.toLowerCase(), name, markets: [mk], max: 5, ...(M_OFF.has(mk) ? { off: true } : {}),
  descr: `As 5 melhores entradas do Modelo BH em ${lb}, com linha e odd da 99play: jogador de rotação (24+ min), chance do modelo entre 55% e 85%, sem trava de desfalque, ordem pela Nota BH.`,
  test: r => c99(r) && r.m === mk && rot(r) && r.p >= .55 && r.p <= .85 && !woLock(r),
}));
// cenário separado (pedido do usuário em 13/11): under de jogador de reserva (12 a 24 min), que fica fora dos
// mercados acima. Sem colega importante fora hoje: com um titular fora, o reserva ganha minutos e o under perde o sentido.
STRATEGIES.push({
  id: 'reserva-under', name: 'Under de reserva', markets: MK_EST, max: 8, off: true,
  descr: 'Menos de nos 8 mercados para jogadores de reserva (12 a 24 min por jogo), com linha e odd da 99play: chance do modelo entre 55% e 85%, sem colega importante fora hoje, ordem pela Nota BH.',
  test: r => c99(r) && r.s === 'u' && (r.mn ?? 0) >= 12 && (r.mn ?? 0) < 24 && r.st !== 'questionable' && r.p >= .55 && r.p <= .85 && !r.wo?.x,
});
// oportunidade forte fora dos 8 mercados (pedido do usuário em 13/11): qualquer outro mercado da 99play quando o
// Modelo BH vê muito valor. Também entra no papel, para medir se esse corte dá lucro.
const GOOD = r => r.gr === 'A+' || r.gr === 'A';
STRATEGIES.push({
  id: 'oport-forte', name: 'Oportunidade forte', markets: ['PTS', 'REB', 'AST', 'PRA', 'PR', 'PA', 'STL', 'BLK', 'SB', 'TOV', 'PF'], max: 6, off: true,
  descr: 'Fora dos 8 mercados monitorados: entradas com linha e odd da 99play, EV de 10% ou mais, nota A ou A+, jogador de rotação (24+ min), chance do modelo entre 55% e 85%, sem trava de desfalque, ordem pela Nota BH.',
  test: r => !!(r.c9 && r.d) && !OFF_MK.has(r.m) && !MK_EST.includes(r.m) && GOOD(r) && edgeOf(r) >= .10 && rot(r) && r.p >= .55 && r.p <= .85 && !woLock(r),
});
// top 10 forte (pedido do usuário em 13/11): entrada que está no Top 10 tentativas ou no Top 10 reb+ast do bot, com
// linha e odd da 99play, EV de 8% ou mais e nota A/A+. Pega as boas que surgem depois que o teto de 5 do mercado já
// encheu. O ranking é o mesmo das listas do bot (topEligible, ordem pela Nota BH, um mercado por jogador).
export const TOP_GROUPS = [['3PA', 'FTA', '2PA', '2PM'], ['RA']];
export function strategyCtx(rows) {
  const cov = c99Games(rows), top = new Set();
  for (const g of TOP_GROUPS) {
    const seen = new Set(); let k = 0;
    for (const r of rows.filter(r => topEligible(r, g, cov)).sort((a, b) => (b.sc ?? 0) - (a.sc ?? 0))) {
      if (seen.has(r.id)) continue; seen.add(r.id); top.add(`${r.id}|${r.m}|${r.s}`); if (++k >= 10) break;
    }
  }
  return { top };
}
STRATEGIES.push({
  id: 'top10-forte', name: 'Top 10 forte', markets: TOP_GROUPS.flat(), max: 6, off: true,
  descr: 'Entradas do Top 10 tentativas ou do Top 10 reb+ast do bot com linha e odd da 99play, EV de 8% ou mais e nota A ou A+ (as boas que surgem depois que o teto do mercado encheu), ordem pela Nota BH.',
  test: (r, ctx) => !!(r.c9 && r.d) && !!ctx?.top?.has(`${r.id}|${r.m}|${r.s}`) && GOOD(r) && edgeOf(r) >= .08,
});
// tendência (pedido do usuário em 14/11): sequência + matchup + defesa + odd da 99play, sem a chance do modelo.
// Os dois lados valem; uma entrada por jogador (a de melhor sequência). Teste no papel lado a lado com o Modelo BH.
const rt = h => h?.[1] ? h[0] / h[1] : 0;
STRATEGIES.push({
  id: 'tendencia', name: 'Tendência', markets: ['PTS', 'REB', 'AST', '3PM', 'PRA', 'PR', 'PA', 'RA', 'FGM', '2PM', '2PA', '3PA', 'FTM', 'FTA', 'STL', 'BLK', 'SB', 'TOV', 'PF'], max: 10, one: true,
  descr: 'Sem o modelo: 7+ acertos nos últimos 10 e 4+ nos últimos 5, 50%+ contra o adversário (ou sem jogo contra ele), defesa adversária entre as 12 que mais cedem (over) ou menos cedem (under), odd da 99play entre 1,60 e 2,30, jogador de rotação (24+ min). Uma por jogador, ordem pela sequência.',
  test: r => !OFF_MK.has(r.m) && trendOK(r),
  sort: (a, b) => (rt(b.l10) - rt(a.l10)) || (rt(b.l5) - rt(a.l5)) || (rt(b.l20) - rt(a.l20)) || ((b.d ?? 0) - (a.d ?? 0)),
});

// Foco (29/11, pedido do dono: voltar aos trilhos): sequência + matchup (a regra da Tendência) com EV positivo pelo
// preço justo de fora (Kalshi na linha; sem ela, as casas dos EUA com 2+ casas na linha, desde 05/12; senão a Novig), na odd da 99play. O EV do Modelo BH não entra: na Tendência
// as entradas com EV+ pelo modelo fizeram −18,9% (47) e as com EV ≤ 0, +6,8% (75). Uma por jogador, ordem pelo EV justo.
// mercados com preço justo de fora (Kalshi: pts, reb, ast, 3pm; Novig: pts, pra, reb+ast)
export const FOCO = { evMin: 0, mk: ['PTS', 'REB', 'AST', '3PM', 'PRA', 'RA'] };
STRATEGIES.push({
  id: 'foco', name: 'Foco', markets: FOCO.mk, max: 10, one: true,
  descr: 'Sequência + matchup + EV positivo: a regra da Tendência (7+ nos últimos 10, 4+ nos últimos 5, 50%+ contra o adversário, defesa a favor, odd da 99play entre 1,60 e 2,30, 24+ min) e EV acima de zero pelo preço justo da Kalshi (sem ela, das casas dos EUA: FanDuel, DraftKings, Pinnacle e Novig, 2+ casas na linha; senão da Novig) na odd da 99play. Uma por jogador, ordem pelo EV justo.',
  test: r => !OFF_MK.has(r.m) && focoOK(r),
  sort: (a, b) => (b.ez - a.ez) || (rt(b.l10) - rt(a.l10)),
});

// Foco · fila (30/11, pedido do dono: "tudo que pingar no Foco, corrige e planilha"): toda linha que aparece no Foco
// (sequência + matchup = r.tr, a mesma lista do foco.json), com ou sem preço justo. Só no papel: sem alerta, sem teto por
// jogador (cada mercado conta), odd da 99play. A liquidação e o CLV são os de sempre; a planilha do Foco lê daqui.
STRATEGIES.push({
  id: 'foco-fila', name: 'Foco · tudo (monitor)', markets: ['PTS', 'REB', 'AST', '3PM', 'PRA', 'PR', 'PA', 'RA', 'FGM', '2PM', '2PA', '3PA', 'FTM', 'FTA', 'STL', 'BLK', 'SB', 'TOV', 'PF'], max: 80, quiet: true,
  descr: 'Monitor do Foco: toda linha com sequência + matchup (regra da Tendência) que aparece no Foco, com ou sem EV pelo preço justo (Kalshi/EUA/Novig). Só no papel, sem alerta, uma entrada por jogador e mercado, odd da 99play.',
  test: r => !!r.tr,
  sort: (a, b) => ((b.fc ? 1 : 0) - (a.fc ? 1 : 0)) || ((b.ez ?? -9) - (a.ez ?? -9)) || (rt(b.l10) - rt(a.l10)),
});

// Golazo × 99play (29/11, pedido do dono): EV positivo na odd da 99play pelo preço justo da exchange Golazo (os dois lados
// na mesma linha, spread até 8%). Só no papel, medido pelo fechamento (CLV) da 99play. Uma por jogador, ordem pelo EV.
STRATEGIES.push({
  id: 'golazo-valor', name: 'Golazo × 99play', markets: ['PTS', 'REB', 'AST', '3PM', 'STL', 'BLK', 'PRA'], max: 10, one: true, src: 'gz',
  descr: 'Linhas em que a 99play paga mais do que o preço justo da Golazo (exchange, sem margem, os dois lados na mesma linha): EV de 3% ou mais, chance pela Golazo entre 30% e 75%, odd da 99play entre 1,50 e 3,00. Uma por jogador.',
  test: r => r.eg >= .03 && r.pg >= .3 && r.pg <= .75 && r.o9 >= 1.5 && r.o9 <= 3,
  sort: (a, b) => b.eg - a.eg,
});

// Golazo × Kalshi (29/11, pedido do dono): só no dia SEM coleta da 99play. A odd da Golazo contra o preço justo de fora
// (Kalshi na linha; sem ela, a Novig até 1 ponto): EV de 3%+, chance 30–75%, odd 1,50–3,00. Alerta sem o corte de EV do
// modelo (a regra já é a seleção). Uma por jogador, ordem pelo EV. Sem CLV da 99play (a casa é a Golazo).
STRATEGIES.push({
  id: 'golazo-kalshi', name: 'Golazo × Kalshi (sem 99play)', markets: ['PTS', 'REB', 'AST', '3PM', 'STL', 'BLK', 'PRA'], max: 10, one: true, src: 'gk',
  descr: 'Só quando a 99play não tem coleta no dia: linhas em que a Golazo paga mais do que o preço justo da Kalshi (ou da Novig, até 1 ponto da linha): EV de 3% ou mais, chance pelo preço justo entre 30% e 75%, odd da Golazo entre 1,50 e 3,00. Uma por jogador.',
  test: r => r.ek >= .03 && r.pf >= .3 && r.pf <= .75 && r.og >= 1.5 && r.og <= 3,
  sort: (a, b) => b.ek - a.ek,
});

// Método Minutos (pedido do usuário em 18/11, para acompanhar de perto): minutos previstos hoje 4+ acima da média dos
// últimos 10 (titular fora) → over; 4+ abaixo → under. Uma por jogador (PRA, senão PTS, PR, PA, REB, RA, AST), odd da
// 99play entre 1,50 e 3,50, sem teto por dia. Não usa a chance do modelo (o sinal é a notícia de minutos).
STRATEGIES.push({
  // 26/11: arquivado. 183 entradas, 42% de acerto, −45,9u (o over fez −41,6u): a casa já ajusta a linha pelo desfalque.
  id: 'minutos', name: 'Método Minutos', markets: MIN_MK, max: 40, one: true, off: true,
  descr: 'Minutos previstos hoje 4+ acima da média dos últimos 10 jogos (titular do time fora) → mais de; 4+ abaixo (ele mesmo em dúvida ou voltando) → menos de. Uma por jogador em pts+reb+ast (ou pontos, pts+reb, pts+ast, rebotes, reb+ast, assistências), linha e odd da 99play entre 1,50 e 3,50, sem limite por dia.',
  test: r => !!(r.mi && r.c9 && r.d >= 1.5 && r.d <= 3.5 && MIN_MK.includes(r.m)),
  sort: (a, b) => (MIN_MK.indexOf(a.m) - MIN_MK.indexOf(b.m)) || (Math.abs(b.mi) - Math.abs(a.mi)),
});

// Modelo v2, todos os mercados (pedido do usuário em 18/11): monitorar no papel TODOS os mercados do bot com a regra
// nova, ao lado das 8 do Modelo por mercado (que ficam como estão, para comparar). Regra: EV de 3%+ na odd da 99play,
// SEM piso de chance (o piso de 55% escolhia o lado de odd baixa: backtest 13–17/11, ROI −13,7% contra −9,1%),
// odd 1,50–3,50, jogador de rotação (24+ min, sem dúvida), 5 por mercado por dia, ordem pelo EV. Só papel, sem alerta
// (quiet) e sem card. Uma semana (~35 por mercado) mostra tendência, não decide: mercado só vira aposta com 150+
// entradas, ROI > 0 e CLV > 0.
const V2 = [['PTS', 'Pontos'], ['REB', 'Rebotes'], ['AST', 'Assistências'], ['3PM', 'Bolas de 3'], ['PRA', 'Pts+Reb+Ast'], ['PR', 'Pts+Reb'],
  ['PA', 'Pts+Ast'], ['RA', 'Reb+Ast'], ['FGM', 'Arr. convertidos'], ['2PM', 'De 2 convertidos'], ['2PA', 'Tentativas de 2'], ['3PA', 'Tentativas de 3'],
  ['FTM', 'LL convertidos'], ['FTA', 'LL tentados'], ['STL', 'Roubos'], ['BLK', 'Tocos'], ['SB', 'Roubos+Tocos'], ['TOV', 'Erros'], ['PF', 'Faltas']];
// 26/11: os mercados do v2 que deram prejuízo no papel e na auditoria ficam arquivados (off); seguem os que deram
// lucro ou empate (reb+ast, tentativas de 2, LL convertidos, LL tentados, roubos, tocos, roubos+tocos, faltas, pts+reb).
const V2_OFF = new Set(['PTS', 'REB', 'AST', '3PM', 'PRA', 'PA', 'FGM', '2PM', '3PA', 'TOV']);
for (const [mk, nm] of V2) STRATEGIES.push({
  id: 'v2-' + mk.toLowerCase(), name: 'v2 · ' + nm, markets: [mk], max: 5, quiet: true, ...(V2_OFF.has(mk) ? { off: true } : {}),
  descr: `Modelo v2 em ${nm.toLowerCase()}: as 5 entradas de maior valor do dia (EV de 3% ou mais na odd da 99play, sem piso de chance), odd entre 1,50 e 3,50, jogador de rotação (24+ min, sem dúvida). Só papel, sem alerta.`,
  test: r => !!(r.c9 && r.d >= 1.5 && r.d <= 3.5) && r.m === mk && !OFF_MK.has(r.m) && rot(r) && edgeOf(r) >= .03,
  sort: (a, b) => (edgeOf(b) ?? -1) - (edgeOf(a) ?? -1),
});

// Núcleo under (26/11, revisão dos números): o único sinal que apareceu nos três cortes (papel, listas do app e a
// auditoria de 25 mil linhas) foi o under nos mercados de contagem baixa. A maioria dos jogos fica abaixo da média e
// poucos explodem; a casa põe a linha perto da média e o under passa mais. Auditoria 13–25/11 com esta regra: 90
// entradas, 75,6% de acerto, ROI +18,6% (sem teto: 258, +8,8%, positivo nas duas metades do período).
// Regra: menos de em LL tentados, faltas, roubos+tocos e tocos, linha 1,5 a 2,5, odd da 99play, chance do modelo
// entre 55% e 70%, EV > 0, jogador de rotação (24+ min, sem dúvida), sem colega importante fora hoje (entrada com
// desfalque no papel: −15% de ROI). Uma por jogador, ordem pela chance, até 8 por dia. Alerta sem o corte de EV.
export const NUCLEO_MK = ['FTA', 'PF', 'SB', 'BLK'];
STRATEGIES.push({
  id: 'nucleo-under', name: 'Núcleo under', markets: NUCLEO_MK, max: 8, one: true,
  descr: 'Menos de em LL tentados, faltas, roubos+tocos e tocos, linha de 1,5 a 2,5, com linha e odd da 99play: chance do modelo entre 55% e 70%, EV acima de zero, jogador de rotação (24+ min, sem dúvida), sem colega importante fora hoje. Uma por jogador, ordem pela chance, até 8 por dia.',
  test: r => !!(r.c9 && r.d) && r.s === 'u' && NUCLEO_MK.includes(r.m) && r.l >= 1.5 && r.l <= 2.5 && r.p >= .55 && r.p <= .70
    && (edgeOf(r) ?? -1) > 0 && rot(r) && !r.wo?.x && !woLock(r),
  sort: (a, b) => (b.p - a.p) || ((edgeOf(b) ?? -1) - (edgeOf(a) ?? -1)),
});

// 17/11: o usuário parou de acompanhar Under de reserva, Oportunidade forte e Top 10 forte (off: true). A regra fica
// aqui (e o histórico no banco, com status 'arquivada') para poder voltar; não geram mais entradas nem alertas.
/* entradas do dia por estratégia (uma por jogador e mercado; ordem: Nota BH, depois valor esperado) */
export function pickStrategies(bot, games = []) {
  const tip = Object.fromEntries((games || []).map(g => [g.id, g.timeUTC || g.utc || null]));
  const out = [], ctx = strategyCtx(bot.rows);
  for (const S of STRATEGIES.filter(S => !S.off)) {
    const rows = (S.src === 'gz' ? (bot.gz || []).map(x => ({ ...x, d: x.o9, b: '99play', p: x.pg, e: x.eg })) : S.src === 'gk' ? (bot.gk || []).map(x => ({ ...x, d: x.og, b: 'Golazo', p: x.pf, e: x.ek })) : S.id === 'tendencia' || S.id === 'foco' || S.id === 'foco-fila' ? [...bot.rows, ...(bot.trend || [])] : S.id === 'minutos' ? [...bot.rows, ...(bot.trend || []), ...(bot.mins || [])] : bot.rows).filter(r => { try { return S.test(r, ctx); } catch { return false; } })
      .sort(S.sort || ((a, b) => ((b.sc ?? b.nt ?? 0) - (a.sc ?? a.nt ?? 0)) || ((edgeOf(b) ?? -1) - (edgeOf(a) ?? -1))));
    const seen = new Set(); let k = 0;
    for (const r of rows) {
      const key = S.one ? r.id : r.id + '|' + r.m; if (seen.has(key)) continue; seen.add(key);
      // Foco: odd da 99play, chance e EV pelo preço justo (o que o método viu)
      const fz = S.id === 'foco' || S.id === 'foco-fila', gzs = S.src === 'gz', gks = S.src === 'gk';
      out.push({ strategy_id: S.id, pid: r.id, name: r.n, team: r.t, opp: r.o, mk: r.m, side: r.s, line: r.l, odd: fz ? (r.o9 ?? r.d ?? null) : r.d ?? null,
        odd_src: gks ? 'Golazo' : fz || gzs ? '99play' : r.d ? (r.k ? 'Kalshi' : (r.b || 'casa')) : 'estimada', p: fz ? (r.pz ?? null) : r.p,
        edge: fz ? (r.ez ?? null) : gzs ? r.eg : gks ? r.ek : edgeOf(r) == null ? null : Math.round(edgeOf(r) * 1e4) / 1e4,
        nota: r.nt ?? null, tip_utc: tip[r.g] || null, sq: r.sq?.length ? r.sq.slice(0, 10) : null, ...(r.t9 ? { t9: r.t9 } : {}) });
      if (++k >= S.max) break;
    }
  }
  return { date: bot.date, gen: bot.gen, strategies: STRATEGIES.filter(S => !S.off).map(({ test, ...s }) => s), picks: out };
}
