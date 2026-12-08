// Bot do tipster (06/12, pedido do dono: "vamos fazer tudo nesse bot, cada canal bem separado e organizado dentro do bot").
// Os canais que o dono toca (ODD Altas FREE e Faixa na NBA, ODD VIP no futebol) ficam na tabela canais com
// cfg.entrega = 'bot': nada é postado sozinho. O dono pede a rodada do canal e recebe no privado, na ordem do horário
// sugerido, cada entrada pronta (card + legenda do canal) para programar no Telegram. Quem manda as entradas é a função
// canal (?rodada=1), com este mesmo bot; o bilhete pronto da 99play troca a legenda do card (script bilhete99.user.js).
// Configuração em public.bot_config (nunca no repositório, que é público):
//   TIP_BOT_TOKEN        token do @BotFather
//   TIP_WEBHOOK_SECRET   protege o webhook (cabeçalho do Telegram) e a instalação (?setup=1 com x-bh-key)
//   TIP_ALLOWED          IDs liberados, separados por vírgula (opcional; padrão = o 1º de ALLOWED_CHATS, o dono)
//   (08/12) Bets do dono: print + link com share code → escolhe o canal → link com o ref do canal → print de volta no
//   padrão do canal (cfg.tplBet[casa]) → planilha (channel_posts, bands man/manb/super) e painel (public/tipster.html).
import { autorizado, safeEq, oidcOk, bearer } from '../_shared/auth.ts';
import { guarda, registraErro } from '../_shared/guarda.ts';
import { tplApply } from '../_shared/tpl.ts';
// @ts-ignore módulo JS compartilhado com os testes
import { parseShare, trackLink, refDoLink, oddDoPrint, oddDaLegenda, TIPOS, tipoDe, lucro, legsConferem } from '../../public/tipbet.js';
// @ts-ignore módulo JS compartilhado (o mesmo leitor do gabarito do canal principal)
import { parseEntry } from '../../public/gabarito.js';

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
const isMan = (p: any) => ['man', 'manb', 'super'].includes(p?.band);

