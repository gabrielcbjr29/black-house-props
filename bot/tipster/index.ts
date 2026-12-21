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
import { parseShare, parseShareX, trackLink, trackGen, affTemParam, refCurto, slugCasa, domCasa, refDoLink, oddDoPrint, oddDaLegenda, TIPOS, tipoDe, lucro, legsConferem } from '../../public/tipbet.js';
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
const admin = async () => (await cfgV('ALLOWED_CHATS')).split(',')[0]?.trim() ?? '';
const allowed = async () => (await cfgV('TIP_ALLOWED', await admin())).split(',').map(s => s.trim()).filter(Boolean);
// planilha ligada/desligada por pessoa (10/12, pedido do dono: os amigos escolhem); padrão = ligada
const planOn = async (chat: number | string) => (await cfgV(`TIP_PLAN_${chat}`, '1')) !== '0';

// ---------- canais do tipster ----------
// 10/12: cada pessoa só vê os próprios canais/grupos (canais.owner = chat). Os grupos criados no bot (cfg.soBets) só
// servem para as bets (print + link): on = false, a função canal nunca posta nem monta rodada neles.
type Canal = { id: number; title: string; owner: number; cfg: any };
const canais = async (chat: number | string): Promise<Canal[]> => ((await sb(`canais?ativo=eq.true&owner=eq.${+chat}&select=id,title,owner,cfg&order=id`)) ?? []).filter((k: any) => k.cfg?.entrega === 'bot');
const canal = async (id: string | number, chat: number | string) => (await canais(chat)).find(k => String(k.id) === String(id));
const soBets = (k?: Canal) => !!k?.cfg?.soBets;
const icon = (k: Canal) => k.cfg?.esporte === 'futebol' ? '⚽' : '🏀';
const B = (text: string, data: string) => ({ text, callback_data: data });
const isMan = (p: any) => ['man', 'manb', 'super'].includes(p?.band);

