import test from 'node:test';
import assert from 'node:assert/strict';
import { STRATEGIES, MK_EST, pickStrategies, strategyCtx } from '../collector/strategies.js';

const base = { id: 'p1', n: 'A', t: 'DET', o: 'WAS', g: 'g1', mn: 30, st: 'ok', nt: 60, sc: 60, l10: [8, 10], k: 0, b: '99play', c9: 1, d: 1.85 };
test('modelo por mercado: uma estratégia por mercado monitorado', () => {
  assert.deepEqual(MK_EST, ['2PA', '2PM', '3PA', '3PM', 'FGM', 'FTA', 'FTM', 'RA']);
  assert.equal(new Set(STRATEGIES.map(s => s.id)).size, 36); // + Método Minutos e 19 do Modelo v2 (18/11) + Núcleo under (26/11) + Foco, Golazo e Golazo × Kalshi (29/11)
  // arquivadas em 17/11 e na revisão de 26/11 (as que deram prejuízo no papel e na auditoria)
  assert.deepEqual(STRATEGIES.filter(s => s.off).map(s => s.id).sort(), ['m-3pa', 'm-3pm', 'm-fgm', 'minutos', 'oport-forte', 'reserva-under', 'top10-forte',
    'v2-2pm', 'v2-3pa', 'v2-3pm', 'v2-ast', 'v2-fgm', 'v2-pa', 'v2-pra', 'v2-pts', 'v2-reb', 'v2-tov']);
  const rows = [
    { ...base, m: 'RA', s: 'o', l: 8.5, p: .6, sc: 61 },                              // reb+ast
    { ...base, id: 'p2', m: 'FTA', s: 'u', l: 4.5, p: .66, sc: 70 },                  // lances tentados (nota maior)
    { ...base, id: 'p7', m: 'FTA', s: 'o', l: 3.5, p: .58, sc: 55 },                  // lances tentados (segunda)
    { ...base, id: 'p4', m: 'FTA', s: 'u', l: 4.5, p: .66, d: null, c9: 0 },          // sem linha da 99play: fora
    { ...base, id: 'p5', m: 'FGA', s: 'u', l: 14.5, p: .66 },                         // FGA: a 99play não abre
    { ...base, id: 'p6', m: 'PTS', s: 'o', l: 20.5, p: .6, gr: 'B' },                 // pontos com nota B: fora
    { ...base, id: 'o1', m: 'PTS', s: 'o', l: 20.5, p: .62, gr: 'A+' },               // pontos, A+, EV 14,7%: oportunidade forte
    { ...base, id: 'o2', m: 'PF', s: 'u', l: 3.5, p: .58, gr: 'A' },                  // faltas, A, EV 7,3%: abaixo de 10%, fora
    { ...base, id: 'p8', m: '3PA', s: 'u', l: 6.5, p: .52 },                          // chance abaixo de 55%: fora
    { ...base, id: 'p3', m: 'FTA', s: 'u', l: 4.5, p: .66, wo: { q: 'X', h: [2, 8], a: 5, x: 1 } }, // travada (desfalque)
    { ...base, id: 'r1', m: '3PA', s: 'u', l: 2.5, p: .64, mn: 18 },                  // reserva: under de reserva
    { ...base, id: 'r2', m: '3PA', s: 'o', l: 2.5, p: .64, mn: 18 },                  // reserva no over: fora
    { ...base, id: 'r3', m: 'FTA', s: 'u', l: 1.5, p: .64, mn: 16, wo: { q: 'Y', h: [3, 4], a: 1, x: 1 } }, // titular fora: fora
    { ...base, id: 'r4', m: 'RA', s: 'u', l: 3.5, p: .64, mn: 8 },                    // menos de 12 min: fora
  ];
  const r = pickStrategies({ date: '2026-11-13', gen: 'x', rows }, [{ id: 'g1', timeUTC: '2026-11-14T00:00:00Z' }]);
  const by = id => r.picks.filter(p => p.strategy_id === id).map(p => p.pid);
  assert.deepEqual(by('m-ra'), ['p1']);
  assert.deepEqual(by('m-fta'), ['p2', 'p7']);
  assert.deepEqual(by('m-3pa'), []);
  assert.deepEqual(by('reserva-under'), []); // arquivada em 17/11 (r1 entraria pela regra)
  assert.deepEqual(by('oport-forte'), []);   // arquivada em 17/11 (o1 entraria pela regra)
  assert.equal(r.picks.filter(p => !p.strategy_id.startsWith('v2-')).length, 3); // o Modelo v2 (18/11) tem teste próprio
  assert.ok(!r.strategies.some(s => s.off), 'arquivadas fora da lista gravada no banco');
  assert.equal(r.picks[0].tip_utc, '2026-11-14T00:00:00Z');
  assert.deepEqual(by('top10-forte'), []); // sem Modelo BH (mb) nenhuma entra no top 10
  assert.ok(!('test' in r.strategies[0]));
});

