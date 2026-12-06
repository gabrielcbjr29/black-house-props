import test from 'node:test';
import assert from 'node:assert/strict';
import { seqScore, volumePool, buildBingo, volumePlan } from '../scripts/volume.mjs';

const now = Date.parse('2026-12-06T15:00:00Z');
const slate = { games: ['AAA-BBB', 'CCC-DDD', 'EEE-FFF', 'GGG-HHH'].map((s, i) => { const [away, home] = s.split('-'); return { id: 'g' + i, away, home, timeUTC: '2026-12-07T00:00:00Z' }; }) };
const teams = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF', 'GGG', 'HHH'];
const row = (i, o = {}) => ({ id: String(100 + i), n: 'Jogador ' + i, t: teams[i % 8], o: teams[(i + 1) % 8], m: 'PTS', s: i % 2 ? 'o' : 'u', l: 10.5,
  d: 1.5 + (i % 5) * .1, c9: 1, mn: 30, st: 'ok', l10: [7 + (i % 4), 10], l5: [4 + (i % 2), 5], ss: [14, 20], hh: [2, 3], dv: { r: i % 2 ? 25 : 5, of: 30 }, sq: [1, 2, 3], ...o });

test('nota de sequência: L10/L5/temporada/vs e matchup', () => {
  const a = seqScore(row(0, { l10: [10, 10], l5: [5, 5], ss: [20, 20], hh: [3, 3], s: 'o', dv: { r: 30, of: 30 } }));
  assert.equal(a.s, 1.05); // tudo 100% + matchup máximo
  const b = seqScore(row(0, { l10: [7, 10], s: 'u', dv: { r: 30, of: 30 } })); // under contra defesa que cede muito
  assert.ok(b.m === -1 && b.s < seqScore(row(0, { l10: [7, 10], s: 'u', dv: { r: 1, of: 30 } })).s);
});

test('pool: só sequência boa, odd da 99play fresca, sem matchup muito contra', () => {
  const bot = { rows: [row(0), row(1, { l10: [6, 10] }), row(2, { c9: 0 }), row(3, { st: 'questionable' }), row(4, { s: 'u', dv: { r: 30, of: 30 } }), row(5, { d: 2.6 })] };
  const P = volumePool({ bot, slate, now });
  assert.deepEqual(P.map(x => x.pid), ['100']);
});

test('bingo entra na faixa, sem repetir jogador, e não repete bingo igual', () => {
  const bot = { rows: Array.from({ length: 16 }, (_, i) => row(i)) };
  const pool = volumePool({ bot, slate, now });
  const B = buildBingo(pool, 5, 10);
  assert.ok(B.odd >= 5 && B.odd <= 10);
  assert.equal(new Set(B.legs.map(l => l.pid)).size, B.legs.length);
  const B2 = buildBingo(pool, 5, 10, { sigs: new Set([B.sig]) });
  assert.ok(B2 && B2.sig !== B.sig);
});

test('dois canais em volume não dividem jogador nas individuais e cada um ganha a escada', () => {
  const bot = { rows: Array.from({ length: 24 }, (_, i) => row(i)) };
  const V = volumePlan({ bot, slate, chans: [{ id: 1, cfg: { max: 5 } }, { id: 2, cfg: { max: 5 } }], now });
  const a = V.canais[1].singles.map(x => x.pid), b = V.canais[2].singles.map(x => x.pid);
  assert.equal(a.length, 5); assert.equal(b.length, 5);
  assert.equal(a.filter(x => b.includes(x)).length, 0);
  assert.ok(V.canais[1].multis.length >= 3);
  for (const m of V.canais[1].multis) { const [lo, hi] = m.band.slice(5).split('-').map(Number); assert.ok(m.odd >= lo && m.odd <= hi, m.band + ' ' + m.odd); }
});
