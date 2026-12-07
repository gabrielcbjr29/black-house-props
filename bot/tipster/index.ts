// Bot do tipster (06/12, pedido do dono: "vamos fazer tudo nesse bot, cada canal bem separado e organizado dentro do bot").
// Os canais que o dono toca (ODD Altas FREE e Faixa na NBA, ODD VIP no futebol) ficam na tabela canais com
// cfg.entrega = 'bot': nada é postado sozinho. O dono pede a rodada do canal e recebe no privado, na ordem do horário
// sugerido, cada entrada pronta (card + legenda do canal) para programar no Telegram. Quem manda as entradas é a função
// canal (?rodada=1), com este mesmo bot; o bilhete pronto da 99play troca a legenda do card (script bilhete99.user.js).
// Configuração em public.bot_config (nunca no repositório, que é público):
//   TIP_BOT_TOKEN        token do @BotFather
//   TIP_WEBHOOK_SECRET   protege o webhook (cabeçalho do Telegram) e a instalação (?setup=1 com x-bh-key)
//   TIP_ALLOWED          IDs liberados, separados por vírgula (opcional; padrão = o 1º de ALLOWED_CHATS, o dono)
import { autorizado, safeEq } from '../_shared/auth.ts';
import { guarda, registraErro } from '../_shared/guarda.ts';

const FN = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/';
const esc = (t: unknown) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n2 = (x: number) => (+x).toFixed(2).replace('.', ',');
const n1 = (x: number) => String(x).replace('.', ',');
const uu = (x: number) => (x >= 0 ? '+' : '') + x.toFixed(2).replace('.', ',') + 'u';
const etDate = (plus = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + plus * 864e5));
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const MKS: Record<string, string> = { PTS: 'pontos', REB: 'rebotes', AST: 'assist.', '3PM': 'de 3 conv.', PRA: 'PRA', PR: 'pts+reb', PA: 'pts+ast', RA: 'reb+ast', FGM: 'arr. conv.', FGA: 'arr. tentados', '2PM': 'de 2 conv.', '2PA': 'de 2 tentados', '3PA': 'de 3 tentadas', FTM: 'LL conv.', FTA: 'LL tentados', STL: 'roubos', BLK: 'tocos', SB: 'roub+tocos', TOV: 'erros', PF: 'faltas' };
const FUTMK: Record<string, string> = { GOLS: 'gols', GOLS1T: 'gols no 1º tempo', BTTS: 'ambas marcam', BTTS1T: 'ambas marcam no 1º tempo' };
const mkTxt = (l: any) => !l ? '' : /^BTTS/.test(l.mk) ? `${FUTMK[l.mk]} ${l.side === 'u' ? 'não' : 'sim'}` : `${MKS[l.mk] ?? FUTMK[l.mk] ?? l.mk} ${l.side === 'o' ? 'mais' : 'menos'} ${n1(+l.line)}`;

