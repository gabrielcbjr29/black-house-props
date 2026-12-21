// 🛒 Caça-odd (06/12, pedido do dono: "sem os parâmetros da 99 a gente consegue achar valor"). Só under.
// A lista NÃO nasce das linhas da 99play: nasce do preço justo de fora (casas dos EUA da The Odds API, Kalshi e
// Polymarket) e o dono caça a odd nas casas brasileiras em que tem conta. O aviso dispara quando o mercado dos EUA
// anda para o under desde a 1ª foto do dia, porque é aí que a casa brasileira costuma ficar para trás:
//   • "linha caiu": 2+ casas dos EUA baixaram a linha principal (ex.: 8,5 → 7,5) e nenhuma subiu. A caça é na linha
//     ANTIGA; sem preço justo direto nela, vale o piso: o under da linha antiga é mais provável que o da nova, então a
//     odd mínima da linha nova já basta (é um teto do que precisa).
//   • "preço andou": na mesma linha, a chance do under subiu 3+ pontos nas casas que estão nas duas fotos (2+ casas),
//     ou 2+ pontos com 1 casa já tendo baixado a linha (dois sinais juntos).
// Preço justo = média sem margem: casas dos EUA (2 casas = 1 voto, 3+ = 2 votos), Kalshi (escada, interpolada perto)
// e Polymarket (meio do livro, só com spread ≤ 8¢). Fontes brigando (> 7 pt) ficam fora. Odd mínima = 1/p (EV 0) e
// odd alvo = 1,05/p (EV 5%, folga porque o preço justo costuma andar contra até o jogo: CLV justo do Under −1,6 pt).
import { nk, EUA_BOOKS } from './eua.js';

export const CACA = { mks: ['PTS', 'REB', 'AST', '3PM', 'FTA'], pMin: .40, pMax: .80, desvMax: .07, polySpread: .08, kalSpread: .05,
  mov: .03, movMix: .02, ev: .05, votos: 2, janelaH: 10, leadMin: 10, maxDia: 15,
  // 21/12 ("sim" do dono): só "linha caiu". "Preço andou" fechou 99 com 46,5% (preço previa 52,7%) e CLV zero; além disso, gravado antes,
  // bloqueava o "linha caiu" do mesmo jogador no dia e gastava vaga do limite. Para religar: motivos: ['linha', 'preco'].
  motivos: ['linha'] };
const GAP = { PTS: 5, REB: 2, AST: 2, '3PM': 1, FTA: 2 };
const r3 = x => Math.round(x * 1e3) / 1e3;
const lg = p => Math.log(p / (1 - p)), ex = z => 1 / (1 + Math.exp(-z)), cl = p => Math.min(.995, Math.max(.005, p));
const pOv = e => e && e[1] > 1 && e[2] > 1 ? (1 / e[1]) / (1 / e[1] + 1 / e[2]) : null;
const lista = v => !v ? [] : Array.isArray(v[0]) ? v : [v];
const linhaPrincipal = v => lista(v).filter(e => e[1] > 1 && e[2] > 1).sort((a, b) => Math.abs(1 / a[1] - 1 / a[2]) - Math.abs(1 / b[1] - 1 / b[2]))[0]?.[0] ?? null;
const mediana = a => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

