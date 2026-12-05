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
import { autorizado, safeEq, oidcOk, bearer } from '../_shared/auth.ts';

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
const NOME: Record<string, string> = { PTS: 'Pontos', REB: 'Rebotes', AST: 'Assistências', '3PM': 'Bolas de 3', PRA: 'Pts+Reb+Ast', PR: 'Pts+Reb', PA: 'Pts+Ast', RA: 'Reb+Ast', FTA: 'Lances livres tentados', '3PA': 'Tentativas de 3', '2PA': 'Tentativas de 2' };
const BTN = (t: string, d: string) => ({ text: t, callback_data: d });
const MENU = { inline_keyboard: [[BTN('📋 Hoje', '/hoje'), BTN('🏹 Tentativas', '/tentativas'), BTN('📅 Amanhã', '/amanha')], [BTN('💼 Minha banca', '/banca'), BTN('✅ Gabarito', '/gabarito'), BTN('📊 Placar', '/placar')], [BTN('📈 Sequência', '/seq'), BTN('ℹ️ Como funciona', '/como')]] };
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
  if (c?.sq?.length) {
    L.push(``, `📈 L5 <b>${c.l5[0]}/${c.l5[1]}</b> · L10 <b>${c.l10[0]}/${c.l10[1]}</b>${c.vs ? ` · vs ${x.o} <b>${c.vs[0]}/${c.vs[1]}</b>` : ''}`);
    L.push(`${dots(c.sq, x.l)}`);
    L.push(`🔢 <code>${c.sq.join('-')}</code>  <i>média ${n1(c.med)} · ${n1(c.mn)} min</i>`);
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
  const have: any[] = await sb(`under_picks?date=eq.${U.date}&select=id,pid,mk,st,status,tip_utc,line,odd`) ?? [];
  const K = (x: any) => `${x.pid}|${x.mk}|${x.st}`, byKey = new Map(have.map(h => [K(h), h]));
  const novas: any[] = [], seen = new Set<string>(); let atual = 0, fech = 0;
  for (const x of [...U.list, ...(U.tent ?? [])]) {
    if (x.st !== 'entrar' && x.st !== 'papel') continue;
    if (!(Date.parse(x.tip) > now + 5 * 6e4)) continue; // jogo começando: vale a última leitura
    const k = `${x.pid}|${x.mk}|${x.st}`; seen.add(k);
    const h = byKey.get(k);
    if (h) { if (+h.line !== +x.l || +h.odd !== +x.odd) { await sb(`under_picks?id=eq.${h.id}`, { method: 'PATCH', body: JSON.stringify({ line: x.l, odd: x.odd, pk_close: x.pf ?? x.pk, updated_at: iso }) }); atual++; } continue; }
    novas.push({ date: U.date, gatilho: x.gatilho ?? 'preco', st: x.st, pid: x.pid, name: x.n, team: x.t, opp: x.o, game: x.g, tip_utc: x.tip, mk: x.mk, side: 'u',
      open_line: x.l, open_odd: x.odd, pk: x.pf ?? x.pk, q: x.q ?? null, ev: x.ev, stake: x.stake || null, trava: x.trava ?? null, ctx: { ...(x.ctx ?? {}), fonte: x.fonte ?? 'Kalshi', kalshi: x.pk ?? null, eua: x.pe ?? null, casas: x.ne ?? null, ...(x.nota != null ? { nota: x.nota, fat: x.fat, q99: x.q } : {}) },
      line: x.l, odd: x.odd, pk_close: x.pf ?? x.pk, updated_at: iso });
  }
  if (novas.length) await sb('under_picks?on_conflict=date,pid,mk,st', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify(novas) });
  // fechamento das gravadas que saíram da lista (EV caiu, Kalshi sumiu…): segue a linha da 99play até o jogo
  for (const h of have) {
    if (seen.has(K(h)) || h.status !== 'aberta' || !(Date.parse(h.tip_utc) > now + 5 * 6e4)) continue;
    const v = U.l9?.[`${h.pid}|${h.mk}`]; if (!v || (+h.line === +v[0] && +h.odd === +v[1])) continue;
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
      return `<blockquote>🔥 <b>${esc(x.n)}</b>  <i>${x.t} × ${x.o} · ${hora(x.tip)}</i>\n⬇️ ${NOME[x.mk] ?? x.mk} <b>menos de ${n1(x.l)}</b> · 💵 <code>@${n2(x.odd)}</code>${x.og ? ` · Golazo <code>@${n2(x.og)}</code>` : ''}\n${evTag(x.ev)} EV <b>${pc(x.ev, true)}</b> · ⚖️ peso <b>${n1(x.nota)}</b>${x.oml ? ` · 🎯 mín. ${n2(x.oml)}` : ''}\n📈 L5 <b>${Math.round(f.seq5 * 5)}/5</b> · L10 <b>${Math.round(f.seq10 * 10)}/10</b>${f.vs ? ` · vs ${x.o} <b>${f.vs[0]}/${f.vs[1]}</b>` : ''}${x.ctx?.sq ? `\n${dots(x.ctx.sq, x.l)}` : ''}\n🧩 <i>${f.def ? `defesa ${f.def[0]}ª/${f.def[1]}` : ''}${f.colega ? ` · sem ${esc(f.colega.nome)}${f.colega.ganho > 0 ? ' ⚠️ rende mais' : ''}` : ''} · ${f.min?.[0]} min prev. × ${f.min?.[1]}</i></blockquote>`; };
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
  const open: any[] = await sb('under_picks?status=eq.aberta&select=id,date,pid,team,mk,open_line,open_odd,stake') ?? [];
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
    if (a && a[0] > 0) { result = VAL[r.mk]?.(a) ?? null; if (result != null) status = result === L ? 'void' : result < L ? 'green' : 'red'; }
    const profit = status === 'green' ? r2(O - 1) : status === 'red' ? -1 : 0;
    const profit_k = S ? (status === 'green' ? r2(S * (O - 1)) : status === 'red' ? -S : 0) : null;
    await sb(`under_picks?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ status, result, profit, profit_k, settled_at: new Date().toISOString() }) }); n++;
  }
  return n;
}
const clvOf = (x: any) => +x.line === +x.open_line && +x.odd > 1 ? +x.open_odd / +x.odd - 1 : null;
function resumo(a: any[]) {
  const s = a.filter(x => x.status === 'green' || x.status === 'red'), g = s.filter(x => x.status === 'green').length;
  const l = s.reduce((t, x) => t + +x.profit, 0), lk = s.reduce((t, x) => t + (+x.profit_k || 0), 0), st = s.reduce((t, x) => t + (+x.stake || 0), 0);
  const c = a.map(clvOf).filter((v): v is number => v != null);
  return { n: a.length, s: s.length, g, r: s.length - g, ab: a.filter(x => x.status === 'aberta').length, l, roi: s.length ? l / s.length : null, lk, roik: st ? lk / st : null, clv: c.length ? c.reduce((t, v) => t + v, 0) / c.length : null, nc: c.length };
}
const linhaR = (o: any, k = false) => `${o.s} corrigidas${o.ab ? ` (+${o.ab} abertas)` : ''} · ${o.g}✅ ${o.r}❌ · <b>${un(o.l)}</b>${o.roi != null ? ` · ROI ${pc(o.roi, true)}` : ''}${k && o.roik != null ? `\n   No Kelly: ${un(o.lk)} · ROI ${pc(o.roik, true)}` : ''}${o.clv != null ? `\n   CLV ${pc(o.clv, true)} <i>(${o.nc} com a mesma linha no fechamento)</i>` : ''}`;
const dm = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7);
const ICO: Record<string, string> = { green: '✅', red: '❌', void: '↩️', aberta: '⏳' };

async function placar(): Promise<Out> {
  let P: any[] = [];
  try { P = await sb('under_picks?select=date,st,gatilho,status,profit,profit_k,stake,line,odd,open_line,open_odd&order=date') ?? []; } catch { return { text: 'Não consegui ler o placar agora.', kb: { inline_keyboard: [VOLTA] } }; }
  const d7 = new Date(Date.now() - 7 * 864e5 - 3 * 36e5).toISOString().slice(0, 10);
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
  const P: any[] = await sb(`under_picks?date=eq.${date}&select=*&order=st,ev.desc`) ?? [];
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
  if (parado > 5) t += `⚠️ Sem jogar há ${parado} dias.\n`;
  t += '\n' + g10.map((g: any[]) => `${v(g) < linha! ? '✅' : '❌'} ${g[0].slice(8, 10)}/${g[0].slice(5, 7)} ${g[2] ? 'vs' : '@'} ${g[1]} · <b>${v(g)}</b> · ${g[3]} min`).join('\n');
  if (hj) t += `\n\n${card(hj)}`;
  const mks = ['PTS', 'REB', 'AST', '3PM', 'PRA'].filter(m => m !== mk);
  return { text: t, kb: { inline_keyboard: [mks.map(m => BTN(SQN[m].split(' ')[0], `/seq ${pid} ${m}`)), [BTN(`−1 (${n1(linha - 1)})`, `/seq ${pid} ${mk} ${linha - 1}`), BTN(`+1 (${n1(linha + 1)})`, `/seq ${pid} ${mk} ${linha + 1}`)], VOLTA] } };
}

const COMO = `<b>ℹ️ COMO O BLACK HOUSE UNDER DECIDE</b>\n\n<b>Só duas coisas mandam entrar:</b>\n1. <b>Preço</b> · o under da 99play paga 7% ou mais acima da chance justa na mesma linha (média sem margem de FanDuel, DraftKings, Pinnacle e Novig; sem elas, a Kalshi), com odd de 1,60 ou mais, até 2h30 antes do jogo.\n🏹 <b>Tentativas</b> (lances livres tentados, tentativas de 3 e de 2) · sem casa sharp, a chance sai da 99play sem margem ajustada pelo <b>peso</b>: sequência, contra o adversário, defesa, colega fora e minutos. Mesma régua de EV 7%; as de peso 7,5+ vão para o papel.\n2. <b>Notícia</b> · titular volta ou sai e a linha ainda não ajustou. <i>Em teste nos dados; ainda não gera entrada.</i>\n\n<b>Só explicam ou barram:</b> sequência, minutos e matchup. Barram a entrada: odd abaixo de 1,60, under em 3/10 ou menos, minutos subindo, jogador em dúvida, EV acima de 30% (linha suspeita).\n\n🟢 <b>Entrar</b> · stake pelo Kelly ¼ (banca 100u, teto 2u)\n🟡 <b>Na mira</b> · EV bom, mas ainda cedo para a Kalshi\n⚪ <b>Papel</b> · gravo e meço, não entro\n\n<b>Gabarito:</b> toda entrada e todo papel ficam gravados na odd do momento, o fechamento é acompanhado até o jogo (CLV) e a correção sai sozinha pelo boxscore.\n\n<i>Tudo em teste, sem dinheiro. Quem confirma aposta é sempre você.</i>`;
const MENU_TXT = `<b>🔻 BLACK HOUSE UNDER</b>\nBot de teste, só under. Odd da 99play contra o preço justo das casas dos EUA (FanDuel, DraftKings, Pinnacle, Novig) e da Kalshi, com sequência e minutos de contexto.\n\n/hoje · entradas e papel do dia\n/amanha · jogos das próximas 48 h com mercado aberto\n/tentativas · quentes pro under nos lances livres e tentativas\n/seq nome mercado linha · sequência do under\n/banca · suas apostas, lucro em R$ e calendário do mês\n/unidade 150 · muda o valor da unidade (padrão R$ 100)\n/gabarito · resultado de ontem, entrada por entrada\n/placar · acumulado com ROI e CLV\n/como · as regras\n\n🔔 <b>Avisos:</b> toda entrada nova (EV 7%+) chega na hora; os 🔥 quentes das tentativas chegam a cada coleta, mesmo sem EV; o gabarito chega quando os jogos do dia acabam.`;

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
  const comecou = Date.parse(row.tip_utc) < Date.now();
  return { text: `✅ <b>Aposta registrada</b>\n<blockquote>⬇️ <b>${esc(row.name)}</b> · ${NOME[row.mk] ?? row.mk} menos de ${n1(+row.open_line)}\n💵 <code>@${n2(bet.odd)}</code> na 99play · ${n1(bet.u)}u = <b>${brl(bet.u * un)}</b></blockquote>${comecou ? '\n⚠️ <i>O jogo já começou.</i>' : ''}\nPegou outra odd ou outra casa? Responda só com a odd, ex.: <code>1,92</code> ou <code>1,95 golazo</code>.`,
    kb: { inline_keyboard: [[BTN('↩️ Desfazer', `ud:${row.id}`), BTN('💼 Banca', '/banca')]] } };
}
async function ajustarOdd(chat: number, text: string): Promise<Out | null> {
  const m = text.trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)(?:\s+(.+))?$/); if (!m) return null;
  const odd = parseFloat(m[1].replace(',', '.')); if (!(odd >= 1.01 && odd <= 20)) return null;
  const pend = JSON.parse((await sb(`bot_config?key=eq.UNDER_PEND_${chat}&select=value`).catch(() => null))?.[0]?.value ?? 'null');
  if (!pend || Date.now() - pend.at > 6 * 36e5) return null;
  const row = (await sb(`under_picks?id=eq.${pend.id}&select=id,name,mk,open_line,ctx`))?.[0]; if (!row?.ctx?.bet) return null;
  const casa = m[2] ? m[2].replace(/\b\w/g, c => c.toUpperCase()).slice(0, 20) : row.ctx.bet.casa;
  await sb(`under_picks?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ ctx: { ...row.ctx, bet: { ...row.ctx.bet, odd, casa } } }) });
  const un = await unidade();
  return { text: `✏️ Odd ajustada: <b>${esc(row.name)}</b> · menos de ${n1(+row.open_line)} ${NOME[row.mk] ?? row.mk} <code>@${n2(odd)}</code> na <b>${esc(casa)}</b> · ${n1(row.ctx.bet.u)}u = ${brl(row.ctx.bet.u * un)}`, kb: { inline_keyboard: [[BTN('↩️ Desfazer', `ud:${row.id}`), BTN('💼 Banca', '/banca')]] } };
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
  const grp: Record<string, any[]> = {}; for (const r of S) (grp[r.gatilho === 'peso' ? '🏹 Tentativas (peso)' : '💎 Preço'] ??= []).push(r);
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

