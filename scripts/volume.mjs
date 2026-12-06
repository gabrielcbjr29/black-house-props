// Modo VOLUME dos canais (06/12, pedido do dono: "projeto de volume, não tem como ser +EV, mas quero que seja o mais
// assertivo possível"). Sem EV nenhum: escolhe pela sequência (últimos 10, últimos 5, temporada, contra o adversário)
// e pelo matchup (defesa que cede mais para o over, que cede menos para o under). Só linhas da 99play com odd fresca.
//   Individuais: 1 por jogador, ordem pela nota de sequência, odd do canal (padrão 1,40–2,30), até cfg.max por canal.
//   Bingos: escada de múltiplas por faixa de odd (padrão 5–10, 10–20, 20–30, 30–50, 50–100), pernas com a melhor
//   sequência, jogador sem repetir dentro do bingo, até 3 pernas por jogo; cada faixa sai no seu horário.
// Os canais em modo volume dividem o mesmo pool (rodízio, como no hub): dois canais nunca recebem o mesmo jogador.
const STALE_H = 2;
export const BINGOS = [[5, 10], [10, 20], [20, 30], [30, 50], [50, 100]];
export const VOL_DEF = { max: 10, oddMin: 1.4, oddMax: 2.3, legMin: 1.2, legMax: 2.1, mercados: null, lado: 'ambos' };
const rate = a => a?.[1] ? a[0] / a[1] : null;
const r3 = x => Math.round(x * 1000) / 1000;

/* nota de sequência (0–1): 40% últimos 10, 25% últimos 5, 20% temporada, 15% contra o adversário (2+ jogos; senão vale
   o L10), mais até ±5 pontos pelo matchup (rank da defesa na posição × estatística: 1 = cede menos, 30 = cede mais) */
export function seqScore(r) {
  const h10 = rate(r.l10), h5 = rate(r.l5) ?? h10, hs = rate(r.ss) ?? h10, hv = r.hh?.[1] >= 2 ? rate(r.hh) : h10;
  if (h10 == null) return null;
  let s = .4 * h10 + .25 * h5 + .2 * hs + .15 * hv;
  const of = r.dv?.of || 30, m = r.dv?.r ? (r.s === 'o' ? r.dv.r - (of + 1) / 2 : (of + 1) / 2 - r.dv.r) / ((of - 1) / 2) : 0;
  return { s: r3(s + .05 * m), m: r3(m), h10, h5, hs, hv };
}
/* todas as linhas da 99play do dia (os dois lados: rows + trend) que passam o piso de sequência */
export function volumePool({ bot, slate, events = {}, now = Date.now(), oddMin = 1.2, oddMax = 2.3 }) {
  const gameOf = {};
  for (const g of slate?.games ?? []) for (const t of [g.home, g.away]) gameOf[t] = g;
  const out = [];
  for (const r of [...(bot?.rows ?? []), ...(bot?.trend ?? [])]) {
    if (!r.c9 || !(r.d >= oddMin && r.d <= oddMax) || (r.mn ?? 0) < 22 || (r.st && r.st !== 'ok')) continue;
    if (!(r.l10?.[1] >= 8 && r.l10[0] / r.l10[1] >= .7 && (r.l5?.[0] ?? 0) >= 4)) continue;
    const g = gameOf[r.t]; if (!g?.timeUTC || Date.parse(g.timeUTC) <= now) continue;
    if (r.t9 && (now - Date.parse(r.t9)) / 36e5 >= STALE_H) continue;
    const sc = seqScore(r); if (!sc || sc.hs < .5 || sc.m < -.4) continue; // temporada abaixo de 50% ou matchup muito contra: fora
    out.push({ key: `${r.id}-${r.m}-${r.s}`, pid: r.id, name: r.n, team: r.t, opp: r.o, away: g.away, home: g.home, game: g.id, ev: events[g.id] ?? null,
      mk: r.m, side: r.s, line: +r.l, odd: +r.d, p: r3(Math.min(.95, sc.s)), sc: sc.s, mu: sc.m, l10: r.l10, l5: r.l5, edge: 0, tip: g.timeUTC, sq: r.sq ?? null, t9: r.t9 ?? null });
  }
  const seen = new Set(); // a mesma linha pode vir em rows e trend
  return out.filter(x => !seen.has(x.key) && seen.add(x.key)).sort((a, b) => b.sc - a.sc || a.odd - b.odd);
}
const fitsV = (x, c, leg = false) => x.odd >= (leg ? c.legMin : c.oddMin) && x.odd <= (leg ? c.legMax : c.oddMax)
  && (!c.mercados?.length || c.mercados.includes(x.mk)) && (leg || c.lado === 'ambos' || x.side === c.lado);

/* um bingo na faixa [lo, hi]: pernas na ordem da nota (com desconto para perna já usada em outro bingo do dia),
   para de somar assim que entra na faixa (quanto menos pernas, maior a chance) */