/* escada [[linha, pOver]] → pOver na linha L (exata ou interpolada no logit entre as vizinhas, se estiverem perto) */
export function escadaAt(lad, L, gap = 2) {
  if (!lad?.length) return null;
  const x = lad.find(e => e[0] === L); if (x) return x[1];
  const s = [...lad].sort((a, b) => a[0] - b[0]), lo = s.filter(e => e[0] < L).pop(), hi = s.find(e => e[0] > L);
  if (!lo || !hi || L - lo[0] > gap || hi[0] - L > gap) return null;
  return ex(lg(cl(lo[1])) + (L - lo[0]) / (hi[0] - lo[0]) * (lg(cl(hi[1])) - lg(cl(lo[1]))));
}
/* fontes de um jogador×mercado na foto de agora */
export function fontesDe(tick, k, kal, poly) {
  const eua = {}, mains = [];
  for (const b of EUA_BOOKS) {
    const v = tick?.[b]?.[k]; if (!v) continue;
    const m = linhaPrincipal(v); if (m != null) mains.push(m);
    for (const e of lista(v)) { const p = pOv(e); if (p != null) (eua[e[0]] ??= []).push(p); }
  }
  const E = Object.fromEntries(Object.entries(eua).map(([L, ps]) => [L, [r3(ps.reduce((s, p) => s + p, 0) / ps.length), ps.length]]));
  return { eua: E, main: mediana(mains), kal: kal ?? [], poly: poly ?? [] };
}
/* chance justa do UNDER na linha L: { p, desv, votos, fontes } ou null */
export function justoAt(F, L, mk) {
  const v = [], e = F.eua?.[L];
  if (e && e[1] >= 2) v.push({ f: 'EUA', p: 1 - e[0], n: e[1], w: e[1] >= 3 ? 2 : 1 });
  const k = escadaAt(F.kal, L, GAP[mk] ?? 2); if (k != null) v.push({ f: 'Kalshi', p: 1 - k, w: 1 });
  const q = F.poly?.find(x => x[0] === L); if (q) v.push({ f: 'Polymarket', p: 1 - q[1], w: 1 });
  if (!v.length) return null;
  const ps = v.map(x => x.p), votos = v.reduce((s, x) => s + x.w, 0);
  return { p: r3(v.reduce((s, x) => s + x.p * x.w, 0) / votos), desv: r3(Math.max(...ps) - Math.min(...ps)), votos,
    fontes: v.map(({ f, p, n }) => ({ f, p: r3(p), ...(n ? { n } : {}) })) };
}
/* movimento nas casas dos EUA entre a 1ª foto do dia e agora, para o lado do under */
export function movimento(abre, agora, k, L) {
  let caiu = 0, subiu = 0; const de = [], dd = [];
  for (const b of EUA_BOOKS) {
    const A = abre?.[b]?.[k], Z = agora?.[b]?.[k]; if (!A || !Z) continue;
    const ma = linhaPrincipal(A), mz = linhaPrincipal(Z);
    if (ma != null && mz != null && mz <= ma - 1) { caiu++; de.push(ma); }
    else if (ma != null && mz != null && mz >= ma + 1) subiu++;
    const pa = pOv(lista(A).find(e => e[0] === L)), pz = pOv(lista(Z).find(e => e[0] === L));
    if (pa != null && pz != null) dd.push(pa - pz); // over caiu = under subiu
  }
  return { caiu, subiu, de: mediana(de), dP: dd.length >= 2 ? r3(dd.reduce((s, x) => s + x, 0) / dd.length) : null, nP: dd.length };
}
/* uma entrada por jogador×mercado (ou null) */
export function cacaDe({ k, mk, abre, agora, kal, poly, C = CACA }) {
  const F = fontesDe(agora, k, kal, poly); if (F.main == null) return null;
  const M = movimento(abre, agora, k, F.main);
  let L = F.main, motivo = null, piso = false, J = null, de = null;
  if (M.caiu >= 2 && M.subiu === 0 && M.de != null && M.de > F.main) {
    motivo = 'linha'; L = M.de; de = M.de; J = justoAt(F, L, mk);
    if (!J || J.votos < C.votos) { J = justoAt(F, F.main, mk); piso = true; }
  } else if (M.dP != null && (M.dP >= C.mov || (M.caiu >= 1 && M.subiu === 0 && M.dP >= C.movMix))) { motivo = 'preco'; J = justoAt(F, L, mk); }
  if (!motivo || !C.motivos.includes(motivo) || !J || J.votos < C.votos || J.desv > C.desvMax || J.p < C.pMin || J.p > C.pMax) return null;
  const viz = [L - 1, L + 1].map(x => { const j = justoAt(F, x, mk); return j && j.desv <= C.desvMax ? [x, j.p, r3(1 / j.p)] : null; }).filter(Boolean);
  return { k, mk, L, p: J.p, om: r3(1 / J.p), oa: r3((1 + C.ev) / J.p), motivo, piso, de, agora: F.main, dP: M.dP, caiu: M.caiu,
    desv: J.desv, votos: J.votos, fontes: J.fontes, viz };
}
/* Polymarket (gamma /events): "Nome: Points O/U 14.5" → { "nome|MK": [[linha, pOver, spread]] } (meio do livro) */
const PM = { points: 'PTS', rebounds: 'REB', assists: 'AST', threes: '3PM' };
export function polyDe(events, C = CACA) {
  const out = {};
  for (const e of events ?? []) for (const m of e.markets ?? []) {
    const mk = PM[m.sportsMarketType]; if (!mk || m.closed) continue;
    const nome = String(m.question ?? '').split(':')[0], L = +m.line, bid = +m.bestBid, ask = +m.bestAsk;
    if (!nome || !Number.isFinite(L) || !(bid > 0) || !(ask > bid) || ask - bid > C.polySpread) continue;
    (out[nk(nome) + '|' + mk] ??= []).push([L, r3((bid + ask) / 2), r3(ask - bid)]);
  }
  return out;
}
/* Kalshi (public/data/kalshi.json) → { "nome|MK": [[linha, pOver]] }, só degraus com spread ≤ 5¢ */
export function kalDe(K, C = CACA) {
  const out = {};
  for (const x of K?.list ?? []) {
    const lad = Object.entries(x.lines ?? {}).filter(([L]) => !x.q?.[L] || x.q[L].s <= C.kalSpread).map(([L, p]) => [+L, +p]);
    if (lad.length) out[nk(x.name) + '|' + x.mk] = lad;
  }
  return out;
}
