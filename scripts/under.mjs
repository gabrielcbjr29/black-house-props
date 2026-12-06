// Black House Under (04/12, pedido do dono; TESTE só no bot do Telegram, sem dinheiro e sem alertas nesta fase).
// Gatilho de PREÇO: under da 99play contra a chance justa na MESMA linha (casas dos EUA; sem elas, Kalshi). EV = chance × odd − 1.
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
import { euaAt, nk, bestAt, BOOK_NAME } from '../public/eua.js';
import { golazoAt } from '../collector/golazo.js';
import { zonaMatch } from '../public/zonas.js';
import { scoreOf, kellyFrac, aplicaTetos } from './score.mjs';
import { buildProps } from '../public/engine.js';
import { pesoOf, PESO } from './peso.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const UCFG = { evMin: .07, evMax: .30, window: 150, leadMin: 10, oddMin: 1.6, oddMax: 4.5, seqVeto: 3, minUp: 2 };
// seq.json: [data, adv, casa, min, pts, reb, oreb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const VAL = { PTS: g => g[4], REB: g => g[5], AST: g => g[7], '3PM': g => g[14], PRA: g => g[4] + g[5] + g[7], PR: g => g[4] + g[5], PA: g => g[4] + g[7], RA: g => g[5] + g[7], FTA: g => g[17] };
// 04/12 (pedido do dono): preço justo pelas casas dos EUA (FanDuel/DraftKings/Pinnacle/Novig, public/eua.js) e, onde elas não
// têm a linha, a Kalshi. Com as casas dos EUA entram também os combinados (a Kalshi só tem PTS/REB/AST/3PM).
const MKS = Object.keys(VAL);
const r3 = x => x == null || !Number.isFinite(x) ? null : Math.round(x * 1e3) / 1e3;
const r1 = x => Math.round(x * 10) / 10;

// jogos parecidos (05/12, ideia do PropsMadness): mp = under nos jogos com minutagem a até 4 min da prevista (xm), nos últimos 20;
// wo = sem o colega que está fora (do bot.json, mesma linha)
function ctxOf(games, mk, line, opp, xm = null, wo = null) {
  if (!games?.length || !VAL[mk]) return null;
  const g10 = games.slice(0, 10), g5 = games.slice(0, 5), v = g => +VAL[mk](g);
  const under = gs => [gs.filter(g => v(g) < line).length, gs.length];
  const mn10 = g10.reduce((s, g) => s + +g[3], 0) / g10.length, mn3 = games.slice(0, 3).reduce((s, g) => s + +g[3], 0) / Math.min(3, games.length);
  const vs = games.filter(g => g[1] === opp);
  return { l10: under(g10), l5: under(g5), med: r1(g10.reduce((s, g) => s + v(g), 0) / g10.length), mn: r1(mn10), mn3: r1(mn3),
    vs: vs.length ? under(vs) : null, sq: g10.map(v), ...parecidos(games, v, line, xm, wo) };
}
function parecidos(games, v, line, xm, wo) {
  const o = {};
  if (xm >= 8) { const gs = (games ?? []).slice(0, 20).filter(g => Math.abs(+g[3] - xm) <= 4); if (gs.length >= 3) o.mp = [gs.filter(g => v(g) < line).length, gs.length, xm]; }
  if (wo?.h?.[1] >= 2) o.wo = { q: wo.q, h: wo.h, x: wo.x };
  return o;
}

