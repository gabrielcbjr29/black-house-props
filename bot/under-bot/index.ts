// Black House Under (04/12, pedido do dono): bot separado do principal, só under, em TESTE (sem dinheiro).
// Fase 1: /hoje (gatilho de preço: under da 99play × Kalshi na mesma linha), /seq, /placar, /gabarito, /como. Sem alertas.
// Gabarito automático (04/12): a cada coleta o pipeline (scripts/under.mjs, token OIDC aud black-house-under) manda a
// lista em ?record=1; aqui as entradas ENTRAR e PAPEL viram linhas de under_picks (entrada = 1ª leitura; linha/odd seguem
// até o jogo e viram o fechamento), as dos jogos encerrados são liquidadas pelo results.json e, com o dia todo corrigido,
// o gabarito vai para o dono uma vez (flag UNDER_GAB_<data> em bot_config).
// Lê public/data/under.json (scripts/under.mjs, passo do job coletar), seq.json e radar.json no GitHub Pages.
//
// Configuração em public.bot_config (nunca no repositório, que é público):
//   UNDER_BOT_TOKEN       token do @BotFather
//   UNDER_WEBHOOK_SECRET  protege o webhook (cabeçalho do Telegram) e a instalação (?setup=1 com x-bh-key)
//   UNDER_ALLOWED         IDs liberados, separados por vírgula (opcional; padrão = o 1º de ALLOWED_CHATS, o dono)
import { avisoPausa, listaPausados, pausado } from '../../public/ativos.js';
import { divisaoTotal } from '../../public/arb.js';
import { autorizado, safeEq, oidcOk, bearer } from '../_shared/auth.ts';
// @ts-ignore módulo JS compartilhado com o pipeline
import { parseEntry, marketOf, sideLine, oddsOf, nrm } from '../../public/gabarito.js';
// @ts-ignore
import { euaAt, bestAt, nk, BOOK_NAME } from '../../public/eua.js';
// @ts-ignore
import { zonaMatch, zonaTxt } from '../../public/zonas.js';
import { guarda, registraErro } from '../_shared/guarda.ts';

