import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gradeBilhete, findGames, readMarket, datesIn } from '../public/futebol.js';

const J = f => JSON.parse(readFileSync(new URL('./fixtures/' + f, import.meta.url)));
const A = J('futebol-21-11.json'), D = J('futebol-dez.json');
const G = t => gradeBilhete(t, A.events, A.summaries, '2026-11-21');
const H = (t, ref = '2026-12-19') => gradeBilhete(t, D.events, D.summaries, ref);

test('futebol: mercado e times na mesma linha (bilhete antigo) e "Arsenal total"', () => {
  const a = G('Thibaut Courtois - Mais de 1.5\nDefesas - Jogador - Real Madrid x Celta Vigo 1.88\n© Hoje - 17:00');
  assert.equal(a.status, 'green'); assert.equal(a.legs[0].valor, 3); assert.equal(a.legs[0].quem, 'Thibaut Courtois');
  const b = G('É\n\nSimples\n\nsig Newcastle x @ Arsenal 456 > 1,70\nArsenal total\n\nMais de 1,5\n21/11 * 14:30');
  assert.equal(b.status, 'green'); assert.equal(b.legs[0].quem, 'Arsenal'); assert.equal(b.legs[0].valor, 2);
});
test('futebol: Newcastle não confunde com Newcastle Jets; jogo fora do placar fica pendente', () => {
  const f = findGames(['Newcastle x Arsenal'], A.events, '2026-11-21');
  assert.equal(f.length, 1); assert.equal(f[0].ev.id, '401879232');
  assert.equal(G('Flamengo x Palmeiras\nTotal de gols\nMais de 1.5').why, 'jogo não encontrado');
});
test('leitura do mercado: período, minuto e time 1/2', () => {
  assert.deepEqual([readMarket('1º tempo - 2 total de escanteios')].map(m => [m.per, m.mk, m.lado])[0], ['1t', 'corners', 2]);
  const m = readMarket('Mais/Menos Total de escanteios até 15:00?'); assert.deepEqual([m.per, m.ini, m.fim, m.mk], ['min', 0, 900, 'corners']);
  assert.equal(readMarket('Escanteios 1x2').mk, null); // não é resultado do jogo
  assert.equal(readMarket('Chutes - fora da área').mk, null);
  assert.equal(readMarket('1 para vencer um dos tempos').lado, 1);
});
test('1º tempo usa o 1º tempo, não o jogo inteiro (o erro que dava green falso)', () => {
  // Roma 0x3 Juventus: 2 gols e 3 escanteios no 1º tempo
  const a = H('Múltipla de 2 seleções 4,00\nMais de 4,5\n1° tempo - total de escanteios\n\nMais de 1,5\n1° tempo - total de gols\n\nAS Roma\n\n19/12 « 16:45\nJJ Juventus !');
  assert.equal(a.status, 'red'); assert.deepEqual(a.legs.map(l => [l.valor, l.status]), [[3, 'red'], [2, 'green']]);
  const b = H('& 2,30\n\ne Mais de 0,5\n1º tempo - 1 total\n\ne Mais de 2,5\n1° tempo - 1 total de escanteios\n\nSevilla\nA\n19/12 « 10:00\n@ Racing Santander /');
  assert.equal(b.status, 'green'); assert.ok(b.legs.every(l => l.quem === 'Sevilla'));
  const c = H('4% Mais de 1,5 2,00\n\n1º tempo - Chutes a gol (Kylian Mbappe\n(RMA))\n\n& Real Madrid\n\ny Osasuna 13/12 « 17:00', '2026-12-13');
  assert.equal(c.status, 'red'); assert.equal(c.legs[0].quem, 'Kylian Mbappé'); assert.equal(c.legs[0].valor, 1);
});
test('time 1/2, faltas e sim/não; múltipla só vira green com todas as seleções lidas', () => {
  const f = H('“& Mais de 11,5 1,95\n1 Total de faltas\n© Brentford\n19/12 « 09:30\ndig, Newcastle ,'); assert.equal(f.legs[0].quem, 'Brentford'); assert.equal(f.status, 'red');
  assert.equal(H('“& Mais de 11,5 1,95\nTotal de faltas\n© Brentford\n19/12 « 09:30\ndig, Newcastle ,').status, null); // sem o "1" não dá para saber
  const btts = 'Sim 1,52\nAmbas equipes marcam\n© Brentford\ndi, Newcastle\n19/12 « 09:30';
  assert.equal(H(btts).status, 'green');
  const m = H('Múltipla de 2 seleções 5,00\n' + btts + '\nSim 1,60\nAmbas equipes marcam\n???'); assert.equal(m.status, null); assert.match(m.why, /li 1 de 2/);
});
test('perna de jogo que o OCR perdeu não é cobrada do jogo seguinte', () => {
  const r = H('Múltipla de 2 seleções 8,58\n4% Mais de 29,5 2,10\nTotal (mais/menos) Chutes 2\n18/12 « 16:45\n& Mais de 0,5 1,96\n1º tempo - total de gols\n@ AC Milan\n19/12 « 14:00\nComo');
  assert.equal(r.legs.length, 1); assert.equal(r.legs[0].status, 'green'); assert.equal(r.status, null);
});
test('dias impressos no bilhete (Brasília → UTC)', () => {
  assert.deepEqual(datesIn('19/12 « 16:45\n20/12 « 21:30\n19/12 « 12:59 ID: 580', '2026-12-19'), ['2026-12-19', '2026-12-21']);
});