test('top 10 forte (arquivada em 17/11): a regra continua de pé, mas não gera entradas', () => {
  const mk = (id, sc, extra = {}) => ({ ...base, id, m: 'RA', s: 'o', l: 7.5, p: .6, d: 2.0, gr: 'A', mb: 1, sc, ...extra });
  const rows = [mk('t1', 90), mk('t2', 80, { d: 1.75 }), mk('t3', 70, { gr: 'B' }), mk('t4', 60, { c9: 0, d: null }),
    ...Array.from({ length: 8 }, (_, i) => mk('f' + i, 50 - i, { d: 1.5 })), mk('t5', 10)]; // t5 fica fora do top 10
  const r = pickStrategies({ date: '2026-11-13', gen: 'x', rows }, []);
  assert.deepEqual(r.picks.filter(p => p.strategy_id === 'top10-forte').map(p => p.pid), []);
  const S = STRATEGIES.find(s => s.id === 'top10-forte'), ctx = strategyCtx(rows);
  assert.deepEqual(rows.filter(x => S.test(x, ctx)).map(x => x.id), ['t1'], 'a regra segue a mesma para poder voltar');
});

test('tendência: sequência + matchup + defesa + odd da 99play, os dois lados, uma por jogador', () => {
  const t = { ...base, c9: 1, mn: 30, st: 'ok', l10: [8, 10], l5: [4, 5], l20: [14, 20], hh: [2, 3], dv: { r: 25, of: 30 } };
  const rows = [{ ...t, id: 'a', m: 'PTS', s: 'o', d: 1.8 },
    { ...t, id: 'a', m: 'REB', s: 'o', d: 1.8, l10: [7, 10] },               // mesmo jogador: só a melhor sequência
    { ...t, id: 'b', m: 'AST', s: 'u', d: 1.7, dv: { r: 5, of: 30 } },        // under contra defesa que cede pouco
    { ...t, id: 'c', m: 'PTS', s: 'o', d: 1.5 },                              // odd baixa: fora
    { ...t, id: 'd', m: 'PTS', s: 'o', d: 1.8, hh: [0, 2] },                  // matchup ruim: fora
    { ...t, id: 'e', m: 'PTS', s: 'o', d: 1.8, dv: { r: 5, of: 30 } }];       // over contra defesa forte: fora
  const r = pickStrategies({ date: '2026-11-14', gen: 'x', rows: [], trend: rows }, []);
  assert.deepEqual(r.picks.filter(p => p.strategy_id === 'tendencia').map(p => p.pid + p.mk), ['aPTS', 'bAST']);
});

test('Método Minutos: uma por jogador (PRA primeiro), só com o sinal de minutos e odd da 99play 1,50–3,50', () => {
  const r = (id, m, s, mi, d = 1.85, x = {}) => ({ ...base, id, m, s, l: 20.5, p: .5, mi, d, ...x });
  const bot = { date: '2026-11-19', rows: [r('a', 'PTS', 'o', 5), r('z', 'PTS', 'o', null)], trend: [],
    mins: [r('a', 'PRA', 'o', 5), r('b', 'PTS', 'o', 6.5), r('c', 'PRA', 'u', -5), r('d', 'PRA', 'o', 4, 1.4), r('e', 'PRA', 'o', 4, 1.9, { c9: 0 }), r('f', '3PM', 'o', 7)] };
  assert.deepEqual(pickStrategies(bot).picks.filter(x => x.strategy_id === 'minutos'), [], 'arquivado em 26/11');
  const S = STRATEGIES.find(s => s.id === 'minutos');
  assert.deepEqual([...bot.rows, ...bot.mins].filter(x => S.test(x)).map(x => `${x.id}-${x.m}`), ['a-PTS', 'a-PRA', 'b-PTS', 'c-PRA'], 'a regra segue a mesma para poder voltar');
});

