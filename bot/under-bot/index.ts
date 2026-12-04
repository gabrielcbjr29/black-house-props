// Black House Under (04/12, pedido do dono): bot separado do principal, só under, em TESTE (sem dinheiro).
// Fase 1: /hoje (gatilho de preço: under da 99play × Kalshi na mesma linha), /seq, /placar, /como. Sem alertas ainda.
// Lê public/data/under.json (scripts/under.mjs, passo do job coletar), seq.json e radar.json no GitHub Pages.
//
// Configuração em public.bot_config (nunca no repositório, que é público):
//   UNDER_BOT_TOKEN       token do @BotFather
//   UNDER_WEBHOOK_SECRET  protege o webhook (cabeçalho do Telegram) e a instalação (?setup=1 com x-bh-key)
//   UNDER_ALLOWED         IDs liberados, separados por vírgula (opcional; padrão = o 1º de ALLOWED_CHATS, o dono)
import { autorizado, safeEq } from '../_shared/auth.ts';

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
const NOME: Record<string, string> = { PTS: 'Pontos', REB: 'Rebotes', AST: 'Assistências', '3PM': 'Bolas de 3' };
const BTN = (t: string, d: string) => ({ text: t, callback_data: d });
const MENU = { inline_keyboard: [[BTN('📋 Hoje', '/hoje'), BTN('📊 Placar', '/placar')], [BTN('📈 Sequência', '/seq'), BTN('ℹ️ Como funciona', '/como')]] };
const VOLTA = [BTN('📋 Hoje', '/hoje'), BTN('🏠 Menu', '/menu')];
type Out = { text: string; kb?: unknown };

function card(x: any): string {
  const tag = x.st === 'entrar' ? `🟢 <b>ENTRAR · ${n2(x.stake).replace(',00', '')}u</b>` : x.st === 'mira' ? `🟡 <b>NA MIRA</b> · falta ${Math.floor(x.min / 60)}h${String(x.min % 60).padStart(2, '0')} para o jogo` : `⚪ <b>PAPEL</b>${x.trava ? ' · ' + esc(x.trava) : ' · EV abaixo de 7%'}`;
  const c = x.ctx, lin = [`${tag}`, `<b>${esc(x.n)}</b> (${x.t} × ${x.o}) · ${hora(x.tip)}`, `${NOME[x.mk] ?? x.mk} · <b>menos de ${n1(x.l)}</b> @ <b>${n2(x.odd)}</b>`,
    `Kalshi ${pc(x.pk)} · 99play ${x.q != null ? pc(x.q) : '—'} · EV <b>${pc(x.ev, true)}</b>`];
  if (c) {
    lin.push(`📈 Under em ${c.l10[0]}/${c.l10[1]} (últimos 5: ${c.l5[0]}/${c.l5[1]}) · média ${n1(c.med)} · ${n1(c.mn)} min${c.vs ? ` · contra o ${x.o}: ${c.vs[0]}/${c.vs[1]}` : ''}`);
    lin.push(`<code>${c.sq.map((v: number) => (v < x.l ? '✅' : '❌') + v).join(' ')}</code>`);
  }
  if (x.dv) lin.push(`🧱 Defesa do ${x.o}: ${x.dv.r}ª de ${x.dv.of} contra ${esc(x.dv.ps)} em ${esc(x.dv.k)}`);
  return lin.join('\n');
}

async function hoje(): Promise<Out> {
  const U = await load('under.json');
  if (!U?.list) return { text: 'Ainda não tenho a lista de hoje. Ela sai na próxima coleta (a cada hora).', kb: { inline_keyboard: [VOLTA] } };
  const gen = hora(U.gen), d = U.date.split('-').reverse().slice(0, 2).join('/');
  let t = `<b>🔻 BLACK HOUSE UNDER · ${d}</b>\n<i>teste no papel · atualizado às ${gen}</i>\n\n`;
  if (!U.kalshi) t += '⚠️ A Kalshi está sem preço agora (fora do ar ou desatualizada). Sem ela não há gatilho de preço.\n\n';
  const ent = U.list.filter((x: any) => x.st === 'entrar'), mira = U.list.filter((x: any) => x.st === 'mira'), pap = U.list.filter((x: any) => x.st === 'papel');
  t += `🟢 Entrar: <b>${ent.length}</b> · 🟡 Na mira: <b>${mira.length}</b> · ⚪ Papel: <b>${pap.length}</b>\n<i>${U.list.length} unders da 99play com preço da Kalshi na mesma linha</i>\n`;
  for (const x of [...ent, ...mira]) t += '\n' + card(x) + '\n';
  if (!ent.length && !mira.length) t += '\nNenhum under passa na regra agora (EV de 7% ou mais pela Kalshi). Disciplina: sem gatilho, sem entrada.\n';
  if (pap.length) {
    t += `\n<b>⚪ No papel</b> <i>(gravo para medir, não é entrada)</i>\n`;
    for (const x of pap.slice(0, 8)) t += `• ${esc(x.n)} · ${NOME[x.mk] ?? x.mk} −${n1(x.l)} @ ${n2(x.odd)} · EV ${pc(x.ev, true)}${x.trava ? ` · <i>${esc(x.trava)}</i>` : ''}\n`;
    if (pap.length > 8) t += `<i>… e mais ${pap.length - 8}</i>\n`;
  }
  t += '\n<i>Notícia (titular volta ou sai): em teste nos dados antes de virar gatilho.</i>';
  return { text: t.slice(0, 4090), kb: { inline_keyboard: [[BTN('🔄 Atualizar', '/hoje'), BTN('📊 Placar', '/placar')], [BTN('🏠 Menu', '/menu')]] } };
}

