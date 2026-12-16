// Listas do dia para o webhook externo (16/12, pedido do dono). Só listas, uma vez por dia por categoria:
//   nba_sequencias_jogadores · nba_matchups · nba_bingos
// Cada entrada no formato de análise, com o máximo de contexto (quem recebe não refaz a análise).
// Fontes: bot.json (linhas avaliadas), seq.json (últimos 20 jogos de cada jogador) e canal.json (bingos da pauta).
import { isoBR, linhaTxt, corta, partesDaLista } from './webhook-core.js';
import { seqScore } from '../../scripts/volume.mjs';

export const MERCADO = { PTS: 'Pontos', REB: 'Rebotes', AST: 'Assistências', '3PM': 'Bolas de 3 convertidas', PRA: 'Pts+Reb+Ast', PR: 'Pts+Reb', PA: 'Pts+Ast', RA: 'Reb+Ast',
  FGM: 'Arremessos convertidos', FGA: 'Arremessos tentados', '2PM': 'Arremessos de 2 convertidos', '2PA': 'Arremessos de 2 tentados', '3PA': 'Bolas de 3 tentadas',
  FTM: 'Lances livres convertidos', FTA: 'Lances livres tentados', STL: 'Roubos', BLK: 'Tocos', SB: 'Roubos+Tocos', TOV: 'Erros', PF: 'Faltas' };
export const CATEGORIAS_NBA = ['nba_sequencias_jogadores', 'nba_matchups', 'nba_bingos'];
export const MAX = 10, MAX_BINGOS = 3;

// seq.json: [data, adv, casa, min, pts, reb, oreb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const VAL = { PTS: g => g[4], REB: g => g[5], AST: g => g[7], '3PM': g => g[14], PRA: g => g[4] + g[5] + g[7], PR: g => g[4] + g[5], PA: g => g[4] + g[7], RA: g => g[5] + g[7],
  FGM: g => g[12], FGA: g => g[13], '2PM': g => g[12] - g[14], '2PA': g => g[13] - g[15], '3PA': g => g[15], FTM: g => g[16], FTA: g => g[17],
  STL: g => g[8], BLK: g => g[9], SB: g => g[8] + g[9], TOV: g => g[10], PF: g => g[11] };

const n1 = x => (Number.isInteger(+x) ? String(+x) : (+x).toFixed(1)).replace('.', ',');
const n2 = x => (+x).toFixed(2).replace('.', ',');
const pc = x => Math.round(x * 100) + '%';
const mean = v => v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
const median = v => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const rate = h => h?.[1] ? h[0] / h[1] : 0;
const hitStr = h => h?.[1] ? `${h[0]}/${h[1]}` : null;
const clamp100 = x => Math.max(0, Math.min(100, Math.round(x)));
const DEF_ST = { out: 'fora', doubtful: 'provável desfalque', questionable: 'em dúvida', probable: 'provável' };

export const idNBA = (date, r) => `nba-${date}-${r.id}-${r.m}-${r.l}-${r.s === 'u' ? 'u' : 'o'}`;
export function indexSeq(seq) { const m = new Map(); for (const p of seq?.p ?? []) m.set(String(p[0]), p[3] ?? []); return m; }

