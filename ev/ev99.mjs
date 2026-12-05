// Black House +EV (04/12, projeto à parte; teste no papel, só daqui para frente — sem backtest, decisão do dono).
// Passo do job coletar: tira do slate as linhas da 99play de PTS, REB, AST e 3PM (com nome, time, jogo e hora) e grava
// public/data/ev99.json, que a função ev-radar lê a cada 10 min para comparar com FanDuel/DraftKings/Pinnacle/Novig.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MK = new Set(['PTS', 'REB', 'AST', '3PM', 'FTA']); // FTA desde 05/12
export function build(slate, now = Date.now()) {
  const P = new Map((slate?.players ?? []).map(p => [String(p.id), p]));
  const G = new Map((slate?.games ?? []).map(g => [g.id, g]));
  const gameOf = t => (slate?.games ?? []).find(g => g.home === t || g.away === t);
  const l = [];
  for (const x of slate?.lines ?? []) {
    const b = x.books?.['99play']; if (!MK.has(x.mk) || !b || !(b.o > 1 || b.u > 1)) continue;
    const p = P.get(String(x.pid)); if (!p) continue;
    const g = gameOf(p.team); if (!g) continue;
    l.push([String(x.pid), p.name, p.team, p.team === g.home ? g.away : g.home, g.id, g.timeUTC, x.mk, x.line, b.o ?? null, b.u ?? null, b.at ?? null, p.status ?? 'ok']);
  }
  return { v: 1, gen: new Date(now).toISOString(), date: slate?.meta?.date ?? null, cols: ['pid', 'nome', 'time', 'adv', 'jogo', 'tip', 'mk', 'linha', 'over', 'under', 'lido', 'status'], l };
}
function main() {
  const pub = join(ROOT, process.argv[2] ?? 'public');
  let slate; try { slate = JSON.parse(readFileSync(join(pub, 'data', 'slate.json'), 'utf8')); } catch { console.log('ev99: sem slate'); return; }
  const E = build(slate);
  writeFileSync(join(pub, 'data', 'ev99.json'), JSON.stringify(E));
  console.log(`ev99: ${E.l.length} linhas da 99play (PTS/REB/AST/3PM)`);
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
