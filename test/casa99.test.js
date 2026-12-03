import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEvents, parseEventLines, merge99, fetch99 } from '../collector/casa99.js';

const players = [{ id: 'p1', name: 'Cade Cunningham', team: 'DET' }, { id: 'p2', name: 'Trae Young', team: 'WAS' }];
const det = {
  odds: [{ id: 1, typeId: 2501, price: 1.9524, oddStatus: 0 }, { id: 2, typeId: 2502, price: 1.6667, oddStatus: 0 },
    { id: 3, typeId: 2501, price: 1.9, oddStatus: 0 }, { id: 4, typeId: 2502, price: 1.8, oddStatus: 0 },
    { id: 5, typeId: 2501, price: 1.5, oddStatus: 1 }, { id: 6, typeId: 2502, price: 2.5, oddStatus: 0 }],
  childMarkets: [
    { typeId: 2313, childName: 'Cade Cunningham', sv: '6.5|sa:player:nba-1|DET', desktopOddIds: [[1], [2]] },
    { typeId: 30073, childName: 'Trae Young', sv: '13.5|sa:player:nba-2|WAS', desktopOddIds: [[3], [4]] },
    { typeId: 2318, childName: 'Trae Young', sv: '5.5|x|WAS', desktopOddIds: [[5], [6]] }, // odd suspensa: fica fora
    { typeId: 999, childName: 'Trae Young', sv: '1.5|x|WAS', desktopOddIds: [[3], [4]] }, // mercado que não usamos
  ],
};

test('99play: lê linhas de jogador e ignora odd suspensa e mercado desconhecido', () => {
  const L = parseEventLines(det, players);
  assert.equal(L.length, 2);
  assert.deepEqual(L.find(l => l.mk === '3PA'), { pid: 'p1', mk: '3PA', line: 6.5, books: { '99play': { o: 1.9524, u: 1.6667 } }, src: 'c99' });
  assert.equal(L.find(l => l.mk === 'RA').line, 13.5);
});

test('99play: linha da casa passa por cima da linha de outra fonte', () => {
  const slate = { lines: [{ pid: 'p1', mk: '3PA', line: 8.5, books: { X: { o: 1.9, u: 1.9 } } }, { pid: 'p2', mk: 'PTS', line: 25.5, books: {} }] };
  merge99(slate, parseEventLines(det, players));
  assert.equal(slate.lines.filter(l => l.pid === 'p1' && l.mk === '3PA').length, 1);
  assert.equal(slate.lines.find(l => l.pid === 'p1' && l.mk === '3PA').line, 6.5);
  assert.ok(slate.lines.find(l => l.mk === 'PTS'));
});

test('99play: lê a foto do Supabase e guarda a de jogo que já começou', async () => {
  const slate = { meta: { date: '2026-11-12' }, players, games: [{ id: 'g1', home: 'WAS', away: 'DET' }] };
  const payload = { events: [{ id: 7, champId: 2980, competitorIds: [1, 2], startDate: '2026-11-13T00:00:00Z' }], competitors: [{ id: 1, name: 'Washington Wizards' }, { id: 2, name: 'Detroit Pistons' }], details: { 7: det } };
  assert.equal(parseEvents(payload)[0].teams.join(), 'WAS,DET');
  const state = { providers: {} };
  const L = await fetch99({ slate, state, get: async () => ({ taken_at: '2026-11-12T20:00:00Z', payload }), now: new Date('2026-11-12T21:00:00Z'), log: () => {} });
  assert.equal(L.length, 2);
  // foto nova sem o jogo (já começou): fica a anterior
  const after = await fetch99({ slate, state, get: async () => ({ taken_at: '2026-11-13T01:00:00Z', payload: { events: [], competitors: [], details: {} } }), now: new Date('2026-11-13T01:10:00Z'), log: () => {} });
  assert.equal(after.length, 2);
  // foto velha é ignorada
  const st2 = { providers: {} };
  assert.equal((await fetch99({ slate, state: st2, get: async () => ({ taken_at: '2026-11-11T00:00:00Z', payload }), now: new Date('2026-11-12T21:00:00Z'), log: () => {} })).length, 0);
});

test('parseFeed: feed da ClearEdge vira linhas da 99play (jogo + horário, nome + time, só os dois lados)', async () => {
  const { parseFeed } = await import('../collector/casa99.js');
  const slate = { games: [{ id: 'g1', away: 'WAS', home: 'DET', timeUTC: '2026-12-04T00:00:00Z' }],
    players: [{ id: 'p1', name: 'Cade Cunningham', team: 'DET' }, { id: 'p3', name: 'Alex Sarr', team: 'WAS' }] };
  const base = { game: 'WAS @ DET', away: 'WAS', home: 'DET', start_utc: '2026-12-04T00:00:00+00:00', updated_utc: '2026-12-03T20:00:00+00:00' };
  const feed = { generated_utc: '2026-12-03T20:05:00+00:00', lines: [
    { ...base, player: 'Cade Cunningham', team: 'DET', market: 'points', line: 27.5, over: 1.85, under: 1.9 },
    { ...base, player: 'Alexandre Sarr', team: 'WAS', market: 'rebounds_assists', line: 9.5, over: 1.8, under: 1.95 },
    { ...base, player: 'Cade Cunningham', team: 'DET', market: 'assists', line: 8.5, over: 1.8, under: null },
    { ...base, player: 'Cade Cunningham', team: 'DET', market: 'quarter_especiais_points', line: 7.5, over: 1.8, under: 1.9 },
    { ...base, start_utc: '2026-12-08T00:00:00+00:00', player: 'Cade Cunningham', team: 'DET', market: 'rebounds', line: 5.5, over: 1.8, under: 1.9 },
  ] };
  const out = parseFeed(feed, slate);
  assert.deepEqual(Object.keys(out), ['g1']);
  assert.deepEqual(out.g1.map(l => [l.pid, l.mk, l.line, l.books['99play'].o, l.books['99play'].u]),
    [['p1', 'PTS', 27.5, 1.85, 1.9], ['p3', 'RA', 9.5, 1.8, 1.95]]);
  assert.equal(out.g1[0].books['99play'].at, '2026-12-03T20:00:00+00:00');
});
