// Preço justo pelas casas dos EUA (04/12, pedido do dono: The Odds API paga em todo o projeto).
// FanDuel, DraftKings, Pinnacle e Novig: chance sem margem (multiplicativa) de cada casa na MESMA linha, média das que
// têm a linha (mínimo 2). Usado pelo radar do +EV (função ev-radar), pelo bot principal (bot.json: pe/ne/ee) e pelo Under.
// eua.json (coleta): { gen, l: { "nome|MK": [[linha, chanceOver, nCasas, quando], ...] } }
export const EUA_BOOKS = ['fanduel', 'draftkings', 'pinnacle', 'novig'];
export const EUA_TITLES = { FanDuel: 'fanduel', DraftKings: 'draftkings', Pinnacle: 'pinnacle', Novig: 'novig' };
export const EUA_MIN = 2;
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