async function sb(path: string, init: RequestInit = {}) {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key!, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error('banco ' + r.status + ' ' + (await r.text()).slice(0, 160));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
let CFG: Record<string, string> | null = null, CFG_AT = 0;
async function cfgAll() {
  if (!CFG || Date.now() - CFG_AT > 30_000) { CFG = Object.fromEntries(((await sb('bot_config?select=key,value&or=(key.like.TIP_*,key.in.(ALLOWED_CHATS,WEBHOOK_SECRET,C99_TOKEN,DOM_99))')) ?? []).map((x: any) => [x.key, x.value])); CFG_AT = Date.now(); }
  return CFG!;
}
const cfgV = async (k: string, d = '') => { const v = (await cfgAll())[k]; return v == null || v === '' ? d : v; };
const putCfg = (key: string, value: string | null) => (CFG = null, value == null
  ? sb(`bot_config?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' })
  : sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }) }));
async function TG(method: string, body: unknown) {
  return fetch(`https://api.telegram.org/bot${await cfgV('TIP_BOT_TOKEN')}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    .then(r => r.json()).catch(e => ({ ok: false, description: String(e) }));
}
const allowed = async () => (await cfgV('TIP_ALLOWED', (await cfgV('ALLOWED_CHATS')).split(',')[0] ?? '')).split(',').map(s => s.trim()).filter(Boolean);

// ---------- canais do tipster ----------
type Canal = { id: number; title: string; owner: number; cfg: any };
const canais = async (): Promise<Canal[]> => ((await sb('canais?ativo=eq.true&select=id,title,owner,cfg&order=id')) ?? []).filter((k: any) => k.cfg?.entrega === 'bot');
const canal = async (id: string | number) => (await canais()).find(k => String(k.id) === String(id));
const icon = (k: Canal) => k.cfg?.esporte === 'futebol' ? '⚽' : '🏀';
const B = (text: string, data: string) => ({ text, callback_data: data });

async function menu() {
  const ks = await canais(), d = etDate();
  const hoje: any[] = ks.length ? await sb(`channel_posts?date=eq.${d}&canal_id=in.(${ks.map(k => k.id).join(',')})&select=canal_id,status,share_code`) ?? [] : [];
  const linha = (k: Canal) => { const xs = hoje.filter(p => p.canal_id === k.id); if (!xs.length) return 'nada entregue hoje';
    const g = xs.filter(p => p.status === 'green').length, r = xs.filter(p => p.status === 'red').length, bil = xs.filter(p => p.share_code).length;
    return `${xs.length} entregues · ${bil}/${xs.length} com bilhete${g + r ? ` · ${g}✅ ${r}❌` : ''}`; };
  return {
    text: `🗂️ <b>Seus canais</b> · ${dm(d)}\n<blockquote>${ks.map(k => `${icon(k)} <b>${esc(k.title)}</b>: ${linha(k)}`).join('\n') || 'Nenhum canal ligado.'}</blockquote>\nEscolha o canal. Em cada um: 📦 Rodada de hoje (a lista do dia com o link de cada jogo, para você programar), resultados e o padrão da legenda.`,
    kb: { inline_keyboard: [...ks.map(k => [B(`${icon(k)} ${k.title}`, `/cn ${k.id}`)]), [B('🎟️ Bilhete na 99play', '/bi'), B('📊 Placar geral', '/rs 0')]] },
  };
}
function cfgResumo(k: Canal) {
  const c = k.cfg ?? {};
  if (c.esporte === 'futebol') return `Futebol · gols mais/menos (jogo e 1º tempo) e ambas marcam, pela sequência dos dois times + ataque × defesa (sem EV)\nAté <b>${c.max ?? 10}</b> simples/dia (odd ${n2(c.oddMin ?? 1.4)}–${n2(c.oddMax ?? 2.3)}), 1 por jogo · 9 ligas + copas da UEFA\nCasa: 99play · legenda: ${c.tpl?.text ? 'padrão do canal' : 'padrão do bot'}`;
  const bingos = (c.bingos ?? [[5, 10], [10, 20], [20, 30], [30, 50], [50, 100]]).map((b: number[]) => `${b[0]}–${b[1]}`).join(', ');
  return `NBA · modo volume (sequência + matchup, sem EV)\nAté <b>${c.max ?? 10}</b> simples/dia (odd ${n2(c.oddMin ?? 1.4)}–${n2(c.oddMax ?? 2.3)}) + bingos ${bingos}\nCasa: 99play · legenda: ${c.tpl?.text ? 'padrão do canal' : 'padrão do bot'}`;
}
async function canalTela(id: string) {
  const k = await canal(id); if (!k) return { text: 'Canal não encontrado.', kb: { inline_keyboard: [[B('⬅️ Canais', '/menu')]] } };
  const d = etDate(), xs: any[] = await sb(`channel_posts?canal_id=eq.${k.id}&date=eq.${d}&select=id,kind,status,odd,band,legs,share_code&order=id`) ?? [];
  const st = (p: any) => ({ green: '✅', red: '❌', void: '↩️' } as any)[p.status] ?? (p.share_code ? '🎟️' : '⏳');
  const lista = xs.map(p => `${st(p)} ${p.kind === 'multipla' ? `🎰 Bingo @${n2(+p.odd)} (${(p.legs ?? []).length} pernas)` : `${esc(p.legs?.[0]?.name)} ${mkTxt(p.legs?.[0])} @${n2(+p.odd)}`}`).join('\n');
  return {
    text: `${icon(k)} <b>${esc(k.title)}</b>\n${cfgResumo(k)}\n\n<b>Hoje (${dm(d)})</b>${xs.length ? `\n<blockquote expandable>${lista}</blockquote>\n<i>⏳ link do jogo · 🎟️ bilhete pronto · ✅/❌ resultado</i>` : ': nada entregue ainda.'}`,
    kb: { inline_keyboard: [[B('📦 Rodada de hoje', `/rd ${k.id}`)], [B('🔁 Reenviar tudo de hoje', `/rd ${k.id} tudo`), B('📊 Resultados', `/rs ${k.id}`)], [B(`🎚️ Odd mínima ${n2(+(k.cfg?.oddMin ?? 1.4))}`, `/om ${k.id}`), B('📝 Padrão da legenda', `/tp ${k.id}`)], [B('⬅️ Canais', '/menu')]] },
  };
}
// ---------- resultados ----------
async function resultados(id: string) {
  const ks = await canais(), alvo = id === '0' ? ks : ks.filter(k => String(k.id) === id);
  if (!alvo.length) return { text: 'Canal não encontrado.', kb: { inline_keyboard: [[B('⬅️ Canais', '/menu')]] } };
  const from = etDate(-29);
  const rows: any[] = await sb(`channel_posts?canal_id=in.(${alvo.map(k => k.id).join(',')})&date=gte.${from}&status=in.(green,red,void)&select=canal_id,date,kind,status,profit,stake&order=date`) ?? [];
  const bloco = (xs: any[]) => { const g = xs.filter(p => p.status === 'green').length, r = xs.filter(p => p.status === 'red').length, u = xs.reduce((s, p) => s + (+p.profit || 0), 0), st = xs.filter(p => p.status !== 'void').reduce((s, p) => s + (+p.stake || 1), 0);
    return xs.length ? `${g}✅ ${r}❌${g + r ? ` (${Math.round(100 * g / (g + r))}%)` : ''} · <b>${uu(u)}</b>${st ? ` · ROI ${Math.round(100 * u / st)}%` : ''}` : '—'; };
  const parte = (xs: any[]) => `Simples: ${bloco(xs.filter(p => p.kind === 'simples'))}\nBingos: ${bloco(xs.filter(p => p.kind === 'multipla'))}\nTotal: ${bloco(xs)}`;
  const d7 = etDate(-6), d1 = etDate(-1), d0 = etDate();
  const txt = alvo.map(k => { const xs = rows.filter(p => p.canal_id === k.id);
    return `${icon(k)} <b>${esc(k.title)}</b>\n<blockquote><b>Hoje</b> · ${bloco(xs.filter(p => p.date === d0))}\n<b>Ontem</b> · ${bloco(xs.filter(p => p.date === d1))}\n<b>7 dias</b>\n${parte(xs.filter(p => p.date >= d7))}\n<b>30 dias</b>\n${parte(xs)}</blockquote>`; }).join('\n');
  return { text: `📊 <b>Resultados</b> (1 unidade por entrada, odd da entrega)\n${txt}`, kb: { inline_keyboard: [[B('⬅️ ' + (id === '0' ? 'Canais' : 'Canal'), id === '0' ? '/menu' : `/cn ${id}`)]] } };
}
// ---------- padrão da legenda (o dono manda um post no padrão do canal) ----------
async function tplTela(id: string, op?: string, chat?: number) {
  const k = await canal(id); if (!k) return { text: 'Canal não encontrado.' };
  if (op === 'reset') { await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, tpl: null } }) }); return { text: `↩️ ${esc(k.title)} voltou para a legenda padrão do bot.`, kb: { inline_keyboard: [[B('⬅️ Canal', `/cn ${k.id}`)]] } }; }
  if (op === 'novo') { await putCfg(`TIP_PEND_${chat}`, `tpl ${k.id}`);
    return { text: `📝 Mande agora <b>um post no padrão de ${esc(k.title)}</b> (foto com legenda ou só o texto; pode encaminhar do canal). Mantenha os emojis, a citação da sequência e o link.\nEu troco em cada entrada: a sequência (ou <code>{SEQUENCIA}</code>), <code>{ODD}</code>, <code>{JOGADOR}</code>, <code>{UNIDADE}</code> e todo link vira o link do jogo/bilhete.`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/tp ${k.id}`)]] } }; }
  const t = k.cfg?.tpl;
  return { text: `📝 <b>Legenda de ${esc(k.title)}</b>: ${t?.text ? 'padrão do canal' : 'padrão do bot (🏀 NBA 🏀 / 💰 1 unidade / sequência / link)'}${t?.text ? `\n<blockquote expandable>${esc(t.text)}</blockquote>` : ''}`,
    kb: { inline_keyboard: [[B('📝 Enviar novo padrão', `/tp ${k.id} novo`)], ...(t?.text ? [[B('↩️ Voltar ao padrão do bot', `/tp ${k.id} reset`)]] : []), [B('⬅️ Canal', `/cn ${k.id}`)]] } };
}
async function salvaTpl(chat: number, msg: any, pend: string) {
  const id = pend.split(' ')[1], k = await canal(id); await putCfg(`TIP_PEND_${chat}`, null);
  if (!k) return { text: 'Canal não encontrado.' };
  const text = msg.caption ?? msg.text ?? '', ents = msg.caption_entities ?? msg.entities ?? [];
  if (!text.trim()) return { text: 'Não veio texto. Toque em 📝 Enviar novo padrão e mande o post de novo.', kb: { inline_keyboard: [[B('⬅️ Canal', `/cn ${k.id}`)]] } };
  await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, tpl: { text, entities: ents } } }) });
  return { text: `✅ Padrão de ${esc(k.title)} salvo (${ents.filter((e: any) => e.type === 'custom_emoji').length} emojis personalizados). Vale a partir da próxima rodada.`, kb: { inline_keyboard: [[B('⬅️ Canal', `/cn ${k.id}`)]] } };
}
// ---------- odd mínima das simples (06/12, pedido do dono: "quero trabalhar com odd mínima de 1.55") ----------
// Vale para as simples do canal (a pauta da coleta e a rodada já filtram); as pernas dos bingos seguem com o piso delas.
const OM_OPC = [1.4, 1.5, 1.55, 1.6, 1.65, 1.7, 1.8, 2];
async function oddTela(id: string, val?: string, chat?: number, todos = false) {
  const k = await canal(id); if (!k) return { text: 'Canal não encontrado.' };
  const back = [B('⬅️ Canal', `/cn ${k.id}`)];
  if (val === 'outro') { await putCfg(`TIP_PEND_${chat}`, `om ${k.id}`);
    return { text: `✏️ Mande a odd mínima de <b>${esc(k.title)}</b> (ex.: <code>1,57</code>).`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/om ${k.id}`)]] } }; }
  if (val) {
    const v = Math.round(parseFloat(val.replace(',', '.')) * 100) / 100;
    const alvo = todos ? await canais() : [k];
    const max = Math.min(...alvo.map(c => +(c.cfg?.oddMax ?? 2.3)));
    if (!(v >= 1.1 && v < max)) return { text: `⚠️ Odd mínima inválida: use um valor entre 1,10 e ${n2(max - .01)} (a máxima é ${n2(max)}).`, kb: { inline_keyboard: [[B('🎚️ Escolher de novo', `/om ${k.id}`)], back] } };
    for (const c of alvo) await sb(`canais?id=eq.${c.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...c.cfg, oddMin: v } }) });
    const outros = (await canais()).filter(c => c.id !== k.id && +(c.cfg?.oddMin ?? 1.4) !== v);
    return { text: `✅ Odd mínima <b>${n2(v)}</b> em ${todos ? 'todos os canais' : `<b>${esc(k.title)}</b>`}. A rodada já filtra; a pauta nova (até 1 h) já sai assim.\n<i>Vale para as simples. As pernas dos bingos seguem com o piso delas.</i>`,
      kb: { inline_keyboard: [...(!todos && outros.length ? [[B(`📌 Usar ${n2(v)} em todos os canais`, `/om ${k.id} ${v} todos`)]] : []), back] } };
  }
  const cur = +(k.cfg?.oddMin ?? 1.4), opc = OM_OPC.map(o => B(`${o === cur ? '✅ ' : ''}${n2(o)}`, `/om ${k.id} ${o}`));
  return { text: `🎚️ <b>Odd mínima de ${esc(k.title)}</b>: ${n2(cur)} (máxima ${n2(+(k.cfg?.oddMax ?? 2.3))})\nEscolha o novo piso das simples:`,
    kb: { inline_keyboard: [opc.slice(0, 4), opc.slice(4), [B('✏️ Outro valor', `/om ${k.id} outro`)], back] } };
}
// ---------- bilhete na 99play ----------
async function bilheteTela() {
  const tok = await cfgV('C99_TOKEN');
  const link = `${FN}c99-ingest/bilhete99.user.js?token=${encodeURIComponent(tok)}`;
  return { text: `🎟️ <b>Bilhete pronto na 99play</b>\n1. No Tampermonkey, instale o script <b>BH · bilhetes 99</b>: <a href="${link}">toque aqui</a> (abre a instalação; ele se atualiza sozinho).\n2. Peça a 📦 Rodada do canal aqui no bot.\n3. Abra a 99play (logado) e, no painel 🎟️, toque em <b>▶️ Montar todos</b>.\n4. Para cada entrada o script abre o jogo, confere a linha, põe no cupom e <b>reserva o cupom</b> (botão de reserva da 99play: gera o código sem apostar). Na lista aqui, o 🔗 jogo daquela linha vira 🎟️ bilhete, e ele já monta a próxima.\n<i>Você não precisa clicar em nada. O script nunca clica em Apostar/Confirmar.</i>`,
    kb: { inline_keyboard: [[B('⬅️ Canais', '/menu')]] } };
}
// ---------- rodada (a função canal manda os cards; aqui só dispara e avisa) ----------
async function pedeRodada(id: string, chat: number, tudo: boolean) {
  const k = await canal(id); if (!k) return { text: 'Canal não encontrado.' };
  const lock = `TIP_RD_${k.id}`, last = +(await cfgV(lock, '0'));
  if (Date.now() - last < 90_000) return { text: `⏳ A rodada de ${esc(k.title)} já está chegando. Espere uns segundos.` };
  await putCfg(lock, String(Date.now()));
  const secret = await cfgV('WEBHOOK_SECRET');
  const job = fetch(`${FN}canal?rodada=1&canal=${k.id}&chat=${chat}${tudo ? '&tudo=1' : ''}`, { headers: { 'x-bh-key': secret } })
    .then(r => r.json()).then(async j => { if (!j?.ok && j?.erro && !/pauta de outro dia/.test(j.erro)) await TG('sendMessage', { chat_id: chat, text: `⚠️ Rodada de ${k.title}: ${j.erro}` }); })
    .catch(async e => { await registraErro('tipster', e); await TG('sendMessage', { chat_id: chat, text: `⚠️ Não consegui montar a rodada de ${k.title} agora. Tente de novo.` }); })
    .finally(() => putCfg(lock, null).catch(() => {}));
  // @ts-ignore EdgeRuntime existe no Supabase
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(job); else await job;
  return { text: `📦 Montando a rodada de <b>${esc(k.title)}</b>${tudo ? ' (reenvio de tudo de hoje)' : ''}… a lista chega aqui em seguida, na ordem do horário sugerido, com o link de cada jogo.` };
}

async function route(text: string, chat: number, msg?: any) {
  const pend = msg && !text.startsWith('/') ? await cfgV(`TIP_PEND_${chat}`) : '';
  if (pend.startsWith('tpl ')) return salvaTpl(chat, msg, pend);
  if (pend.startsWith('om ')) { await putCfg(`TIP_PEND_${chat}`, null); return oddTela(pend.split(' ')[1], (text.match(/\d+[.,]?\d*/) ?? [''])[0] || 'x', chat); }
  const [cmd, a, b, c] = text.trim().split(/\s+/);
  switch (cmd.replace(/@\w+$/, '')) {
    case '/cn': return canalTela(a);
    case '/rd': return pedeRodada(a, chat, b === 'tudo');
    case '/rs': return resultados(a ?? '0');
    case '/resultados': return resultados('0');
    case '/tp': return tplTela(a, b, chat);
    case '/om': return oddTela(a, b, chat, c === 'todos');
    case '/bi': case '/bilhete': return bilheteTela();
    default: return menu();
  }
}

Deno.serve(guarda('tipster', async (req: Request) => {
  const url = new URL(req.url), secret = await cfgV('TIP_WEBHOOK_SECRET');
  if (req.method === 'GET') {
    if (secret && autorizado(req, url, 'setup', secret)) {
      const a = await TG('setWebhook', { url: FN + 'tipster', secret_token: secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
      const b = await TG('setMyCommands', { commands: [{ command: 'menu', description: 'Seus canais e a rodada de cada um' }, { command: 'resultados', description: 'Placar dos canais (hoje, 7 e 30 dias)' }, { command: 'bilhete', description: 'Bilhete pronto na 99play (script)' }] });
      const me = await TG('getMe', {});
      return Response.json({ webhook: a.ok, comandos: b.ok, bot: me.result?.username ?? null, erro: a.ok ? null : a.description });
    }
    return new Response('ok');
  }
  if (!secret || !safeEq(req.headers.get('x-telegram-bot-api-secret-token'), secret)) return new Response('ok');
  const up = await req.json().catch(() => null); if (!up) return new Response('ok');
  const msg = up.message, cb = up.callback_query, chat = msg?.chat?.id ?? cb?.message?.chat?.id;
  if (chat == null) return new Response('ok');
  try {
    if (!(await allowed()).includes(String(chat))) {
      if (msg?.chat?.type === 'private') await TG('sendMessage', { chat_id: chat, text: 'Bot privado.' });
      if (cb) await TG('answerCallbackQuery', { callback_query_id: cb.id });
      return new Response('ok');
    }
    if (cb) await TG('answerCallbackQuery', { callback_query_id: cb.id });
    const text = cb ? String(cb.data ?? '') : String(msg?.text ?? msg?.caption ?? '');
    const o: any = await route(text || '/menu', chat, cb ? undefined : msg);
    const body = { chat_id: chat, text: o.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: o.kb };
    // telas do menu: edita a própria mensagem (o chat fica organizado); rodada e o resto: mensagem nova
    if (cb && !/^\/rd /.test(text)) { const r = await TG('editMessageText', { ...body, message_id: cb.message.message_id }); if (r.ok || /not modified/i.test(r.description ?? '')) return new Response('ok'); }
    await TG('sendMessage', body);
  } catch (e) {
    console.error('tipster', e); await registraErro('tipster', e);
    await TG('sendMessage', { chat_id: chat, text: 'Deu erro aqui. Tente de novo em instantes.' });
  }
  return new Response('ok');
}));