// contexto completo de uma linha (jogador, mercado, lado, linha); r = linha do bot.json (ou perna com os mesmos campos).
// mesmaLinha = false: os números do bot.json (L10 da casa, temporada, contra o adversário…) são de outra linha e ficam de fora.
export function contextoNBA(r, { bot, seqIdx, mesmaLinha = true }) {
  // seq.json só vale se tiver pelo menos os jogos do bot.json (troca de time ou id novo deixam o seq.json curto)
  const j0 = (seqIdx?.get(String(r.id)) ?? []).filter(g => +g[3] > 0), f = VAL[r.m];
  const jogos = f && j0.length >= Math.min(10, r.sq?.length ?? 0) ? j0 : [];
  const vals = jogos.length ? jogos.map(f) : (r.sq ?? []).map(Number);
  const ok = v => r.s === 'u' ? v < r.l : v > r.l, lado = r.s === 'u' ? 'under' : 'over';
  const v10 = vals.slice(0, 10), v5 = vals.slice(0, 5), v20 = vals.slice(0, 20);
  const h = v => [v.filter(ok).length, v.length];
  const l10 = mesmaLinha && r.l10?.[1] ? r.l10 : h(v10), l5 = mesmaLinha && r.l5?.[1] ? r.l5 : h(v5);
  let seguidos = 0; for (const v of vals) { if (!ok(v)) break; seguidos++; }
  const seq = [`bateu em ${l10[0]} dos últimos ${l10[1]}`];
  if (seguidos >= 3) seq.push(`${lado} em ${seguidos} jogos seguidos`);
  seq.push(`${l5[0]}/${l5[1]} nos últimos 5`);
  if (v20.length > 10) seq.push(`${h(v20)[0]}/${v20.length} nos últimos ${v20.length}`);
  if (mesmaLinha && r.ss?.[1]) seq.push(`${r.ss[0]}/${r.ss[1]} na temporada`);
  if (mesmaLinha && r.hh?.[1]) seq.push(`${r.hh[0]}/${r.hh[1]} contra o ${r.o}`);

  const est = [];
  if (v10.length) est.push(`média ${n1(mean(v10))} e mediana ${n1(median(v10))} nos últimos ${v10.length} (linha ${n1(r.l)})`);
  if (v5.length) est.push(`últimos 5: ${v5.join('-')} (média ${n1(mean(v5))})`);
  if (v10.length) est.push(`últimos 10: ${v10.join('-')}`);
  if (f) {
    const j20 = jogos.slice(0, 20), casa = j20.filter(g => +g[2] === 1).map(f), fora = j20.filter(g => +g[2] !== 1).map(f);
    if (casa.length && fora.length) est.push(`em casa ${n1(mean(casa))} (${casa.length} j) e fora ${n1(mean(fora))} (${fora.length} j) nos últimos ${j20.length}; hoje ${r.home ? 'em casa' : 'fora'}`);
  }
  const mins = jogos.slice(0, 10).map(g => +g[3]);
  if (mins.length >= 3) est.push(`minutos: ${n1(mean(mins))} de média nos últimos ${mins.length}${r.xm ? `, previsão de ${n1(r.xm)} hoje` : ''}${mesmaLinha && r.mp?.[1] ? `; nos jogos com minutagem parecida ${hitStr(r.mp)}` : ''}`);
  if (r.dv?.r) est.push(`adversário ${r.o}: ${r.dv.r}º de ${r.dv.of ?? 30} contra ${r.dv.ps ?? 'a posição'} em ${r.dv.k ?? (MERCADO[r.m] ?? r.m).toLowerCase()} (1 = cede menos, ${r.dv.of ?? 30} = cede mais)`);
  else if (r.o) est.push(`adversário ${r.o}`);
  if (mesmaLinha && r.dn) est.push(`nesta temporada contra defesas fracas ${hitStr(r.dn[0]) ?? '–'}, parecidas com a de hoje ${hitStr(r.dn[1]) ?? '–'} e fortes ${hitStr(r.dn[2]) ?? '–'}`);
  if (mesmaLinha && r.v10?.length) est.push(`últimos 10 jogo a jogo (valor e adversário): ${r.v10.map(([v, o]) => `${v} ${o}`).join(', ')}`);
  if (mesmaLinha && r.pj != null) est.push(`projeção do Modelo BH ${n1(r.pj)}`);
  if (mesmaLinha && r.p != null) est.push(`chance do sistema ${pc(r.p)}${r.q != null ? ` (99play sem margem ${pc(r.q)})` : ''}`);
  if (mesmaLinha && r.pz != null) est.push(`preço justo de fora ${pc(r.pz)}`);
  if (r.d) est.push(`odd ${n2(r.d)}${r.b ? ` (${r.b})` : ''}`);

  const st = [];
  if (r.st && r.st !== 'ok') st.push(`${r.n}: ${DEF_ST[r.st] ?? r.st}`);
  const inj = bot?.injuries ?? [], grave = new Set(['out', 'doubtful']);
  const colegas = inj.filter(i => i.t === r.t && i.n !== r.n && grave.has(i.st)).map(i => i.n);
  const duvida = inj.filter(i => i.t === r.t && i.n !== r.n && i.st === 'questionable').map(i => i.n);
  const adv = inj.filter(i => i.t === r.o && grave.has(i.st)).map(i => i.n);
  if (colegas.length) st.push(`${r.t} sem ${colegas.slice(0, 5).join(', ')}`);
  if (duvida.length) st.push(`em dúvida no ${r.t}: ${duvida.slice(0, 4).join(', ')}`);
  if (adv.length) st.push(`${r.o} sem ${adv.slice(0, 5).join(', ')}`);
  if (mesmaLinha && r.wo?.q && r.wo.h?.[1]) st.push(`nos jogos sem ${r.wo.q}: ${hitStr(r.wo.h)}`);
  // resumo (≤ 250 caracteres): os números que justificam a entrada, do mais importante para o menos
  const rs = [];
  if (v10.length) rs.push(`Média ${n1(mean(v10))} / mediana ${n1(median(v10))}`);
  rs.push(`últ.10: ${l10[0]}/${l10[1]}`);
  if (f) {
    const j20 = jogos.slice(0, 20), casa = j20.filter(g => +g[2] === 1).map(f), fora = j20.filter(g => +g[2] !== 1).map(f);
    if (casa.length && fora.length) rs.push(`casa ${n1(mean(casa))} / fora ${n1(mean(fora))} (hoje ${r.home ? 'casa' : 'fora'})`);
  }
  if (mins.length >= 3) rs.push(`${Math.round(mean(mins))} min`);
  if (r.dv?.r) { // rank 1 = cede menos; mostra pelo lado mais perto do topo
    const of = r.dv.of ?? 30, menos = r.dv.r <= (of + 1) / 2, k = r.dv.k ?? (MERCADO[r.m] ?? r.m).toLowerCase();
    rs.push(`${r.o} ${menos ? `${r.dv.r}º que menos cede` : `${of - r.dv.r + 1}º que mais cede`} ${k}${r.dv.ps ? ` a ${r.dv.ps}` : ''}`);
  }
  if (mesmaLinha && r.ss?.[1]) rs.push(`temp. ${r.ss[0]}/${r.ss[1]}`);
  if (mesmaLinha && r.pj != null) rs.push(`proj. ${n1(r.pj)}`);
  if (mesmaLinha && r.p != null) rs.push(`chance ${pc(r.p)}${r.q != null ? ` (99 ${pc(r.q)})` : ''}`);
  let resumo = '';
  for (const x of rs) { const t = resumo ? `${resumo} · ${x}` : x; if (t.length > 250) break; resumo = t; }
  return { sequencia: corta(seq.join(' · '), 160), estatisticas: est.join(' · '), status: corta(st.length ? st.join(' · ') : 'sem desfalques ou dúvidas conhecidos', 160), resumo };
}

