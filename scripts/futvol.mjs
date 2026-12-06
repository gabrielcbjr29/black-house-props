// Motor do futebol do canal ODD VIP (06/12, pedido do dono: "projeto de volume, sem EV, o mais assertivo possível";
// mercados: gols mais/menos no jogo e no 1º tempo e ambas marcam). Só linhas da 99play (o leitor manda a cada 30 min).
// Nota (0–1) de cada linha:
//   sequência (70%): para cada time, 40% últimos 10, 25% últimos 5, 20% últimos 20 e 15% em casa/fora (mandante nos
//     jogos em casa, visitante nos jogos fora); a nota é a média dos dois times. Jogos de todas as competições do
//     histórico do Black House Futebol (ligas + copas da UEFA).
//   matchup (30%): Poisson com o ataque de um × a defesa do outro (média de gols feitos de A e sofridos por B nos
//     últimos 10; 1º tempo com os gols do 1º tempo). É o "time que faz mais × time que cede mais".
// Pisos: 8+ jogos de cada time, cada time 60%+ nos últimos 10, os dois juntos 70%+, Poisson 50%+.
// 1 linha por jogo, odd do canal (padrão 1,40–2,30), até cfg.max.
export const FUT_MK = { GOLS: 'gols', GOLS1T: 'gols no 1º tempo', BTTS: 'ambas marcam', BTTS1T: 'ambas marcam no 1º tempo' };
export const LEAGUE_ID = { 'Premier League': 39, 'La Liga': 140, 'Serie A': 135, 'Bundesliga': 78, 'Ligue 1': 61, 'Brasileirão': 71, 'Champions League': 2, 'Europa League': 3, 'Conference League': 848 };
export const HIST_PREFIX = { 39: 'PL', 140: 'LL', 135: 'SA', 78: 'BL', 61: 'L1', 71: 'BR', 2: 'UCL', 3: 'UEL', 848: 'UECL' };
export const FUT_DEF = { max: 10, oddMin: 1.4, oddMax: 2.3, mercados: null, lado: 'ambos' };
const r3 = x => Math.round(x * 1000) / 1000;
export const mkTxt = l => /^BTTS/.test(l.mk) ? `${FUT_MK[l.mk]} ${l.side === 'u' ? 'não' : 'sim'}` : `${FUT_MK[l.mk] ?? l.mk} ${l.side === 'u' ? 'menos' : 'mais'} ${String(l.line).replace('.', ',')}`;

// ---------- nomes: 99play (português) × API-Football (inglês) ----------
const STOP = new Set(['fc', 'cf', 'ac', 'sc', 'sv', 'afc', 'ssc', 'as', 'us', 'rc', 'cd', 'ud', 'sd', 'ca', 'club', 'de', 'del', 'la', 'le', 'les', 'the', 'and', 'calcio', 'vfb', 'vfl', 'tsg', 'fk', 'sk', 'bk', 'if', 'stade', 'olympique']);
// nomes em português da 99play → como aparecem na API-Football (depois de tirar acentos)
const ALIAS = { munique: 'munchen', milao: 'milan', internazionale: 'inter', napoles: 'napoli', wolverhampton: 'wolves', lisboa: 'lisbon', colonia: 'koln', moguncia: 'mainz', marselha: 'marseille', lion: 'lyon', brest: 'brestois', sevilha: 'sevilla', vigo: 'celta', psg: 'paris', gladbach: 'monchengladbach', frankfurt: 'frankfurt' };
export const toks = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)
  .filter(t => t.length >= 3 && !STOP.has(t)).map(t => ALIAS[t] ?? t);
export function nameSim(a, b) {
  const A = toks(a), B = toks(b); if (!A.length || !B.length) return 0;
  let hit = 0; for (const t of A) if (B.some(u => u === t || (t.length >= 4 && u.length >= 4 && (u.startsWith(t) || t.startsWith(u))))) hit++;
  return hit / Math.min(A.length, B.length);
}
/* jogo do slate do futebol para um jogo da 99play: mesma liga, até 40 min de diferença no horário, melhor soma de nomes */
export function matchGame(g99, games) {
  const lg = LEAGUE_ID[g99.league], t = Date.parse(g99.utc);
  const c = games.filter(g => (!lg || g.lg === lg) && Math.abs(Date.parse(g.utc) - t) <= 40 * 6e4)
    .map(g => ({ g, s: nameSim(g99.home, g.home.name) + nameSim(g99.away, g.away.name) })).sort((a, b) => b.s - a.s);
  if (!c.length) return null;
  if (c.length === 1 && c[0].s >= .5) return c[0].g;
  return c[0].s >= 1 && (c.length === 1 || c[0].s > c[1].s) ? c[0].g : null;
}

