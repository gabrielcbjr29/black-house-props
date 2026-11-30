// Sequência por jogador (30/11, pedido do dono: "/seq brunson pontos" no bot).
// Todos os jogadores da liga com jogo nesta temporada (não só os do dia), os últimos 20 jogos com minutos,
// numa linha compacta. O bot só baixa este arquivo quando alguém pede /seq.
// Linha: [data, adversário, casa(1/0), min, pts, reb, oreb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const RI = { pid: 0, team: 1, min: 4, pts: 5, reb: 6, oreb: 7, ast: 8, stl: 9, blk: 10, tov: 11, pf: 12, fgm: 13, fga: 14, tpm: 15, tpa: 16, ftm: 17, fta: 18 };
export const SEQ_COLS = ['data', 'adv', 'casa', 'min', 'pts', 'reb', 'oreb', 'ast', 'stl', 'blk', 'tov', 'pf', 'fgm', 'fga', 'tpm', 'tpa', 'ftm', 'fta'];

export function buildSeq({ date, cur = [], names = {}, n = 20, diasMax = 45 }) {
  const jogos = cur.filter(g => g && g.r && g.d < date).sort((a, b) => (b.d > a.d ? 1 : b.d < a.d ? -1 : 0));
  const lim = new Date(Date.parse(date + 'T12:00:00Z') - diasMax * 864e5).toISOString().slice(0, 10);
  const P = new Map();
  for (const g of jogos) for (const r of g.r) {
    if (!(r[RI.min] > 0)) continue;
    let p = P.get(r[RI.pid]); if (!p) { p = { team: r[RI.team], logs: [] }; P.set(r[RI.pid], p); }
    if (p.logs.length >= n) continue;
    const casa = r[RI.team] === g.h ? 1 : 0;
    p.logs.push([g.d, casa ? g.a : g.h, casa, r[RI.min], r[RI.pts], r[RI.reb], r[RI.oreb], r[RI.ast], r[RI.stl], r[RI.blk], r[RI.tov], r[RI.pf], r[RI.fgm], r[RI.fga], r[RI.tpm], r[RI.tpa], r[RI.ftm], r[RI.fta]]);
  }
  const p = [];
  for (const [pid, x] of P) { if (x.logs[0][0] < lim || !names[pid]) continue; p.push([String(pid), names[pid], x.team, x.logs]); }
  p.sort((a, b) => a[1].localeCompare(b[1]));
  return { date, cols: SEQ_COLS, p };
}