// entrada enxuta (16/12): os números detalhados viram o texto "resumo"
function entrada(r, { bot, date, seqIdx, mesmaLinha = true, confianca = null }) {
  const g = (bot?.games ?? []).find(x => x.id === r.g);
  const c = contextoNBA(r, { bot, seqIdx, mesmaLinha });
  return {
    id: idNBA(date, r), jogo: g ? `${g.a} x ${g.h}` : r.home ? `${r.o} x ${r.t}` : `${r.t} x ${r.o}`, time: r.t, adversario: r.o,
    inicio_jogo: g?.utc ? isoBR(new Date(g.utc)) : null, mercado: MERCADO[r.m] ?? r.m, jogador: r.n, linha: linhaTxt(r.s, r.l),
    odd_referencia: r.d ? +r.d : null, casa_odd: r.d ? (r.b ?? null) : null, confianca, sequencia: c.sequencia, status: c.status, resumo: c.resumo,
  };
}

// todas as linhas do dia (rows + trend), uma por jogador × mercado × lado × linha, de jogo que ainda não começou
function pool(bot, now) {
  const tip = Object.fromEntries((bot?.games ?? []).map(g => [g.id, Date.parse(g.utc)]));
  const seen = new Set(), out = [];
  for (const r of [...(bot?.rows ?? []), ...(bot?.trend ?? [])]) {
    const k = `${r.id}-${r.m}-${r.s}-${r.l}`; if (seen.has(k)) continue; seen.add(k);
    if (!(tip[r.g] > now) || r.st === 'out') continue;
    out.push(r);
  }
  return out;
}
const umPorJogador = (xs, n) => { const s = new Set(), o = []; for (const x of xs) { if (s.has(x.r.id)) continue; s.add(x.r.id); o.push(x); if (o.length >= n) break; } return o; };
// primeiro jogo da lista (para saber até quando vale reenviar)
export const inicioDe = entradas => Math.min(...entradas.flatMap(e => [e.inicio_jogo, ...(e.pernas ?? []).map(p => p.inicio_jogo)]).filter(Boolean).map(Date.parse));

