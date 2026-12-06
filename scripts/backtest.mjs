#!/usr/bin/env node
// Harness de backtest (06/12, plano "Under robusto", aprovado pelo dono). Reaproveita a auditoria da 99play
// (data/auditoria/AAAA-MM-DD.json: toda linha com abertura, fechamento e resultado) via scripts/lab.mjs.
// Decide SÓ com a leitura de ABERTURA (linha, odd e preço justo da abertura); o fechamento só mede CLV. Sem olhar o futuro.
//
//   node scripts/backtest.mjs under  [--de 2026-11-13] [--ate 9999] [--juizes eua,kalshi,golazo] [--ev 0.07] [--odd 1.6-4.5] [--kelly 0.25] [--banca 100] [--teto 2] [--mk PTS,REB]
//   node scripts/backtest.mjs golazo-valor [--ev 0.03] [--chance 0.30-0.75] [--odd 1.5-3.0]
//   node scripts/backtest.mjs juiz --juiz kalshi [--ev 0.04] [--lado u|o|ambos]   → qualquer juiz, para comparar
//   node scripts/backtest.mjs foco [--ev 0] [--fila]  → regra do Foco: sequência + matchup + defesa (trendOK) na abertura
//        e EV > --ev pelo preço justo de fora (EUA → Kalshi). Com --fila, mede também a fila (sem preço justo).
//   --json  imprime o resultado em JSON
//
// Juízes na abertura: eua = fe (casas dos EUA, desde 04/12), kalshi = fk, golazo = fzq (desde 30/11). Todos = chance do OVER.
// Limites: sequência/minutos (travas do Under) não estão na auditoria; a trava aqui é só a de jogador em dúvida (st).
import { dias, auditoriaDia, linhasComProps } from './lab.mjs';
import { trendOK } from '../collector/botdata.js';
const a = process.argv.slice(2), modo = a[0] ?? 'under';
const opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const faixa = (s, d) => { const [x, y] = String(opt(s, d)).split('-').map(Number); return [x, y]; };
const P = {
  de: opt('de', '2026-11-13'), ate: opt('ate', '9999'),
  juizes: String(opt('juizes', modo === 'golazo-valor' ? 'golazo' : opt('juiz', 'eua,kalshi'))).split(','),
  ev: +opt('ev', modo === 'under' ? .07 : modo === 'golazo-valor' ? .03 : modo === 'foco' ? 0 : .04),
  odd: faixa('odd', modo === 'golazo-valor' ? '1.5-3.0' : modo === 'foco' ? '1.6-2.3' : '1.6-4.5'), chance: faixa('chance', modo === 'golazo-valor' ? '0.30-0.75' : '0-1'),
  lado: opt('lado', modo === 'under' ? 'u' : 'ambos'), kelly: +opt('kelly', .25), banca: +opt('banca', 100), teto: +opt('teto', 2),
  mk: opt('mk', '') ? opt('mk', '').split(',') : null,
};
const JZ = { eua: r => r.fe, kalshi: r => r.fk, golazo: r => r.fzq };
const CLOSE = { eua: r => r.e, kalshi: r => r.k, golazo: r => r.zq };
const r1 = v => v == null ? null : Math.round(v * 1000) / 10;
// uma entrada por linha (decisão na abertura)
function decide(r) {
  if (r.y == null || r.y === r.fL || !(r.fo > 1) || !(r.fu > 1)) return null;
  if (P.mk && !P.mk.includes(r.mk)) return null;
  if (/question|doubt|dúvida/i.test(String(r.st ?? ''))) return null;
  const j = P.juizes.find(j => JZ[j]?.(r) != null); if (!j) return null;
  const pO = JZ[j](r), lados = P.lado === 'ambos' ? ['o', 'u'] : [P.lado];
  let best = null;
  for (const s of lados) {
    const p = s === 'o' ? pO : 1 - pO, odd = s === 'o' ? r.fo : r.fu, ev = p * odd - 1;
    if (ev < P.ev || odd < P.odd[0] || odd > P.odd[1] || p < P.chance[0] || p > P.chance[1]) continue;
    if (!best || ev > best.ev) best = { s, p, odd, ev };
  }
  if (!best) return null;
  const win = best.s === 'o' ? r.y > r.fL : r.y < r.fL, k = (best.p * best.odd - 1) / (best.odd - 1);
  const stake = Math.min(P.teto, Math.max(0, Math.round(P.banca * k * P.kelly * 20) / 20));
  // CLV: mesmo juiz no fechamento (mesma linha) e odd da 99play (abertura ÷ fechamento)
  const pc = r.L === r.fL ? CLOSE[j](r) : null, clvP = pc != null ? (best.s === 'o' ? pc : 1 - pc) - best.p : null;
  const oc = best.s === 'o' ? r.o : r.u, clvO = r.L === r.fL && oc > 1 ? best.odd / oc - 1 : null;
  return { d: r.d, mk: r.mk, j, ...best, win, u: win ? best.odd - 1 : -1, stake, uk: stake ? (win ? stake * (best.odd - 1) : -stake) : 0, clvP, clvO, q0: best.s === 'o' ? r.fq : 1 - r.fq };
}
function resumo(E) {
  const n = E.length; if (!n) return { n: 0 };
  const g = E.filter(e => e.win).length, u = E.reduce((t, e) => t + e.u, 0), uk = E.reduce((t, e) => t + e.uk, 0), sk = E.reduce((t, e) => t + e.stake, 0);
  const cp = E.map(e => e.clvP).filter(v => v != null), co = E.map(e => e.clvO).filter(v => v != null);
  let pico = 0, ac = 0, dd = 0; for (const e of [...E].sort((x, y) => x.d.localeCompare(y.d))) { ac += e.u; pico = Math.max(pico, ac); dd = Math.min(dd, ac - pico); }
  // intervalo por reamostragem por dia (ROI 1u)
  const porDia = Object.values(E.reduce((m, e) => ((m[e.d] ??= []).push(e), m), {}));
  const roiB = []; for (let b = 0; b < 400; b++) { let uu = 0, nn = 0; for (let i = 0; i < porDia.length; i++) { const D = porDia[Math.floor(Math.random() * porDia.length)]; for (const e of D) { uu += e.u; nn++; } } roiB.push(nn ? uu / nn : 0); }
  roiB.sort((x, y) => x - y);
  return { n, acerto: r1(g / n), roi: r1(u / n), u: Math.round(u * 10) / 10, roiIC90: [r1(roiB[20]), r1(roiB[379])], kelly: { u: Math.round(uk * 10) / 10, roi: sk ? r1(uk / sk) : null },
    residuo: r1(g / n - E.reduce((t, e) => t + e.q0, 0) / n), clvJusto: cp.length ? r1(cp.reduce((t, v) => t + v, 0) / cp.length) : null, clvOdd: co.length ? r1(co.reduce((t, v) => t + v, 0) / co.length) : null,
    bate: cp.length ? r1(cp.filter(v => v > 0).length / cp.length) : null, quedaMax: Math.round(dd * 10) / 10 };
}
// Foco (06/12): a mesma régua do bot (trendOK) montada com o evaluate na linha de ABERTURA; preço justo de fora na abertura.
function foco(x, d) {
  const out = [];
  for (const s of ['o', 'u']) {
    const h = x.e?.[s === 'o' ? 'over' : 'under'], odd = s === 'o' ? x.fo : x.fu; if (!h || !(odd > 1)) continue;
    const rk = x.pr.rank?.rank ? { r: x.pr.rank.rank, of: x.pr.rank.of } : null;
    const row = { c9: 1, d: odd, s, mn: Math.round(((x.pr.ctx?.m5 ?? 0) + (x.pr.ctx?.m20 ?? 0)) / 2), st: x.pr.p?.status,
      l10: h.hits?.L10 || null, l5: h.hits?.L5?.[1] ? h.hits.L5 : null, hh: h.hits?.H2H?.[1] ? h.hits.H2H : null, dv: rk };
    if (!trendOK(row) || (P.mk && !P.mk.includes(x.mk))) continue;
    const j = P.juizes.find(j => JZ[j]?.(x) != null), pO = j ? JZ[j](x) : null, p = pO == null ? null : s === 'o' ? pO : 1 - pO;
    const ev = p == null ? null : p * odd - 1, fila = p == null;
    if (!fila && ev <= P.ev) continue;
    if (fila && !a.includes('--fila')) continue;
    const win = s === 'o' ? x.y > x.fL : x.y < x.fL, q0 = s === 'o' ? x.fq : 1 - x.fq;
    const pc = !fila && x.L === x.fL ? CLOSE[j](x) : null, clvP = pc != null ? (s === 'o' ? pc : 1 - pc) - p : null;
    const oc = s === 'o' ? x.o : x.u, clvO = x.L === x.fL && oc > 1 ? odd / oc - 1 : null;
    const k = p != null ? (p * odd - 1) / (odd - 1) : 0, stake = Math.min(P.teto, Math.max(0, Math.round(P.banca * k * P.kelly * 20) / 20));
    out.push({ d, mk: x.mk, j: fila ? 'fila' : j, s, p: p ?? q0, odd, ev, win, u: win ? odd - 1 : -1, stake, uk: stake ? (win ? stake * (odd - 1) : -stake) : 0, clvP, clvO, q0 });
  }
  return out;
}
const E = [];
if (modo === 'foco') { for (const d of dias(P.de, P.ate)) for (const x of linhasComProps(d)) E.push(...foco(x, d)); }
else for (const d of dias(P.de, P.ate)) for (const r of auditoriaDia(d)) { const e = decide({ ...r, d }); if (e) E.push(e); }
const meio = [...new Set(E.map(e => e.d))].sort(), corte = meio[Math.floor(meio.length / 2)];
const out = { modo, params: P, total: resumo(E), metades: { a: resumo(E.filter(e => e.d < corte)), b: resumo(E.filter(e => e.d >= corte)) },
  porMercado: Object.fromEntries([...new Set(E.map(e => e.mk))].map(m => [m, resumo(E.filter(e => e.mk === m))])),
  porJuiz: Object.fromEntries([...new Set(E.map(e => e.j))].map(j => [j, resumo(E.filter(e => e.j === j))])), dias: meio.length };
if (a.includes('--json')) console.log(JSON.stringify(out, null, 1));
else {
  const L = (lb, R) => R.n ? `${lb.padEnd(18)} n ${String(R.n).padStart(4)} · acerto ${R.acerto}% · ROI ${R.roi}% (IC90 ${R.roiIC90.join(' a ')}) · ${R.u}u · Kelly ${R.kelly.u}u · resíduo ${R.residuo} pt · CLV justo ${R.clvJusto ?? '–'} pt (bate ${R.bate ?? '–'}%) · CLV odd ${R.clvOdd ?? '–'}% · queda máx ${R.quedaMax}u` : `${lb.padEnd(18)} n 0`;
  console.log(`${modo} · ${out.dias} dias (${meio[0]} → ${meio.at(-1)}) · juízes ${P.juizes.join(' → ')} · EV ≥ ${P.ev} · odd ${P.odd.join('–')}`);
  console.log(L('total', out.total)); console.log(L('1ª metade', out.metades.a)); console.log(L('2ª metade', out.metades.b));
  for (const [k, R] of Object.entries(out.porJuiz)) console.log(L('juiz ' + k, R));
  for (const [k, R] of Object.entries(out.porMercado)) console.log(L(k, R));
}
