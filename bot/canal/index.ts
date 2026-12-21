// Hub de canais do Telegram (15–16/11): posta sozinho a pauta do dia (public/data/canal.json, gerada no pipeline por
// scripts/canal.mjs) em cada canal conectado, no padrão do usuário: card + "🏀 NBA 🏀 / 💰 1 unidade / Sequência / link".
// Cada canal tem dono e configuração próprios (tabela canais, editada pelo /canais no bot): simples por dia, odd mín/máx,
// EV mínimo, mercados, lado, múltiplas (odd alvo, pernas, lado), casa (99play/BR365), links de afiliado do dono, horário.
// A divisão das entradas entre os canais (rodízio sem prioridade, no máximo 30% de repetidas) é feita no pipeline; aqui
// há uma trava a mais na hora de postar.
//   ?run=<WEBHOOK_SECRET>      (pg_cron, a cada 15 min) posta as próximas entradas de cada canal e confere as já postadas
//   ?relink=<WEBHOOK_SECRET>&(cid=<chat do canal>&ch=<msg no canal> | id=<post> | msg=<aviso>)&code=<shareCode>[&photo=]
//                              troca o link do post pelo bilhete pronto (e a imagem pelo print, se vier)
//   ?casa=<WEBHOOK_SECRET>&id=<post>&c=99|365   troca a casa do post (link e card)
//   ?abertos=<WEBHOOK_SECRET>&canal=<id>        posts recentes sem bilhete pronto daquele canal
//   ?preview=<WEBHOOK_SECRET>[&canal=<id>&c=]   manda a próxima simples e múltipla do canal só para o dono, como prévia
//   ?rodada=1&canal=<id>&chat=<chat>[&tudo=1]   (x-bh-key; bot do tipster, 06/12) manda a rodada do dia do canal entregue
//                              pelo bot (cfg.entrega='bot') no privado do dono, para ele programar; nada vai para o canal
//   ?hub=1                     (público, sem dados sensíveis) configurações de divisão e o que já saiu hoje, para o pipeline
// Postagem: a partir do horário do canal (padrão 10h de Brasília), espaçada até 40 min antes de cada jogo; múltiplas a
// partir do horário de cada uma (ou antes, se o primeiro jogo estiver perto). Odd velha (leitor parado há 2h+) não sai.
// bot_config: CANAL_ON (0 pausa todos os canais), DOM_99 / DOM_365 (domínio das casas), AFF_REF / AFF_REF_365 (refs do
// administrador, usados no canal dele quando o canal não tem ref próprio).
//   ?resultados=<canal>&t=<token>[&fmt=csv][&dias=N]  (painel e planilha do canal) entradas com resultado e fechamento/CLV;
//                              token por canal (o dono vê os links em /canais → canal → 📊 Resultados)
import { updateClosing, postClv, legVerdict } from '../../public/clv.js';
import { autorizado, safeEq } from '../_shared/auth.ts';
import { gradeBilhete, findGames, datesIn } from '../../public/futebol.js';
import { gradeNBAjogo, placar, diasNBA } from '../../public/nbajogo.js';
import { guarda, registraErro } from '../_shared/guarda.ts';
import { enviarLista, emSegundoPlano } from '../_shared/webhook.ts';
import { listasNBA, partesNBA, inicioDe, CATEGORIAS_NBA } from '../_shared/webhook-nba.js';
const APP = 'https://gabrielcbjr29.github.io/black-house-props/data/';
const MK2STAT: Record<string, string> = { PTS: 'pts', REB: 'reb', AST: 'ast', '3PM': 'tpm', PRA: 'pts+reb+ast', PR: 'pts+reb', PA: 'pts+ast', RA: 'reb+ast', FGM: 'fgm', FGA: 'fga', '2PM': 'twom', '2PA': 'twoa', '3PA': 'tpa', FTM: 'ftm', FTA: 'fta', STL: 'stl', BLK: 'blk', SB: 'stl+blk', TOV: 'tov', PF: 'pf' };
// duplo/triplo-duplo (gabarito do canal, 21/11): 1 quando pts/reb/ast/roubos/tocos têm 2 (3) categorias com 10+
const dez = (a: number[]) => [a[1], a[2], a[3], a[4], a[5]].filter(x => x >= 10).length;
const IDX: Record<string, (a: number[]) => number> = { dd: a => dez(a) >= 2 ? 1 : 0, td: a => dez(a) >= 3 ? 1 : 0, pf: a => a[7], pts: a => a[1], reb: a => a[2], ast: a => a[3], stl: a => a[4], blk: a => a[5], tov: a => a[6], fgm: a => a[8], fga: a => a[9], tpm: a => a[10], tpa: a => a[11], ftm: a => a[12], fta: a => a[13], twoa: a => a[9] - a[11], twom: a => a[8] - a[10] };
const MKS: Record<string, string> = { PTS: 'pontos', REB: 'rebotes', AST: 'assist.', '3PM': 'de 3 conv.', PRA: 'PRA', PR: 'pts+reb', PA: 'pts+ast', RA: 'reb+ast', FGM: 'arr. conv.', FGA: 'arr. tentados', '2PM': 'de 2 conv.', '2PA': 'de 2 tentados', '3PA': 'de 3 tentadas', FTM: 'LL conv.', FTA: 'LL tentados', STL: 'roubos', BLK: 'tocos', SB: 'roub+tocos', TOV: 'erros', PF: 'faltas' };
// horário (Brasília) a partir do qual cada múltipla sai: under 12h/15h/17h, over uma hora depois
const SLOT: Record<string, number> = { '10': 12, '15': 15, '25': 17 };
const slotOf = (m: any) => +m.slot || (SLOT[parseInt(m.band)] ?? 15) + (/over/.test(m.band) ? 1 : 0);
const bandKey = (b: string) => /-/.test(b) ? b : `${b}-under`; // posts antigos (antes de 16/11 15h) eram só under
const LEAD = 40 * 6e4, STEP = 15 * 6e4, STALE = 2 * 36e5;

const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
async function sb(path: string, init: RequestInit = {}) {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key!, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error('banco ' + r.status + ' ' + (await r.text()).slice(0, 160));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
// configuração em cache por 30 s; a promessa é compartilhada para chamadas simultâneas não lerem um cache vazio
let CFGP: Promise<Record<string, string>> | null = null, CFG_AT = 0;
async function cfg(k: string, def = ''): Promise<string> {
  if (!CFGP || Date.now() - CFG_AT > 30_000) {
    CFG_AT = Date.now();
    CFGP = sb('bot_config?select=key,value').then((rows: any[]) => Object.fromEntries((rows ?? []).map(x => [x.key, x.value]))).catch(e => { CFGP = null; throw e; });
  }
  const v = (await CFGP)[k]; return v == null || v === '' ? def : v;
}
const setCfg = (key: string, value: string) => (CFGP = null, sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }) }));
const getJ = (f: string) => fetch(APP + f + '?t=' + Math.floor(Date.now() / 60_000), { headers: { 'Cache-Control': 'no-cache' } }).then(r => r.ok ? r.json() : null);
const etDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const hourBRnow = () => +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
const hourBR = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const esc = (t: string) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n1 = (x: number) => String(x).replace('.', ',');
const n2 = (x: number) => (+x).toFixed(2).replace('.', ',');
// tok: chave do bot_config com o token (padrão = bot principal; TIP_BOT_TOKEN = bot do tipster, 06/12)
async function TG(method: string, body: unknown, tok = 'TELEGRAM_BOT_TOKEN') {
  const token = await cfg(tok);
  return fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()).catch(e => ({ ok: false, description: String(e) }));
}
const admin = async () => (await cfg('ALLOWED_CHATS')).split(',')[0]?.trim() ?? '';
// ---------- canais ----------
const DEF = { max: 20, inicio: 10, casa: '99', botoes: true, resultado: true, un: '1 unidade', unMulti: '', rodape: '🔞 18+ · Aposte com responsabilidade', on: true };
type Canal = { id: number; chat_id: number; title: string; owner: number; ativo: boolean; cfg: any };
let CANP: Promise<Canal[]> | null = null, CAN_AT = 0;
const canais = async (): Promise<Canal[]> => {
  if (!CANP || Date.now() - CAN_AT > 30_000) { CAN_AT = Date.now(); CANP = sb('canais?ativo=eq.true&select=*&order=id').then((r: any[]) => (r ?? []).map(c => ({ ...c, cfg: { ...DEF, ...(c.cfg ?? {}) } }))).catch(e => { CANP = null; throw e; }); }
  return CANP;
};
const canalById = async (id: number | string | null) => (await canais()).find(c => String(c.id) === String(id)) ?? (await canais())[0];
const owner = async (k?: Canal) => String(k?.owner ?? '') || await admin();

// ---------- legenda ----------
// duas casas com o mesmo shareCode e o mesmo id de evento (plataforma Altenar); só muda o domínio e o ref de afiliado
const CASAS: Record<string, { nome: string; base: string; refKey: string; ref: string }> = {
  '99': { nome: '99play', base: 'https://99play.icu', refKey: 'AFF_REF', ref: 'rca5p' },
  '365': { nome: 'BR365', base: 'https://br365.io', refKey: 'AFF_REF_365', ref: 'nac6j' },
};
// domínio de cada casa em bot_config (DOM_99 / DOM_365): quando a casa trocar de domínio, muda lá sem mexer no código
const baseOf = async (c: string) => (await cfg(c === '365' ? 'DOM_365' : 'DOM_99', CASAS[c].base)).replace(/\/+$/, '') + '/sports';
const casaOf = (c?: string | null) => CASAS[c ?? ''] ? c! : '99';
// ref de afiliado do dono do canal; o canal do administrador usa AFF_REF / AFF_REF_365 se não tiver um próprio
const refOf = async (c: string, k?: Canal) => {
  const own = k?.cfg?.[c === '365' ? 'ref365' : 'ref99'];
  if (own) return encodeURIComponent(own);
  return !k || String(k.owner) === await admin() ? encodeURIComponent(await cfg(CASAS[c].refKey, CASAS[c].ref)) : '';
};
const legsOf = (x: any) => x.legs ?? [x];
// 06/12: mercados do futebol (canal ODD VIP); ambas marcam = sim/não
const FUTMK: Record<string, string> = { GOLS: 'gols', GOLS1T: 'gols no 1º tempo', BTTS: 'ambas marcam', BTTS1T: 'ambas marcam no 1º tempo' };
const mkTxt = (l: any) => /^BTTS/.test(l.mk) ? `${FUTMK[l.mk]} ${l.side === 'u' ? 'não' : 'sim'}` : `${MKS[l.mk] ?? FUTMK[l.mk] ?? l.mk} ${l.side === 'o' ? 'mais' : 'menos'} ${n1(l.line)}`;
// link do jogo SEM o ref (com o ref o evento não abre, avisou o usuário em 16/11); o ref vai só no link do bilhete pronto
// 06/12: sem o id do evento (feed da ClearEdge), o link leva os times (?bhjogo=VIS-CASA) e o script bilhete99 do dono abre o jogo
const evLink = async (ev: number | null, c = '99', l?: any) => `${await baseOf(c)}${ev ? `#/event/${ev}` : c === '99' && l?.home && l?.away ? `?bhjogo=${encodeURIComponent(l.away + '-' + l.home)}` : ''}`;
// 06/12: "R:<código>" = código de reserva do cupom (99play, sem aposta) → ?reservationCode=; o resto é shareCode
const shareLink = async (code: string, c = '99', k?: Canal) => { const r = await refOf(c, k), rv = /^R:/.test(code);
  return `${await baseOf(c)}?${r ? `ref=${r}&` : ''}${rv ? 'reservationCode' : 'shareCode'}=${encodeURIComponent(rv ? code.slice(2) : code)}${r && c === '99' ? `&utm_source=${r}` : ''}`; };
