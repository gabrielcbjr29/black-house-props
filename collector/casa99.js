// Linhas de jogador da 99play (a casa que o usuário usa), que viram a linha principal do bot e dos tops.
// A 99play usa o sportsbook da Altenar; a API de widget é pública (a mesma que o site chama no navegador).
// As duas integrações do código do site (24games1 e 24games2) trazem as mesmas linhas e odds.
// O leitor no PC do usuário guarda GetEvents + GetEventDetails (só mercados de jogador) no Supabase;
// aqui viram {pid, mk, line, books: {'99play': {o, u}}}. Jogo que já começou mantém a última foto antes do início.
import { getJSON, normName, oidcHeaders } from './http.js';
import { TEAM_BY_NAME } from './oddsapi.js';

export const C99_INTEGRATION = '24games1'; // usado pelo leitor (tools/c99-reader.js)
export const C99_BOOK = '99play';
const NBA_CHAMP = 2980;
// typeId do mercado de jogador na Altenar → nosso código
export const C99_MARKETS = {
  768: 'PTS', 772: 'REB', 770: 'AST', 774: '3PM', 773: 'STL', 771: 'BLK', 25050: 'TOV', 2312: 'PF',
  2313: '3PA', 2314: '2PA', 2315: 'FGM', 2317: 'FTM', 2318: 'FTA', 2322: '2PM',
  30070: 'PR', 30071: 'PA', 30072: 'PRA', 30073: 'RA', 30078: 'SB',
};
const OVER = 2501, UNDER = 2502;
const teamOf = c => TEAM_BY_NAME[String(c?.name || '').toLowerCase()] || c?.abbreviation || null;

/* jogos da NBA na 99play → [{id, start, teams: [abbr, abbr]}] */
export function parseEvents(json) {
  const comp = new Map((json?.competitors || []).map(c => [c.id, c]));
  return (json?.events || []).filter(e => e.champId === NBA_CHAMP && (e.competitorIds || []).length === 2)
    .map(e => ({ id: e.id, start: e.startDate, teams: e.competitorIds.map(id => teamOf(comp.get(id))) }));
}

/* detalhes de um jogo → linhas por jogador/mercado (uma por par; se vier mais de uma, a mais equilibrada) */
export function parseEventLines(json, players) {
  const odds = new Map((json?.odds || []).map(o => [o.id, o]));
  const byName = new Map();
  for (const p of players) { const k = normName(p.name); (byName.get(k) || byName.set(k, []).get(k)).push(p); }
  const best = {};
  for (const m of json?.childMarkets || []) {
    const mk = C99_MARKETS[m.typeId]; if (!mk || !m.childName) continue;
    const [lineS, , team] = String(m.sv || '').split('|');
    const line = parseFloat(lineS); if (!Number.isFinite(line)) continue;
    const ids = (m.desktopOddIds || []).flat();
    let o = null, u = null;
    for (const id of ids) { const x = odds.get(id); if (!x || x.oddStatus !== 0 || !(x.price > 1)) continue; if (x.typeId === OVER) o = x.price; else if (x.typeId === UNDER) u = x.price; }
    if (!o || !u) continue;
    const cands = byName.get(normName(m.childName)) || [];
    const p = cands.length > 1 ? cands.find(c => c.team === team) || cands[0] : cands[0];
    if (!p) continue;
    const key = p.id + '|' + mk, bal = Math.abs(1 / o - 1 / u), cur = best[key];
    if (!cur || bal < cur.bal) best[key] = { pid: p.id, mk, line, o, u, bal };
  }
  return Object.values(best).map(b => ({ pid: b.pid, mk: b.mk, line: b.line, books: { [C99_BOOK]: { o: b.o, u: b.u } }, src: 'c99' }));
}

/* 03/12: feed de props da 99play da ClearEdge (parceiro; chave em CLEAREDGE_KEY, só no header). Atualiza a cada ~30 min,
   cache de 5 min, só pré-jogo e só odds confirmadas nos últimos 75 min. Sem ids: jogo = siglas + horário, jogador =
   nome + time. Preço já vem truncado como a 99play paga. "ladders" (X ou mais) e "team_lines" são outros mercados: fora. */
