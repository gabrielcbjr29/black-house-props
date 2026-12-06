import test from 'node:test';
import assert from 'node:assert/strict';
import { nameSim, matchGame, teamHistory, overHit, futScore, futPool, futPlan, mkTxt, poisson } from '../scripts/futvol.mjs';

const G = (id, h, a, d, g, g1) => ({ id, h, a, d, g, g1 });
// time 1: jogos com muitos gols; time 2: também; time 3: poucos gols
function hist() {
  const rows = []; let id = 1, t = Date.parse('2026-11-30T15:00:00Z');
  for (let i = 0; i < 12; i++) {
    const d = new Date(t - i * 7 * 864e5).toISOString();
    rows.push(G(id++, 1, 90 + i, d, [2, 1], [1, 0]));
    rows.push(G(id++, 70 + i, 2, d, [1, 2], [1, 1]));
    rows.push(G(id++, 3, 50 + i, d, [0, 0], [0, 0]));
  }
  return teamHistory(rows);
}

test('nomes: 99play em português × API-Football', () => {
  assert.ok(nameSim('Atlético de Madrid', 'Atletico Madrid') >= 1);
  assert.ok(nameSim('Bayern de Munique', 'Bayern München') >= 1);
  assert.ok(nameSim('Schalke 04', 'FC Schalke 04') >= 1);
  assert.equal(nameSim('Arsenal', 'Chelsea'), 0);
  const games = [{ id: 10, lg: 140, utc: '2026-12-07T20:00:00Z', home: { name: 'Real Madrid' }, away: { name: 'Sevilla' } },
    { id: 11, lg: 140, utc: '2026-12-07T20:00:00Z', home: { name: 'Real Betis' }, away: { name: 'Girona' } }];
  assert.equal(matchGame({ league: 'La Liga', utc: '2026-12-07T20:00:00Z', home: 'Real Betis', away: 'Girona' }, games)?.id, 11);
  assert.equal(matchGame({ league: 'La Liga', utc: '2026-12-07T20:00:00Z', home: 'Real Madrid', away: 'Sevilha' }, games)?.id, 10);
  assert.equal(matchGame({ league: 'La Liga', utc: '2026-12-08T20:00:00Z', home: 'Real Madrid', away: 'Sevilha' }, games), null); // outro horário
});

test('linha bateu: gols, 1º tempo e ambas marcam', () => {
  const m = { gf: 2, ga: 1, gf1: 1, ga1: 0 };
  assert.equal(overHit(m, 'GOLS', 2.5), true);
  assert.equal(overHit(m, 'GOLS', 3.5), false);
  assert.equal(overHit(m, 'GOLS1T', 0.5), true);
  assert.equal(overHit(m, 'BTTS', 0.5), true);
  assert.equal(overHit(m, 'BTTS1T', 0.5), false);
  assert.equal(overHit({ gf: 1, ga: 1, gf1: null, ga1: null }, 'GOLS1T', 0.5), null);
  assert.equal(mkTxt({ mk: 'BTTS', side: 'u', line: .5 }), 'ambas marcam não');
  assert.equal(mkTxt({ mk: 'GOLS', side: 'o', line: 2.5 }), 'gols mais 2,5');
});

test('nota: sequência dos dois times + Poisson, com pisos', () => {
  const H = hist();
  const s = futScore(H.get(1), H.get(2), 'GOLS', 2.5, 'o');
  assert.ok(s && s.sc > .8, 'os dois times com 3 gols em todo jogo');
  assert.deepEqual(s.l10, [20, 20]);
  assert.equal(futScore(H.get(1), H.get(3), 'GOLS', 2.5, 'o'), null, 'time 3 sem gols não passa no piso');
  assert.ok(futScore(H.get(3), H.get(3), 'GOLS', 2.5, 'u')?.sc > .8);
  assert.equal(futScore(H.get(1).slice(0, 5), H.get(2), 'GOLS', 2.5, 'o'), null, 'menos de 8 jogos');
  const p = poisson(H.get(1), H.get(2), 'BTTS', .5, 'o');
  assert.ok(p.p > .5 && p.p < 1);
});

test('pauta: 1 por jogo, odd do canal, canais não dividem jogo', () => {
  const H = hist();
  const games = [{ id: 100, lg: 39, utc: '2026-12-07T15:00:00Z', home: { id: 1, name: 'Alpha' }, away: { id: 2, name: 'Beta' } }];
  const b = { ev: 555, home: 'Alpha', away: 'Beta', utc: '2026-12-07T15:00:00Z', league: 'Premier League' };
  const fut = { at: '2026-12-07T10:00:00Z', lines: [
    { ...b, mk: 'GOLS', line: 2.5, side: 'o', odd: 1.85 }, { ...b, mk: 'GOLS', line: 1.5, side: 'o', odd: 1.25 },
    { ...b, mk: 'BTTS', line: .5, side: 'o', odd: 1.7 }, { ...b, mk: 'GOLS', line: 2.5, side: 'u', odd: 2.0 }] };
  const pool = futPool({ fut, games, hist: H, now: Date.parse('2026-12-07T09:00:00Z'), files: { 39: 'PL-2026' } });
  assert.ok(pool.length >= 2 && pool.every(x => x.side === 'o'));
  assert.equal(pool[0].hf, 'PL-2026'); assert.equal(pool[0].fx, 100); assert.equal(pool[0].ev, 555); assert.equal(pool[0].sp, 'fut');
  const P = futPlan({ pool, chans: [{ id: 6, cfg: { max: 10 } }, { id: 7, cfg: { max: 10 } }] });
  assert.equal(P[6].singles.length, 1, '1 por jogo');
  assert.ok(P[6].singles[0].odd >= 1.4, 'odd 1,25 fica fora');
  assert.equal(P[7].singles.length, 0, 'o outro canal não recebe o mesmo jogo');
  assert.match(P[6].singles[0].cap, /\{LINK\}/);
  const Q = futPlan({ pool, chans: [{ id: 6, cfg: {} }], posted: [{ canal_id: 6, kind: 'simples', legs: [{ pid: 'fx100' }] }] });
  assert.equal(Q[6].singles.length, 0, 'jogo já entregue hoje');
});