// 08/12: bets que o dono manda no bot do tipster (print + share code) ficam em channel_posts com estas bands; não contam
// na rodada automática (limite de simples, jogador repetido) nem no resumo do dia (o bot do tipster mostra à parte)
const MANB = new Set(['man', 'manb', 'super']);
// bets do dono corrigidas sozinhas nesta rodada: o bot do tipster atualiza a mensagem de controle e manda um resumo
const AUTO_MAN: number[] = [];
const FN_TIP = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/tipster';
async function avisaTipster(ids: number[]) {
  await fetch(FN_TIP + '?ctrl=1', { method: 'POST', headers: { 'x-bh-key': await cfg('TIP_WEBHOOK_SECRET'), 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
}
const gamesOf = (x: any) => { const g = new Map<string, any>(); for (const l of legsOf(x)) if (!g.has(l.game)) g.set(l.game, l); return [...g.values()]; };
async function linkHTML(x: any, code?: string | null, c = '99', k?: Canal) {
  if (code) return `🎟️ <a href="${await shareLink(code, c, k)}">Clique aqui para pegar o bilhete pronto.</a>`;
  const games = gamesOf(x);
  if (games.length <= 1) return `🎟️ <a href="${await evLink(legsOf(x)[0].ev, c, legsOf(x)[0])}">Clique aqui para abrir o jogo na ${CASAS[c].nome}.</a>`;
  const parts = await Promise.all(games.map(async l => `<a href="${await evLink(l.ev, c, l)}">${l.home} x ${l.away}</a>`));
  return `🎟️ Abrir os jogos na ${CASAS[c].nome}: ${parts.join(' · ')}`;
}
// ---------- unidade (fixa ou variável pela força da entrada) ----------
// variável (só simples): EV 10%+ com chance 60%+ → 2x a base; EV 6%+ → 1,5x; o resto → 1x. Múltiplas: sempre a base.
const varUn = (k: Canal) => !!k.cfg.unVar || (+k.cfg.unBase || 1) !== 1;
function stakeOf(x: any, kind: string, k: Canal) {
  const base = +k.cfg.unBase || 1;
  if (+x.un > 0) return base * +x.un; // Método Alavanca: a pauta já diz a unidade (1, 1,5 ou 0,5 nas combinadas)
  if (kind !== 'simples' || !k.cfg.unVar) return base;
  const e = +x.edge || 0, p = +x.p || 0;
  return base * (e >= .10 && p >= .60 ? 2 : e >= .06 ? 1.5 : 1);
}
const unText = (st: number) => st === 1 ? '1 unidade' : `${String(Math.round(st * 100) / 100).replace('.', ',')} unidades`;
function fill(cap: string, kind: string, link: string, k: Canal, st = 1) {
  const un = varUn(k) ? unText(st) : (kind === 'multipla' && k.cfg.unMulti) || k.cfg.un || '1 unidade', rod = k.cfg.rodape ?? '';
  return cap.replace('{UN}', esc(un)).replace('{LINK}', link) + (!rod || rod === '0' ? '' : `\n\n<i>${esc(rod)}</i>`);
}
const resumo = (x: any) => legsOf(x).map((l: any) => `${esc(l.name)} · ${mkTxt(l)} @${n2(l.odd)}`).join('\n');
// ---------- padrão de mensagem do canal (pedido de 16/11) ----------
// O dono manda ao bot um post no padrão do canal (texto ou legenda, com os emojis personalizados). Guardamos o texto e as
// "entities" do Telegram (negrito, citação, link, emoji personalizado...). Na hora de postar: a sequência do post de
// exemplo (ou {SEQUENCIA}) vira a sequência da entrada, todo link vira o link da entrada, {LINK} vira o texto do link,
// {ODD} e {JOGADOR} viram a odd e o(s) jogador(es). Offsets em UTF-16, como o Telegram (e o JavaScript) contam.
type Ent = { type: string; offset: number; length: number; url?: string; custom_emoji_id?: string; language?: string };
const SEQ_RE = /\d{1,2}(?:\s*-\s*\d{1,2}){4,}/;
function tplApply(tpl: { text: string; entities?: Ent[] }, v: { seq: string; url: string; linkText: string; odd: string; names: string; un?: string }) {
  let text = tpl.text ?? '', ents: Ent[] = (tpl.entities ?? []).map(e => ({ ...e }));
  const repl = (start: number, end: number, str: string, add?: Ent) => {
    const d = str.length - (end - start);
    text = text.slice(0, start) + str + text.slice(end);
    ents = ents.flatMap(e => {
      const eEnd = e.offset + e.length;
      if (eEnd <= start) return [e];                                   // antes
      if (e.offset >= end) return [{ ...e, offset: e.offset + d }];     // depois
      if (e.offset <= start && eEnd >= end) return [{ ...e, length: e.length + d }]; // contém (ex.: citação com a sequência)
      if (e.offset >= start && eEnd <= end) return e.type === 'custom_emoji' ? [] : [{ ...e, offset: start, length: str.length }]; // dentro
      return [{ ...e, offset: Math.min(e.offset, start), length: Math.max(1, eEnd + d - Math.min(e.offset, start)) }];
    });
    if (add) ents.push({ ...add, offset: start, length: str.length });
  };
  const sub = (re: RegExp, str: string, add?: Ent) => { const m = re.exec(text); if (!m) return false; repl(m.index, m.index + m[0].length, str, add); return true; };
  if (!sub(/\{SEQU[EÊ]NCIA\}|\{SEQ\}/i, v.seq || '—')) sub(SEQ_RE, v.seq || '—'); // nunca deixa a sequência do post de exemplo
  while (sub(/\{ODD\}/i, v.odd)); while (sub(/\{JOGADORE?S?\}/i, v.names));
  if (v.un && !sub(/\{UNIDADES?\}/i, v.un)) sub(/\d+(?:[.,]\d+)?\s*unidades?/i, v.un); // unidade variável
  let linked = false;
  for (const e of ents) if (e.type === 'text_link') { e.url = v.url; linked = true; }
  if (sub(/\{LINK\}/i, v.linkText, { type: 'text_link', offset: 0, length: 0, url: v.url })) linked = true;
  if (!linked) { const start = text.length + 2; text += '\n\n' + v.linkText; ents.push({ type: 'text_link', offset: start, length: v.linkText.length, url: v.url }); }
  return { text, entities: ents.filter(e => e.length > 0 && e.offset >= 0 && e.offset + e.length <= text.length) };
}
async function tplCaption(x: any, kind: string, code: string | null, c: string, k: Canal, st = 1) {
  const legs = legsOf(x), seqs = legs.filter((l: any) => l.sq?.length);
  const seq = legs.length === 1 ? (seqs[0]?.sq ?? []).slice(0, 10).join('-') : seqs.map((l: any) => `${l.name}: ${l.sq.slice(0, 10).join('-')}`).join('\n');
  const url = code ? await shareLink(code, c, k) : await evLink(legs[0].ev, c, legs[0]);
  return tplApply(k.cfg.tpl, { seq, url, linkText: code ? 'Clique aqui para pegar o bilhete pronto.' : `Clique aqui para abrir o jogo na ${CASAS[c].nome}.`,
    odd: n2(+x.odd), names: legs.map((l: any) => l.name).join(', '), un: varUn(k) ? unText(st) : undefined });
}
// manda com as entities; se o Telegram recusar os emojis personalizados (bot sem permissão no canal), manda sem eles
async function tgCaption(method: string, body: any, capKey: 'caption' | 'media' = 'caption', tok?: string) {
  let r = await TG(method, body, tok);
  if (!r.ok && /emoji/i.test(r.description ?? '')) {
    const strip = (o: any) => ({ ...o, caption_entities: (o.caption_entities ?? []).filter((e: Ent) => e.type !== 'custom_emoji') });
    r = await TG(method, capKey === 'media' ? { ...body, media: strip(body.media) } : strip(body), tok);
    if (r.ok) r.semEmoji = true;
  }
  return r;
}
const minLegs = (x: any) => legsOf(x).map((l: any) => ({ pid: l.pid, name: l.name, team: l.team, opp: l.opp, home: l.home, away: l.away, game: l.game, ev: l.ev,
  mk: l.mk, stat: MK2STAT[l.mk], side: l.side, line: l.line, odd: l.odd, tip: l.tip, sq: l.sq ?? null,
  ...(l.met ? { met: l.met, pk: l.pk, evk: l.evk, pm: l.p, evm: l.edge } : {}), // Método Alavanca: chance da Kalshi e do modelo na hora do post
  ...(l.sp ? { sp: l.sp, fx: l.fx, lg: l.lg, hf: l.hf, league: l.league } : {}) })); // futebol: jogo e arquivo do histórico (correção)
const img365 = (img: string) => img.replace(/^canal\//, 'canal/365/');
// botões embaixo do post no canal (controles no canal, não no privado do bot). Só o dono do canal consegue usar;
// botoes=false na configuração do canal tira (ex.: num canal público).
function chKb(id: number, c: string, k: Canal) {
  if (k.cfg.botoes === false) return undefined;
  return { inline_keyboard: [Object.keys(CASAS).map(h => ({ text: `${h === c ? '✅ ' : ''}${CASAS[h].nome}`, callback_data: `/cs ${id} ${h}` }))] };
}

// ---------- postar ----------
async function post(x: any, kind: 'simples' | 'multipla', date: string, gen: string, k: Canal, to?: string, casa?: string) {
  const chat = to ?? String(k.chat_id), c = casaOf(casa ?? k.cfg.casa), st = stakeOf(x, kind, k);
  const photo = APP + (c === '365' ? (x.img365 ?? img365(x.img)) : x.img) + '?v=' + encodeURIComponent(gen ?? Date.now());
  let r: any;
  if (k.cfg.tpl?.text) { // padrão de mensagem do canal (com emojis personalizados)
    const t = await tplCaption(x, kind, null, c, k, st), pre = to ? `[PRÉVIA · ${k.title ?? ''}]\n` : '';
    r = await tgCaption('sendPhoto', { chat_id: chat, photo, caption: pre + t.text, caption_entities: t.entities.map(e => ({ ...e, offset: e.offset + pre.length })) });
  } else {
    const caption = fill(x.cap, kind, await linkHTML(x, null, c, k), k, st);
    r = await TG('sendPhoto', { chat_id: chat, photo, caption: to ? `[PRÉVIA · ${esc(k.title ?? '')}] ` + caption : caption, parse_mode: 'HTML' });
  }
  if (!r.ok || to) return r;
  const fid = r.result?.photo?.at?.(-1)?.file_id;
  const [row] = await sb('channel_posts', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
    canal_id: k.id, date, kind, legs: minLegs(x), odd: x.odd, band: x.band ?? null, status: 'postada', link: await linkHTML(x, null, c, k), channel_msg_id: r.result.message_id,
    owner_chat: k.owner ?? null, pkey: x.key, cap: x.cap, img: x.img, casa: c, fids: fid ? { [c]: fid } : {}, stake: st, posted_at: new Date().toISOString() }) });
  const kb = chKb(row.id, c, k);
  if (kb) await TG('editMessageReplyMarkup', { chat_id: chat, message_id: r.result.message_id, reply_markup: kb });
  if (k.cfg.espelho && k.cfg.espelhoModo === 'na_hora') await mirror(row, k);
  return r;
}
// troca a imagem e a legenda de um post já publicado (casa nova, bilhete pronto ou print do dono)
async function repaint(row: any, c: string, code: string | null, photo: string | null) {
  const k = await canalById(row.canal_id);
  if (k.cfg.entrega === 'bot') return repaintBot(row, k, c, code);
  const chat = String(k.chat_id);
  const st = +row.stake || 1;
  const T = k.cfg.tpl?.text ? await tplCaption({ legs: row.legs, odd: row.odd }, row.kind, code, c, k, st) : null;
  const capFields = T ? { caption: T.text, caption_entities: T.entities } : { caption: fill(row.cap, row.kind, await linkHTML({ legs: row.legs }, code, c, k), k, st), parse_mode: 'HTML' };
  const fids = { ...(row.fids ?? {}) };
  const media = photo ?? fids.print ?? fids[c] ?? (APP + (c === '365' ? img365(row.img) : row.img) + '?v=' + Date.now());
  const kb = chKb(row.id, c, k);
  let r = await tgCaption('editMessageMedia', { chat_id: chat, message_id: row.channel_msg_id, media: { type: 'photo', media, ...capFields }, ...(kb ? { reply_markup: kb } : {}) }, 'media');
  if (!r.ok && /not modified/i.test(r.description ?? '')) r = { ok: true };
  if (!r.ok) { // imagem antiga já saiu da pauta: troca só a legenda
    r = await tgCaption('editMessageCaption', { chat_id: chat, message_id: row.channel_msg_id, ...capFields, ...(kb ? { reply_markup: kb } : {}) });
    if (!r.ok && /not modified/i.test(r.description ?? '')) r = { ok: true };
  } else if (r.result?.photo) { const f = r.result.photo.at(-1).file_id; if (photo) fids.print = f; else if (!fids.print) fids[c] = f; }
  if (!r.ok) return { ok: false, erro: r.description };
  await sb(`channel_posts?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ casa: c, fids, ...(code ? { share_code: code, link: await shareLink(code, c, k) } : {}) }) });
  // canal oficial (espelho): copia quando o bilhete pronto é ligado; se já tinha copiado, atualiza a cópia
  let espelho = false;
  if (k.cfg.espelho) {
    if (row.espelho_msg) {
      const m2 = await tgCaption('editMessageMedia', { chat_id: row.espelho_chat, message_id: row.espelho_msg, media: { type: 'photo', media: photo ?? fids.print ?? fids[c] ?? media, ...capFields } }, 'media');
      if (!m2.ok && !/not modified/i.test(m2.description ?? '')) await tgCaption('editMessageCaption', { chat_id: row.espelho_chat, message_id: row.espelho_msg, ...capFields });
      espelho = true;
    } else if (code || k.cfg.espelhoModo === 'na_hora') espelho = await mirror({ ...row, share_code: code ?? row.share_code }, k);
  }
  return { ok: true, id: row.id, casa: CASAS[c].nome, imagem: !!photo, espelho };
}
// copia o post (sem os botões de controle) para o canal oficial ligado a este canal
async function mirror(row: any, k: Canal) {
  const t = (await canais()).find(x => String(x.id) === String(k.cfg.espelho)); if (!t) return false;
  const r = await TG('copyMessage', { chat_id: t.chat_id, from_chat_id: k.chat_id, message_id: row.channel_msg_id, reply_markup: { inline_keyboard: [] } });
  if (!r.ok) { await postFail(t, etDate(), r.description); return false; }
  await sb(`channel_posts?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ espelho_chat: t.chat_id, espelho_msg: r.result.message_id }) });
  return true;
}
const fresh = (x: any, now: number) => legsOf(x).every((l: any) => Date.parse(l.tip) > now + LEAD && (!l.t9 || now - Date.parse(l.t9) < STALE));