const PAGES = 'https://gabrielcbjr29.github.io/black-house-props/data/';
type Cfg = { token: string; secret: string; allowed: string[]; at: number };
let CFG: Cfg | null = null;
async function cfg(): Promise<Cfg> {
  if (CFG && Date.now() - CFG.at < 60_000) return CFG;
  const v: Record<string, string> = {};
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (url && key) {
    try {
      const r = await fetch(`${url}/rest/v1/bot_config?select=key,value&key=in.(UNDER_BOT_TOKEN,UNDER_WEBHOOK_SECRET,UNDER_ALLOWED,ALLOWED_CHATS)`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
      if (r.ok) for (const x of await r.json()) v[x.key] = x.value;
    } catch (e) { console.error('bot_config', e); }
  }
  const ids = (s?: string) => (s ?? '').split(',').map(x => x.trim()).filter(Boolean);
  CFG = { token: v.UNDER_BOT_TOKEN ?? '', secret: v.UNDER_WEBHOOK_SECRET ?? '', allowed: ids(v.UNDER_ALLOWED).length ? ids(v.UNDER_ALLOWED) : ids(v.ALLOWED_CHATS).slice(0, 1), at: Date.now() };
  return CFG;
}
async function sb(path: string, init: RequestInit = {}) {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key!, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error('banco ' + r.status + ' ' + (await r.text()).slice(0, 160));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const TG = async (m: string, body: unknown) => fetch(`https://api.telegram.org/bot${(await cfg()).token}/${m}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(e => ({ ok: false, description: String(e) }));

const cache = new Map<string, { at: number; j: any }>();
async function load(f: string, ttl = 120_000) {
  const c = cache.get(f); if (c && Date.now() - c.at < ttl) return c.j;
  const j = await fetch(PAGES + f + '?t=' + Math.floor(Date.now() / ttl)).then(r => r.ok ? r.json() : null).catch(() => null);
  if (j) cache.set(f, { at: Date.now(), j });
  return j ?? c?.j ?? null;
}

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n2 = (x: number) => x.toFixed(2).replace('.', ',');
const n1 = (x: number) => (Math.round(x * 10) / 10).toLocaleString('pt-BR');
const pc = (x: number, s = false) => (s && x > 0 ? '+' : '') + (Math.round(x * 1000) / 10).toLocaleString('pt-BR') + '%';
const un = (x: number) => (x > 0 ? '+' : '') + n2(x) + 'u';
const hora = (utc: string) => new Date(Date.parse(utc) - 3 * 36e5).toISOString().slice(11, 16);
const chunk = <T,>(a: T[], n: number): T[][] => { const o: T[][] = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const NOME: Record<string, string> = { PTS: 'Pontos', REB: 'Rebotes', AST: 'Assistências', '3PM': 'Bolas de 3', PRA: 'Pts+Reb+Ast', PR: 'Pts+Reb', PA: 'Pts+Ast', RA: 'Reb+Ast', FTA: 'Lances livres tentados', '3PA': 'Tentativas de 3', '2PA': 'Tentativas de 2' };
const BTN = (t: string, d: string) => ({ text: t, callback_data: d });
const MENU = { inline_keyboard: [...(pausado('under') ? [] : [[BTN('📋 Hoje', '/hoje'), BTN('🏹 Tentativas', '/tentativas'), BTN('📅 Amanhã', '/amanha')]]), [BTN('🛒 Caça-odd', '/caca'), ...(pausado('arb') ? [] : [BTN('⚖️ Arbitragem', '/arb')]), BTN('🔍 Avaliar entrada', '/avaliar')], [BTN('💼 Minha banca', '/banca'), BTN('✅ Gabarito', '/gabarito'), BTN('📊 Placar', '/placar')], [BTN('📈 Sequência', '/seq'), BTN('ℹ️ Como funciona', '/como')]] };
const VOLTA = [BTN('📋 Hoje', '/hoje'), BTN('🏠 Menu', '/menu')];
type Out = { text: string; kb?: unknown };

// 05/12 (pedido do dono): card no padrão do bot principal — bloco, EV em destaque, barra de chance, sequência em bolinhas
const bar = (p: number, n = 10) => { const k = Math.max(0, Math.min(n, Math.round(p * n))); return '▰'.repeat(k) + '▱'.repeat(n - k); };
const dots = (sq: number[], L: number) => sq.map(v => v < L ? '🟢' : '🔴').join('');
const evTag = (ev: number) => ev >= .07 ? '💎' : ev >= .03 ? '✨' : ev >= 0 ? '▫️' : '🔻';
function card(x: any): string {
  const c = x.ctx;
  const head = x.st === 'entrar' ? `🟢 <b>ENTRAR · ${n2(x.stake).replace(',00', '')}u</b>` : x.st === 'mira' ? `🟡 <b>NA MIRA</b> · falta ${Math.floor(x.min / 60)}h${String(x.min % 60).padStart(2, '0')}` : `⚪ <b>PAPEL</b>${x.trava ? ` · <i>${esc(x.trava)}</i>` : ''}`;
  const fonte = x.fonte === 'Peso' ? `⚖️ Peso <b>${n1(x.nota)}/10</b> · 99play ${pc(x.q)} → estimado ${pc(x.pf)}`
    : x.fonte === 'EUA' ? `🇺🇸 Casas dos EUA <b>${pc(x.pf)}</b> (${x.ne})${x.pk != null ? ` · Kalshi ${pc(x.pk)}` : ''}${x.q != null ? ` · 99play cobra ${pc(x.q)}` : ''}`
    : `📊 Kalshi <b>${pc(x.pf ?? x.pk)}</b>${x.q != null ? ` · 99play cobra ${pc(x.q)}` : ''}`;
  const L: string[] = [
    `${head}  <i>${x.t} × ${x.o} · ${hora(x.tip)}</i>`,
    `⬇️ <b>${esc(x.n)}</b> · ${NOME[x.mk] ?? x.mk} <b>menos de ${n1(x.l)}</b>`,
    ``,
    `${evTag(x.ev)} EV <b>${pc(x.ev, true)}</b>  ${bar(x.pf ?? 0)} <b>${pc(x.pf ?? 0)}</b>`,
    fonte,
    `💵 99play <code>@${n2(x.odd)}</code>${x.og ? ` · 🟢 Golazo <code>@${n2(x.og)}</code>${x.evG != null ? ` (EV ${pc(x.evG, true)})` : ''}` : ''}`,
  ];
  if (x.top?.length) L.push(`🏆 ${x.top.map((t: any, i: number) => `${['🥇', '🥈', '🥉'][i]} ${esc(t[0])} ${n2(t[1])}`).join(' · ')}`);
  if (x.oml) L.push(`🎯 Mínima <code>@${n2(x.oml)}</code> · EV 7% em <code>@${n2(x.om7)}</code>`);
  if (x.score != null) L.push(`🧭 Confiança do preço <b>${x.score}/100</b>${c?.kelly?.corte ? ` · ✂️ ${c.kelly.corte}` : ''} <i>(em teste)</i>`);
  if (c?.sq?.length) {
    L.push(``, `📈 L5 <b>${c.l5[0]}/${c.l5[1]}</b> · L10 <b>${c.l10[0]}/${c.l10[1]}</b>${c.vs ? ` · vs ${x.o} <b>${c.vs[0]}/${c.vs[1]}</b>` : ''}`);
    L.push(`${dots(c.sq, x.l)}`);
    L.push(`🔢 <code>${c.sq.join('-')}</code>  <i>média ${n1(c.med)} · ${n1(c.mn)} min</i>`);
    if (c.mp) L.push(`⏱️ Minutagem de hoje (~${c.mp[2]} min, ±4): <b>${c.mp[0]}/${c.mp[1]}</b> abaixo`);
    if (c.wo) L.push(`🚑 ${c.wo.x ? 'Sem' : 'Se faltar,'} ${esc(c.wo.q)}: <b>${c.wo.h[0]}/${c.wo.h[1]}</b> abaixo`);
    if (c.zn) L.push(zonaTxt({ tag: c.zn.tg, zm: c.zn.zm, sh: c.zn.sh, top: c.zn.tp }, 'u'));
  }
  if (x.dv) L.push(`🛡️ Defesa ${x.o}: ${x.dv.r}ª/${x.dv.of} contra ${esc(x.dv.ps)}`);
  if (x.fat) { const f = x.fat; L.push(`🧩 <i>${f.def ? `defesa ${f.def[0]}ª/${f.def[1]} (1ª = menos cede)` : ''}${f.colega ? ` · sem ${esc(f.colega.nome)}${f.colega.ganho > 0 ? ' ⚠️ rende mais' : ''}` : ''} · ${f.min[0]} min prev. × ${f.min[1]}</i>`); }
  return `<blockquote>${L.join('\n')}</blockquote>`;
}
// chave da entrada no botão (cabe nos 64 bytes do Telegram): data|jogador|mercado|e/p
const kOf = (x: any, date: string) => `${date}|${x.pid}|${x.mk}|${x.st === 'entrar' ? 'e' : 'p'}`;
const apBtn = (x: any, date: string, u = 1) => BTN(`✅ Apostei ${u === 1 ? '' : u + 'u '}· ${String(x.n).split(' ').slice(-1)[0]}`, `ap:${kOf(x, date)}|${u}`);

async function hoje(): Promise<Out> {
  const U = await load('under.json');
  if (!U?.list) return { text: 'Ainda não tenho a lista de hoje. Ela sai na próxima coleta (a cada hora).', kb: { inline_keyboard: [VOLTA] } };
  const gen = hora(U.gen), d = U.date.split('-').reverse().slice(0, 2).join('/');
  let t = `<b>🔻 BLACK HOUSE UNDER · ${d}</b>\n<i>teste no papel · atualizado às ${gen}</i>\n\n`;
  if (!U.kalshi && !U.eua) t += '⚠️ Sem preço justo agora (Kalshi e casas dos EUA fora). Sem ele não há gatilho de preço.\n\n';
  const ent = U.list.filter((x: any) => x.st === 'entrar'), mira = U.list.filter((x: any) => x.st === 'mira'), pap = U.list.filter((x: any) => x.st === 'papel');
  t += `🟢 Entrar: <b>${ent.length}</b> · 🟡 Na mira: <b>${mira.length}</b> · ⚪ Papel: <b>${pap.length}</b>\n<i>${U.list.length} unders da 99play com preço justo na mesma linha · 🇺🇸 ${U.list.filter((x: any) => x.fonte === 'EUA').length} pelas casas dos EUA (FanDuel, DraftKings, Pinnacle, Novig) · ${U.list.filter((x: any) => x.fonte !== 'EUA').length} pela Kalshi</i>\n`;
  for (const x of [...ent, ...mira]) t += '\n' + card(x) + '\n';
  if (!ent.length && !mira.length) t += '\nNenhum under passa na regra agora (EV de 7% ou mais pelo preço justo: casas dos EUA, ou a Kalshi onde elas não têm a linha). Disciplina: sem gatilho, sem entrada.\n';
  if (pap.length) {
    t += `\n<b>⚪ No papel</b> <i>(gravo para medir, não é entrada)</i>\n`;
    for (const x of pap.slice(0, 8)) t += `• ${esc(x.n)} · ${NOME[x.mk] ?? x.mk} −${n1(x.l)} @ ${n2(x.odd)} · EV ${pc(x.ev, true)}${x.trava ? ` · <i>${esc(x.trava)}</i>` : ''}\n`;
    if (pap.length > 8) t += `<i>… e mais ${pap.length - 8}</i>\n`;
  }
  const fo = U.fora ?? [];
  if (fo.length) {
    t += `\n<b>🛒 Valor em outras casas</b> <i>(a 99play não paga, mas uma casa dos EUA paga; procure o espelho)</i>\n`;
    for (const x of fo.slice(0, 6)) t += `• <b>${esc(x.n)}</b> · ${NOME[x.mk] ?? x.mk} −${n1(x.l)} · ${hora(x.tip)}\n   ${x.top.map((b: any) => `${esc(b[0])} ${n2(b[1])}`).join(' · ')} · 99play ${n2(x.odd)}${x.og ? ` · Golazo ${n2(x.og)}` : ''} · EV na melhor <b>${pc(x.evTop, true)}</b> · mínima ${n2(x.oml)}\n`;
  }
  const tn = U.tent ?? [];
  if (tn.length) {
    t += `\n<b>🏹 Tentativas pelo peso</b> <i>(sem casa sharp: sequência, matchup, defesa, colega fora e minutos)</i>\n`;
    for (const x of tn.filter((x: any) => x.st !== 'papel')) t += '\n' + card(x) + '\n';
    for (const x of tn.filter((x: any) => x.st === 'papel').slice(0, 6)) t += `${x.quente ? '🔥' : '•'} ${esc(x.n)} · ${NOME[x.mk] ?? x.mk} −${n1(x.l)} @ ${n2(x.odd)} · peso <b>${n1(x.nota)}</b> · EV ${pc(x.ev, true)}\n`;
  }
  const px = U.prox ?? [];
  if (px.length) t += `\n📅 <b>Próximos dias:</b> ${px.length} unders com mercado aberto · ${px.filter((x: any) => x.st === 'mira').length} na mira → /amanha\n`;
  t += '\n<i>Notícia (titular volta ou sai): em teste nos dados antes de virar gatilho.</i>';
  const apb = [...ent, ...tn.filter((x: any) => x.st === 'entrar')].slice(0, 6).map((x: any) => [apBtn(x, U.date)]);
  return { text: t.slice(0, 4090), kb: { inline_keyboard: [...apb, [BTN('🔄 Atualizar', '/hoje'), BTN(`📅 Amanhã (${px.length})`, '/amanha')], [BTN('💼 Banca', '/banca'), BTN('📊 Placar', '/placar'), BTN('🏠 Menu', '/menu')]] } };
}

// 🏹 todas as tentativas do dia (quentes primeiro), com a nota de peso e os motivos
async function tentativas(): Promise<Out> {
  const U = await load('under.json'), T = U?.tent ?? [];
  let t = `<b>🏹 TENTATIVAS · UNDER</b>\n<i>lances livres tentados, tentativas de 3 e de 2 · sem casa sharp · 🔥 = 7+/10 e 3+/5 abaixo da linha, minutos sem subir</i>\n`;
  if (!T.length) t += '\nNenhum jogador com sequência boa de under nas tentativas agora (as linhas da 99play entram ao longo do dia).';
  for (const x of T.slice(0, 10)) t += '\n' + (x.quente ? '🔥 ' : '') + card(x) + '\n';
  const apb = T.slice(0, 8).filter((x: any) => x.pid).map((x: any) => [apBtn(x, U.date)]);
  return { text: t.slice(0, 4090), kb: { inline_keyboard: [...apb, [BTN('📋 Hoje', '/hoje'), BTN('🔄 Atualizar', '/tentativas')], [BTN('💼 Banca', '/banca'), BTN('🏠 Menu', '/menu')]] } };
}
// jogos de amanhã e depois (04/12, pedido do dono): o mercado da 99play já aberto, com o preço das casas dos EUA.
// Nada vira ENTRAR antes do dia do jogo: EV 7%+ fica NA MIRA (e entra no /hoje quando chegar a janela de 2h30).
async function amanha(): Promise<Out> {
  const U = await load('under.json');
  const px = U?.prox ?? [];
  const dia = (iso: string) => { const d = new Date(Date.parse(iso) - 3 * 36e5).toISOString(); return d.slice(8, 10) + '/' + d.slice(5, 7); };
  let t = `<b>📅 BLACK HOUSE UNDER · PRÓXIMOS DIAS</b>\n<i>linhas da 99play que já abriram para os jogos das próximas 48 h · preço das casas dos EUA</i>\n`;
  const N = U?.n ?? {};
  if (N.proxAbertas) t += `\n${(N.proxJogos ?? []).map((j: any) => `🏀 ${j.g.replace('@', ' @ ')} · ${dia(j.t)} ${hora(j.t)}`).join('\n')}\n<i>${N.proxAbertas} unders da 99play já abertos · ${N.proxComPreco} com a mesma linha nas casas dos EUA · ${px.length} com EV positivo</i>\n`;
  if (!px.length) t += N.proxAbertas ? `\nNenhum under dos próximos jogos paga acima do preço justo agora: a 99play abriu com a margem cheia. Confiro de novo a cada coleta.` : '\nA 99play ainda não abriu os mercados dos próximos jogos. As linhas costumam sair na véspera ou na manhã do jogo.';
  const mira = px.filter((x: any) => x.st === 'mira'), pap = px.filter((x: any) => x.st === 'papel');
  for (const x of mira.slice(0, 8)) t += `\n📅 <b>${dia(x.tip)}</b> · ` + card(x).replace(/^🟡 <b>NA MIRA<\/b>[^\n]*\n/, '🟡 <b>NA MIRA</b>\n') + '\n';
  if (pap.length) { t += `\n<b>⚪ Papel</b>\n`; for (const x of pap.slice(0, 10)) t += `• ${dia(x.tip)} · ${esc(x.n)} · ${NOME[x.mk] ?? x.mk} −${n1(x.l)} @ ${n2(x.odd)} · EV ${pc(x.ev, true)}${x.trava ? ` · <i>${esc(x.trava)}</i>` : ''}\n`; }
  t += `\n<i>Antes do dia do jogo nada vira entrada: a linha e a odd ainda mudam muito. Quando o jogo entra na janela de 2h30, ele aparece no /hoje com o preço do momento.</i>`;
  return { text: t.slice(0, 4090), kb: { inline_keyboard: [[BTN('📋 Hoje', '/hoje'), BTN('🔄 Atualizar', '/amanha')], [BTN('🏠 Menu', '/menu')]] } };
}

// ---------- registro, fechamento e gabarito ----------
const r2 = (x: number) => Math.round(x * 100) / 100;
async function record(U: any) {
  if (!U?.date || !Array.isArray(U.list)) return { ok: false, erro: 'lista inválida' };
  const now = Date.now(), iso = new Date(now).toISOString();
  await setCfg('UNDER_REC_AT', iso).catch(() => null); // batimento para a função `saude`
  const have: any[] = await sb(`under_picks?date=eq.${U.date}&select=id,pid,mk,st,status,tip_utc,line,odd,pk_close`) ?? [];
  const K = (x: any) => `${x.pid}|${x.mk}|${x.st}`, byKey = new Map(have.map(h => [K(h), h]));
  const novas: any[] = [], seen = new Set<string>(); let atual = 0, fech = 0;
  for (const x of [...U.list, ...(U.tent ?? [])]) {
    if (x.st !== 'entrar' && x.st !== 'papel') continue;
    if (!(Date.parse(x.tip) > now + 5 * 6e4)) continue; // jogo começando: vale a última leitura
    const k = `${x.pid}|${x.mk}|${x.st}`; seen.add(k);
    const h = byKey.get(k);
    if (h) { if (+h.line !== +x.l || +h.odd !== +x.odd || (x.pf != null && Math.abs((+h.pk_close || 0) - x.pf) >= .005)) { await sb(`under_picks?id=eq.${h.id}`, { method: 'PATCH', body: JSON.stringify({ line: x.l, odd: x.odd, pk_close: x.pf ?? x.pk, updated_at: iso }) }); atual++; } continue; }
    novas.push({ date: U.date, gatilho: x.gatilho ?? 'preco', st: x.st, pid: x.pid, name: x.n, team: x.t, opp: x.o, game: x.g, tip_utc: x.tip, mk: x.mk, side: 'u',
      open_line: x.l, open_odd: x.odd, pk: x.pf ?? x.pk, q: x.q ?? null, ev: x.ev, stake: x.stake || null, score: x.score ?? null, trava: x.trava ?? null, ctx: { ...(x.ctx ?? {}), fonte: x.fonte ?? 'Kalshi', kalshi: x.pk ?? null, eua: x.pe ?? null, casas: x.ne ?? null, ...(x.nota != null ? { nota: x.nota, fat: x.fat, q99: x.q } : {}) },
      line: x.l, odd: x.odd, pk_close: x.pf ?? x.pk, updated_at: iso });
  }
  if (novas.length) await sb('under_picks?on_conflict=date,pid,mk,st', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify(novas) });
  // fechamento das gravadas que saíram da lista (EV caiu, Kalshi sumiu…): segue a linha da 99play até o jogo
  for (const h of have) {
    if (seen.has(K(h)) || h.status !== 'aberta' || !(Date.parse(h.tip_utc) > now + 5 * 6e4)) continue;
    const v = U.l9?.[`${h.pid}|${h.mk}`]; if (!v || (+h.line === +v[0] && +h.odd === +v[1] && (v[2] == null || Math.abs((+h.pk_close || 0) - v[2]) < .005))) continue;
    await sb(`under_picks?id=eq.${h.id}`, { method: 'PATCH', body: JSON.stringify({ line: v[0], odd: v[1], pk_close: v[2] ?? null, updated_at: iso }) }); fech++;
  }
  const av = await avisos(U, novas).catch(e => ({ erro: String(e) }));
  const liq = await settle().catch(e => ({ erro: String(e) }));
  const gab = await gabaritoAuto().catch(e => ({ erro: String(e) }));
  return { ok: true, date: U.date, novas: novas.length, atualizadas: atual, fechamento: fech, avisos: av, liq, gab };
}
// Avisos (04/12, pedido do dono): 1) toda ENTRADA nova (EV 7%+) chega na hora, uma vez; 2) os 🔥 quentes pro under nas
// tentativas (7+/10 e 3+/5 abaixo da linha, minutos sem subir, sem dúvida), mesmo sem EV, numa mensagem por coleta, só os
// que ainda não foram avisados no dia (bot_config UNDER_Q_<data>). De 0h às 8h chegam sem som.
async function avisos(U: any, novas: any[]) {
  const c = await cfg(), out = { entrar: 0, quentes: 0 };
  const quiet = +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()) < 8;
  const send = async (text: string, kb: any) => { for (const chat of c.allowed) await TG('sendMessage', { chat_id: chat, text: text.slice(0, 4090), parse_mode: 'HTML', disable_web_page_preview: true, disable_notification: quiet, reply_markup: kb }); };
  const nk = new Set(novas.filter(x => x.st === 'entrar').map(x => `${x.pid}|${x.mk}`));
  for (const x of [...(U.list ?? []), ...(U.tent ?? [])].filter((x: any) => x.st === 'entrar' && nk.has(`${x.pid}|${x.mk}`))) {
    await send(`🔔 <b>NOVA ENTRADA · BLACK HOUSE UNDER</b>\n\n${card(x)}\n<i>Confira a linha e a odd na casa antes; quem confirma é você.</i>`, { inline_keyboard: [[apBtn(x, U.date, 1), BTN('½u', `ap:${kOf(x, U.date)}|0.5`), BTN('2u', `ap:${kOf(x, U.date)}|2`)], [BTN('📋 Hoje', '/hoje'), BTN('📈 Sequência', `/seq ${x.pid} ${x.mk} ${x.l}`), BTN('💼 Banca', '/banca')]] });
    out.entrar++;
  }
  const flag = 'UNDER_Q_' + U.date;
  const sent: string[] = JSON.parse((await sb(`bot_config?key=eq.${flag}&select=value`))?.[0]?.value ?? '[]');
  const Q = (U.tent ?? []).filter((x: any) => x.quente && x.min > 10 && !sent.includes(`${x.pid}|${x.mk}`)).sort((a: any, b: any) => b.nota - a.nota);
  if (Q.length) {
    const ln = (x: any) => { const f = x.fat ?? {};
      return `<blockquote>🔥 <b>${esc(x.n)}</b>  <i>${x.t} × ${x.o} · ${hora(x.tip)}</i>\n⬇️ ${NOME[x.mk] ?? x.mk} <b>menos de ${n1(x.l)}</b> · 💵 <code>@${n2(x.odd)}</code>${x.og ? ` · Golazo <code>@${n2(x.og)}</code>` : ''}\n${evTag(x.ev)} EV <b>${pc(x.ev, true)}</b> · ⚖️ peso <b>${n1(x.nota)}</b>${x.oml ? ` · 🎯 mín. ${n2(x.oml)}` : ''}\n📈 L5 <b>${Math.round(f.seq5 * 5)}/5</b> · L10 <b>${Math.round(f.seq10 * 10)}/10</b>${f.vs ? ` · vs ${x.o} <b>${f.vs[0]}/${f.vs[1]}</b>` : ''}${x.ctx?.sq ? `\n${dots(x.ctx.sq, x.l)}` : ''}\n🧩 <i>${f.def ? `defesa ${f.def[0]}ª/${f.def[1]}` : ''}${f.colega ? ` · sem ${esc(f.colega.nome)}${f.colega.ganho > 0 ? ' ⚠️ rende mais' : ''}` : ''} · ${f.min?.[0]} min prev. × ${f.min?.[1]}${x.ctx?.zn ? ` · zonas ${x.ctx.zn.tg}` : ''}${x.ctx?.mp ? ` · com a minutagem de hoje ${x.ctx.mp[0]}/${x.ctx.mp[1]}` : ''}</i></blockquote>`; };
    await send(`🔥 <b>QUENTES PRO UNDER · TENTATIVAS</b>\n<i>sequência + matchup + minutos + lesões · sem casa sharp, avaliação sua</i>\n\n${Q.slice(0, 10).map(ln).join('\n')}\n\n<i>Defesa: 1ª = a que menos cede. "Rende mais" = nos jogos sem esse colega a média dele sobe (pesa contra o under). EV pela nota de peso (a 99play cobra ~9% nesses mercados).</i>`,
      { inline_keyboard: [...Q.slice(0, 8).filter((x: any) => x.pid).map((x: any) => [apBtn(x, U.date)]), [BTN('📋 Hoje', '/hoje'), BTN('🏹 Todas as tentativas', '/tentativas')]] });
    await sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: flag, value: JSON.stringify([...sent, ...Q.map((x: any) => `${x.pid}|${x.mk}`)]), updated_at: new Date().toISOString() }) });
    out.quentes = Q.length;
  }
  return out;
}
// results.json: stats[data][pid] = [min, pts, reb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const VAL: Record<string, (a: number[]) => number> = { PTS: a => a[1], REB: a => a[2], AST: a => a[3], '3PM': a => a[10], PRA: a => a[1] + a[2] + a[3], PR: a => a[1] + a[2], PA: a => a[1] + a[3], RA: a => a[2] + a[3],
  FTA: a => a[13], '3PA': a => a[11], '2PA': a => a[9] - a[11] };
async function settle() {
  const open: any[] = await sb('under_picks?status=eq.aberta&select=id,date,pid,team,mk,side,open_line,open_odd,stake,line,odd,pk,pk_close,updated_at,ctx') ?? [];
  if (!open.length) return 0;
  const res = await fetch(PAGES + 'results.json?t=' + Math.floor(Date.now() / 6e5)).then(r => r.ok ? r.json() : null).catch(() => null);
  if (!res?.stats) return 'results.json indisponível';
  let n = 0;
  for (const r of open) {
    const g = res.games?.[r.date]; if (!res.dates?.includes(r.date) || !g?.some((x: any[]) => x[1] === r.team || x[2] === r.team)) continue;
    const a = res.stats[r.date]?.[r.pid];
    if (!a && (!res.upTo || (Date.parse(res.upTo) - Date.parse(r.date)) / 864e5 <= 2)) continue; // fora do boxscore: espera até 2 dias
    const L = +r.open_line, O = +r.open_odd, S = +r.stake || 0;
    let status = 'void', result: number | null = null;
    if (a && a[0] > 0) { result = VAL[r.mk]?.(a) ?? null; if (result != null) status = result === L ? 'void' : (r.side === 'o' ? result > L : result < L) ? 'green' : 'red'; }
    const profit = status === 'green' ? r2(O - 1) : status === 'red' ? -1 : 0;
    const profit_k = S ? (status === 'green' ? r2(S * (O - 1)) : status === 'red' ? -S : 0) : null;
    await sb(`under_picks?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ status, result, profit, profit_k, settled_at: new Date().toISOString(), ...fechamento(r),
      ctx: { ...(r.ctx ?? {}), liq: { fonte: 'results.json', upTo: res.upTo ?? null, at: new Date().toISOString() } } }) }); n++;
  }
  return n;
}
// 06/12: fechamento = última leitura antes do jogo (record não mexe depois do início); três CLVs, positivo = melhor que o fechamento
function fechamento(r: any) {
  const u = (r.side ?? 'u') !== 'o', mesma = +r.line === +r.open_line;
  const clv_odd = mesma && +r.odd > 1 && +r.open_odd > 1 ? Math.round((+r.open_odd / +r.odd - 1) * 1e4) / 1e4 : null;
  const clv_line = r.line != null ? Math.round((u ? +r.open_line - +r.line : +r.line - +r.open_line) * 100) / 100 : null;
  const clv_p = mesma && r.pk != null && r.pk_close != null ? Math.round((+r.pk_close - +r.pk) * 1e4) / 1e4 : null;
  return { close_line: r.line ?? null, close_odd: r.odd ?? null, close_pk: r.pk_close ?? null, close_at: r.updated_at ?? null, clv_odd, clv_line, clv_p };
}
const clvOf = (x: any) => +x.line === +x.open_line && +x.odd > 1 ? +x.open_odd / +x.odd - 1 : null;
function resumo(a: any[]) {
  const s = a.filter(x => x.status === 'green' || x.status === 'red'), g = s.filter(x => x.status === 'green').length;
  const l = s.reduce((t, x) => t + +x.profit, 0), lk = s.reduce((t, x) => t + (+x.profit_k || 0), 0), st = s.reduce((t, x) => t + (+x.stake || 0), 0);
  const c = a.map(clvOf).filter((v): v is number => v != null);
  return { n: a.length, s: s.length, g, r: s.length - g, ab: a.filter(x => x.status === 'aberta').length, l, roi: s.length ? l / s.length : null, lk, roik: st ? lk / st : null, clv: c.length ? c.reduce((t, v) => t + v, 0) / c.length : null, nc: c.length, ...(() => { const cp = a.map(x => x.clv_p).filter((v: any) => v != null).map(Number); return { cp: cp.length ? cp.reduce((t, v) => t + v, 0) / cp.length : null, ncp: cp.length, bate: cp.length ? cp.filter(v => v > 0).length / cp.length : null }; })() };
}
const linhaR = (o: any, k = false) => `${o.s} corrigidas${o.ab ? ` (+${o.ab} abertas)` : ''} · ${o.g}✅ ${o.r}❌ · <b>${un(o.l)}</b>${o.roi != null ? ` · ROI ${pc(o.roi, true)}` : ''}${k && o.roik != null ? `\n   No Kelly: ${un(o.lk)} · ROI ${pc(o.roik, true)}` : ''}${o.clv != null ? `\n   CLV ${pc(o.clv, true)} <i>(${o.nc} com a mesma linha no fechamento)</i>` : ''}${o.cp != null ? `\n   CLV do preço justo <b>${o.cp >= 0 ? '+' : ''}${n1(o.cp * 100)} pt</b> · bateu o fechamento ${Math.round(o.bate * 100)}% <i>(${o.ncp})</i>` : ''}`;
const dm = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7);
const ICO: Record<string, string> = { green: '✅', red: '❌', void: '↩️', aberta: '⏳' };