async function route(text: string, chat = 0): Promise<Out> {
  if (text.startsWith('ap:')) return apostar(chat, text.slice(3));
  if (text.startsWith('ud:')) return desfazer(text.slice(3));
  const [cmd0, ...args] = text.trim().split(/\s+/), cmd = cmd0.toLowerCase().replace(/@.*$/, '');
  if (cmd === '/hoje') return hoje();
  if (cmd === '/placar') return placar();
  if (cmd === '/banca') return banca(args[0]);
  if (cmd === '/unidade') { const v = parseFloat((args[0] ?? '').replace(',', '.')); if (!(v > 0)) return { text: `Unidade atual: <b>${brl(await unidade())}</b>. Para mudar: <code>/unidade 150</code>.`, kb: { inline_keyboard: [VOLTA] } }; await setCfg('UNDER_UNIDADE', String(v)); return { text: `✅ Unidade agora é <b>${brl(v)}</b>.`, kb: { inline_keyboard: [[BTN('💼 Banca', '/banca')], VOLTA] } }; }
  if (cmd === '/tentativas') return tentativas();
  if (cmd === '/amanha' || cmd === '/amanhã') return amanha();
  if (cmd === '/seq') return seq(args);
  if (cmd === '/gabarito') { const d = args[0]?.match(/^(\d{1,2})\/(\d{1,2})$/); const g = await gabaritoTxt(d ? `${new Date().getFullYear()}-${d[2].padStart(2, '0')}-${d[1].padStart(2, '0')}` : undefined); return { text: g.text, kb: { inline_keyboard: [[BTN('📊 Placar', '/placar'), BTN('📋 Hoje', '/hoje')], [BTN('🏠 Menu', '/menu')]] } }; }
  if (cmd === '/como' || cmd === '/ajuda' || cmd === '/help') return { text: COMO, kb: { inline_keyboard: [VOLTA] } };
  if (cmd === '/noticias') return { text: '📰 O gatilho de notícia (titular volta ou sai) está em teste nos 16 dias de dados. Ligo só depois de te mostrar os números.', kb: { inline_keyboard: [VOLTA] } };
  if (!cmd.startsWith('/')) { const o = await ajustarOdd(chat, text).catch(() => null); if (o) return o; }
  if (!cmd.startsWith('/') && text.trim().length > 2) return seq(text.trim().split(/\s+/));
  return { text: MENU_TXT, kb: MENU };
}

