// Dados prontos para o bot do Telegram (public/data/bot.json).
// O modelo roda aqui, na coleta; o bot só filtra e formata, então responde rápido.
import { euaAt, bestAt, BOOK_NAME } from '../public/eua.js';
import { buildProps, evaluate, bestPrice, GRADE_ORDER, bhScore, reasons, inOddRange, L, POSLB, OFF_MK, lavada, devig, impliedMu, makeDist, overProb } from '../public/engine.js';
import { STRATEGIES, strategyCtx, MIN_MK, FOCO } from './strategies.js';
import { golazoAt } from './golazo.js';
import { kalshiAt, norm as kNorm, ALV } from '../scripts/alavanca.mjs';

const POS_PT = { G: 'armadores', F: 'alas', C: 'pivôs' };
const STAT_PT = { pts: 'pontos', reb: 'rebotes', ast: 'assistências', tpm: 'bolas de 3', stl: 'roubos', blk: 'tocos', tov: 'erros', fgm: 'arremessos convertidos', fga: 'arremessos tentados', fta: 'lances livres tentados', ftm: 'lances livres', tpa: 'bolas de 3 tentadas', twom: 'arremessos de 2', twoa: 'arremessos de 2 tentados', oreb: 'rebotes ofensivos', pf: 'faltas' };
// movimento do mercado desde a abertura a favor (+1) ou contra (−1) do lado
// top 10 do Modelo BH: só jogador de rotação (24+ min) e linhas que as casas costumam abrir
export const TOP_MIN_LINE = { FGA: 7.5, '3PA': 2.5, FTA: 2.5, '2PA': 4.5, '2PM': 2.5, FGM: 3.5, RA: 4.5 };
// cov: jogos com linhas da 99play. Nesses jogos o top só usa linha da 99play (é onde o usuário aposta);
// jogo sem nenhuma linha da 99play ainda usa a linha de referência
// 26/11: mesmos cortes das listas do bot (sem under de reb+ast e de 2 convertidos)
export const topSkip = r => r.s === 'u' && (r.m === 'RA' || r.m === '2PM');
export const topEligible = (r, g, cov = null) => !topSkip(r) && r.mb && g.includes(r.m) && r.st !== 'questionable' && r.p <= .85 && (r.mn ?? 0) >= 24 && r.l >= (TOP_MIN_LINE[r.m] ?? 0) && (r.c9 || !cov?.has(r.g)) && !woLock(r);
export const c99Games = rows => new Set(rows.filter(r => r.c9).map(r => r.g));
// trava de desfalque: com um colega de rotação fora e 5+ jogos reais sem ele, se nesses jogos o lado da entrada
// bateu menos da metade das vezes, a entrada não vai para os tops (pega o under que o histórico sem o colega desmente)
export const woLock = r => !!(r.wo?.x && r.wo.h?.[1] >= 5 && r.wo.h[0] / r.wo.h[1] < .5);
// grupos das listas do bot (mesmos mercados dos comandos)
const CARD_GROUPS = [['PTS'], ['REB'], ['AST'], ['3PM'], ['PRA'], ['PR'], ['PA'], ['RA'], ['2PA', '3PA', 'FTA'], ['FGM', '2PM', 'FTM'], ['STL', 'BLK', 'SB', 'TOV'], ['3PA', 'FTA', '2PA', '2PM', 'FGM']];
const steamOf = (pr, side) => { if (!pr.mkt?.openMu) return 0; const d = (pr.mkt.mu - pr.mkt.openMu) / Math.max(pr.mkt.mu, 1); return Math.abs(d) >= .025 ? Math.sign(side === 'over' ? d : -d) : 0; };

const brTime = iso => iso ? new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : '';
const r3 = x => x == null ? null : Math.round(x * 1000) / 1000;

// Regra de tendência (ideia do usuário em 14/11, estilo GameRead): sequência + matchup + defesa + odd, na linha da 99play.
//   sequência: 7+ acertos nos últimos 10 e 4+ nos últimos 5; matchup: 50%+ contra o adversário (ou sem jogo contra ele);
//   defesa: adversário entre os 12 que mais cedem (over) ou os 12 que menos cedem (under) à posição no mercado;
//   odd da 99play entre 1,60 e 2,30; jogador de rotação (24+ min) e não "em dúvida". Não usa a chance do modelo.
export const trendOK = r => !!(r.c9 && r.d >= 1.6 && r.d <= 2.3) && (r.mn ?? 0) >= 24 && r.st !== 'questionable'
  && r.l10?.[1] >= 10 && r.l10[0] >= 7 && r.l5?.[0] >= 4 && (!r.hh?.[1] || r.hh[0] / r.hh[1] >= .5)
  && !!r.dv?.r && (r.s === 'o' ? r.dv.r >= r.dv.of - 11 : r.dv.r <= 12);