async function placar(): Promise<Out> {
  let P: any[] = [];
  try { P = await sb('under_picks?select=date,st,gatilho,status,profit,profit_k,stake,line,odd,open_line,open_odd,clv_p&order=date') ?? []; } catch { return { text: 'Não consegui ler o placar agora.', kb: { inline_keyboard: [VOLTA] } }; }
  const d7 = new Date(Date.now() - 7 * 864e5 - 3 * 36e5).toISOString().slice(0, 10);
  P = P.filter(x => x.gatilho !== 'print');
  const W = P.filter(x => x.gatilho === 'peso'); P = P.filter(x => x.gatilho !== 'peso');
  const E = P.filter(x => x.st === 'entrar'), Pa = P.filter(x => x.st === 'papel');
  let t = `<b>📊 PLACAR · BLACK HOUSE UNDER</b>\n<i>teste no papel · entrada na odd do momento em que o bot apontou · 1u por entrada</i>\n\n`;
  if (!P.length) t += 'Ainda sem entradas gravadas. O registro começou em 04/12 à noite; o primeiro gabarito sai quando os jogos do dia acabarem.\n';
  else {
    t += `🟢 <b>Entrar</b> (desde ${dm(P[0].date)})\n   ${linhaR(resumo(E), true)}\n`;
    if (E.some(x => x.date >= d7)) t += `   Últimos 7 dias: ${linhaR(resumo(E.filter(x => x.date >= d7)))}\n`;
    t += `\n⚪ <b>Papel</b> (EV 0–7% ou travada)\n   ${linhaR(resumo(Pa))}\n`;    if (W.length) t += `\n🏹 <b>Tentativas pelo peso</b> (sem casa sharp)\n   ${linhaR(resumo(W), true)}\n`;
  }
  const R = await load('radar.json', 600_000);
  const k = (R?.carteira ?? []).filter((x: any) => x.tr === 'k' && x.side === 'u' && x.ev >= .07 && x.odd >= 1.6);
  const ks = k.filter((x: any) => x.status === 'green' || x.status === 'red'), kg = ks.filter((x: any) => x.status === 'green').length, kl = ks.reduce((s: number, x: any) => s + (x.lucro1 ?? 0), 0);
  if (ks.length) t += `\n📡 <i>Referência (mesma conta no Radar desde 21/11, odd 1,60+): ${ks.length} corrigidas · ${kg}✅ ${ks.length - kg}❌ · ${un(kl)}</i>\n`;
  t += `\n<i>Com menos de ~30 entradas o resultado ainda é sorte; o CLV pesa mais que green/red.</i>`;
  return { text: t, kb: { inline_keyboard: [[BTN('✅ Gabarito', '/gabarito'), BTN('📋 Hoje', '/hoje')], [BTN('🏠 Menu', '/menu')]] } };
}

async function gabaritoTxt(date?: string): Promise<{ text: string; date: string | null }> {
  if (!date) date = (await sb('under_picks?status=neq.aberta&select=date&order=date.desc&limit=1'))?.[0]?.date ?? (await sb('under_picks?select=date&order=date.desc&limit=1'))?.[0]?.date;
  if (!date) return { text: 'Ainda não há entradas gravadas.', date: null };
  const P: any[] = await sb(`under_picks?date=eq.${date}&gatilho=neq.print&select=*&order=st,ev.desc`) ?? [];
  const E = P.filter(x => x.st === 'entrar'), Pa = P.filter(x => x.st === 'papel');
  const lin = (x: any, k = false) => `${ICO[x.status] ?? '•'} ${x.gatilho === 'peso' ? '🏹 ' : ''}${esc(x.name)} · ${NOME[x.mk] ?? x.mk} −${n1(+x.open_line)} @ ${n2(+x.open_odd)}${x.result != null ? ` · fez <b>${n1(+x.result)}</b>` : ''}${x.status === 'green' || x.status === 'red' ? ` · ${un(+x.profit)}${k && x.profit_k != null ? ` (Kelly ${un(+x.profit_k)})` : ''}` : ''}`;
  let t = `<b>✅ GABARITO · UNDER · ${dm(date)}</b>\n\n🟢 <b>Entradas</b>\n${E.length ? E.map(x => lin(x, true)).join('\n') : '<i>nenhuma entrada nesse dia</i>'}\n`;
  if (E.length) { const r = resumo(E); t += `<b>Dia:</b> ${r.g}✅ ${r.r}❌${r.ab ? ` · ${r.ab}⏳` : ''} · <b>${un(r.l)}</b>${r.lk ? ` · Kelly ${un(r.lk)}` : ''}${r.clv != null ? ` · CLV ${pc(r.clv, true)}` : ''}\n`; }
  if (Pa.length) { const r = resumo(Pa); t += `\n⚪ <b>Papel</b> (${Pa.length}): ${r.g}✅ ${r.r}❌${r.ab ? ` · ${r.ab}⏳` : ''} · ${un(r.l)}\n` + Pa.slice(0, 12).map(x => lin(x)).join('\n') + (Pa.length > 12 ? `\n<i>… e mais ${Pa.length - 12}</i>` : '') + '\n'; }
  const all: any[] = await sb('under_picks?st=eq.entrar&status=in.(green,red)&select=profit,profit_k,stake').catch(() => []) ?? [];
  if (all.length) { const l = all.reduce((s, x) => s + +x.profit, 0); t += `\n📊 <b>Acumulado das entradas:</b> ${all.length} · ${all.filter(x => +x.profit > 0).length}✅ · ${un(l)} · ROI ${pc(l / all.length, true)}`; }
  return { text: t.slice(0, 4090), date };
}
async function gabaritoAuto() {
  const c = await cfg();
  const dias: any[] = await sb('under_picks?select=date,status&order=date.desc&limit=2000') ?? [];
  const by = new Map<string, string[]>(); for (const x of dias) (by.get(x.date) ?? by.set(x.date, []).get(x.date)!).push(x.status);
  const out: string[] = [];
  for (const [date, st] of by) {
    if (st.includes('aberta')) continue;
    const flag = 'UNDER_GAB_' + date;
    if ((await sb(`bot_config?key=eq.${flag}&select=key`))?.length) continue;
    const { text } = await gabaritoTxt(date);
    const quiet = +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()) < 8; // 0h–8h: chega sem som
    for (const chat of c.allowed) await TG('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', disable_web_page_preview: true, disable_notification: quiet, reply_markup: { inline_keyboard: [[BTN('📊 Placar', '/placar'), BTN('📋 Hoje', '/hoje')]] } });
    await sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: flag, value: 'enviado', updated_at: new Date().toISOString() }) });
    out.push(date);
  }
  return out;
}

// seq.json: [pid, nome, time, jogos[]] · jogo = [data, adv, casa, min, pts, reb, oreb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const SQV: Record<string, (g: any[]) => number> = { PTS: g => g[4], REB: g => g[5], AST: g => g[7], '3PM': g => g[14], PRA: g => g[4] + g[5] + g[7], PR: g => g[4] + g[5], PA: g => g[4] + g[7], RA: g => g[5] + g[7], FTA: g => g[17], FTM: g => g[16], STL: g => g[8], BLK: g => g[9], TOV: g => g[10], PF: g => g[11], '3PA': g => g[15] };
const SQN: Record<string, string> = { ...NOME, PRA: 'Pts+Reb+Ast', PR: 'Pts+Reb', PA: 'Pts+Ast', RA: 'Reb+Ast', FTA: 'Lances livres tentados', FTM: 'Lances livres convertidos', STL: 'Roubos', BLK: 'Tocos', TOV: 'Erros', PF: 'Faltas', '3PA': 'Bolas de 3 tentadas' };
const ALIAS: Record<string, string> = { pontos: 'PTS', pts: 'PTS', rebotes: 'REB', reb: 'REB', assistencias: 'AST', ast: 'AST', '3': '3PM', '3pm': '3PM', triplos: '3PM', pra: 'PRA', pr: 'PR', pa: 'PA', ra: 'RA',
  lltentados: 'FTA', fta: 'FTA', ll: 'FTM', ftm: 'FTM', roubos: 'STL', stl: 'STL', tocos: 'BLK', blk: 'BLK', erros: 'TOV', tov: 'TOV', faltas: 'PF', pf: 'PF', '3pa': '3PA' };
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
const SEQ_USO = `<b>📈 SEQUÊNCIA DO UNDER</b>\n\n<code>/seq brunson pontos 24,5</code>\n<code>/seq jokic ra 18,5</code>\n\nMercados: pontos, rebotes, assistencias, 3, pra, pr, pa, ra, lltentados, ll, roubos, tocos, erros, faltas, 3pa.\nSem linha, uso a de hoje da lista do under; se não houver, a média dos 10 jogos.`;
async function seq(args: string[]): Promise<Out> {
  if (!args.length) return { text: SEQ_USO, kb: { inline_keyboard: [VOLTA] } };
  const toks = [...args]; let linha: number | null = null, mk = '';
  if (toks.length > 1 && /^\d+([.,]\d+)?$/.test(toks.at(-1)!)) linha = parseFloat(toks.pop()!.replace(',', '.'));
  if (toks.length > 1) { const m = ALIAS[norm(toks.at(-1)!).replace(/ /g, '')] ?? (SQV[toks.at(-1)!.toUpperCase()] ? toks.at(-1)!.toUpperCase() : ''); if (m) { mk = m; toks.pop(); } }
  mk ||= 'PTS';
  const S = await load('seq.json', 600_000); if (!S?.p) return { text: 'As sequências ainda não foram publicadas.', kb: { inline_keyboard: [VOLTA] } };
  const q = norm(toks.join(' '));
  let c = /^\d+$/.test(q) ? S.p.filter((x: any) => x[0] === q) : S.p.filter((x: any) => { const n = norm(x[1]); return q.split(' ').every(w => n.split(' ').some(t => t.startsWith(w))); });
  if (c.length > 1) { const ex = c.filter((x: any) => norm(x[1]) === q); if (ex.length === 1) c = ex; }
  if (!c.length) return { text: `Não achei <b>${esc(toks.join(' '))}</b>.\n\n${SEQ_USO}`, kb: { inline_keyboard: [VOLTA] } };
  if (c.length > 1) return { text: `<b>Qual ${esc(toks.join(' '))}?</b>`, kb: { inline_keyboard: [...c.slice(0, 8).map((x: any) => [BTN(`${x[1]} (${x[2]})`, `/seq ${x[0]} ${mk}${linha != null ? ' ' + linha : ''}`)]), VOLTA] } };
  const [pid, nome, time, jogos] = c[0], v = SQV[mk], g10 = jogos.slice(0, 10);
  const U = await load('under.json'); const hj = U?.list?.find((x: any) => x.pid === pid && x.mk === mk);
  const med = g10.reduce((s: number, g: any[]) => s + v(g), 0) / Math.max(1, g10.length);
  linha ??= hj?.l ?? Math.floor(med) + .5;
  const u = (gs: any[]) => gs.filter(g => v(g) < linha!).length;
  const ult = jogos[0]?.[0], parado = ult ? Math.floor((Date.now() - Date.parse(ult + 'T12:00Z')) / 864e5) : 0;
  let t = `<b>📈 ${esc(nome)}</b> (${time}) · ${SQN[mk]} · <b>menos de ${n1(linha)}</b>${hj ? ` <i>(linha de hoje @ ${n2(hj.odd)})</i>` : ''}\n\n`;
  t += `Under nos últimos 10: <b>${u(g10)}/${g10.length}</b> · últimos 5: ${u(jogos.slice(0, 5))}/${Math.min(5, jogos.length)} · últimos 20: ${u(jogos)}/${jogos.length}\n`;
  t += `Média ${n1(med)} · mín ${Math.min(...g10.map(v))} · máx ${Math.max(...g10.map(v))} · ${n1(g10.reduce((s: number, g: any[]) => s + +g[3], 0) / Math.max(1, g10.length))} min\n`;
  { const B = await load('bot.json'), brs = (B?.rows ?? []).filter((r: any) => String(r.id) === String(pid)), xm = brs.find((r: any) => r.xm)?.xm;
    if (xm >= 8) { const gp = jogos.slice(0, 20).filter((g: any[]) => Math.abs(+g[3] - xm) <= 4); if (gp.length >= 3) t += `⏱️ Minutagem de hoje (~${xm} min, ±4): <b>${u(gp)}/${gp.length}</b> abaixo\n`; }
    const wr = brs.find((r: any) => r.m === mk && +r.l === linha && r.s === 'u' && r.wo); if (wr) t += `🚑 ${wr.wo.x ? 'Sem' : 'Se faltar,'} ${esc(wr.wo.q)}: <b>${wr.wo.h[0]}/${wr.wo.h[1]}</b> abaixo · média ${n1(wr.wo.a)}\n`; }
  if (parado > 5) t += `⚠️ Sem jogar há ${parado} dias.\n`;
  t += '\n' + g10.map((g: any[]) => `${v(g) < linha! ? '✅' : '❌'} ${g[0].slice(8, 10)}/${g[0].slice(5, 7)} ${g[2] ? 'vs' : '@'} ${g[1]} · <b>${v(g)}</b> · ${g[3]} min`).join('\n');
  if (hj) t += `\n\n${card(hj)}`;
  const mks = ['PTS', 'REB', 'AST', '3PM', 'PRA'].filter(m => m !== mk);
  return { text: t, kb: { inline_keyboard: [mks.map(m => BTN(SQN[m].split(' ')[0], `/seq ${pid} ${m}`)), [BTN(`−1 (${n1(linha - 1)})`, `/seq ${pid} ${mk} ${linha - 1}`), BTN(`+1 (${n1(linha + 1)})`, `/seq ${pid} ${mk} ${linha + 1}`)], VOLTA] } };
}