async function menu(chat: number) {
  const ks = await canais(chat), d = etDate(), plan = await planOn(chat), adm = String(chat) === await admin();
  const hoje: any[] = ks.length ? await sb(`channel_posts?date=eq.${d}&canal_id=in.(${ks.map(k => k.id).join(',')})&select=canal_id,status,share_code,band,profit`) ?? [] : [];
  const linha = (k: Canal) => { const all = hoje.filter(p => p.canal_id === k.id), xs = all.filter(p => !isMan(p)), mb = all.filter(isMan);
    const bets = mb.length ? `📸 ${mb.length} bet${mb.length > 1 ? 's' : ''} (${uu(mb.filter(p => p.band !== 'super').reduce((s, p) => s + (+p.profit || 0), 0))})` : '';
    if (!xs.length) return bets || 'nada hoje';
    const bil = xs.filter(p => p.share_code).length; // rodada: só a contagem (o placar é só das bets que o dono manda)
    return `${bets || '📸 nenhuma bet'} · rodada ${xs.length} (${bil} com bilhete)`; };
  return {
    text: `🗂️ <b>Seus grupos</b> · ${dm(d)}\n<blockquote>${ks.map(k => `${icon(k)} <b>${esc(k.title)}</b>: ${linha(k)}`).join('\n') || 'Nenhum grupo ainda. Toque em ➕ Novo grupo.'}</blockquote>\n📸 <b>Bet nova:</b> mande aqui o print + o link da bet (BR365, 99play ou uma casa sua em 🏠 Casas); eu pergunto o grupo, ponho o ref dele e devolvo no padrão do grupo.\n📝 <b>Esqueceu uma?</b> Mande só o print e toque em <b>Só planilhar</b>.\n📄 Planilha: <b>${plan ? 'ligada' : 'desligada'}</b>${plan ? '' : ' (as bets saem no padrão, mas não entram na planilha)'}`,
    kb: { inline_keyboard: [...ks.map(k => [B(`${icon(k)} ${k.title}`, `/cn ${k.id}`)]), [B('➕ Novo grupo', '/ng')], [B('🏠 Casas', '/ca'), B('🔗 Links', '/lk'), B('📝 Padrões', '/pa')],
      ...(plan ? [[{ text: '📊 Painel', web_app: { url: PAINEL } }, B('⏳ Pendentes', '/pd'), B('📄 Planilha', '/csv')]] : []),
      [B(plan ? '📄 Planilha: ✅ ligada' : '📄 Planilha: ⛔ desligada', '/pl'), B('📊 Placar geral', '/rs 0')],
      ...(ks.some(k => !soBets(k)) ? [[B('🎟️ Bilhete na 99play', '/bi')]] : []), ...(adm ? [[B('👥 Acessos', '/acessos'), B('🕸️ Rede de disparo', '/rw')]] : [])] },
  };
}
function cfgResumo(k: Canal) {
  const c = k.cfg ?? {};
  if (c.soBets) return `${c.esporte === 'futebol' ? 'Futebol' : 'NBA'} · grupo só das suas bets (print + link)\nRef BR365: ${esc(refCurto(c.ref365) ?? '—')} · Ref 99play: ${esc(refCurto(c.ref99) ?? '—')}${Object.keys(c.refs ?? {}).length ? ' · + casas extras (🔗 Links)' : ''}`;
  if (c.esporte === 'futebol') return `Futebol · gols mais/menos (jogo e 1º tempo) e ambas marcam, pela sequência dos dois times + ataque × defesa (sem EV)\nAté <b>${c.max ?? 10}</b> simples/dia (odd ${n2(c.oddMin ?? 1.4)}–${n2(c.oddMax ?? 2.3)}), 1 por jogo · 9 ligas + copas da UEFA\nCasa: 99play · legenda: ${c.tpl?.text ? 'padrão do canal' : 'padrão do bot'}`;
  const bingos = (c.bingos ?? [[5, 10], [10, 20], [20, 30], [30, 50], [50, 100]]).map((b: number[]) => `${b[0]}–${b[1]}`).join(', ');
  return `NBA · modo volume (sequência + matchup, sem EV)\nAté <b>${c.max ?? 10}</b> simples/dia (odd ${n2(c.oddMin ?? 1.4)}–${n2(c.oddMax ?? 2.3)}) + bingos ${bingos}\nCasa: 99play · legenda: ${c.tpl?.text ? 'padrão do canal' : 'padrão do bot'}`;
}
async function canalTela(id: string, chat: number) {
  const k = await canal(id, chat); if (!k) return { text: 'Canal não encontrado.', kb: { inline_keyboard: [[B('⬅️ Canais', '/menu')]] } };
  const d = etDate(), xs: any[] = await sb(`channel_posts?canal_id=eq.${k.id}&date=eq.${d}&select=id,kind,status,odd,band,legs,share_code,casa&order=id`) ?? [];
  const st = (p: any) => ({ green: '✅', red: '❌', void: '↩️' } as any)[p.status] ?? (isMan(p) ? '⏳' : p.share_code ? '🎟️' : '⏳');
  const lista = xs.map(p => `${st(p)} ${isMan(p) ? `📸 Bet #${p.id} · ${casaNome(p.casa)} · ${TIPOS[p.band].nome}${p.odd ? ` @${n2(+p.odd)}` : ''}` : p.kind === 'multipla' ? `🎰 Bingo @${n2(+p.odd)} (${(p.legs ?? []).length} pernas)` : `${esc(p.legs?.[0]?.name)} ${mkTxt(p.legs?.[0])} @${n2(+p.odd)}`}`).join('\n');
  return {
    text: `${icon(k)} <b>${esc(k.title)}</b>\n${cfgResumo(k)}\n\n<b>Hoje (${dm(d)})</b>${xs.length ? `\n<blockquote expandable>${lista}</blockquote>\n<i>⏳ link do jogo · 🎟️ bilhete pronto · ✅/❌ resultado</i>` : ': nada entregue ainda.'}`,
    kb: { inline_keyboard: soBets(k) ? [[B('📊 Resultados', `/rs ${k.id}`), B('📝 Padrões e refs', `/tp ${k.id}`)], ...(grupoOk(chat) ? [[B(`📡 Postagem no grupo${tgOn(k) ? ' ✅' : ''}`, `/ag ${k.id}`)]] : []), [B('✏️ Renomear', `/gr ${k.id}`), B('🗑️ Apagar grupo', `/ga ${k.id}`)], [B('⬅️ Grupos', '/menu')]]
      : [[B('📦 Rodada de hoje', `/rd ${k.id}`)], [B('🔁 Reenviar tudo de hoje', `/rd ${k.id} tudo`), B('📊 Resultados', `/rs ${k.id}`)], [B(`🎚️ Odd mínima ${n2(+(k.cfg?.oddMin ?? 1.4))}`, `/om ${k.id}`), B('📝 Padrão da legenda', `/tp ${k.id}`)], ...(grupoOk(chat) ? [[B(`📡 Postagem no grupo${tgOn(k) ? ' ✅' : ''}`, `/ag ${k.id}`)]] : []), [B('⬅️ Canais', '/menu')]] },
  };
}
// ---------- resultados ----------
async function resultados(id: string, chat: number) {
  const ks = await canais(chat), alvo = id === '0' ? ks : ks.filter(k => String(k.id) === id);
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
// 10/12, pedido do dono: dois padrões por casa, individual (cfg.tplBet[casa]) e bingo (cfg.tplBetB[casa]); ficam salvos até trocar.
// tok = casa (individual) ou casa + 'b' nas fixas ('365b', '99b') / casa + '.b' nas casas extras (bingo)
const LEG_B = /^(365|99)b$/;
const tokBingo = (tok: string) => /\.b$/.test(String(tok ?? '')) || LEG_B.test(String(tok ?? ''));
const tokCasa = (tok: string) => String(tok ?? '').replace(/\.b$/, '').replace(LEG_B, '$1');
const tokDe = (casa: string, bingo: boolean) => bingo ? casa + (CASA_NOME[casa] ? 'b' : '.b') : casa;
const tplKey = (tok: string) => tokBingo(tok) ? 'tplBetB' : 'tplBet';
const tokNome = (tok: string) => `${tokBingo(tok) ? '🎰 bingo' : '🎯 individual'} na ${casaNome(tokCasa(tok))}`;
// padrões e refs das bets por casa (as fixas + as casas da pessoa)
const betLinhas = (k: Canal, cs: Casa[]) => { const tb = k.cfg?.tplBet ?? {}, tbb = k.cfg?.tplBetB ?? {}, ok = (x: any) => x?.text ? '✅ salvo' : '—';
  return cs.map(c => `<b>${esc(c.nome)}</b> · 🎯 individual ${ok(tb[c.id])} · 🎰 bingo ${ok(tbb[c.id])} · ref ${refMostra(k, c.id)}`).join('\n'); };
const betBotoes = (k: Canal, cs: Casa[]) => { const refs = cs.map(c => B(`🔑 Ref ${c.nome}`, `/rf ${k.id} ${c.id}`));
  return [...cs.map(c => [B(`🎯 Individual ${c.nome}`, `/tb ${k.id} ${c.id}`), B(`🎰 Bingo ${c.nome}`, `/tb ${k.id} ${tokDe(c.id, true)}`)]),
    ...Array.from({ length: Math.ceil(refs.length / 2) }, (_, i) => refs.slice(2 * i, 2 * i + 2))]; };
async function tplTela(id: string, op: string | undefined, chat: number) {
  const k = await canal(id, chat); if (!k) return { text: 'Canal não encontrado.' };
  const cs = await casasAtivas(chat);
  if (soBets(k)) {
    return { text: `📝 <b>Padrões de ${esc(k.title)}</b>\n<blockquote>${betLinhas(k, cs)}</blockquote>\n<i>Bet com odd acima de 5 (ou marcada 🎰) usa o padrão de bingo; as outras, o individual. Casa nova: 🏠 Casas, no menu.</i>`,
      kb: { inline_keyboard: [...betBotoes(k, cs), [B('⬅️ Grupo', `/cn ${k.id}`)]] } };
  }
  if (op === 'reset') { await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, tpl: null } }) }); return { text: `↩️ ${esc(k.title)} voltou para a legenda padrão do bot.`, kb: { inline_keyboard: [[B('⬅️ Canal', `/cn ${k.id}`)]] } }; }
  if (op === 'novo') { await putCfg(`TIP_PEND_${chat}`, `tpl ${k.id}`);
    return { text: `📝 Mande agora <b>um post no padrão de ${esc(k.title)}</b> (foto com legenda ou só o texto; pode encaminhar do canal). Mantenha os emojis, a citação da sequência e o link.\nEu troco em cada entrada: a sequência (ou <code>{SEQUENCIA}</code>), <code>{ODD}</code>, <code>{JOGADOR}</code>, <code>{UNIDADE}</code> e todo link vira o link do jogo/bilhete.`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/tp ${k.id}`)]] } }; }
  const t = k.cfg?.tpl;
  return { text: `📝 <b>Padrões de ${esc(k.title)}</b>\n\n<b>Rodada do bot</b>: ${t?.text ? 'padrão do canal' : 'padrão do bot (🏀 NBA 🏀 / 💰 1 unidade / sequência / link)'}${t?.text ? `\n<blockquote expandable>${esc(t.text)}</blockquote>` : ''}\n\n<b>📸 Suas bets (print + link)</b>\n<blockquote>${betLinhas(k, cs)}</blockquote>`,
    kb: { inline_keyboard: [[B('📝 Novo padrão da rodada', `/tp ${k.id} novo`)], ...(t?.text ? [[B('↩️ Rodada no padrão do bot', `/tp ${k.id} reset`)]] : []),
      ...betBotoes(k, cs), [B('⬅️ Canal', `/cn ${k.id}`)]] } };
}
const casaOk = async (chat: number, casa: string) => (await casasAtivas(chat)).some(c => c.id === casa);
async function tplBetTela(id: string, tok: string, op: string | undefined, chat: number, rid?: string) {
  if (op && /^\d+$/.test(op)) { rid = op; op = undefined; } // vindo de uma bet: /tb <grupo> <tok> <bet>
  const k = await canal(id, chat), casa = tokCasa(tok), key = tplKey(tok); if (!k || !(await casaOk(chat, casa))) return { text: 'Canal ou casa não encontrado.' };
  const t = k.cfg?.[key]?.[casa], back = [B('⬅️ Padrões', `/tp ${k.id}`)];
  if (op === 'novo') { await putCfg(`TIP_PEND_${chat}`, `tplb ${k.id} ${tok}${rid ? ' ' + rid : ''}`); return { text: `📸 Cole (ou encaminhe) agora a mensagem no padrão <b>${tokNome(tok)}</b> de <b>${esc(k.title)}</b>. Todo link dela vira o link trackeado da bet. Fica salvo até você trocar.`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/tb ${k.id} ${tok}`)]] } }; }
  if (op === 'reset') { const tb = { ...(k.cfg?.[key] ?? {}) }; delete tb[casa]; await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, [key]: tb } }) }); return { text: `↩️ Padrão ${tokNome(tok)} apagado. Na próxima bet desse tipo eu peço de novo.`, kb: { inline_keyboard: [back] } }; }
  return { text: `📸 <b>Padrão ${tokNome(tok)}</b> · ${esc(k.title)}: ${t?.text ? `\n<blockquote expandable>${esc(t.text)}</blockquote>` : 'sem padrão ainda.'}`,
    kb: { inline_keyboard: [[B(t?.text ? '📝 Trocar o padrão' : '📝 Enviar o padrão', `/tb ${k.id} ${tok} novo${rid ? ' ' + rid : ''}`)], ...(t?.text ? [[B('🗑️ Apagar padrão', `/tb ${k.id} ${tok} reset`)]] : []), back] } };
}
async function refTela(id: string, casa: string, chat: number) {
  const k = await canal(id, chat); if (!k || !(await casaOk(chat, casa))) return { text: 'Canal ou casa não encontrado.' };
  await putCfg(`TIP_PEND_${chat}`, `ref ${k.id} ${casa}`);
  const como = refKey(casa) ? 'Cole o link de afiliado do grupo (ou só o ref) para trocar.'
    : 'Cole o <b>link de afiliado completo</b> do grupo nessa casa (com o parâmetro do ref, ex.: <code>?btag=…</code>, <code>?ref=…</code>) ou só o código. Eu ponho esses parâmetros no link de cada bet.';
  return { text: `🔑 Ref de <b>${esc(k.title)}</b> na <b>${esc(casaNome(casa))}</b>: ${refMostra(k, casa)}\n${como}`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/tp ${k.id}`)]] } };
}
// ---------- 🏠 Casas e 🔗 Links de afiliado (10/12, pedido do dono: rodar outras casas) ----------
async function casasTela(chat: number, op?: string, id?: string, ok?: string) {
  const xs = await casasDe(chat), back = [B('⬅️ Grupos', '/menu')];
  if (op === 'novo') { await putCfg(`TIP_PEND_${chat}`, 'cad'); return { text: '🏠 <b>Nova casa</b>\nMande o <b>nome da casa</b> (ex.: <code>Betano</code>).', kb: { inline_keyboard: [[B('✖️ Cancelar', '/ca')]] } }; }
  if (op === 'del' && id) {
    const c = xs.find(x => x.id === id && !x.off); if (!c) return casasTela(chat);
    if (ok !== 's') return { text: `🗑️ Tirar a <b>${esc(c.nome)}</b> das suas casas? Os links dela deixam de ser reconhecidos; as bets antigas ficam na planilha.`, kb: { inline_keyboard: [[B('🗑️ Sim, tirar', `/ca del ${c.id} s`), B('✖️ Não', '/ca')]] } };
    c.off = true; await putCfg(`TIP_CASAS_${chat}`, JSON.stringify(xs)); return casasTela(chat);
  }
  const extras = xs.filter(c => !c.off);
  return { text: `🏠 <b>Suas casas</b>\n<blockquote>BR365 · br365.io (fixa)\n99play · 99play (fixa)${extras.map(c => `\n${esc(c.nome)} · ${esc(c.dom ?? '')}`).join('')}</blockquote>\nO link da bet é reconhecido pelo site da casa. Em cada grupo, a casa precisa do seu link de afiliado (🔗 Links de afiliado).`,
    kb: { inline_keyboard: [[B('➕ Nova casa', '/ca novo'), B('🔗 Links de afiliado', '/lk')], ...extras.map(c => [B(`🗑️ Tirar ${c.nome}`, `/ca del ${c.id}`)]), back] } };
}
// pend 'cad' (nome) → 'cad2 <id> <nome>' (site)
async function casaCadastro(chat: number, pend: string, text: string) {
  const t = String(text ?? '').trim();
  if (pend === 'cad') {
    const nome = t.replace(/[<>&"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24), id = slugCasa(nome);
    if (!id) return { text: 'Nome inválido (use letras; não pode ser BR365 nem 99play). Mande o nome da casa.', kb: { inline_keyboard: [[B('✖️ Cancelar', '/ca')]] } };
    if ((await casasDe(chat)).some(c => c.id === id && !c.off)) { await putCfg(`TIP_PEND_${chat}`, null); return { text: `A ${esc(nome)} já está nas suas casas.`, kb: { inline_keyboard: [[B('🏠 Casas', '/ca')]] } }; }
    await putCfg(`TIP_PEND_${chat}`, `cad2 ${id} ${nome}`);
    return { text: `🌐 Agora mande o <b>site da ${esc(nome)}</b>, onde a bet abre (ex.: <code>betano.bet.br</code>) ou um link de uma bet dela.\n<i>Não mande link encurtado nem de afiliado de outro domínio: é pelo site que eu reconheço o link da bet.</i>`, kb: { inline_keyboard: [[B('✖️ Cancelar', '/ca')]] } };
  }
  const [, id, ...rest] = pend.split(' '), nome = rest.join(' '), dom = domCasa(t);
  if (!dom) return { text: 'Não achei o site. Mande algo como <code>betano.bet.br</code>.', kb: { inline_keyboard: [[B('✖️ Cancelar', '/ca')]] } };
  if (/(^|\.)(br365|99play)\./.test(dom + '.')) return { text: 'Essa já é uma casa fixa (BR365 / 99play). Mande o site da casa nova.', kb: { inline_keyboard: [[B('✖️ Cancelar', '/ca')]] } };
  await putCfg(`TIP_PEND_${chat}`, null);
  const xs = (await casasDe(chat)).filter(c => c.id !== id); xs.push({ id, nome, dom }); await putCfg(`TIP_CASAS_${chat}`, JSON.stringify(xs)); CASA_CACHE[id] = nome;
  const ks = await canais(chat);
  return { text: `✅ <b>${esc(nome)}</b> cadastrada (${esc(dom)}).\nAgora o <b>link de afiliado</b> de cada grupo na ${esc(nome)} (ou deixe para a 1ª bet: eu peço na hora):`,
    kb: { inline_keyboard: [...ks.map(k => [B(`🔑 ${k.title}`, `/rf ${k.id} ${id}`)]), [B('🏠 Casas', '/ca'), B('⬅️ Grupos', '/menu')]] } };
}
async function linksTela(chat: number, id?: string) {
  const ks = await canais(chat), cs = await casasAtivas(chat);
  if (id) { const k = ks.find(x => String(x.id) === id); if (!k) return linksTela(chat);
    return { text: `🔗 <b>Links de afiliado de ${esc(k.title)}</b>\n<blockquote>${cs.map(c => `${esc(c.nome)}: ${refMostra(k, c.id)}`).join('\n')}</blockquote>\nToque na casa para colar o link novo.`,
      kb: { inline_keyboard: [...Array.from({ length: Math.ceil(cs.length / 2) }, (_, i) => cs.slice(2 * i, 2 * i + 2).map(c => B(`🔑 ${c.nome}`, `/rf ${k.id} ${c.id}`))), [B('⬅️ Links', '/lk')]] } }; }
  return { text: `🔗 <b>Links de afiliado</b> (por grupo e casa)\n<blockquote>${ks.map(k => `${icon(k)} <b>${esc(k.title)}</b>: ${cs.map(c => `${esc(c.nome)} ${refMostra(k, c.id)}`).join(' · ')}`).join('\n') || 'Nenhum grupo ainda.'}</blockquote>\nEscolha o grupo para trocar ou pôr um link:`,
    kb: { inline_keyboard: [...ks.map(k => [B(`${icon(k)} ${k.title}`, `/lk ${k.id}`)]), [B('🏠 Casas', '/ca'), B('⬅️ Grupos', '/menu')]] } };
}
async function salvaTpl(chat: number, msg: any, pend: string) {
  const id = pend.split(' ')[1], k = await canal(id, chat); await putCfg(`TIP_PEND_${chat}`, null);
  if (!k) return { text: 'Canal não encontrado.' };
  const text = msg.caption ?? msg.text ?? '', ents = msg.caption_entities ?? msg.entities ?? [];
  if (!text.trim()) return { text: 'Não veio texto. Toque em 📝 Enviar novo padrão e mande o post de novo.', kb: { inline_keyboard: [[B('⬅️ Canal', `/cn ${k.id}`)]] } };
  await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, tpl: { text, entities: ents } } }) });
  return { text: `✅ Padrão de ${esc(k.title)} salvo (${ents.filter((e: any) => e.type === 'custom_emoji').length} emojis personalizados). Vale a partir da próxima rodada.`, kb: { inline_keyboard: [[B('⬅️ Canal', `/cn ${k.id}`)]] } };
}
// ---------- odd mínima das simples (06/12, pedido do dono: "quero trabalhar com odd mínima de 1.55") ----------
// Vale para as simples do canal (a pauta da coleta e a rodada já filtram); as pernas dos bingos seguem com o piso delas.
const OM_OPC = [1.4, 1.5, 1.55, 1.6, 1.65, 1.7, 1.8, 2];
async function oddTela(id: string, val: string | undefined, chat: number, todos = false) {
  const k = await canal(id, chat); if (!k || soBets(k)) return { text: 'Canal não encontrado.' };
  const back = [B('⬅️ Canal', `/cn ${k.id}`)];
  if (val === 'outro') { await putCfg(`TIP_PEND_${chat}`, `om ${k.id}`);
    return { text: `✏️ Mande a odd mínima de <b>${esc(k.title)}</b> (ex.: <code>1,57</code>).`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/om ${k.id}`)]] } }; }
  if (val) {
    const v = Math.round(parseFloat(val.replace(',', '.')) * 100) / 100;
    const alvo = todos ? (await canais(chat)).filter(c => !soBets(c)) : [k];
    const max = Math.min(...alvo.map(c => +(c.cfg?.oddMax ?? 2.3)));
    if (!(v >= 1.1 && v < max)) return { text: `⚠️ Odd mínima inválida: use um valor entre 1,10 e ${n2(max - .01)} (a máxima é ${n2(max)}).`, kb: { inline_keyboard: [[B('🎚️ Escolher de novo', `/om ${k.id}`)], back] } };
    for (const c of alvo) await sb(`canais?id=eq.${c.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...c.cfg, oddMin: v } }) });
    const outros = (await canais(chat)).filter(c => !soBets(c) && c.id !== k.id && +(c.cfg?.oddMin ?? 1.4) !== v);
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
  const k = await canal(id, chat); if (!k || soBets(k)) return { text: 'Canal não encontrado.' };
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
// casas extras (10/12): por pessoa em bot_config TIP_CASAS_<chat> = [{id, nome, dom, off?}]; apagar = off (o nome fica para as bets antigas)
type Casa = { id: string; nome: string; dom?: string; off?: boolean };
const CASA_CACHE: Record<string, string> = {};
async function casasDe(chat: number | string): Promise<Casa[]> {
  let xs: Casa[] = []; try { xs = JSON.parse(await cfgV(`TIP_CASAS_${chat}`, '[]')); } catch { /* lista vazia */ }
  if (!Array.isArray(xs)) xs = []; for (const c of xs) CASA_CACHE[c.id] = c.nome; return xs;
}
const casasAtivas = async (chat: number | string): Promise<Casa[]> => [{ id: '365', nome: 'BR365' }, { id: '99', nome: '99play' }, ...(await casasDe(chat)).filter(c => !c.off)];
const casaNome = (c: string) => CASA_NOME[c] ?? CASA_CACHE[c] ?? (c ? c[0].toUpperCase() + c.slice(1) : '—');
const refKey = (casa: string) => casa === '365' ? 'ref365' : casa === '99' ? 'ref99' : null;
const refDe = (k: Canal | undefined, casa: string) => { const rk = refKey(casa); return rk ? k?.cfg?.[rk] : k?.cfg?.refs?.[casa]; };
const cfgComRef = (cfg: any, casa: string, ref: string | null) => { const rk = refKey(casa); return rk ? { ...cfg, [rk]: ref } : { ...cfg, refs: { ...(cfg?.refs ?? {}), [casa]: ref } }; };
const refMostra = (k: Canal | undefined, casa: string) => esc(refCurto(refDe(k, casa)) ?? '—');
const codTxt = (sh: any) => sh.code ? `código <code>${esc(sh.code)}</code>` : `link <code>${esc(sh.host)}</code>`;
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
  const img = imgOf(msg), sh = parseShareX(urlsOf(msg), await casasAtivas(chat)), odd = oddDaLegenda(msg.caption ?? msg.text ?? '');
  if (!img && !sh) return null;
  const old = await betSt(chat), s: any = { src: msg.message_id };
  if (img) Object.assign(s, img); else if (old?.ph && !old.sh) Object.assign(s, { ph: old.ph, pt: old.pt, src: old.src });
  if (sh) s.sh = sh; else if (old?.sh && !old.ph) s.sh = old.sh;
  s.odd = odd ?? (!img || !sh ? old?.odd : null) ?? null;
  await putBet(chat, s);
  const plan = await planOn(chat);
  if (!s.sh) return { text: `📸 Print recebido. Agora mande o <b>link da bet</b> (BR365, 99play ou uma casa sua em 🏠 Casas).${plan ? '\n📝 Bet antiga ou sem link? Toque em <b>Só planilhar</b>: entra na planilha sem post.' : ''}`,
    kb: { inline_keyboard: [...(plan ? [[B('📝 Só planilhar (sem link)', '/bt sopl')]] : []), [B('✖️ Cancelar', '/bt x')]] } };
  if (!s.ph) return { text: `🔗 Link da ${esc(casaNome(s.sh.casa))} recebido (${codTxt(s.sh)}). Agora mande o <b>print da bet</b>.`, kb: { inline_keyboard: [[B('➡️ Sem print', '/bt semprint')], [B('✖️ Cancelar', '/bt x')]] } };
  return escolheCanal(s, chat);
}
// banda da bet: super (bônus) > marcada como bingo > pela odd (acima de 5 = bingo) > simples
const bandaDe = (s: any) => s.sup ? 'super' : s.bg ? 'manb' : s.odd ? tipoDe(s.odd) : 'man';
const DIAS = ['hoje', 'ontem', 'anteontem'];
async function escolheCanal(s: any, chat: number) {
  const ks = await canais(chat), band = bandaDe(s), T = TIPOS[band];
  const tipo = s.sup ? '⭐ Super odd (bônus, 1u)' : s.bg || s.odd ? `${T.nome} · ${n1(T.u)}u${s.bg && !s.odd ? ' (marcado)' : ''}` : 'tipo pela odd do print (até 5 = simples 1u; acima = bingo 0,1u)';
  if (!ks.length) return { text: '🗂️ Você ainda não tem grupo. Crie um e mande a bet de novo.', kb: { inline_keyboard: [[B('➕ Novo grupo', '/ng')], [B('🏠 Casas', '/ca'), B('🔗 Links de afiliado', '/lk')], [B('✖️ Cancelar', '/bt x')]] } };
  const cab = s.so ? `📝 <b>Só planilhar</b> (sem post e sem link)\n<blockquote>📸 print · ${esc(casaNome(s.casa ?? '99'))} · dia: <b>${DIAS[s.dd ?? 0]}</b> (${dm(etDate(-(s.dd ?? 0)))})${s.odd ? ` · @${n2(s.odd)}` : ''}\n${tipo}</blockquote>\nDe qual grupo é?`
    : `🎯 <b>Para qual grupo vai essa bet?</b>\n<blockquote>${s.ph ? '📸 print' : '— sem print'} · ${esc(casaNome(s.sh.casa))} · ${codTxt(s.sh)}${s.odd ? ` · @${n2(s.odd)}` : ''}\n${tipo}</blockquote>`;
  return { text: cab,
    kb: { inline_keyboard: [...ks.map(k => [B(`${icon(k)} ${k.title}${tgOn(k) ? ' 📡' : ''}`, `/bt ${k.id}`)]),
      ...(s.so ? [[B(`📅 Dia: ${DIAS[s.dd ?? 0]}`, '/bt dia'), B(`🏠 ${casaNome(s.casa ?? '99')}`, '/bt casa')]] : []),
      [B(s.bg ? '✅ É bingo' : '🎰 É bingo', '/bt bingo'), B(s.sup ? '✅ É super odd' : '⭐ É super odd', '/bt super')], [B('✖️ Cancelar', '/bt x')]] } };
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
  if (arg === 'super') { s.sup = !s.sup; if (s.sup) s.bg = false; await putBet(chat, s); return escolheCanal(s, chat); }
  if (arg === 'bingo') { s.bg = !s.bg; if (s.bg) s.sup = false; await putBet(chat, s); return escolheCanal(s, chat); }
  if (arg === 'semprint') { if (!s.sh) return { text: 'Falta o link da bet.' }; s.semPrint = true; await putBet(chat, s); return escolheCanal(s, chat); }
  if (arg === 'sopl') { if (!s.ph) return { text: 'Mande o print da bet primeiro.' }; if (!(await planOn(chat))) return { text: '📄 Sua planilha está desligada. Ligue no menu (📄 Planilha) para planilhar bets.' };
    s.so = true; s.casa ??= '99'; s.dd ??= 0; await putBet(chat, s); return escolheCanal(s, chat); }
  if (arg === 'dia') { s.dd = ((s.dd ?? 0) + 1) % DIAS.length; await putBet(chat, s); return escolheCanal(s, chat); }
  if (arg === 'casa') { const ids = (await casasAtivas(chat)).map(c => c.id); s.casa = ids[(ids.indexOf(s.casa ?? '99') + 1) % ids.length]; await putBet(chat, s); return escolheCanal(s, chat); }
  const k = await canal(arg, chat); if (!k) return { text: 'Grupo não encontrado.' };
  if (s.so) return planilhaSo(chat, k, s);
  if (!s.sh || (!s.ph && !s.semPrint)) return { text: 'Falta o print ou o link. Mande os dois.' };
  if (extra === 'sp') s.semTpl = true;
  if (extra === 'si') s.usaInd = true;
  return (await postaBet(chat, k, s)) ?? { text: `✅ Bet enviada para <b>${esc(k.title)}</b> (logo abaixo).` };
}
// 📝 Só planilhar (10/12, pedido do dono: "as vezes posso esquecer de fazer uma pelo bot e quero enviar ela dps"):
// só o print, sem link e sem post; entra na planilha no dia escolhido e vai para a leitura (odd e gabarito automático)
async function planilhaSo(chat: number, k: Canal, s: any) {
  const band = bandaDe(s), T = TIPOS[band], date = etDate(-(s.dd ?? 0));
  const [row] = await sb('channel_posts', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
    canal_id: k.id, date, kind: T.kind, band, odd: s.odd ?? null, stake: T.u, status: 'postada', legs: [], link: null,
    share_code: null, casa: s.casa ?? '99', owner_chat: chat, pkey: `man-${chat}-${s.src}`, posted_at: new Date().toISOString(),
    cap: JSON.stringify({ t: '', so: 1, esporte: k.cfg?.esporte === 'futebol' ? 'Futebol' : 'NBA' }),
    fids: { ph: s.ph, pt: s.pt ?? null, src: s.src, tm: !!(s.sup || s.bg) } }) });
  await putBet(chat, null); await putCfg(`TIP_PEND_${chat}`, null);
  await putCfg(`TIP_PRINT_${row.id}`, JSON.stringify({ file: s.ph, chat, at: Date.now() }));
  const c = await ctrlTela(row, k, `📝 Planilhada em <b>${esc(k.title)}</b> (${dm(date)}).`);
  const m = await TG('sendMessage', { chat_id: chat, text: c.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: c.kb, reply_parameters: { message_id: s.src, allow_sending_without_reply: true } });
  if (m.ok) await sb(`channel_posts?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ owner_msg_id: m.result.message_id }) });
  if (!row.odd) await putCfg(`TIP_PEND_${chat}`, `odd ${row.id}`);
  return { text: `📝 Bet planilhada em <b>${esc(k.title)}</b> (${dm(date)}). O controle está logo abaixo do print.` };
}
async function postaBet(chat: number, k: Canal, s: any, nota = '') {
  const casa = s.sh.casa, cn = esc(casaNome(casa)), ref = refDe(k, casa);
  if (!ref) { await putBet(chat, s); await putCfg(`TIP_PEND_${chat}`, `ref ${k.id} ${casa}`);
    return { text: `🔑 <b>${esc(k.title)}</b> ainda não tem o link de afiliado da <b>${cn}</b>.\nCole aqui o link de afiliado do grupo na ${cn} (${refKey(casa) ? 'ou só o ref, ex.: <code>vn8z3</code>' : 'o link completo, com o parâmetro do ref, ou só o código'}).`, kb: { inline_keyboard: [[B('✖️ Cancelar', '/bt x')]] } }; }
  // 10/12: bingo usa o padrão de bingo; individual (e super odd), o individual
  const band = bandaDe(s), T = TIPOS[band], bingo = band === 'manb', tok = tokDe(casa, bingo);
  const tplInd = k.cfg?.tplBet?.[casa], tpl = bingo && !s.usaInd ? k.cfg?.tplBetB?.[casa] : tplInd;
  if (!tpl?.text && !s.semTpl) { await putBet(chat, s); await putCfg(`TIP_PEND_${chat}`, `tplb ${k.id} ${tok}`);
    return { text: `📝 Falta o <b>padrão ${tokNome(tok)}</b> de ${esc(k.title)}.\nCole (ou encaminhe) agora uma mensagem nesse padrão, com o link. Eu salvo e uso em todas as próximas desse tipo: todo link do padrão vira o link trackeado.`,
      kb: { inline_keyboard: [...(bingo && tplInd?.text ? [[B('🎯 Usar o padrão individual desta vez', `/bt ${k.id} si`)]] : []), [B('➡️ Mandar só com o link desta vez', `/bt ${k.id} sp`)], [B('✖️ Cancelar', '/bt x')]] } }; }
  const url = s.sh.gen ? trackGen(s.sh, ref) : trackLink(s.sh, ref, await cfgV('DOM_99', 'https://99play.icu'));
  const cap = tplApply(tpl?.text ? tpl : { text: '' }, { url, linkText: '➡️ ABRA AQUI A BET PRONTA', rawUrls: true, odd: s.odd ? n2(s.odd) : undefined });
  const sent = s.ph
    ? await capEnvia(s.pt === 'doc' ? 'sendDocument' : 'sendPhoto', { chat_id: chat, [s.pt === 'doc' ? 'document' : 'photo']: s.ph, caption: cap.text, caption_entities: cap.entities }, 'caption')
    : await capEnvia('sendMessage', { chat_id: chat, text: cap.text, entities: cap.entities, link_preview_options: { is_disabled: true } }, 'text');
  if (!sent.ok) return { text: `⚠️ O Telegram não aceitou o post (${esc(sent.description)}). Tente de novo.` };
  await putBet(chat, null); await putCfg(`TIP_PEND_${chat}`, null);
  // 10/12: planilha desligada (escolha de cada pessoa): o post sai no padrão, mas nada é gravado
  if (!(await planOn(chat))) { const al = grupoOk(chat) ? (await alvos(k)).ks : [];
    return { text: `${nota ? nota + '\n' : ''}✅ Bet pronta acima (${esc(k.title)}). 📄 Planilha desligada: não planilhei.`, kb: { inline_keyboard: [...(al.length ? [[B((al.length > 1 ? `📤 Autorizar e postar nos ${al.length} grupos` : `📤 Autorizar e postar em ${al[0].cfg.tgTitle}`).slice(0, 60), `/pp ${k.id} ${sent.result?.message_id}`)]] : []), [B('📄 Ligar a planilha', '/pl')]] } }; }
  const [row] = await sb('channel_posts', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
    canal_id: k.id, date: etDate(), kind: T.kind, band, odd: s.odd ?? null, stake: T.u, status: 'postada', legs: [], link: url,
    share_code: s.sh.code ? (s.sh.rv ? 'R:' : '') + s.sh.code : null, casa, owner_chat: chat, pkey: `man-${chat}-${s.src}`, posted_at: new Date().toISOString(),
    cap: JSON.stringify({ t: cap.text, esporte: k.cfg?.esporte === 'futebol' ? 'Futebol' : 'NBA', ...(s.ph ? {} : { gab: 'sem print' }) }),
    fids: { ph: s.ph ?? null, pt: s.pt ?? null, out: sent.result?.message_id, src: s.src, ref, tm: !!(s.sup || s.bg) } }) });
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
  k ??= ((await sb(`canais?id=eq.${+p.canal_id}&select=id,title,owner,cfg`)) ?? [])[0]; const T = TIPOS[p.band] ?? TIPOS.man, aberto = p.status === 'postada', so = !!capJ(p).so;
  const odd = p.odd ? `<b>@${n2(+p.odd)}</b>` : p.fids?.ph ? '⏳ lendo a odd no print (alguns minutos)… ou mande a odd aqui (ex.: <code>1,74</code>)' : 'mande a odd aqui (ex.: <code>1,74</code>)';
  const gab = gabTxt(p), auto = (p.legs ?? []).length || (capJ(p).esporte === 'Futebol' && capJ(p).ocr);
  // 12/12: numa rede de disparo o 📤 vale para todos os grupos dela; mostra onde já foi e o que falta
  const gs = grpsDe(p), al = !so && p.link && grupoOk(p.owner_chat) ? (await alvos(k)).ks : [], falta = al.filter(x => !gs.some(g => mesmo(g.canal, x.id)));
  const ondeFoi = gs.map(g => esc(g.title ?? k?.cfg?.tgTitle ?? 'grupo')).join(', ');
  return {
    text: `${nota ? nota + '\n' : ''}📸 <b>${esc(k?.title ?? 'Canal')}</b> · ${casaNome(p.casa)} · #${p.id}\n<blockquote>${T.nome} · ${n1(T.u)}u${p.band === 'super' ? ' (bônus)' : ''}\nOdd: ${odd}\n${so || !p.link ? `📝 só planilha (${dm(p.date)}, sem post)` : `🔗 <a href="${esc(p.link)}">link trackeado</a> (ref ${esc(refCurto(p.fids?.ref) ?? '—')})${gs.length ? `\n📤 postado em ${ondeFoi} às ${hhmm(gs[0].at)}` : ''}`}\n${stTxt(p)}${gab ? '\n' + gab : ''}</blockquote>${aberto ? `\n${so ? '' : '☝️ ' + (falta.length ? `Toque em 📤 para eu postar ${al.length > 1 ? `nos ${falta.length} grupos` : 'no grupo'}, ou encaminhe o post acima. ` : gs.length ? '' : 'Encaminhe ou copie o post acima para o grupo. ')}${auto ? 'O resultado entra sozinho depois do jogo (ou marque aqui).' : 'Quando sair o resultado, marque aqui.'}` : ''}`,
    kb: { inline_keyboard: [
      aberto ? [B('✅ Green', `/bs ${p.id} g`), B('❌ Red', `/bs ${p.id} r`), B('↩️ Anulada', `/bs ${p.id} v`)] : [B('🔓 Reabrir', `/bs ${p.id} p`)],
      [B('✏️ Odd', `/bo ${p.id}`), B(`🔁 ${T.nome}`, `/bk ${p.id}`), B('🗑️', `/bd ${p.id}`)],
      ...(so || !p.link ? [] : [[B('📝 Trocar o padrão', `/tb ${p.canal_id} ${tokDe(p.casa, p.band === 'manb')} ${p.id}`), B('🔁 Refazer o post', `/rp ${p.id}`)]]),
      ...(aberto && falta.length ? [[B((al.length > 1 ? `📤 Autorizar e postar nos ${falta.length} grupos` : `📤 Autorizar e postar em ${falta[0].cfg.tgTitle}`).slice(0, 60), `/pp ${k!.id} ${p.fids?.out ?? 0} ${p.id}`)]] : []),
      ...(!so && p.link && gs.some(g => g.msg) && grupoOk(p.owner_chat) ? [[B((gs.length > 1 ? `✏️ Corrigir os posts nos ${gs.length} grupos` : `✏️ Corrigir o post em ${gs[0].title ?? k?.cfg?.tgTitle ?? 'grupo'}`).slice(0, 60), `/cg ${p.id}`)]] : []),
      [{ text: '📊 Painel', web_app: { url: PAINEL } }, B('⏳ Pendentes', '/pd')]] },
  };
}
// com chat: só a bet de quem pediu (cada pessoa mexe só nas suas)
const betRow = async (id: string | number, chat?: number) => ((await sb(`channel_posts?id=eq.${+id}&band=in.${BAND_SET}${chat != null ? `&owner_chat=eq.${+chat}` : ''}&select=*`)) ?? [])[0];
async function redesenhaCtrl(p: any, nota = '') {
  if (!p.owner_chat || !p.owner_msg_id) return;
  await casasDe(p.owner_chat);
  const c = await ctrlTela(p, undefined, nota);
  await TG('editMessageText', { chat_id: p.owner_chat, message_id: p.owner_msg_id, text: c.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: c.kb });
}
async function setStatus(id: string, op: string, chat?: number) {
  const p = await betRow(id, chat); if (!p) return null;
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
  if (cmd === '/pd') return pendentes(chat, a);
  const p = await betRow(a, chat); if (!p) return { text: 'Bet não encontrada (apagada?).' };
  if (cmd === '/bs') {
    const q = await setStatus(a, b, chat); if (!q) return { text: 'Bet não encontrada.' };
    if (q._semOdd) { await putCfg(`TIP_PEND_${chat}`, `odd ${p.id} ${b}`); return { text: `✏️ Para dar o green da #${p.id} preciso da odd. Mande a odd (ex.: <code>1,74</code>).` }; }
    return ctrlTela(q);
  }
  if (cmd === '/bq') { // marcado na lista de pendentes: atualiza a mensagem de controle e volta para a lista
    const q = await setStatus(a, b, chat); if (!q) return pendentes(chat);
    if (q._semOdd) { await putCfg(`TIP_PEND_${chat}`, `odd ${p.id} ${b}`); return { text: `✏️ Para dar o green da #${p.id} preciso da odd. Mande a odd (ex.: <code>1,74</code>).` }; }
    await redesenhaCtrl(q); return pendentes(chat);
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
async function pendentes(chat: number, cid?: string) {
  const ks = await canais(chat), ids = cid && cid !== '0' ? [cid] : ks.map(k => String(k.id));
  const xs: any[] = ids.length ? await sb(`channel_posts?canal_id=in.(${ids.join(',')})&band=in.${BAND_SET}&status=eq.postada&select=id,canal_id,date,band,odd,casa&order=id&limit=15`) ?? [] : [];
  const nome = (id: number) => ks.find(k => k.id === id)?.title ?? '?';
  return { text: xs.length ? `⏳ <b>Bets em aberto</b> (${xs.length})\n<blockquote>${xs.map(p => `#${p.id} · ${dm(p.date)} · ${esc(nome(p.canal_id))} · ${casaNome(p.casa)} · ${TIPOS[p.band]?.nome}${p.odd ? ` @${n2(+p.odd)}` : ' (sem odd)'}`).join('\n')}</blockquote>\nMarque o resultado:` : '✅ Nenhuma bet em aberto.',
    kb: { inline_keyboard: [...xs.map(p => [B(`#${p.id}`, `/bv ${p.id} n`), B('✅', `/bq ${p.id} g`), B('❌', `/bq ${p.id} r`), B('↩️', `/bq ${p.id} v`)]), [{ text: '📊 Painel', web_app: { url: PAINEL } }, B('⬅️ Canais', '/menu')]] } };
}
// planilha em CSV (abre no Excel/Sheets)
async function planilhaCsv(chat: number) {
  const ks = await canais(chat), xs: any[] = await sb(`channel_posts?canal_id=in.(${ks.map(k => k.id).join(',') || 0})&band=in.${BAND_SET}&select=id,canal_id,date,band,odd,stake,status,profit,casa,link&order=date,id`) ?? [];
  const st = (s: string) => ({ green: 'green', red: 'red', void: 'anulada', postada: 'pendente' } as any)[s] ?? s, nb = (x: any) => x == null ? '' : String(x).replace('.', ',');
  const lines = [['id', 'data', 'canal', 'casa', 'tipo', 'odd', 'unidades', 'resultado', 'lucro (u)', 'link'].join(';'),
    ...xs.map(p => [p.id, p.date.split('-').reverse().join('/'), ks.find(k => k.id === p.canal_id)?.title ?? '', casaNome(p.casa), TIPOS[p.band]?.nome ?? p.band, nb(p.odd), nb(p.stake), st(p.status), nb(p.profit), p.link ?? ''].map(v => `"${String(v).replace(/"/g, '""')}"`).join(';'))];
  const fd = new FormData(); fd.append('chat_id', String(chat)); fd.append('caption', `📄 Planilha das bets (${xs.length}). Abre no Excel ou no Google Sheets.`);
  fd.append('document', new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }), `bets-tipster-${etDate()}.csv`);
  await fetch(`https://api.telegram.org/bot${await cfgV('TIP_BOT_TOKEN')}/sendDocument`, { method: 'POST', body: fd });
  return null;
}
// respostas a pedidos pendentes da bet (ref do canal, padrão da bet, odd)
async function betPend(chat: number, msg: any, pend: string, text: string) {
  const [op, id, x, rid] = pend.split(' ');
  if (op === 'odd') {
    const m = /^\s*@?(\d{1,4}[.,]\d{1,2}|\d{1,3})\s*$/.exec(text); if (!m || imgOf(msg)) { await putCfg(`TIP_PEND_${chat}`, null); return undefined; }
    const odd = +m[1].replace(',', '.'); if (!(odd >= 1.01)) return { text: 'Odd inválida. Mande algo como 1,74.' };
    await putCfg(`TIP_PEND_${chat}`, null);
    const p = await betRow(id, chat); if (!p) return { text: 'Bet não encontrada.' };
    let q = await setOdd(p, odd); if (x && /^[grv]$/.test(x)) q = await setStatus(id, x, chat);
    await redesenhaCtrl(q);
    return { text: `✅ Odd @${n2(odd)} na bet #${p.id} (${TIPOS[q.band].nome} · ${n1(TIPOS[q.band].u)}u).` };
  }
  const k = await canal(id, chat), s = await betSt(chat);
  if (!k) { await putCfg(`TIP_PEND_${chat}`, null); return { text: 'Canal não encontrado.' }; }
  if (op === 'ref') {
    if (imgOf(msg) || parseShare(urlsOf(msg))) { await putCfg(`TIP_PEND_${chat}`, null); return undefined; } // é uma bet nova, não o ref
    // casas extras: guarda o link de afiliado inteiro (os parâmetros dele vão para o link da bet); fixas: só o ref
    const gen = !refKey(x), u0 = (urlsOf(msg).match(/https?:\/\/[^\s<>"]+/i) ?? [])[0];
    const ref = gen ? (u0 ? u0.replace(/[).,;]+$/, '') : refDoLink(text)) : refDoLink(urlsOf(msg));
    if (!ref) return { text: `Não achei o ref. Cole o link de afiliado${gen ? ' completo' : ' (com <code>ref=</code>)'} ou só o código.`, kb: { inline_keyboard: [[B('✖️ Cancelar', '/bt x')]] } };
    await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: cfgComRef(k.cfg, x, ref) }) });
    await putCfg(`TIP_PEND_${chat}`, null);
    const aviso = gen && !affTemParam(ref) ? '\n⚠️ Esse link não tem parâmetro de ref (?ref=, ?btag=…), então o link da bet vai sair sem o seu ref. Se for link encurtado, abra ele no navegador e cole o link completo.' : '';
    const nota = `🔑 Ref <b>${esc(refCurto(ref))}</b> salvo para ${esc(k.title)} na ${esc(casaNome(x))}.${aviso}`;
    const k2 = (await canal(id, chat))!; return s?.sh ? postaBet(chat, k2, s, nota) : { text: nota, kb: { inline_keyboard: [[B('⬅️ Padrões', `/tp ${k.id}`), B('🔗 Links', `/lk ${k.id}`)]] } };
  }
  if (op === 'tplb') { // x = '365' | '99' (individual) ou '365b' | '99b' (bingo)
    const text0 = msg.caption ?? msg.text ?? '', ents = msg.caption_entities ?? msg.entities ?? [], key = tplKey(x), casa = tokCasa(x);
    if (!text0.trim()) return { text: 'Não veio texto. Cole a mensagem do padrão (texto com o link).' };
    await sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg: { ...k.cfg, [key]: { ...(k.cfg?.[key] ?? {}), [casa]: { text: text0, entities: ents } } } }) });
    await putCfg(`TIP_PEND_${chat}`, null);
    const k2 = (await canal(id, chat))!, outro = tokDe(casa, !tokBingo(x)), falta = !k2.cfg?.[tplKey(outro)]?.[casa]?.text;
    // 12/12: padrão salvo no ⭐ de uma rede de disparo → copiado para os outros grupos da rede
    const rede = await redeDe(k.id), n = rede && mesmo(rede.base, k.id) ? await copiaPadroes(rede) : 0;
    const nota = `📝 Padrão ${tokNome(x)} de ${esc(k.title)} salvo (fica até você trocar).${n ? ` Copiado para os ${n} outros grupos da rede ${esc(rede!.nome)}.` : ''}`;
    // 11/12: veio de uma bet (📝 Trocar o padrão na mensagem de controle) → oferece refazer aquele post no padrão novo
    if (rid) return { text: `${nota}\nRefazer a bet #${rid} no padrão novo?`, kb: { inline_keyboard: [[B(`🔁 Refazer a bet #${rid}`, `/rp ${rid}`)], [B('⬅️ Padrões', `/tp ${k.id}`)]] } };
    return s?.sh ? postaBet(chat, k2, s, nota) : { text: nota + (falta ? `\nQuer salvar também o padrão ${tokNome(outro)}?` : ''),
      kb: { inline_keyboard: [...(falta ? [[B(`📝 Salvar o ${tokBingo(outro) ? '🎰 de bingo' : '🎯 individual'}`, `/tb ${k.id} ${outro} novo`)]] : []), [B('⬅️ Padrões', `/tp ${k.id}`)]] } };
  }
  return undefined;
}
// OCR do print (fila TIP_PRINT_<id>; o GitHub Actions lê com o tesseract e devolve o texto em ?print=ocr)
const printFila = async () => ((await sb(`bot_config?key=like.TIP_PRINT_*&select=key,value`)) ?? []).map((r: any) => { try { return { id: r.key.slice(10), ...JSON.parse(r.value) }; } catch { return null; } }).filter(Boolean);
// jogadores do dia (o mesmo bot.json que o gabarito do canal principal usa)
async function jogadores() {
  const d: any = await fetch('https://gabrielcbjr29.github.io/black-house-props/data/bot.json?t=' + Math.floor(Date.now() / 6e5)).then(r => r.ok ? r.json() : null).catch(() => null);
  const P = new Map<string, any>((d?.rows ?? []).map((r: any) => [String(r.id), { id: r.id, name: r.n, team: r.t, opp: r.o, game: r.g, tip: null }]));
  // 21/12: a liga inteira; quem não tinha linha naquela hora ficava "não achei a bet no print"
  const q: any = await fetch('https://gabrielcbjr29.github.io/black-house-props/data/seq.json?t=' + Math.floor(Date.now() / 6e5)).then(r => r.ok ? r.json() : null).catch(() => null);
  for (const [id, name, team] of q?.p ?? []) if (!P.has(String(id))) P.set(String(id), { id: String(id), name, team, opp: '', game: '', tip: null });
  return [...P.values()];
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
  if (c.esporte === 'Futebol') c.ocr = (ts.sort((a, b) => b.length - a.length)[0] ?? '').slice(0, 4000);
  else {
    const P = await jogadores(), opts = ts.map(t => ({ t, E: parseEntry(t, '', P) })).sort((a, b) => b.E.legs.length - a.E.legs.length);
    const best = opts.find(o => legsConferem(o.E.legs, +p.odd || o.E.odd)) ?? opts[0];
    c.ocr = (best?.t ?? '').slice(0, 4000);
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
  const ks: Canal[] = xs.length ? await sb(`canais?id=in.(${[...new Set(xs.map(p => +p.canal_id))].join(',')})&select=id,title,owner,cfg`) ?? [] : [], porChat = new Map<number, any[]>();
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
async function painelDados(uid: string) {
  const ks = await canais(uid);
  const bets: any[] = ks.length ? await sb(`channel_posts?canal_id=in.(${ks.map(k => k.id).join(',')})&band=in.${BAND_SET}&select=id,canal_id,date,band,odd,stake,status,profit,casa,link,posted_at&order=date,id`) ?? [] : [];
  const casas = Object.fromEntries((await casasDe(uid)).map(c => [c.id, c.nome]));
  return { at: new Date().toISOString(), hoje: etDate(), casas, canais: ks.map(k => ({ id: k.id, title: k.title, esporte: k.cfg?.esporte ?? 'nba' })), bets };
}

// ---------- grupos novos (10/12): cada pessoa cria os grupos das bets dela (só print + link; a função canal ignora: on = false) ----------
async function novoGrupo(chat: number, esporte?: string) {
  if (!esporte) return { text: '➕ <b>Novo grupo</b>\nDe qual esporte?', kb: { inline_keyboard: [[B('🏀 NBA', '/ng nba'), B('⚽ Futebol', '/ng fut')], [B('✖️ Cancelar', '/menu')]] } };
  await putCfg(`TIP_PEND_${chat}`, `ng ${esporte === 'fut' ? 'futebol' : 'nba'}`);
  return { text: `✏️ Mande o <b>nome do grupo</b> (ex.: <code>Odds Altas VIP</code>).`, kb: { inline_keyboard: [[B('✖️ Cancelar', '/menu')]] } };
}
async function criaGrupo(chat: number, esporte: string, nome: string) {
  await putCfg(`TIP_PEND_${chat}`, null);
  const title = nome.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!title || title.startsWith('/')) return { text: 'Nome inválido. Toque em ➕ Novo grupo e mande só o nome.' };
  // chat_id é obrigatório e único na tabela: um número negativo falso (o bot nunca posta nele)
  const [k] = await sb('canais', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
    title, owner: chat, ativo: true, chat_id: -(9_100_000_000_000 + Math.floor(Math.random() * 1e9)),
    cfg: { entrega: 'bot', soBets: true, on: false, esporte, multis: [] } }) });
  return { text: `✅ Grupo <b>${esc(title)}</b> criado. Na 1ª bet eu peço o ref e o padrão (individual e bingo) de cada casa, ou configure já:`,
    kb: { inline_keyboard: [[B('📝 Padrões e refs', `/tp ${k.id}`)], [B('⬅️ Grupos', '/menu')]] } };
}
// renomear e apagar (só os grupos de bets da própria pessoa; apagar = arquivar: as bets ficam na planilha)
async function grupoRenomeia(chat: number, id: string, nome?: string) {
  const k = await canal(id, chat); if (!k || !soBets(k)) { await putCfg(`TIP_PEND_${chat}`, null); return { text: 'Grupo não encontrado.' }; }
  if (nome == null) { await putCfg(`TIP_PEND_${chat}`, `gr ${k.id}`); return { text: `✏️ Mande o novo nome de <b>${esc(k.title)}</b>.`, kb: { inline_keyboard: [[B('✖️ Cancelar', `/cn ${k.id}`)]] } }; }
  await putCfg(`TIP_PEND_${chat}`, null);
  const title = nome.replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!title || title.startsWith('/')) return { text: 'Nome inválido.', kb: { inline_keyboard: [[B('⬅️ Grupo', `/cn ${k.id}`)]] } };
  await sb(`canais?id=eq.${k.id}&owner=eq.${+chat}`, { method: 'PATCH', body: JSON.stringify({ title }) });
  return canalTela(String(k.id), chat);
}
async function grupoApaga(chat: number, id: string, ok?: string) {
  const k = await canal(id, chat); if (!k || !soBets(k)) return { text: 'Grupo não encontrado.' };
  if (ok !== 's') return { text: `🗑️ Apagar o grupo <b>${esc(k.title)}</b>? Ele some do menu; as bets dele continuam na sua planilha (CSV).`, kb: { inline_keyboard: [[B('🗑️ Sim, apagar', `/ga ${k.id} s`), B('✖️ Não', `/cn ${k.id}`)]] } };
  await sb(`canais?id=eq.${k.id}&owner=eq.${+chat}`, { method: 'PATCH', body: JSON.stringify({ ativo: false }) });
  const m = await menu(chat); return { ...m, text: `🗑️ Grupo ${esc(k.title)} apagado.\n\n${m.text}` };
}
// 📝 atalho do menu: padrões de cada grupo (individual e bingo por casa)
async function padroesTela(chat: number) {
  const ks = await canais(chat);
  return { text: `📝 <b>Padrões das mensagens</b>\nEscolha o grupo para ver ou trocar o padrão de cada casa (🎯 individual e 🎰 bingo). Também dá para trocar direto numa bet: botão <b>📝 Trocar o padrão</b> na mensagem de controle, e depois <b>🔁 Refazer o post</b>.`,
    kb: { inline_keyboard: [...ks.map(k => [B(`${icon(k)} ${k.title}`, `/tp ${k.id}`)]), [B('⬅️ Grupos', '/menu')]] } };
}
// ---------- 🔁 refazer o post de uma bet no padrão atual (11/12, pedido do dono: "trocar o padrão da mensagem") ----------
// legenda da bet no padrão ATUAL do grupo (individual ou bingo da casa)
function capDaBet(p: any, k: Canal) {
  const tplInd = k.cfg?.tplBet?.[p.casa], tpl = p.band === 'manb' ? (k.cfg?.tplBetB?.[p.casa] ?? tplInd) : tplInd;
  return tplApply(tpl?.text ? tpl : { text: '' }, { url: p.link, linkText: '➡️ ABRA AQUI A BET PRONTA', rawUrls: true, odd: p.odd ? n2(+p.odd) : undefined });
}
// ✏️ corrige no grupo do Telegram o post que já foi (11/12, pedido do dono: "caso eu envie um padrão de escrita errado"):
// edita a mesma mensagem lá (não apaga nem posta de novo), com o padrão atual. Só com o toque do dono da bet.
async function corrigeGrupo(chat: number, rid: string) {
  const p = await betRow(rid, chat), gs = grpsDe(p).filter(g => g.msg); if (!gs.length || !p.link) return { text: 'Essa bet não foi postada em grupo.' };
  const k = await canal(p.canal_id, chat); if (!k) return { text: 'Grupo não encontrado.' };
  const { base } = await alvos(k), cap = capRede(p, k, base), ed = new Date().toISOString(), tb = [B('📝 Trocar o padrão', `/tb ${(base && temTpl(base, p) && mesmo(base.owner, chat) ? base : k).id} ${tokDe(p.casa, p.band === 'manb')} ${p.id}`)];
  const feitos: string[] = [], iguais: string[] = [], erros: string[] = [];
  for (const g of gs) {
    const nome = `<b>${esc(g.title ?? k.cfg?.tgTitle ?? 'grupo')}</b>`, alvo = { chat_id: g.chat, message_id: g.msg };
    const r = p.fids.ph ? await capEnvia('editMessageCaption', { ...alvo, caption: cap.text, caption_entities: cap.entities }, 'caption')
      : await capEnvia('editMessageText', { ...alvo, text: cap.text, entities: cap.entities, link_preview_options: { is_disabled: true } }, 'text');
    if (r.ok) { feitos.push(nome); g.ed = ed; } else if (/not modified/i.test(r.description ?? '')) iguais.push(nome); else erros.push(`${nome}: ${esc(r.description ?? 'erro')}`);
  }
  if (!feitos.length && !erros.length) return { text: `✅ O post em ${iguais.join(', ')} já está no padrão atual. Se o padrão está errado, toque em 📝 Trocar o padrão primeiro.`, kb: { inline_keyboard: [tb] } };
  if (feitos.length) { const grps = p.fids.grps ? p.fids.grps.map((g: any) => gs.find(x => mesmo(x.canal, g.canal)) ?? g) : undefined;
    const [q] = await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ cap: JSON.stringify({ ...capJ(p), t: cap.text }), fids: { ...p.fids, ...(grps ? { grps } : {}), grp: { ...p.fids.grp, ed } } }) });
    await redesenhaCtrl(q); }
  return { text: `${feitos.length ? `✏️ Post da bet #${p.id} corrigido em ${feitos.join(', ')}, no padrão atual.` : ''}${iguais.length ? `\nJá estava certo em ${iguais.join(', ')}.` : ''}${erros.length ? `\n⚠️ Não consegui corrigir em:\n${erros.join('\n')}\nSe a mensagem foi apagada lá, ela não volta; confira também se ainda sou admin.` : ''}`.trim(),
    ...(erros.length ? { kb: { inline_keyboard: [[B('🔁 Tentar de novo', `/cg ${p.id}`)]] } } : {}) };
}
async function refazPost(chat: number, rid: string) {
  const p = await betRow(rid, chat); if (!p || !p.link) return { text: 'Bet não encontrada (ou é só planilha, sem post).' };
  const k = await canal(p.canal_id, chat); if (!k) return { text: 'Grupo não encontrado.' };
  const cap = capRede(p, k, (await alvos(k)).base);
  const sent = p.fids?.ph
    ? await capEnvia(p.fids.pt === 'doc' ? 'sendDocument' : 'sendPhoto', { chat_id: chat, [p.fids.pt === 'doc' ? 'document' : 'photo']: p.fids.ph, caption: cap.text, caption_entities: cap.entities }, 'caption')
    : await capEnvia('sendMessage', { chat_id: chat, text: cap.text, entities: cap.entities, link_preview_options: { is_disabled: true } }, 'text');
  if (!sent.ok) return { text: `⚠️ O Telegram não aceitou o post (${esc(sent.description)}).` };
  const [q] = await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ cap: JSON.stringify({ ...capJ(p), t: cap.text }), fids: { ...p.fids, out: sent.result?.message_id } }) });
  await redesenhaCtrl(q);
  const gs = grpsDe(p).filter(g => g.msg), onde = gs.length > 1 ? `${gs.length} grupos` : (gs[0]?.title ?? k.cfg?.tgTitle ?? 'grupo');
  if (gs.length && grupoOk(chat)) return { text: `🔁 Bet #${p.id} refeita acima, no padrão atual.\nEla já está postada em <b>${esc(onde)}</b>. Corrigir lá também? (edito a mesma mensagem, sem postar de novo)`,
    kb: { inline_keyboard: [[B(`✏️ Corrigir em ${onde}`.slice(0, 60), `/cg ${p.id}`)]] } };
  return { text: `🔁 Bet #${p.id} refeita acima, no padrão atual de ${esc(k.title)}.` };
}
// ---------- 📡 postagem direto no grupo (11/12, pedido do dono) ----------
// O bot vira admin de um grupo/canal do Telegram e a pessoa liga esse chat a um grupo dela (cfg.tgChat/tgTitle/tgOn).
// Cada bet montada ganha "📤 Autorizar e postar": só com o toque o bot copia o post (print + legenda no padrão) para lá.
let BOT_ID: number | null = null;
const botId = async () => BOT_ID ??= (await TG('getMe', {})).result?.id ?? null;
// 11/12 (pedido do dono): a postagem no grupo só vale para quem está em TIP_GRUPO_OK (ids por vírgula; padrão = só o dono).
// Carregada no começo de cada requisição (grupoLib); quem não está não vê o 📡, nem o 📤, e o bot não oferece vínculo.
let GRUPO_OK = new Set<string>();
const grupoLib = async () => (GRUPO_OK = new Set((await cfgV('TIP_GRUPO_OK', await admin())).split(',').map(s => s.trim()).filter(Boolean)));
const grupoOk = (chat: number | string) => GRUPO_OK.has(String(chat));
function tgOn(k?: Canal) { return !!(k?.cfg?.tgChat && k?.cfg?.tgOn !== false && grupoOk(k.owner)); }
const patchCfg = (k: Canal, cfg: any) => sb(`canais?id=eq.${k.id}`, { method: 'PATCH', body: JSON.stringify({ cfg }) });
// ---------- 🕸️ Rede de disparo (12/12, pedido do dono: "toda vez que autorizarmos uma tip o bot vai disparar nos 3") ----------
// bot_config.TIP_REDES = [{id, nome, base, grupos}]: o 📤 de uma bet de QUALQUER grupo da rede posta a MESMA mensagem em todos
// os grupos dela com postagem ligada. O texto sai no padrão do ⭐ (base) para a casa da bet, senão no do grupo da bet; os
// padrões do ⭐ são copiados para os outros (ao entrar, ao salvar no ⭐ e no 🔄). Só o dono (admin) monta as redes.
type Rede = { id: string; nome: string; base: number; grupos: number[] };
const redes = async (): Promise<Rede[]> => { try { const x = JSON.parse(await cfgV('TIP_REDES', '[]')); return Array.isArray(x) ? x : []; } catch { return []; } };
const salvaRedes = (xs: Rede[]) => putCfg('TIP_REDES', JSON.stringify(xs));
const mesmo = (a: unknown, b: unknown) => String(a) === String(b);
const redeDe = async (id: number | string) => (await redes()).find(r => r.grupos.some(g => mesmo(g, id)));
const canalId = async (id: number | string): Promise<Canal | undefined> => ((await sb(`canais?id=eq.${+id}&ativo=eq.true&select=id,title,owner,cfg`)) ?? [])[0];
// grupos que recebem o 📤 de uma bet de k: a rede inteira (só os com postagem ligada), senão só o próprio k
async function alvos(k?: Canal): Promise<{ ks: Canal[]; rede?: Rede; base?: Canal }> {
  if (!k) return { ks: [] };
  const r = await redeDe(k.id); if (!r) return { ks: tgOn(k) ? [k] : [] };
  const all = (await Promise.all(r.grupos.map(g => mesmo(g, k.id) ? k : canalId(g)))).filter(Boolean) as Canal[];
  return { ks: all.filter(tgOn), rede: r, base: all.find(x => mesmo(x.id, r.base)) };
}
const temTpl = (c: Canal | undefined, p: any) => !!(c?.cfg?.tplBet?.[p.casa]?.text || (p.band === 'manb' && c?.cfg?.tplBetB?.[p.casa]?.text));
const capRede = (p: any, k: Canal, base?: Canal) => capDaBet(p, base && temTpl(base, p) ? base : k);
// onde a bet já foi postada: fids.grps (lista, desde 12/12) ou o fids.grp antigo (um grupo só)
const grpsDe = (p: any): any[] => p?.fids?.grps ?? (p?.fids?.grp ? [{ canal: p.canal_id, ...p.fids.grp }] : []);
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
async function copiaPadroes(r: Rede) {
  const base = await canalId(r.base); if (!base) return 0;
  let n = 0;
  for (const g of r.grupos) { if (mesmo(g, base.id)) continue; const m = await canalId(g); if (!m) continue;
    await patchCfg(m, { ...m.cfg, tplBet: { ...(m.cfg?.tplBet ?? {}), ...(base.cfg?.tplBet ?? {}) }, tplBetB: { ...(m.cfg?.tplBetB ?? {}), ...(base.cfg?.tplBetB ?? {}) } }); n++; }
  return n;
}
const gruposBets = async (): Promise<Canal[]> => ((await sb('canais?ativo=eq.true&select=id,title,owner,cfg&order=id')) ?? []).filter((k: any) => k.cfg?.entrega === 'bot' && k.cfg?.soBets);
async function redeTela(chat: number, a?: string, b?: string, c?: string) {
  if (!mesmo(chat, await admin())) return menu(chat);
  const xs = await redes(), back = [B('⬅️ Redes', '/rw')];
  const dono = async (k: Canal) => mesmo(k.owner, chat) ? '' : ` (de ${esc(await cfgV(`TIP_NOME_${k.owner}`, String(k.owner)))})`;
  if (!a) return { text: `🕸️ <b>Redes de disparo</b>\nNuma rede, um toque no <b>📤 Autorizar e postar</b> de uma bet de qualquer grupo dela posta a <b>mesma mensagem</b> em todos os grupos da rede, no padrão do ⭐.\n<blockquote>${xs.map(r => `🕸️ <b>${esc(r.nome)}</b>: ${r.grupos.length} grupos`).join('\n') || 'Nenhuma rede ainda.'}</blockquote>`,
    kb: { inline_keyboard: [...xs.map(r => [B(`🕸️ ${r.nome}`, `/rw ${r.id}`)]), [B('➕ Nova rede', '/rw n')], [B('⬅️ Grupos', '/menu')]] } };
  const livres = async () => { const usados = new Set(xs.flatMap(r => r.grupos.map(String))); return (await gruposBets()).filter(k => !usados.has(String(k.id))); };
  if (a === 'n') {
    if (!b) { const ls = await livres(); return { text: '🕸️ <b>Nova rede</b>\nEscolha o grupo <b>⭐ principal</b>: o padrão dele vale para todos os grupos da rede.', kb: { inline_keyboard: [...await Promise.all(ls.map(async k => [B(`${icon(k)} ${k.title}${await dono(k)}`.slice(0, 60), `/rw n ${k.id}`)])), back] } }; }
    const k = (await livres()).find(x => mesmo(x.id, b)); if (!k) return redeTela(chat);
    const r = { id: Date.now().toString(36), nome: k.title.slice(0, 40), base: k.id, grupos: [k.id] }; await salvaRedes([...xs, r]); return redeTela(chat, r.id, 'a');
  }
  const r = xs.find(x => x.id === a); if (!r) return redeTela(chat);
  if (b === 'a') {
    if (!c) { const ls = await livres(); return { text: `➕ <b>Adicionar à rede ${esc(r.nome)}</b>\nOs padrões do ⭐ são copiados para o grupo que entrar.${ls.length ? '' : '\n<i>Todos os grupos já estão numa rede.</i>'}`, kb: { inline_keyboard: [...await Promise.all(ls.map(async k => [B(`${icon(k)} ${k.title}${await dono(k)}`.slice(0, 60), `/rw ${r.id} a ${k.id}`)])), [B('✅ Pronto', `/rw ${r.id}`)]] } }; }
    if ((await livres()).some(k => mesmo(k.id, c))) { r.grupos.push(+c); await salvaRedes(xs); await copiaPadroes(r); }
    return redeTela(chat, r.id, 'a');
  }
  if (b === 'r' && c) { r.grupos = r.grupos.filter(g => !mesmo(g, c)); if (mesmo(r.base, c)) r.base = r.grupos[0];
    await salvaRedes(r.grupos.length ? xs : xs.filter(x => x.id !== r.id)); return r.grupos.length ? redeTela(chat, r.id) : redeTela(chat); }
  if (b === 'b' && c && r.grupos.some(g => mesmo(g, c))) { r.base = +c; await salvaRedes(xs); }
  let nota = '';
  if (b === 's') nota = `🔄 Padrões do ⭐ copiados para ${await copiaPadroes(r)} grupo(s).\n`;
  if (b === 'x') { if (c !== 's') return { text: `🗑️ Apagar a rede <b>${esc(r.nome)}</b>? Os grupos e os padrões ficam; só o disparo em conjunto para.`, kb: { inline_keyboard: [[B('🗑️ Sim, apagar', `/rw ${r.id} x s`), B('✖️ Não', `/rw ${r.id}`)]] } };
    await salvaRedes(xs.filter(x => x.id !== r.id)); return redeTela(chat); }
  const ks = (await Promise.all(r.grupos.map(canalId))).filter(Boolean) as Canal[];
  const casasTpl = (k: Canal) => Object.keys(k.cfg?.tplBet ?? {}).filter(x => k.cfg.tplBet[x]?.text).map(casaNome).join(', ');
  const linhas = await Promise.all(ks.map(async k => `${mesmo(k.id, r.base) ? '⭐ ' : ''}<b>${esc(k.title)}</b>${await dono(k)} · ${k.cfg?.tgChat ? `📡 ${esc(k.cfg.tgTitle ?? 'grupo')} ${tgOn(k) ? '✅' : '⏸️'}` : '⚠️ sem grupo do Telegram ligado (fica de fora)'}${mesmo(k.id, r.base) ? `\n   padrão: ${casasTpl(k) || '<b>nenhum salvo ainda</b> (vale o do grupo da bet)'}` : ''}`));
  return { text: `${nota}🕸️ <b>Rede ${esc(r.nome)}</b>\n<blockquote>${linhas.join('\n')}</blockquote>\nUm toque no 📤 de uma bet de qualquer um desses grupos posta a mesma mensagem nos que têm 📡 ✅. Toque no nome para virar ⭐ (o padrão dele vale para todos).`,
    kb: { inline_keyboard: [...ks.map(k => [B(`${mesmo(k.id, r.base) ? '⭐' : '☆'} ${k.title}`.slice(0, 40), `/rw ${r.id} b ${k.id}`), B('➖ Tirar', `/rw ${r.id} r ${k.id}`)]),
      [B('➕ Adicionar grupo', `/rw ${r.id} a`), B('🔄 Copiar padrões do ⭐', `/rw ${r.id} s`)], [B('🗑️ Apagar rede', `/rw ${r.id} x`), ...back]] } };
}
async function postGrupoTela(id: string, chat: number, op?: string) {
  const k = await canal(id, chat); if (!k) return { text: 'Grupo não encontrado.' };
  const back = [B('⬅️ Grupo', `/cn ${k.id}`)];
  if (op === 'on' || op === 'off') { await patchCfg(k, { ...k.cfg, tgOn: op === 'on' }); return postGrupoTela(id, chat); }
  if (op === 'rm') { const c = { ...k.cfg }; delete c.tgChat; delete c.tgTitle; delete c.tgTipo; delete c.tgOn; await patchCfg(k, c); return postGrupoTela(id, chat); }
  if (op === 'vinc') { await putCfg(`TIP_PEND_${chat}`, `vinc ${k.id}`);
    return { text: `🔗 <b>Ligar ${esc(k.title)} a um grupo ou canal do Telegram</b>\n1. Adicione o bot como <b>administrador</b> do grupo/canal, com permissão de enviar mensagens (no canal: <b>Publicar mensagens</b>).\n2. Assim que eu virar admin, chego aqui perguntando qual grupo seu é.\n\n<b>Já sou admin?</b>\n• Grupo: mande <code>/vincular</code> lá no grupo (eu apago a mensagem).\n• Canal: encaminhe aqui qualquer post do canal.`, kb: { inline_keyboard: [back] } }; }
  if (k.cfg?.tgChat) return { text: `📡 <b>Postagem no grupo</b> · ${esc(k.title)}\nLigado a: <b>${esc(k.cfg.tgTitle ?? 'grupo')}</b>\nStatus: ${tgOn(k) ? '✅ ligada' : '⏸️ pausada'}\n\nCada bet montada para ${esc(k.title)} ganha o botão <b>📤 Autorizar e postar</b>. Só depois do seu toque eu posto lá, no padrão do grupo.${k.cfg.tgTipo === 'channel' ? `\n\n${AVISO_CANAL}` : ''}`,
    kb: { inline_keyboard: [[tgOn(k) ? B('⏸️ Pausar', `/ag ${k.id} off`) : B('▶️ Ligar', `/ag ${k.id} on`), B('🔗 Trocar o grupo', `/ag ${k.id} vinc`)], [B('📝 Padrões das mensagens', `/tp ${k.id}`)], [B('❌ Desligar deste grupo', `/ag ${k.id} rm`)], back] } };
  return { text: `📡 <b>Postagem no grupo</b> · ${esc(k.title)}: <b>não ligada</b>\nLigue a um grupo ou canal do Telegram onde eu sou admin: cada bet chega com o botão <b>📤 Autorizar e postar</b> e eu posto lá só depois do seu toque. Só os grupos que você ligar.`,
    kb: { inline_keyboard: [[B('🔗 Ligar a um grupo/canal', `/ag ${k.id} vinc`)], back] } };
}
async function vincula(chat: number, k: Canal, tg: { id: number; title?: string; type?: string }) {
  await putCfg(`TIP_PEND_${chat}`, null);
  const back = { inline_keyboard: [[B('📡 Postagem no grupo', `/ag ${k.id}`)]] }, nome = esc(tg.title ?? 'esse chat');
  // canal do sistema: nunca o do gabarito (onde não se posta) nem o de outra pessoa; o do próprio dono pode
  // (11/12, pedido do dono: as bets dele no GREENDOG, junto com as entradas automáticas)
  const sis: any[] = (await sb(`canais?chat_id=eq.${+tg.id}&select=id,owner,cfg`)) ?? [];
  if (sis.some(s => s.cfg?.gabarito || String(s.owner) !== String(chat))) return { text: `⛔ ${nome} é um canal do sistema que não recebe post do bot. Não ligo.`, kb: back };
  const eu = await TG('getChatMember', { chat_id: tg.id, user_id: chat });
  if (!['creator', 'administrator'].includes(eu.result?.status)) return { text: `⛔ Você precisa ser admin de ${nome} para ligar.`, kb: back };
  const bot = await TG('getChatMember', { chat_id: tg.id, user_id: await botId() });
  if (bot.result?.status !== 'administrator' || (tg.type === 'channel' && !bot.result?.can_post_messages)) return { text: `⛔ Ainda não sou admin de ${nome} com permissão de ${tg.type === 'channel' ? 'publicar' : 'enviar'} mensagens. Ajuste lá e tente de novo.`, kb: back };
  await patchCfg(k, { ...k.cfg, tgChat: tg.id, tgTitle: (tg.title ?? 'grupo').slice(0, 60), tgTipo: tg.type ?? null, tgOn: true });
  await putCfg(`TIP_VINC_${chat}`, null);
  return { text: `✅ <b>${esc(k.title)}</b> ligado a <b>${nome}</b>. Na próxima bet desse grupo aparece o botão 📤 Autorizar e postar.${tg.type === 'channel' ? `\n\n${AVISO_CANAL}` : ''}`, kb: { inline_keyboard: [[B('📡 Postagem no grupo', `/ag ${k.id}`)], [B('⬅️ Grupos', '/menu')]] } };
}
// virei admin (my_chat_member) ou alguém mandou /vincular no grupo: pergunta no privado qual grupo da pessoa é
async function ofereceVinculo(uid: number, c: any) {
  await putCfg(`TIP_VINC_${uid}`, JSON.stringify({ id: c.id, title: c.title ?? 'grupo', type: c.type, at: Date.now() }));
  const ks = await canais(uid);
  await TG('sendMessage', { chat_id: uid, parse_mode: 'HTML', text: `📡 Sou admin de <b>${esc(c.title ?? 'um grupo')}</b>.\nLigar a postagem nele (sempre com a sua autorização em cada bet) para qual grupo seu?`,
    reply_markup: { inline_keyboard: [...ks.map(k => [B(`${icon(k)} ${k.title}`, `/vc ${k.id}`)]), [B('✖️ Agora não', '/menu')]] } });
}
async function chatMembro(m: any) {
  const st = m.new_chat_member?.status, uid = m.from?.id, c = m.chat;
  if (!c || c.type === 'private') return;
  if (st === 'administrator') { if (uid && grupoOk(uid)) await ofereceVinculo(uid, c); return; }
  if (['left', 'kicked', 'member', 'restricted'].includes(st)) { // perdi o admin: avisa quem tinha ligado
    for (const k of (await sb(`canais?cfg->>tgChat=eq.${+c.id}&ativo=eq.true&select=id,title,owner,cfg`)) ?? [])
      await TG('sendMessage', { chat_id: k.owner, parse_mode: 'HTML', text: `⚠️ Não sou mais admin de <b>${esc(c.title ?? 'grupo')}</b>: a postagem de ${esc(k.title)} lá parou. Me adicione de novo como admin para voltar.` });
  }
}
const AVISO_CANAL = '⚠️ Em <b>canal</b> o Telegram não deixa bot usar emoji personalizado (só no privado, em grupo e supergrupo): lá eles saem como emoji comum. Para sair igual ao privado, use um grupo/supergrupo no lugar do canal.';
// 📤 autorizado: posta a bet no grupo ligado
async function postaGrupo(chat: number, cid: string, mid: string, rid?: string) {
  const k = await canal(cid, chat); if (!k) return { text: 'Grupo não encontrado.' };
  const { ks, base } = await alvos(k);
  if (!ks.length) return { text: k.cfg?.tgChat ? '⏸️ A postagem está pausada nesse grupo.' : 'Esse grupo não tem postagem ligada.', kb: { inline_keyboard: [[B('📡 Postagem no grupo', `/ag ${k.id}`)]] } };
  const p = rid ? await betRow(rid, chat) : null, flag = `TIP_PP_${chat}_${mid}`;
  let feitos: any[] = p ? grpsDe(p) : [];
  if (!p) { const v = await cfgV(flag); if (v) { try { const x = JSON.parse(v); feitos = Array.isArray(x) ? x : [{ canal: k.id }]; } catch { feitos = [{ canal: k.id }]; } } }
  const falta = ks.filter(x => !feitos.some(g => mesmo(g.canal, x.id)));
  if (!falta.length) return { text: `✅ Essa bet já foi postada em ${ks.map(x => `<b>${esc(x.cfg.tgTitle)}</b>`).join(', ')}.` };
  const out = +(p?.fids?.out ?? mid); if (!out) return { text: 'Não achei o post dessa bet. Toque em 🔁 Refazer o post e autorize de novo.' };
  // 11/12: emoji personalizado só vale em mensagem ENVIADA pelo bot (dono com Premium; privado, grupo e supergrupo, canal fora):
  // com a bet gravada o post sai direto; sem ela (planilha desligada), cópia do privado como antes.
  // 12/12: numa rede, a MESMA mensagem (padrão do ⭐) vai para todos os grupos dela
  const cap = p?.link ? capRede(p, k, base) : null;
  const envia = (dest: number | string) => !cap ? TG('copyMessage', { chat_id: dest, from_chat_id: chat, message_id: out })
    : p.fids?.ph ? capEnvia(p.fids.pt === 'doc' ? 'sendDocument' : 'sendPhoto', { chat_id: dest, [p.fids.pt === 'doc' ? 'document' : 'photo']: p.fids.ph, caption: cap.text, caption_entities: cap.entities }, 'caption')
    : capEnvia('sendMessage', { chat_id: dest, text: cap.text, entities: cap.entities, link_preview_options: { is_disabled: true } }, 'text');
  const ok: any[] = [], erros: string[] = [];
  for (const x of falta) {
    let r = await envia(x.cfg.tgChat);
    if (!r.ok && r.parameters?.migrate_to_chat_id) { // o grupo virou supergrupo: o id muda
      x.cfg = { ...x.cfg, tgChat: r.parameters.migrate_to_chat_id }; await patchCfg(x, x.cfg); r = await envia(x.cfg.tgChat); }
    if (r.ok) ok.push({ canal: x.id, title: x.cfg.tgTitle, tipo: x.cfg.tgTipo ?? null, chat: x.cfg.tgChat, msg: r.result?.message_id, at: new Date().toISOString() });
    else erros.push(`<b>${esc(x.cfg.tgTitle)}</b>: ${esc(r.description ?? 'erro')}`);
  }
  const grps = [...feitos, ...ok];
  if (ok.length) {
    if (p) { const [q] = await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ fids: { ...p.fids, grps, grp: grps.find(g => mesmo(g.canal, k.id)) ?? grps[0] } }) }); await redesenhaCtrl(q); }
    else await putCfg(flag, JSON.stringify(grps));
  }
  const semEmoji = ok.some(g => g.tipo === 'channel') && cap?.entities?.some((e: any) => e.type === 'custom_emoji');
  return { text: `${ok.length ? `📤 Postado em ${ok.map(g => `<b>${esc(g.title)}</b>`).join(', ')}.` : ''}${erros.length ? `\n⚠️ Não consegui postar em:\n${erros.join('\n')}\nConfira se sou admin com permissão de enviar mensagens.` : ''}${semEmoji ? `\n${AVISO_CANAL}` : ''}`.trim(),
    ...(erros.length ? { kb: { inline_keyboard: [[B('🔁 Tentar de novo nos que faltam', `/pp ${k.id} ${mid}${rid ? ' ' + rid : ''}`)]] } } : {}) };
}
// ---------- acessos (10/12, pedido do dono: liberar dois amigos) ----------
// quem não está liberado e escreve no privado vira pedido (TIP_PEDIDO_<id>); o dono (1º de ALLOWED_CHATS) libera ou recusa
async function pedidoAcesso(msg: any) {
  const u = msg.from ?? {}, id = String(msg.chat.id), key = `TIP_PEDIDO_${id}`;
  let old: any = null; try { old = JSON.parse(await cfgV(key, 'null')); } catch { /* */ }
  if (old?.neg && Date.now() - old.neg < 30 * 864e5) return TG('sendMessage', { chat_id: id, text: '🔒 Bot privado.' });
  if (old?.at && Date.now() - old.at < 6 * 36e5) return TG('sendMessage', { chat_id: id, text: '⏳ Seu pedido de acesso já foi enviado ao dono. Você recebe uma mensagem aqui quando for liberado.' });
  const nome = [u.first_name, u.last_name].filter(Boolean).join(' ') || 'sem nome';
  await putCfg(key, JSON.stringify({ at: Date.now(), nome, user: u.username ?? null }));
  await TG('sendMessage', { chat_id: await admin(), parse_mode: 'HTML', text: `🔔 <b>Pedido de acesso ao bot do tipster</b>\n<blockquote>${esc(nome)}${u.username ? ` (@${esc(u.username)})` : ''}\nid <code>${id}</code></blockquote>`,
    reply_markup: { inline_keyboard: [[B('✅ Liberar', `/lib ${id}`), B('🚫 Recusar', `/neg ${id}`)]] } });
  return TG('sendMessage', { chat_id: id, text: '🔒 Bot privado. Pedi acesso ao dono; você recebe uma mensagem aqui quando for liberado.' });
}
async function acessos(chat: number, cmd: string, id?: string) {
  if (String(chat) !== await admin()) return { text: 'Só o dono mexe nos acessos.' };
  const lista = await allowed(), key = `TIP_PEDIDO_${id}`;
  let info: any = null; try { info = JSON.parse(await cfgV(key, 'null')); } catch { /* */ }
  if (cmd === '/lib' && id && /^\d+$/.test(id)) {
    if (!lista.includes(id)) await putCfg('TIP_ALLOWED', [...lista, id].join(','));
    await putCfg(`TIP_NOME_${id}`, info?.nome ? `${info.nome}${info.user ? ' @' + info.user : ''}` : id); await putCfg(key, null);
    await TG('sendMessage', { chat_id: id, parse_mode: 'HTML', text: `✅ <b>Acesso liberado!</b>\n1. Toque em /menu → ➕ <b>Novo grupo</b> (o nome do seu grupo).\n2. Mande o print da bet + o link com o share code: eu ponho o seu ref e devolvo no padrão do grupo.\n3. 📄 A planilha das bets é sua (painel, pendentes, CSV); ligue ou desligue no menu.` });
  }
  if (cmd === '/neg' && id) { await putCfg(key, JSON.stringify({ ...(info ?? {}), neg: Date.now() })); await TG('sendMessage', { chat_id: id, text: '🔒 Acesso não liberado.' }); }
  if (cmd === '/rmac' && id && id !== await admin()) { await putCfg('TIP_ALLOWED', lista.filter(x => x !== id).join(',')); await putCfg(`TIP_PEND_${id}`, null); }
  const atual = await allowed(), outros = atual.filter(x => x !== String(chat)), all = await cfgAll();
  const nomeDe = (x: string) => all[`TIP_NOME_${x}`] ?? x;
  const pend = Object.entries(all).filter(([k, v]) => k.startsWith('TIP_PEDIDO_') && !/"neg"/.test(v)).map(([k, v]) => { try { return { id: k.slice(11), ...JSON.parse(v) }; } catch { return null; } }).filter(Boolean) as any[];
  const msgs: Record<string, string> = { '/lib': `✅ ${esc(nomeDe(id ?? ''))} liberado.`, '/neg': '🚫 Pedido recusado (sem aviso por 30 dias).', '/rmac': `🚫 ${esc(nomeDe(id ?? ''))} sem acesso.` };
  return { text: `${msgs[cmd] ? msgs[cmd] + '\n\n' : ''}👥 <b>Acessos</b>\n<blockquote>Você (dono)${outros.length ? '\n' + outros.map(x => `• ${esc(nomeDe(x))} · <code>${x}</code>`).join('\n') : '\nNinguém mais liberado.'}</blockquote>${pend.length ? `\n🔔 Pedidos: ${pend.map(p => esc(p.nome)).join(', ')}` : ''}\n<i>Quem não está liberado e manda mensagem ao bot vira pedido aqui (com ✅ Liberar / 🚫 Recusar). Cada pessoa só vê os grupos e a planilha dela.</i>`,
    kb: { inline_keyboard: [...outros.map(x => [B(`🚫 Tirar ${nomeDe(x)}`.slice(0, 40), `/rmac ${x}`)]), ...pend.map(p => [B(`✅ ${p.nome}`.slice(0, 30), `/lib ${p.id}`), B('🚫', `/neg ${p.id}`)]), [B('⬅️ Grupos', '/menu')]] } };
}
async function planilhaToggle(chat: number) {
  const on = await planOn(chat); await putCfg(`TIP_PLAN_${chat}`, on ? '0' : '1');
  const m = await menu(chat);
  return { ...m, text: `${on ? '⛔ Planilha <b>desligada</b>: suas bets saem no padrão do grupo, mas não entram na planilha (nem no painel e no gabarito).' : '✅ Planilha <b>ligada</b>: toda bet volta a entrar na planilha.'}\n\n${m.text}` };
}

