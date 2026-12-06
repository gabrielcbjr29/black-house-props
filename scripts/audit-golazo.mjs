#!/usr/bin/env node
// Auditoria da Golazo como juiz de preço (06/12, protocolo do plano "Under robusto"; decisão prevista para ~13/12).
// Base: auditoria da 99play (scripts/lab.mjs). Em cada linha com resultado, compara a chance justa do OVER de
// Golazo (zq/fzq), Kalshi (k/fk) e casas dos EUA (e/fe, desde 06/12) NA MESMA LINHA:
//   1) diferença média em pontos entre juízes; 2) quantas vezes o EV na odd da 99play muda de sinal conforme o juiz;
//   3) acerto contra o resultado (log-loss e Brier) nas mesmas linhas, com intervalo por reamostragem por dia;
//   4) as duas metades do período. O CLV real da golazo-valor vem do banco (consulta no fim).
// Critérios (doc "Hipótese · Under robusto"): Golazo vira 3º juiz com 300+ linhas comparadas, log-loss no máximo
// 0,005 pior que o da Kalshi e diferença média para os EUA ≤ 2,5 pt; 2º juiz só se ganhar da Kalshi nas duas metades.
//   node scripts/audit-golazo.mjs [--de 2026-11-30] [--leitura fechamento|abertura] [--json]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dias, auditoriaDia } from './lab.mjs';
const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const de = opt('de', '2026-11-30'), ab = opt('leitura', 'fechamento') === 'abertura';
const J = ab ? { golazo: r => r.fzq, kalshi: r => r.fk, eua: r => r.fe } : { golazo: r => r.zq, kalshi: r => r.k, eua: r => r.e };
const linha = r => ab ? r.fL : r.L, odds = r => ab ? [r.fo, r.fu] : [r.o, r.u];
const R = [];
for (const d of dias(de)) for (const r of auditoriaDia(d)) {
  if (r.y == null || r.y === linha(r)) continue;
  const p = Object.fromEntries(Object.entries(J).map(([k, f]) => [k, f(r)]).filter(([, v]) => v != null && v > 0 && v < 1));
  if (Object.keys(p).length < 2) continue;
  R.push({ d, mk: r.mk, y: r.y > linha(r) ? 1 : 0, p, odds: odds(r) });
}
const ll = (p, y) => -(y ? Math.log(Math.max(1e-4, p)) : Math.log(Math.max(1e-4, 1 - p))), br = (p, y) => (p - y) ** 2;
const r3 = v => v == null ? null : Math.round(v * 1000) / 1000, r1 = v => v == null ? null : Math.round(v * 1000) / 10;
function par(A, B, rows) {
  const S = rows.filter(x => x.p[A] != null && x.p[B] != null); if (!S.length) return { n: 0 };
  const dif = S.reduce((t, x) => t + Math.abs(x.p[A] - x.p[B]), 0) / S.length;
  const sinal = S.filter(x => { const [o, u] = x.odds; if (!(o > 1 && u > 1)) return false; const ev = q => Math.max(q * o - 1, (1 - q) * u - 1); return (ev(x.p[A]) > 0) !== (ev(x.p[B]) > 0); }).length / S.length;
  const dLL = S.map(x => ({ d: x.d, v: ll(x.p[A], x.y) - ll(x.p[B], x.y) }));
  const media = dLL.reduce((t, x) => t + x.v, 0) / dLL.length;
  const porDia = Object.values(dLL.reduce((m, x) => ((m[x.d] ??= []).push(x.v), m), {})), bs = [];
  for (let b = 0; b < 500; b++) { let s = 0, n = 0; for (let i = 0; i < porDia.length; i++) { const D = porDia[Math.floor(Math.random() * porDia.length)]; s += D.reduce((t, v) => t + v, 0); n += D.length; } bs.push(s / n); }
  bs.sort((x, y) => x - y);
  return { n: S.length, difPt: r1(dif), sinalTroca: r1(sinal), [`ll_${A}`]: r3(S.reduce((t, x) => t + ll(x.p[A], x.y), 0) / S.length), [`ll_${B}`]: r3(S.reduce((t, x) => t + ll(x.p[B], x.y), 0) / S.length),
    [`brier_${A}`]: r3(S.reduce((t, x) => t + br(x.p[A], x.y), 0) / S.length), [`brier_${B}`]: r3(S.reduce((t, x) => t + br(x.p[B], x.y), 0) / S.length),
    dLL: r3(media), dLL_IC90: [r3(bs[25]), r3(bs[474])] };
}
const ds = [...new Set(R.map(x => x.d))].sort(), corte = ds[Math.floor(ds.length / 2)];
const out = { gen: new Date().toISOString(), leitura: ab ? 'abertura' : 'fechamento', dias: ds, linhas: R.length,
  'golazo×kalshi': par('golazo', 'kalshi', R), 'golazo×eua': par('golazo', 'eua', R), 'eua×kalshi': par('eua', 'kalshi', R),
  metades: { a: par('golazo', 'kalshi', R.filter(x => x.d < corte)), b: par('golazo', 'kalshi', R.filter(x => x.d >= corte)) } };
const gk = out['golazo×kalshi'], ge = out['golazo×eua'];
out.criterios = {
  terceiroJuiz: gk.n >= 300 && gk.dLL != null && gk.dLL <= 0.005 && (ge.n ? ge.difPt <= 2.5 : false),
  segundoJuiz: [out.metades.a, out.metades.b].every(m => m.n && m.dLL_IC90?.[1] < 0),
  faltam: [gk.n < 300 && `${300 - gk.n} linhas Golazo × Kalshi`, !ge.n && 'linhas com casas dos EUA (a auditoria grava desde 06/12)'].filter(Boolean),
};
mkdirSync('data/auditoria-golazo', { recursive: true });
writeFileSync(`data/auditoria-golazo/${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(out, null, 1));
if (a.includes('--json')) console.log(JSON.stringify(out, null, 1));
else {
  console.log(`Auditoria da Golazo · ${out.leitura} · ${ds.length} dias (${ds[0]} → ${ds.at(-1)}) · ${R.length} linhas com 2+ juízes`);
  for (const k of ['golazo×kalshi', 'golazo×eua', 'eua×kalshi']) { const x = out[k]; console.log(`${k.padEnd(14)} ${x.n ? `n ${x.n} · diferença média ${x.difPt} pt · EV troca de sinal em ${x.sinalTroca}% · log-loss Δ (1º − 2º) ${x.dLL} (IC90 ${x.dLL_IC90.join(' a ')}) · Brier ${Object.entries(x).filter(([k]) => k.startsWith('brier')).map(([k, v]) => k.slice(6) + ' ' + v).join(' / ')}` : 'sem linhas'}`); }
  console.log(`metades golazo×kalshi: Δ log-loss ${out.metades.a.dLL} e ${out.metades.b.dLL}`);
  console.log(`critérios: 3º juiz ${out.criterios.terceiroJuiz ? 'SIM' : 'não'} · 2º juiz ${out.criterios.segundoJuiz ? 'SIM' : 'não'}${out.criterios.faltam.length ? ' · faltam: ' + out.criterios.faltam.join('; ') : ''}`);
  console.log('CLV real da golazo-valor (banco): with d as (select date, avg(clv_odd) clv, count(*) n from strategy_picks where strategy_id = \'golazo-valor\' and clv_odd is not null group by 1) select count(*) dias, sum(n) entradas, avg(clv) clv_medio, avg(clv) - 1.96 * stddev(clv) / sqrt(count(*)) ic95_baixo from d;');
}