const AV_USO = `<b>🔍 AVALIAR UMA ENTRADA</b>\n\nMande o <b>print</b> do bilhete (foto) ou digite:\n<code>hart rebotes menos 8,5 @1,87</code>\n<code>brunson pontos mais 26,5 1,90 betano</code>\n\nEu acho o preço justo na mesma linha (casas dos EUA, senão Kalshi; nas tentativas, o peso), calculo o EV na sua odd e mostro a sequência, o matchup e as melhores casas.`;
const COMO = `<b>ℹ️ COMO O BLACK HOUSE UNDER DECIDE</b>\n\n<b>Só duas coisas mandam entrar:</b>\n1. <b>Preço</b> · o under da 99play paga 7% ou mais acima da chance justa na mesma linha (média sem margem de FanDuel, DraftKings, Pinnacle e Novig; sem elas, a Kalshi), com odd de 1,60 ou mais, até 2h30 antes do jogo.\n🏹 <b>Tentativas</b> (lances livres tentados, tentativas de 3 e de 2) · sem casa sharp, a chance sai da 99play sem margem ajustada pelo <b>peso</b>: sequência, contra o adversário, defesa, colega fora e minutos. Mesma régua de EV 7%; as de peso 7,5+ vão para o papel.\n2. <b>Notícia</b> · titular volta ou sai e a linha ainda não ajustou. <i>Em teste nos dados; ainda não gera entrada.</i>\n\n<b>Só explicam ou barram:</b> sequência, minutos e matchup. Barram a entrada: odd abaixo de 1,60, under em 3/10 ou menos, minutos subindo, jogador em dúvida, EV acima de 30% (linha suspeita).\n\n🟢 <b>Entrar</b> · stake pelo Kelly ¼ (banca 100u, teto 2u)\n🟡 <b>Na mira</b> · EV bom, mas ainda cedo para a Kalshi\n⚪ <b>Papel</b> · gravo e meço, não entro\n\n<b>Gabarito:</b> toda entrada e todo papel ficam gravados na odd do momento, o fechamento é acompanhado até o jogo (CLV) e a correção sai sozinha pelo boxscore.\n\n<b>🛒 Caça-odd</b> (/caca): unders pelo preço justo de fora (casas dos EUA, Kalshi e Polymarket), sem depender da 99play. O aviso chega quando o mercado dos EUA anda para o under (linha caiu ou chance subiu 3+ pt): é quando a casa brasileira costuma ficar para trás. Leve a <b>odd mínima</b> (EV 0) e mire na <b>odd alvo</b> (EV 5%) nas suas casas; apostou, toque em Apostei e mande a odd e a casa (<code>1,85 bet365</code>).\n\n<b>⚖️ Arbitragem</b> (/arb): a mesma linha com lados opostos na 99play e na Golazo pagando mais do que custa (já com o 1% da Golazo). O aviso traz quanto apostar em cada casa; faça a 99play primeiro. Jogador que não joga anula nas duas.\n\n<i>Tudo em teste, sem dinheiro. Quem confirma aposta é sempre você.</i>`;
const MENU_TXT = `<b>🔻 BLACK HOUSE UNDER</b>\nBot de teste, só under. Odd da 99play contra o preço justo das casas dos EUA (FanDuel, DraftKings, Pinnacle, Novig) e da Kalshi, com sequência e minutos de contexto.\n\n/hoje · entradas e papel do dia\n/amanha · jogos das próximas 48 h com mercado aberto\n/tentativas · quentes pro under nos lances livres e tentativas\n/seq nome mercado linha · sequência do under\n📸 <b>mande um print</b> (ou /avaliar) · digo se a entrada tem valor\n/banca · suas apostas, lucro em R$ e calendário do mês\n/unidade 150 · muda o valor da unidade (padrão R$ 100)\n/saude · coleta, fontes, créditos da API e erros\n/gabarito · resultado de ontem, entrada por entrada\n/placar · acumulado com ROI e CLV\n/como · as regras\n\n🔔 <b>Avisos:</b> toda entrada nova (EV 7%+) chega na hora; os 🔥 quentes das tentativas chegam a cada coleta, mesmo sem EV; o gabarito chega quando os jogos do dia acabam.`;

// ---------- 💼 BANCA (05/12, pedido do dono): "Apostei" marca a aposta feita (1u padrão, unidade R$ 100), painel e calendário ----------
// A aposta fica na própria entrada (under_picks.ctx.bet = { u, odd, casa, at }): sem tabela nova; o resultado vem da liquidação.
async function unidade(): Promise<number> { const v = (await sb('bot_config?key=eq.UNDER_UNIDADE&select=value').catch(() => null))?.[0]?.value; return +v > 0 ? +v : 100; }
const brl = (x: number) => 'R$ ' + Math.abs(x).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const brlS = (x: number) => (x >= 0 ? '+' : '−') + brl(x);
const uS = (x: number) => (x >= 0 ? '+' : '') + n2(x) + 'u';
const setCfg = (key: string, value: string) => sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }) });
const betProfit = (r: any) => { const b = r.ctx?.bet; if (!b) return 0; return r.status === 'green' ? b.u * (b.odd - 1) : r.status === 'red' ? -b.u : 0; };

