// Preço justo pelas casas dos EUA (04/12, pedido do dono: The Odds API paga em todo o projeto).
// FanDuel, DraftKings, Pinnacle e Novig: chance sem margem (multiplicativa) de cada casa na MESMA linha, média das que
// têm a linha (mínimo 2). Usado pelo radar do +EV (função ev-radar), pelo bot principal (bot.json: pe/ne/ee) e pelo Under.
// eua.json (coleta): { gen, l: { "nome|MK": [[linha, chanceOver, nCasas, quando], ...] } }
export const EUA_BOOKS = ['fanduel', 'draftkings', 'pinnacle', 'novig'];
export const EUA_TITLES = { FanDuel: 'fanduel', DraftKings: 'draftkings', Pinnacle: 'pinnacle', Novig: 'novig' };
export const EUA_MIN = 2;
// 05/12 (pedido do dono: top 3 casas com a melhor odd): leitura ampla de 20 casas (2 grupos de 10 = 2 créditos por mercado)
export const WIDE_BOOKS = ['fanduel', 'draftkings', 'betmgm', 'williamhill_us', 'fanatics', 'espnbet', 'betrivers', 'hardrockbet', 'ballybet', 'fliff',
  'betonlineag', 'bovada', 'betus', 'lowvig', 'mybookieag', 'pinnacle', 'novig', 'prophetx', 'betopenly', 'betfair_ex_eu'];
export const BOOK_NAME = { fanduel: 'FanDuel', draftkings: 'DraftKings', betmgm: 'BetMGM', williamhill_us: 'Caesars', fanatics: 'Fanatics', espnbet: 'theScore Bet',
  betrivers: 'BetRivers', hardrockbet: 'Hard Rock', ballybet: 'Bally Bet', fliff: 'Fliff', betonlineag: 'BetOnline', bovada: 'Bovada', betus: 'BetUS', lowvig: 'LowVig',
  mybookieag: 'MyBookie', pinnacle: 'Pinnacle', novig: 'Novig', prophetx: 'ProphetX', betopenly: 'BetOpenly', betfair_ex_eu: 'Betfair' };
/* melhores odds de uma foto ampla: { "nome|MK": { linha: { o: [[casa, odd]×3], u: [...] } } } */
export function topOdds(data, n = 3) {
  const m = {};
  for (const [b, keys] of Object.entries(data ?? {})) {
    if (b.startsWith('_')) continue;
    for (const [k, v] of Object.entries(keys ?? {})) for (const e of (Array.isArray(v?.[0]) ? v : [v])) {
      const L = (m[k] ??= {})[e[0]] ??= { o: [], u: [] };
      if (e[1] > 1) L.o.push([b, e[1]]); if (e[2] > 1) L.u.push([b, e[2]]);
    }
  }
  for (const k in m) for (const L in m[k]) for (const sd of ['o', 'u']) m[k][L][sd] = m[k][L][sd].sort((a, b) => b[1] - a[1]).slice(0, n);
  return m;
}
/* top 3 do lado na linha: [[casa, odd], ...] ou [] */
export const bestAt = (E, name, mk, L, side) => E?.m?.[nk(name) + '|' + mk]?.[+L]?.[side] ?? [];
export const nk = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z]/g, '');
export const pOverOf = (o, u) => o > 1 && u > 1 ? (1 / o) / (1 / o + 1 / u) : null;
const r3 = x => Math.round(x * 1e3) / 1e3;

/* por linha: { linha: { casa: [o, u] } } → [[linha, pOver, n]] (só linhas com EUA_MIN casas) */
export function fairLines(byLine) {
  const out = [];
  for (const [L, books] of Object.entries(byLine)) {
    const ps = Object.values(books).map(([o, u]) => pOverOf(o, u)).filter(p => p != null);
    if (ps.length >= EUA_MIN) out.push([+L, r3(ps.reduce((s, p) => s + p, 0) / ps.length), ps.length]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}
/* foto do radar (ev_ticks.data: { casa: { "nome|MK": [[linha, o, u], ...] } }) → { "nome|MK": { linha: { casa: [o, u] } } } */
export function fromTick(data) {
  const m = {};
  for (const b of EUA_BOOKS) for (const [k, v] of Object.entries(data?.[b] ?? {})) {
    const arr = Array.isArray(v?.[0]) ? v : [v];
    for (const e of arr) if (e?.[1] > 1 && e?.[2] > 1) ((m[k] ??= {})[e[0]] ??= {})[b] = [e[1], e[2]];
  }
  return m;
}
/* linhas cruas da coleta (oddsapi.js parseEventOdds: [{name, mk, line, books: {Título: {o, u}}}]) → mesmo formato */
export function fromLines(lines) {
  const m = {};
  for (const l of lines ?? []) for (const [t, b] of Object.entries(l.books ?? {})) {
    const id = EUA_TITLES[t]; if (!id || !(b?.o > 1 && b?.u > 1)) continue;
    ((m[nk(l.name) + '|' + l.mk] ??= {})[l.line] ??= {})[id] = [b.o, b.u];
  }
  return m;
}
/* chance justa do lado na linha L, a partir do eua.json: { p, n, at } ou null */
export function euaAt(E, name, mk, L, side) {
  const v = E?.l?.[nk(name) + '|' + mk]; if (!v) return null;
  const x = v.find(e => e[0] === +L); if (!x) return null;
  return { p: r3(side === 'o' ? x[1] : 1 - x[1]), n: x[2], at: x[3] ?? E.gen };
}