// Método Minutos (pedido do usuário em 18/11): minutos previstos hoje × média dos últimos 10 jogos. Subiu 4+ (quase
// sempre um titular fora) → over; caiu 4+ (ele mesmo em dúvida ou voltando de lesão) → under. Só nos mercados de soma,
// com linha e odd da 99play. Backtest 13–17/11 (uma por jogador, PRA primeiro): 94 entradas, 64,9%, ROI +17,7%.
export function minSig(pr) {
  const b = pr.book?.books?.['99play'];
  if (!b?.o || !b?.u || !MIN_MK.includes(pr.mk)) return null;
  const exp = pr.ctx?.exp ?? 0, m10 = pr.ctx?.m10 ?? 0, dx = exp - m10;
  if (dx >= 4 && exp >= 20 && pr.p.status !== 'questionable') return { side: 'over', dx };
  if (dx <= -4 && m10 >= 20) return { side: 'under', dx };
  return null;
}
// ---------- Foco (29/11, pedido do dono: "sequência boa, matchup bom e EV positivo ao nosso lado") ----------
// Sequência + matchup = a regra da Tendência (trendOK). O EV NÃO vem do Modelo BH: na Tendência, as entradas com EV+
// pelo modelo fizeram −18,9% (47) e as com EV ≤ 0, +6,8% (75); o Placar da verdade também mostra a 99play sem margem
// errando menos que o modelo. O EV vem de um preço justo de fora: a Kalshi na linha (kp) e, sem ela, a Novig (bolsa
// sem margem dos EUA), na odd da 99play. Sem preço justo o EV não é medido: a entrada fica "na fila" (só sequência e
// matchup), fora do Foco. Medido pelo fechamento (CLV) como as outras estratégias.
const nvKey = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
/* chance sem margem da Novig numa linha: a mesma linha direto; outra linha (até 1 de distância) pela média implícita */
export function novigAt(list, line, side, d) {
  if (!list?.length) return null;
  const x = list.slice().sort((a, b) => Math.abs(a.line - line) - Math.abs(b.line - line))[0];
  if (Math.abs(x.line - line) > 1) return null;
  const dv = devig(x.o, x.u); if (!dv) return null;
  let pO = dv.pO;
  if (x.line !== line) { if (!d) return null; try { pO = overProb(makeDist(impliedMu(dv.pO, x.line, d), d), line); } catch { return null; } }
  return side === 'o' ? pO : 1 - pO;
}
export const focoOK = r => !!r.tr && r.ez != null && r.ez > FOCO.evMin;
/* foco.json (app): linhas com sequência + matchup do dia; fc = 1 quando o EV pelo preço justo é positivo */
export function focoFile(bot) {
  const L = [...(bot.rows ?? []), ...(bot.trend ?? [])].filter(r => r.tr)
    .map(r => ({ id: r.id, m: r.m, s: r.s, l: r.l, o9: r.o9 ?? r.d ?? null, pz: r.pz ?? null, zs: r.zs ?? null, ez: r.ez ?? null, fc: r.fc ? 1 : 0 }));
  return { date: bot.date, gen: bot.gen, list: L.sort((a, b) => (b.fc - a.fc) || ((b.ez ?? -9) - (a.ez ?? -9))) };
}
// full: todas as linhas (sem cortar nota baixa nem B fraco), para o PDF do dia; o bot.json usa o corte
// kalshi = public/data/kalshi.json do dia (escada da bolsa). Vira kp: chance da Kalshi para o lado da linha (só informação).
// 29/11: a Finta saiu da NBA (pedido do dono: só 99play). Sem fo, sem a lista fin.
// novig = public/data/novig.json do dia (Novig sem margem): fonte do preço justo do Foco.
// golazo = public/data/golazo.json do dia (exchange Golazo, 29/11): preço justo (os dois lados na mesma linha, spread até
// 8%) e comparativo de odd com a 99play (lista gz).
export const GZ_SPREAD = .08;
/* 04/12 (pedido do dono): EV da 99play pelo preço das casas dos EUA, nos DOIS lados de toda linha da 99play que as casas
   também têm (mesma linha, 2+ casas). Lista eu do bot.json (/ev no bot), EV de 3%+, maior primeiro. Só informação. */
