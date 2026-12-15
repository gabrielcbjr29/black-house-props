// Monta o corpo do webhook a partir de uma entrada da pauta dos canais (canal.json) — 15/12.
// Formato combinado com o dono (ver README, "Webhook externo das análises").
import { isoBR, linhaTxt, seqTxt } from './webhook-core.js';

export const MERCADO = { PTS: 'Pontos', REB: 'Rebotes', AST: 'Assistências', '3PM': 'Bolas de 3 convertidas', PRA: 'Pts+Reb+Ast', PR: 'Pts+Reb', PA: 'Pts+Ast', RA: 'Reb+Ast',
  FGM: 'Arremessos convertidos', FGA: 'Arremessos tentados', '2PM': 'Arremessos de 2 convertidos', '2PA': 'Arremessos de 2 tentados', '3PA': 'Bolas de 3 tentadas',
  FTM: 'Lances livres convertidos', FTA: 'Lances livres tentados', STL: 'Roubos', BLK: 'Tocos', SB: 'Roubos+Tocos', TOV: 'Erros', PF: 'Faltas',
  GOLS: 'Over/under gols', GOLS1T: 'Over/under gols 1º tempo', BTTS: 'Ambas marcam', BTTS1T: 'Ambas marcam 1º tempo' };

const pct = x => Math.round(x * 100);
const num = x => (Number.isInteger(x) ? String(x) : (+x).toFixed(1)).replace('.', ',');
const clamp100 = x => Math.max(0, Math.min(100, Math.round(x)));
const legsOf = x => x.legs ?? [x];
const isFut = l => l.sp === 'fut';
const linhaDe = l => /^BTTS/.test(l.mk) ? (l.side === 'u' ? 'Não' : 'Sim') : linhaTxt(l.side, l.line);
export const idNBA = (canalId, date, x) => `${legsOf(x).some(isFut) ? 'fut' : 'nba'}-${canalId}-${date}-${x.key}`;

function seqDe(l) {
  if (Array.isArray(l.l10) && l.l10[1]) return `bateu em ${l.l10[0]} dos últimos ${l.l10[1]} jogos`;
  return seqTxt(l.sq, l.line, l.side);
}
function statsDe(l) {
  const out = [];
  const v = (Array.isArray(l.sq) ? l.sq : []).slice(0, 10).map(Number).filter(Number.isFinite);
  if (v.length) out.push(`últimos ${v.length}: ${v.join('-')} (média ${num(v.reduce((a, b) => a + b, 0) / v.length)})`);
  if (Array.isArray(l.l5) && l.l5[1]) out.push(`L5 ${l.l5[0]}/${l.l5[1]}`);
  if (l.sc != null) out.push(`nota de sequência ${pct(+l.sc)}`);
  else if (l.p != null) out.push(`chance ${pct(+l.p)}%`);
  if (+l.edge > 0) out.push(`EV +${(+l.edge * 100).toFixed(1).replace('.', ',')}%`);
  if (l.mu != null && Math.abs(+l.mu) >= .2) out.push(+l.mu > 0 ? 'matchup a favor' : 'matchup contra');
  return out.join(' · ') || null;
}
function perna(l, odd) {
  const fut = isFut(l);
  return {
    esporte: fut ? 'Futebol' : 'NBA',
    jogo: l.away && l.home ? (fut ? `${l.home} x ${l.away}` : `${l.away} x ${l.home}`) : (l.name ?? null),
    liga: fut ? (l.league ?? null) : 'NBA',
    inicio_jogo: l.tip ? isoBR(new Date(l.tip)) : null,
    mercado: MERCADO[l.mk] ?? l.mk,
    jogador: fut ? null : (l.name ?? null),
    linha: linhaDe(l),
    odd_referencia: Number.isFinite(+odd) && +odd > 1 ? +odd : null,
    confianca: l.sc != null ? clamp100(+l.sc * 100) : l.p != null ? clamp100(+l.p * 100) : null,
    sequencia: seqDe(l),
    estatisticas: statsDe(l),
  };
}

// x = entrada da pauta (simples ou múltipla); texto = o texto exatamente como saiu no Telegram (ou null)
export function analiseNBA({ x, canalId, date, texto = null, agora = new Date() }) {
  const legs = legsOf(x);
  const base = { tipo: 'analise', id: idNBA(canalId, date, x), gerado_em: isoBR(agora) };
  if (legs.length === 1) return { ...base, ...perna(legs[0], x.odd ?? legs[0].odd), texto_telegram: texto };
  const ps = legs.map(l => perna(l, l.odd)), first = legs.map(l => Date.parse(l.tip)).filter(Number.isFinite).sort((a, b) => a - b)[0];
  return { ...base,
    esporte: [...new Set(ps.map(p => p.esporte))].join(' + '),
    jogo: [...new Set(ps.map(p => p.jogo))].join(' | '),
    liga: [...new Set(ps.map(p => p.liga).filter(Boolean))].join(' | ') || null,
    inicio_jogo: first ? isoBR(new Date(first)) : null,
    mercado: `Múltipla (${legs.length} pernas)`,
    jogador: null,
    linha: ps.map(p => `${p.jogador ?? p.jogo} ${p.mercado} ${p.linha}`).join(' + '),
    odd_referencia: Number.isFinite(+x.odd) ? +x.odd : null,
    confianca: x.prob != null ? clamp100(+x.prob * 100) : null,
    sequencia: ps.map(p => p.sequencia && `${p.jogador ?? p.jogo}: ${p.sequencia}`).filter(Boolean).join(' | ') || null,
    estatisticas: ps.map(p => p.estatisticas && `${p.jogador ?? p.jogo}: ${p.estatisticas}`).filter(Boolean).join(' | ') || null,
    texto_telegram: texto,
    pernas: ps,
  };
}
// ranking do dia do canal = a ordem da pauta (a melhor primeiro). Entradas ainda não postadas: texto_telegram null.
export function topNBA({ canalId, canalNome = null, date, itens, textos = {}, agora = new Date(), max = 20 }) {
  return { tipo: 'top_do_dia', id: `top-nba-${canalId}-${date}`, gerado_em: isoBR(agora), esporte: 'NBA', data: date, canal: canalNome,
    entradas: (itens ?? []).slice(0, max).map(x => analiseNBA({ x, canalId, date, texto: textos[x.key] ?? null, agora })) };
}
// análise de exemplo (teste da integração): id sempre novo, marcado como teste
export function exemploNBA(agora = new Date()) {
  const tip = new Date(agora.getTime() + 3 * 36e5).toISOString();
  const x = { key: 'teste', name: 'Jogador Exemplo', team: 'BOS', opp: 'NYK', away: 'NYK', home: 'BOS', mk: 'PTS', side: 'o', line: 24.5, odd: 1.87,
    p: .64, edge: .062, tip, sq: [28, 31, 22, 27, 30, 26, 25, 33, 19, 29] };
  const a = analiseNBA({ x, canalId: 0, date: isoBR(agora).slice(0, 10), agora,
    texto: '🏀 NBA 🏀\n💰 1 unidade\nJogador Exemplo · mais de 24,5 pontos @1,87\nSequência: 28-31-22-27-30-26-25-33-19-29\n🔞 18+ · Aposte com responsabilidade' });
  return { ...a, id: `teste-nba-${agora.getTime()}`, teste: true };
}
