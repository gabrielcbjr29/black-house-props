// Escada da 99play (19/11): os mercados de marcos (5+, 7+, 10+…), o duplo-duplo e o triplo-duplo que o leitor 1.2+ manda à
// parte (details[evento].extra = { markets, odds }). Sem dependências: usado pela coleta (Node) e pelo bot (Deno).
// Os nomes vêm em pt-BR (culture pt-BR). Como a 99play nomeia esses mercados ainda não foi visto ao vivo, o parser é
// tolerante: acha a estatística pelo nome do mercado, o jogador pelo childName (ou pelo nome do mercado/odd) e a linha
// pelo nome da odd ("10+" = mais de 9,5; "Mais de 9.5" = 9,5). Marco N+ = over de N−0,5.

export const normName = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

// ordem importa: triplo-duplo antes de "triplos"/"pontos"; 3 pontos antes de pontos
const STATS = [
  [/triplo[\s-]*duplo|triple[\s-]*double/i, 'TD'],
  [/duplo[\s-]*duplo|double[\s-]*double/i, 'DD'],
  [/assist/i, 'AST'],
  [/rebot|rebound/i, 'REB'],
  [/cestas?\s*de\s*3|3\s*pontos|tr[eê]s\s*pontos|three/i, '3PM'],
  [/pontos|points/i, 'PTS'],
];
/* estatística do mercado; null quando é combinado (ex.: "Pontos + Assistências") ou desconhecido */
export function statOf(name) {
  const s = String(name ?? ''); if (/\+\s*[a-zà-ú]/i.test(s.replace(/\d+\s*\+/g, ''))) return null; // "Pontos + Rebotes"
  for (const [rx, mk] of STATS) if (rx.test(s)) return mk;
  return null;
}
/* linha de uma odd de marco: "10+" → 9,5; "Mais de 9.5" / "Acima de 9,5" / "Over 9.5" → 9,5; "Sim"/"Yes" → 'sim' */
export function lineOf(oddName) {
  const s = String(oddName ?? '').trim();
  if (/^(sim|yes)$/i.test(s)) return 'sim';
  let m = /(\d+)\s*\+/.exec(s); if (m) return +m[1] - .5;
  m = /(mais de|acima de|over|\+)\s*(\d+(?:[.,]\d+)?)/i.exec(s); if (m) { const v = parseFloat(m[2].replace(',', '.')); return Number.isInteger(v) ? v - .5 : v; }
  m = /(\d+)\s*(ou mais|or more)/i.exec(s); if (m) return +m[1] - .5;
  return null;
}
const playerOf = (m, oddName) => m.childName || String(m.name ?? '').split(/\s[-–:|]\s/)[0] || String(oddName ?? '').replace(/\s*\d+\s*\+.*$/, '');

/* foto do leitor → { normName: { name, AST: {9.5: 5.8, …}, REB: {…}, PTS: {…}, '3PM': {…}, DD: 6.0, TD: 40 } } */
export function parseLadder99(payload) {
  const out = {};
  for (const d of Object.values(payload?.details ?? {})) {
    const X = d?.extra; if (!X?.markets?.length) continue;
    const odds = new Map((X.odds ?? []).map(o => [o.id, o]));
    for (const m of X.markets) {
      const mk = statOf(m.name); if (!mk) continue;
      for (const id of (m.desktopOddIds ?? []).flat()) {
        const o = odds.get(id); if (!o || o.oddStatus !== 0 || !(+o.price > 1)) continue;
        const ln = lineOf(o.name); if (ln == null) continue;
        const who = playerOf(m, o.name), k = normName(who); if (!k) continue;
        const P = out[k] ??= { name: who };
        if (mk === 'DD' || mk === 'TD') { if (ln === 'sim') P[mk] = +o.price; continue; }
        if (ln === 'sim') continue;
        (P[mk] ??= {})[ln] = +o.price;
      }
    }
  }
  return out;
}
