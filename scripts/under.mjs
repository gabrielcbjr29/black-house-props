// Black House Under (04/12, pedido do dono; TESTE só no bot do Telegram, sem dinheiro e sem alertas nesta fase).
// Gatilho de PREÇO: under da 99play contra a chance da Kalshi na MESMA linha. EV = chance Kalshi × odd − 1.
//   ENTRAR   EV ≥ 7%, até 150 min do jogo (Kalshi mais firme), sem trava. Stake Kelly 1/4 (banca 100u, teto 2u).
//   NA MIRA  EV ≥ 7% mas ainda falta mais de 150 min: espera a janela.
//   PAPEL    EV entre 0 e 7%, ou EV bom com alguma trava (fica gravado para medir).
// Sequência, minutos e matchup só explicam ou barram; não mandam entrar (teste de 04/12: sem sinal sozinhos).
// Travas: sequência do under ≤ 3/10, minutos subindo (média dos últimos 3 ≥ média dos 10 + 2), jogador em dúvida,
// poucos minutos previstos, EV acima de 30% (linha suspeita).
// Lê public/data/{slate,kalshi,novig,seq,bot}.json e grava public/data/under.json (o bot `under-bot` lê esse arquivo).
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { scan, stakeOf, CFG as RCFG } from './radar.mjs';
import { ALV } from './alavanca.mjs';
import { oidcHeaders } from '../collector/http.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const UCFG = { evMin: .07, evMax: .30, window: 150, leadMin: 10, oddMin: 1.6, oddMax: 4.5, seqVeto: 3, minUp: 2 };
// seq.json: [data, adv, casa, min, pts, reb, oreb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const VAL = { PTS: g => g[4], REB: g => g[5], AST: g => g[7], '3PM': g => g[14] };
const r3 = x => x == null || !Number.isFinite(x) ? null : Math.round(x * 1e3) / 1e3;
const r1 = x => Math.round(x * 10) / 10;

function ctxOf(games, mk, line, opp) {
  if (!games?.length || !VAL[mk]) return null;
  const g10 = games.slice(0, 10), g5 = games.slice(0, 5), v = g => +VAL[mk](g);
  const under = gs => [gs.filter(g => v(g) < line).length, gs.length];
  const mn10 = g10.reduce((s, g) => s + +g[3], 0) / g10.length, mn3 = games.slice(0, 3).reduce((s, g) => s + +g[3], 0) / Math.min(3, games.length);
  const vs = games.filter(g => g[1] === opp);
  return { l10: under(g10), l5: under(g5), med: r1(g10.reduce((s, g) => s + v(g), 0) / g10.length), mn: r1(mn10), mn3: r1(mn3),
    vs: vs.length ? under(vs) : null, sq: g10.map(v) };
}

export function build({ slate, kalshi, novig, seq, bot, now = Date.now(), cfg = UCFG }) {
  const S = scan({ slate, kalshi, novig, now });
  const SQ = new Map((seq?.p ?? []).map(x => [String(x[0]), x[3]]));
  const DV = new Map((bot?.rows ?? []).filter(r => r.dv).map(r => [r.id + '|' + r.m, r.dv]));
  const list = [], l9 = {};
  for (const c of S.cands) {
    if (c.casa === '99play' && c.side === 'u' && ALV.mk.includes(c.mk)) l9[c.pid + '|' + c.mk] = [c.line, c.odd, c.pk]; // fechamento (CLV) das gravadas que saem da lista
    if (c.casa !== '99play' || c.side !== 'u' || c.pk == null || !ALV.mk.includes(c.mk)) continue;
    const mins = Math.round((Date.parse(c.tip) - now) / 6e4), ev = r3(c.pk * c.odd - 1);
    const ctx = ctxOf(SQ.get(c.pid), c.mk, c.line, c.opp);
    const trava = c.odd < cfg.oddMin ? `odd abaixo de ${String(cfg.oddMin).replace('.', ',')}` : c.odd > cfg.oddMax ? 'odd alta demais'
      : c.why === 'jogador em dúvida' ? 'jogador em dúvida'
      : c.why === 'poucos minutos previstos' ? 'poucos minutos previstos'
      : ev > cfg.evMax ? 'EV alto demais (linha suspeita)'
      : ctx && ctx.l10[0] <= cfg.seqVeto ? `sequência do under só ${ctx.l10[0]}/${ctx.l10[1]}`
      : ctx && ctx.mn3 - ctx.mn >= cfg.minUp ? `minutos subindo (${ctx.mn3} nos últimos 3 × ${ctx.mn} nos 10)`
      : mins < cfg.leadMin ? 'jogo começando' : '';
    const st = ev < 0 ? 'fora' : ev < cfg.evMin || trava ? 'papel' : mins > cfg.window ? 'mira' : 'entrar';
    if (st === 'fora') continue;
    list.push({ pid: c.pid, n: c.name, t: c.team, o: c.opp, g: c.game, tip: c.tip, mk: c.mk, l: c.line, odd: c.odd, pk: c.pk, q: c.q, ev, min: mins,
      st, trava: trava || null, stake: st === 'entrar' ? stakeOf(c.pk, c.odd, RCFG) : 0, ctx, dv: DV.get(c.pid + '|' + c.mk) ?? null });
  }
  const ord = { entrar: 0, mira: 1, papel: 2 };
  list.sort((a, b) => ord[a.st] - ord[b.st] || b.ev - a.ev);
  const games = (slate?.games ?? []).map(g => ({ id: g.id, a: g.away, h: g.home, utc: g.timeUTC }));
  return { v: 1, gen: new Date(now).toISOString(), date: S.date, cfg, kalshi: !!kalshi?.list?.length, lidas: S.lidas, games, list, l9,
    n: { entrar: list.filter(x => x.st === 'entrar').length, mira: list.filter(x => x.st === 'mira').length, papel: list.filter(x => x.st === 'papel').length } };
}

// Gabarito automático (04/12, pedido do dono): manda a lista para a função under-bot, que grava as entradas (ENTRAR e
// PAPEL) na tabela under_picks, atualiza o fechamento e liquida pelo boxscore. Chave = token OIDC da rodada do Actions.
async function push(U) {
  const h = await oidcHeaders('black-house-under'); if (!h.Authorization) return 'sem OIDC (fora do Actions)';
  const r = await fetch('https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/under-bot?record=1', { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify(U), signal: AbortSignal.timeout(60000) }).catch(e => ({ ok: false, status: String(e) }));
  return r.ok ? JSON.stringify(await r.json().catch(() => null)) : 'erro ' + r.status;
}

async function main() {
  const pub = join(ROOT, process.argv[2] && !process.argv[2].startsWith('-') ? process.argv[2] : 'public');
  const J = f => { try { return JSON.parse(readFileSync(join(pub, 'data', f), 'utf8')); } catch { return null; } };
  const slate = J('slate.json'); if (!slate?.meta?.date) { console.log('under: sem slate'); return; }
  const U = build({ slate, kalshi: J('kalshi.json'), novig: J('novig.json'), seq: J('seq.json'), bot: J('bot.json') });
  writeFileSync(join(pub, 'data', 'under.json'), JSON.stringify(U));
  console.log(`under: ${U.list.length} unders com Kalshi · ${U.n.entrar} entrar · ${U.n.mira} na mira · ${U.n.papel} papel`);
  console.log('under: gabarito →', await push(U));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
