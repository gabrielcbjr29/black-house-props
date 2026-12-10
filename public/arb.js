// ⚖️ Arbitragem 99play × Golazo (10/12, pedido do dono; ideia do Upside). Mesma linha, lados opostos nas duas casas:
// um lado na 99play e o outro na Golazo pagam juntos mais do que custam, então o lucro é garantido seja qual for o
// resultado. Jogador que não joga anula nas duas casas e linha exata é push na Golazo (linhas ,5 não empatam).
// A Golazo cobra 1% sobre a aposta aceita: entra no custo. Teste nos dados de 04–10/12: 63 casos, 17 com 2%+ (2 a 3
// por dia), a maioria "under na 99play + over na Golazo".
import { nk } from './eua.js';

export const ARB = { com: .01, min: .02, liqMin: 25, lidoMax: 75, leadMin: 10 };

/* custo para garantir retorno 1 (sem a comissão a margem seria 1/(1/a+1/b)−1) */
export function arbDe(odd99, oddG, com = ARB.com) {
  if (!(odd99 > 1) || !(oddG > 1)) return null;
  const custo = 1 / odd99 + (1 + com) / oddG;
  return { margem: Math.round((1 / custo - 1) * 1e4) / 1e4, custo };
}
/* quanto apostar em cada casa para o mesmo retorno, dado o valor na 99play */
export function divisao(s99, odd99, oddG, com = ARB.com) {
  const ret = s99 * odd99, sg = ret / oddG, custo = s99 + sg * (1 + com);
  return { s99, sg: Math.round(sg * 100) / 100, ret: Math.round(ret * 100) / 100, custo: Math.round(custo * 100) / 100, lucro: Math.round((ret - custo) * 100) / 100 };
}
/* 10/12 (pedido do dono: calculadora com o valor total, padrão R$ 300): divide o TOTAL entre as duas casas para o
   mesmo retorno; a comissão de 1% da Golazo sai desse total */
export function divisaoTotal(total, odd99, oddG, com = ARB.com) {
  const s99 = total / (1 + (1 + com) * odd99 / oddG), sg = s99 * odd99 / oddG, ret = s99 * odd99, r2 = x => Math.round(x * 100) / 100;
  return { total: r2(total), s99: r2(s99), sg: r2(sg), com: r2(sg * com), ret: r2(ret), lucro: r2(ret - total), margem: ret / total - 1 };
}
/* l99 = ev99.json (.l: [pid, nome, time, adv, jogo, tipUtc, mk, L, oO, oU, lido, st]); g = linhas da Golazo ({name, mk, line, o, u, lo, lu, teams, start}) */
export function arbitragens(l99, g, { now = Date.now(), C = ARB } = {}) {
  const G = new Map(); for (const x of g ?? []) { const k = nk(x.name) + '|' + x.mk + '|' + x.line; G.set(k, x); }
  const out = [];
  for (const r of l99 ?? []) {
    const [pid, nome, time, adv, jogo, tip, mk, L, oO, oU, lido] = r;
    if (!tip || Date.parse(tip) - now < C.leadMin * 6e4) continue;
    if (lido && now - Date.parse(lido) > C.lidoMax * 6e4) continue; // leitura velha da 99play: a odd pode ter mudado
    const x = G.get(nk(nome) + '|' + mk + '|' + L); if (!x) continue;
    for (const [lado99, odd99, oddG, liq] of [['o', +oO, x.u, x.lu], ['u', +oU, x.o, x.lo]]) {
      const a = arbDe(odd99, oddG, C.com); if (!a || a.margem < C.min || !(liq >= C.liqMin)) continue;
      out.push({ k: nk(nome) + '|' + mk, pid, name: nome, team: time, opp: adv, game: jogo, tip, mk, line: L, lado99, odd99, oddG, liq, margem: a.margem, lido });
    }
  }
  return out.sort((a, b) => b.margem - a.margem);
}