// ---------- histórico ----------
/* jogos de cada time (todas as competições), do mais novo para o mais velho: gf/ga e gf1/ga1 (1º tempo), em casa? */
export function teamHistory(rows) {
  const T = new Map(), seen = new Set();
  for (const m of rows) {
    if (!m?.g || m.g[0] == null || seen.has(m.id)) continue; seen.add(m.id);
    const g1 = Array.isArray(m.g1) && m.g1[0] != null ? m.g1 : null;
    for (const [team, home] of [[m.h, true], [m.a, false]]) {
      const i = home ? 0 : 1;
      if (!T.has(team)) T.set(team, []);
      T.get(team).push({ d: m.d, home, gf: m.g[i], ga: m.g[1 - i], gf1: g1?.[i] ?? null, ga1: g1?.[1 - i] ?? null });
    }
  }
  for (const xs of T.values()) xs.sort((a, b) => Date.parse(b.d) - Date.parse(a.d));
  return T;
}
const ht = mk => /1T$/.test(mk);
/* a linha bateu nesse jogo? (lado mais/sim) — null quando falta o 1º tempo */
export function overHit(m, mk, line) {
  const f = ht(mk) ? m.gf1 : m.gf, a = ht(mk) ? m.ga1 : m.ga;
  if (f == null || a == null) return null;
  return /^BTTS/.test(mk) ? f > 0 && a > 0 : f + a > line;
}
const rateOf = (xs, mk, line, side) => { const v = xs.map(m => overHit(m, mk, line)).filter(x => x != null); const h = v.filter(x => side === 'u' ? !x : x).length; return { h, n: v.length, r: v.length ? h / v.length : null }; };
const pois = (k, lam) => { let p = Math.exp(-lam), s = p; for (let i = 1; i <= k; i++) { p *= lam / i; s += p; } return s; }; // P(X ≤ k)
const avg = (xs, f) => { const v = xs.map(f).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
/* chance pelo Poisson (ataque × defesa) da linha no lado pedido */
export function poisson(H, A, mk, line, side) {
  const h10 = H.slice(0, 10), a10 = A.slice(0, 10), f = ht(mk) ? 'gf1' : 'gf', g = ht(mk) ? 'ga1' : 'ga';
  const aH = avg(h10, m => m[f]), dH = avg(h10, m => m[g]), aA = avg(a10, m => m[f]), dA = avg(a10, m => m[g]);
  if ([aH, dH, aA, dA].some(x => x == null)) return null;
  const lh = Math.max(.05, (aH + dA) / 2), la = Math.max(.05, (aA + dH) / 2);
  const over = /^BTTS/.test(mk) ? (1 - Math.exp(-lh)) * (1 - Math.exp(-la)) : 1 - pois(Math.floor(line), lh + la);
  return { p: side === 'u' ? 1 - over : over, lh: r3(lh), la: r3(la) };
}
/* nota de uma linha (sequência dos dois times + Poisson); null se não passa nos pisos */
export function futScore(H, A, mk, line, side) {
  if ((H?.length ?? 0) < 8 || (A?.length ?? 0) < 8) return null;
  const team = (xs, venue) => {
    const l10 = rateOf(xs.slice(0, 10), mk, line, side), l5 = rateOf(xs.slice(0, 5), mk, line, side), l20 = rateOf(xs.slice(0, 20), mk, line, side);
    const vv = rateOf(xs.filter(m => m.home === venue).slice(0, 10), mk, line, side);
    if (l10.n < 8 || l10.r == null) return null;
    const s = .4 * l10.r + .25 * (l5.r ?? l10.r) + .2 * (l20.r ?? l10.r) + .15 * (vv.n >= 4 ? vv.r : l10.r);
    return { s, l10, l5, vv };
  };
  const h = team(H, true), a = team(A, false); if (!h || !a) return null;
  if (h.l10.r < .6 || a.l10.r < .6) return null;
  const j = (h.l10.h + a.l10.h) / (h.l10.n + a.l10.n); if (j < .7) return null;
  const pz = poisson(H, A, mk, line, side); if (!pz || pz.p < .5) return null;
  const seq = (h.s + a.s) / 2;
  return { sc: r3(.7 * seq + .3 * pz.p), seq: r3(seq), pz: r3(pz.p), lh: pz.lh, la: pz.la, l10: [h.l10.h + a.l10.h, h.l10.n + a.l10.n], hl: [h.l10.h, h.l10.n], al: [a.l10.h, a.l10.n], l5: [h.l5.h + a.l5.h, h.l5.n + a.l5.n] };
}

// ---------- pauta ----------
const hm = t => new Date(t).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function futCaption(x) {
  return `⚽ <b>${esc(x.home)} x ${esc(x.away)}</b>\n🏆 ${esc(x.league)} · ${hm(x.tip)}\n🎯 <b>${esc(mkTxt(x))}</b> @${x.odd.toFixed(2).replace('.', ',')}\n📊 Últimos 10 dos dois times: ${x.l10[0]}/${x.l10[1]}\n💰 {UN}\n\n{LINK}`;
}
/* todas as linhas da 99play que passam nos pisos, com o jogo do slate do futebol (para o histórico e a correção) */
export function futPool({ fut, games, hist, now = Date.now(), files = {} }) {
  const out = [], gm = new Map();
  for (const l of fut?.lines ?? []) {
    if (!FUT_MK[l.mk] || !(Date.parse(l.utc) > now)) continue;
    const gk = `${l.home}|${l.away}|${l.utc}`;
    if (!gm.has(gk)) gm.set(gk, matchGame(l, games));
    const g = gm.get(gk); if (!g) continue;
    const sc = futScore(hist.get(g.home.id), hist.get(g.away.id), l.mk, +l.line, l.side); if (!sc) continue;
    out.push({ key: `f${g.id}-${l.mk}-${l.line}-${l.side}`, pid: `fx${g.id}`, sp: 'fut', fx: g.id, lg: g.lg, hf: files[g.lg] ?? null, game: `fx${g.id}`,
      name: `${l.home} x ${l.away}`, team: l.home, opp: l.away, home: l.home, away: l.away, league: l.league, ev: l.ev ?? null,
      mk: l.mk, side: l.side, line: +l.line, odd: +l.odd, p: Math.min(.95, sc.sc), ...sc, edge: 0, tip: new Date(Date.parse(l.utc)).toISOString(), t9: fut.at ?? null, sq: null });
  }
  return out.sort((a, b) => b.sc - a.sc || a.odd - b.odd);
}
const fits = (x, c) => x.odd >= c.oddMin && x.odd <= c.oddMax && (!c.mercados?.length || c.mercados.includes(x.mk)) && (c.lado === 'ambos' || x.side === c.lado);
/* pauta de cada canal de futebol: 1 linha por jogo; jogos já entregues hoje (posted) ficam de fora; canais não dividem jogo */
export function futPlan({ pool, chans, posted = [] }) {
  const used = new Set(posted.flatMap(p => (p.legs ?? []).map(l => l.pid))), out = {};
  for (const c of chans) {
    const cfg = { ...FUT_DEF, ...(c.cfg ?? {}) }, mine = posted.filter(p => p.canal_id === c.id && p.kind === 'simples').length;
    const S = [];
    for (const x of pool) {
      if (S.length >= Math.max(0, cfg.max - mine)) break;
      if (used.has(x.pid) || !fits(x, cfg)) continue;
      used.add(x.pid); S.push({ ...x, cap: futCaption(x) });
    }
    out[c.id] = { modo: 'futebol', singles: S.map(x => ({ ...x, img: null, img365: null })), multis: [] };
  }
  return out;
}
const HIST_RAW = 'https://raw.githubusercontent.com/gabrielcbjr29/black-house-futebol/main/';
/* baixa o slate e o histórico do Black House Futebol (público) e as linhas de gols da 99play (c99-ingest, com o OIDC) */
export async function futLoad({ oidc = {}, now = Date.now() } = {}) {
  const get = (u, h = {}) => fetch(u, { headers: h }).then(r => r.ok ? r.text() : null).catch(() => null);
  const fut = JSON.parse(await get('https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/c99-ingest?fut=1', oidc) ?? 'null');
  const slate = JSON.parse(await get(HIST_RAW + 'public/data/slate.json') ?? 'null');
  const y = new Date(now).getUTCFullYear(), seasons = [y - 1, y], rows = [], files = {};
  for (const [lg, pre] of Object.entries(HIST_PREFIX)) for (const s of seasons) {
    const t = await get(`${HIST_RAW}data/hist/${pre}-${s}.ndjson`); if (!t) continue;
    files[lg] = `${pre}-${s}`; // a temporada mais nova que existe (é nela que o jogo de hoje entra)
    for (const ln of t.split('\n')) { if (!ln.trim()) continue; try { rows.push(JSON.parse(ln)); } catch { /* linha quebrada */ } }
  }
  return { fut, games: slate?.games ?? [], hist: teamHistory(rows), files };
}