export function buildBingo(pool, lo, hi, { uses = new Map(), maxPerGame = 3, maxLegs = 12, sigs = new Set() } = {}) {
  const order = pool.map(x => ({ x, k: x.sc - .04 * (uses.get(x.key) ?? 0) })).sort((a, b) => b.k - a.k).map(o => o.x);
  for (let start = 0; start < Math.min(order.length, 6); start++) { // se a primeira tentativa repetir um bingo já feito, começa da próxima perna
    const legs = [], games = new Map(), pids = new Set(); let odd = 1;
    for (const x of [...order.slice(start), ...order.slice(0, start)]) {
      if (odd >= lo || legs.length >= maxLegs) break;
      if (pids.has(x.pid) || (games.get(x.game) ?? 0) >= maxPerGame || odd * x.odd > hi) continue;
      legs.push(x); pids.add(x.pid); games.set(x.game, (games.get(x.game) ?? 0) + 1); odd *= x.odd;
    }
    if (odd < lo || legs.length < 2) continue;
    const sig = legs.map(l => l.key).sort().join('|'); if (sigs.has(sig)) continue;
    // prob = produto das notas (cada uma limitada a 95%): só para ordenar e mostrar ao dono, não é chance calibrada
    return { legs: legs.sort((a, b) => Date.parse(a.tip) - Date.parse(b.tip)), odd: Math.round(odd * 100) / 100, prob: r3(legs.reduce((p, l) => p * Math.min(.95, l.sc), 1)), sig };
  }
  return null;
}
const slotOf = i => [12, 14, 16, 17, 18][i] ?? 18; // horário (Brasília) a partir do qual cada faixa sai

/* pauta dos canais em modo volume. chans = [{ id, cfg }]; posted = channel_posts de hoje ({ canal_id, kind, pkey, band, legs }) */
export function volumePlan({ bot, slate, events = {}, chans, posted = [], now = Date.now() }) {
  const pool = volumePool({ bot, slate, events, now });
  const C = chans.map(c => ({ id: c.id, cfg: { ...VOL_DEF, ...(c.cfg ?? {}) } }));
  const out = Object.fromEntries(C.map(c => [c.id, { singles: [], multis: [], modo: 'volume' }]));
  // ---- individuais: rodízio entre os canais, jogador nunca repete entre canais nem no mesmo canal
  const takenP = new Set(posted.filter(p => p.kind === 'simples').flatMap(p => (p.legs ?? []).map(l => String(l.pid))));
  const st = Object.fromEntries(C.map(c => [c.id, { need: Math.max(0, (+c.cfg.max || 10) - posted.filter(p => p.canal_id === c.id && p.kind === 'simples').length),
    done: new Set(posted.filter(p => p.canal_id === c.id).map(p => p.pkey)) }]));
  for (let r = 0, moved = true; moved; r++) {
    moved = false;
    for (let i = 0; i < C.length; i++) {
      const c = C[(i + r) % C.length], k = st[c.id]; if (out[c.id].singles.length >= k.need) continue;
      const x = pool.find(x => !takenP.has(String(x.pid)) && !k.done.has(x.key) && fitsV(x, c.cfg));
      if (!x) continue;
      takenP.add(String(x.pid)); out[c.id].singles.push(x); moved = true;
    }
  }
  // ---- bingos: cada canal a sua escada; perna já usada (no dia, em qualquer canal) perde nota, bingo igual nunca sai
  const uses = new Map(), sigs = new Set();
  for (const p of posted.filter(p => p.kind === 'multipla')) { for (const l of p.legs ?? []) { const k = `${l.pid}-${l.mk}-${l.side}`; uses.set(k, (uses.get(k) ?? 0) + 1); } sigs.add((p.legs ?? []).map(l => `${l.pid}-${l.mk}-${l.side}`).sort().join('|')); }
  const bands = c => (Array.isArray(c.cfg.bingos) ? c.cfg.bingos : BINGOS).map(([lo, hi], i) => ({ lo, hi, band: `bingo${lo}-${hi}`, slot: slotOf(i) }));
  const maxB = Math.max(0, ...C.map(c => bands(c).length));
  for (let i = 0; i < maxB; i++) for (const c of C) {
    const b = bands(c)[i]; if (!b) continue;
    if (posted.some(p => p.canal_id === c.id && p.kind === 'multipla' && p.band === b.band)) continue;
    const legs = pool.filter(x => fitsV(x, c.cfg, true));
    const B = buildBingo(legs, b.lo, b.hi, { uses, sigs });
    if (!B) continue;
    sigs.add(B.sig); for (const l of B.legs) uses.set(l.key, (uses.get(l.key) ?? 0) + 1);
    out[c.id].multis.push({ key: `m${b.band}-` + B.legs.map(l => l.key).join('.'), band: b.band, lado: 'm', slot: b.slot, odd: B.odd, prob: B.prob, legs: B.legs });
  }
  return { pool: pool.length, canais: out };
}
