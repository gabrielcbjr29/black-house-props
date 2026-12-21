import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeNBAjogo, diasNBA, timesEm } from '../public/nbajogo.js';
import { parseEntry, readCaption, ehAposta, marketOf } from '../public/gabarito.js';
import { PAUSADOS, pausado, avisoPausa } from '../public/ativos.js';

const g = (a, b, pa, pb) => ({ t: [a, b], p: [pa, pb], s: [pa, pb].map(q => q.reduce((x, y) => x + y, 0)), fim: true });
const D = { '2026-12-20': [g('BOS', 'DET', [30, 30, 30, 28], [30, 28, 28, 29]), g('TOR', 'HOU', [29, 22, 31, 26], [32, 27, 20, 27]), g('MIA', 'SAC', [36, 30, 25, 28], [27, 30, 25, 25]), g('LAC', 'IND', [30, 31, 31, 32], [33, 33, 33, 33])] };

test('NBA time: vencedor nos dois formatos de bilhete', () => {
  const novo = gradeNBAjogo('4 Boston Celtics 425 1,50\nVencedor (incluindo Prorrogação)\n\nty Boston Celtics\n\n20/12 ¢ 22:00\n@ Detroit Pistons À', D, '2026-12-20');
  assert.equal(novo.status, 'green'); assert.equal(novo.legs[0].quem, 'BOS');
  const velho = gradeNBAjogo('® Toronto Raptors 425 > 1,50\n@ Houston Rockets\nVencedor (incluindo Prorrogação)\nHouston Rockets\n20/12 e 17:30', D, '2026-12-20');
  assert.equal(velho.legs[0].quem, 'HOU'); assert.equal(velho.status, 'red'); // Houston perdeu por 2
  assert.equal(gradeNBAjogo('@ Miami Heat 425 >» 1,50\n& Sacramento Kings\n1º tempo - 1x2\nMiami Heat\n20/12 « 20:00', D, '2026-12-20').legs[0].valor, '66-57');
});
test('NBA time: múltipla de handicap; jogo da 0h conta no dia anterior; faltando perna não vira green', () => {
  const t = 'Múltipla de 2 seleções 3,40\n&& Indiana Pacers (-5) 1,83\nHandicap (incluindo Prorrogação)\n© LA Clippers\nJP Indiana Pacers\n21/12 « 00:00\nBoston Celtics (-8,5) 1,91\nHandicap (incluindo Prorrogação)\n(& Boston Celtics\nam 20/12 « 22:00\n@ Detroit Pistons É';
  const m = gradeNBAjogo(t, D, '2026-12-20'); assert.deepEqual(m.legs.map(l => [l.quem, l.status]), [['IND', 'green'], ['BOS', 'red']]); assert.equal(m.status, 'red');
  assert.equal(gradeNBAjogo(t.replace('de 2', 'de 3').replace('(-8,5)', '(-1,5)'), D, '2026-12-20').status, null);
  assert.deepEqual(diasNBA('21/12 « 00:00', '2026-12-20'), ['2026-12-20']);
  assert.equal(gradeNBAjogo('Trae Young (WAS) mais 8,5\nAssistências Mais de/Menos de', D, '2026-12-20'), null);
  assert.deepEqual(timesEm('O LALakers x & UtahJazz'), ['LAL', 'UTA']);
});
test('gabarito: tentativas não viram cesta convertida; "3pt conseguidos"; nome quebrado, colado ou com letra trocada', () => {
  assert.equal(marketOf('Tentativas de Arremessos de 3 Pontos Mais').mk, '3PA'); assert.equal(marketOf('Tentativas de Arremessos de 2 Pontos').mk, '2PA'); assert.equal(marketOf('3pt conseguidos (incluindo').mk, '3PM');
  const P = [['1', 'Shai Gilgeous-Alexander', 'OKC'], ['2', 'Yaxel Lendeborg', 'GSW'], ['3', 'Jakob Poeltl', 'TOR'], ['4', 'Karl-Anthony Towns', 'NYK']].map(([id, name, team]) => ({ id, name, team }));
  const L = t => { const l = parseEntry(t, 'NBA', P).legs[0]; return l && [l.pid, l.mk, l.side, l.line]; };
  assert.deepEqual(L('4% Shai 2,25\nGilgeous-Alexander\n(OKC) mais 9,5\nReb.-Ast (incluindo Prorrogação)\nS Charlotte Hornets'), ['1', 'RA', 'o', 9.5]);
  assert.deepEqual(L('&% YaxelLendeborg (GSW) 1,91\nmais 7,5\nRebotes Mais de/Menos de (incluindo'), ['2', 'REB', 'o', 7.5]);
  assert.deepEqual(L('4 Jakob PoeltI (TOR) mais 1,69\n9,5\nReb.-Ast (incluindo Prorrogação)'), ['3', 'RA', 'o', 9.5]);
  assert.deepEqual(L('& NY Knicks\nAssistências (incluindo Prorrogação)\nKarl-Anthony Towns —\nKarl-Anthony Towns (NYK) mais 3,5\n02/12 + 22:00'), ['4', 'AST', 'o', 3.5]);
});
test('gabarito: nome inteiro ganha do sobrenome de outro jogador', () => {
  const P = [{ id: '1', name: 'Cooper Flagg', team: 'DAL' }, { id: '2', name: 'Carson Cooper', team: 'MSU' }, { id: '3', name: 'Josh Giddey', team: 'CHI' }];
  assert.equal(parseEntry('Cooper Flagg (DAL) mais 6,5\nAssistências', '', P).legs[0].pid, '1');
  assert.equal(parseEntry('Joshua Giddey (CHI) 1,74\nmais 8,5\nAssistências', '', P).legs[0].pid, '3');
  assert.equal(parseEntry('Zeke Cooper (MIA) mais 6,5\nAssistências', '', P).legs.length, 0);
});
test('gabarito: stake "0.10 | ODD", grade de jogos não é aposta, múltipla incompleta não corrige', () => {
  assert.equal(readCaption('NBA\n💰 0.10 | ODD 37.94').stake, .1); assert.equal(readCaption('💰 SUPER ODD!').stake, 1);
  assert.equal(ehAposta('⛹️ NBA ⛹️', [], '21:00\n@ Pistons\n@ Hawks'), false); assert.equal(ehAposta('Bom dia! Grade cheia na NBA'), false); assert.equal(ehAposta('💰 1 unidade'), true);
  const P = [{ id: '1', name: 'Mikal Bridges', team: 'NYK' }];
  assert.deepEqual(parseEntry('Múltipla de 3 seleções 9,00\nMikal Bridges (NYK) mais 3,5\nRebotes\nMikal Bridges (NYK) mais 12,5\nPontos', '', P).faltando, ['perna da múltipla']);
});
test('lista de pausados: formato e aviso', () => {
  for (const [id, p] of Object.entries(PAUSADOS)) { assert.match(p.desde, /^\d{4}-\d{2}-\d{2}$/); assert.match(avisoPausa(id), /pausado desde/); }
  assert.equal(pausado('foco'), null); assert.equal(avisoPausa('foco'), '');
});