// 05/12 (pedido do dono): em cada under, as 3 casas com a melhor odd (leitura ampla de 20 casas dos EUA), a odd da Golazo na
// mesma linha e a odd mínima (abaixo dela o EV some; e a de EV 7%). Lista `fora`: unders da 99play cujo preço é melhor em outra
// casa (EV 5%+ pela chance justa), para o dono procurar um espelho no Brasil.
const r2 = x => Math.round(x * 100) / 100;
function precos(x, eua, GZ) {
  const top = bestAt(eua, x.n, x.mk, x.l, 'u').map(([b, o]) => [BOOK_NAME[b] ?? b, o]);
  const g = golazoAt(GZ.get(nk(x.n) + '|' + x.mk), x.l, 'u');
  return { top, og: g?.odd ?? null, oml: x.pf ? r2(1 / x.pf) : null, om7: x.pf ? r2(1.07 / x.pf) : null,
    evTop: top[0] && x.pf ? r3(x.pf * top[0][1] - 1) : null, evG: g?.odd && x.pf ? r3(x.pf * g.odd - 1) : null };
}
export function build({ slate, kalshi, novig, seq, bot, eua = null, prox = null, golazo = null, zonas = null, now = Date.now(), cfg = UCFG }) {
  const ZN = (pid, opp, mk) => { const m = zonaMatch(zonas, pid, opp, mk); return m ? { zn: { tg: m.tag, zm: m.zm, sh: m.sh, tp: m.top } } : {}; };
  const GZ = new Map(); for (const l of golazo?.lines ?? []) (GZ.get(nk(l.name) + '|' + l.mk) ?? GZ.set(nk(l.name) + '|' + l.mk, []).get(nk(l.name) + '|' + l.mk)).push(l);
  const S = scan({ slate, kalshi, novig, now });
  const SQ = new Map((seq?.p ?? []).map(x => [String(x[0]), x[3]]));
  const XM = new Map(), WO = new Map();
  for (const r of bot?.rows ?? []) { if (r.xm && !XM.has(String(r.id))) XM.set(String(r.id), r.xm); if (r.wo && r.s === 'u') WO.set(`${r.id}|${r.m}|${r.l}`, r.wo); }
  const DV = new Map((bot?.rows ?? []).filter(r => r.dv).map(r => [r.id + '|' + r.m, r.dv]));
  const travaOf = ({ odd, why = '', ev, ctx, mins }) => odd < cfg.oddMin ? `odd abaixo de ${String(cfg.oddMin).replace('.', ',')}` : odd > cfg.oddMax ? 'odd alta demais'
    : why === 'jogador em dúvida' ? 'jogador em dúvida'
    : why === 'poucos minutos previstos' ? 'poucos minutos previstos'
    : ev > cfg.evMax ? 'EV alto demais (linha suspeita)'
    : ctx && ctx.l10[0] <= cfg.seqVeto ? `sequência do under só ${ctx.l10[0]}/${ctx.l10[1]}`
    : ctx && ctx.mn3 - ctx.mn >= cfg.minUp ? `minutos subindo (${ctx.mn3} nos últimos 3 × ${ctx.mn} nos 10)`
    : mins < cfg.leadMin ? 'jogo começando' : '';
  const list = [], l9 = {}, fora = [];
  for (const c of S.cands) {
    if (c.casa !== '99play' || c.side !== 'u' || !MKS.includes(c.mk) || PESO.mk.includes(c.mk)) continue; // tentativas (FTA inclusive) vão pela lista tent
    const eu = euaAt(eua, c.name, c.mk, c.line, 'u'), pk = ALV.mk.includes(c.mk) ? c.pk : null;
    const pf = eu?.p ?? pk; l9[c.pid + '|' + c.mk] = [c.line, c.odd, pf]; // fechamento (CLV) das gravadas que saem da lista
    if (pf == null) continue;
    const mins = Math.round((Date.parse(c.tip) - now) / 6e4), ev = r3(pf * c.odd - 1);
    const ctx0 = ctxOf(SQ.get(c.pid), c.mk, c.line, c.opp, XM.get(String(c.pid)), WO.get(`${c.pid}|${c.mk}|${c.line}`)), ctx = ctx0 ? { ...ctx0, ...ZN(c.pid, c.opp, c.mk) } : null;
    const trava = travaOf({ odd: c.odd, why: c.why, ev, ctx, mins });
    const st = ev < 0 ? 'fora' : ev < cfg.evMin || trava ? 'papel' : mins > cfg.window ? 'mira' : 'entrar';
    if (eu && mins > 10) { const P = precos({ n: c.name, mk: c.mk, l: c.line, pf }, eua, GZ); if (P.evTop >= .05 && P.evTop <= cfg.evMax && P.top[0][1] > c.odd)
      fora.push({ pid: c.pid, n: c.name, t: c.team, o: c.opp, tip: c.tip, mk: c.mk, l: c.line, odd: c.odd, pf, ne: eu.n, ev, min: mins, ...P }); }
    if (st === 'fora') continue;
    list.push({ pid: c.pid, n: c.name, t: c.team, o: c.opp, g: c.game, tip: c.tip, mk: c.mk, l: c.line, odd: c.odd, pf, fonte: eu ? 'EUA' : 'Kalshi', pk, pe: eu?.p ?? null, ne: eu?.n ?? null,
      q: c.q, ev, min: mins, st, trava: trava || null, stake: st === 'entrar' ? stakeOf(pf, c.odd, RCFG) : 0, ctx, dv: DV.get(c.pid + '|' + c.mk) ?? null });
  }
  // 06/12: score de confiança (sombra) + Kelly pelo score (sombra) + tetos por jogador/jogo/dia (valem já, só reduzem)
  for (const x of list) {
    const sc = scoreOf(x, { gen: x.fonte === 'EUA' ? eua?.gen : kalshi?.gen, now }); x.score = sc.v;
    x.ctx = { ...(x.ctx ?? {}), score: sc.p, kelly: { f: RCFG.frac, fScore: r3(kellyFrac(sc.v)), sombra: x.st === 'entrar' ? stakeOf(x.pf, x.odd, { ...RCFG, frac: kellyFrac(sc.v) }) : 0 } };
  }
  aplicaTetos(list.filter(x => x.st === 'entrar'));
  const ord = { entrar: 0, mira: 1, papel: 2 };
  list.sort((a, b) => ord[a.st] - ord[b.st] || b.ev - a.ev);
  // 🏹 Tentativas pelo peso (04/12, pedido do dono): FTA, 3PA e 2PA não têm casa sharp; a chance sai da 99play sem margem
  // ajustada por sequência, matchup, defesa, colega fora e minutos (scripts/peso.mjs). Mesma regra: EV 7%+ = ENTRAR
  // (quase nunca: no teste de 16 dias, nenhuma); nota 7,5+ vai para o papel com gatilho 'peso' para medir.
  const tent = [];
  let PR = new Map(); try { PR = new Map(buildProps(slate, { calib: true }).map(pr => [String(pr.p.id) + '|' + pr.mk, pr])); } catch { }
  for (const c of S.cands) {
    if (c.casa !== '99play' || c.side !== 'u' || !PESO.mk.includes(c.mk) || c.q == null) continue;
    const pr = PR.get(c.pid + '|' + c.mk), P = pesoOf(pr, c.line, c.q); if (!P) continue;
    // 05/12: lances livres tentados com 2+ casas dos EUA na mesma linha → o preço delas manda (gatilho de preço); sem elas, o peso
    const eu = c.mk === 'FTA' ? euaAt(eua, c.name, c.mk, c.line, 'u') : null, pf = eu?.p ?? P.p;
    const mins = Math.round((Date.parse(c.tip) - now) / 6e4), ev = r3(pf * c.odd - 1), v = pr.vals ?? [];
    const und = a => [a.filter(x => x < c.line).length, a.length], m10 = pr.ctx?.m10 ?? 0;
    const ctx = { l10: und(v.slice(0, 10)), l5: und(v.slice(0, 5)), med: P.fat.media, mn: r1(m10), mn3: r1(pr.ctx?.m5 ?? m10), vs: P.fat.vs, sq: v.slice(0, 10), ...parecidos((pr.ctx?.logs ?? []).map((g, i) => [...g.slice(0, 4), v[i]]), g => g[4], c.line, pr.ctx?.exp ? Math.round(pr.ctx.exp) : null, WO.get(`${c.pid}|${c.mk}|${c.line}`)), ...ZN(c.pid, c.opp, c.mk) };
    const trava = travaOf({ odd: c.odd, why: c.why, ev, ctx: null, mins });
    // 🔥 quente pro under (04/12, pedido do dono: "mesmo sem EV, quero receber e eu avalio"): 7+ dos últimos 10 e 3+ dos
    // últimos 5 abaixo da linha, minutos previstos sem subir 2+, sem dúvida/poucos minutos, odd 1,40+
    const subindo = (pr.ctx?.exp ?? m10) - m10 >= cfg.minUp, bloqueio = /dúvida|poucos minutos|começando/.test(trava);
    const quente = P.fat.seq10 >= .7 && P.fat.seq5 >= .6 && !subindo && !bloqueio && c.odd >= 1.4;
    const st = ev >= cfg.evMin && !trava ? (mins > cfg.window ? 'mira' : 'entrar') : (quente || (P.nota >= PESO.notaMin && c.odd >= cfg.oddMin && c.odd <= cfg.oddMax)) && !bloqueio ? 'papel' : null;
    if (!st) continue;
    tent.push({ pid: c.pid, n: c.name, t: c.team, o: c.opp, g: c.game, tip: c.tip, mk: c.mk, l: c.line, odd: c.odd, pf, fonte: eu ? 'EUA' : 'Peso', gatilho: eu ? 'preco' : 'peso', pk: null, pe: eu?.p ?? null, ne: eu?.n ?? null,
      q: c.q, ev, min: mins, st, trava: trava || null, stake: st === 'entrar' ? stakeOf(pf, c.odd, RCFG) : 0, ctx, dv: null, nota: P.nota, fat: P.fat, quente, subindo });
  }
  tent.sort((a, b) => ord[a.st] - ord[b.st] || b.nota - a.nota || b.ev - a.ev);
  // jogos de amanhã e depois (04/12, pedido do dono): linhas da 99play que já abriram (c99prox.json, da coleta), com o
  // preço das casas dos EUA (o radar lê esses jogos de 2 em 2 h). Nunca ENTRAR antes do dia: EV 7%+ = NA MIRA; o resto, papel.
  const byName = new Map(); for (const x of seq?.p ?? []) (byName.get(nk(x[1])) ?? byName.set(nk(x[1]), []).get(nk(x[1]))).push(x);
  const px = [], pj = new Set(); let pAb = 0, pPr = 0;
  for (const [player, team, home, away, start, mk, L, oO, oU] of prox?.l ?? []) {
    if (!MKS.includes(mk) || !(oU > 1)) continue;
    pAb++; pj.add(`${away}@${home}|${start}`);
    const eu = euaAt(eua, player, mk, L, 'u'); if (!eu) continue;
    pPr++;
    const cand = byName.get(nk(player)) ?? [], p = cand.find(x => x[2] === team) ?? (cand.length === 1 ? cand[0] : null);
    const opp = team === home ? away : home, mins = Math.round((Date.parse(start) - now) / 6e4), ev = r3(eu.p * oU - 1);
    if (ev < 0) continue;
    const ctx = p ? { ...ctxOf(p[3], mk, L, opp), ...ZN(p[0], opp, mk) } : null, trava = travaOf({ odd: oU, ev, ctx, mins });
    px.push({ pid: p?.[0] ?? null, n: p?.[1] ?? player, t: team, o: opp, g: `${away}@${home}`, tip: start, mk, l: L, odd: oU, pf: eu.p, fonte: 'EUA', pk: null, pe: eu.p, ne: eu.n, q: oO > 1 ? r3((1 / oU) / (1 / oO + 1 / oU)) : null,
      ev, min: mins, st: ev >= cfg.evMin && !trava ? 'mira' : 'papel', trava: trava || null, stake: 0, ctx, dv: null });
  }
  px.sort((a, b) => ord[a.st] - ord[b.st] || b.ev - a.ev);
  for (const x of [...list, ...tent, ...px]) Object.assign(x, precos(x, eua, GZ));
  fora.sort((a, b) => b.evTop - a.evTop);
  const games = (slate?.games ?? []).map(g => ({ id: g.id, a: g.away, h: g.home, utc: g.timeUTC }));
  for (const x of tent) { const sc = scoreOf({ ...x, fonte: x.fonte ?? 'Peso' }, { gen: eua?.gen, now }); x.score = sc.v; x.ctx = { ...(x.ctx ?? {}), score: sc.p }; }
  aplicaTetos([...list, ...tent].filter(x => x.st === 'entrar'));
  return { v: 2, gen: new Date(now).toISOString(), date: S.date, cfg, kalshi: !!kalshi?.list?.length, eua: !!eua?.l, lidas: S.lidas, games, list, l9, fora: fora.slice(0, 15), prox: px.slice(0, 60), tent: tent.filter(x => x.st !== 'papel').concat(tent.filter(x => x.st === 'papel').sort((a, b) => (b.quente - a.quente) || b.nota - a.nota).slice(0, 15)),
    n: { tent: tent.length, quentes: tent.filter(x => x.quente).length, tentEntrar: tent.filter(x => x.st === 'entrar').length, entrar: list.filter(x => x.st === 'entrar').length, mira: list.filter(x => x.st === 'mira').length, papel: list.filter(x => x.st === 'papel').length, prox: px.length, proxMira: px.filter(x => x.st === 'mira').length, proxAbertas: pAb, proxComPreco: pPr, proxJogos: [...pj].map(x => { const [g, t] = x.split('|'); return { g, t }; }).sort((a, b) => a.t.localeCompare(b.t)) } };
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
  const U = build({ slate, kalshi: J('kalshi.json'), novig: J('novig.json'), seq: J('seq.json'), bot: J('bot.json'), eua: J('eua.json'), prox: J('c99prox.json'), golazo: J('golazo.json'), zonas: J('zonas.json') });
  writeFileSync(join(pub, 'data', 'under.json'), JSON.stringify(U));
  console.log(`under: ${U.list.length} unders com preço justo (EUA ${U.list.filter(x => x.fonte === 'EUA').length}, Kalshi ${U.list.filter(x => x.fonte === 'Kalshi').length}) · ${U.n.entrar} entrar · ${U.n.mira} na mira · ${U.n.papel} papel · próximos dias ${U.n.prox} (${U.n.proxMira} na mira)`);
  console.log('under: gabarito →', await push(U));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