export function listasNBA({ bot, seq, canal = null, now = Date.now(), max = MAX, maxBingos = MAX_BINGOS }) {
  const date = bot?.date, seqIdx = indexSeq(seq), P = pool(bot, now);
  const base = r => (r.mn ?? 0) >= 20 && r.l10?.[1] >= 8;
  const comNota = P.map(r => ({ r, sc: seqScore(r) })).filter(x => x.sc);
  // 1) sequências: L10 70%+, L5 4+, temporada 50%+ (o piso do modo volume), pela nota de sequência
  const S = umPorJogador(comNota.filter(({ r, sc }) => base(r) && rate(r.l10) >= .7 && (r.l5?.[0] ?? 0) >= 4 && sc.hs >= .5)
    .sort((a, b) => b.sc.s - a.sc.s || rate(b.r.l10) - rate(a.r.l10) || (b.r.d ?? 0) - (a.r.d ?? 0)), max)
    .map(({ r, sc }) => entrada(r, { bot, date, seqIdx, confianca: clamp100(sc.s * 100) }));
  // 2) matchups: defesa do adversário no terço mais favorável ao lado (rank da posição × estatística), L10 60%+
  const M = umPorJogador(comNota.filter(({ r, sc }) => base(r) && r.dv?.r && sc.m >= .5 && rate(r.l10) >= .6)
    .sort((a, b) => b.sc.m - a.sc.m || b.sc.s - a.sc.s), max)
    .map(({ r, sc }) => entrada(r, { bot, date, seqIdx, confianca: clamp100(sc.s * 100) }));
  // 3) bingos: os da pauta dos canais (todos os canais), sem repetir, pela chance combinada
  const B = [], sigs = new Set();
  const multis = !canal || canal.date !== date ? [] : canal.v === 2 ? Object.values(canal.canais ?? {}).flatMap(c => c.multis ?? []) : (canal.multis ?? []);
  for (const m of [...multis].sort((a, b) => (b.prob ?? 0) - (a.prob ?? 0))) {
    const legs = m.legs ?? []; if (legs.length < 2 || legs.some(l => l.sp === 'fut')) continue;
    if (legs.some(l => !(Date.parse(l.tip) > now))) continue;
    const sig = legs.map(l => `${l.pid}|${l.mk}|${l.side}|${l.line}`).sort().join(',');
    if (sigs.has(sig)) continue; sigs.add(sig);
    const pernas = legs.map(l => {
      const row = P.find(r => r.id === l.pid && r.m === l.mk && r.s === l.side && +r.l === +l.line) ?? P.find(r => r.id === l.pid && r.m === l.mk && r.s === l.side);
      const r = { ...(row ?? {}), id: l.pid, n: l.name, t: l.team, o: l.opp, home: row?.home ?? (l.home === l.team), g: l.game ?? row?.g, m: l.mk, s: l.side, l: +l.line,
        d: +l.odd || null, b: row?.b ?? '99play', st: row?.st };
      const mesma = !!row && +row.l === +l.line, sc = row ? seqScore(row) : null;
      return entrada(r, { bot, date, seqIdx, mesmaLinha: mesma, confianca: sc ? clamp100(sc.s * 100) : null });
    });
    const first = Math.min(...legs.map(l => Date.parse(l.tip)));
    B.push({ id: `nba-${date}-bingo-${m.key}`, mercado: `Bingo (${pernas.length} pernas${m.band ? `, faixa ${m.band}` : ''})`, inicio_jogo: isoBR(new Date(first)),
      odd_total: +m.odd || null, confianca: m.prob != null ? clamp100(m.prob * 100) : null, pernas });
    if (B.length >= maxBingos) break;
  }
  return { nba_sequencias_jogadores: S, nba_matchups: M, nba_bingos: B };
}