Deno.serve(async req => {
  const url = new URL(req.url), c = await cfg();
  if (req.method === 'GET') {
    if (autorizado(req, url, 'setup', c.secret)) {
      const fn = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/under-bot';
      const a = await TG('setWebhook', { url: fn, secret_token: c.secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
      const b = await TG('setMyCommands', { commands: [{ command: 'hoje', description: 'Entradas e papel do dia' }, { command: 'amanha', description: 'Jogos das próximas 48 h com mercado aberto' }, { command: 'tentativas', description: 'Quentes pro under nas tentativas' }, { command: 'seq', description: 'Sequência do under: nome mercado linha' }, { command: 'banca', description: 'Minhas apostas, lucro em R$ e calendário' }, { command: 'gabarito', description: 'Resultado das entradas, uma a uma' }, { command: 'placar', description: 'Acumulado com ROI e CLV' }, { command: 'como', description: 'Como o bot decide' }] });
      const me = await TG('getMe', {});
      return Response.json({ webhook: a.ok, comandos: b.ok, bot: me.result?.username ?? null, erro: a.ok ? null : a.description });
    }
    return new Response('ok');
  }
  if (req.method === 'POST' && url.searchParams.has('record')) {
    if (!(await oidcOk(bearer(req), 'black-house-under')) && !autorizado(req, url, 'record', c.secret)) return new Response('não autorizado', { status: 401 });
    try { return Response.json(await record(await req.json())); } catch (e) { console.error('record', e); return Response.json({ ok: false, erro: String(e) }, { status: 500 }); }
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
    const text = cb ? String(cb.data ?? '') : String(msg?.text ?? '');
    if (cb) await TG('answerCallbackQuery', { callback_query_id: cb.id });
    if (!text) return new Response('ok');
    const o = await route(text, chat);
    await TG('sendMessage', { chat_id: chat, text: o.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: o.kb });
  } catch (e) {
    console.error('under-bot', e);
    await TG('sendMessage', { chat_id: chat, text: 'Deu erro aqui. Tente de novo em instantes.' });
  }
  return new Response('ok');
});