const identOf = (l: any) => `${l.pid}-${l.mk}`;
// ---------- fila de aprovação (06/12, pedido do dono: "aprovo com 1 toque") ----------
// Canal com cfg.aprovar: nada sai sem o dono aprovar. A partir de 1 h antes do horário do canal, as entradas novas da
// pauta vão para o privado do dono (álbum com os cards + lista com botões ✅ Postar todas / ❌ n / 🚫 Nenhuma). O bot
// (função telegram) grava a decisão em bot_config APROV_D_<canal>_<data> = { ok: [...], no: [...], ex: { lote: [i] } };
// aqui só lemos. O que foi mandado fica em APROV_S_<canal>_<data> = { sent: [...], b: [[keys do lote]] }. Aprovadas
// saem no ritmo de sempre (espaçadas até 40 min antes do jogo; bingos no horário de cada faixa).
const descOf = (x: any) => { const L = legsOf(x), l = L[0] ?? {};
  return L.length > 1 ? `🎰 Bingo @${n2(x.odd)} · ${L.length} pernas`
    : `${esc(l.name)} · ${mkTxt(l)} @${n2(x.odd ?? l.odd)}${x.l10 ? ` · L10 ${x.l10[0]}/${x.l10[1]}` : ''}`; };
const jsonCfg = async (key: string) => { try { return JSON.parse(await cfg(key, '{}')); } catch { return {}; } };
async function aprovFila(k: Canal, date: string, h: number, items: any[], gen: string) {
  const S = await jsonCfg(`APROV_S_${k.id}_${date}`), D = await jsonCfg(`APROV_D_${k.id}_${date}`);
  const sent = new Set<string>(S.sent ?? []), ok = new Set<string>(D.ok ?? []), no = new Set<string>(D.no ?? []);
  const novos = items.filter(x => !sent.has(x.key));
  let mandou = 0;
  if (novos.length && h >= +(k.cfg.inicio ?? 10) - 1) {
    const own = await owner(k);
    if (own) {
      const b = (S.b ?? []).length, c = casaOf(k.cfg.casa);
      for (let i = 0; i < novos.length; i += 10) { // álbum com os cards (10 por álbum)
        const media = novos.slice(i, i + 10).map((x, j) => ({ type: 'photo', media: APP + (c === '365' ? (x.img365 ?? img365(x.img)) : x.img) + '?v=' + encodeURIComponent(gen ?? Date.now()),
          caption: `${i + j + 1}. ${descOf(x).replace(/<[^>]+>/g, '')}` }));
        await TG('sendMediaGroup', { chat_id: own, media });
      }
      const lista = novos.map((x, i) => `${i + 1}. ${descOf(x)}${legsOf(x).length > 1 ? '\n' + legsOf(x).map((l: any) => `     · ${esc(l.name)} ${mkTxt(l)} @${n2(l.odd)}`).join('\n') : ''}`).join('\n');
      const xs = novos.map((_, i) => ({ text: `❌ ${i + 1}`, callback_data: `/apv ${k.id} ${date} ${b} x ${i}` }));
      const rows = [[{ text: `✅ Postar todas (${novos.length})`, callback_data: `/apv ${k.id} ${date} ${b} a` }, { text: '🚫 Nenhuma', callback_data: `/apv ${k.id} ${date} ${b} n` }]];
      for (let i = 0; i < xs.length; i += 5) rows.push(xs.slice(i, i + 5));
      const r = await TG('sendMessage', { chat_id: own, parse_mode: 'HTML', reply_markup: { inline_keyboard: rows },
        text: `📋 <b>Fila · ${esc(k.title ?? 'Canal')}</b> · ${novos.length} ${novos.length === 1 ? 'entrada nova' : 'entradas novas'}\n<blockquote expandable>${lista}</blockquote>\n<i>✅ posta todas (menos as marcadas com ❌). Saem espaçadas até 40 min antes de cada jogo; bingos no horário de cada faixa.</i>` });
      if (r.ok) {
        for (const x of novos) sent.add(x.key);
        await setCfg(`APROV_S_${k.id}_${date}`, JSON.stringify({ sent: [...sent], b: [...(S.b ?? []), novos.map(x => x.key)] }));
        mandou = novos.length;
      }
    }
  }
  return { ok, no, sent, mandou, pend: items.filter(x => sent.has(x.key) && !ok.has(x.key) && !no.has(x.key)).length };
}
// ---------- entrega pelo bot do tipster (06/12, pedido do dono: "eu vou pedir a rodada daquele canal e você já me manda
// tudo daquele dia para aquele canal, aí no Telegram eu vou programar as mensagens") ----------
// Canal com cfg.entrega = 'bot': nada é postado no canal (o run pula). O dono pede a rodada no bot do tipster (função
// tipster) e recebe no privado, na ordem do horário sugerido, cada entrada pronta para programar (card + legenda do canal).
// Cada envio vira channel_posts (owner_chat/owner_msg_id = a mensagem no privado) para o resultado e o bilhete pronto:
// quando o script da 99play devolve o código, a legenda daquela mensagem é trocada (repaintBot).
const TIP = 'TIP_BOT_TOKEN';
const hm = (ms: number) => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const brDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
async function capFields(x: any, kind: string, code: string | null, c: string, k: Canal, st: number): Promise<any> {
  if (k.cfg.tpl?.text) { const t = await tplCaption(x, kind, code, c, k, st); return { caption: t.text, caption_entities: t.entities }; }
  return { caption: fill(x.cap ?? '{LINK}', kind, await linkHTML(x, code, c, k), k, st), parse_mode: 'HTML' };
}
// horário sugerido para programar: simples ~2 h antes do jogo (nunca antes do horário do canal, nunca a menos de 40 min
// do jogo); bingo no horário da faixa (12/14/16/17/18h) ou 40 min antes da 1ª perna, o que vier primeiro
function sugestao(x: any, kind: string, k: Canal, now: number) {
  const first = Math.min(...legsOf(x).map((l: any) => Date.parse(l.tip)));
  const at = (h: number) => Date.parse(`${brDate()}T${String(Math.floor(h)).padStart(2, '0')}:00:00-03:00`);
  const ini = at(+(k.cfg.inicio ?? 10)), lim = first - LEAD;
  let s = kind === 'multipla' ? Math.min(at(slotOf(x)), lim) : Math.min(Math.max(ini, first - 120 * 6e4), lim);
  s = Math.floor(s / 9e5) * 9e5; // múltiplo de 15 min
  if (s < now + 5 * 6e4) s = Math.ceil((now + 5 * 6e4) / 3e5) * 3e5; // já passou: daqui a pouco
  return { s, lim };
}
async function rodada(cid: string | null, chat: string | null, tudo: boolean) {
  const k = (await canais()).find(x => String(x.id) === String(cid));
  if (!k || k.cfg.entrega !== 'bot' || !chat) return { ok: false, erro: 'canal não é entregue pelo bot' };
  const send = (m: string, b: unknown) => TG(m, b, TIP), title = esc(k.title ?? 'Canal');
  const back = { inline_keyboard: [[{ text: '🔁 Reenviar tudo de hoje', callback_data: `/rd ${k.id} tudo` }], [{ text: '⬅️ Menu do canal', callback_data: `/cn ${k.id}` }]] };
  const date = etDate(), now = Date.now(), c = casaOf(k.cfg.casa);
  const P = await getJ('canal.json');
  if (!P || P.date !== date) {
    await send('sendMessage', { chat_id: chat, parse_mode: 'HTML', text: `⏳ <b>${title}</b>: a pauta de hoje ainda não saiu (a última é de ${esc(P?.date ?? '—')}). A coleta roda de hora em hora; peça de novo daqui a pouco.` });
    return { ok: false, erro: 'pauta de outro dia' };
  }
  const pauta = P.canais?.[k.id] ?? {};
  const done: any[] = (await sb(`channel_posts?canal_id=eq.${k.id}&date=eq.${date}&select=*&order=id`) ?? []).filter((d: any) => !MANB.has(d.band));
  const keys = new Set(done.map(d => d.pkey)), bands = new Set(done.filter(d => d.kind === 'multipla').map(d => d.band));
  const pids = new Set(done.filter(d => d.kind === 'simples').flatMap(d => (d.legs ?? []).map((l: any) => l.pid)));
  const cedo = (x: any) => legsOf(x).every((l: any) => Date.parse(l.tip) > now + LEAD);
  const velha = (x: any) => legsOf(x).some((l: any) => l.t9 && now - Date.parse(l.t9) >= STALE);
  const max = +k.cfg.max || 10, nS = done.filter(d => d.kind === 'simples').length;
  // 06/12: odd mínima/máxima do canal (o dono muda no bot do tipster) vale na hora, mesmo com a pauta da coleta anterior
  const oMin = +(k.cfg.oddMin ?? 0), oMax = +(k.cfg.oddMax ?? 99);
  const S0 = (pauta.singles ?? []).filter((x: any) => !keys.has(x.key) && !pids.has(x.pid) && cedo(x) && +x.odd >= oMin && +x.odd <= oMax);
  const M0 = (pauta.multis ?? []).filter((m: any) => !bands.has(m.band) && cedo(m));
  const S = S0.filter((x: any) => !velha(x)).slice(0, Math.max(0, max - nS)), M = M0.filter((m: any) => !velha(m));
  const nVelha = S0.length + M0.length - S0.filter((x: any) => !velha(x)).length - M.length;
  const R = tudo ? done.filter(d => d.status === 'postada' && cedo(d)) : [];
  type It = { kind: string; x: any; row?: any; s: number; lim: number };
  const its: It[] = [
    ...R.map(d => ({ kind: d.kind, row: d, x: { legs: d.legs, odd: +d.odd, cap: d.cap, img: d.img, key: d.pkey, band: d.band, slot: null } })),
    ...S.map((x: any) => ({ kind: 'simples', x })), ...M.map((x: any) => ({ kind: 'multipla', x })),
  ].map(i => ({ ...i, ...sugestao(i.x, i.kind, k, now) }));
  if (!its.length) {
    await send('sendMessage', { chat_id: chat, parse_mode: 'HTML', reply_markup: back, text: `📭 <b>${title}</b>: nada novo para hoje.${nS ? ` Já entreguei ${nS} ${nS === 1 ? 'simples' : 'simples'} e ${bands.size} ${bands.size === 1 ? 'bingo' : 'bingos'} hoje.` : ' A pauta deste canal está vazia (sem linha da 99play que passe nos filtros de sequência).'}${nVelha ? `\n${nVelha} ficaram de fora porque a odd da 99play está velha (2 h+).` : ''}` });
    return { ok: true, n: 0 };
  }
  // ordem do horário sugerido; dois no mesmo horário: o segundo vai 10 min depois (se ainda couber antes do jogo)
  its.sort((a, b) => a.s - b.s);
  for (let i = 1; i < its.length; i++) if (its[i].s <= its[i - 1].s && its[i - 1].s + 6e5 <= its[i].lim) its[i].s = its[i - 1].s + 6e5;
  // 06/12 (pedido do dono: "os cards vão deixar o bot muito poluído"): a rodada é UMA mensagem em lista, com o link do jogo
  // em cada entrada (ou do bilhete pronto, quando o script da 99play devolve o código). Cada entrada vira channel_posts
  // ligado à mensagem (owner_msg_id; fids.n = posição, fids.s = horário sugerido, fids.l10); a lista é redesenhada quando
  // chega o bilhete ou o resultado. Lista longa (bingos com muitas pernas) vai em mais de uma mensagem.
  const rows: any[] = [];
  for (const [n, i] of its.entries()) {
    const x = i.x, meta = { n, s: i.s, l10: x.l10 ?? i.row?.fids?.l10 ?? null, tudo };
    if (i.row) { rows.push({ ...i.row, fids: { ...(i.row.fids ?? {}), ...meta } }); continue; }
    const [row] = await sb('channel_posts', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify({
      canal_id: k.id, date, kind: i.kind, legs: minLegs(x), odd: x.odd, band: x.band ?? null, status: 'postada', link: await linkHTML(x, null, c, k), channel_msg_id: null,
      owner_chat: +chat, owner_msg_id: null, pkey: x.key, cap: x.cap, img: x.img, casa: c, fids: meta, stake: stakeOf(x, i.kind, k), posted_at: new Date().toISOString() }) });
    rows.push(row);
  }
  const partes = await listaPartes(rows, k);
  let n = 0; const erros: string[] = [];
  for (const [pi, p] of partes.entries()) {
    const r = await send('sendMessage', { chat_id: chat, parse_mode: 'HTML', disable_web_page_preview: true, text: p.text, ...(pi === partes.length - 1 ? { reply_markup: back } : {}) });
    if (!r.ok) { erros.push(r.description); continue; }
    for (const row of p.rows) await sb(`channel_posts?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ owner_chat: +chat, owner_msg_id: r.result.message_id, fids: row.fids }) });
    n += p.rows.length;
  }
  if (erros.length) { // não chegou: as entradas novas dessa mensagem saem do banco (pedir de novo manda outra vez)
    const sem = rows.filter(r => !its.find(i => i.row?.id === r.id)).map(r => r.id);
    if (sem.length) await sb(`channel_posts?id=in.(${sem.join(',')})&owner_msg_id=is.null`, { method: 'DELETE' }).catch(() => {});
  }
  if (nVelha) await send('sendMessage', { chat_id: chat, parse_mode: 'HTML', disable_notification: true, text: `<i>${nVelha} ${nVelha === 1 ? 'entrada ficou' : 'entradas ficaram'} de fora: a odd da 99play está velha (2 h+).</i>` });
  return { ok: !erros.length, n, de: its.length, erros };
}
// uma linha da lista da rodada (simples: link do jogo; bingo: cada perna com o link do jogo dela)
async function itemTxt(r: any, k: Canal, c: string) {
  const f = r.fids ?? {}, x = { legs: r.legs, odd: +r.odd, l10: f.l10 }, L = legsOf(x);
  const st = ({ green: '✅ ', red: '❌ ', void: '↩️ ' } as any)[r.status] ?? '';
  const bil = r.share_code ? ` · <a href="${await shareLink(r.share_code, c, k)}">🎟️ bilhete</a>` : '';
  const head = `${(+f.n || 0) + 1}. ${st}<b>${f.s ? hm(+f.s) : '--:--'}</b> · ${descOf(x)}`;
  if (L.length === 1) return head + (bil || ` · <a href="${await evLink(L[0].ev, c, L[0])}">🔗 jogo</a>`);
  const pernas = await Promise.all(L.map(async (l: any) => `     · ${esc(l.name)} ${mkTxt(l)} @${n2(l.odd)} · <a href="${await evLink(l.ev, c, l)}">jogo</a>`));
  return head + bil + '\n' + pernas.join('\n');
}
// monta as mensagens da lista (até ~3.800 caracteres cada); a 1ª leva o cabeçalho da rodada
async function listaPartes(rows: any[], k: Canal) {
  const c = casaOf(k.cfg.casa), rs = [...rows].sort((a, b) => (+a.fids?.n || 0) - (+b.fids?.n || 0));
  const d = rs[0]?.date ?? etDate(), nS = rs.filter(r => r.kind === 'simples').length, nM = rs.length - nS;
  const topo = `📦 <b>RODADA · ${esc(k.title ?? 'Canal')}</b> · ${d.slice(8, 10)}/${d.slice(5, 7)}${rs[0]?.fids?.tudo ? ' (reenvio)' : ''}\n${nS} simples${nM ? ` + ${nM} ${nM === 1 ? 'bingo' : 'bingos'}` : ''}, na ordem do horário sugerido para programar:`;
  const pe = `<i>🔗 abre o jogo na 99play · 🎟️ = bilhete pronto (script BH · bilhetes 99). A lista se atualiza sozinha.</i>`;
  const partes: { text: string; rows: any[] }[] = [];
  let cur: string[] = [], cr: any[] = [];
  const cont = !rs.some(r => +r.fids?.n === 0); // redesenho de uma mensagem de continuação
  const fecha = () => { if (!cr.length) return; const first = !partes.length && !cont;
    partes.push({ text: `${first ? topo : `📦 <b>RODADA · ${esc(k.title ?? '')}</b> (continuação)`}\n<blockquote expandable>${cur.join('\n')}</blockquote>\n${pe}`, rows: cr }); cur = []; cr = []; };
  for (const r of rs) { const t = await itemTxt(r, k, c); if (cur.join('\n').length + t.length > 3400) fecha(); cur.push(t); cr.push(r); }
  fecha();
  return partes;
}
// redesenha a(s) mensagem(ns) da lista no privado (bilhete pronto, resultado)
async function redesenha(chat: number | string, msg: number | string, k: Canal) {
  const rows: any[] = await sb(`channel_posts?owner_chat=eq.${chat}&owner_msg_id=eq.${msg}&canal_id=eq.${k.id}&select=*`) ?? [];
  if (!rows.length) return { ok: false, erro: 'lista não encontrada' };
  const [p] = await listaPartes(rows, k);
  let r = await TG('editMessageText', { chat_id: chat, message_id: msg, parse_mode: 'HTML', disable_web_page_preview: true, text: p.text,
    reply_markup: { inline_keyboard: [[{ text: '🔁 Reenviar tudo de hoje', callback_data: `/rd ${k.id} tudo` }], [{ text: '⬅️ Menu do canal', callback_data: `/cn ${k.id}` }]] } }, TIP);
  if (!r.ok && /not modified/i.test(r.description ?? '')) r = { ok: true };
  return r;
}
// bilhete pronto numa entrada entregue no privado (canal entregue pelo bot): grava e redesenha a lista
async function repaintBot(row: any, k: Canal, c: string, code: string | null) {
  if (!row.owner_msg_id || !row.owner_chat) return { ok: false, erro: 'entrega sem mensagem no privado' };
  await sb(`channel_posts?id=eq.${row.id}`, { method: 'PATCH', body: JSON.stringify({ casa: c, ...(code ? { share_code: code, link: await shareLink(code, c, k) } : {}) }) });
  if (row.fids?.n == null) { // entrega antiga em card (antes da lista)
    const capF = await capFields({ legs: row.legs, odd: +row.odd, cap: row.cap }, row.kind, code, c, k, +row.stake || 1);
    const r = await tgCaption('editMessageCaption', { chat_id: row.owner_chat, message_id: row.owner_msg_id, ...capF }, 'caption', TIP);
    return r.ok || /not modified/i.test(r.description ?? '') ? { ok: true, id: row.id } : { ok: false, erro: r.description };
  }
  const r = await redesenha(row.owner_chat, row.owner_msg_id, k);
  return r.ok ? { ok: true, id: row.id, casa: CASAS[c].nome, imagem: false, espelho: false } : { ok: false, erro: r.description ?? r.erro };
}
// ---------- webhook externo (16/12, pedido do dono): só as listas do dia, uma vez por categoria, à tarde ----------
// nba_sequencias_jogadores, nba_matchups (até 10) e nba_bingos (até 3), em partes (3 entradas ou 1 bingo por POST, < 3 KB, 2 s entre elas);
// reenvio único com atualizacao: true se mudar muito antes do 1º jogo.
// Hora mínima em bot_config WHK_NBA_HORA (padrão 14, Brasília). Roda a cada canal?run=1 (15 em 15 min), em segundo plano.
async function webhookListas() {
  const hora = +(await cfg('WHK_NBA_HORA', '14')) || 14;
  if (hourBRnow() < hora) return { pulado: `antes das ${hora}h` };
  const date = etDate(), [bot, seq, P] = await Promise.all([getJ('bot.json'), getJ('seq.json'), getJ('canal.json')]);
  if (!bot || bot.date !== date) return { pulado: `bot.json de ${bot?.date ?? '—'}` };
  const L = listasNBA({ bot, seq, canal: P, now: Date.now() }), out: Record<string, unknown> = {};
  for (const c of CATEGORIAS_NBA) {
    const e = (L as any)[c] as any[];
    out[c] = await enviarLista({ base: `top-${c}-${date}`, ids: e.map(x => x.id), inicio: inicioDe(e),
      partes: at => partesNBA({ categoria: c, date, entradas: e, atualizacao: at }) }).catch(err => ({ erro: String(err).slice(0, 160) }));
  }
  return out;
}
async function run() {
  const out: Record<string, unknown> = {};
  out.conferidas = await settle().catch(e => ({ erro: String(e) }));
  out.fechamento = await closing().catch(e => ({ erro: String(e) }));
  if ((await cfg('CANAL_ON', '1')) === '0') return { ...out, skip: 'canais pausados (CANAL_ON=0)' };
  const ks = (await canais()).filter(k => k.cfg.on !== false && k.cfg.modo !== 'espelho');
  out.semanal = await weekly(ks).catch(e => ({ erro: String(e) }));
  if (!ks.length) return { ...out, skip: 'nenhum canal conectado' };
  const P = await getJ('canal.json'), date = etDate();
  if (!P || P.date !== date) return { ...out, skip: `pauta de ${P?.date ?? '—'}, hoje é ${date}` };
  const h = hourBRnow(), now = Date.now();
  const doneAll: any[] = await sb(`channel_posts?date=eq.${date}&select=canal_id,pkey,kind,band,legs`) ?? [];
  const turn = Math.floor(now / STEP); // a ordem dos canais gira a cada rodada: nenhum canal posta sempre primeiro
  const order = ks.map((_, i) => ks[(i + turn) % ks.length]);
  const res: Record<string, unknown> = {};
  for (const k of order) {
    if (k.cfg.gabarito) { res[k.title ?? k.id] = 'gabarito (só lê)'; continue; } // 21/11: canal principal do usuário: o bot nunca posta lá
    if (k.cfg.entrega === 'bot') { res[k.title ?? k.id] = 'entrega pelo bot do tipster (sob pedido)'; continue; } // 06/12: o dono programa
    const pauta = P.v === 2 ? P.canais?.[k.id] : (k.id === ks[0].id ? P : null); // pauta antiga (um canal só)
    if (k.cfg.desde && date < k.cfg.desde) { res[k.title ?? k.id] = `começa na rodada de ${k.cfg.desde}`; continue; } // 22/11: canal novo com data de estreia
    const cedo = h < +(k.cfg.inicio ?? 10); // fila de aprovação: a lista vai ao dono 1 h antes; postar, só a partir do horário
    if (h < +(k.cfg.inicio ?? 10) - (k.cfg.aprovar ? 1 : 0)) { res[k.title ?? k.id] = `antes de ${k.cfg.inicio}h`; continue; }
    if (!pauta?.singles?.length && !pauta?.multis?.length) { await emptyWarn(k, date); res[k.title ?? k.id] = 'pauta vazia'; continue; }
    const done = doneAll.filter(d => d.canal_id === k.id && !MANB.has(d.band));
    const keys = new Set(done.map(d => d.pkey)), bands = new Set(done.filter(d => d.kind === 'multipla').map(d => bandKey(d.band)));
    const pids = new Set(done.filter(d => d.kind === 'simples').flatMap(d => (d.legs ?? []).map((l: any) => l.pid)));
    // trava dos 30%: simples "repetidas" (jogador + mercado já postado em outro canal hoje)
    const others = new Set(doneAll.filter(d => d.canal_id !== k.id && d.kind === 'simples').flatMap(d => (d.legs ?? []).map(identOf)));
    const max = +k.cfg.max || 20, cap = Math.floor(max * .3);
    let shared = done.filter(d => d.kind === 'simples' && (d.legs ?? []).some((l: any) => others.has(identOf(l)))).length;
    const posted: string[] = [];
    const nS = done.filter(d => d.kind === 'simples').length;
    let rest = (pauta.singles ?? []).filter((x: any) => !keys.has(x.key) && !pids.has(x.pid) && fresh(x, now) && (!others.has(identOf(x)) || shared < cap));
    // 06/12: bingos dos canais em modo volume saem sempre (sem precisar de multisPost)
    const multisOn = !!k.cfg.multisPost || k.cfg.modo === 'volume';
    let mOk: Set<string> | null = null, fila: any = null;
    if (k.cfg.aprovar) { // fila de aprovação: manda as novas para o dono e posta só as aprovadas
      const S0 = await jsonCfg(`APROV_S_${k.id}_${date}`), D0 = await jsonCfg(`APROV_D_${k.id}_${date}`), sent0 = new Set(S0.sent ?? []), no0 = new Set(D0.no ?? []);
      const aberto = rest.filter((x: any) => sent0.has(x.key) && !no0.has(x.key)).length; // já na fila (aprovadas ou esperando)
      const novasS = rest.filter((x: any) => !sent0.has(x.key)).slice(0, Math.max(0, max - nS - aberto));
      const mCand = multisOn ? (pauta.multis ?? []).filter((m: any) => !bands.has(bandKey(m.band)) && fresh(m, now)) : [];
      fila = await aprovFila(k, date, h, [...rest.filter((x: any) => sent0.has(x.key)), ...novasS, ...mCand], P.gen);
      rest = cedo ? [] : rest.filter((x: any) => fila.ok.has(x.key) && !fila.no.has(x.key));
      mOk = cedo ? new Set() : fila.ok;
    }
    const need = Math.min(max - nS, rest.length);
    if (need > 0) {
      const deadline = Math.max(...rest.map((x: any) => Date.parse(x.tip) - LEAD));
      const runs = Math.max(1, Math.floor((deadline - now) / STEP));
      const urgent = rest.filter((x: any) => Date.parse(x.tip) - LEAD < now + STEP + 5 * 6e4);
      const n = Math.min(need, 4, Math.max(Math.ceil(need / runs), urgent.length));
      const queue = [...urgent, ...rest.filter((x: any) => !urgent.includes(x))];
      for (const x of queue) {
        if (posted.length >= n) break;
        const rep = others.has(identOf(x)); if (rep && shared >= cap) continue;
        const r = await post(x, 'simples', date, P.gen, k);
        posted.push(r.ok ? `simples ${x.name}` : `erro ${x.name}: ${r.description}`);
        if (!r.ok && await postFail(k, date, r.description)) break;
        if (r.ok) { if (rep) shared++; doneAll.push({ canal_id: k.id, kind: 'simples', pkey: x.key, legs: [{ pid: x.pid, mk: x.mk, side: x.side }] }); }
        await new Promise(ok => setTimeout(ok, 1200));
      }
    }
    // 29/11 (pedido do dono): múltiplas ficam só para ver (/multipla, escadas, app); o sistema não posta nem planilha.
    // Volta só com cfg.multisPost = true no canal.
    for (const m of multisOn ? pauta.multis ?? [] : []) {
      if (bands.has(bandKey(m.band)) || !fresh(m, now)) continue;
      if (mOk && (!mOk.has(m.key) || fila.no.has(m.key))) continue; // fila de aprovação: só bingo aprovado
      const first = Math.min(...m.legs.map((l: any) => Date.parse(l.tip)));
      if (h < slotOf(m) && first - now > 90 * 6e4) continue;
      const r = await post(m, 'multipla', date, P.gen, k);
      posted.push(r.ok ? `múltipla ${m.band} @${m.odd}` : `erro múltipla ${m.band}: ${r.description}`);
      if (!r.ok && await postFail(k, date, r.description)) break;
      await new Promise(ok => setTimeout(ok, 1200));
    }
    res[k.title ?? k.id] = { simples_hoje: nS + posted.filter(p => p.startsWith('simples')).length, repetidas: shared, posted, ...(fila ? { fila: { mandou: fila.mandou, esperando: fila.pend, aprovadas: fila.ok.size } } : {}) };
  }
  return { ...out, date, canais: res };
}
// ---------- fechamento (CLV): a odd/linha da 99play em cada perna, regravada a cada rodada até o jogo começar ----------
async function closing() {
  const open: any[] = await sb('channel_posts?status=eq.postada&select=id,legs') ?? [];
  const now = Date.now(), live = open.filter(p => (p.legs ?? []).some((l: any) => Date.parse(l.tip) > now));
  if (!live.length) return 0;
  const L = await getJ('linhas99.json').catch(() => null);
  if (!L?.l) return 0; // 29/11: sem Finta na NBA
  let n = 0;
  for (const p of live) {
    let legs = p.legs, ch = false;
    if (L?.l) { const r = updateClosing(legs, L.l, { now, gen: L.gen }); legs = r.legs; ch ||= r.changed; }
    if (ch) { await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ legs }) }); n++; }
  }
  return n;
}
// ---------- resultados do canal para o painel e a planilha (token próprio de cada canal) ----------
async function tokOf(id: number | string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${await cfg('WEBHOOK_SECRET')}:resultados:${id}`));
  return [...new Uint8Array(d)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
}
async function resultados(cid: string, dias: number) {
  const k = (await canais()).find(c => String(c.id) === String(cid)); if (!k) return null;
  const from = new Date(Date.parse(etDate() + 'T12:00:00Z') - (dias - 1) * 864e5).toISOString().slice(0, 10);
  const rows: any[] = await sb(`channel_posts?canal_id=eq.${k.id}&date=gte.${from}&select=id,date,created_at,kind,band,odd,stake,status,profit,legs&order=id.asc`) ?? [];
  const res = await getJ('results.json').catch(() => null);
  const real = (date: string, l: any) => { const a = linhaDe(res, date, l); if (!a || !(a[0] > 0)) return null; return String(l.stat).split('+').reduce((s: number, x: string) => s + (IDX[x]?.(a) ?? 0), 0); };
  return { canal: k.title, de: from, ate: etDate(), gen: new Date().toISOString(), posts: rows.map(p => ({
    id: p.id, date: p.date, hora: hourBR(p.created_at), kind: p.kind, band: p.band, odd: +p.odd, stake: +p.stake || 1, status: p.status, profit: +p.profit || 0,
    clv: (({ vs, ...c }) => c)(postClv({ odd: +p.odd, legs: p.legs })),
    legs: (p.legs ?? []).map((l: any) => ({ name: l.name, team: l.team, opp: l.opp, mk: l.mk, side: l.side, line: +l.line, odd: +l.odd, tip: l.tip, cline: l.cline ?? null, close: l.close ?? null, real: real(p.date, l), v: legVerdict(l).v })),
  })) };
}
const MKL: Record<string, string> = { PTS: 'Pontos', REB: 'Rebotes', AST: 'Assistências', '3PM': 'Bolas de 3 convertidas', PRA: 'Pts+Reb+Ast', PR: 'Pts+Reb', PA: 'Pts+Ast', RA: 'Reb+Ast', FGM: 'Arremessos convertidos', FGA: 'Arremessos tentados', '2PM': 'Arremessos de 2 convertidos', '2PA': 'Arremessos de 2 tentados', '3PA': 'Bolas de 3 tentadas', FTM: 'Lances livres convertidos', FTA: 'Lances livres tentados', STL: 'Roubos', BLK: 'Tocos', SB: 'Roubos+Tocos', TOV: 'Erros', PF: 'Faltas' };
function toCSV(R: any) {
  const q = (x: unknown) => { const s = x == null ? '' : String(x); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const head = ['Data', 'Hora', 'Tipo', 'Faixa', 'Entrada', 'Mercado', 'Lado', 'Linha', 'Odd', 'Linha fechamento', 'Odd fechamento', 'CLV %', 'Bateu o fechamento', 'Resultado real', 'Resultado', 'Stake', 'Lucro (un)'];
  const out = [head.join(',')];
  for (const p of R.posts) {
    const s = p.kind === 'simples', l = p.legs[0] ?? {};
    const entrada = p.legs.map((x: any) => `${x.name} ${MKL[x.mk] ?? x.mk} ${x.side === 'o' ? 'mais' : 'menos'} ${x.line} @${x.odd}`).join(' | ');
    out.push([p.date, p.hora, s ? 'Simples' : 'Múltipla', p.band ?? '', entrada, s ? (MKL[l.mk] ?? l.mk) : `${p.legs.length} pernas`, s ? (l.side === 'o' ? 'Mais' : 'Menos') : '', s ? l.line : '', p.odd,
      s ? (l.cline ?? '') : '', p.clv.closeOdd ?? (s ? '' : `${p.clv.f} a favor / ${p.clv.c} contra`), p.clv.clv == null ? '' : Math.round(p.clv.clv * 1000) / 10,
      p.clv.bateu == null ? '' : p.clv.bateu ? 'Sim' : 'Não', s ? (l.real ?? '') : p.legs.map((x: any) => x.real ?? '-').join(' | '),
      { green: 'Green', red: 'Red', void: 'Anulada', postada: 'Aberta' }[p.status as string] ?? p.status, p.stake, p.status === 'postada' ? '' : p.profit].map(q).join(','));
  }
  return out.join('\n') + '\n';
}

// o Telegram recusou o post por permissão (bot tirado do canal, sem "postar mensagens"...): avisa o dono 1x por dia
async function postFail(k: Canal, date: string, desc = '') {
  if (!/rights|forbidden|not found|kicked|not a member|administrator|CHAT_WRITE|have no/i.test(desc)) return false;
  const key = `CANAL_ERRO_${k.id}_${date}`;
  if (!(await cfg(key))) {
    const own = await owner(k);
    if (own) await TG('sendMessage', { chat_id: own, parse_mode: 'HTML', text: `⚠️ <b>Não consegui postar em ${esc(k.title ?? 'um canal')}</b>: ${esc(desc)}\nConfira se o bot ainda é administrador com permissão de postar (/canais → canal → 🔐 Permissões).` });
    await setCfg(key, '1');
  }
  return true;
}
// pauta vazia: quase sempre é o leitor da 99play parado (sem linha da 99play não sai entrada). Avisa o dono uma vez por dia.
async function emptyWarn(k: Canal, date: string) {
  const key = `CANAL_AVISO_${k.id}_${date}`;
  if (await cfg(key)) return;
  // 03/12: a 99play vem da API da ClearEdge (public/data/fonte99.json); o leitor do PC é só reserva
  const [snap] = await sb('c99_snapshots?select=taken_at&order=taken_at.desc&limit=1').catch(() => []) ?? [];
  const api = await fetch(APP + 'fonte99.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  const last = Math.max(Date.parse(snap?.taken_at ?? '') || 0, Date.parse(api?.gen ?? '') || 0);
  const age = last ? (Date.now() - last) / 36e5 : Infinity;
  const quando = last ? new Date(last).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—';
  const own = await owner(k);
  if (own) await TG('sendMessage', { chat_id: own, parse_mode: 'HTML', text: age >= 2
    ? `📢 <b>${esc(k.title ?? 'Canal')} parado</b>: a pauta de hoje está vazia porque a 99play não tem linha nova desde <b>${quando}</b> (nem pela API da ClearEdge, nem pelo leitor do PC).\nSe a API voltar, as entradas entram na próxima coleta e o canal volta a postar sozinho.`
    : `📢 <b>${esc(k.title ?? 'Canal')}</b>: a pauta de hoje ainda está vazia para os filtros deste canal. Se continuar assim, afrouxe a odd mínima, o EV ou os mercados no /canais.` });
  await setCfg(key, '1');
}

// ---------- trocar o link (e a imagem) pelo bilhete pronto; trocar a casa do post ----------
async function rowBy(msg: string | null, id: string | null, ch: string | null = null, cid: string | null = null) {
  let q = id ? `id=eq.${encodeURIComponent(id)}` : `owner_msg_id=eq.${encodeURIComponent(msg ?? '')}`;
  if (!id && ch) { const k = (await canais()).find(x => String(x.chat_id) === String(cid)); q = `channel_msg_id=eq.${encodeURIComponent(ch)}${k ? `&canal_id=eq.${k.id}` : ''}`; }
  return ((await sb(`channel_posts?${q}&select=*`)) ?? [])[0];
}
async function relink(msg: string | null, id: string | null, code: string, photo: string | null, ch: string | null = null, cid: string | null = null) {
  const row = await rowBy(msg, id, ch, cid); if (!row) return { ok: false, erro: 'post não encontrado' };
  return repaint(row, casaOf(row.casa), code, photo);
}
async function setCasa(id: string, c: string) {
  const row = await rowBy(null, id); if (!row) return { ok: false, erro: 'post não encontrado' };
  return repaint(row, casaOf(c), row.share_code ?? null, null);
}

// 24/11: acha a linha do jogador pelo ID e, se o provedor mudou (NBA ↔ ESPN muda o ID), pelo nome
const nn = (s: any) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z]/g, '');
function linhaDe(res: any, date: string, l: any) {
  const S = res?.stats?.[date]; if (!S) return undefined; if (S[l.pid]) return S[l.pid];
  const k = nn(l.name); if (!k) return undefined;
  const p = Object.keys(S).find(x => nn(res.names?.[x]) === k); return p ? S[p] : undefined;
}
// ---------- conferir: green/red respondendo o próprio post; resumo do dia só para o dono ----------
async function settle() {
  const open: any[] = await sb('channel_posts?status=eq.postada&select=id,canal_id,date,kind,legs,odd,band,channel_msg_id,stake,espelho_chat,espelho_msg,cap,owner_chat,owner_msg_id,fids') ?? [];
  if (!open.length) return 0;
  // gabarito · futebol (21/11): corrige pela ESPN, sem mandar nada no canal nem no privado
  AUTO_MAN.length = 0;
  // 08/12: bets do dono no bot do tipster (📸) de futebol, lidas no print, também corrigem pela ESPN
  const capOf = (p: any) => { try { return JSON.parse(p.cap ?? '{}') ?? {}; } catch { return {}; } };
  const fut = await settleFut(open.filter(p => !(p.legs ?? []).length && (p.band === 'gab' || (MANB.has(p.band) && capOf(p).esporte === 'Futebol' && capOf(p).ocr)))).catch(e => { console.error('futebol', e); return 0; });
  // 21/12: mercados de time da NBA (vencedor, handicap, total) nas entradas sem jogador
  const jogo = await settleNBAjogo(open.filter(p => !(p.legs ?? []).length && capOf(p).ocr && capOf(p).esporte !== 'Futebol' && (p.band === 'gab' || MANB.has(p.band)))).catch(e => { console.error('nbajogo', e); return 0; });
  let n = 0; const days = new Set<string>(), listas = new Set<string>();
  const isFV = (p: any) => (p.legs ?? []).length > 0 && p.legs.every((l: any) => l.sp === 'fut');
  // 06/12: canal de futebol (ODD VIP) corrige pelo histórico do Black House Futebol (placar e 1º tempo de cada jogo)
  const FV = open.filter(isFV);
  if (FV.length) {
    const G = await gradeFutVol(FV).catch(e => { console.error('futvol', e); return new Map<number, string[]>(); });
    for (const p of FV) { const st = G.get(p.id); if (st && !st.includes('falta')) await fecha(p, st); }
  }
  const res = await getJ('results.json');
  const done = (date: string, team: string) => !!res?.games?.[date]?.some((g: any[]) => g[1] === team || g[2] === team);
  for (const p of res?.stats ? open : []) {
    const legs = p.legs ?? [];
    if (!legs.length || isFV(p)) continue; // gabarito sem pernas de NBA (futebol: settleFut acima; não leu: fica pendente)
    // gabarito: o time pode não estar no slate (post de outro dia); vale o jogador com estatística no dia, ou o dia já fechado
    const pronto = p.band === 'gab' || MANB.has(p.band) ? res.dates?.includes(p.date) && (legs.every((l: any) => linhaDe(res, p.date, l)) || (res.dates.at(-1) > p.date))
      : res.dates?.includes(p.date) && !legs.some((l: any) => !done(p.date, l.team));
    if (!pronto) continue;
    let st = legs.map((l: any) => {
      const a = linhaDe(res, p.date, l); if (!a) return 'falta'; if (!(a[0] > 0)) return 'void';
      const v = String(l.stat).split('+').reduce((s: number, k: string) => s + (IDX[k]?.(a) ?? 0), 0);
      return v === +l.line ? 'void' : (l.side === 'o' ? v > +l.line : v < +l.line) ? 'green' : 'red';
    });
    // jogador sem linha nos resultados (nem pelo ID nem pelo nome): espera; só depois de 2 dias conta como "não entrou".
    // Em 24/11 a troca NBA → ESPN mudou os IDs e anulou todas as entradas de 23/11 por engano.
    if (st.includes('falta')) { if (!(res.dates.at(-1) > ymdIso(p.date, 1))) continue; st = st.map((x: string) => x === 'falta' ? 'void' : x); }
    await fecha(p, st);
  }
  for (const l of listas) { const [ch, msg, cid] = l.split('|'); await redesenha(ch, msg, await canalById(cid)).catch(e => console.error('lista', e)); }
  for (const d of days) { const [date, cid] = d.split('|'); await dayReport(date, cid).catch(e => console.error('resumo', e)); }
  if (AUTO_MAN.length) await avisaTipster([...AUTO_MAN]).catch(e => console.error('tipster', e));
  return n + fut + jogo;
  // grava o resultado de um post (st = status de cada perna), avisa no canal e marca a lista do bot e o resumo do dia
  async function fecha(p: any, st: string[]) {
    const legs = p.legs ?? [];
    const live = legs.filter((_: any, i: number) => st[i] !== 'void');
    const status = st.includes('red') ? 'red' : !live.length ? 'void' : 'green';
    // todas as pernas valendo: a odd do post (no Criar Aposta é a odd estimada da casa, não o produto das pernas)
    const odd = live.length === legs.length && +p.odd > 1 ? +p.odd : live.reduce((o: number, l: any) => o * +l.odd, 1);
    // gabarito sem odd lida: o red perde a stake mesmo assim; o green fica com lucro 0 (sem odd não há como calcular)
    const stk = +p.stake || 1, profit = status === 'green' ? (odd > 1 ? Math.round(stk * (odd - 1) * 100) / 100 : 0) : status === 'red' ? -stk : 0;
    await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ status, profit, settled_at: new Date().toISOString() }) });
    const k = await canalById(p.canal_id), chat = k?.chat_id;
    if (k?.cfg.resultado !== false && chat && p.channel_msg_id) {
      const text = status === 'green' ? `✅ <b>GREEN</b>${live.length < legs.length ? ` <i>(perna anulada; odd ${n2(odd)})</i>` : ''}` : status === 'red' ? '❌ <b>RED</b>' : `↩️ <b>Anulada</b> <i>(${legs[0]?.sp ? 'jogo não aconteceu' : 'jogador não entrou'})</i>`;
      await TG('sendMessage', { chat_id: chat, text, parse_mode: 'HTML', reply_parameters: { message_id: p.channel_msg_id, allow_sending_without_reply: true }, disable_notification: true });
      if (p.espelho_msg) await TG('sendMessage', { chat_id: p.espelho_chat, text, parse_mode: 'HTML', reply_parameters: { message_id: p.espelho_msg, allow_sending_without_reply: true }, disable_notification: true });
    }
    if (MANB.has(p.band)) AUTO_MAN.push(p.id);
    if (k?.cfg.entrega === 'bot' && p.owner_msg_id && p.fids?.n != null) listas.add(`${p.owner_chat}|${p.owner_msg_id}|${p.canal_id}`); // 06/12: lista da rodada
    days.add(`${p.date}|${p.canal_id}`); n++;
  }
}
// ---------- canal de futebol (ODD VIP, 06/12): placar final e do 1º tempo pelo histórico do Black House Futebol ----------
// Cada perna leva o jogo (fx, id da API-Football) e o arquivo do histórico (hf, ex. "PL-2026"), atualizado a cada 30 min.
// Jogo que não aparece em 3 dias (adiado/cancelado) = anulada.
const HIST_FUT = 'https://raw.githubusercontent.com/gabrielcbjr29/black-house-futebol/main/data/hist/';
async function gradeFutVol(posts: any[]) {
  const files = new Map<string, Map<number, any>>(), out = new Map<number, string[]>();
  const load = async (f: string) => {
    if (!files.has(f)) {
      const t = /^[A-Z0-9]+-\d{4}$/.test(f) ? await fetch(HIST_FUT + f + '.ndjson').then(r => r.ok ? r.text() : '').catch(() => '') : '';
      const m = new Map<number, any>(); for (const ln of t.split('\n')) { try { const x = JSON.parse(ln); if (x?.id) m.set(+x.id, x); } catch { /* linha vazia */ } }
      files.set(f, m);
    }
    return files.get(f)!;
  };
  for (const p of posts) {
    const st: string[] = [];
    for (const l of p.legs) {
      if (Date.parse(l.tip) + 125 * 6e4 > Date.now()) { st.push('falta'); continue; } // jogo ainda não acabou
      const m = (await load(String(l.hf ?? ''))).get(+l.fx), s = /1T$/.test(l.mk) ? m?.g1 : m?.g;
      if (!Array.isArray(s) || s[0] == null || s[1] == null) { st.push(Date.now() - Date.parse(l.tip) > 3 * 864e5 ? 'void' : 'falta'); continue; }
      const over = /^BTTS/.test(l.mk) ? s[0] > 0 && s[1] > 0 : s[0] + s[1] > +l.line, hit = l.side === 'u' ? !over : over;
      st.push(!/^BTTS/.test(l.mk) && s[0] + s[1] === +l.line ? 'void' : hit ? 'green' : 'red');
    }
    out.set(p.id, st);
  }
  return out;
}
// ---------- gabarito · futebol: placar do dia (soccer/all) + resumo da partida da ESPN ----------
const ESPN_FUT = 'https://site.api.espn.com/apis/site/v2/sports/soccer/all/';
const ymd = (d: string, plus = 0) => new Date(Date.parse(d + 'T12:00:00Z') + plus * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
async function settleFut(posts: any[]) {
  const today = etDate();
  const P = posts.map(p => ({ p, c: (() => { try { return JSON.parse(p.cap ?? '{}'); } catch { return {}; } })() }))
    // futebol, e também entrada sem esporte na legenda que não virou perna de NBA (se não for futebol, não acha o jogo)
    .filter(x => (x.c.esporte === 'Futebol' || !x.c.esporte || x.c.manual) && !['Tênis', 'NBA'].includes(x.c.esporte) && x.p.date >= ymdIso(today, -5)); // até 4 dias para trás
  if (!P.length) return 0;
  const boards = new Map<string, any[]>(), sums = new Map<string, any>();
  const H = { 'User-Agent': 'Mozilla/5.0 (blackhouse-gabarito)', Accept: 'application/json' };
  const errs: string[] = [];
  const get = (u: string) => fetch(u, { headers: H }).then(async r => { if (!r.ok) { errs.push(`${r.status} ${u.slice(-30)}`); return null; } return r.json(); }).catch(e => { errs.push(String(e).slice(0, 80)); return null; });
  // 21/12: limit=500 (sem ele a ESPN corta em 100 jogos e sábado cheio ficava "jogo não encontrado")
  const board = async (d: string) => { if (!boards.has(d)) boards.set(d, (await get(ESPN_FUT + 'scoreboard?limit=500&dates=' + d))?.events ?? []); return boards.get(d)!; };
  let n = 0;
  for (const { p, c } of P) {
    const text = `${c.ocr ?? ''}\n${c.t ?? ''}`;
    // dias: o do post, o seguinte (véspera / madrugada em UTC) e os impressos no bilhete (múltipla de dois dias)
    const dias = [...new Set([p.date, ymdIso(p.date, 1), ...datesIn(text, p.date)])].filter(d => Math.abs(Date.parse(d) - Date.parse(p.date)) <= 4 * 864e5);
    const events: any[] = []; const vistos = new Set<string>();
    for (const d of dias) for (const e of await board(ymd(d))) if (!vistos.has(e.id)) { vistos.add(e.id); events.push(e); }
    const S: Record<string, any> = {};
    for (const { ev } of findGames(text.split(/\n+/).map((x: string) => x.trim()).filter(Boolean), events, p.date) as any[]) {
      if (ev?.status?.type?.state !== 'post') continue;
      if (!sums.has(ev.id)) sums.set(ev.id, await get(ESPN_FUT + 'summary?event=' + ev.id));
      if (sums.get(ev.id)) S[ev.id] = sums.get(ev.id);
    }
    n += await gravaGab(p, c, gradeBilhete(text, events, S, p.date), { nev: events.length, err: errs.slice(-2) });
  }
  return n;
}
/* grava o resultado de uma entrada sem pernas de jogador (futebol e mercados de time da NBA); sem resultado, guarda o motivo */
async function gravaGab(p: any, c: any, g: any, extra: any = {}) {
  const cap = JSON.stringify({ ...c, fut: { legs: g.legs, why: g.why ?? null, ...extra, em: new Date().toISOString() } });
  if (!g.status) { if (JSON.stringify(c.fut?.legs ?? null) !== JSON.stringify(g.legs) || (c.fut?.why ?? null) !== (g.why ?? null)) await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ cap }) }); return 0; }
  const stk = +p.stake || 1, odd = +p.odd, multi = /m[uú]ltipla/i.test(c.ocr ?? '');
  const profit = g.status === 'green' ? (odd > 1 ? Math.round(stk * (odd - 1) * 100) / 100 : 0) : g.status === 'red' ? -stk : 0;
  await sb(`channel_posts?id=eq.${p.id}`, { method: 'PATCH', body: JSON.stringify({ status: g.status, profit, settled_at: new Date().toISOString(), cap, ...(multi && p.band === 'gab' ? { kind: 'multipla' } : {}) }) });
  if (MANB.has(p.band)) AUTO_MAN.push(p.id);
  return 1;
}
async function settleNBAjogo(posts: any[]) {
  const P = posts.map(p => ({ p, c: (() => { try { return JSON.parse(p.cap ?? '{}'); } catch { return {}; } })() })).filter(x => !x.c.aviso && x.p.date >= ymdIso(etDate(), -5));
  const D: Record<string, any> = {}; let n = 0;
  for (const { p, c } of P) {
    const text = `${c.ocr ?? ''}\n${c.t ?? ''}`; if (!gradeNBAjogo(text, {}, p.date)) continue; // sem mercado de time
    for (const d of diasNBA(text, p.date) as string[]) if (!(d in D)) D[d] = await fetch('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard?dates=' + ymd(d)).then(r => r.ok ? r.json() : null).then(j => j ? placar(j.events) : undefined).catch(() => undefined);
    n += await gravaGab(p, c, gradeNBAjogo(text, D, p.date));
  }
  return n;
}
const ymdIso = (d: string, plus = 0) => new Date(Date.parse(d + 'T12:00:00Z') + plus * 864e5).toISOString().slice(0, 10);
// linha do fechamento no resumo do dono: quantas simples pegaram odd/linha melhor que a de fechamento e como foram
function fech(all: any[]) {
  const S = all.filter(p => p.kind === 'simples' && p.status !== 'void').map(p => ({ p, c: postClv({ odd: +p.odd, legs: p.legs }) })).map(x => ({ ...x, b: x.c.bateu }));
  const lidas = S.filter(x => x.c.s < x.c.n); if (!lidas.length) return '';
  const fav = lidas.filter(x => x.b), g = fav.filter(x => x.p.status === 'green').length;
  return `\nFechamento: ${fav.length} de ${lidas.length} simples bateram o fechamento${fav.length ? ` (${g} green)` : ''}`;
}
async function dayReport(date: string, cid: string) {
  const all: any[] = (await sb(`channel_posts?date=eq.${date}&canal_id=eq.${cid}&select=kind,status,profit,odd,band,legs`) ?? []).filter((p: any) => !MANB.has(p.band));
  const key = `CANAL_RESUMO_${cid}_${date}`;
  if (!all.length || all.some(p => p.status === 'postada') || (await cfg(key))) return;
  const k = await canalById(cid), own = await owner(k); if (!own) return;
  if (k?.cfg?.gabarito) return; // gabarito: nada no privado; o dono pede o resultado em /resultadoscanal
  if (k?.cfg?.entrega === 'bot') return; // 08/12: canais do tipster: o placar é só das bets que o dono manda (bot do tipster)
  const part = (k: string) => { const xs = all.filter(p => p.kind === k), g = xs.filter(p => p.status === 'green').length, r = xs.filter(p => p.status === 'red').length;
    const u = xs.reduce((s, p) => s + (+p.profit || 0), 0); return { n: xs.length, g, r, u }; };
  const S = part('simples'), M = part('multipla'), CA = (() => { const xs = all.filter(p => /^ca-/.test(p.band ?? '')); // Método Criar Aposta (dentro das múltiplas)
    return { n: xs.length, g: xs.filter(p => p.status === 'green').length, r: xs.filter(p => p.status === 'red').length, u: xs.reduce((s, p) => s + (+p.profit || 0), 0) }; })(), U = S.u + M.u;
  const u = (x: number) => (x >= 0 ? '+' : '') + x.toFixed(2).replace('.', ',') + 'u';
  const [, mm, dd] = date.split('-');
  await TG('sendMessage', { chat_id: own, parse_mode: 'HTML', text: `📊 <b>${esc(k.title ?? 'Canal')} · ${dd}/${mm}</b>\n<blockquote>Simples: ${S.g} ✅ · ${S.r} ❌ de ${S.n} · <b>${u(S.u)}</b>\nMúltiplas: ${M.g} ✅ · ${M.r} ❌ de ${M.n} · <b>${u(M.u)}</b>\n${CA.n ? `  ↳ Criar Aposta: ${CA.g} ✅ · ${CA.r} ❌ de ${CA.n} · <b>${u(CA.u)}</b>\n` : ''}Dia: <b>${u(U)}</b> (em unidades)${fech(all)}</blockquote>` }, k?.cfg?.entrega === 'bot' ? TIP : undefined); // 06/12: canal do tipster → resumo no bot dele
  await setCfg(key, '1');
}