export const CE_URL = 'https://api.clearedgeapp.com.br/api/v1/parceiros/99play/nba/props';
export const CE_MARKETS = {
  points: 'PTS', rebounds: 'REB', assists: 'AST', three_pointers_made: '3PM', three_pointers_attempted: '3PA',
  steals: 'STL', blocks: 'BLK', turnovers: 'TOV', personal_fouls: 'PF', points_rebounds: 'PR', points_assists: 'PA',
  rebounds_assists: 'RA', points_rebounds_assists: 'PRA', steals_blocks: 'SB', field_goals_made: 'FGM',
  free_throws_made: 'FTM', free_throws_attempted: 'FTA', two_pointers_made: '2PM', two_pointers_attempted: '2PA',
};
/* feed → {gameId: [linhas]} no mesmo formato do parseEventLines (só linhas com os dois lados, como o leitor antigo) */
export function parseFeed(feed, slate) {
  const out = {}, byName = new Map();
  for (const p of slate.players || []) { const k = normName(p.name) + '|' + p.team; byName.set(k, p); }
  const loose = new Map(); for (const p of slate.players || []) { const k = normName(p.name); (loose.get(k) || loose.set(k, []).get(k)).push(p); }
  const best = {};
  for (const l of feed?.lines || []) {
    const mk = CE_MARKETS[l.market]; if (!mk) continue;
    const line = +l.line, o = +l.over, u = +l.under;
    if (!Number.isFinite(line) || !(o > 1) || !(u > 1)) continue;
    // mesmo confronto e mesmo horário (até 6 h de diferença): o feed traz jogos dos próximos dias
    const g = (slate.games || []).find(x => x.away === l.away && x.home === l.home && (!x.timeUTC || !l.start_utc || Math.abs(Date.parse(x.timeUTC) - Date.parse(l.start_utc)) < 6 * 3600e3));
    if (!g) continue;
    const nk = normName(l.player);
    // reserva: sobrenome + inicial no mesmo time ("Alexandre Sarr" × "Alex Sarr"), só se for um só
    const ini = (n, t) => { const w = normName(n).split(' '); return w[0]?.[0] + ' ' + w.at(-1) + '|' + t; };
    const pIni = () => { const c = (slate.players || []).filter(x => ini(x.name, x.team) === ini(l.player, l.team)); return c.length === 1 ? c[0] : null; };
    const p = byName.get(nk + '|' + l.team) || (loose.get(nk) || []).find(x => x.team === g.home || x.team === g.away) || pIni();
    if (!p) continue;
    const key = g.id + '|' + p.id + '|' + mk, bal = Math.abs(1 / o - 1 / u), cur = best[key];
    if (!cur || bal < cur.bal) best[key] = { g: g.id, bal, l: { pid: p.id, mk, line, books: { [C99_BOOK]: { o, u, at: l.updated_utc || feed.generated_utc } }, src: 'clearedge' } };
  }
  for (const b of Object.values(best)) (out[b.g] ||= []).push(b.l);
  return out;
}

/**
 * Linhas da 99play para os jogos de hoje. Desde 03/12 vêm do feed da ClearEdge (CLEAREDGE_KEY), sem o PC do usuário.
 * Sem a chave ou com o feed fora, segue o caminho antigo: a 99play recusa os servidores do GitHub, então quem lê é o navegador
 * do app Claude no computador do usuário (tarefa agendada, tools/c99-reader.js), que grava a foto no Supabase
 * (função c99-ingest). Aqui a coleta lê a foto mais recente. state: data/odds-state.json (providers.c99).
 * Devolve as linhas do dia: as da foto nova + a última foto dos jogos que já começaram (somem da foto nova).
 */
