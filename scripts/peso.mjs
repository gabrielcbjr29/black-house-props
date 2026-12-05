// Peso das tentativas (04/12, pedido do dono): nos mercados sem casa sharp (lances livres tentados, tentativas de 3 e de 2)
// o preço justo sai da própria 99play sem margem, ajustada por sequência, matchup, defesa, notícia (colega fora) e minutos.
//
// Teste nos 16 dias de auditoria (13/11–03/12, 4.513 linhas de under em FTA/3PA/2PA, doc claude/peso-tentativas-04-12.md):
//   nota 0 a 1 → acerto 54,5% (+1,7 pt sobre a 99play) · nota 1 a 2 → 57,8% (+2,1 pt) · ROI ainda −4% a −6% (margem de ~9%);
//   pesos ajustados por regressão trocaram de sinal entre as metades: o sinal existe, mas é pequeno.
// Por isso o ajuste na chance é pequeno e limitado (até ±5 pt): o EV só passa de 7% quando a odd da 99play está fora da curva.
//
// S (soma, + = a favor do under):
//   sequência L10 (peso 1) e L5 (0,5) · contra o adversário (0,5, encolhido pela amostra) · defesa (0,5: a que mais cede
//   pesa contra) · colega fora com ganho de produção (0,7, contra) · minutos subindo (0,5, contra) · média acima da linha
//   (0,7, contra). Nota 0–10 = 5 + 2,5 × S.
export const PESO = { mk: ['FTA', '3PA', '2PA'], k: .02, cap: .05, notaMin: 7.5 };
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const r3 = x => Math.round(x * 1e3) / 1e3;

/* pr = buildProps (engine.js); L = linha; q0 = chance do under pela 99play sem margem. Devolve { S, nota, adj, p, fat } */
export function pesoOf(pr, L, q0) {
  const v = pr?.vals ?? [], v10 = v.slice(0, 10); if (v10.length < 5 || q0 == null) return null;
  const fr = a => a.filter(x => x < L).length / a.length;
  const sd = Math.max(1, Math.sqrt(mean(v10.map(z => (z - mean(v10)) ** 2))));
  const L_OPP = 1, opp = pr.opp ?? pr.ctx?.opp;
  const vs = (pr.ctx?.logs ?? []).map((g, i) => [g[L_OPP], v[i]]).filter(([o, x]) => o === opp && x != null).map(([, x]) => x);
  const h2h = vs.length ? (fr(vs) - .5) * Math.min(vs.length, 4) / 4 : 0;
  const def = pr.rank?.of ? (pr.rank.rank - (pr.rank.of + 1) / 2) / ((pr.rank.of - 1) / 2) : 0;
  const wv = pr.woVals ?? [], wo = pr.ctx?.wo?.active && wv.length >= 2 ? Math.max(0, (mean(wv) - mean(v10)) / sd) : 0;
  const mdel = Math.max(0, ((pr.ctx?.exp ?? pr.ctx?.m10 ?? 0) - (pr.ctx?.m10 ?? 0)) / 5);
  const gap = (mean(v10) - L) / sd;
  const fat = { seq10: r3(fr(v10)), seq5: r3(fr(v.slice(0, 5))), vs: vs.length ? [vs.filter(x => x < L).length, vs.length] : null, def: pr.rank ? [pr.rank.rank, pr.rank.of] : null,
    colega: pr.ctx?.wo?.active ? { nome: pr.ctx.wo.q?.name ?? null, ganho: r3(wo) } : null, min: [Math.round(pr.ctx?.exp ?? 0), Math.round(pr.ctx?.m10 ?? 0)], media: r3(mean(v10)) };
  const S = 2 * (fat.seq10 - .5) + 2 * (fat.seq5 - .5) * .5 + 2 * h2h * .5 - def * .5 - wo * .7 - mdel * .5 - gap * .7;
  const adj = Math.max(-PESO.cap, Math.min(PESO.cap, PESO.k * S));
  return { S: r3(S), nota: Math.max(0, Math.min(10, Math.round((5 + 2.5 * S) * 10) / 10)), adj: r3(adj), p: r3(Math.min(.97, Math.max(.03, q0 + adj))), fat };
}
