import test from 'node:test';
import assert from 'node:assert/strict';
import { parseShare, trackLink, refDoLink, oddDoPrint, oddDaLegenda, tipoDe, lucro, slugCasa, domCasa, parseShareX, trackGen, affTemParam, refCurto } from '../public/tipbet.js';

test('link: casa e código; link trackeado com o ref do canal', () => {
  const a = parseShare('olha https://br365.io/sports?shareCode=6TNC77ZKMRK&ref=xxxx');
  assert.deepEqual([a.casa, a.code, a.rv], ['365', '6TNC77ZKMRK', false]);
  assert.equal(trackLink(a, 'vn8z3'), 'https://br365.io/sports?shareCode=6TNC77ZKMRK&ref=vn8z3');
  const b = parseShare('https://99play.io/sports?shareCode=HVNUNHLAUC0&ref=abc&utm_source=abc');
  assert.equal(b.casa, '99');
  assert.equal(trackLink(b, 'sxzd6'), 'https://99play.io/sports?shareCode=HVNUNHLAUC0&ref=sxzd6&utm_source=sxzd6');
  const c = parseShare('https://99play.icu/sports?reservationCode=0V0RI');
  assert.equal(trackLink(c, 'frt3x'), 'https://99play.icu/sports?reservationCode=0V0RI&ref=frt3x&utm_source=frt3x');
  assert.equal(parseShare('https://google.com/?shareCode=ABCDEF'), null);
  assert.equal(parseShare('sem link'), null);
  assert.equal(refDoLink('https://link.partnerzz.app/99?open=register&ref=sxzd6&utm_source=sxzd6'), 'sxzd6');
  assert.equal(refDoLink('vn8z3'), 'vn8z3');
});

test('odd do print: total, retorno ÷ aposta, odd única', () => {
  assert.equal(oddDoPrint(['Raphinha — Mais de 1,5 1.50\n1º tempo - Chutes\nAposta 1000 Fazer Aposta Retornos Potenciais R$1.500,00']), 1.5);
  assert.equal(oddDoPrint(['Simples ABERTO\nIndiana Pacers x Miami Heat 1,74\nFaltas Pessoais menos 3,5\n07/12 • 21:00']), 1.74);
  assert.equal(oddDoPrint(['Múltipla 1,80 2,10 1,95 Odds totais 7,37']), 7.37);
  assert.equal(oddDoPrint(['1,80 2,10']), null, 'duas odds sem total: não chuta');
  assert.equal(oddDoPrint(['lixo', '1,74 x', 'odd 1,74']), 1.74);
  assert.equal(oddDaLegenda('Brunson @1,90'), 1.9);
});

test('gabarito automático: pernas só valem se batem com a odd', async () => {
  const { legsConferem } = await import('../public/tipbet.js');
  assert.equal(legsConferem([{ odd: 1.74 }], 1.74), true);
  assert.equal(legsConferem([{ odd: null }], 1.74), true);
  assert.equal(legsConferem([{ odd: 1.6 }], 2.6), false, 'dupla lida pela metade');
  assert.equal(legsConferem([{ odd: 1.8 }, { odd: 2.1 }], 3.78), true);
  assert.equal(legsConferem([{ odd: 1.8 }, { odd: null }], 3.78), false);
  assert.equal(legsConferem([], 2), false);
});

test('tipo e lucro: bingo acima de 5 (0,1u), simples 1u', () => {
  assert.equal(tipoDe(1.74), 'man'); assert.equal(tipoDe(5), 'man'); assert.equal(tipoDe(7.4), 'manb');
  assert.equal(lucro('green', 1.74, 1), 0.74); assert.equal(lucro('red', 7.4, 0.1), -0.1); assert.equal(lucro('green', 12, 0.1), 1.1); assert.equal(lucro('void', 2, 1), 0);
});

test('casas extras: cadastro, link da bet pelo domínio e afiliado do grupo', () => {
  assert.equal(slugCasa('Betano'), 'betano'); assert.equal(slugCasa('Esportes da Sorte!'), 'esportesdasorte');
  assert.equal(slugCasa('365'), null); assert.equal(slugCasa('99'), null); assert.equal(slugCasa('  '), null);
  assert.equal(domCasa('https://www.betano.bet.br/sport/x'), 'betano.bet.br'); assert.equal(domCasa('superbet.com'), 'superbet.com'); assert.equal(domCasa('Betano'), null);
  const casas = [{ id: 'betano', nome: 'Betano', dom: 'betano.bet.br' }, { id: 'superbet', nome: 'Superbet', dom: 'superbet.com' }];
  // as fixas continuam primeiro
  assert.equal(parseShareX('https://br365.io/sports?shareCode=6TNC77ZK', casas).casa, '365');
  const a = parseShareX('bet: https://www.betano.com/bookingcode/?bookingcode=AB12CD).', casas);
  assert.deepEqual([a.casa, a.code, a.gen], ['betano', 'AB12CD', true]);
  const b = parseShareX('https://superbet.com/aposta/xyz', casas); assert.deepEqual([b.casa, b.code], ['superbet', null]);
  assert.equal(parseShareX('https://outra.com/x?code=ABC1', casas), null);
  // parâmetros do link de afiliado vão para o link da bet; o código da bet fica
  assert.equal(trackGen(a, 'https://www.betano.com/?btag=XYZ9&lang=pt'), 'https://www.betano.com/bookingcode/?bookingcode=AB12CD&btag=XYZ9');
  assert.equal(trackGen({ url: 'https://x.com/b?code=SHARE&ref=velho' }, 'https://x.com/?code=AFF&ref=novo'), 'https://x.com/b?code=SHARE&ref=novo');
  assert.equal(trackGen(b, 'meuref'), 'https://superbet.com/aposta/xyz?ref=meuref');
  assert.equal(affTemParam('https://bit.ly/abc'), false); assert.equal(affTemParam('https://betano.com/?btag=1'), true); assert.equal(affTemParam('abc12'), true);
  assert.equal(refCurto('https://betano.com/?lang=pt&btag=XYZ9'), 'btag=XYZ9'); assert.equal(refCurto('abc12'), 'abc12');
});