async function apostar(chat: number, key: string): Promise<Out> {
  const [date, pid, mk, st, u] = key.split('|'), stt = st === 'e' ? 'entrar' : 'papel';
  const sel = `under_picks?date=eq.${date}&pid=eq.${pid}&mk=eq.${encodeURIComponent(mk)}&st=eq.${stt}&select=id,name,mk,open_line,open_odd,status,ctx,tip_utc`;
  let row = (await sb(sel))?.[0];
  if (!row) { // a entrada ainda não estava gravada (ex.: fora do top do papel): grava agora a partir da lista do dia
    const U = await load('under.json', 30_000), x = [...(U?.list ?? []), ...(U?.tent ?? [])].find((y: any) => String(y.pid) === pid && y.mk === mk);
    if (!x) return { text: 'Não achei essa entrada na lista de agora. Atualize o /hoje e tente de novo.', kb: { inline_keyboard: [VOLTA] } };
    await sb('under_picks?on_conflict=date,pid,mk,st', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ date, gatilho: x.gatilho ?? 'preco', st: stt, pid, name: x.n, team: x.t, opp: x.o, game: x.g, tip_utc: x.tip, mk, side: 'u',
      open_line: x.l, open_odd: x.odd, pk: x.pf ?? null, q: x.q ?? null, ev: x.ev, stake: x.stake || null, trava: x.trava ?? null, ctx: { ...(x.ctx ?? {}), fonte: x.fonte ?? null, nota: x.nota ?? null }, line: x.l, odd: x.odd, pk_close: x.pf ?? null }) });
    row = (await sb(sel))?.[0];
    if (!row) return { text: 'Não consegui registrar agora. Tente de novo em instantes.', kb: { inline_keyboard: [VOLTA] } };
  }
  const bet = { u: +u > 0 ? +u : 1, odd: +row.open_odd, casa: '99play', at: new Date().toISOString() }, un = await unidade();
  await sb(`under_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ ctx: { ...(row.ctx ?? {}), bet } }) });
  await setCfg('UNDER_PEND_' + chat, JSON.stringify({ id: row.id, at: Date.now() }));
  await setCfg('UNDER_AV_' + chat, 'null');
  const comecou = Date.parse(row.tip_utc) < Date.now();
  return { text: `✅ <b>Aposta registrada</b>\n<blockquote>⬇️ <b>${esc(row.name)}</b> · ${NOME[row.mk] ?? row.mk} menos de ${n1(+row.open_line)}\n💵 <code>@${n2(bet.odd)}</code> na 99play · ${n1(bet.u)}u = <b>${brl(bet.u * un)}</b></blockquote>${comecou ? '\n⚠️ <i>O jogo já começou.</i>' : ''}\nPegou outra odd ou outra casa? Responda só com a odd, ex.: <code>1,92</code> ou <code>1,95 golazo</code>.`,
    kb: { inline_keyboard: [[BTN('↩️ Desfazer', `ud:${row.id}`), BTN('💼 Banca', '/banca')]] } };
}
async function ajustarOdd(chat: number, text: string): Promise<Out | null> {
  const m = text.trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)(?:\s+(.+))?$/); if (!m) return null;
  const odd = parseFloat(m[1].replace(',', '.'));
  const pend = JSON.parse((await sb(`bot_config?key=eq.UNDER_PEND_${chat}&select=value`).catch(() => null))?.[0]?.value ?? 'null');
  if (!pend || Date.now() - pend.at > 6 * 36e5) return null;
  if (pend.tbl === 'arbv') { await sb(`bot_config?key=eq.UNDER_PEND_${chat}`, { method: 'DELETE' }).catch(() => null); return arb(chat, [m[1]]); }
  if (!(odd >= 1.01 && odd <= 20)) return null;
  if (pend.tbl === 'cacaln' || (pend.tbl === 'caca' && /^\d/.test(m[2] ?? ''))) {
    // "7,5 1,70 bet365" = linha, odd e casa; "7,5" sozinho = só a linha (devolve a odd mínima)
    const nums = (text.match(/\d+(?:[.,]\d+)?/g) ?? []).map(x => parseFloat(x.replace(',', '.')));
    const casa = text.replace(/@/g, ' ').replace(/\d+(?:[.,]\d+)?/g, ' ').trim().replace(/\s+/g, ' ') || null;
    // linha é sempre inteira ou ,5; um número só com 2 casas (1,85) é odd na linha do aviso
    let L: number = nums[0], o: number | null = nums[1] ?? null;
    if (nums.length === 1 && !Number.isInteger(L * 2)) { o = L; L = NaN; }
    if ((Number.isFinite(L) && !(L > 0 && L < 100)) || (o != null && !(o >= 1.01 && o <= 20))) return null;
    if (!Number.isFinite(L) && pend.tbl === 'caca') return ajustarCaca(pend.id, o!, casa ?? undefined);
    return pend.tbl === 'caca' && o != null ? ajustarCaca(pend.id, o, casa ?? undefined, L) : linhaCaca(chat, pend.id, L, o, casa);
  }
  if (pend.tbl === 'caca') return ajustarCaca(pend.id, odd, m[2]);
  const row = (await sb(`under_picks?id=eq.${pend.id}&select=id,name,mk,open_line,ctx`))?.[0]; if (!row?.ctx?.bet) return null;
  const casa = m[2] ? m[2].replace(/\b\w/g, c => c.toUpperCase()).slice(0, 20) : row.ctx.bet.casa;
  await sb(`under_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ ctx: { ...row.ctx, bet: { ...row.ctx.bet, odd, casa } } }) });
  const un = await unidade();
  return { text: `✏️ Odd ajustada: <b>${esc(row.name)}</b> · menos de ${n1(+row.open_line)} ${NOME[row.mk] ?? row.mk} <code>@${n2(odd)}</code> na <b>${esc(casa)}</b> · ${n1(row.ctx.bet.u)}u = ${brl(row.ctx.bet.u * un)}`, kb: { inline_keyboard: [[BTN('↩️ Desfazer', `ud:${row.id}`), BTN('💼 Banca', '/banca')]] } };
}
// ---------- ⚖️ arbitragem 99play × Golazo (10/12): avisos vêm da função `caca`; aqui o /arb e o "Fiz as duas" ----------
// 🧮 calculadora (10/12, pedido do dono): valor TOTAL a usar, padrão R$ 300 (bot_config ARB_VALOR)
async function arbValor(): Promise<number> { const v = (await sb('bot_config?key=eq.ARB_VALOR&select=value').catch(() => null))?.[0]?.value; return +v > 0 ? +v : 300; }
const calcTxt = (d: any) => `R$ ${n2(d.s99)} na 99play + R$ ${n2(d.sg)} na Golazo (+ R$ ${n2(d.com)} de comissão) → volta <b>R$ ${n2(d.ret)}</b> · lucro <b>R$ ${n2(d.lucro)}</b>`;
async function arb(chat: number, args: string[] = []): Promise<Out> {
  // /arb 500 = muda o valor · /arb 300 1,80 2,57 = conta livre com as odds que você achou (99play, Golazo)
  const nums = args.map(x => parseFloat(String(x).replace('r$', '').replace(',', '.'))).filter(Number.isFinite);
  if (nums.length >= 3) return arbConta(nums[0], nums[1], nums[2]);
  if (nums.length === 1 && nums[0] >= 10 && nums[0] <= 100000) await setCfg('ARB_VALOR', String(Math.round(nums[0] * 100) / 100));
  let L: any = null; try { L = JSON.parse((await sb('bot_config?key=eq.ARB_LISTA&select=value'))?.[0]?.value ?? 'null'); } catch { L = null; }
  const V = await arbValor(), un = await unidade(), desde = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const H: any[] = await sb(`arb_picks?date=gte.${desde}&select=id,date,name,mk,line,lado99,odd99,odd_g,margem,margem_max,bet&order=alerted_at.desc&limit=200`).catch(() => []) ?? [];
  const feitas = H.filter(x => x.bet), lucro = feitas.reduce((t, x) => t + (+x.bet.lucro || 0), 0);
  let t = `<b>⚖️ ARBITRAGEM · 99play × Golazo</b>\n<i>mesma linha, lados opostos, lucro garantido já com o 1% da Golazo</i>\n`;
  if (L?.at) t += `<i>checado às ${hora(L.at)} · 99play lida às ${hora(L.lido99)}</i>\n`;
  const A = (L?.l ?? []).filter((a: any) => Date.parse(a.tip) > Date.now());
  t += A.length ? `\n<b>Agora</b> · 🧮 calculado para <b>R$ ${n2(V)}</b>\n` + A.slice(0, 8).map((a: any) => `<blockquote>⚖️ <b>${esc(a.name)}</b> ${NOME[a.mk] ?? a.mk} ${n1(a.line)} · <b>+${n1(a.margem * 100)}%</b>\n1️⃣ 99play ${a.lado99 === 'u' ? 'menos' : 'mais'} de ${n1(a.line)} @${n2(a.odd99)}\n2️⃣ Golazo ${a.lado99 === 'u' ? 'mais' : 'menos'} de ${n1(a.line)} @${n2(a.oddG)} <i>(R$ ${Math.round(a.liq)} disponíveis)</i>\n🧮 ${calcTxt(divisaoTotal(V, a.odd99, a.oddG))}${divisaoTotal(V, a.odd99, a.oddG).sg > a.liq ? '\n⚠️ <i>a Golazo não tem dinheiro para tudo isso nessa odd</i>' : ''}</blockquote>`).join('')
    : '\nNenhuma arbitragem de 2%+ agora. O aviso chega sozinho quando aparecer.';
  t += `\n<b>Últimos 30 dias</b>: ${H.length} avisadas · ${feitas.length} feitas · lucro <b>${brl(lucro)}</b>${H.length ? ` · margem média ${n1(H.reduce((a, x) => a + +x.margem, 0) / H.length * 100)}%` : ''}`;
  t += `\n<i>Confira as duas odds antes; faça a 99play primeiro. Mudar o valor: toque abaixo ou mande <code>/arb 500</code>. Conta livre com as odds que você achou: <code>/arb 300 1,80 2,57</code> (99play, Golazo).</i>`;
  return { text: t.slice(0, 4090), kb: { inline_keyboard: [[100, 300, 500, 1000].map(v => BTN(`${v === V ? '✅ ' : ''}R$ ${v}`, `/arb ${v}`)), [BTN('🧮 Outro valor', 'arbv'), BTN('🔄 Atualizar', '/arb')], [BTN('🏠 Menu', '/menu')]] } };
}
function arbConta(total: number, o99: number, oG: number): Out {
  if (!(total > 0 && o99 > 1 && oG > 1)) return { text: 'Mande assim: <code>/arb 300 1,80 2,57</code> (valor, odd da 99play, odd da Golazo).', kb: { inline_keyboard: [VOLTA] } };
  const d = divisaoTotal(total, o99, oG);
  return { text: `🧮 <b>CALCULADORA · R$ ${n2(total)}</b>\n<blockquote>99play @${n2(o99)} + Golazo @${n2(oG)} (lados opostos, mesma linha)\n1️⃣ 99play: <b>R$ ${n2(d.s99)}</b>\n2️⃣ Golazo: <b>R$ ${n2(d.sg)}</b> (+ R$ ${n2(d.com)} de comissão)\n💰 Volta <b>R$ ${n2(d.ret)}</b> em qualquer resultado · lucro <b>${d.lucro >= 0 ? '' : '−'}R$ ${n2(Math.abs(d.lucro))} (${n1(d.margem * 100)}%)</b></blockquote>${d.lucro < 0 ? '\n❌ <i>Com essas odds não é arbitragem: perde dinheiro.</i>' : ''}`,
    kb: { inline_keyboard: [[BTN('⚖️ Arbitragens', '/arb'), BTN('🏠 Menu', '/menu')]] } };
}
async function arbFeita(id: string): Promise<Out> {
  const r = (await sb(`arb_picks?id=eq.${+id}&select=id,name,mk,line,lado99,odd99,odd_g,bet`))?.[0];
  if (!r) return { text: 'Não achei essa arbitragem.', kb: { inline_keyboard: [VOLTA] } };
  const d = divisaoTotal(await arbValor(), +r.odd99, +r.odd_g), lucro = d.lucro, un = d.s99;
  const bet = r.bet ? null : { s99: d.s99, sg: d.sg, total: d.total, odd99: +r.odd99, odd_g: +r.odd_g, lucro, at: new Date().toISOString() };
  await sb(`arb_picks?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ bet, updated_at: new Date().toISOString() }) });
  return { text: bet ? `✅ Registrei a arbitragem de <b>${esc(r.name)}</b> ${n1(+r.line)}: ${brl(un)} na 99play + ${brl(bet.sg)} na Golazo · lucro garantido <b>${brl(lucro)}</b>.` : `↩️ Registro da arbitragem de <b>${esc(r.name)}</b> desfeito.`,
    kb: { inline_keyboard: [[BTN(bet ? '↩️ Desfazer' : '✅ Fiz as duas', `ab:${r.id}`), BTN('⚖️ Arbitragens', '/arb')]] } };
}

// ---------- 🛒 Caça-odd (06/12): avisos vêm da função `caca`; aqui o /caca, o Apostei e a odd/casa ----------
async function caca(): Promise<Out> {
  let L: any = null; try { L = JSON.parse((await sb('bot_config?key=eq.CACA_LISTA&select=value'))?.[0]?.value ?? 'null'); } catch { L = null; }
  const hoje = new Date(Date.now() - 5 * 36e5).toISOString().slice(0, 10);
  const av: any[] = await sb(`caca_picks?date=gte.${hoje}&select=id,name,team,mk,line,odd_min,odd_alvo,motivo,status,bet,clv_p,tip_utc&order=alerted_at.asc`).catch(() => []) ?? [];
  let t = `<b>🛒 CAÇA-ODD · UNDER</b>\n<i>preço justo das casas dos EUA, Kalshi e Polymarket · sem depender da 99play</i>\n`;
  if (L?.at) t += `<i>checado às ${hora(L.at)} · ${L.jogos} jogos nas próximas 10 h · Polymarket ${L.poly} linhas · Kalshi ${L.kal}</i>\n`;
  const lin = (x: any) => `⬇️ <b>${esc(x.name)}</b>${x.team ? ` ${x.team}` : ''} · ${NOME[x.mk] ?? x.mk} −${n1(x.L ?? x.line)} · mín <b>${n2(x.om ?? x.odd_min)}</b> · alvo ${n2(x.oa ?? x.odd_alvo)}`;
  if (av.length) t += `\n<b>Avisadas hoje (${av.length})</b>\n<blockquote>` + av.map(x => `${x.status === 'green' ? '✅' : x.status === 'red' ? '❌' : x.status === 'void' ? '➖' : x.bet ? '💵' : '⏳'} ${lin(x)}${x.bet ? ` · peguei @${n2(x.bet.odd)} ${esc(x.bet.casa ?? '')}` : ''}${x.clv_p != null ? ` · CLV ${x.clv_p >= 0 ? '+' : ''}${n1(x.clv_p * 100)}pt` : ''}`).join('\n') + '</blockquote>';
  const ja = new Set(av.map(x => `${x.name}|${x.mk}`)), agora = (L?.l ?? []).filter((x: any) => !ja.has(`${x.name}|${x.mk}`));
  t += agora.length ? `\n<b>No radar agora</b> (ainda não avisadas)\n<blockquote>` + agora.slice(0, 12).map((x: any) => `${lin(x)} · ${x.motivo === 'linha' ? `📉 ${n1(x.de)}→${n1(x.agora)}` : `📈 +${n1(x.dP * 100)}pt`} · ${hora(x.tip)}`).join('\n') + '</blockquote>'
    : (av.length ? '' : '\nNenhum under com o mercado andando agora. O aviso chega sozinho quando aparecer.');
  t += `\n<i>Odd mínima = EV 0 pelo preço justo; alvo = EV 5%. Só vale na MESMA linha (ou numa linha mais alta, que é ainda melhor no under).</i>`;
  const ap = av.filter(x => x.status === 'aberta' && !x.bet && Date.parse(x.tip_utc) > Date.now()).slice(0, 6).map(x => BTN(`✅ Apostei · ${String(x.name).split(' ').slice(-1)[0]}`, `ac:${x.id}`));
  return { text: t.slice(0, 4090), kb: { inline_keyboard: [...chunk(ap, 2), [BTN('🔄 Atualizar', '/caca'), BTN('💼 Banca', '/banca')], [BTN('🏠 Menu', '/menu')]] } };
}
async function apostarCaca(chat: number, id: string): Promise<Out> {
  const row = (await sb(`caca_picks?id=eq.${+id}&select=id,name,mk,line,odd_min,odd_alvo,tip_utc,bet`))?.[0];
  if (!row) return { text: 'Não achei essa entrada do Caça-odd.', kb: { inline_keyboard: [VOLTA] } };
  const bet = { u: row.bet?.u ?? 1, odd: row.bet?.odd ?? +row.odd_alvo, casa: row.bet?.casa ?? '?', at: new Date().toISOString() };
  await sb(`caca_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ bet, updated_at: new Date().toISOString() }) });
  await setCfg('UNDER_PEND_' + chat, JSON.stringify({ tbl: 'caca', id: row.id, at: Date.now() }));
  const comecou = Date.parse(row.tip_utc) < Date.now();
  return { text: `✅ <b>Registrei 1u</b> · ${esc(row.name)} ${NOME[row.mk] ?? row.mk} menos de ${n1(+row.line)}\nAgora me mande a <b>odd e a casa</b> que você pegou, assim: <code>1,85 bet365</code>\n<i>(odd mínima ${n2(+row.odd_min)} · alvo ${n2(+row.odd_alvo)})</i>${comecou ? '\n⚠️ <i>O jogo já começou.</i>' : ''}`,
    kb: { inline_keyboard: [[BTN('↩️ Desfazer', `cd:${row.id}`), BTN('🛒 Caça-odd', '/caca')]] } };
}
async function ajustarCaca(id: number, odd: number, casa0?: string, L0?: number): Promise<Out | null> {
  const row = (await sb(`caca_picks?id=eq.${+id}&select=id,name,mk,line,p_open,odd_min,bet`))?.[0]; if (!row?.bet) return null;
  const casa = casa0 ? casa0.replace(/\b\w/g, c => c.toUpperCase()).slice(0, 20) : row.bet.casa;
  const L = L0 ?? (row.bet.line != null ? +row.bet.line : +row.line);
  // linha diferente da do aviso: preço justo ao vivo nessa linha (ou o piso pela principal)
  let p = +row.p_open, fonte = 'pelo preço justo do aviso';
  if (L !== +row.line) { const c = await cacaLinha(row.name, row.mk, L, 'u'); const j = c?.J?.firme ? c.J : c?.piso; if (j) { p = j.p; fonte = c.J?.firme ? 'pelo preço justo ao vivo nessa linha' : `pelo piso (linha ${n1(c.piso.L)})`; } else fonte = 'sem preço nessa linha: conta pela linha do aviso'; }
  await sb(`caca_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ bet: { ...row.bet, odd, casa, ...(L !== +row.line ? { line: L } : { line: null }) }, updated_at: new Date().toISOString() }) });
  const ev = p * odd - 1, om = 1 / p, un = await unidade();
  return { text: `✏️ <b>${esc(row.name)}</b> · menos de ${n1(L)} ${NOME[row.mk] ?? row.mk} <code>@${n2(odd)}</code> na <b>${esc(casa)}</b> · ${n1(row.bet.u)}u = ${brl(row.bet.u * un)}\n${odd >= om ? `✅ Acima da mínima (${n2(om)}): EV ${ev >= 0 ? '+' : ''}${n1(ev * 100)}% ${fonte}.` : `⚠️ Abaixo da mínima (${n2(om)}): EV ${n1(ev * 100)}% ${fonte}.`}`,
    kb: { inline_keyboard: [[BTN('↩️ Desfazer', `cd:${row.id}`), BTN('💼 Banca', '/banca')]] } };
}
// preço justo ao vivo (função `caca?linha=1`): mesmas fontes do aviso, em qualquer linha
async function cacaLinha(nome: string, mk: string, L: number, s: string): Promise<any> {
  if (!['PTS', 'REB', 'AST', '3PM', 'FTA'].includes(mk)) return null;
  const sec = (await sb('bot_config?key=eq.CACA_SECRET&select=value').catch(() => null))?.[0]?.value; if (!sec) return null;
  const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/caca?run=1&linha=1&n=${encodeURIComponent(nome)}&mk=${mk}&L=${L}&s=${s}`, { headers: { 'x-bh-key': sec } }).catch(() => null);
  return r?.ok ? r.json().catch(() => null) : null;
}
async function outraLinha(chat: number, id: string): Promise<Out> {
  const row = (await sb(`caca_picks?id=eq.${+id}&select=id,name,mk,line`))?.[0];
  if (!row) return { text: 'Não achei essa entrada do Caça-odd.', kb: { inline_keyboard: [VOLTA] } };
  await setCfg('UNDER_PEND_' + chat, JSON.stringify({ tbl: 'cacaln', id: row.id, at: Date.now() }));
  return { text: `📏 <b>${esc(row.name)}</b> · ${NOME[row.mk] ?? row.mk} (aviso no menos de ${n1(+row.line)})\nMande a <b>linha e a odd</b> que você achou, assim: <code>7,5 1,70 bet365</code>\n<i>Só a linha (<code>7,5</code>) também serve: devolvo a odd mínima dela.</i>`, kb: { inline_keyboard: [[BTN('🛒 Caça-odd', '/caca')]] } };
}
async function linhaCaca(chat: number, id: number, L: number, odd: number | null, casa: string | null): Promise<Out> {
  const row = (await sb(`caca_picks?id=eq.${+id}&select=id,name,team,mk,line,odd_min,tip_utc`))?.[0];
  if (!row) return { text: 'Não achei essa entrada do Caça-odd.', kb: { inline_keyboard: [VOLTA] } };
  if (!Number.isFinite(L)) L = +row.line;
  const c = await cacaLinha(row.name, row.mk, L, 'u');
  const direto = !!c?.J?.firme, j = direto ? c.J : c?.piso;
  let t = `📏 <b>${esc(row.name)}</b>${row.team ? ` (${row.team})` : ''} · ${NOME[row.mk] ?? row.mk} <b>menos de ${n1(L)}</b>${casa ? ` · ${esc(casa)}` : ''}\n<blockquote>`;
  if (!j) {
    t += `Sem preço justo firme nessa linha agora${c?.main != null ? ` (linha principal nos EUA: ${n1(c.main)})` : ''}.`;
    if (L > +row.line) t += `\nComo ${n1(L)} é maior que ${n1(+row.line)}, o under é mais provável que o do aviso: odd ≥ <b>${n2(+row.odd_min)}</b> já vale.`;
    t += '</blockquote>';
  } else {
    const om = 1 / j.p, oa = 1.05 / j.p, ev = odd ? j.p * odd - 1 : null;
    t += `${'▰'.repeat(Math.round(j.p * 10))}${'▱'.repeat(10 - Math.round(j.p * 10))} chance justa do under <b>${pc(j.p)}</b>${direto ? '' : ` <i>(piso: under do ${n1(c.piso.L)}; no ${n1(L)} é ainda maior)</i>`}\n🎯 Odd mínima <b>${n2(om)}</b> · alvo (EV 5%) <b>${n2(oa)}</b>`;
    t += `\n🧮 ${j.fontes.map((f: any) => `${f.f === 'EUA' ? '🇺🇸 EUA' : f.f} ${pc(f.p)}${f.n ? ` (${f.n})` : ''}`).join(' · ')}${direto && c.J.votos < 2 ? ` <i>(escada calibrada: na principal ${n1(c.main)} ela bate com os EUA)</i>` : ''}`;
    if (c.tabela?.length) t += `\n↕️ ${c.tabela.map((x: any[]) => `${n1(x[0])}: ${n2(1 / x[1])}`).join(' · ')}`;
    if (ev != null) t += `\n\n${ev >= .05 ? '✅ <b>Vale</b>' : ev >= 0 ? '🟡 <b>Vale, mas no limite</b>' : '❌ <b>Não vale</b>'}: <code>@${n2(odd!)}</code> dá EV ${ev >= 0 ? '+' : ''}${n1(ev * 100)}%${direto ? '' : ' (no mínimo)'}`;
    t += '</blockquote>';
  }
  await setCfg('UNDER_PEND_' + chat, JSON.stringify({ tbl: 'cacaln', id: row.id, at: Date.now(), L, odd, casa }));
  const kb: any[] = odd ? [[BTN(`✅ Apostei · ${n1(L)} @${n2(odd)}`, `al:${row.id}`)]] : [];
  kb.push([BTN('🛒 Caça-odd', '/caca'), BTN('💼 Banca', '/banca')]);
  return { text: t + `\n<i>Outra linha ou odd? É só mandar de novo (<code>8,5 1,62</code>).</i>`, kb: { inline_keyboard: kb } };
}
async function apostarLinha(chat: number, id: string): Promise<Out> {
  const pend = JSON.parse((await sb(`bot_config?key=eq.UNDER_PEND_${chat}&select=value`).catch(() => null))?.[0]?.value ?? 'null');
  if (!pend || pend.tbl !== 'cacaln' || pend.id !== +id || !pend.odd) return apostarCaca(chat, id);
  const row = (await sb(`caca_picks?id=eq.${+id}&select=id,name,mk,line`))?.[0]; if (!row) return { text: 'Não achei essa entrada.', kb: { inline_keyboard: [VOLTA] } };
  const casa = pend.casa ? String(pend.casa).replace(/\b\w/g, (c: string) => c.toUpperCase()).slice(0, 20) : '?';
  await sb(`caca_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ bet: { u: 1, odd: pend.odd, casa, line: pend.L !== +row.line ? pend.L : null, at: new Date().toISOString() }, updated_at: new Date().toISOString() }) });
  await setCfg('UNDER_PEND_' + chat, JSON.stringify({ tbl: 'caca', id: row.id, at: Date.now() }));
  const un = await unidade();
  return { text: `✅ <b>Registrei 1u</b> = ${brl(un)} · ${esc(row.name)} ${NOME[row.mk] ?? row.mk} menos de ${n1(pend.L)} <code>@${n2(pend.odd)}</code>${casa !== '?' ? ` na <b>${esc(casa)}</b>` : ''}\n<i>A correção sai na linha que você apostou.</i>`,
    kb: { inline_keyboard: [[BTN('↩️ Desfazer', `cd:${row.id}`), BTN('💼 Banca', '/banca')]] } };
}
async function desfazerCaca(id: string): Promise<Out> {
  const row = (await sb(`caca_picks?id=eq.${+id}&select=id,name`))?.[0];
  if (row) await sb(`caca_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ bet: null, updated_at: new Date().toISOString() }) });
  return { text: row ? `↩️ Aposta em <b>${esc(row.name)}</b> desfeita.` : 'Não achei essa aposta.', kb: { inline_keyboard: [[BTN('🛒 Caça-odd', '/caca'), BTN('💼 Banca', '/banca')]] } };
}
async function desfazer(id: string): Promise<Out> {
  const row = (await sb(`under_picks?id=eq.${+id}&select=id,name,ctx`))?.[0];
  if (row?.ctx?.bet) { const { bet: _b, ...rest } = row.ctx; await sb(`under_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ ctx: rest }) }); }
  return { text: row ? `↩️ Aposta em <b>${esc(row.name)}</b> desfeita.` : 'Não achei essa aposta.', kb: { inline_keyboard: [[BTN('💼 Banca', '/banca'), BTN('📋 Hoje', '/hoje')]] } };
}
const MES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
async function banca(arg?: string): Promise<Out> {
  let R: any[] = [];
  try { R = await sb('under_picks?ctx->bet=not.is.null&select=id,date,name,mk,open_line,status,result,ctx,gatilho&order=date.desc,id.desc&limit=2000') ?? []; } catch { return { text: 'Não consegui ler a banca agora.', kb: { inline_keyboard: [VOLTA] } }; }
  // 06/12: apostas do 🛒 Caça-odd (caca_picks.bet) entram na mesma banca
  const CB: any[] = await sb('caca_picks?bet=not.is.null&select=id,date,name,mk,line,status,result,bet&order=date.desc,id.desc&limit=1000').catch(() => []) ?? [];
  R = [...R, ...CB.filter(c => c.bet?.odd > 1).map(c => ({ id: 'c' + c.id, date: c.date, name: c.name, mk: c.mk, open_line: c.bet?.line ?? c.line, status: c.bet?.st ?? c.status, result: c.result, ctx: { bet: c.bet }, gatilho: 'caca' }))]
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const un = await unidade();
  if (!R.length) return { text: `<b>💼 MINHA BANCA · BLACK HOUSE UNDER</b>\n<i>unidade ${brl(un)} · mude com <code>/unidade 150</code></i>\n\nNenhuma aposta marcada ainda. Nos alertas, no /hoje e no /tentativas toque em <b>✅ Apostei</b>: registro 1u na odd do card (e você ajusta a odd se pegou outra).`, kb: { inline_keyboard: [[BTN('📋 Hoje', '/hoje'), BTN('🏹 Tentativas', '/tentativas')], [BTN('🏠 Menu', '/menu')]] } };
  const S = R.filter(r => r.status === 'green' || r.status === 'red');
  const agg = (a: any[]) => { const st = a.reduce((t, r) => t + r.ctx.bet.u, 0), pr = a.reduce((t, r) => t + betProfit(r), 0), g = a.filter(r => r.status === 'green').length; return { n: a.length, g, r: a.length - g, st, pr, roi: st ? pr / st : 0 }; };
  const T = agg(S), hoje = new Date(Date.now() - 5 * 36e5).toISOString().slice(0, 10), d7 = new Date(Date.now() - 7 * 864e5 - 5 * 36e5).toISOString().slice(0, 10);
  const H = agg(S.filter(r => r.date === hoje)), W = agg(S.filter(r => r.date >= d7));
  const odM = S.length ? S.reduce((t, r) => t + r.ctx.bet.odd, 0) / S.length : 0;
  let t = `<b>💼 MINHA BANCA · BLACK HOUSE UNDER</b>\n<i>unidade ${brl(un)} · ${R.length} apostas marcadas</i>\n`;
  t += `<blockquote>${T.pr >= 0 ? '🟢' : '🔴'} Lucro <b>${uS(T.pr)}</b> · <b>${brlS(T.pr * un)}</b>\n📈 ROI <b>${(T.roi >= 0 ? '+' : '') + n1(T.roi * 100)}%</b> · apostado ${n1(T.st)}u (${brl(T.st * un)})\n✅ <b>${T.g}</b> · ❌ <b>${T.r}</b> · ➖ ${R.filter(r => r.status === 'void').length} · ⏳ ${R.filter(r => r.status === 'aberta').length} em aberto\n🎯 Acerto ${S.length ? n1(T.g / S.length * 100) : '0'}%${odM ? ` · odd média ${n2(odM)}` : ''}</blockquote>`;
  t += `\n📆 Hoje ${uS(H.pr)} (${brlS(H.pr * un)}) · 7 dias ${uS(W.pr)} (${brlS(W.pr * un)})\n`;
  const grp: Record<string, any[]> = {}; for (const r of S) (grp[r.gatilho === 'caca' ? '🛒 Caça-odd' : r.gatilho === 'peso' ? '🏹 Tentativas (peso)' : r.gatilho === 'print' ? '📸 Suas entradas (print)' : '💎 Preço'] ??= []).push(r);
  if (Object.keys(grp).length > 1) t += Object.entries(grp).map(([k, a]) => { const x = agg(a); return `${k}: ${x.g}✅ ${x.r}❌ · ${uS(x.pr)} · ROI ${(x.roi >= 0 ? '+' : '') + n1(x.roi * 100)}%`; }).join('\n') + '\n';
  // calendário do mês
  const now = new Date(Date.now() - 3 * 36e5), ym = /^\d{4}-\d{2}$/.test(arg ?? '') ? arg! : now.toISOString().slice(0, 7);
  const [yy, mm] = ym.split('-').map(Number), first = new Date(Date.UTC(yy, mm - 1, 1)), dias = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const porDia: Record<string, any[]> = {}; for (const r of R) if (r.date.startsWith(ym)) (porDia[r.date] ??= []).push(r);
  const hojeBR = now.toISOString().slice(0, 10);
  const cel: string[] = Array(first.getUTCDay()).fill('▪️');
  for (let d = 1; d <= dias; d++) {
    const ds = `${ym}-${String(d).padStart(2, '0')}`, a = porDia[ds];
    if (!a) { cel.push(ds > hojeBR ? '▪️' : '⬜'); continue; }
    const fech = a.filter(r => r.status === 'green' || r.status === 'red'), pr = fech.reduce((t, r) => t + betProfit(r), 0);
    cel.push(!fech.length ? '⏳' : pr > 0 ? '🟩' : pr < 0 ? '🟥' : '🟨');
  }
  while (cel.length % 7) cel.push('▪️');
  const semanas: string[] = []; for (let i = 0; i < cel.length; i += 7) semanas.push(cel.slice(i, i + 7).join(''));
  const M = agg(Object.values(porDia).flat().filter(r => r.status === 'green' || r.status === 'red'));
  t += `\n🗓️ <b>${MES[mm - 1][0].toUpperCase() + MES[mm - 1].slice(1)} ${yy}</b> · ${uS(M.pr)} (${brlS(M.pr * un)})\n<code>D S T Q Q S S</code>\n${semanas.join('\n')}\n`;
  const ld = Object.keys(porDia).sort().reverse().slice(0, 10).map(ds => {
    const a = porDia[ds], f = a.filter(r => r.status === 'green' || r.status === 'red'), pr = f.reduce((t, r) => t + betProfit(r), 0), g = f.filter(r => r.status === 'green').length;
    const wd = new Date(ds + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
    if (!f.length) return `⏳ ${wd} ${ds.slice(8)}/${ds.slice(5, 7)} · ${a.length} em aberto`;
    return `${pr > 0 ? '🟩' : pr < 0 ? '🟥' : '🟨'} ${wd} ${ds.slice(8)}/${ds.slice(5, 7)} · <b>${uS(pr)}</b> · ${brlS(pr * un)} · ${g}✅ ${f.length - g}❌${a.length > f.length ? ` · ${a.length - f.length}⏳` : ''}`;
  });
  if (ld.length) t += ld.join('\n') + '\n';
  t += `<i>🟩 lucro · 🟥 prejuízo · 🟨 zerado · ⏳ em aberto · ⬜ sem aposta</i>\n`;
  const ic = (r: any) => r.status === 'green' ? '✅' : r.status === 'red' ? '❌' : r.status === 'void' ? '➖' : '⏳';
  t += `\n<b>Últimas</b>\n` + R.slice(0, 8).map(r => `${ic(r)} ${esc(r.name)} · ${NOME[r.mk] ?? r.mk} −${n1(+r.open_line)} <code>@${n2(r.ctx.bet.odd)}</code> ${n1(r.ctx.bet.u)}u${r.result != null ? ` <i>(fez ${n1(+r.result)})</i>` : ''}${r.status === 'green' || r.status === 'red' ? ` ${uS(betProfit(r))}` : ''}`).join('\n');
  const prev = new Date(Date.UTC(yy, mm - 2, 1)).toISOString().slice(0, 7), next = new Date(Date.UTC(yy, mm, 1)).toISOString().slice(0, 7);
  return { text: t.slice(0, 4090), kb: { inline_keyboard: [[BTN('◀️ ' + MES[+prev.slice(5) - 1].slice(0, 3), `/banca ${prev}`), BTN('🔄', `/banca ${ym}`), BTN(MES[+next.slice(5) - 1].slice(0, 3) + ' ▶️', `/banca ${next}`)], [BTN('📋 Hoje', '/hoje'), BTN('📊 Placar do bot', '/placar'), BTN('🏠 Menu', '/menu')]] } };
}

// ---------- 🔍 AVALIAR ENTRADA (05/12, pedido do dono): manda o print (ou digita) e o bot diz se tem valor ----------
// Preço justo na MESMA linha: casas dos EUA (2+) → Kalshi → peso (tentativas) → só a 99play sem margem (aviso). EV na odd do print.
// Sequência e matchup são contexto (régua do Under: o preço decide). Print: a imagem entra na fila (bot_config UNDER_PRINT_<id>)
// e o OCR roda no GitHub Actions (.github/workflows/ler-print.yml, a cada 5 min, tesseract), que devolve o texto em ?print=ocr.
const SQV2: Record<string, (g: any[]) => number> = { ...SQV, '2PA': g => g[13] - g[15], '3PM': g => g[14] };
const CASAS = [[/99\s*play/i, '99play'], [/golazo/i, 'Golazo'], [/br\s*365/i, 'BR365'], [/bet\s*365/i, 'Bet365'], [/betano/i, 'Betano'], [/superbet/i, 'Superbet'], [/estrela/i, 'EstrelaBet'], [/novibet/i, 'Novibet'], [/sportingbet/i, 'Sportingbet'], [/kto/i, 'KTO'], [/pixbet/i, 'Pixbet'], [/blaze/i, 'Blaze']] as const;
const casaDe = (t: string) => CASAS.find(([rx]) => rx.test(t))?.[1] ?? null;
const nkey = (s: string) => nrm(s).replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

async function jogadores() {
  const [S, B, U] = await Promise.all([load('seq.json', 600_000), load('bot.json'), load('under.json')]);
  const G = B?.games ?? [], P = [...(U?.prox ?? []), ...(U?.list ?? []), ...(U?.tent ?? [])];
  return (S?.p ?? []).map(([id, name, team]: any[]) => {
    const g = G.find((x: any) => x.a === team || x.h === team), px = P.find((x: any) => x.t === team);
    return { id: String(id), name, team, opp: g ? (g.a === team ? g.h : g.a) : px?.o ?? '', game: g?.id ?? px?.g ?? '', tip: g?.utc ?? px?.tip ?? null };
  });
}
// texto (OCR ou digitado) → pernas. Primeiro o leitor do gabarito (nome completo); digitado, aceita só o sobrenome.
function lerTexto(text: string, players: any[]): { legs: any[]; odd: number | null; ambig?: any[] } {
  const E = parseEntry(text, '', players);
  if (E.legs.length) return { legs: E.legs, odd: E.odd };
  const mk = marketOf(text), sl = sideLine(text), O = oddsOf(text);
  const odd = O.list[0] ?? (() => { const m = nrm(text).replace(/(\d),(\d)/g, '$1.$2').match(/\b(\d\.\d{2})\b/); return m ? +m[1] : null; })();
  if (!mk || !sl) return { legs: [], odd };
  const stop = new Set(['menos', 'mais', 'de', 'que', 'under', 'over', 'acima', 'abaixo', 'pontos', 'rebotes', 'assistencias', 'assist', 'bolas', 'cestas', 'tentativas', 'lances', 'livres', 'tentados', 'odd', 'para']);
  const toks = nkey(text).split(' ').filter(w => w.length >= 3 && !stop.has(w));
  let best: any[] = [], top = 0;
  for (const p of players) {
    const parts = nkey(p.name).split(' '), s = toks.filter(w => parts.includes(w)).length + (toks.some(w => w === parts.at(-1)) ? .5 : 0);
    if (s > top) { top = s; best = [p]; } else if (s === top && s > 0) best.push(p);
  }
  if (best.length > 1) { const hj = best.filter(p => p.opp); if (hj.length) best = hj; }
  if (!best.length) return { legs: [], odd };
  if (best.length > 1) return { legs: [], odd, ambig: best.slice(0, 6) };
  const p = best[0];
  return { legs: [{ pid: p.id, name: p.name, team: p.team, opp: p.opp, game: p.game, tip: p.tip, mk: mk.mk, side: sl.side, line: sl.line, odd }], odd };
}

async function precoJusto(leg: any) {
  const [E, K, U, B, G] = await Promise.all([load('eua.json'), load('kalshi.json'), load('under.json'), load('bot.json'), load('golazo.json', 300_000)]);
  const L = +leg.line, s = leg.side, nm = nk(leg.name);
  const eu = euaAt(E, leg.name, leg.mk, L, s);
  const kl = K?.list?.find((x: any) => nk(x.name) === nm && x.mk === leg.mk)?.lines?.[String(L)];
  const pk = kl != null ? (s === 'o' ? kl : 1 - kl) : null;
  const ui = [...(U?.list ?? []), ...(U?.tent ?? [])].find((x: any) => String(x.pid) === leg.pid && x.mk === leg.mk && +x.l === L);
  const rows = [...(B?.rows ?? []), ...(B?.trend ?? []), ...(B?.mins ?? [])].filter((r: any) => String(r.id) === leg.pid && r.m === leg.mk);
  const rw = rows.find((r: any) => +r.l === L && r.s === s), rwx = rows.find((r: any) => +r.l === L);
  const q = rw?.q ?? (rwx ? 1 - rwx.q : null) ?? (s === 'u' ? ui?.q : null) ?? null;
  const peso = s === 'u' && ui?.fonte === 'Peso' ? ui : null;
  let pf: number | null = null, fonte = '';
  // 06/12: preço ao vivo do Caça-odd (casas dos EUA da última foto, escada da Kalshi interpolada e Polymarket),
  // que acha preço também fora da linha principal; sem preço direto numa linha acima, usa o piso pela principal
  const CL = await cacaLinha(leg.name, leg.mk, L, s).catch(() => null);
  const fz = (j: any) => j.fontes.map((f: any) => `${f.f === 'EUA' ? '🇺🇸 EUA' : f.f} ${pc(f.p)}${f.n ? ` (${f.n})` : ''}`).join(' · ');
  if (CL?.J?.firme) { pf = CL.J.p; fonte = `🛒 Ao vivo <b>${pc(pf!)}</b> · ${fz(CL.J)}`; }
  else if (!eu && pk == null && CL?.piso) { pf = CL.piso.p; fonte = `🛒 Piso <b>${pc(pf!)}</b> pela linha ${n1(CL.piso.L)} (na ${n1(L)} é ainda mais provável) · ${fz(CL.piso)}`; }
  else if (eu) { pf = eu.p; fonte = `🇺🇸 Casas dos EUA <b>${pc(eu.p)}</b> (${eu.n})${pk != null ? ` · Kalshi ${pc(pk)}` : ''}`; }
  else if (pk != null) { pf = pk; fonte = `📊 Kalshi <b>${pc(pk)}</b>`; }
  else if (peso) { pf = peso.pf; fonte = `⚖️ Peso <b>${n1(peso.nota)}/10</b> · 99play ${pc(peso.q)} → estimado ${pc(peso.pf)}`; }
  const dv = rows.find((r: any) => r.dv)?.dv ?? ui?.dv ?? null;
  const top = bestAt(E, leg.name, leg.mk, L, s).map(([b, o]: any[]) => [BOOK_NAME[b] ?? b, o]);
  const gl = (G?.lines ?? []).find((l: any) => nk(l.name) === nm && l.mk === leg.mk && +l.line === L);
  const o99 = rw?.d ?? (s === 'u' && ui ? ui.odd : null);
  const inj = (B?.injuries ?? []).find((x: any) => nk(x.n) === nm);
  return { pf, fonte, q, dv, top, og: gl ? (s === 'o' ? gl.o : gl.u) : null, o99, ui, inj };
}

const SIDE = (s: string) => s === 'u' ? 'menos de' : 'mais de';
async function avaliarLeg(leg: any): Promise<{ t: string; pf: number | null; ev: number | null }> {
  const S = await load('seq.json', 600_000);
  const P = await precoJusto(leg), L = +leg.line, odd = leg.odd ? +leg.odd : null, u = leg.side === 'u';
  const ev = P.pf != null && odd ? P.pf * odd - 1 : null;
  const jogos: any[] = (S?.p ?? []).find((x: any) => String(x[0]) === leg.pid)?.[3] ?? [];
  const v = SQV2[leg.mk], hit = (g: any[]) => u ? v(g) < L : v(g) > L;
  const g10 = jogos.slice(0, 10), g5 = jogos.slice(0, 5), vs = leg.opp ? jogos.filter(g => g[1] === leg.opp) : [];
  const h10 = v ? g10.filter(hit).length : 0, h5 = v ? g5.filter(hit).length : 0, hv = v ? vs.filter(hit).length : 0;
  const med = v && g10.length ? g10.reduce((t, g) => t + v(g), 0) / g10.length : null;
  const mn = g10.length ? g10.reduce((t, g) => t + +g[3], 0) / g10.length : null;
  const seqOk = g10.length >= 5 ? h10 >= 7 && h5 >= 3 ? 1 : h10 <= 4 ? -1 : 0 : null;
  const dvOk = P.dv ? (u ? (P.dv.r <= 10 ? 1 : P.dv.r >= 21 ? -1 : 0) : (P.dv.r >= 21 ? 1 : P.dv.r <= 10 ? -1 : 0)) : null;
  const vsOk = vs.length >= 2 ? (hv / vs.length >= .6 ? 1 : hv / vs.length <= .34 ? -1 : 0) : null;
  const preco = ev == null ? null : ev >= .07 ? 2 : ev >= .03 ? 1 : ev >= 0 ? 0 : -1;
  const ic = (x: number | null) => x == null ? '➖' : x > 0 ? '✅' : x < 0 ? '❌' : '⚠️';
  const veredito = preco == null && P.pf != null ? `⏳ <b>FALTA A ODD</b> · com ela eu fecho o EV` : preco == null ? (seqOk === 1 && (dvOk ?? 0) >= 0 ? '🟡 <b>SEM PREÇO JUSTO</b> · a estatística ajuda, mas não dá para medir o valor' : '⚪ <b>SEM PREÇO JUSTO</b> · e a estatística não sustenta')
    : preco === 2 ? `💎 <b>TEM VALOR</b> · EV ${pc(ev!, true)}` : preco === 1 ? `✨ <b>VALOR PEQUENO</b> · EV ${pc(ev!, true)}` : preco === 0 ? `▫️ <b>NO LIMITE</b> · EV ${pc(ev!, true)}, sem margem` : `🔻 <b>SEM VALOR</b> · EV ${pc(ev!, true)}: a odd paga menos que o justo`;
  const tip = leg.tip ? ` · ${hora(leg.tip)}` : '';
  const Lh: string[] = [
    `${u ? '⬇️' : '⬆️'} <b>${esc(leg.name)}</b> · ${SQN[leg.mk] ?? leg.mk} <b>${SIDE(leg.side)} ${n1(L)}</b>${odd ? ` <code>@${n2(odd)}</code>` : ''}${leg.casa ? ` · ${esc(leg.casa)}` : ''}`,
    `<i>${leg.team}${leg.opp ? ` × ${leg.opp}` : ''}${tip}</i>`, ``, veredito,
  ];
  if (P.pf != null) {
    Lh.push(`${bar(P.pf)} <b>${pc(P.pf)}</b> de chance justa`, P.fonte);
    if (P.q != null) Lh.push(`<i>99play sem margem: ${pc(P.q)}</i>`);
    Lh.push(`🎯 Odd mínima <code>@${n2(1 / P.pf)}</code> · EV 7% em <code>@${n2(1.07 / P.pf)}</code>`);
    if (P.fonte.startsWith('📊') && leg.tip && Date.parse(leg.tip) - Date.now() > 150 * 6e4) Lh.push(`<i>⚠️ Kalshi ainda fina longe do jogo: confirme mais perto.</i>`);
  } else Lh.push(`<i>Nenhuma casa dos EUA nem a Kalshi tem essa linha agora${P.q != null ? `; a 99play sem margem dá ${pc(P.q)}` : ''}.</i>`);
  const casas: string[] = [];
  if (P.o99) casas.push(`99play <code>@${n2(P.o99)}</code>${P.pf ? ` (EV ${pc(P.pf * P.o99 - 1, true)})` : ''}`);
  if (P.og) casas.push(`🟢 Golazo <code>@${n2(P.og)}</code>${P.pf ? ` (EV ${pc(P.pf * P.og - 1, true)})` : ''}`);
  if (casas.length) Lh.push(`💵 ${casas.join(' · ')}`);
  if (P.top?.length) Lh.push(`🏆 ${P.top.map((t: any, i: number) => `${['🥇', '🥈', '🥉'][i]} ${esc(t[0])} ${n2(t[1])}`).join(' · ')}`);
  if (v && g10.length) {
    Lh.push(``, `📈 L5 <b>${h5}/${g5.length}</b> · L10 <b>${h10}/${g10.length}</b>${vs.length ? ` · vs ${leg.opp} <b>${hv}/${vs.length}</b>` : ''}`);
    Lh.push(g10.map(g => hit(g) ? '🟢' : '🔴').join(''));
    Lh.push(`🔢 <code>${g10.map(v).join('-')}</code>  <i>média ${n1(med!)} · ${n1(mn!)} min</i>`);
    const Bj = await load('bot.json'), brs = (Bj?.rows ?? []).filter((r: any) => String(r.id) === leg.pid), xm = brs.find((r: any) => r.xm)?.xm;
    if (xm >= 8) { const gp = jogos.slice(0, 20).filter(g => Math.abs(+g[3] - xm) <= 4); if (gp.length >= 3) Lh.push(`⏱️ Minutagem de hoje (~${xm} min, ±4): <b>${gp.filter(hit).length}/${gp.length}</b> ${u ? 'abaixo' : 'acima'}`); }
    const wr = brs.find((r: any) => r.m === leg.mk && +r.l === L && r.s === leg.side && r.wo);
    if (wr) Lh.push(`🚑 ${wr.wo.x ? 'Sem' : 'Se faltar,'} ${esc(wr.wo.q)}: <b>${wr.wo.h[0]}/${wr.wo.h[1]}</b> ${u ? 'abaixo' : 'acima'} · média ${n1(wr.wo.a)}`);
  } else if (!v) Lh.push(``, `<i>Sem sequência para esse mercado.</i>`);
  { const Zj = ['3PA', '3PM', '2PA'].includes(leg.mk) && leg.opp ? await load('zonas.json', 600_000) : null, zm = Zj ? zonaMatch(Zj, leg.pid, leg.opp, leg.mk) : null; if (zm) Lh.push(zonaTxt(zm, leg.side)); }
  if (P.dv) Lh.push(`🛡️ Defesa ${leg.opp || 'adversária'}: ${P.dv.r}ª/${P.dv.of} contra ${esc(P.dv.ps)} <i>(1ª = menos cede)</i>`);
  if (P.inj) Lh.push(`🚑 ${esc(P.inj.n)}: <b>${P.inj.st === 'questionable' ? 'dúvida' : P.inj.st === 'out' ? 'fora' : esc(P.inj.st)}</b>`);
  if (P.ui?.st === 'entrar') Lh.push(`🟢 <i>Está na lista ENTRAR do bot hoje.</i>`);
  Lh.push(``, `Preço ${ic(preco == null ? null : preco > 0 ? 1 : preco < 0 ? -1 : 0)} · Sequência ${ic(seqOk)} · Matchup ${ic(dvOk ?? vsOk)}`);
  return { t: `<blockquote>${Lh.join('\n')}</blockquote>`, pf: P.pf, ev };
}

// 06/12: cada leitura (print, legenda ou texto) fica em under_prints no formato padronizado; a aposta continua manual ("Apostei")
async function logPrint(o: any): Promise<number | null> {
  try { const r = await sb('under_prints', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify(o) }); return r?.[0]?.id ?? null; } catch (e) { console.error('under_prints', e); return null; }
}
async function avaliar(chat: number, legs: any[], oddTotal: number | null, casa: string | null, origem = '', meta: any = {}): Promise<Out> {
  if (!legs.length) return { text: 'Não achei jogador, mercado e linha. Manda assim: <code>hart rebotes menos 8,5 @1,87</code>', kb: { inline_keyboard: [VOLTA] } };
  legs = legs.map(l => ({ ...l, casa: l.casa ?? casa }));
  if (legs.length === 1 && !legs[0].odd && oddTotal) legs[0].odd = oddTotal;
  const semOdd = legs.length === 1 && !legs[0].odd;
  await setCfg('UNDER_AV_' + chat, JSON.stringify({ at: Date.now(), legs, oddTotal, casa }));
  await setCfg('UNDER_PEND_' + chat, 'null');
  const R = []; for (const l of legs.slice(0, 6)) R.push(await avaliarLeg(l));
  const printId = meta.semLog ? (meta.printId ?? null) : await logPrint({ chat, file_id: meta.file ?? null, origem: meta.fonte ?? 'texto', casa, tipo: legs.length > 1 ? 'multipla' : 'simples',
    pernas: legs.map(l => ({ pid: l.pid, nome: l.name, mk: l.mk, lado: l.side, linha: +l.line, odd: l.odd ?? null })), odd_total: oddTotal ?? null,
    confianca: legs.every(l => l.odd) || oddTotal ? 1 : 0.6, status: 'lido', texto_bruto: meta.texto ? String(meta.texto).slice(0, 1000) : null,
    avaliacao: R.map(r => ({ pf: r.pf, ev: r.ev })) });
  await setCfg('UNDER_AV_' + chat, JSON.stringify({ at: Date.now(), legs, oddTotal, casa, printId }));
  let t = `<b>🔍 AVALIAÇÃO DA ENTRADA</b>${origem ? ` <i>${origem}</i>` : ''}\n\n` + R.map(r => r.t).join('\n');
  if (legs.length > 1 && oddTotal) {
    const ps = R.map(r => r.pf); const pAll = ps.every(p => p != null) ? ps.reduce((a, b) => a * b!, 1) : null;
    t += `\n<b>Múltipla @${n2(oddTotal)}</b>: ${pAll != null ? `chance justa ${pc(pAll!)} · EV <b>${pc(pAll! * oddTotal - 1, true)}</b> <i>(sem contar a correlação entre as pernas)</i>` : 'falta preço justo em alguma perna'}`;
  }
  if (semOdd) t += `\n❓ Não achei a odd. Responda só com ela (ex.: <code>1,87</code> ou <code>1,90 betano</code>) que eu recalculo o EV.`;
  const kb: any[] = [];
  if (legs.length === 1 && legs[0].odd) kb.push([BTN('✅ Apostei 1u', 'pa:0|1'), BTN('½u', 'pa:0|0.5'), BTN('2u', 'pa:0|2')]);
  kb.push([BTN('📋 Hoje', '/hoje'), BTN('💼 Banca', '/banca'), BTN('🏠 Menu', '/menu')]);
  return { text: t.slice(0, 4090), kb: { inline_keyboard: kb } };
}
async function pendenteAv(chat: number) {
  const v = JSON.parse((await sb(`bot_config?key=eq.UNDER_AV_${chat}&select=value`).catch(() => null))?.[0]?.value ?? 'null');
  return v && Date.now() - v.at < 6 * 36e5 ? v : null;
}
// resposta só com a odd logo depois de uma avaliação sem odd (ou para trocar a odd/casa)
async function oddAvaliacao(chat: number, text: string): Promise<Out | null> {
  const m = text.trim().toLowerCase().match(/^@?(\d+(?:[.,]\d+)?)(?:\s+(.+))?$/); if (!m) return null;
  const odd = parseFloat(m[1].replace(',', '.')); if (!(odd >= 1.01 && odd <= 50)) return null;
  const v = await pendenteAv(chat); if (!v || v.legs.length !== 1) return null;
  const casa = m[2] ? m[2].replace(/\b\w/g, c => c.toUpperCase()).slice(0, 20) : v.casa;
  return avaliar(chat, [{ ...v.legs[0], odd, casa }], null, casa, '', { semLog: true, printId: v.printId ?? null });
}
async function apostarAv(chat: number, arg: string): Promise<Out> {
  const [, us] = arg.split('|'), u = +us > 0 ? +us : 1, v = await pendenteAv(chat), l = v?.legs?.[0];
  if (!l?.odd) return { text: 'Essa avaliação expirou. Mande o print de novo.', kb: { inline_keyboard: [VOLTA] } };
  const P = await precoJusto(l), date = l.tip ? new Date(Date.parse(l.tip) - 3 * 36e5).toISOString().slice(0, 10) : new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
  const bet = { u, odd: +l.odd, casa: l.casa ?? 'casa do print', at: new Date().toISOString() };
  const sel = `under_picks?date=eq.${date}&pid=eq.${l.pid}&mk=eq.${encodeURIComponent(l.mk)}&select=id,st,side,open_line,ctx`;
  let row = ((await sb(sel)) ?? []).find((r: any) => +r.open_line === +l.line && (r.side ?? 'u') === l.side);
  if (!row) {
    await sb('under_picks?on_conflict=date,pid,mk,st', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ date, gatilho: 'print', st: 'papel', pid: l.pid, name: l.name, team: l.team, opp: l.opp || null, game: l.game || null,
      tip_utc: l.tip, mk: l.mk, side: l.side, open_line: l.line, open_odd: l.odd, pk: P.pf, q: P.q, ev: P.pf != null ? P.pf * l.odd - 1 : null, stake: null, trava: null, ctx: { fonte: 'print', casa: bet.casa, bet }, line: l.line, odd: l.odd, pk_close: P.pf }) });
    row = ((await sb(sel)) ?? []).find((r: any) => +r.open_line === +l.line && (r.side ?? 'u') === l.side);
    if (!row) return { text: 'O bot já tem uma entrada desse jogador nesse mercado hoje com outra linha, então não consegui registrar essa. Anote à parte.', kb: { inline_keyboard: [VOLTA] } };
  } else await sb(`under_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ ctx: { ...(row.ctx ?? {}), bet } }) });
  await setCfg('UNDER_PEND_' + chat, JSON.stringify({ id: row.id, at: Date.now() }));
  if (v?.printId) await sb(`under_prints?id=eq.${v.printId}`, { method: 'PATCH', body: JSON.stringify({ pick_id: row.id }) }).catch(() => null);
  await setCfg('UNDER_AV_' + chat, 'null');
  const un = await unidade();
  return { text: `✅ <b>Aposta registrada</b>\n<blockquote>${l.side === 'u' ? '⬇️' : '⬆️'} <b>${esc(l.name)}</b> · ${SQN[l.mk] ?? l.mk} ${SIDE(l.side)} ${n1(+l.line)}\n💵 <code>@${n2(bet.odd)}</code> na ${esc(bet.casa)} · ${n1(u)}u = <b>${brl(u * un)}</b></blockquote>\nA correção sai sozinha depois do jogo e entra no /banca.`,
    kb: { inline_keyboard: [[BTN('↩️ Desfazer', `ud:${row.id}`), BTN('💼 Banca', '/banca')]] } };
}
// texto livre com lado e linha ("hart rebotes menos 8,5 @1,87") → avaliação
async function avaliarTexto(chat: number, text: string, origem = '', meta: any = {}): Promise<Out | null> {
  if (!sideLine(text) || !marketOf(text)) return null;
  const r = lerTexto(text, await jogadores());
  if (r.ambig?.length) return { text: `<b>Qual jogador?</b>`, kb: { inline_keyboard: [...r.ambig.map((p: any) => [BTN(`${p.name} (${p.team})`, `av:${p.id}|${text.replace(/\s+/g, ' ').slice(0, 40)}`)]), VOLTA] } };
  if (!r.legs.length) return null;
  return avaliar(chat, r.legs, r.odd, casaDe(text), origem, { fonte: 'texto', texto: text, ...meta });
}
// ---------- fila dos prints (OCR no GitHub Actions) ----------
async function printNovo(chat: number, msg: any): Promise<Out> {
  const cap = String(msg.caption ?? '');
  if (cap) { const o = await avaliarTexto(chat, cap, '(pela legenda)', { fonte: 'legenda', file: msg.photo ? msg.photo.at(-1).file_id : msg.document?.file_id }); if (o) return o; }
  const f = msg.photo ? msg.photo.at(-1).file_id : msg.document?.mime_type?.startsWith('image/') ? msg.document.file_id : null;
  if (!f) return { text: 'Mande o print como foto.', kb: { inline_keyboard: [VOLTA] } };
  await setCfg(`UNDER_PRINT_${msg.message_id}_${chat}`, JSON.stringify({ chat, file: f, cap, at: Date.now() }));
  return { text: `📸 <b>Print recebido.</b> Estou lendo a imagem; a análise (preço justo, EV, sequência e matchup) chega aqui em alguns minutos.\n\n<i>Com pressa? Digite a entrada: <code>hart rebotes menos 8,5 @1,87</code></i>` };
}
async function printFila() { return ((await sb("bot_config?key=like.UNDER_PRINT_*&select=key,value")) ?? []).map((r: any) => ({ id: r.key.slice(12), ...JSON.parse(r.value) })); }
async function printOcr(id: string, texts: string[]) {
  const row = (await sb(`bot_config?key=eq.UNDER_PRINT_${encodeURIComponent(id)}&select=value`))?.[0]; if (!row) return { ok: false, erro: 'não está na fila' };
  const it = JSON.parse(row.value), players = await jogadores();
  let best: any = { legs: [], odd: null }, tx = '';
  for (const t of texts) { const r = lerTexto(`${t}\n${it.cap ?? ''}`, players); if (r.legs.length > best.legs.length || (r.legs.length === best.legs.length && r.odd && !best.odd)) { best = r; tx = t; } }
  const casa = casaDe(texts.join(' ') + ' ' + (it.cap ?? ''));
  if (!best.legs.length) await logPrint({ chat: it.chat, file_id: it.file, origem: 'tesseract', casa, status: 'falhou', confianca: 0, texto_bruto: String(texts[0] ?? '').slice(0, 1000) });
  const o = best.legs.length ? await avaliar(it.chat, best.legs, best.odd, casa, '(lida do print)', { fonte: 'tesseract', file: it.file, texto: tx })
    : { text: `📸 Não consegui achar jogador, mercado e linha nesse print.${texts[0]?.trim() ? `\n\n<i>Li isto:</i>\n<code>${esc(texts[0].replace(/\s+\n/g, '\n').trim().slice(0, 400))}</code>` : ''}\n\nDigite a entrada que eu avalio: <code>hart rebotes menos 8,5 @1,87</code>`, kb: { inline_keyboard: [VOLTA] } };
  await TG('sendMessage', { chat_id: it.chat, text: o.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: o.kb });
  await sb(`bot_config?key=eq.UNDER_PRINT_${encodeURIComponent(id)}`, { method: 'DELETE' });
  return { ok: true, legs: best.legs.length, odd: best.odd, usado: tx.length };
}

