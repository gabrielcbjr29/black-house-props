import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSeq } from '../collector/seq.js';

// linha do boxscore: [pid, time, pos, titular, min, pts, reb, oreb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const r = (pid, team, min, pts) => [pid, team, 'G', 1, min, pts, 5, 1, 4, 1, 0, 2, 3, 8, 17, 2, 6, 3, 4];
test('seq (30/11): últimos jogos com minutos, mais recente primeiro, só quem jogou nos últimos 45 dias', () => {
  const cur = [
    { d: '2026-11-28', h: 'NYK', a: 'ATL', r: [r(1, 'NYK', 30, 20), r(2, 'ATL', 0, 0)] },
    { d: '2026-11-26', h: 'MIA', a: 'NYK', r: [r(1, 'NYK', 34, 27), r(2, 'ATL', 20, 9)] },
    { d: '2026-09-01', h: 'BOS', a: 'LAL', r: [r(3, 'BOS', 25, 11)] },
  ];
  const s = buildSeq({ date: '2026-11-30', cur, names: { 1: 'Jalen Brunson', 2: 'Fulano', 3: 'Antigo' } });
  assert.deepEqual(s.p.map(p => p[1]), ['Fulano', 'Jalen Brunson']);
  const b = s.p.find(p => p[0] === '1');
  assert.deepEqual(b[3].map(g => [g[0], g[1], g[2], g[4]]), [['2026-11-28', 'ATL', 1, 20], ['2026-11-26', 'MIA', 0, 27]]);
  assert.equal(s.p.find(p => p[0] === '2')[3].length, 1); // o jogo com 0 minuto não entra
});