export const C99_SNAPSHOT_URL = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/c99-ingest?latest=1';
export async function fetch99({ slate, state, now = new Date(), log = console.log, get = getJSON, maxAgeH = 18 }) {
  const date = slate.meta?.date;
  const S = state.providers.c99 ||= {};
  if (S.date !== date) { S.date = date; S.events = {}; }
  const ours = new Map(slate.games.map(g => [[g.away, g.home].sort().join('|'), g]));
  let snap = null;
  // 29/11: a foto só sai com chave (token OIDC da rodada do Actions; fora do Actions, C99_TOKEN no ambiente)
  const headers = { ...(await oidcHeaders('black-house-c99')), ...(process.env.C99_TOKEN ? { 'x-bh-key': process.env.C99_TOKEN } : {}) };
  try { snap = await get(C99_SNAPSHOT_URL, { timeout: 30000, headers }); } catch (e) { log(`  99play: foto indisponível (${e.message})`); }
  const p = snap?.payload, age = snap?.taken_at ? (now.getTime() - Date.parse(snap.taken_at)) / 3600e3 : Infinity;
  let used = 0;
  if (p && age <= maxAgeH) {
    for (const ev of parseEvents(p)) {
      const g = ours.get(ev.teams.slice().sort().join('|')); if (!g || !p.details?.[ev.id]) continue;
      const lines = parseEventLines(p.details[ev.id], slate.players.filter(x => x.team === g.home || x.team === g.away));
      // cada linha leva a hora da leitura (o bot avisa quando a odd ficou velha, ex.: PC desligado)
      for (const l of lines) if (l.books?.['99play']) l.books['99play'].at = snap.taken_at;
      if (lines.length) { S.events[g.id] = { at: snap.taken_at, ev: ev.id, lines }; used++; }
    }
  } else if (p) log(`  99play: foto de ${Math.round(age)}h atrás, velha demais; uso a última guardada`);
  // id do jogo na Altenar (link do jogo nos posts e bilhete automático): a foto do leitor lista os jogos dias antes,
  // então serve mesmo velha (até 4 dias); o feed da ClearEdge não tem id
  const evId = {};
  if (p && age <= 96) for (const ev of parseEvents(p)) { const g = ours.get(ev.teams.slice().sort().join('|')); if (g) evId[g.id] = ev.id; }
  // feed da ClearEdge: passa por cima da foto do leitor nos jogos que ele traz
  let ce = 0;
  const key = process.env.CLEAREDGE_KEY;
  if (key) {
    let feed = null;
    try { feed = await get(CE_URL, { timeout: 30000, retries: 1, headers: { 'X-API-Key': key } }); } catch (e) { log(`  99play (ClearEdge): indisponível (${e.message}); fico com a foto do leitor`); }
    if (feed?.lines) {
      let nl = 0;
      for (const [gid, lines] of Object.entries(parseFeed(feed, slate))) { S.events[gid] = { at: feed.generated_utc, ev: evId[gid] ?? S.events[gid]?.ev ?? null, lines, src: 'clearedge' }; ce++; nl += lines.length; }
      // hora do retrato: o bot usa para dizer se a 99play está atualizada (o feed só traz odd confirmada nos últimos 75 min)
      S.ce = { gen: feed.generated_utc, jogos: ce, linhas: nl, lido: now.toISOString() };
      // 04/12 (pedido do dono: Under com os jogos de amanhã e depois): linhas de PTS/REB/AST/3PM dos jogos que NÃO são de
      // hoje e começam nas próximas 48 h, como vieram do feed (rebuild-bot grava public/data/c99prox.json)
      const hoje = new Set(Object.keys(parseFeed(feed, slate))), PX = new Set(['PTS', 'REB', 'AST', '3PM', 'FTA']);
      const isHoje = l => (slate.games || []).some(x => hoje.has(x.id) && x.away === l.away && x.home === l.home && Math.abs(Date.parse(x.timeUTC) - Date.parse(l.start_utc)) < 6 * 3600e3);
      S.prox = { gen: feed.generated_utc, l: feed.lines.filter(l => PX.has(CE_MARKETS[l.market]) && +l.over > 1 && +l.under > 1 && Date.parse(l.start_utc) > now.getTime() + 5 * 6e4 && Date.parse(l.start_utc) < now.getTime() + 48 * 3600e3 && !isHoje(l))
        .map(l => [l.player, l.team, l.home, l.away, l.start_utc, CE_MARKETS[l.market], +l.line, +l.over, +l.under, l.updated_utc ?? feed.generated_utc]) };
      // 06/12 (passo 0 das ladders, plano "Under robusto"): só CONTA e guarda exemplos do que o feed traz além das linhas
      // de jogador (ladders "X ou mais", team_lines, mercados fora do mapa). Nada disso entra no cálculo.
      const amostra = (arr) => (Array.isArray(arr) ? arr : []).slice(0, 20);
      const fora = {}; for (const l of feed.lines) if (!CE_MARKETS[l.market]) fora[l.market] = (fora[l.market] ?? 0) + 1;
      S.extra = { gen: feed.generated_utc, chaves: Object.keys(feed), counts: feed.counts ?? null, foraDoMapa: fora,
        ladders: { n: Array.isArray(feed.ladders) ? feed.ladders.length : null, exemplos: amostra(feed.ladders) },
        team_lines: { n: Array.isArray(feed.team_lines) ? feed.team_lines.length : null, exemplos: amostra(feed.team_lines) } };
      log(`  99play (ClearEdge): retrato de ${feed.generated_utc}, ${feed.counts?.lines ?? feed.lines.length} linhas no feed, ${ce} jogos de hoje`);
    }
  }
  for (const [gid, ev] of Object.entries(evId)) if (S.events[gid] && !S.events[gid].ev) S.events[gid].ev = ev;
  const all = Object.values(S.events).flatMap(x => x.lines);
  log(`  99play: foto do leitor de ${snap?.taken_at ?? '—'} (${used} jogos), ClearEdge ${ce} jogos, ${Object.keys(S.events).length} com linhas, ${all.length} linhas de jogador`);
  return all;
}

/* linha da 99play passa por cima de qualquer outra do mesmo jogador/mercado */
export function merge99(slate, lines) {
  const k = l => l.pid + '|' + l.mk, has = new Set(lines.map(k));
  slate.lines = [...(slate.lines || []).filter(l => !has.has(k(l))), ...lines];
  return lines.length;
}