async function route(text: string, chat: number, msg?: any) {
  // qualquer comando/botão encerra o pedido pendente (quem precisa de resposta pede de novo); assim um link de bet
  // mandado depois de um "cancelar" nunca vira ref nem padrão por engano
  if (text.startsWith('/') && await cfgV(`TIP_PEND_${chat}`)) await putCfg(`TIP_PEND_${chat}`, null);
  const pend = msg && !text.startsWith('/') ? await cfgV(`TIP_PEND_${chat}`) : '';
  await casasDe(chat); // nomes das casas extras desta pessoa (planilha, pendentes, controle)
  if ((pend === 'cad' || pend.startsWith('cad2 ')) && !imgOf(msg)) return casaCadastro(chat, pend, text);
  if (pend.startsWith('tpl ')) return salvaTpl(chat, msg, pend);
  if (pend.startsWith('om ')) { await putCfg(`TIP_PEND_${chat}`, null); return oddTela(pend.split(' ')[1], (text.match(/\d+[.,]?\d*/) ?? [''])[0] || 'x', chat); }
  if (pend.startsWith('ng ') && !imgOf(msg)) return criaGrupo(chat, pend.split(' ')[1], text);
  if (pend.startsWith('gr ') && !imgOf(msg)) return grupoRenomeia(chat, pend.split(' ')[1], text);
  if (pend.startsWith('vinc ')) { // ligar um canal: post encaminhado do canal
    const o = msg?.forward_origin; const k = await canal(pend.split(' ')[1], chat);
    if (k && o?.type === 'channel' && o.chat) return vincula(chat, k, o.chat);
    await putCfg(`TIP_PEND_${chat}`, null); }
  if (/^(ref|tplb|odd) /.test(pend)) { const r = await betPend(chat, msg, pend, text); if (r !== undefined) return r; }
  if (msg && !text.startsWith('/')) { const r = await betEntrada(chat, msg); if (r) return r; }
  const [cmd, a, b, c, d] = text.trim().split(/\s+/);
  switch (cmd.replace(/@\w+$/, '')) {
    case '/cn': return canalTela(a, chat);
    case '/rd': return pedeRodada(a, chat, b === 'tudo');
    case '/rs': return resultados(a ?? '0', chat);
    case '/resultados': return resultados('0', chat);
    case '/ng': return novoGrupo(chat, a);
    case '/pl': return planilhaToggle(chat);
    case '/acessos': case '/lib': case '/neg': case '/rmac': return acessos(chat, cmd, a);
    case '/tp': return tplTela(a, b, chat);
    case '/om': return oddTela(a, b, chat, c === 'todos');
    // bilhete pronto (script com o token do leitor) e rodada são só do dono (10/12: os amigos só usam os grupos das bets)
    case '/bi': case '/bilhete': return String(chat) === await admin() ? bilheteTela() : menu(chat);
    case '/gr': return grupoRenomeia(chat, a);
    case '/ga': return grupoApaga(chat, a, b);
    case '/bt': return betCanal(chat, a, b);
    case '/tb': return tplBetTela(a, b, c, chat, d);
    case '/rp': return refazPost(chat, a);
    case '/ag': return grupoOk(chat) ? postGrupoTela(a, chat, b) : menu(chat);
    case '/pp': return grupoOk(chat) ? postaGrupo(chat, a, b, c) : menu(chat);
    case '/cg': return grupoOk(chat) ? corrigeGrupo(chat, a) : menu(chat);
    case '/pa': return padroesTela(chat);
    case '/rw': case '/rede': return redeTela(chat, a, b, c);
    case '/vincular': return { text: '📡 Para ligar um grupo do Telegram: abra o grupo seu aqui no bot → 📡 Postagem no grupo.', kb: { inline_keyboard: [[B('⬅️ Grupos', '/menu')]] } };
    case '/vc': { if (!grupoOk(chat)) return menu(chat); const k = await canal(a, chat); let v: any = null; try { v = JSON.parse(await cfgV(`TIP_VINC_${chat}`, 'null')); } catch { /* sem pedido */ }
      if (!k || !v?.id) return { text: 'O pedido expirou. Me adicione de novo como admin (ou mande /vincular no grupo).' }; return vincula(chat, k, v); }
    case '/rf': return refTela(a, b, chat);
    case '/ca': case '/casas': return casasTela(chat, a, b, c);
    case '/lk': case '/links': return linksTela(chat, a);
    case '/bs': case '/bq': case '/bo': case '/bk': case '/bd': case '/bv': case '/pd': return betCmd(cmd, a, b, chat);
    case '/pendentes': return pendentes(chat);
    case '/csv': case '/planilha': return planilhaCsv(chat);
    case '/painel': return { text: '📊 <b>Painel das bets</b>: lucro, ROI, acerto, por canal e por tipo.', kb: { inline_keyboard: [[{ text: '📊 Abrir o painel', web_app: { url: PAINEL } }], [B('📄 Planilha (CSV)', '/csv'), B('⏳ Pendentes', '/pd')]] } };
    default: return menu(chat);
  }
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'x-tg-init, content-type', 'Access-Control-Allow-Methods': 'GET, OPTIONS' };
Deno.serve(guarda('tipster', async (req: Request) => {
  const url = new URL(req.url), secret = await cfgV('TIP_WEBHOOK_SECRET');
  await grupoLib();
  // painel (mini app no Telegram): só com o initData assinado pelo Telegram de um usuário liberado
  if (url.searchParams.has('painel')) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const uid = await initUser(req.headers.get('x-tg-init') ?? '');
    if (!uid || !(await allowed()).includes(uid)) return Response.json({ ok: false, erro: 'abra o painel pelo bot' }, { status: 401, headers: CORS });
    return Response.json({ ok: true, ...(await painelDados(uid)) }, { headers: CORS });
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
      const a = await TG('setWebhook', { url: FN + 'tipster', secret_token: secret, allowed_updates: ['message', 'callback_query', 'my_chat_member'] });
      // 10/12: os amigos veem só os comandos das bets; bilhete e acessos aparecem só no chat do dono
      const base = [{ command: 'menu', description: 'Seus grupos' }, { command: 'painel', description: 'Painel das bets (lucro, ROI, acerto)' }, { command: 'pendentes', description: 'Bets em aberto para marcar green/red' }, { command: 'planilha', description: 'Planilha das bets (CSV)' }, { command: 'resultados', description: 'Placar dos grupos (hoje, 7 e 30 dias)' }];
      const b = await TG('setMyCommands', { commands: base });
      const adm = await admin();
      if (adm) await TG('setMyCommands', { scope: { type: 'chat', chat_id: +adm }, commands: [...base, { command: 'bilhete', description: 'Bilhete pronto na 99play (script)' }, { command: 'acessos', description: 'Quem tem acesso ao bot' }] });
      const m = await TG('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Painel', web_app: { url: PAINEL } } });
      const me = await TG('getMe', {});
      return Response.json({ webhook: a.ok, comandos: b.ok, menu: m.ok, bot: me.result?.username ?? null, erro: a.ok ? null : a.description });
    }
    return new Response('ok');
  }
  if (!secret || !safeEq(req.headers.get('x-telegram-bot-api-secret-token'), secret)) return new Response('ok');
  const up = await req.json().catch(() => null); if (!up) return new Response('ok');
  // 11/12: grupos onde o bot é admin (postagem no grupo): só 'virei admin' e /vincular; o resto do grupo é ignorado
  if (up.my_chat_member) { await chatMembro(up.my_chat_member).catch(e => registraErro('tipster', e)); return new Response('ok'); }
  if (up.message && up.message.chat?.type !== 'private') {
    const gm = up.message;
    if (/^\/vincular(@\w+)?(\s|$)/i.test(gm.text ?? '') && gm.from && grupoOk(gm.from.id)) {
      await ofereceVinculo(gm.from.id, gm.chat).catch(e => registraErro('tipster', e)); await TG('deleteMessage', { chat_id: gm.chat.id, message_id: gm.message_id }); }
    return new Response('ok');
  }
  const msg = up.message, cb = up.callback_query, chat = msg?.chat?.id ?? cb?.message?.chat?.id;
  if (chat == null) return new Response('ok');
  try {
    if (!(await allowed()).includes(String(chat))) {
      if (msg?.chat?.type === 'private') await pedidoAcesso(msg); // 10/12: vira pedido para o dono liberar
      if (cb) await TG('answerCallbackQuery', { callback_query_id: cb.id });
      return new Response('ok');
    }
    if (cb) await TG('answerCallbackQuery', { callback_query_id: cb.id });
    const text = cb ? String(cb.data ?? '') : String(msg?.text ?? msg?.caption ?? '');
    const o: any = await route(text || (msg && imgOf(msg) ? ' ' : '/menu'), chat, cb ? undefined : msg);
    if (!o) return new Response('ok');
    const body = { chat_id: chat, text: o.text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: o.kb };
    // telas do menu: edita a própria mensagem (o chat fica organizado); rodada e o resto: mensagem nova
    if (cb && !/^\/(rd |pd\b|bv \d+ n|pp |rp |cg )/.test(text)) { const r = await TG('editMessageText', { ...body, message_id: cb.message.message_id }); if (r.ok || /not modified/i.test(r.description ?? '')) return new Response('ok'); }
    await TG('sendMessage', body);
  } catch (e) {
    console.error('tipster', e); await registraErro('tipster', e);
    await TG('sendMessage', { chat_id: chat, text: 'Deu erro aqui. Tente de novo em instantes.' });
  }
  return new Response('ok');
}));