// ---------- resumo semanal no canal (segunda, a partir das 10h): placar completo da semana + os melhores greens ----------
// Mostra greens e reds (placar honesto); os destaques são os greens de maior odd. Com canal oficial ligado, vai para o
// oficial e conta só o que foi copiado para lá.
async function weekly(ks: Canal[]) {
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' }).format(new Date());
  if (wd !== 'Mon' || hourBRnow() < 10) return 0;
  const today = etDate(), day = (n: number) => new Date(Date.parse(today + 'T12:00:00Z') - n * 864e5).toISOString().slice(0, 10);
  const from = day(7), to = day(1); let n = 0;
  for (const k of ks.filter(k => k.cfg.semanal)) {
    const key = `CANAL_SEMANA_${k.id}_${today}`; if (await cfg(key)) continue;
    const t = k.cfg.espelho ? (await canais()).find(x => String(x.id) === String(k.cfg.espelho)) : null;
    let rows: any[] = await sb(`channel_posts?canal_id=eq.${k.id}&date=gte.${from}&date=lte.${to}&status=in.(green,red)&select=kind,status,profit,odd,legs,espelho_msg`) ?? [];
    if (t) rows = rows.filter(r => r.espelho_msg);
    await setCfg(key, '1');
    if (!rows.length) continue;
    const g = rows.filter(r => r.status === 'green'), u = rows.reduce((a, r) => a + (+r.profit || 0), 0);
    const top = g.sort((a, b) => +b.odd - +a.odd).slice(0, 8).map(r => r.kind === 'multipla' ? `✅ Múltipla @${n2(+r.odd)} (${(r.legs ?? []).length} pernas)`
      : `✅ ${esc(r.legs?.[0]?.name ?? '')} ${r.legs?.[0] ? mkTxt(r.legs[0]) : ''} @${n2(+r.odd)}`);
    const dm = (d: string) => d.slice(8, 10) + '/' + d.slice(5, 7);
    const text = `📊 <b>RESUMO DA SEMANA</b> · ${dm(from)} a ${dm(to)}\n<blockquote>✅ ${g.length} greens · ❌ ${rows.length - g.length} reds · ${Math.round(100 * g.length / rows.length)}% de acerto\n💰 Resultado: <b>${u >= 0 ? '+' : ''}${n2(u)} unidades</b></blockquote>\n🔥 <b>Destaques</b>\n${top.join('\n')}`;
    const r = await TG('sendMessage', { chat_id: (t ?? k).chat_id, text, parse_mode: 'HTML' });
    if (r.ok) n++;
  }
  return n;
}