test('Modelo v2: todos os mercados, EV 3%+ sem piso de chance, odd 1,50–3,50, rotação, só papel', () => {
  const v2 = STRATEGIES.filter(s => s.id.startsWith('v2-'));
  assert.equal(v2.length, 19); assert.ok(v2.every(s => s.quiet && s.max === 5));
  const r = (id, p, d, x = {}) => ({ ...base, id, m: 'PTS', s: 'o', l: 20.5, p, d, ...x });
  const rows = [r('a', .5, 2.2), r('b', .58, 1.85), r('c', .5, 1.9), r('d', .6, 1.6), r('e', .4, 4), r('f', .6, 1.9, { mn: 20 }), r('g', .6, 1.9, { st: 'questionable' })];
  const S = STRATEGIES.find(s => s.id === 'v2-pts'); assert.ok(S.off, 'v2 · Pontos arquivado em 26/11');
  assert.deepEqual(rows.filter(x => S.test(x)).map(x => x.id), ['a', 'b']); // a: EV 10%, b: EV 7,3%; c (−5%), d (−4%), e (odd 4), f (20 min) e g (dúvida) fora
  const P = pickStrategies({ date: 'x', rows: rows.map(x => ({ ...x, m: 'PF' })) }).picks.filter(x => x.strategy_id === 'v2-pf');
  assert.deepEqual(P.map(x => x.pid), ['a', 'b'], 'v2 · Faltas segue ligado');
});

test('Núcleo under (26/11): menos de em LL tentados, faltas, roubos+tocos e tocos, linha 1,5–2,5, chance 55–70%, EV > 0', () => {
  const r = (id, m, x = {}) => ({ ...base, id, m, s: 'u', l: 2.5, p: .62, d: 1.7, ...x });
  const rows = [r('a', 'PF', { p: .66 }), r('b', 'FTA', { l: 1.5 }), r('c', 'SB', { p: .60, l: 1.5 }),
    r('d', 'PF', { l: 3.5 }),                      // linha acima de 2,5
    r('e', 'FTA', { s: 'o' }),                     // over
    r('f', 'PF', { p: .75 }),                      // chance acima de 70%
    r('g', 'BLK', { d: 1.5 }),                     // EV negativo (0,62 × 1,5)
    r('h', 'PTS'),                                 // mercado fora
    r('i', 'PF', { mn: 18 }),                      // fora da rotação
    r('j', 'PF', { wo: { q: 'X', h: [2, 4], a: 1, x: 1 } }), // colega fora hoje
    r('k', 'PF', { c9: 0 }),                       // sem linha da 99play
    r('a', 'FTA', { p: .64 })];                    // mesmo jogador: uma só
  const P = pickStrategies({ date: 'x', rows }).picks.filter(x => x.strategy_id === 'nucleo-under');
  assert.deepEqual(P.map(x => x.pid + x.mk), ['aPF', 'bFTA', 'cSB'], 'ordem pela chance');
});

import { focoOK, novigAt, focoFile } from '../collector/botdata.js';
test('Foco (29/11): sequência + matchup com EV positivo pelo preço justo; o EV do modelo não entra', () => {
  const base = { id: '1', n: 'A', t: 'AAA', o: 'BBB', g: 'g1', m: 'PTS', s: 'u', l: 20.5, d: 1.9, b: '99play', c9: 1, tr: 1, p: .4, e: -.2, nt: 50,
    l10: [8, 10], l5: [4, 5], o9: 1.9 };
  assert.equal(focoOK({ ...base, ez: .05 }), true);
  assert.equal(focoOK({ ...base, ez: -.01 }), false, 'EV justo negativo: fora');
  assert.equal(focoOK({ ...base, ez: null }), false, 'sem preço justo: fica na fila');
  assert.equal(focoOK({ ...base, tr: 0, ez: .2 }), false, 'sem sequência + matchup: fora');
  const bot = { date: 'd', gen: 'g', rows: [{ ...base, ez: .05, pz: .55, zs: 'K', fc: 1 }], trend: [{ ...base, id: '2', m: 'AST', ez: null }] };
  const st = pickStrategies(bot, []);
  const f = st.picks.filter(p => p.strategy_id === 'foco');
  assert.equal(f.length, 1); assert.equal(f[0].odd, 1.9); assert.equal(f[0].p, .55); assert.equal(f[0].edge, .05, 'grava o EV justo, não o do modelo');
  const F = focoFile(bot); assert.deepEqual(F.list.map(x => [x.id, x.fc]), [['1', 1], ['2', 0]]);
});
test('Novig: mesma linha direto; linha vizinha pela média implícita; longe demais não vale', () => {
  const L = [{ line: 20.5, o: 1.9, u: 1.9 }];
  assert.ok(Math.abs(novigAt(L, 20.5, 'o', 1.5) - .5) < 1e-9);
  const o21 = novigAt(L, 21.5, 'o', 1.5); assert.ok(o21 < .5 && o21 > .3, 'linha mais alta: over menos provável');
  assert.equal(novigAt(L, 23.5, 'o', 1.5), null);
  assert.equal(novigAt(L, 21.5, 'o', null), null, 'outra linha sem dispersão: não estima');
});
