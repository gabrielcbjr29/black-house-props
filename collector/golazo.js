// Golazo (29/11): props de NBA da exchange Golazo (golazo44.com, sobre a 4casters). A chave fica só na bot_config;
// quem lê a API é a função `golazo` do Supabase. Aqui a coleta chama a função com o token OIDC da rodada do Actions.
// Saída (public/data/golazo.json): { date, gen, lines: [{ name, mk, line, o, u, lo, lu, teams, start }] }
//   o/u = melhor odd (decimal) para quem pega mais/menos; lo/lu = dinheiro disponível nessa odd.
import { getJSON, oidcHeaders } from './http.js';

export const GOLAZO_URL = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/golazo?props=1';
export async function fetchGolazo({ date, log = console.log, get = getJSON } = {}) {
  const headers = await oidcHeaders('black-house-golazo');
  if (!headers.Authorization) { log('  Golazo: sem token OIDC (fora do Actions); pulei'); return null; }
  const r = await get(GOLAZO_URL, { timeout: 60000, headers, retries: 1 });
  if (!r?.ok) { log(`  Golazo: ${r?.erro ?? 'sem resposta'}`); return null; }
  log(`  Golazo: ${r.mercados} mercados, ${r.lines.length} linhas`);
  return { date, gen: r.gen, lines: r.lines };
}

/* chance sem margem da Golazo num lado e linha (só com os dois lados na mesma linha) e a melhor odd do lado */
export function golazoAt(list, line, side) {
  const x = (list ?? []).find(l => l.line === line); if (!x) return null;
  const odd = side === 'o' ? x.o : x.u, liq = side === 'o' ? x.lo : x.lu;
  let p = null;
  if (x.o > 1 && x.u > 1) { const a = 1 / x.o, b = 1 / x.u; p = (side === 'o' ? a : b) / (a + b); }
  return { odd: odd > 1 ? odd : null, liq, p, spread: x.o > 1 && x.u > 1 ? 1 / x.o + 1 / x.u - 1 : null };
}