Deno.serve(guarda('canal', async (req: Request) => {
  const u = new URL(req.url);
  try {
    const secret = await cfg('WEBHOOK_SECRET');
    // 29/11: a chave vai no cabeçalho x-bh-key (?run=1); o formato antigo (?run=<segredo>) continua valendo
    const ok = (k: string) => autorizado(req, u, k, secret);
    if (ok('run')) { emSegundoPlano(webhookListas().catch(e => console.error('webhook listas', e))); return json(await run()); }
    if (ok('relink')) return json(await relink(u.searchParams.get('msg'), u.searchParams.get('id'), u.searchParams.get('code') ?? '', u.searchParams.get('photo'), u.searchParams.get('ch'), u.searchParams.get('cid')));
    if (ok('rodada')) return json(await rodada(u.searchParams.get('canal'), u.searchParams.get('chat'), u.searchParams.get('tudo') === '1')); // 06/12: bot do tipster
    if (ok('casa')) return json(await setCasa(u.searchParams.get('id') ?? '', u.searchParams.get('c') ?? '99'));
    if (ok('abertos')) { // posts recentes do canal ainda sem bilhete pronto, para o bot perguntar de qual é o link
      const d = etDate(), y = new Date(Date.parse(d + 'T12:00:00Z') - 864e5).toISOString().slice(0, 10), cid = u.searchParams.get('canal');
      return json(await sb(`channel_posts?date=in.(${d},${y})&share_code=is.null&status=eq.postada&or=(band.is.null,band.not.in.(man,manb,super))${cid ? `&canal_id=eq.${encodeURIComponent(cid)}` : ''}&select=id,kind,band,odd,legs,casa&order=id.desc&limit=8`) ?? []);
    }
    if (ok('preview')) {
      const P = await getJ('canal.json'), k = await canalById(u.searchParams.get('canal')), own = await owner(k);
      const pauta = P?.v === 2 ? P.canais?.[k?.id] : P;
      if (!pauta || !own) return json({ ok: false, erro: 'sem pauta ou sem dono' });
      const s = pauta.singles?.[0], m = pauta.multis?.[0], pc = u.searchParams.get('c') ?? undefined;
      return json({ ok: true, canal: k.title, simples: s ? (await post(s, 'simples', P.date, P.gen, k, own, pc)).ok : null, multipla: m ? (await post(m, 'multipla', P.date, P.gen, k, own, pc)).ok : null,
        pauta: { date: P.date, simples: pauta.singles?.length, multiplas: pauta.multis?.map((x: any) => x.band + '@' + x.odd) } });
    }
    if (u.searchParams.has('resultados')) { // painel e planilha do canal: público só com o token daquele canal
      const cors = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
      const cid = u.searchParams.get('resultados') ?? '';
      if (!secret || !safeEq(u.searchParams.get('t'), await tokOf(cid))) return new Response(JSON.stringify({ ok: false, erro: 'link inválido' }), { status: 403, headers: { ...cors, 'Content-Type': 'application/json' } });
      const R = await resultados(cid, Math.min(400, Math.max(1, +(u.searchParams.get('dias') ?? 120) || 120)));
      if (!R) return new Response(JSON.stringify({ ok: false, erro: 'canal não encontrado' }), { status: 404, headers: { ...cors, 'Content-Type': 'application/json' } });
      if (u.searchParams.get('fmt') === 'csv') return new Response(toCSV(R), { headers: { ...cors, 'Content-Type': 'text/csv; charset=utf-8' } });
      return new Response(JSON.stringify(R), { headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
    }
    if (ok('tok')) return json({ canal: u.searchParams.get('canal'), t: await tokOf(u.searchParams.get('canal') ?? '') });
    if (u.searchParams.has('hub')) { // público: só o necessário para a divisão (sem chat, dono ou links)
      const ks = (await canais()).filter(k => k.cfg.on !== false && k.cfg.modo !== 'espelho'), d = etDate();
      const pick = (c: any) => ({ max: c.max, oddMin: c.oddMin, oddMax: c.oddMax, evMin: c.evMin, mercados: c.mercados, lado: c.lado, multis: c.multis, metodo: c.metodo ?? null,
        ...(c.modo === 'volume' ? { modo: 'volume', bingos: c.bingos ?? null, legMin: c.legMin, legMax: c.legMax } : {}), ...(c.modo === 'futebol' ? { modo: 'futebol' } : {}) }); // 06/12: modo volume e futebol
      const postados = (await sb(`channel_posts?date=eq.${d}&select=canal_id,kind,pkey,band,legs`) ?? []).map((p: any) => ({ ...p, legs: (p.legs ?? []).map((l: any) => ({ pid: l.pid, mk: l.mk, side: l.side })) }));
      return json({ date: d, canais: ks.map(k => ({ id: k.id, cfg: pick(k.cfg) })), postados });
    }
    return json({ ok: true });
  } catch (e) { return json({ ok: false, erro: String((e as Error).message) }, 500); }
}));
