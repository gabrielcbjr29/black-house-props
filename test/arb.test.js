import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arbDe, divisao, divisaoTotal, arbitragens } from '../public/arb.js';

test('arbitragem: margem com a comissão de 1% da Golazo', () => {
  const a = arbDe(1.83, 2.53); assert.ok(a.margem > .05 && a.margem < .06);   // 1/(1/1,83 + 1,01/2,53) − 1 ≈ 5,5%
  assert.ok(arbDe(1.9, 1.9).margem < 0);
  const d = divisao(100, 1.83, 2.53); assert.equal(d.ret, 183); assert.ok(Math.abs(d.sg - 72.33) < .01); assert.ok(d.lucro > 9 && d.lucro < 10.5);
});
test('arbitragem: acha os dois lados, respeita leitura velha, jogo começando e liquidez', () => {
  const now = Date.parse('2026-12-10T20:00:00Z'), tip = '2026-12-11T00:00:00Z', lido = '2026-12-10T19:30:00Z';
  const l99 = [[1, 'Nikola Vucevic', 'CHI', 'BOS', 'CHI@BOS', tip, 'REB', 9.5, 2.0, 1.83, lido]];
  const g = [{ name: 'NIKOLA VUCEVIC', mk: 'REB', line: 9.5, o: 2.53, u: 1.5, lo: 300, lu: 50 }];
  const A = arbitragens(l99, g, { now });
  assert.equal(A.length, 1); assert.equal(A[0].lado99, 'u'); assert.equal(A[0].oddG, 2.53);
  assert.equal(arbitragens(l99, g, { now: Date.parse('2026-12-10T21:00:00Z') }).length, 0);                // 99play lida há 90 min
  assert.equal(arbitragens([[...l99[0].slice(0, 5), '2026-12-10T20:05:00Z', ...l99[0].slice(6)]], g, { now }).length, 0); // jogo em 5 min
  assert.equal(arbitragens(l99, [{ ...g[0], lo: 10 }], { now }).length, 0);                                 // pouco dinheiro na Golazo
  assert.equal(arbitragens(l99, [{ ...g[0], line: 8.5 }], { now }).length, 0);                              // linha diferente não é arbitragem
});
test('arbitragem: calculadora pelo valor total', () => {
  const d = divisaoTotal(300, 1.80, 2.57);
  assert.ok(Math.abs(d.s99 + d.sg + d.com - 300) < .02);                 // o total cobre as duas apostas e a comissão
  assert.ok(Math.abs(d.s99 * 1.80 - d.sg * 2.57) < .05);                  // mesmo retorno nos dois resultados
  assert.ok(d.lucro > 15 && d.lucro < 17);                                // ≈ 5,4% de 300
});