async function placar(): Promise<Out> {
  const R = await load('radar.json', 600_000);
  const k = (R?.carteira ?? []).filter((x: any) => x.tr === 'k' && x.side === 'u' && x.ev >= .07);
  const res = (a: any[]) => { const s = a.filter(x => x.status === 'green' || x.status === 'red'), g = s.filter(x => x.status === 'green').length, l = s.reduce((t, x) => t + (x.lucro1 ?? (x.status === 'green' ? x.odd - 1 : -1)), 0), cl = s.filter(x => x.clv != null);
    return { n: a.length, s: s.length, g, r: s.length - g, l, roi: s.length ? l / s.length : null, clv: cl.length ? cl.reduce((t, x) => t + x.clv, 0) / cl.length : null }; };
  const linha = (nm: string, o: any) => `<b>${nm}</b>: ${o.s} liquidadas · ${o.g}✅ ${o.r}❌ · ${un(o.l)}${o.roi != null ? ` · ROI ${pc(o.roi, true)}` : ''}${o.clv != null ? ` · CLV ${pc(o.clv, true)}` : ''}`;
  const d7 = new Date(Date.now() - 7 * 864e5 - 3 * 36e5).toISOString().slice(0, 10);
  let t = `<b>📊 PLACAR · GATILHO DE PREÇO</b>\n<i>under da 99play com EV de 7%+ pela Kalshi, 1u por entrada</i>\n\n`;
  if (!k.length) t += 'Ainda sem entradas medidas.\n';
  else t += linha('Desde 21/11', res(k)) + '\n' + linha('Últimos 7 dias', res(k.filter((x: any) => x.date >= d7))) + '\n';
  t += `\n<i>Esses números são do Radar, que já faz essa mesma conta desde 21/11. O papel próprio deste bot (preço e notícia separados) começa quando os alertas forem ligados. Amostra pequena: com menos de ~30 entradas o resultado ainda é sorte; o CLV pesa mais que green/red.</i>`;
  return { text: t, kb: { inline_keyboard: [VOLTA] } };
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

const COMO = `<b>ℹ️ COMO O BLACK HOUSE UNDER DECIDE</b>\n\n<b>Só duas coisas mandam entrar:</b>\n1. <b>Preço</b> · o under da 99play paga 7% ou mais acima da chance da Kalshi na mesma linha, até 2h30 antes do jogo.\n2. <b>Notícia</b> · titular volta ou sai e a linha ainda não ajustou. <i>Em teste nos dados; ainda não gera entrada.</i>\n\n<b>Só explicam ou barram:</b> sequência, minutos e matchup. Barram a entrada: under em 3/10 ou menos, minutos subindo, jogador em dúvida, EV acima de 30% (linha suspeita).\n\n🟢 <b>Entrar</b> · stake pelo Kelly ¼ (banca 100u, teto 2u)\n🟡 <b>Na mira</b> · EV bom, mas ainda cedo para a Kalshi\n⚪ <b>Papel</b> · gravo e meço, não entro\n\n<i>Tudo em teste, sem dinheiro. Quem confirma aposta é sempre você.</i>`;
const MENU_TXT = `<b>🔻 BLACK HOUSE UNDER</b>\nBot de teste, só under. Preço da 99play contra a Kalshi, com sequência e minutos de contexto.\n\n/hoje · entradas e papel do dia\n/seq nome mercado linha · sequência do under\n/placar · resultado do gatilho de preço\n/como · as regras`;

async function route(text: string): Promise<Out> {
  const [cmd0, ...args] = text.trim().split(/\s+/), cmd = cmd0.toLowerCase().replace(/@.*$/, '');
  if (cmd === '/hoje') return hoje();
  if (cmd === '/placar') return placar();
  if (cmd === '/seq') return seq(args);
  if (cmd === '/como' || cmd === '/ajuda' || cmd === '/help') return { text: COMO, kb: { inline_keyboard: [VOLTA] } };
  if (cmd === '/noticias') return { text: '📰 O gatilho de notícia (titular volta ou sai) está em teste nos 16 dias de dados. Ligo só depois de te mostrar os números.', kb: { inline_keyboard: [VOLTA] } };
  if (!cmd.startsWith('/') && text.trim().length > 2) return seq(text.trim().split(/\s+/));
  return { text: MENU_TXT, kb: MENU };
}

Deno.serve(async req => {
  const url = new URL(req.url), c = await cfg();
  if (req.method === 'GET') {
    if (autorizado(req, url, 'setup', c.secret)) {
      const fn = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/under-bot';
      const a = await TG('setWebhook', { url: fn, secret_token: c.secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
      const b = await TG('setMyCommands', { commands: [{ command: 'hoje', description: 'Entradas e papel do dia' }, { command: 'seq', description: 'Sequência do under: nome mercado linha' }, { command: 'placar', description: 'Resultado do gatilho de preço' }, { command: 'como', description: 'Como o bot decide' }] });
      const me = await TG('getMe', {});
      return Response.json({ webhook: a.ok, comandos: b.ok, bot: me.result?.username ?? null, erro: a.ok ? null : a.description });
    }
    return new Response('ok');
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
    const o = await route(text);
    await TG('sendMessage', { chat_id: chat, text: o.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: o.kb });
  } catch (e) {
    console.error('under-bot', e);
    await TG('sendMessage', { chat_id: chat, text: 'Deu erro aqui. Tente de novo em instantes.' });
  }
  return new Response('ok');
});
