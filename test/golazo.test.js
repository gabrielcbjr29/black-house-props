import test from 'node:test';
import assert from 'node:assert/strict';
import { golazoAt } from '../collector/golazo.js';
import { pickStrategies } from '../collector/strategies.js';

test('Golazo (29/11): chance sem margem só com os dois lados na mesma linha', () => {
  const L = [{ line: 20.5, o: 1.95, u: 1.95, lo: 100, lu: 50 }, { line: 21.5, o: 2.2, u: null, lo: 30, lu: null }];
  const a = golazoAt(L, 20.5, 'o'); assert.ok(Math.abs(a.p - .5) < 1e-9); assert.equal(a.odd, 1.95); assert.equal(a.liq, 100);
  assert.ok(Math.abs(a.spread - (2 / 1.95 - 1)) < 1e-9);
  const b = golazoAt(L, 21.5, 'o'); assert.equal(b.p, null); assert.equal(b.odd, 2.2);
  assert.equal(golazoAt(L, 22.5, 'o'), null);
});
test('Golazo × 99play: estratégia pega EV positivo da 99play pelo preço justo da Golazo, uma por jogador', () => {
  const gz = [
    { id: '1', n: 'A', t: 'AAA', o: 'BBB', g: 'g1', m: 'PTS', s: 'o', l: 20.5, o9: 2.1, og: 1.9, pg: .5, eg: .05 },
    { id: '1', n: 'A', t: 'AAA', o: 'BBB', g: 'g1', m: 'REB', s: 'u', l: 6.5, o9: 2.0, og: 1.9, pg: .52, eg: .04 },
    { id: '2', n: 'B', t: 'AAA', o: 'BBB', g: 'g1', m: 'AST', s: 'o', l: 4.5, o9: 1.8, og: 1.95, pg: .55, eg: -.01, mais: 1 },
  ];
  const st = pickStrategies({ date: 'd', gen: 'g', rows: [], trend: [], gz }, []);
  const P = st.picks.filter(p => p.strategy_id === 'golazo-valor');
  assert.deepEqual(P.map(p => [p.pid, p.mk, p.odd, p.edge, p.odd_src]), [['1', 'PTS', 2.1, .05, '99play']]);
});
test('Golazo × Kalshi (29/11): sem 99play, a estratégia pega a odd da Golazo com EV pelo preço justo, uma por jogador', () => {
  const gk = [
    { id: '1', n: 'A', t: 'AAA', o: 'BBB', g: 'g1', m: 'PTS', s: 'o', l: 20.5, og: 2.1, lq: 50, pf: .52, fs: 'K', ek: .092, sq: [22, 19] },
    { id: '1', n: 'A', t: 'AAA', o: 'BBB', g: 'g1', m: 'REB', s: 'u', l: 6.5, og: 2.0, lq: 20, pf: .53, fs: 'K', ek: .06 },
    { id: '2', n: 'B', t: 'AAA', o: 'BBB', g: 'g1', m: 'AST', s: 'o', l: 4.5, og: 3.4, lq: 10, pf: .33, fs: 'N', ek: .12 },
  ];
  const st = pickStrategies({ date: 'd', gen: 'g', rows: [], trend: [], gk }, []);
  const P = st.picks.filter(p => p.strategy_id === 'golazo-kalshi');
  assert.deepEqual(P.map(p => [p.pid, p.mk, p.odd, p.edge, p.odd_src, p.p]), [['1', 'PTS', 2.1, .092, 'Golazo', .52]]);
  assert.equal(pickStrategies({ date: 'd', gen: 'g', rows: [], trend: [] }, []).picks.filter(p => p.strategy_id === 'golazo-kalshi').length, 0);
});