async function route(text: string, chat = 0): Promise<Out> {
  if (text.startsWith('ap:')) return apostar(chat, text.slice(3));
  if (text.startsWith('ud:')) return desfazer(text.slice(3));
  if (text.startsWith('ac:')) return apostarCaca(chat, text.slice(3));
  if (text.startsWith('ab:')) return arbFeita(text.slice(3));
  if (text.startsWith('cl:')) return outraLinha(chat, text.slice(3));
  if (text.startsWith('al:')) return apostarLinha(chat, text.slice(3));
  if (text.startsWith('cd:')) return desfazerCaca(text.slice(3));
  if (text.startsWith('pa:')) return apostarAv(chat, text.slice(3));
  if (text.startsWith('av:')) { const [pid, ...r] = text.slice(3).split('|'); const t = r.join('|'), P = (await jogadores()).find(p => p.id === pid); const x = P && lerTexto(t, [P]); return x?.legs?.length ? avaliar(chat, x.legs, x.odd, casaDe(t)) : { text: 'Não consegui ler de novo. Digite com o nome completo.', kb: { inline_keyboard: [VOLTA] } }; }
  const [cmd0, ...args] = text.trim().split(/\s+/), cmd = cmd0.toLowerCase().replace(/@.*$/, '');
  // 21/12: métodos pausados (public/ativos.js): avisa em vez de mostrar lista velha
  if (pausado('under') && ['/hoje', '/tentativas', '/amanha', '/amanhã'].includes(cmd)) return { text: `${avisoPausa('under')}\n\nNão há lista nova. Seguem funcionando: 🛒 Caça-odd, 🔍 Avaliar entrada, 📈 Sequência, 💼 Banca e 🩺 Saúde. O placar até a pausa está em /placar.\n\n<i>Para religar, é só me pedir no Claude.</i>`, kb: MENU };
  if (pausado('arb') && ['/arb', '/arbitragem'].includes(cmd) && !args.length) return { text: `${avisoPausa('arb')}\n\nA calculadora continua: <code>/arb 300 1,80 2,57</code> (valor, odd da 99play, odd da Golazo).`, kb: MENU };
  if (cmd === '/hoje') return hoje();
  if (cmd === '/placar') return placar();
  if (cmd === '/banca') return banca(args[0]);
  if (cmd === '/saude') {
    let P: any = null; try { P = JSON.parse((await sb('bot_config?key=eq.SAUDE_PAINEL&select=value'))?.[0]?.value ?? 'null'); } catch { P = null; }
    if (!P) return { text: 'O painel de saúde ainda não rodou. Ele atualiza a cada 10 min.', kb: { inline_keyboard: [VOLTA] } };
    const t = `<b>🩺 SAÚDE DO BLACK HOUSE</b>\n<i>checado às ${hora(P.at)}</i>\n\n` + P.ck.map((c: any) => `${c.ok ? '🟢' : '🔴'} <b>${c.nome}</b>\n${c.msg}`).join('\n\n') + (P.pausados?.length ? `\n\n⏸️ <b>Pausados a seu pedido:</b> ${P.pausados.join(', ')}` : '');
    return { text: t.slice(0, 4090), kb: { inline_keyboard: [[BTN('🔄 Atualizar', '/saude'), BTN('🏠 Menu', '/menu')]] } };
  }
  if (cmd === '/unidade') { const v = parseFloat((args[0] ?? '').replace(',', '.')); if (!(v > 0)) return { text: `Unidade atual: <b>${brl(await unidade())}</b>. Para mudar: <code>/unidade 150</code>.`, kb: { inline_keyboard: [VOLTA] } }; await setCfg('UNDER_UNIDADE', String(v)); return { text: `✅ Unidade agora é <b>${brl(v)}</b>.`, kb: { inline_keyboard: [[BTN('💼 Banca', '/banca')], VOLTA] } }; }
  if (cmd === '/tentativas') return tentativas();
  if (cmd === '/caca' || cmd === '/caça') return caca();
  if (cmd === '/arb' || cmd === '/arbitragem') return arb(chat, args);
  if (text === 'arbv') { await setCfg('UNDER_PEND_' + chat, JSON.stringify({ tbl: 'arbv', at: Date.now() })); return { text: '🧮 Mande o valor total que você quer usar na arbitragem (ex.: <code>450</code>).', kb: { inline_keyboard: [[BTN('⚖️ Arbitragens', '/arb')]] } }; }
  if (cmd === '/amanha' || cmd === '/amanhã') return amanha();
  if (cmd === '/seq') return seq(args);
  if (cmd === '/gabarito') { const d = args[0]?.match(/^(\d{1,2})\/(\d{1,2})$/); const g = await gabaritoTxt(d ? `${new Date().getFullYear()}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : undefined); return { text: g.text, kb: { inline_keyboard: [[BTN('📊 Placar', '/placar'), BTN('📋 Hoje', '/hoje')], [BTN('🏠 Menu', '/menu')]] } }; }
  if (cmd === '/como' || cmd === '/ajuda' || cmd === '/help') return { text: COMO, kb: { inline_keyboard: [VOLTA] } };
  if (cmd === '/noticias') return { text: '📰 O gatilho de notícia (titular volta ou sai) está em teste nos 16 dias de dados. Ligo só depois de te mostrar os números.', kb: { inline_keyboard: [VOLTA] } };
  if (cmd === '/avaliar') return (await avaliarTexto(chat, args.join(' '))) ?? { text: AV_USO, kb: { inline_keyboard: [VOLTA] } };
  if (!cmd.startsWith('/')) { const o = (await oddAvaliacao(chat, text).catch(() => null)) ?? (await ajustarOdd(chat, text).catch(() => null)); if (o) return o; }
  if (!cmd.startsWith('/')) { const o = await avaliarTexto(chat, text).catch(e => { console.error('avaliar', e); return null; }); if (o) return o; }
  if (!cmd.startsWith('/') && text.trim().length > 2) return seq(text.trim().split(/\s+/));
  return { text: MENU_TXT, kb: MENU };
}

Deno.serve(guarda('under-bot', async req => {
  const url = new URL(req.url), c = await cfg();
  if (url.searchParams.has('print')) {
    if (!(await oidcOk(bearer(req), 'black-house-under')) && !autorizado(req, url, 'print', c.secret)) return new Response('não autorizado', { status: 401 });
    const op = url.searchParams.get('print');
    try {
      if (op === 'list') return Response.json((await printFila()).map((x: any) => ({ id: x.id, at: x.at })));
      if (op === 'img') {
        const it = (await printFila()).find((x: any) => x.id === url.searchParams.get('id')); if (!it) return new Response('não está na fila', { status: 404 });
        const f = await TG('getFile', { file_id: it.file }); if (!f?.result?.file_path) return new Response('arquivo sumiu', { status: 410 });
        return new Response((await fetch(`https://api.telegram.org/file/bot${c.token}/${f.result.file_path}`)).body, { headers: { 'Content-Type': 'application/octet-stream' } });
      }
      if (op === 'ocr' && req.method === 'POST') { const b = await req.json(); return Response.json(await printOcr(String(b.id), Array.isArray(b.texts) ? b.texts.map(String) : [String(b.text ?? '')])); }
    } catch (e) { console.error('print', e); return Response.json({ ok: false, erro: String(e) }, { status: 500 }); }
    return new Response('?', { status: 400 });
  }
  if (req.method === 'GET') {
    if (autorizado(req, url, 'setup', c.secret)) {
      const fn = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/under-bot';
      const a = await TG('setWebhook', { url: fn, secret_token: c.secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
      const b = await TG('setMyCommands', { commands: [{ command: 'hoje', description: 'Entradas e papel do dia' }, { command: 'amanha', description: 'Jogos das próximas 48 h com mercado aberto' }, { command: 'tentativas', description: 'Quentes pro under nas tentativas' }, { command: 'seq', description: 'Sequência do under: nome mercado linha' }, { command: 'caca', description: 'Caça-odd: under pelo preço justo, odd mínima para as suas casas' }, { command: 'arb', description: 'Arbitragem 99play × Golazo: lucro garantido' }, { command: 'avaliar', description: 'Diz se uma entrada tem valor (ou mande o print)' }, { command: 'saude', description: 'Saúde do sistema: coleta, fontes, créditos, erros' }, { command: 'banca', description: 'Minhas apostas, lucro em R$ e calendário' }, { command: 'gabarito', description: 'Resultado das entradas, uma a uma' }, { command: 'placar', description: 'Acumulado com ROI e CLV' }, { command: 'como', description: 'Como o bot decide' }] });
      const me = await TG('getMe', {});
      return Response.json({ webhook: a.ok, comandos: b.ok, bot: me.result?.username ?? null, erro: a.ok ? null : a.description });
    }
    return new Response('ok');
  }
  if (req.method === 'POST' && url.searchParams.has('record')) {
    if (!(await oidcOk(bearer(req), 'black-house-under')) && !autorizado(req, url, 'record', c.secret)) return new Response('não autorizado', { status: 401 });
    try { return Response.json(await record(await req.json())); } catch (e) { console.error('record', e); await registraErro('under-bot', e); return Response.json({ ok: false, erro: String(e) }, { status: 500 }); }
  }
  if (!safeEq(req.headers.get('x-telegram-bot-api-secret-token'), c.secret)) return new Response('ok');
  const up = await req.json().catch(() => null); if (!up) return new Response('ok');
  const msg = up.message, cb = up.callback_query, chat = msg?.chat?.id ?? cb?.message?.chat?.id;
  if (chat == null) return new Response('ok');
  try {
    if (!c.allowed.includes(String(chat))) {
      if (msg && msg.chat.type === 'private') await TG('sendMessage', { chat_id: chat, text: 'Bot em teste privado.' });
      if (cb) await TG('answerCallbackQuery', { callback_query_id: cb.id });
      return new Response('ok');
    }
    if (!cb && (msg?.photo || msg?.document?.mime_type?.startsWith('image/'))) { const o = await printNovo(chat, msg); await TG('sendMessage', { chat_id: chat, text: o.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: o.kb }); return new Response('ok'); }
    const text = cb ? String(cb.data ?? '') : String(msg?.text ?? '');
    if (cb) await TG('answerCallbackQuery', { callback_query_id: cb.id });
    if (!text) return new Response('ok');
    const o = await route(text, chat);
    await TG('sendMessage', { chat_id: chat, text: o.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: o.kb });
  } catch (e) {
    console.error('under-bot', e); await registraErro('under-bot', e);
    await TG('sendMessage', { chat_id: chat, text: 'Deu erro aqui. Tente de novo em instantes.' });
  }
  return new Response('ok');
}));