// as partes de uma lista (cada POST: até 3 entradas, bingos 1 por POST, abaixo de 3 KB)
export function partesNBA({ categoria, date, entradas, atualizacao = false, agora = new Date(), listaId = null, extra = {} }) {
  const id = listaId ?? `top-${categoria}-${date}${atualizacao ? '-v2' : ''}`;
  return partesDaLista({ listaId: id, entradas, porParte: categoria === 'nba_bingos' ? 1 : 3,
    cabecalho: { tipo: 'top_do_dia', categoria, gerado_em: isoBR(agora), esporte: 'NBA', data: date, atualizacao, ...extra } });
}

// exemplos (/webhookteste sequencias): dados fictícios no mesmo formato, um corpo por categoria
export function exemplosNBA(agora = new Date()) {
  const tip = new Date(agora.getTime() + 4 * 36e5).toISOString(), date = isoBR(agora).slice(0, 10);
  const jogos = [['NYK', 0, 34, 28], ['MIA', 1, 36, 31], ['ATL', 1, 33, 22], ['CHI', 0, 35, 27], ['ORL', 1, 37, 30], ['DET', 0, 34, 26],
    ['TOR', 1, 32, 25], ['IND', 0, 36, 33], ['CLE', 1, 31, 19], ['PHI', 0, 35, 29], ['WAS', 1, 34, 27], ['BKN', 0, 33, 24]]
    .map(([adv, casa, min, pts], i) => [`2026-12-${String(14 - i).padStart(2, '0')}`, adv, casa, min, pts, 6, 1, 4, 1, 0, 2, 2, 10, 20, 3, 8, 3, 4]);
  const row = { id: 'p1', n: 'Jogador Exemplo', t: 'BOS', o: 'NYK', home: true, g: 'g1', m: 'PTS', s: 'o', l: 24.5, p: .66, q: .55, d: 1.87, b: '99play', l10: [8, 10], l5: [4, 5],
    l20: [15, 20], ss: [20, 28], hh: [2, 3], dv: { r: 27, of: 30, ps: 'alas', k: 'pontos' }, pj: 27.3, mn: 34, xm: 35, mp: [6, 7], st: 'ok', sq: jogos.slice(0, 10).map(g => g[4]), dn: [[5, 6], [4, 5], [3, 6]] };
  // 4 jogadores (2 partes nas sequências e nos matchups) e 2 bingos (2 partes)
  const rows = [row, ...[2, 3, 4].map(i => ({ ...row, id: 'p' + i, n: `Jogador Exemplo ${i}`, l: 24.5 - i, l10: [10 - i + 1, 10], p: .66 - i / 100 }))];
  const bot = { date, games: [{ id: 'g1', a: 'NYK', h: 'BOS', utc: tip }], injuries: [{ n: 'Colega Exemplo', t: 'BOS', st: 'out' }, { n: 'Rival Exemplo', t: 'NYK', st: 'questionable' }], rows };
  const seq = { p: rows.map(r => [r.id, r.n, 'BOS', jogos]) };
  const leg = (mk, line, odd) => ({ pid: 'p1', name: 'Jogador Exemplo', team: 'BOS', opp: 'NYK', home: 'BOS', away: 'NYK', game: 'g1', mk, side: 'o', line, odd, tip });
  const canal = { v: 2, date, canais: { 4: { multis: [{ key: 'm10-exemplo', band: '10-20', odd: 12.4, prob: .12, legs: [leg('PTS', 24.5, 1.87), leg('REB', 4.5, 1.7)] },
    { key: 'm5-exemplo', band: '5-10', odd: 6.1, prob: .2, legs: [leg('AST', 3.5, 1.6), leg('PTS', 22.5, 1.5)] }] } } };
  const L = listasNBA({ bot, seq, canal, now: agora.getTime() });
  return CATEGORIAS_NBA.map(c => ({ categoria: c, partes: partesNBA({ categoria: c, date, entradas: L[c], agora, listaId: `teste-${c}-${agora.getTime()}`, extra: { teste: true } }) }));
}