/* cobertura das casas dos EUA por mercado: [linhas da 99play com a mesma linha em 2+ casas, linhas da 99play] */
export function euaCobertura(slate, EU) {
  const P = new Map((slate.players ?? []).map(p => [String(p.id), p])), c = {};
  for (const x of slate.lines ?? []) {
    const p = P.get(String(x.pid)); if (!x.books?.['99play'] || !p) continue;
    const k = c[x.mk] ??= [0, 0]; k[1]++; if (euaAt(EU, p.name, x.mk, x.line, 'o')) k[0]++;
  }
  return c;
}
export function euaList(slate, EU, evMin = .03) {
  const P = new Map((slate.players ?? []).map(p => [String(p.id), p])), out = [];
  for (const x of slate.lines ?? []) {
    const b = x.books?.['99play'], p = P.get(String(x.pid)); if (!b || !p) continue;
    const g = (slate.games ?? []).find(g => g.home === p.team || g.away === p.team); if (!g || !(Date.parse(g.timeUTC) > Date.now())) continue;
    for (const s of ['o', 'u']) {
      const o9 = s === 'o' ? b.o : b.u; if (!(o9 > 1)) continue;
      const f = euaAt(EU, p.name, x.mk, x.line, s); if (!f) continue;
      const ee = r3(f.p * o9 - 1); if (ee < evMin || ee > .35) continue;
      const bk = bestAt(EU, p.name, x.mk, x.line, s)[0];
      out.push({ id: p.id, n: p.name, t: p.team, o: p.team === g.home ? g.away : g.home, g: g.id, h: brTime(g.timeUTC), m: x.mk, s, l: x.line, o9, pe: f.p, ne: f.n, ee, at: f.at ?? null, st: p.status ?? 'ok', ...(bk ? { bk: [BOOK_NAME[bk[0]] ?? bk[0], bk[1]] } : {}) });
    }
  }
  return out.sort((a, b) => b.ee - a.ee).slice(0, 150);
}
export function buildBotData(slate, { w = .4, full = false, kalshi = null, novig = null, golazo = null, eua = null } = {}) {
  const EU = eua?.l && (!eua.date || eua.date === slate.meta?.date) ? eua : null;
  const GZ = new Map(); if (golazo?.date === slate.meta?.date) for (const l of golazo.lines ?? []) { const k = nvKey(l.name) + '|' + l.mk; (GZ.get(k) ?? GZ.set(k, []).get(k)).push(l); }
  const gz = [], gk = [];
  const NV = new Map(); if (novig?.date === slate.meta?.date) for (const l of novig.lines ?? []) { const k = nvKey(l.name) + '|' + l.mk; (NV.get(k) ?? NV.set(k, []).get(k)).push(l); }
  const kFresh = kalshi?.list?.length && kalshi.date === slate.meta?.date
    && !(kalshi.gen && slate.meta?.generatedAt && Math.abs(Date.parse(slate.meta.generatedAt) - Date.parse(kalshi.gen)) / 36e5 >= 3);
  const KAL = kFresh ? new Map(kalshi.list.map(k => [kNorm(k.name) + '|' + k.mk, k])) : null;
  // lv = chance de o jogo terminar com 20+ de diferença (handicap da casa, desvio de 13): só informação para as props
  const games = slate.games.map(g => ({ id: g.id, a: g.away, h: g.home, t: brTime(g.timeUTC), utc: g.timeUTC, sp: g.spread ?? null, to: g.total ?? null,
    lv: g.spread == null ? null : lavada(g.spread).p20 }));
  const gById = Object.fromEntries(slate.games.map(g => [g.id, g]));
  const rows = [], trend = [], mins = [];
  const props = buildProps(slate, { calib: true });
  // 29/11 (pedido do dono): sem coleta da 99play no dia, a Golazo não fica parada: a odd dela é comparada com o preço
  // justo de fora (Kalshi na linha; sem ela, a Novig até 1 ponto) e o que tiver valor vira entrada (lista gk)
  const sem99 = !props.some(pr => pr.book?.books?.['99play']);
  for (const pr of props) {
    if (pr.p.status === 'out' || pr.p.status === 'doubtful' || OFF_MK.has(pr.mk)) continue;
    const e = evaluate(pr, null, { w });
    const mi = minSig(pr);
    // comparativo Golazo × 99play (29/11), nos dois lados da linha da 99play:
    //   eg = EV da odd da 99play pelo preço justo da Golazo; mais = a Golazo paga mais que a 99play;
    //   ek = EV da odd da Golazo pelo preço justo de fora (Kalshi; senão Novig)
    const gzl = GZ.get(nvKey(pr.p.name) + '|' + pr.mk), b9x = pr.book?.books?.['99play'];
    if (gzl && b9x && pr.line != null) for (const sd of ['o', 'u']) {
      const G = golazoAt(gzl, pr.line, sd), o9x = sd === 'o' ? b9x.o : b9x.u; if (!G || !(o9x > 1)) continue;
      const it = { id: pr.p.id, n: pr.p.name, t: pr.p.team, o: pr.opp, g: pr.game?.id, m: pr.mk, s: sd, l: pr.line, o9: o9x, og: G.odd, lq: G.liq ?? null };
      if (G.p != null && G.spread <= GZ_SPREAD) { it.pg = r3(G.p); it.eg = r3(G.p * o9x - 1); }
      if (G.odd > o9x) it.mais = 1;
      const kx = KAL && ALV.mk.includes(pr.mk) ? KAL.get(kNorm(pr.p.name) + '|' + pr.mk) : null, kax = kx ? kalshiAt(kx, pr.line, pr.mk) : null;
      const pf = kax ? (sd === 'o' ? kax.p : 1 - kax.p) : novigAt(NV.get(nvKey(pr.p.name) + '|' + pr.mk), pr.line, sd, pr.d);
      if (pf != null && G.odd) { it.pf = r3(pf); it.ek = r3(pf * G.odd - 1); it.fs = kax ? 'K' : 'N'; }
      // 05/12 (pedido do dono): as casas dos EUA também como régua da Golazo: pe = chance justa EUA, eu = EV da odd da Golazo
      const ex = EU ? euaAt(EU, pr.p.name, pr.mk, pr.line, sd) : null;
      if (ex && G.odd) { it.pe = ex.p; it.ne = ex.n; it.eu = r3(ex.p * G.odd - 1); it.e9 = r3(ex.p * o9x - 1); }
      if (it.eg >= .03 || it.mais || it.ek >= .03 || it.eu >= .03) gz.push(it);
    }
    // sem 99play: cada linha da Golazo contra a Kalshi (ou a Novig), com a sequência dos últimos 10 para o alerta
    if (gzl && sem99) for (const gl of gzl) for (const sd of ['o', 'u']) {
      const og = sd === 'o' ? gl.o : gl.u; if (!(og > 1) || gl.line == null) continue;
      const kx = KAL && ALV.mk.includes(pr.mk) ? KAL.get(kNorm(pr.p.name) + '|' + pr.mk) : null, kax = kx ? kalshiAt(kx, gl.line, pr.mk) : null;
      const pf = kax ? (sd === 'o' ? kax.p : 1 - kax.p) : novigAt(NV.get(nvKey(pr.p.name) + '|' + pr.mk), gl.line, sd, pr.d);
      if (pf == null) continue;
      const ek = pf * og - 1; if (ek < .03) continue;
      gk.push({ id: pr.p.id, n: pr.p.name, t: pr.p.team, o: pr.opp, g: pr.game?.id, m: pr.mk, s: sd, l: gl.line, og, lq: (sd === 'o' ? gl.lo : gl.lu) ?? null,
        pf: r3(pf), fs: kax ? 'K' : 'N', ek: r3(ek), sq: pr.vals.slice(0, 10), ...(() => { const ex = EU ? euaAt(EU, pr.p.name, pr.mk, gl.line, sd) : null; return ex ? { pe: ex.p, ne: ex.n, eu: r3(ex.p * og - 1) } : {}; })() });
    }
    for (const side of [e.best, e.best === 'over' ? 'under' : 'over']) {
    const s = e[side], isBest = side === e.best, miHere = !!mi && mi.side === side;
    // regra de tendência (sequência + matchup + defesa + odd): pode puxar o outro lado ou um lado de nota baixa.
    // pré-checagem barata da sequência antes de montar a linha
    const seqOk = s.hits?.L10?.[1] >= 10 && s.hits.L10[0] >= 7 && s.hits?.L5?.[0] >= 4;
    if (!isBest && (full || !seqOk) && !miHere) continue;
    const gradeOk = full || GRADE_ORDER[s.grade] >= 2;
    if (!gradeOk && !seqOk && !miHere) continue;
    // odd: casa de verdade primeiro; Kalshi só se não houver casa
    let odd = null, book = null, kal = false;
    if (pr.book?.books) {
      const real = Object.fromEntries(Object.entries(pr.book.books).filter(([b]) => b !== 'Kalshi'));
      const bp = bestPrice(real, s.side) || bestPrice(pr.book.books, s.side);
      if (bp) { odd = bp.odd; book = bp.book; kal = bp.book === 'Kalshi'; }
    }
    const ev = odd ? s.p * odd - 1 : null;
    const g = gById[pr.game.id];
    const opp = pr.p.team === g.home ? g.away : g.home;
    // Nota BH 0–100 (mesma do app), calculada com a odd escolhida acima
    const sv = { ...s, odd, ev };
    const nt = bhScore(pr, { ...e, [s.side]: sv }, s.side, { steam: steamOf(pr, s.side) });
    const rk = pr.rank?.rank ? { r: pr.rank.rank, of: pr.rank.of, ps: POS_PT[pr.p.pos] || '', k: STAT_PT[pr.rank.k] || pr.rank.k } : null;
    const h10 = s.hits?.L10?.[1] ? s.hits.L10[0] / s.hits.L10[1] : 0;
    const row = { id: pr.p.id, n: pr.p.name, t: pr.p.team, o: opp, home: pr.p.team === g.home, g: pr.game.id, h: brTime(g.timeUTC), m: pr.mk, s: s.side === 'over' ? 'o' : 'u', l: e.line,
      p: r3(s.p), q: r3(s.pMkt), d: odd, b: book, k: kal ? 1 : 0, e: r3(ev), gr: s.grade, l10: s.hits?.L10 || null, l20: s.hits?.L20 || null,
      ss: s.hits?.CUR?.[1] ? s.hits.CUR : null, hh: s.hits?.H2H?.[1] ? s.hits.H2H : null, dv: rk, pj: r3(e.muF), mb: pr.model ? 1 : 0, mn: Math.round((pr.ctx.m5 + pr.ctx.m20) / 2), xm: Math.round(pr.ctx.exp), mp: s.hits?.MP?.[1] >= 3 ? s.hits.MP : null,
      st: pr.p.status, rl: pr.ctx.role || null, nt, sc: nt + h10 / 10,
      // linha da 99play (c9) e a linha de referência (mediana dos últimos 15) para comparar
      c9: pr.book?.books?.['99play'] ? 1 : 0, ...(pr.book?.books?.['99play']?.at ? { t9: pr.book.books['99play'].at } : {}), rf: pr.refLine,
      // sequência dos últimos 10 jogos no mercado (mais recente primeiro), para mostrar e copiar
      sq: pr.vals.slice(0, 10),
      // L5, sequência atual, vantagem (projeção − linha a favor do lado), temporada passada e "sem o colega"
      l5: s.hits?.L5?.[1] ? s.hits.L5 : null, sk: s.streak || 0, ed: Math.round(s.gap * 10) / 10, tp: s.hits?.PS?.[1] ? s.hits.PS : null,
      wo: pr.ctx.wo && s.hits?.WO?.[1] >= 2 ? { q: pr.ctx.wo.q.name, h: s.hits.WO, a: Math.round(pr.woVals.reduce((a, x) => a + x, 0) / pr.woVals.length * 10) / 10, x: pr.ctx.wo.active ? 1 : 0 } : null, _r: () => reasons(pr, { ...e, [s.side]: sv }, s.side, { max: 3 }),
      _v: () => ({ ps: POSLB[pr.p.pos] || '', ...(pr.p.num ? { nu: pr.p.num } : {}), v10: pr.vals.slice(0, 10).map((v, i) => [v, pr.ctx.logs[i][L.opp]]) }) };
    const kk = KAL && ALV.mk.includes(pr.mk) ? KAL.get(kNorm(pr.p.name) + '|' + pr.mk) : null, ka = kk ? kalshiAt(kk, e.line, pr.mk) : null;
    if (ka) row.kp = r3(row.s === 'o' ? ka.p : 1 - ka.p);
    // acerto por nível da defesa adversária nesta temporada: [fracas, parecidas com a de hoje, fortes], cada um [acertos, jogos]
    if (s.hits?.DF && (s.hits.DF[1] || s.hits.DP[1] || s.hits.DT[1])) row.dn = [s.hits.DF, s.hits.DP, s.hits.DT];
    const tr = trendOK(row); if (tr) row.tr = 1;
    // Foco: odd da 99play no lado (o9) e o EV pelo preço justo (Kalshi, senão casas dos EUA, senão Novig): pz = chance, zs = fonte, ez = EV.
    // 29/11: a Golazo NÃO é juiz do Foco até a auditoria provar que ela erra pouco (teste em ~13/12); aqui só mostra a odd dela
    const b9 = pr.book?.books?.['99play'], o9 = b9 ? (row.s === 'o' ? b9.o : b9.u) : null;
    if (o9 > 1) row.o9 = o9;
    // 04/12 (pedido do dono): preço justo das casas dos EUA (FanDuel, DraftKings, Pinnacle, Novig; public/eua.js) na linha
    // da 99play: pe = chance do lado, ne = casas, ee = EV na odd da 99play. Desde 05/12 é o 2º juiz do Foco (Kalshi → EUA → Novig)
    if (EU && o9 > 1) { const x = euaAt(EU, pr.p.name, pr.mk, e.line, row.s); if (x) { row.pe = x.p; row.ne = x.n; row.ee = r3(x.p * o9 - 1); } }
    // Golazo na linha da 99play: og = melhor odd do lado, gq = dinheiro nela, pg = chance sem margem (spread até 8%)
    const Gr = gzl && o9 > 1 ? golazoAt(gzl, e.line, row.s) : null;
    if (Gr?.odd) { row.og = Gr.odd; if (Gr.liq != null) row.gq = Gr.liq; }
    if (Gr?.p != null && Gr.spread <= GZ_SPREAD) row.pg = r3(Gr.p);
    if (tr && o9 > 1 && FOCO.mk.includes(pr.mk)) {
      // 05/12 (sim do dono): Kalshi → casas dos EUA (média sem margem, 2+ casas na linha da 99play; zs 'E') → Novig
      let pz = row.kp ?? null, zs = pz != null ? 'K' : null;
      if (pz == null && row.pe != null && row.ne >= 2) { pz = row.pe; zs = 'E'; }
      if (pz == null) { pz = novigAt(NV.get(nvKey(pr.p.name) + '|' + pr.mk), e.line, row.s, pr.d); if (pz != null) zs = 'N'; }
      if (pz != null) { row.pz = r3(pz); row.zs = zs; row.ez = r3(pz * o9 - 1); if (focoOK(row)) row.fc = 1; }
    }
    if (miHere) row.mi = Math.round(mi.dx * 10) / 10; // Método Minutos: diferença de minutos (previstos − média L10)
    // o lado que o modelo não escolheu (ou de nota baixa) fica numa lista à parte (só a estratégia Tendência usa; listas e alertas não mudam)
    if (isBest && gradeOk) rows.push(row);
    else if (tr || row.mi) { delete row._v; const R = row._r(); delete row._r; row.wy = R.pro; row.wn = R.con; row.sc = Math.round(row.sc * 1000) / 1000; (tr ? trend : mins).push(row); }
    }
  }
  // ordem: Nota BH, desempate pelo acerto nos últimos 10
  rows.sort((a, b) => b.sc - a.sc);
  // "por que sim / por que não": só nas linhas que aparecem nas listas (A/A+ e as 25 melhores de cada mercado), para o arquivo não crescer
  const perMk = {}, keep = [];
  for (const r of rows) {
    perMk[r.m] = (perMk[r.m] || 0) + 1;
    if (r.tr || GRADE_ORDER[r.gr] >= 3 || perMk[r.m] <= 25) { const R = r._r(); r.wy = R.pro; r.wn = R.con; }
    delete r._r;
    r.sc = Math.round(r.sc * 1000) / 1000;
    // B fraco (nota < 40) fora das 25 melhores do mercado não aparece em nenhuma lista
    if (full || r.tr || GRADE_ORDER[r.gr] >= 3 || r.nt >= 40 || perMk[r.m] <= 25) keep.push(r);
  }
  rows.length = 0; rows.push(...keep);
  // cards em imagem (o publicar renderiza): as entradas que as listas do bot mostram por padrão
  const key = r => `${r.id}-${r.m}-${r.s}`, sel = new Set();
  const inR = r => inOddRange(r.d ?? (r.p > 0 ? 1 / r.p : 99));
  const take = (arr, n, one = true) => { const seen = new Set(); let k = 0; for (const r of arr) { if (one && seen.has(r.id)) continue; seen.add(r.id); sel.add(key(r)); if (++k >= n) break; } };
  const R = rows.filter(inR);
  take(R, 20);
  for (const g of CARD_GROUPS) take(R.filter(r => g.includes(r.m)), 10, g.length === 1);
  take(R.filter(r => r.p >= .65 && GRADE_ORDER[r.gr] >= 3).sort((a, b) => b.p - a.p), 10);
  // top 10 do Modelo BH (sem faixa de odd: são linhas de referência, sem odd de casa)
  const cov = c99Games(rows);
  for (const g of [['3PA', 'FTA', '2PA', '2PM'], ['RA']]) take(rows.filter(r => topEligible(r, g, cov)).sort((a, b) => b.sc - a.sc), 10);
  for (const g of games) take(R.filter(r => r.g === g.id), 8);
  // todas as entradas das estratégias (o alerta do bot manda o card de cada uma)
  const sctx = strategyCtx(rows);
  for (const S of STRATEGIES.filter(S => !S.quiet)) take(rows.filter(r => { try { return S.test(r, sctx); } catch { return false; } }).sort(S.sort || ((a, b) => (b.sc ?? 0) - (a.sc ?? 0))), Math.min(S.max, 10) + 4, false);
  for (const r of rows) { if (sel.has(key(r))) Object.assign(r, { cd: 1 }, r._v()); delete r._v; }
  const injuries = slate.players.filter(p => p.status !== 'ok').map(p => ({ n: p.name, t: p.team, st: p.status, no: p.note || '' }));
  // Modelo BH por jogador (para o /modelo do bot): média e dispersão de cada estatística + últimos 10 jogos e média na temporada
  const mdl = {};
  if (slate.model?.players && slate.model.date === slate.meta.date) {
    const gameOf = {}; for (const g of slate.games) { gameOf[g.home] = g; gameOf[g.away] = g; }
    const ST = { pts: x => x[L.pts], reb: x => x[L.reb], ast: x => x[L.ast], fgm: x => x[L.fgm], fga: x => x[L.fga], tpm: x => x[L.tpm], tpa: x => x[L.tpa], ftm: x => x[L.ftm], fta: x => x[L.fta], twoa: x => x[L.fga] - x[L.tpa], twom: x => x[L.fgm] - x[L.tpm], stl: x => x[L.stl], blk: x => x[L.blk], tov: x => x[L.tov] };
    for (const p of slate.players) {
      const M = slate.model.players[p.id], g = gameOf[p.team]; if (!M || !g || p.status === 'out') continue;
      const logs = p.logs || [], cur = logs.filter(x => x[L.cur]);
      const st = {};
      for (const k in M) { if (!ST[k]) continue; const v = logs.slice(0, 10).map(ST[k]); st[k] = [M[k][0], M[k][1], v, cur.length ? r3(cur.reduce((a, x) => a + ST[k](x), 0) / cur.length) : null]; }
      mdl[p.id] = { n: p.name, t: p.team, o: g.home === p.team ? g.away : g.home, home: g.home === p.team, h: brTime(g.timeUTC), g: g.id, st: p.status, gp: cur.length, s: st,
        h2h: logs.filter(x => x[L.opp] === (g.home === p.team ? g.away : g.home)).slice(0, 10).map(x => Object.fromEntries(Object.keys(ST).map(k => [k, ST[k](x)]))) };
    }
  }
  // comparativo Golazo: valor na 99play pelo preço da Golazo primeiro, depois onde a Golazo paga mais
  gz.sort((a, b) => (Math.max(b.eg ?? -1, b.ek ?? -1) - Math.max(a.eg ?? -1, a.ek ?? -1)));
  return { v: 3, date: slate.meta.date, gen: slate.meta.generatedAt, demo: !!slate.meta.demo, w, games, injuries, rows, trend, mins, mdl,
    ...(GZ.size ? { gz: gz.slice(0, 200), gzg: golazo.gen } : {}),
    ...(EU ? { eu: euaList(slate, EU), eug: EU.gen, euc: euaCobertura(slate, EU) } : {}),
    ...(GZ.size && sem99 ? { gk: gk.sort((a, b) => b.ek - a.ek).slice(0, 100) } : {}) };
}
