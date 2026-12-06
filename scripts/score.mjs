// Score de Confiança do Under (06/12, plano "Under robusto", aprovado pelo dono) — MODO SOMBRA.
// 0–100: o quanto confiar no preço justo da entrada. Só pode REBAIXAR (ENTRAR → PAPEL) e reduzir stake;
// nunca transforma EV abaixo do mínimo em ENTRAR. Até a revisão (~2 semanas de CLV gravado) é só gravado
// (under_picks.score e ctx.score) e mostrado; não decide nada. Pesos = chute inicial, a calibrar pelo CLV.
//   fontes que concordam  até 40 · casas dos EUA (2: 15, 3: 20, 4+: 25) + Kalshi 10 (se a até 3 pt da EUA)
//   folga do EV           até 25 · 0 em EV 7%, 25 em EV 17%+
//   distância das fontes  até 15 · ≤ 1 pt 15 · ≤ 2 pt 10 · ≤ 3 pt 5 · fonte única 5
//   histórico da fonte    até 10 · 5 enquanto não há 30+ entradas com CLV por fonte
//   preço recente         até 10 · foto com menos de 20 min e jogo em até 150 min
//   travas                desconta · sequência ≤ 3/10 −15 · minutos subindo −10 · dúvida −20 · poucos minutos −10 · zona aberta −5
export const SCORE = { evMin: .07, evTop: .17, concorda: .03, frescoMin: 20, janela: 150, hist: { EUA: 5, Kalshi: 5, Peso: 0 } };
export function scoreOf(x, { gen = null, now = Date.now(), cfg = SCORE } = {}) {
  const p = { fontes: 0, folga: 0, dist: 0, hist: cfg.hist[x.fonte] ?? 5, recente: 0, travas: 0 };
  const eu = x.pe != null && x.ne >= 2, k = x.pk != null;
  if (x.fonte !== 'Peso') {
    if (eu) p.fontes += x.ne >= 4 ? 25 : x.ne === 3 ? 20 : 15;
    if (k && (!eu || Math.abs(x.pk - x.pe) <= cfg.concorda)) p.fontes += 10;
    if (eu && k) { const d = Math.abs(x.pk - x.pe); p.dist = d <= .01 ? 15 : d <= .02 ? 10 : d <= .03 ? 5 : 0; } else if (eu || k) p.dist = 5;
  }
  if (x.ev != null) p.folga = Math.round(Math.max(0, Math.min(1, (x.ev - cfg.evMin) / (cfg.evTop - cfg.evMin))) * 25);
  const idade = gen ? (now - Date.parse(gen)) / 6e4 : 999, mins = x.tip ? (Date.parse(x.tip) - now) / 6e4 : 999;
  if (idade <= cfg.frescoMin && mins <= cfg.janela) p.recente = 10;
  const tr = String(x.trava ?? ''), c = x.ctx ?? {};
  if (c.l10 && c.l10[0] <= 3) p.travas -= 15;
  if (/minutos subindo/.test(tr) || (c.mn3 != null && c.mn != null && c.mn3 - c.mn >= 2)) p.travas -= 10;
  if (/dúvida/.test(tr)) p.travas -= 20;
  if (/poucos minutos/.test(tr)) p.travas -= 10;
  if (c.zn?.tg === 'aberta') p.travas -= 5;
  const v = Math.max(0, Math.min(100, p.fontes + p.folga + p.dist + p.hist + p.recente + p.travas));
  return { v, p };
}
// Kelly pelo score (SOMBRA): fração entre 1/8 e 1/4; só calculado e gravado em ctx.kelly
export const kellyFrac = s => s < 40 ? 0.125 : Math.min(0.25, 0.125 + (s - 40) / 60 * 0.125);
// Tetos de exposição (06/12, valem já: só reduzem stake). Ordem: maior score primeiro.
export const TETOS = { jogador: 2, jogo: 3, dia: 8 };
export function aplicaTetos(itens, tetos = TETOS) {
  const porJ = new Map(), porG = new Map(); let dia = 0;
  for (const x of [...itens].filter(x => x.stake > 0).sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.ev - a.ev)) {
    const bruto = x.stake, livre = Math.max(0, Math.min(tetos.jogador - (porJ.get(x.pid) ?? 0), tetos.jogo - (porG.get(x.g) ?? 0), tetos.dia - dia));
    const final = Math.round(Math.min(bruto, livre) * 20) / 20;
    x.stake = final; x.ctx = { ...(x.ctx ?? {}), kelly: { ...(x.ctx?.kelly ?? {}), bruto, final, corte: final < bruto ? (livre === tetos.dia - dia ? 'teto do dia' : livre === tetos.jogo - (porG.get(x.g) ?? 0) ? 'teto do jogo' : 'teto do jogador') : null } };
    if (final <= 0) { x.st = 'papel'; x.trava = x.ctx.kelly.corte; }
    porJ.set(x.pid, (porJ.get(x.pid) ?? 0) + final); porG.set(x.g, (porG.get(x.g) ?? 0) + final); dia += final;
  }
  return itens;
}