async function menu() {
  const ks = await canais(), d = etDate();
  const hoje: any[] = ks.length ? await sb(`channel_posts?date=eq.${d}&canal_id=in.(${ks.map(k => k.id).join(',')})&select=canal_id,status,share_code,band,profit`) ?? [] : [];
  const linha = (k: Canal) => { const all = hoje.filter(p => p.canal_id === k.id), xs = all.filter(p => !isMan(p)), mb = all.filter(isMan);
    const bets = mb.length ? `📸 ${mb.length} bet${mb.length > 1 ? 's' : ''} (${uu(mb.filter(p => p.band !== 'super').reduce((s, p) => s + (+p.profit || 0), 0))})` : '';
    if (!xs.length) return bets || 'nada hoje';
    const bil = xs.filter(p => p.share_code).length; // rodada: só a contagem (o placar é só das bets que o dono manda)
    return `${bets || '📸 nenhuma bet'} · rodada ${xs.length} (${bil} com bilhete)`; };
  return {
    text: `🗂️ <b>Seus canais</b> · ${dm(d)}\n<blockquote>${ks.map(k => `${icon(k)} <b>${esc(k.title)}</b>: ${linha(k)}`).join('\n') || 'Nenhum canal ligado.'}</blockquote>\n📸 <b>Bet nova:</b> mande aqui o print + o link com o share code; eu pergunto o canal, ponho o ref do canal e devolvo no padrão do grupo.\nEm cada canal: 📦 Rodada de hoje, resultados e os padrões.`,
    kb: { inline_keyboard: [...ks.map(k => [B(`${icon(k)} ${k.title}`, `/cn ${k.id}`)]), [{ text: '📊 Painel', web_app: { url: PAINEL } }, B('⏳ Pendentes', '/pd'), B('📄 Planilha', '/csv')], [B('🎟️ Bilhete na 99play', '/bi'), B('📊 Placar geral', '/rs 0')]] },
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
  const d = etDate(), xs: any[] = await sb(`channel_posts?canal_id=eq.${k.id}&date=eq.${d}&select=id,kind,status,odd,band,legs,share_code,casa&order=id`) ?? [];
  const st = (p: any) => ({ green: '✅', red: '❌', void: '↩️' } as any)[p.status] ?? (isMan(p) ? '⏳' : p.share_code ? '🎟️' : '⏳');
  const lista = xs.map(p => `${st(p)} ${isMan(p) ? `📸 Bet #${p.id} · ${CASA_NOME[p.casa] ?? p.casa} · ${TIPOS[p.band].nome}${p.odd ? ` @${n2(+p.odd)}` : ''}` : p.kind === 'multipla' ? `🎰 Bingo @${n2(+p.odd)} (${(p.legs ?? []).length} pernas)` : `${esc(p.legs?.[0]?.name)} ${mkTxt(p.legs?.[0])} @${n2(+p.odd)}`}`).join('\n');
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
  const rows: any[] = await sb(`channel_posts?canal_id=in.(${alvo.map(k => k.id).join(',')})&band=in.${BAND_SET}&date=gte.${from}&status=in.(green,red,void)&select=canal_id,date,kind,band,status,profit,stake&order=date`) ?? [];
  // 08/12, pedido do dono: o placar é só o que ele manda (📸); a rodada automática fica fora
  const bloco = (xs: any[]) => { const g = xs.filter(p => p.status === 'green').length, r = xs.filter(p => p.status === 'red').length, u = xs.reduce((s, p) => s + (+p.profit || 0), 0), st = xs.filter(p => p.status !== 'void').reduce((s, p) => s + (+p.stake || 1), 0);
    return xs.length ? `${g}✅ ${r}❌${g + r ? ` (${Math.round(100 * g / (g + r))}%)` : ''} · <b>${uu(u)}</b>${st ? ` · ROI ${Math.round(100 * u / st)}%` : ''}` : '—'; };
  // 08/12: as bets que o dono manda (📸) são a planilha: simples 1u, bingo 0,1u; super odd conta à parte, como bônus
  const parte = (xs: any[]) => { const sup = xs.filter(p => p.band === 'super'), base = xs.filter(p => p.band !== 'super');
    return `Simples: ${bloco(base.filter(p => p.kind === 'simples'))}\nBingos: ${bloco(base.filter(p => p.kind === 'multipla'))}${sup.length ? `\n⭐ Super odds (bônus): ${bloco(sup)}` : ''}\nTotal: ${bloco(base)}`; };
  const d7 = etDate(-6), d1 = etDate(-1), d0 = etDate();
  const sem = (xs: any[]) => xs.filter(p => p.band !== 'super');
  const txt = alvo.map(k => { const xs = rows.filter(p => p.canal_id === k.id);
    return `${icon(k)} <b>${esc(k.title)}</b>\n<blockquote><b>Hoje</b> · ${bloco(sem(xs.filter(p => p.date === d0)))}\n<b>Ontem</b> · ${bloco(sem(xs.filter(p => p.date === d1)))}\n<b>7 dias</b>\n${parte(xs.filter(p => p.date >= d7))}\n<b>30 dias</b>\n${parte(xs)}</blockquote>`; }).join('\n');
  return { text: `📊 <b>Resultados</b> (simples 1u · bingo acima de @5 = 0,1u · super odd = bônus, fora do total)\n${txt}`, kb: { inline_keyboard: [[{ text: '📊 Painel', web_app: { url: PAINEL } }, B('📄 Planilha', '/csv')], [B('⬅️ ' + (id === '0' ? 'Canais' : 'Canal'), id === '0' ? '/menu' : `/cn ${id}`)]] } };
}
// ---------- padrão da legenda (o dono manda um post no padrão do canal) ----------
async function tplTela(id: string, op?: string, chat?: number) {
  const k = await canal(id); if (!k) return { text: 'Canal não encontrado.' };
  if (op === 'reset') { await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, tpl: null } }) }); return { text: `↩️ ${esc(k.title)} voltou para a legenda padrão do bot.`, kb: { inline_keyboard: [[B('⬅️ Canal', `/cn ${k.id}`)]] } }; }
  if (op === 'novo') { await putCfg(`TIP_PEND_${chat}`, `tpl ${k.id}`);
    return { text: `📝 Mande agora <b>um post no padrão de ${esc(k.title)}</b> (foto com legenda ou só o texto; pode encaminhar do canal). Mantenha os emojis, a citação da sequência e o link.\nEu troco em cada entrada: a sequência (ou <code>{SEQUENCIA}</code>), <code>{ODD}</code>, <code>{JOGADOR}</code>, <code>{UNIDADE}</code> e todo link vira o link do jogo/bilhete.`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/tp ${k.id}`)]] } }; }
  const t = k.cfg?.tpl, tb = k.cfg?.tplBet ?? {};
  const bet = (c: string) => `${CASA_NOME[c]}: ${tb[c]?.text ? 'salvo' : '— (o bot pede na 1ª bet)'} · ref ${esc(k.cfg?.[c === '365' ? 'ref365' : 'ref99'] ?? '—')}`;
  return { text: `📝 <b>Padrões de ${esc(k.title)}</b>\n\n<b>Rodada do bot</b>: ${t?.text ? 'padrão do canal' : 'padrão do bot (🏀 NBA 🏀 / 💰 1 unidade / sequência / link)'}${t?.text ? `\n<blockquote expandable>${esc(t.text)}</blockquote>` : ''}\n\n<b>📸 Suas bets (print + share code)</b>\n<blockquote>${bet('365')}\n${bet('99')}</blockquote>`,
    kb: { inline_keyboard: [[B('📝 Novo padrão da rodada', `/tp ${k.id} novo`)], ...(t?.text ? [[B('↩️ Rodada no padrão do bot', `/tp ${k.id} reset`)]] : []),
      [B('📸 Padrão bet BR365', `/tb ${k.id} 365`), B('📸 Padrão bet 99play', `/tb ${k.id} 99`)], [B('🔑 Ref BR365', `/rf ${k.id} 365`), B('🔑 Ref 99play', `/rf ${k.id} 99`)], [B('⬅️ Canal', `/cn ${k.id}`)]] } };
}
async function tplBetTela(id: string, casa: string, op: string | undefined, chat: number) {
  const k = await canal(id); if (!k || !CASA_NOME[casa]) return { text: 'Canal não encontrado.' };
  const t = k.cfg?.tplBet?.[casa], back = [B('⬅️ Padrões', `/tp ${k.id}`)];
  if (op === 'novo') { await putCfg(`TIP_PEND_${chat}`, `tplb ${k.id} ${casa}`); return { text: `📸 Cole (ou encaminhe) agora a mensagem no padrão das bets de <b>${esc(k.title)}</b> na <b>${CASA_NOME[casa]}</b>. Todo link dela vira o link trackeado da bet.`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/tb ${k.id} ${casa}`)]] } }; }
  if (op === 'reset') { const tb = { ...(k.cfg?.tplBet ?? {}) }; delete tb[casa]; await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, tplBet: tb } }) }); return { text: `↩️ Padrão das bets na ${CASA_NOME[casa]} apagado. Na próxima bet eu peço de novo.`, kb: { inline_keyboard: [back] } }; }
  return { text: `📸 <b>Bets de ${esc(k.title)} na ${CASA_NOME[casa]}</b>: ${t?.text ? `\n<blockquote expandable>${esc(t.text)}</blockquote>` : 'sem padrão ainda.'}`,
    kb: { inline_keyboard: [[B('📝 Enviar novo padrão', `/tb ${k.id} ${casa} novo`)], ...(t?.text ? [[B('🗑️ Apagar padrão', `/tb ${k.id} ${casa} reset`)]] : []), back] } };
}
async function refTela(id: string, casa: string, chat: number) {
  const k = await canal(id); if (!k || !CASA_NOME[casa]) return { text: 'Canal não encontrado.' };
  await putCfg(`TIP_PEND_${chat}`, `ref ${k.id} ${casa}`);
  return { text: `🔑 Ref de <b>${esc(k.title)}</b> na <b>${CASA_NOME[casa]}</b>: ${esc(k.cfg?.[casa === '365' ? 'ref365' : 'ref99'] ?? '—')}\nCole o link de afiliado do canal (ou só o ref) para trocar.`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/tp ${k.id}`)]] } };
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

// ---------- bets do dono (08/12): print + link → canal → link trackeado → post no padrão → planilha ----------
const CASA_NOME: Record<string, string> = { '365': 'BR365', '99': '99play' };
const PAINEL = 'https://gabrielcbjr29.github.io/black-house-props/tipster.html';
const BAND_SET = '(man,manb,super)';
const imgOf = (msg: any) => msg?.photo?.length ? { ph: msg.photo.at(-1).file_id, pt: 'photo' }
  : /^image\//.test(msg?.document?.mime_type ?? '') ? { ph: msg.document.file_id, pt: 'doc' } : null;
const urlsOf = (msg: any) => [msg?.text ?? msg?.caption ?? '', ...(msg?.entities ?? msg?.caption_entities ?? []).filter((e: any) => e.url).map((e: any) => e.url)].join(' ');
const betKey = (chat: number) => `TIP_BET_${chat}`;
async function betSt(chat: number) { try { const s = JSON.parse(await cfgV(betKey(chat), 'null')); return s && Date.now() - s.at < 6 * 36e5 ? s : null; } catch { return null; } }
const putBet = (chat: number, s: any) => putCfg(betKey(chat), s ? JSON.stringify({ ...s, at: Date.now() }) : null);

// chega um print e/ou um link (fora de comando): junta com o que já estava esperando e pergunta o canal
async function betEntrada(chat: number, msg: any) {
  const img = imgOf(msg), sh = parseShare(urlsOf(msg)), odd = oddDaLegenda(msg.caption ?? msg.text ?? '');
  if (!img && !sh) return null;
  const old = await betSt(chat), s: any = { src: msg.message_id };
  if (img) Object.assign(s, img); else if (old?.ph && !old.sh) Object.assign(s, { ph: old.ph, pt: old.pt, src: old.src });
  if (sh) s.sh = sh; else if (old?.sh && !old.ph) s.sh = old.sh;
  s.odd = odd ?? (!img || !sh ? old?.odd : null) ?? null;
  await putBet(chat, s);
  if (!s.sh) return { text: '📸 Print recebido. Agora mande o <b>link com o share code</b> (BR365 ou 99play).', kb: { inline_keyboard: [[B('✖️ Cancelar', '/bt x')]] } };
  if (!s.ph) return { text: `🔗 Link da ${CASA_NOME[s.sh.casa]} recebido (código <code>${esc(s.sh.code)}</code>). Agora mande o <b>print da bet</b>.`, kb: { inline_keyboard: [[B('➡️ Sem print', '/bt semprint')], [B('✖️ Cancelar', '/bt x')]] } };
  return escolheCanal(s);
}
async function escolheCanal(s: any) {
  const ks = await canais();
  const tipo = s.sup ? '⭐ Super odd (bônus, 1u)' : s.odd ? `${TIPOS[tipoDe(s.odd)].nome} · ${n1(TIPOS[tipoDe(s.odd)].u)}u` : 'tipo pela odd do print (até 5 = simples 1u; acima = bingo 0,1u)';
  return { text: `🎯 <b>Para qual canal vai essa bet?</b>\n<blockquote>${s.ph ? '📸 print' : '— sem print'} · ${CASA_NOME[s.sh.casa]} · código <code>${esc(s.sh.code)}</code>${s.odd ? ` · @${n2(s.odd)}` : ''}\n${tipo}</blockquote>`,
    kb: { inline_keyboard: [...ks.map(k => [B(`${icon(k)} ${k.title}`, `/bt ${k.id}`)]), [B(s.sup ? '✅ É super odd' : '⭐ É super odd', '/bt super')], [B('✖️ Cancelar', '/bt x')]] } };
}
async function capEnvia(method: string, body: any, chave: 'caption' | 'text') {
  const ek = chave === 'caption' ? 'caption_entities' : 'entities';
  let r = await TG(method, body);
  if (!r.ok && /entit|emoji/i.test(r.description ?? '')) r = await TG(method, { ...body, [ek]: (body[ek] ?? []).filter((e: any) => e.type !== 'custom_emoji') });
  if (!r.ok && /entit/i.test(r.description ?? '')) { const b = { ...body }; delete b[ek]; r = await TG(method, b); }
  return r;
}
async function betCanal(chat: number, arg: string, extra?: string) {
  const s = await betSt(chat);
  if (arg === 'x') { await putBet(chat, null); await putCfg(`TIP_PEND_${chat}`, null); return { text: '✖️ Bet descartada.' }; }
  if (!s) return { text: 'Não achei a bet. Mande o print e o link de novo.' };
  if (arg === 'super') { s.sup = !s.sup; await putBet(chat, s); return escolheCanal(s); }
  if (arg === 'semprint') { if (!s.sh) return { text: 'Falta o link com o share code.' }; s.semPrint = true; await putBet(chat, s); return escolheCanal(s); }
  const k = await canal(arg); if (!k) return { text: 'Canal não encontrado.' };
  if (!s.sh || (!s.ph && !s.semPrint)) return { text: 'Falta o print ou o link. Mande os dois.' };
  if (extra === 'sp') s.semTpl = true;
  return (await postaBet(chat, k, s)) ?? { text: `✅ Bet enviada para <b>${esc(k.title)}</b> (logo abaixo).` };
}
async function postaBet(chat: number, k: Canal, s: any, nota = '') {
  const casa = s.sh.casa, cn = CASA_NOME[casa], refK = casa === '365' ? 'ref365' : 'ref99', ref = k.cfg?.[refK];
  if (!ref) { await putBet(chat, s); await putCfg(`TIP_PEND_${chat}`, `ref ${k.id} ${casa}`);
    return { text: `🔑 <b>${esc(k.title)}</b> ainda não tem o link de afiliado da <b>${cn}</b>.\nCole aqui o link de afiliado do canal na ${cn} (ou só o ref, ex.: <code>vn8z3</code>).`, kb: { inline_keyboard: [[B('✖️ Cancelar', '/bt x')]] } }; }
  const tpl = k.cfg?.tplBet?.[casa];
  if (!tpl?.text && !s.semTpl) { await putBet(chat, s); await putCfg(`TIP_PEND_${chat}`, `tplb ${k.id} ${casa}`);
    return { text: `📝 Falta o <b>padrão da bet de ${esc(k.title)} na ${cn}</b>.\nCole (ou encaminhe) agora uma mensagem no padrão do grupo, com o link. Eu salvo e uso em todas as próximas: todo link do padrão vira o link trackeado.`, kb: { inline_keyboard: [[B('➡️ Mandar só com o link desta vez', `/bt ${k.id} sp`)], [B('✖️ Cancelar', '/bt x')]] } }; }
  const url = trackLink(s.sh, ref, await cfgV('DOM_99', 'https://99play.icu'));
  const cap = tplApply(tpl?.text ? tpl : { text: '' }, { url, linkText: '➡️ ABRA AQUI A BET PRONTA', rawUrls: true, odd: s.odd ? n2(s.odd) : undefined });
  const band = s.sup ? 'super' : s.odd ? tipoDe(s.odd) : 'man', T = TIPOS[band];
  const sent = s.ph
    ? await capEnvia(s.pt === 'doc' ? 'sendDocument' : 'sendPhoto', { chat_id: chat, [s.pt === 'doc' ? 'document' : 'photo']: s.ph, caption: cap.text, caption_entities: cap.entities }, 'caption')
    : await capEnvia('sendMessage', { chat_id: chat, text: cap.text, entities: cap.entities, link_preview_options: { is_disabled: true } }, 'text');
  if (!sent.ok) return { text: `⚠️ O Telegram não aceitou o post (${esc(sent.description)}). Tente de novo.` };
  const [row] = await sb('channel_posts', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
    canal_id: k.id, date: etDate(), kind: T.kind, band, odd: s.odd ?? null, stake: T.u, status: 'postada', legs: [], link: url,
    share_code: (s.sh.rv ? 'R:' : '') + s.sh.code, casa, owner_chat: chat, pkey: `man-${s.src}`, posted_at: new Date().toISOString(),
    cap: JSON.stringify({ t: cap.text, esporte: k.cfg?.esporte === 'futebol' ? 'Futebol' : 'NBA', ...(s.ph ? {} : { gab: 'sem print' }) }),
    fids: { ph: s.ph ?? null, pt: s.pt ?? null, out: sent.result?.message_id, src: s.src, ref, tm: !!s.sup } }) });
  await putBet(chat, null); await putCfg(`TIP_PEND_${chat}`, null);
  // o print sempre vai para a leitura: odd (se faltar) e as pernas da bet para o gabarito automático
  if (s.ph) await putCfg(`TIP_PRINT_${row.id}`, JSON.stringify({ file: s.ph, chat, at: Date.now() }));
  const c = await ctrlTela(row, k, nota);
  const m = await TG('sendMessage', { chat_id: chat, text: c.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: c.kb, reply_parameters: { message_id: sent.result?.message_id, allow_sending_without_reply: true } });
  if (m.ok) await sb(`channel_posts?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ owner_msg_id: m.result.message_id }) });
  if (!row.odd) await putCfg(`TIP_PEND_${chat}`, `odd ${row.id}`);
  return null;
}
const capJ = (p: any) => { try { const c = JSON.parse(p.cap ?? '{}'); return c && typeof c === 'object' ? c : {}; } catch { return {}; } };
const MKP: Record<string, string> = { ...MKS, '3PM': 'bolas de 3' };
const pernaTxt = (l: any) => `${l.name} ${MKP[l.mk] ?? l.mk} ${l.side === 'o' ? 'mais' : 'menos'} ${n1(+l.line)}`;
// linha do gabarito automático na mensagem de controle
function gabTxt(p: any) {
  const c = capJ(p), legs = p.legs ?? [];
  if (p.status !== 'postada') return c.auto ? '🤖 corrigida sozinha' : '';
  if (legs.length) return `🤖 Gabarito automático: ${legs.length > 1 ? `${legs.length} pernas` : esc(pernaTxt(legs[0]))}`;
  if (c.esporte === 'Futebol' && c.ocr) return '🤖 Gabarito automático pelo placar (ESPN)';
  if (c.gab) return `✋ ${esc(c.gab)}: marque o resultado aqui`;
  return p.fids?.ph ? '🤖 lendo a bet no print…' : '';
}
const stTxt = (p: any) => p.status === 'green' ? `✅ <b>Green</b> ${uu(+p.profit || 0)}` : p.status === 'red' ? `❌ <b>Red</b> ${uu(+p.profit || 0)}` : p.status === 'void' ? '↩️ Anulada (0u)' : '⏳ Pendente';
async function ctrlTela(p: any, k?: Canal, nota = '') {
  k ??= await canal(p.canal_id); const T = TIPOS[p.band] ?? TIPOS.man, aberto = p.status === 'postada';
  const odd = p.odd ? `<b>@${n2(+p.odd)}</b>` : p.fids?.ph ? '⏳ lendo a odd no print (alguns minutos)… ou mande a odd aqui (ex.: <code>1,74</code>)' : 'mande a odd aqui (ex.: <code>1,74</code>)';
  const gab = gabTxt(p), auto = (p.legs ?? []).length || (capJ(p).esporte === 'Futebol' && capJ(p).ocr);
  return {
    text: `${nota ? nota + '\n' : ''}📸 <b>${esc(k?.title ?? 'Canal')}</b> · ${CASA_NOME[p.casa] ?? p.casa} · #${p.id}\n<blockquote>${T.nome} · ${n1(T.u)}u${p.band === 'super' ? ' (bônus)' : ''}\nOdd: ${odd}\n🔗 <a href="${esc(p.link)}">link trackeado</a> (ref ${esc(p.fids?.ref ?? '—')})\n${stTxt(p)}${gab ? '\n' + gab : ''}</blockquote>${aberto ? `\n☝️ Encaminhe ou copie o post acima para o grupo. ${auto ? 'O resultado entra sozinho depois do jogo (ou marque aqui).' : 'Quando sair o resultado, marque aqui.'}` : ''}`,
    kb: { inline_keyboard: [
      aberto ? [B('✅ Green', `/bs ${p.id} g`), B('❌ Red', `/bs ${p.id} r`), B('↩️ Anulada', `/bs ${p.id} v`)] : [B('🔓 Reabrir', `/bs ${p.id} p`)],
      [B('✏️ Odd', `/bo ${p.id}`), B(`🔁 ${T.nome}`, `/bk ${p.id}`), B('🗑️', `/bd ${p.id}`)],
      [{ text: '📊 Painel', web_app: { url: PAINEL } }, B('⏳ Pendentes', '/pd')]] },
  };
}
const betRow = async (id: string | number) => ((await sb(`channel_posts?id=eq.${+id}&band=in.${BAND_SET}&select=*`)) ?? [])[0];
async function redesenhaCtrl(p: any, nota = '') {
  if (!p.owner_chat || !p.owner_msg_id) return;
  const c = await ctrlTela(p, undefined, nota);
  await TG('editMessageText', { chat_id: p.owner_chat, message_id: p.owner_msg_id, text: c.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: c.kb });
}
async function setStatus(id: string, op: string) {
  const p = await betRow(id); if (!p) return null;
  const status = ({ g: 'green', r: 'red', v: 'void', p: 'postada' } as any)[op]; if (!status) return p;
  const profit = status === 'postada' ? null : p.odd || status !== 'green' ? lucro(status, +p.odd, +p.stake) : null;
  if (status === 'green' && !p.odd) return { ...p, _semOdd: true };
  const [q] = await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ status, profit, settled_at: status === 'postada' ? null : new Date().toISOString() }) });
  return q;
}
async function setOdd(p: any, odd: number) {
  const band = p.fids?.tm ? p.band : tipoDe(odd), T = TIPOS[band];
  const profit = p.status === 'postada' ? null : lucro(p.status, odd, T.u);
  const [q] = await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ odd, band, kind: T.kind, stake: T.u, profit }) });
  await putCfg(`TIP_PRINT_${p.id}`, null);
  return q;
}
async function betCmd(cmd: string, a: string, b: string, chat: number) {
  if (cmd === '/pd') return pendentes(a);
  const p = await betRow(a); if (!p) return { text: 'Bet não encontrada (apagada?).' };
  if (cmd === '/bs') {
    const q = await setStatus(a, b); if (!q) return { text: 'Bet não encontrada.' };
    if (q._semOdd) { await putCfg(`TIP_PEND_${chat}`, `odd ${p.id} ${b}`); return { text: `✏️ Para dar o green da #${p.id} preciso da odd. Mande a odd (ex.: <code>1,74</code>).` }; }
    return ctrlTela(q);
  }
  if (cmd === '/bq') { // marcado na lista de pendentes: atualiza a mensagem de controle e volta para a lista
    const q = await setStatus(a, b); if (!q) return pendentes();
    if (q._semOdd) { await putCfg(`TIP_PEND_${chat}`, `odd ${p.id} ${b}`); return { text: `✏️ Para dar o green da #${p.id} preciso da odd. Mande a odd (ex.: <code>1,74</code>).` }; }
    await redesenhaCtrl(q); return pendentes();
  }
  if (cmd === '/bo') { await putCfg(`TIP_PEND_${chat}`, `odd ${p.id}`); return { text: `✏️ Mande a odd da bet #${p.id} (ex.: <code>1,74</code>).`, kb: { inline_keyboard: [[B('⬅️ Voltar', `/bv ${p.id}`)]] } }; }
  if (cmd === '/bk') {
    const nx = ({ man: 'manb', manb: 'super', super: 'man' } as any)[p.band] ?? 'man', T = TIPOS[nx];
    const [q] = await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ band: nx, kind: T.kind, stake: T.u, profit: p.status === 'postada' ? null : lucro(p.status, +p.odd, T.u), fids: { ...p.fids, tm: true } }) });
    return ctrlTela(q);
  }
  if (cmd === '/bd') {
    if (b !== 's') return { text: `🗑️ Apagar a bet #${p.id} da planilha? (o post aqui no bot também some)`, kb: { inline_keyboard: [[B('🗑️ Sim, apagar', `/bd ${p.id} s`), B('✖️ Não', `/bv ${p.id}`)]] } };
    if (p.fids?.out) await TG('deleteMessage', { chat_id: p.owner_chat, message_id: p.fids.out });
    await sb(`channel_posts?id=eq.${p.id}`, { method: 'DELETE' }); await putCfg(`TIP_PRINT_${p.id}`, null);
    return { text: `🗑️ Bet #${p.id} apagada da planilha.` };
  }
  return ctrlTela(p); // /bv
}
// lista das bets em aberto (as mensagens de controle somem no meio do chat)
async function pendentes(cid?: string) {
  const ks = await canais(), ids = cid && cid !== '0' ? [cid] : ks.map(k => String(k.id));
  const xs: any[] = ids.length ? await sb(`channel_posts?canal_id=in.(${ids.join(',')})&band=in.${BAND_SET}&status=eq.postada&select=id,canal_id,date,band,odd,casa&order=id&limit=15`) ?? [] : [];
  const nome = (id: number) => ks.find(k => k.id === id)?.title ?? '?';
  return { text: xs.length ? `⏳ <b>Bets em aberto</b> (${xs.length})\n<blockquote>${xs.map(p => `#${p.id} · ${dm(p.date)} · ${esc(nome(p.canal_id))} · ${CASA_NOME[p.casa] ?? p.casa} · ${TIPOS[p.band]?.nome}${p.odd ? ` @${n2(+p.odd)}` : ' (sem odd)'}`).join('\n')}</blockquote>\nMarque o resultado:` : '✅ Nenhuma bet em aberto.',
    kb: { inline_keyboard: [...xs.map(p => [B(`#${p.id}`, `/bv ${p.id} n`), B('✅', `/bq ${p.id} g`), B('❌', `/bq ${p.id} r`), B('↩️', `/bq ${p.id} v`)]), [{ text: '📊 Painel', web_app: { url: PAINEL } }, B('⬅️ Canais', '/menu')]] } };
}
// planilha em CSV (abre no Excel/Sheets)
async function planilhaCsv(chat: number) {
  const ks = await canais(), xs: any[] = await sb(`channel_posts?canal_id=in.(${ks.map(k => k.id).join(',') || 0})&band=in.${BAND_SET}&select=id,canal_id,date,band,odd,stake,status,profit,casa,link&order=date,id`) ?? [];
  const st = (s: string) => ({ green: 'green', red: 'red', void: 'anulada', postada: 'pendente' } as any)[s] ?? s, nb = (x: any) => x == null ? '' : String(x).replace('.', ',');
  const lines = [['id', 'data', 'canal', 'casa', 'tipo', 'odd', 'unidades', 'resultado', 'lucro (u)', 'link'].join(';'),
    ...xs.map(p => [p.id, p.date.split('-').reverse().join('/'), ks.find(k => k.id === p.canal_id)?.title ?? '', CASA_NOME[p.casa] ?? p.casa, TIPOS[p.band]?.nome ?? p.band, nb(p.odd), nb(p.stake), st(p.status), nb(p.profit), p.link ?? ''].map(v => `"${String(v).replace(/"/g, '""')}"`).join(';'))];
  const fd = new FormData(); fd.append('chat_id', String(chat)); fd.append('caption', `📄 Planilha das bets (${xs.length}). Abre no Excel ou no Google Sheets.`);
  fd.append('document', new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }), `bets-tipster-${etDate()}.csv`);
  await fetch(`https://api.telegram.org/bot${await cfgV('TIP_BOT_TOKEN')}/sendDocument`, { method: 'POST', body: fd });
  return null;
}
// respostas a pedidos pendentes da bet (ref do canal, padrão da bet, odd)
async function betPend(chat: number, msg: any, pend: string, text: string) {
  const [op, id, x] = pend.split(' ');
  if (op === 'odd') {
    const m = /^\s*@?(\d{1,4}[.,]\d{1,2}|\d{1,3})\s*$/.exec(text); if (!m || imgOf(msg)) { await putCfg(`TIP_PEND_${chat}`, null); return undefined; }
    const odd = +m[1].replace(',', '.'); if (!(odd >= 1.01)) return { text: 'Odd inválida. Mande algo como 1,74.' };
    await putCfg(`TIP_PEND_${chat}`, null);
    const p = await betRow(id); if (!p) return { text: 'Bet não encontrada.' };
    let q = await setOdd(p, odd); if (x && /^[grv]$/.test(x)) q = await setStatus(id, x);
    await redesenhaCtrl(q);
    return { text: `✅ Odd @${n2(odd)} na bet #${p.id} (${TIPOS[q.band].nome} · ${n1(TIPOS[q.band].u)}u).` };
  }
  const k = await canal(id), s = await betSt(chat);
  if (!k) { await putCfg(`TIP_PEND_${chat}`, null); return { text: 'Canal não encontrado.' }; }
  if (op === 'ref') {
    if (imgOf(msg) || parseShare(urlsOf(msg))) { await putCfg(`TIP_PEND_${chat}`, null); return undefined; } // é uma bet nova, não o ref
    const ref = refDoLink(urlsOf(msg)); if (!ref) return { text: 'Não achei o ref. Cole o link de afiliado (com <code>ref=</code>) ou só o código.', kb: { inline_keyboard: [[B('✖️ Cancelar', '/bt x')]] } };
    await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, [x === '365' ? 'ref365' : 'ref99']: ref } }) });
    await putCfg(`TIP_PEND_${chat}`, null);
    const k2 = (await canal(id))!; return s?.sh ? postaBet(chat, k2, s, `🔑 Ref <b>${esc(ref)}</b> salvo para ${esc(k.title)} na ${CASA_NOME[x]}.`) : { text: `🔑 Ref ${esc(ref)} salvo para ${esc(k.title)} na ${CASA_NOME[x]}.` };
  }
  if (op === 'tplb') {
    const text0 = msg.caption ?? msg.text ?? '', ents = msg.caption_entities ?? msg.entities ?? [];
    if (!text0.trim()) return { text: 'Não veio texto. Cole a mensagem do padrão (texto com o link).' };
    await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, tplBet: { ...(k.cfg?.tplBet ?? {}), [x]: { text: text0, entities: ents } } } }) });
    await putCfg(`TIP_PEND_${chat}`, null);
    const k2 = (await canal(id))!; return s?.sh ? postaBet(chat, k2, s, `📝 Padrão de ${esc(k.title)} na ${CASA_NOME[x]} salvo.`) : { text: `📝 Padrão de ${esc(k.title)} na ${CASA_NOME[x]} salvo.`, kb: { inline_keyboard: [[B('⬅️ Canal', `/cn ${k.id}`)]] } };
  }
  return undefined;
}
// OCR do print (fila TIP_PRINT_<id>; o GitHub Actions lê com o tesseract e devolve o texto em ?print=ocr)
const printFila = async () => ((await sb(`bot_config?key=like.TIP_PRINT_*&select=key,value`)) ?? []).map((r: any) => { try { return { id: r.key.slice(10), ...JSON.parse(r.value) }; } catch { return null; } }).filter(Boolean);
// jogadores do dia (o mesmo bot.json que o gabarito do canal principal usa)
async function jogadores() {
  const d: any = await fetch('https://gabrielcbjr29.github.io/black-house-props/data/bot.json?t=' + Math.floor(Date.now() / 6e5)).then(r => r.ok ? r.json() : null).catch(() => null);
  return [...new Map((d?.rows ?? []).map((r: any) => [r.id, { id: r.id, name: r.n, team: r.t, opp: r.o, game: r.g, tip: null }])).values()];
}
async function printOcr(id: string, texts: string[]) {
  let p = await betRow(id); await putCfg(`TIP_PRINT_${id}`, null);
  if (!p) return { ok: false, erro: 'bet sumiu' };
  const notas: string[] = [];
  // 1) odd (se ainda não tem)
  if (!p.odd) {
    const odd = oddDoPrint(texts);
    if (odd) { p = await setOdd(p, odd); notas.push(`🔎 Odd lida no print: @${n2(odd)}`); if (p.owner_chat && (await cfgV(`TIP_PEND_${p.owner_chat}`)) === `odd ${p.id}`) await putCfg(`TIP_PEND_${p.owner_chat}`, null); }
  }
  // 2) a bet em si, para o gabarito automático (só o que bate com a odd; senão fica para o dono marcar)
  const c = capJ(p), ts = texts.filter(t => t.trim());
  let legs: any[] = [], gab = '';
  if (c.esporte === 'Futebol') c.ocr = (ts.sort((a, b) => b.length - a.length)[0] ?? '').slice(0, 2000);
  else {
    const P = await jogadores(), opts = ts.map(t => ({ t, E: parseEntry(t, '', P) })).sort((a, b) => b.E.legs.length - a.E.legs.length);
    const best = opts.find(o => legsConferem(o.E.legs, +p.odd || o.E.odd)) ?? opts[0];
    c.ocr = (best?.t ?? '').slice(0, 1500);
    if (best && legsConferem(best.E.legs, +p.odd || best.E.odd)) legs = best.E.legs.map((l: any) => ({ ...l, odd: l.odd ?? (best.E.legs.length === 1 ? +p.odd || best.E.odd : null) }));
    else gab = best?.E.legs.length ? 'leitura incompleta' : 'não achei a bet no print';
  }
  if (gab) c.gab = gab; else delete c.gab;
  const [q] = await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ legs, cap: JSON.stringify(c) }) });
  p = q ?? p;
  if (!p.odd) {
    if (p.owner_chat) { await TG('sendMessage', { chat_id: p.owner_chat, parse_mode: 'HTML', text: `🔎 Não consegui ler a odd do print da bet #${p.id}. Mande a odd aqui (ex.: <code>1,74</code>).`, reply_parameters: { message_id: p.owner_msg_id, allow_sending_without_reply: true } });
      await putCfg(`TIP_PEND_${p.owner_chat}`, `odd ${p.id}`); }
  }
  await redesenhaCtrl(p, notas.join('\n'));
  return { ok: true, odd: p.odd ? +p.odd : null, legs: legs.length };
}
// a função canal corrigiu bets sozinha: atualiza as mensagens de controle e manda um resumo curto
async function corrigidas(ids: number[]) {
  if (!ids.length) return { ok: true, n: 0 };
  const xs: any[] = await sb(`channel_posts?id=in.(${ids.map(Number).join(',')})&band=in.${BAND_SET}&select=*`) ?? [];
  for (const p of xs) { const c = capJ(p); if (!c.auto) { c.auto = true; await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ cap: JSON.stringify(c) }) }); p.cap = JSON.stringify(c); } await redesenhaCtrl(p); }
  const ks = await canais(), porChat = new Map<number, any[]>();
  for (const p of xs) if (p.owner_chat) porChat.set(p.owner_chat, [...(porChat.get(p.owner_chat) ?? []), p]);
  const ic = (s: string) => ({ green: '✅', red: '❌', void: '↩️' } as any)[s] ?? '⏳';
  for (const [chat, ps] of porChat) await TG('sendMessage', { chat_id: chat, parse_mode: 'HTML', disable_notification: true,
    text: `🤖 <b>Gabarito automático</b>\n<blockquote>${ps.map(p => `${ic(p.status)} #${p.id} · ${esc(ks.find(k => k.id === p.canal_id)?.title ?? '')}${p.odd ? ` @${n2(+p.odd)}` : ''} · ${p.status === 'void' ? '0u' : uu(+p.profit || 0)}${p.band === 'super' ? ' (bônus)' : ''}`).join('\n')}</blockquote>`,
    reply_markup: { inline_keyboard: [[{ text: '📊 Painel', web_app: { url: PAINEL } }, B('⏳ Pendentes', '/pd')]] } });
  return { ok: true, n: xs.length };
}
// painel (mini app): confere o initData do Telegram (HMAC com o token do bot) e devolve as bets
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function hmac(key: ArrayBuffer | Uint8Array, data: string) {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data));
}
async function initUser(init: string) {
  const p = new URLSearchParams(init), hash = p.get('hash'); if (!hash) return null;
  p.delete('hash');
  const secret = await hmac(new TextEncoder().encode('WebAppData'), await cfgV('TIP_BOT_TOKEN'));
  const dcs = (q: URLSearchParams) => [...q.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('\n');
  let ok = safeEq(hex(await hmac(secret, dcs(p))), hash);
  if (!ok && p.has('signature')) { const q = new URLSearchParams(p); q.delete('signature'); ok = safeEq(hex(await hmac(secret, dcs(q))), hash); }
  if (!ok || Date.now() / 1000 - +(p.get('auth_date') ?? 0) > 86400) return null;
  try { return String(JSON.parse(p.get('user') ?? '{}').id ?? ''); } catch { return null; }
}
async function painelDados() {
  const ks = await canais();
  const bets: any[] = ks.length ? await sb(`channel_posts?canal_id=in.(${ks.map(k => k.id).join(',')})&band=in.${BAND_SET}&select=id,canal_id,date,band,odd,stake,status,profit,casa,link,posted_at&order=date,id`) ?? [] : [];
  return { at: new Date().toISOString(), hoje: etDate(), canais: ks.map(k => ({ id: k.id, title: k.title, esporte: k.cfg?.esporte ?? 'nba' })), bets };
}

async function route(text: string, chat: number, msg?: any) {
  // qualquer comando/botão encerra o pedido pendente (quem precisa de resposta pede de novo); assim um link de bet
  // mandado depois de um "cancelar" nunca vira ref nem padrão por engano
  if (text.startsWith('/') && await cfgV(`TIP_PEND_${chat}`)) await putCfg(`TIP_PEND_${chat}`, null);
  const pend = msg && !text.startsWith('/') ? await cfgV(`TIP_PEND_${chat}`) : '';
  if (pend.startsWith('tpl ')) return salvaTpl(chat, msg, pend);
  if (pend.startsWith('om ')) { await putCfg(`TIP_PEND_${chat}`, null); return oddTela(pend.split(' ')[1], (text.match(/\d+[.,]?\d*/) ?? [''])[0] || 'x', chat); }
  if (/^(ref|tplb|odd) /.test(pend)) { const r = await betPend(chat, msg, pend, text); if (r !== undefined) return r; }
  if (msg && !text.startsWith('/')) { const r = await betEntrada(chat, msg); if (r) return r; }
  const [cmd, a, b, c] = text.trim().split(/\s+/);
  switch (cmd.replace(/@\w+$/, '')) {
    case '/cn': return canalTela(a);
    case '/rd': return pedeRodada(a, chat, b === 'tudo');
    case '/rs': return resultados(a ?? '0');
    case '/resultados': return resultados('0');
    case '/tp': return tplTela(a, b, chat);
    case '/om': return oddTela(a, b, chat, c === 'todos');
    case '/bi': case '/bilhete': return bilheteTela();
    case '/bt': return betCanal(chat, a, b);
    case '/tb': return tplBetTela(a, b, c, chat);
    case '/rf': return refTela(a, b, chat);
    case '/bs': case '/bq': case '/bo': case '/bk': case '/bd': case '/bv': case '/pd': return betCmd(cmd, a, b, chat);
    case '/pendentes': return pendentes();
    case '/csv': case '/planilha': return planilhaCsv(chat);
    case '/painel': return { text: '📊 <b>Painel das bets</b>: lucro, ROI, acerto, por canal e por tipo.', kb: { inline_keyboard: [[{ text: '📊 Abrir o painel', web_app: { url: PAINEL } }], [B('📄 Planilha (CSV)', '/csv'), B('⏳ Pendentes', '/pd')]] } };
    default: return menu();
  }
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'x-tg-init, content-type', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
Deno.serve(guarda('tipster', async (req: Request) => {
  const url = new URL(req.url), secret = await cfgV('TIP_WEBHOOK_SECRET');
  // painel (mini app no Telegram): só com o initData assinado pelo Telegram de um usuário liberado
  if (url.searchParams.has('painel')) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const uid = await initUser(req.headers.get('x-tg-init') ?? '');
    if (!uid || !(await allowed()).includes(uid)) return Response.json({ ok: false, erro: 'abra o painel pelo bot' }, { status: 401, headers: CORS });
    return Response.json({ ok: true, ...(await painelDados()) }, { headers: CORS });
  }
  // a função canal avisa as bets que corrigiu sozinha (x-bh-key = TIP_WEBHOOK_SECRET)
  if (url.searchParams.has('ctrl')) {
    if (!(secret && autorizado(req, url, 'ctrl', secret))) return new Response('não autorizado', { status: 401 });
    const b = await req.json().catch(() => ({})); return Response.json(await corrigidas(Array.isArray(b.ids) ? b.ids : []));
  }
  // leitura da odd nos prints (GitHub Actions, scripts/ler-print.mjs, token OIDC aud black-house-tipster)
  if (url.searchParams.has('print')) {
    if (!(await oidcOk(bearer(req), 'black-house-tipster')) && !(secret && autorizado(req, url, 'print', secret))) return new Response('não autorizado', { status: 401 });
    const op = url.searchParams.get('print');
    if (op === 'list') return Response.json((await printFila()).map((x: any) => ({ id: x.id, at: x.at })));
    if (op === 'img') {
      const it = (await printFila()).find((x: any) => x.id === url.searchParams.get('id')); if (!it) return new Response('não está na fila', { status: 404 });
      const f = await TG('getFile', { file_id: it.file }); if (!f?.result?.file_path) { await putCfg(`TIP_PRINT_${it.id}`, null); return new Response('arquivo sumiu', { status: 410 }); }
      return new Response((await fetch(`https://api.telegram.org/file/bot${await cfgV('TIP_BOT_TOKEN')}/${f.result.file_path}`)).body, { headers: { 'Content-Type': 'application/octet-stream' } });
    }
    if (op === 'ocr' && req.method === 'POST') { const b = await req.json(); return Response.json(await printOcr(String(b.id), Array.isArray(b.texts) ? b.texts.map(String) : [String(b.text ?? '')])); }
    return new Response('?', { status: 400 });
  }
  if (req.method === 'GET') {
    if (secret && autorizado(req, url, 'setup', secret)) {
      const a = await TG('setWebhook', { url: FN + 'tipster', secret_token: secret, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
      const b = await TG('setMyCommands', { commands: [{ command: 'menu', description: 'Seus canais e a rodada de cada um' }, { command: 'painel', description: 'Painel das bets (lucro, ROI, acerto)' }, { command: 'pendentes', description: 'Bets em aberto para marcar green/red' }, { command: 'planilha', description: 'Planilha das bets (CSV)' }, { command: 'resultados', description: 'Placar dos canais (hoje, 7 e 30 dias)' }, { command: 'bilhete', description: 'Bilhete pronto na 99play (script)' }] });
      const m = await TG('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Painel', web_app: { url: PAINEL } } });
      const me = await TG('getMe', {});
      return Response.json({ webhook: a.ok, comandos: b.ok, menu: m.ok, bot: me.result?.username ?? null, erro: a.ok ? null : a.description });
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
    const o: any = await route(text || (msg && imgOf(msg) ? ' ' : '/menu'), chat, cb ? undefined : msg);
    if (!o) return new Response('ok');
    const body = { chat_id: chat, text: o.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: o.kb };
    // telas do menu: edita a própria mensagem (o chat fica organizado); rodada e o resto: mensagem nova
    if (cb && !/^\/(rd |pd\b|bv \d+ n)/.test(text)) { const r = await TG('editMessageText', { ...body, message_id: cb.message.message_id }); if (r.ok || /not modified/i.test(r.description ?? '')) return new Response('ok'); }
    await TG('sendMessage', body);
  } catch (e) {
    console.error('tipster', e); await registraErro('tipster', e);
    await TG('sendMessage', { chat_id: chat, text: 'Deu erro aqui. Tente de novo em instantes.' });
  }
  return new Response('ok');
}));
