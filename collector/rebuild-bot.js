#!/usr/bin/env node
// Refaz o bot.json depois que o Modelo BH (model/predict.py) gravou as previsões no slate.json.
// Antes, busca as odds reais dos candidatos ao top 10 (teste do modelo; ver topodds.js).
import { readFileSync, writeFileSync } from 'node:fs';
import { ZMK, zonaMatch } from '../public/zonas.js';
import { buildBotData, focoFile } from './botdata.js';
import { topOdds, mergeTopLines } from './topodds.js';
import { loadState, saveState, novigLines } from './oddsplan.js';
import { oddsKey, euaJusto } from './http.js';
import { fromLines, fairLines, euaAt } from '../public/eua.js';
import { kalshiAt, norm } from '../scripts/alavanca.mjs';
import { scoreOf } from '../scripts/score.mjs';
import { fetch99, merge99 } from './casa99.js';
import { pickStrategies } from './strategies.js';
import { aberturaDoDia, marcaMovimento, buildCorrel } from './leitura.js';
const dir = new URL('../public/data/', import.meta.url);
const STATE = new URL('../data/odds-state.json', import.meta.url).pathname;
const slate = JSON.parse(readFileSync(new URL('slate.json', dir), 'utf8'));
let prev = null; try { prev = JSON.parse(readFileSync(new URL('prev.json', dir), 'utf8')); } catch { }
let state = null;
try { state = await loadState(STATE); } catch (e) { console.log('estado das odds: falhou (' + e.message + ')'); }
// linhas da 99play (casa do usuário): viram a linha principal de cada jogador/mercado que ela abre
let n99 = 0;
if (state) try {
  n99 = merge99(slate, await fetch99({ slate, state }));
  console.log(`99play: ${n99} linhas no slate`);
  // 03/12: hora do último retrato da API da ClearEdge, para o bot (/status, alertas) não culpar o PC desligado
  if (state.providers.c99?.ce) writeFileSync(new URL('fonte99.json', dir), JSON.stringify(state.providers.c99.ce));
  // jogos de amanhã/depois da 99play (Under)
  if (state.providers.c99?.prox) writeFileSync(new URL('c99prox.json', dir), JSON.stringify(state.providers.c99.prox));
  if (state.providers.c99?.extra) writeFileSync(new URL('c99extra.json', dir), JSON.stringify(state.providers.c99.extra)); // 06/12: só contagem e exemplos (ladders, team_lines)
} catch (e) { console.log('99play: falhou (' + e.message + ')'); }
let n = 0;
if (state) try {
  const lines = await topOdds({ slate: { ...slate, prev }, key: await oddsKey(), state });
  n = mergeTopLines(slate, lines);
  if (n) console.log(`odds dos tops: ${n} linhas reais no slate`);
} catch (e) { console.log('odds dos tops: falhou (' + e.message + ')'); }
// Novig das "odds dos tops" (reb+ast, arremessos, lances): junta no novig.json da coleta (Radar)
if (state?.providers?.tops?.date === slate.meta?.date) try {
  const NV = new URL('novig.json', dir); let cur = { date: slate.meta.date, lines: [] };
  try { const j = JSON.parse(readFileSync(NV, 'utf8')); if (j.date === slate.meta.date) cur = j; } catch { }
  const add = novigLines([state.providers.tops.lines || []]), key = l => l.name + '|' + l.mk + '|' + l.line;
  const m = new Map(cur.lines.map(l => [key(l), l])); for (const l of add) m.set(key(l), l);
  if (add.length) { writeFileSync(NV, JSON.stringify({ ...cur, gen: new Date().toISOString(), lines: [...m.values()] })); console.log(`Novig (tops): ${add.length} linhas`); }
} catch (e) { console.log('Novig (tops): falhou (' + e.message + ')'); }
// 04/12: preço justo das casas dos EUA (FanDuel, DraftKings, Pinnacle, Novig) por jogador, mercado e linha. O radar do +EV
// (10 em 10 min até 6 h do jogo; 2 em 2 h até 48 h) vem primeiro; as fotos da coleta (abertura e fechamento, 8 mercados,
// e as odds dos tops) completam o que ele não lê. Vai para public/data/eua.json; o bot.json e o Under usam.
let eua = null;
try {
  const J = await euaJusto(), l = { ...(J?.l ?? {}) };
  // fotos da coleta: cada jogo com a hora da última foto; as odds dos tops com a hora delas
  const fotos = [...Object.values(state?.providers?.oddsapi?.events ?? {}).map(x => [x.lines || [], x.snaps?.at(-1)?.at ?? null]),
    ...(state?.providers?.tops?.date === slate.meta?.date ? [[state.providers.tops.lines || [], state.providers.tops.at ?? null]] : [])];
  for (const [lines, at] of fotos) for (const [k, byLine] of Object.entries(fromLines(lines))) if (!l[k]) { const f = fairLines(byLine); if (f.length) l[k] = f.map(x => [...x, at]); }
  eua = { date: slate.meta?.date, gen: new Date().toISOString(), radar: J?.jogos ?? 0, l, m: J?.m ?? {} };
  writeFileSync(new URL('eua.json', dir), JSON.stringify(eua));
  console.log(`EUA (FanDuel/DraftKings/Pinnacle/Novig): ${Object.keys(l).length} jogador×mercado (${J?.jogos ?? 0} jogos pelo radar)`);
} catch (e) { console.log('EUA: falhou (' + e.message + ')'); }
if (state) await saveState(STATE, state).catch(() => null);
if (n || n99) writeFileSync(new URL('slate.json', dir), JSON.stringify(slate));
let kalshi = null; try { kalshi = JSON.parse(readFileSync(new URL('kalshi.json', dir), 'utf8')); } catch { }
// 29/11: a Finta saiu da NBA (pedido do dono: só 99play)
let novig = null; try { novig = JSON.parse(readFileSync(new URL('novig.json', dir), 'utf8')); } catch { }
let golazo = null; try { golazo = JSON.parse(readFileSync(new URL('golazo.json', dir), 'utf8')); } catch { }
const bot = buildBotData({ ...slate, prev }, { w: +(process.env.BOT_W || .4), kalshi, novig, golazo, eua });
// leitura do mercado (21/11): abertura do dia na 99play e movimento em cada linha do bot
try { const A = aberturaDoDia(new URL('../data/abertura.json', import.meta.url).pathname, slate); console.log(`movimento de linha: ${marcaMovimento(bot.rows, A)} linhas mexeram desde a abertura`); }
catch (e) { console.log('movimento de linha: falhou (' + e.message + ')'); }
// props correlacionadas (21/11): histórico por time do dia + linhas de hoje
try { const H = ['2025-26', '2026-27'].map(s => new URL(`../data/history/${s}.json`, import.meta.url).pathname); console.log(`correl: ${buildCorrel(slate, H, new URL('correl', dir).pathname)} times`); }
catch (e) { console.log('correl: falhou (' + e.message + ')'); }
// 05/12: defesa por zona de arremesso (public/zonas.js) nas linhas de 3PA/3PM/2PA (contexto; o Under também usa)
try { const Z = JSON.parse(readFileSync(new URL('zonas.json', dir), 'utf8')); let k = 0; for (const r of bot.rows) { const m = ZMK[r.m] ? zonaMatch(Z, r.id, r.o, r.m) : null; if (m) { r.zn = { tg: m.tag, zm: m.zm, sh: m.sh, tp: m.top }; k++; } } console.log(`zonas: ${k} linhas`); }
catch (e) { console.log('zonas: sem arquivo (' + e.message + ')'); }
writeFileSync(new URL('bot.json', dir), JSON.stringify(bot));
writeFileSync(new URL('foco.json', dir), JSON.stringify(focoFile(bot))); // 🎯 Foco do app (29/11)
// fábrica de estratégias: entradas do dia de cada estratégia (registradas em papel pela função estrategias)
try {
  const st = pickStrategies(bot, slate.games);
  // 14/12 (pedido do dono: "pausa tudo, mantém só as estatísticas, o GREENDOG e o foco"): só o Foco segue sendo gravado.
  // As outras estratégias ficam no código (religar = tirar este filtro).
  const ATIVAS = new Set(['foco']);
  st.strategies = st.strategies.filter(s => ATIVAS.has(s.id)); st.picks = st.picks.filter(p => ATIVAS.has(p.strategy_id));
  // 06/12: preço justo de fora em toda entrada (casas dos EUA na mesma linha, senão Kalshi) para o CLV justo (pz → pz_close)
  // e o score de confiança em sombra. Não muda nenhuma regra nem alerta.
  const KAL = new Map((kalshi?.list ?? []).map(k => [norm(k.name) + '|' + k.mk, k])), r3 = x => Math.round(x * 1000) / 1000;
  let nz = 0;
  for (const p of st.picks) {
    const e = eua ? euaAt(eua, p.name, p.mk, p.line, p.side) : null, kk = KAL.get(norm(p.name) + '|' + p.mk), k = kk ? kalshiAt(kk, p.line, p.mk) : null;
    const pk = k?.p != null ? r3(p.side === 'o' ? k.p : 1 - k.p) : null, pz = e ? r3(e.p) : pk;
    if (pz == null) continue;
    p.pz = pz; p.pzs = e ? 'E' : 'K'; nz++;
    if (p.odd > 1) p.score = scoreOf({ fonte: e ? 'EUA' : 'Kalshi', pe: e?.p ?? null, ne: e?.n ?? 0, pk, ev: pz * p.odd - 1, tip: p.tip_utc }, { gen: e ? eua.gen : kalshi?.gen }).v;
  }
  console.log(`estratégias: preço justo de fora em ${nz} de ${st.picks.length} entradas`);
  writeFileSync(new URL('strategies.json', dir), JSON.stringify(st));
  console.log('estratégias: ' + st.strategies.map(s => `${s.id} ${st.picks.filter(p => p.strategy_id === s.id).length}`).join(' · '));
} catch (e) { console.log('estratégias: falhou (' + e.message + ')'); }
console.log(`bot.json refeito com o Modelo BH: ${bot.rows.length} linhas, modelo em ${Object.keys(slate.model?.players || {}).length} jogadores`);
