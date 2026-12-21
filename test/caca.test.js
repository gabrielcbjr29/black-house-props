import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CACA, escadaAt, justoAt, fontesDe, movimento, cacaDe, polyDe, kalDe } from '../public/caca.js';

const k = 'fulano|REB';
// cada casa: [[linha, over, under]]
const foto = (L, o, u, extra = {}) => ({ fanduel: { [k]: [[L, o, u]] }, draftkings: { [k]: [[L, o, u]] }, pinnacle: { [k]: [[L, o, u]] }, ...extra });

test('caça: escada interpolada só perto', () => {
  assert.equal(escadaAt([[7.5, .5]], 7.5), .5);
  const p = escadaAt([[6.5, .6], [8.5, .4]], 7.5); assert.ok(Math.abs(p - .5) < 1e-9);
  assert.equal(escadaAt([[2.5, .6], [12.5, .4]], 7.5, 2), null);
});
test('caça: preço justo pede 2 votos e junta as fontes', () => {
  const F = fontesDe(foto(7.5, 2, 1.8), k, [[7.5, .45]], [[7.5, .46, .04]]);
  assert.equal(F.main, 7.5);
  const J = justoAt(F, 7.5, 'REB');
  assert.equal(J.votos, 4);                                       // EUA 3 casas (2 votos) + Kalshi + Polymarket
  assert.ok(J.p > .53 && J.p < .56);
  assert.equal(justoAt(fontesDe({ fanduel: { [k]: [[7.5, 2, 1.8]] } }, k), 7.5, 'REB'), null); // 1 casa só: não serve
});
test('caça: linha caiu → caça na linha antiga', () => {
  const abre = foto(8.5, 1.9, 1.9), agora = foto(7.5, 1.9, 1.9);
  agora.novig = { [k]: [[8.5, 2.4, 1.6], [7.5, 1.9, 1.9]] }; agora.pinnacle = { [k]: [[8.5, 2.35, 1.62], [7.5, 1.9, 1.9]] }; agora.fanduel = { [k]: [[8.5, 2.3, 1.62], [7.5, 1.9, 1.9]] };
  const M = movimento(abre, agora, k, 7.5); assert.equal(M.caiu, 3); // fanduel, draftkings e pinnacle mudaram a principal
  const c = cacaDe({ k, mk: 'REB', abre, agora });
  assert.equal(c.motivo, 'linha'); assert.equal(c.L, 8.5); assert.equal(c.piso, false);
  assert.ok(c.p > .58 && c.om < 1.72 && c.oa > c.om);
});
test('caça: linha caiu sem preço na antiga → piso pela nova', () => {
  const c = cacaDe({ k, mk: 'REB', abre: foto(8.5, 1.9, 1.9), agora: foto(7.5, 1.95, 1.85) });
  assert.equal(c.motivo, 'linha'); assert.equal(c.L, 8.5); assert.equal(c.piso, true);
});
test('caça: preço andou para o under na mesma linha', () => {
  const C = { ...CACA, motivos: ['linha', 'preco'] };
  assert.equal(cacaDe({ k, mk: 'REB', abre: foto(7.5, 1.85, 1.95), agora: foto(7.5, 2.1, 1.72) }), null); // desligado por padrão (21/12)
  const c = cacaDe({ k, mk: 'REB', abre: foto(7.5, 1.85, 1.95), agora: foto(7.5, 2.1, 1.72), C });
  assert.equal(c.motivo, 'preco'); assert.ok(c.dP >= .03);
  assert.equal(cacaDe({ k, mk: 'REB', abre: foto(7.5, 1.9, 1.9), agora: foto(7.5, 1.88, 1.92), C }), null); // parado
  assert.equal(cacaDe({ k, mk: 'REB', abre: foto(7.5, 2.1, 1.72), agora: foto(7.5, 1.85, 1.95), C }), null); // andou pro over
  // 2,4 pt sozinho não basta; com 1 casa baixando a linha, basta
  const ab = foto(7.5, 1.9, 1.9), ag = foto(7.5, 1.99, 1.82); assert.equal(cacaDe({ k, mk: 'REB', abre: ab, agora: ag, C }), null);
  const ab2 = { ...ab, novig: { [k]: [[8.5, 1.9, 1.9]] } }, ag2 = { ...ag, novig: { [k]: [[8.5, 2.3, 1.62], [7.5, 1.99, 1.82]] } };
  assert.equal(cacaDe({ k, mk: 'REB', abre: ab2, agora: ag2, C })?.motivo, 'preco');
});
test('caça: fontes brigando ficam fora', () => {
  const c = cacaDe({ k, mk: 'REB', abre: foto(7.5, 1.85, 1.95), agora: foto(7.5, 2.1, 1.72), kal: [[7.5, .25]] });
  assert.equal(c, null);
});
test('caça: Polymarket e Kalshi', () => {
  const P = polyDe([{ markets: [{ sportsMarketType: 'rebounds', question: 'Fulano: Rebounds O/U 7.5', line: '7.5', bestBid: '0.44', bestAsk: '0.48' },
    { sportsMarketType: 'points', question: 'Fulano: Points O/U 20.5', line: '20.5', bestBid: '0.40', bestAsk: '0.50' }] }]);
  assert.deepEqual(P, { 'fulano|REB': [[7.5, .46, .04]] });          // o de spread largo some
  assert.deepEqual(kalDe({ list: [{ name: 'Fulano', mk: 'REB', lines: { '7.5': .4, '9.5': .2 }, q: { '9.5': { s: .2 } } }] }), { 'fulano|REB': [[7.5, .4]] });
});
