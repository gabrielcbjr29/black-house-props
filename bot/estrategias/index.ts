// Fábrica de estratégias: registra em papel as entradas do dia de cada estratégia (public/data/strategies.json),
// confere com os resultados (results.json) e entrega o relatório (CSV para a planilha, JSON para o bot/painel).
//   ?record=<WEBHOOK_SECRET>  grava as entradas novas (com alerta no Telegram) e atualiza o fechamento das já gravadas
//                             dos jogos que ainda não começaram (pg_cron, a cada 15 min); &silent=1 grava sem alertar
//   ?settle=<WEBHOOK_SECRET>  confere as entradas abertas dos dias com box score (pg_cron, de manhã)
//   ?csv=<REPORT_TOKEN>       todas as entradas em CSV (aba Estratégias da planilha)
//   ?stats=1                  resumo por estratégia (view strategy_stats)
//   ?placar=1                 placar público agregado para o app (função SQL placar_json; CORS; cache 60 s)
//   ?veredito=1               veredito pelo fechamento (CLV) por método, estratégia, lado e faixa de valor: só números
//                             agregados das entradas do papel (public/clv.js; CORS; cache 120 s)
import { autorizado, safeEq } from '../_shared/auth.ts';
import { veredito } from '../../public/clv.js';
import { guarda, registraErro } from '../_shared/guarda.ts';
const APP = 'https://gabrielcbjr29.github.io/black-house-props/data/';
const ODD_EST = 1.87;
const MK2STAT: Record<string, string> = { PTS: 'pts', REB: 'reb', AST: 'ast', '3PM': 'tpm', PRA: 'pts+reb+ast', PR: 'pts+reb', PA: 'pts+ast', RA: 'reb+ast', FGM: 'fgm', FGA: 'fga', '2PM': 'twom', '2PA': 'twoa', '3PA': 'tpa', FTM: 'ftm', FTA: 'fta', STL: 'stl', BLK: 'blk', SB: 'stl+blk', TOV: 'tov', PF: 'pf' };
const IDX: Record<string, (a: number[]) => number> = { pf: a => a[7], pts: a => a[1], reb: a => a[2], ast: a => a[3], stl: a => a[4], blk: a => a[5], tov: a => a[6], fgm: a => a[8], fga: a => a[9], tpm: a => a[10], tpa: a => a[11], ftm: a => a[12], fta: a => a[13], twoa: a => a[9] - a[11], twom: a => a[8] - a[10] };
const json = (x: unknown, status = 200, extra: Record<string, string> = {}) => new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'content-type' };
async function sb(path: string, init: RequestInit = {}) {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key!, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error('banco ' + r.status + ' ' + (await r.text()).slice(0, 160));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
// todas as linhas (o PostgREST devolve no máximo 1000 por vez): páginas de 1000 pelo cabeçalho Range
async function sbAll(path: string) {
  const out: any[] = [];
  for (let i = 0; i < 100; i++) { const pg = await sb(path, { headers: { Range: `${i * 1000}-${i * 1000 + 999}` } }) ?? []; out.push(...pg); if (pg.length < 1000) break; }
  return out;
}
const cfg = async (k: string) => (await sb(`bot_config?key=eq.${k}&select=value`))?.[0]?.value as string | undefined;
const getJ = (f: string) => fetch(APP + f + '?t=' + Math.floor(Date.now() / 120_000), { headers: { 'Cache-Control': 'no-cache' } }).then(r => r.ok ? r.json() : null);
const etDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

// alerta no Telegram (quem recebe "Modelo por mercado" em /receber): entradas novas assim que o modelo aponta
const esc = (t: string) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const n1 = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1)).replace('.', ',');
const n2 = (x: number) => x.toFixed(2).replace('.', ',');
const MKS: Record<string, string> = { PTS: 'pontos', REB: 'rebotes', AST: 'assist.', '3PM': 'de 3 conv.', PRA: 'PRA', PR: 'pts+reb', PA: 'pts+ast', RA: 'reb+ast', FGM: 'arr. conv.', FGA: 'arr. tentados', '2PM': 'de 2 conv.', '2PA': 'de 2 tentados', '3PA': 'de 3 tentadas', FTM: 'LL conv.', FTA: 'LL tentados', STL: 'roubos', BLK: 'tocos', SB: 'roub+tocos', TOV: 'erros', PF: 'faltas' };
const hourBR = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
// nomes completos dos mercados para as mensagens
const MKN: Record<string, string> = { '2PA': 'Tentativas de 2', '2PM': 'De 2 convertidos', '3PA': 'Tentativas de 3', '3PM': 'De 3 convertidos', FGM: 'Arremessos convertidos', FTA: 'Lances livres tentados', FTM: 'Lances livres convertidos', RA: 'Reb + Ast' };
const pct = (x: number) => (x >= 0 ? '+' : '') + (x * 100).toFixed(1).replace('.', ',') + '%';
// últimos 10 em cores, do mais recente para o mais antigo: 🟩 bateu o lado, 🟥 não bateu, ⬜ empatou na linha
function sqLine(vals: any, line: number, side: string) {
  const v = (Array.isArray(vals) ? vals : []).slice(0, 10).map(Number); if (!v.length) return '';
  let hit = 0; const dots = v.map(x => { const ok = side === 'o' ? x > line : x < line; if (ok) hit++; return x === line ? '⬜' : ok ? '🟩' : '🟥'; }).join('');
  return `${dots} <b>${hit}/${v.length}</b>`;
}
// lista de entradas agrupada por jogo (é como você navega na 99play): jogo → jogador · mercado → lado, linha, odd, chance e EV
export function fmtEntries(list: any[]) {
  const games = new Map<string, any[]>();
  for (const x of list) { const k = [x.team, x.opp].sort().join(' x '); (games.get(k) ?? games.set(k, []).get(k)!).push(x); }
  const order = [...games.entries()].sort((a, b) => String(a[1][0].tip_utc ?? '').localeCompare(String(b[1][0].tip_utc ?? '')));
  const regs: { text: string; callback_data: string }[] = []; let i = 0;
  const blocks = order.map(([k, xs]) => `🏀 <b>${esc(k)}</b>${xs[0].tip_utc ? ' · ' + hourBR(xs[0].tip_utc) : ''}\n<blockquote>` + xs.map(x => {
    i++; regs.push({ text: `📝 ${i}`, callback_data: `bet:${x.pid}-${x.mk}-${x.side}:e.${x.strategy_id}`.slice(0, 64) });
    const ev = x.edge == null ? '' : ` · EV <b>${pct(+x.edge)}</b>${+x.edge >= .1 ? ' 🔥' : ''}`;
    return `<b>${i}. ${esc(x.name)}</b> · ${MKN[x.mk] ?? x.mk}${x.strategy_id === 'reserva-under' ? ' <i>(reserva)</i>' : ''}\n${x.side === 'o' ? '⬆️ Mais' : '⬇️ Menos'} de <b>${n1(+x.line)}</b> · @${n2(+x.odd)} · ${Math.round(+x.p * 100)}%${ev}${x.sq?.length ? '\n' + sqLine(x.sq, +x.line, x.side) : ''}`;
  }).join('\n') + '</blockquote>');
  return { blocks, regs, n: i };
}
// ---------- alerta completo: uma mensagem por entrada, com o card em imagem no topo e a análise toda ----------
const MKF: Record<string, string> = { PTS: 'pontos', REB: 'rebotes', AST: 'assistências', '3PM': 'bolas de 3', PRA: 'pts+reb+ast', PR: 'pts+reb', PA: 'pts+ast', RA: 'reb+ast', FGM: 'arremessos convertidos', FGA: 'arremessos tentados', '2PM': 'de 2 convertidos', '2PA': 'de 2 tentados', '3PA': 'bolas de 3 tentadas', FTM: 'lances livres convertidos', FTA: 'lances livres tentados', STL: 'roubos', BLK: 'tocos', SB: 'roubos+tocos', TOV: 'erros', PF: 'faltas' };
const GRADE: Record<string, string> = { 'A+': '🔥 A+', A: '✅ A', B: '➖ B', C: '⚪ C' };
const pc = (x: number | null | undefined) => x == null ? '–' : Math.round(x * 100) + '%';
const need = (o?: number | null) => o && +o > 1 ? ` · precisa <b>${pc(1 / +o)}</b>` : ''; // acerto mínimo para empatar (1 ÷ odd)
const bar = (p: number, n = 10) => { const k = Math.max(0, Math.min(n, Math.round(p * n))); return '▰'.repeat(k) + '▱'.repeat(n - k); };
const hitTxt = (h?: number[] | null) => h?.[1] ? `<b>${h[0]}/${h[1]}</b>` : '–';
function fullAlert(x: any, r: any) {
  const over = x.side === 'o', line = +x.line, odd = +x.odd, edge = x.edge == null ? null : +x.edge;
  const sw = over ? 'acima' : 'abaixo';
  const title = x.strategy_id === 'oport-forte' ? `OPORTUNIDADE FORTE · ${MKF[x.mk] ?? x.mk}` : x.strategy_id === 'foco' ? `🎯 FOCO · ${MKN[x.mk] ?? MKF[x.mk] ?? x.mk}` : x.strategy_id === 'golazo-valor' ? `🟢 GOLAZO × 99PLAY · ${MKN[x.mk] ?? MKF[x.mk] ?? x.mk}` : x.strategy_id === 'golazo-kalshi' ? `🟢 GOLAZO × KALSHI · ${MKN[x.mk] ?? MKF[x.mk] ?? x.mk}` : x.strategy_id === 'tendencia' ? `TENDÊNCIA · ${MKN[x.mk] ?? MKF[x.mk] ?? x.mk}` : x.strategy_id === 'top10-forte' ? `TOP 10 ${x.mk === 'RA' ? 'REB+AST' : 'TENTATIVAS'} · ${MKN[x.mk] ?? MKF[x.mk] ?? x.mk}` : `NOVA ENTRADA · ${MKN[x.mk] ?? MKF[x.mk] ?? x.mk}${x.strategy_id === 'reserva-under' ? ' (reserva)' : ''}`;
  const vs = r ? (r.home ? `${r.t} x ${r.o}` : `${r.t} @ ${r.o}`) : `${x.team} x ${x.opp}`;
  const L = [`🚨 <b>${esc(title)}</b>`, `<b>${esc(x.name)}</b>  <i>${esc(vs)} · ${x.tip_utc ? hourBR(x.tip_utc) : r?.h ?? ''}</i>`, ''];
  L.push(`${over ? '⬆️ <b>Mais de ' : '⬇️ <b>Menos de '}${n1(line)}</b> ${MKF[x.mk] ?? x.mk}`);
  const gk = x.strategy_id === 'golazo-kalshi';
  if (gk) L.push(`📵 <i>Sem coleta da 99play hoje: odd da Golazo comparada com o preço justo de fora</i>`);
  L.push(`💵 <code>@${n2(odd)}</code> ${x.odd_src === 'Golazo' ? 'Golazo' : '99play'}${gk ? ` · 💎 EV justo <b>${pct(edge ?? 0)}</b> <i>(Kalshi/Novig ${Math.round(+x.p * 100)}%)</i>` : x.strategy_id === 'foco' ? ` · 💎 EV justo <b>${pct(edge ?? 0)}</b> <i>(Kalshi/EUA/Novig ${Math.round(+x.p * 100)}%)</i>` : x.strategy_id === 'tendencia' ? ` · <i>sinal da sequência, não do modelo</i>` : edge == null ? '' : ` · EV <b>${pct(edge)}</b>${edge >= .1 ? ' 🔥' : ''}`}`);
  const age9 = x.t9 ? (Date.now() - Date.parse(x.t9)) / 36e5 : 0;
  if (age9 >= 2) L.push(`⏱️ <b>Odd lida às ${hourBR(x.t9)}</b> (há ${Math.floor(age9)}h): sem confirmação recente na 99play, <b>confira a linha e a odd antes</b>`);
  if (r) {
    L.push(`${GRADE[r.gr] ?? r.gr ?? ''}${r.nt != null ? ` · Nota <b>${r.nt}</b>` : ''}  ${bar(+x.p)} <b>${pc(+x.p)}</b>${need(odd)}${r.q != null ? ` <i>(mercado ${pc(r.q)})</i>` : ''}`);
    L.push('', `📊 L5 ${hitTxt(r.l5)} · L10 ${hitTxt(r.l10)} · L20 ${hitTxt(r.l20)}`, `📅 Temp. ${hitTxt(r.ss)} · Temp. passada ${hitTxt(r.tp)} · vs ${esc(r.o)} ${hitTxt(r.hh)}`);
    if (r.dn) L.push(`🧱 Contra defesas: fracas ${hitTxt(r.dn[0])} · <u>parecidas com a de hoje</u> ${hitTxt(r.dn[1])} · fortes ${hitTxt(r.dn[2])}`);
  } else L.push(`Chance ${x.strategy_id === 'foco' ? 'pelo preço justo' : x.strategy_id === 'golazo-valor' ? 'pela Golazo (sem margem)' : gk ? 'pelo preço justo' : 'do modelo'} <b>${pc(+x.p)}</b>${need(odd)}`);
  const sq = x.sq?.length ? x.sq : r?.sq;
  if (sq?.length) L.push(sqLine(sq, line, x.side), `🔢 <code>${sq.slice(0, 10).join('-')}</code>`);
  if (r) {
    L.push(`${r.sk && r.sk >= 2 ? `🔥 <b>${r.sk} seguidos</b> ${sw} · ` : ''}🧠 ${r.mb ? 'Modelo BH' : 'Projeção'} <b>${n1(Math.round(r.pj * 10) / 10)}</b>${r.ed == null ? '' : ` · vantagem <b>${r.ed >= 0 ? '+' : '−'}${n1(Math.abs(r.ed))}</b>`}`);
    if (r.wo) L.push(`🚑 ${r.wo.x ? 'Sem' : 'Se faltar,'} ${esc(r.wo.q)}${r.wo.x ? '' : ' (em dúvida)'}: <b>${r.wo.h[0]}/${r.wo.h[1]}</b> ${sw} · média ${n1(r.wo.a)}`);
    if (r.dv?.r) {
      const good = over ? r.dv.r >= r.dv.of - 5 : r.dv.r <= 6, bad = over ? r.dv.r <= 6 : r.dv.r >= r.dv.of - 5;
      L.push(`🛡️ Defesa ${esc(r.o)}: ${r.dv.r}ª/${r.dv.of} contra ${esc(r.dv.ps)} em ${esc(r.dv.k)}${good ? ' · <b>favorável</b>' : bad ? ' · <i>difícil</i>' : ''}`);
    }
  }
  const body = `<blockquote>${L.slice(3).join('\n')}</blockquote>`;
  const dup = /^(Bateu em|Defesa do|Contra o |Sem |Temporada passada|\d+ jogos seguidos)/;
  const wy = (r?.wy ?? []).filter((t: string) => !dup.test(t)).slice(0, 3).map((t: string) => `✅ ${esc(t)}`);
  const wn = (r?.wn ?? []).filter((t: string) => !dup.test(t)).slice(0, 2).map((t: string) => `⚠️ ${esc(t)}`);
  if (edge != null && edge > .15 && x.strategy_id !== 'foco') wn.push(gk ? '⚠️ <i>EV muito alto: confira a linha e o dinheiro na Golazo antes</i>' : '⚠️ <i>Muito acima do mercado: confira notícias antes</i>');
  if (r?.st === 'questionable') wn.push('🟡 <i>Jogador em dúvida</i>');
  const why = [...wy, ...wn];
  let text = `${L.slice(0, 3).join('\n')}${body}${why.length ? `\n<blockquote expandable><b>Por que sim / por que não</b>\n${why.join('\n')}</blockquote>` : ''}\n<i>No papel: 1u a @${n2(odd)} · 🔞 18+ · Aposte com responsabilidade</i>`;
  if (text.length > 4090) text = text.slice(0, 4000).replace(/<[^>]*$/, '') + '…';
  const share = [`🏀 ${x.name} (${vs})`, `${over ? '⬆️ Mais' : '⬇️ Menos'} de ${n1(line)} ${MKF[x.mk] ?? x.mk} · @${n2(odd)}`,
    ...(sq?.length ? [`📊 Últimos 10: ${sqLine(sq, line, x.side).replace(/<\/?b>/g, '')}`, `🔢 ${sq.slice(0, 10).join('-')}`] : [])].join('\n').slice(0, 256);
  const kb = { inline_keyboard: [[{ text: '📝 Registrar minha aposta', callback_data: `bet:${x.pid}-${x.mk}-${x.side}:e.${x.strategy_id}`.slice(0, 64) }, { text: '📋 Copiar', copy_text: { text: share } }], [{ text: '🧪 Placar', callback_data: '/estrategias' }, { text: '💼 Banca', callback_data: '/banca' }]] };
  return { text, kb };
}
async function alert(fresh: any[], evMin: number, bot: any) {
  const token = await cfg('TELEGRAM_BOT_TOKEN'); if (!token || !fresh.length) return 0;
  const subs: any[] = await sb('bot_subs?select=chat_id,odd_min&est=eq.true') ?? [];
  if (!subs.length) return 0;
  const rowOf = new Map<string, any>([...(bot?.rows ?? []), ...(bot?.trend ?? [])].map((r: any) => [`${r.id}-${r.m}-${r.s}`, r]));
  // ordem: jogo mais cedo primeiro, e dentro do jogo o maior EV
  const list = [...fresh].sort((a, b) => String(a.tip_utc ?? '').localeCompare(String(b.tip_utc ?? '')) || (+b.edge || 0) - (+a.edge || 0));
  // de madrugada (0h às 8h em Brasília) o alerta chega sem som; aparece no Telegram para ver de manhã
  const hBR = +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  const quiet = hBR < 8;
  let sent = 0;
  for (const x of list) {
    const r = x.strategy_id === 'golazo-kalshi' ? null : rowOf.get(`${x.pid}-${x.mk}-${x.side}`); // linha da Golazo ≠ linha da lista
    const { text, kb } = fullAlert(x, r);
    const img = r?.cd ? `${APP}cards/${r.id}-${r.m}-${r.s}.jpg?v=${encodeURIComponent(bot.gen)}` : null;
    for (const s of subs) {
      if (+s.odd_min && !(+x.odd >= +s.odd_min - 1e-9)) continue; // odd mínima do usuário (17/11)
      const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: s.chat_id, text, parse_mode: 'HTML', reply_markup: kb, disable_notification: quiet,
          link_preview_options: img ? { url: img, prefer_large_media: true, show_above_text: true } : { is_disabled: true } }) }).then(r => r.json()).catch(() => null);
      if (res?.ok) sent++;
      await new Promise(ok => setTimeout(ok, 350)); // o Telegram limita mensagens seguidas no mesmo chat
    }
  }
  return sent;
}

// grava as entradas do dia. A ENTRADA vale na linha e odd do momento em que o modelo apontou (open_line/open_odd,
// guardadas pelo gatilho na primeira gravação); line/odd seguem sendo atualizadas até o jogo e viram o fechamento (CLV).
// Cada estratégia tem um teto de entradas por dia (max): as primeiras que o modelo apontar.
async function record(silent = false) {
  const st = await getJ('strategies.json');
  if (!st?.picks) return { ok: false, erro: 'strategies.json indisponível' };
  if (st.date !== etDate()) return { ok: true, skip: `dados de ${st.date}` };
  // batimento para a função `saude` (06/12)
  await sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: 'EST_REC_AT', value: new Date().toISOString(), updated_at: new Date().toISOString() }) }).catch(() => null);
  await sb('strategies?on_conflict=id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify(st.strategies.map((s: any) => ({ id: s.id, name: s.name, descr: s.descr, markets: s.markets, updated_at: new Date().toISOString() }))) });
  const now = Date.now();
  const have: any[] = await sb(`strategy_picks?date=eq.${st.date}&select=strategy_id,pid,mk,alerted,pz`) ?? [];
  const key = (x: any) => `${x.strategy_id}|${x.pid}|${x.mk}`, had = new Set(have.map(key)), semPz = new Set(have.filter(h => h.pz == null).map(key));
  const count: Record<string, number> = {}; for (const h of have) count[h.strategy_id] = (count[h.strategy_id] || 0) + 1;
  const maxOf = Object.fromEntries(st.strategies.map((s: any) => [s.id, s.max ?? 5]));
  const rows: any[] = [], fresh: any[] = [], t9Of = new Map<string, string>();
  for (const p of st.picks) {
    if (p.tip_utc && Date.parse(p.tip_utc) <= now + 5 * 6e4) continue; // jogo começado: fica a última gravada
    if (!p.odd) continue; // sem odd da 99play: não entra
    const { t9, fo, pz, pzs, score, ...pp } = p; if (t9) t9Of.set(key(p), t9); // hora da leitura da 99play: só para o alerta (não vai para o banco)
    // 06/12: preço justo de fora (EUA → Kalshi): pz fica o da entrada; pz_close acompanha até o jogo (clv_p é calculado no banco)
    const row: any = { date: st.date, ...pp, stat: MK2STAT[p.mk], odd_src: p.odd_src || '99play', updated_at: new Date(now).toISOString(), ...(pz != null ? { pz_close: pz } : {}) };
    // entrada gravada antes do preço justo existir: o 1º preço justo visto vira o da entrada
    if (had.has(key(p))) { if (pz != null && semPz.has(key(p))) { row.pz = pz; row.pz_src = pzs ?? null; row.score = score ?? null; } rows.push(row); continue; }
    if (pz != null) { row.pz = pz; row.pz_src = pzs ?? null; row.score = score ?? null; }
    if ((count[p.strategy_id] || 0) >= (maxOf[p.strategy_id] ?? 5)) continue; // teto do dia já preenchido
    count[p.strategy_id] = (count[p.strategy_id] || 0) + 1; fresh.push(row); // 29/11: sem Finta na NBA
  }
  // o papel grava TODAS as entradas (para medir cada faixa de EV); o alerta só manda as de EV mínimo (bot_config
  // ALERT_EV, padrão 5%) e uma por jogador no dia: a de maior EV (mercados do mesmo jogador andam juntos)
  const evMin = +((await cfg('ALERT_EV')) ?? .05) || .05;
  const alertedPid = new Set(have.filter(h => h.alerted).map(h => h.pid)), best = new Map<string, any>();
  // NO_ALERT em bot_config pode tirar estratégias do alerta (ficam só no papel)
  const noAlert = new Set(String(await cfg('NO_ALERT') ?? '').split(',').map(t => t.trim()).filter(Boolean));
  for (const s of st.strategies) if (s.quiet) noAlert.add(s.id); // estratégias só de papel (Modelo v2, 18/11)
  // Tendência e Método Minutos alertam sem o corte de EV do modelo (a própria regra é a seleção); ver abaixo
  const NOEV = ['foco', 'golazo-kalshi', 'tendencia', 'minutos', 'nucleo-under']; // foco (29/11) primeiro: o jogador do Foco recebe o alerta do Foco // núcleo under (26/11): a regra já é a seleção (EV baixo dele acertou mais)
  for (const x of fresh) if (!NOEV.includes(x.strategy_id) && !noAlert.has(x.strategy_id) && (x.edge ?? -1) >= evMin && !alertedPid.has(x.pid) && (!best.has(x.pid) || x.edge > best.get(x.pid).edge)) best.set(x.pid, x);
  for (const x of fresh) x.alerted = best.get(x.pid) === x;
  // Tendência (pedido do usuário em 14/11): alerta toda entrada dela, sem corte de EV do modelo (a regra já é a seleção),
  // uma por jogador no dia: se o jogador já teve alerta (de qualquer estratégia), não manda de novo. Inclui as já gravadas
  // e ainda não alertadas (as de hoje cedo, gravadas antes de o alerta da Tendência existir).
  // Método Minutos (18/11): mesma regra de alerta, com uma diferença: o alerta dele sai mesmo que o jogador já tenha
  // tido alerta de outra estratégia (o usuário quer acompanhar o método de perto), uma vez por jogador no dia.
  const trendLate: any[] = [];
  const wasAlerted = new Set(have.filter(h => h.alerted).map(h => `${h.strategy_id}|${h.pid}|${h.mk}`));
  for (const sid of NOEV) {
    if (noAlert.has(sid)) continue;
    const sentPid = sid === 'minutos' ? new Set(have.filter(h => h.alerted && h.strategy_id === 'minutos').map(h => h.pid))
      : new Set([...alertedPid, ...[...best.values()].map(x => x.pid)]);
    for (const x of [...fresh, ...rows].filter(x => x.strategy_id === sid)) {
      if (sentPid.has(x.pid) || wasAlerted.has(`${sid}|${x.pid}|${x.mk}`)) continue;
      sentPid.add(x.pid);
      if (fresh.includes(x)) x.alerted = true; else trendLate.push(x);
    }
  }
  const fechadas = await closeRest(st.date, new Set([...rows, ...fresh].map(key)), now).catch(e => ({ erro: String(e) }));
  // o envio em lote exige as mesmas colunas em todas as linhas: um lote por formato (06/12: pz/pz_close/score são opcionais)
  const lotes = (L: any[]) => Object.values(L.reduce((m: Record<string, any[]>, x) => ((m[Object.keys(x).sort().join(',')] ??= []).push(x), m), {}));
  for (const L of lotes(rows)) await sb('strategy_picks?on_conflict=date,strategy_id,pid,mk', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(L) });
  for (const L of lotes(fresh)) await sb('strategy_picks?on_conflict=date,strategy_id,pid,mk', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(L) });
  for (const x of trendLate) await sb(`strategy_picks?date=eq.${x.date}&strategy_id=eq.${x.strategy_id}&pid=eq.${x.pid}&mk=eq.${encodeURIComponent(x.mk)}`, { method: 'PATCH', body: JSON.stringify({ alerted: true }) }).catch(() => null);
  const toAlert = [...fresh.filter(x => x.alerted), ...trendLate].map(x => ({ ...x, t9: t9Of.get(key(x)) })).sort((a, b) => (b.edge ?? -1) - (a.edge ?? -1));
  const bot = await getJ('bot.json').catch(() => null);
  const alertas = silent ? 0 : await alert(toAlert, evMin, bot?.date === st.date ? bot : null).catch(e => { console.error('alerta', e); return 0; });
  const risk = bot?.date === st.date ? await risco(bot).catch(e => ({ erro: String(e) })) : { skip: 'bot.json de outro dia' };
  const leitor = await leitorCheck().catch(e => ({ erro: String(e) }));
  const coleta = await coletaCheck(bot).catch(e => ({ erro: String(e) }));
  return { ok: true, date: st.date, atualizadas: rows.length, fechamento: fechadas, novas: fresh.length, alertadas: toAlert.length, alertas, risco: risk, leitor, coleta };
}
// Fechamento das entradas que saíram da lista do dia (19/11): a estratégia deixou de apontar a linha (a odd ou a linha
// andou, o modelo mudou...), mas a entrada continua valendo e o fechamento precisa seguir até o jogo; senão o CLV fica
// preso na última leitura em que ela ainda estava na lista. Lê as linhas da 99play (linhas99.json, gerado no pipeline)
// e grava linha/odd do lado da entrada, só com leitura feita antes do início do jogo.
async function closeRest(date: string, inList: Set<string>, now: number) {
  const L = await getJ('linhas99.json').catch(() => null); if (!L?.l) return { skip: 'sem linhas99' };
  const open: any[] = await sb(`strategy_picks?date=eq.${date}&status=eq.aberta&tip_utc=gt.${new Date(now + 5 * 6e4).toISOString()}&select=id,strategy_id,pid,mk,side,line,odd,odd_src,tip_utc`) ?? [];
  let n = 0;
  for (const x of open) {
    if (inList.has(`${x.strategy_id}|${x.pid}|${x.mk}`) || (x.odd_src && x.odd_src !== '99play')) continue;
    const v = L.l[`${x.pid}|${x.mk}`]; if (!v) continue;
    const at = v[3] ?? L.gen; if (at && Date.parse(at) >= Date.parse(x.tip_utc)) continue;
    const odd = x.side === 'o' ? v[1] : v[2]; if (!odd) continue;
    if (+x.line === +v[0] && +x.odd === +odd) continue;
    await sb(`strategy_picks?id=eq.${x.id}`, { method: 'PATCH', body: JSON.stringify({ line: v[0], odd, updated_at: new Date(now).toISOString() }) }).catch(() => null);
    n++;
  }
  return { fora_da_lista: open.filter(x => !inList.has(`${x.strategy_id}|${x.pid}|${x.mk}`)).length, atualizadas: n };
}

// ---------- Leitor da 99play parado (PC do usuário desligado, aba fechada…) ----------
// Roda junto com a gravação (a cada 15 min). Se a última leitura tem 2h+ avisa uma vez; quando volta, avisa de novo.
// Estado em bot_config C99_ALERT (= taken_at da leitura já avisada). De 0h às 8h o aviso chega sem som.
// 03/12: a 99play vem da API da ClearEdge (public/data/fonte99.json, hora do retrato); vale a mais nova das duas fontes
async function leitorCheck() {
  const pc = (await sb('c99_snapshots?select=taken_at&order=taken_at.desc&limit=1'))?.[0]?.taken_at as string | undefined;
  const api = await fetch(APP + 'fonte99.json', { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  const t = Math.max(Date.parse(pc ?? '') || 0, Date.parse(api?.gen ?? '') || 0);
  const last = t ? new Date(t).toISOString() : undefined;
  if (!last) return { skip: 'sem leitura' };
  const age = (Date.now() - Date.parse(last)) / 36e5, warned = (await cfg('C99_ALERT')) ?? '';
  const setCfg = (v: string) => sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: 'C99_ALERT', value: v, updated_at: new Date().toISOString() }) });
  let text = '';
  if (age >= 2 && warned !== last) {
    text = `⚠️ <b>99play sem atualização</b>\nA última linha nova foi às <b>${hourBR(last)}</b> (há ${Math.floor(age)}h): a API da ClearEdge não atualizou e o leitor do PC também não. O bot segue com essas linhas e odds; os alertas mostram ⏱️ com a hora.\n<i>Confira a linha e a odd na 99play antes de apostar.</i>`;
    await setCfg(last);
  } else if (age < 2 && warned) {
    text = `✅ <b>99play atualizada de novo</b>\nNova linha às ${hourBR(last)}. As odds do bot estão em dia.`;
    await setCfg('');
  }
  if (!text) return { idade_h: Math.round(age * 10) / 10, aviso: warned ? 'já avisado' : 'ok' };
  const token = await cfg('TELEGRAM_BOT_TOKEN'); const subs: any[] = await sb('bot_subs?select=chat_id&est=eq.true') ?? [];
  const hBR = +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  for (const s of subs) await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: s.chat_id, text, parse_mode: 'HTML', disable_notification: hBR < 8 }) }).catch(() => null);
  return { idade_h: Math.round(age * 10) / 10, enviado: age >= 2 ? 'parado' : 'voltou' };
}
// ---------- Coleta parada (GitHub Actions sem publicar há 2h30+) ----------
// A coleta publica de hora em hora; se bot.json ficar velho, avisa uma vez e de novo quando voltar (bot_config COLETA_ALERT).
async function coletaCheck(bot: any) {
  if (!bot?.gen) return { skip: 'sem bot.json' };
  const age = (Date.now() - Date.parse(bot.gen)) / 36e5, warned = (await cfg('COLETA_ALERT')) ?? '';
  const setCfg = (v: string) => sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: 'COLETA_ALERT', value: v, updated_at: new Date().toISOString() }) });
  let text = '';
  if (age >= 2.5 && warned !== bot.gen) {
    text = `🛠️ <b>Coleta parada</b>\nOs dados do app e do bot são das <b>${hourBR(bot.gen)}</b> (há ${Math.floor(age)}h). O GitHub não publicou uma rodada nova desde então.\n<i>Linhas, chances e alertas podem estar defasados. Se persistir, veja as execuções em github.com/gabrielcbjr29/black-house-props/actions.</i>`;
    await setCfg(bot.gen);
  } else if (age < 2.5 && warned) {
    text = `✅ <b>Coleta voltou</b>\nDados novos das ${hourBR(bot.gen)}.`;
    await setCfg('');
  }
  if (!text) return { idade_h: Math.round(age * 10) / 10, aviso: warned ? 'já avisado' : 'ok' };
  const token = await cfg('TELEGRAM_BOT_TOKEN'); const subs: any[] = await sb('bot_subs?select=chat_id&est=eq.true') ?? [];
  const hBR = +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date());
  for (const s of subs) await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: s.chat_id, text, parse_mode: 'HTML', disable_notification: hBR < 8 }) }).catch(() => null);
  return { idade_h: Math.round(age * 10) / 10, enviado: age >= 2.5 ? 'parada' : 'voltou' };
}
// ---------- Monitor de risco: vigia as entradas já enviadas até o jogo começar (roda junto com a gravação) ----------
// Sinais (com os dados que a coleta de hora em hora já traz, sem depender da 99play):
//   jogador ficou em dúvida ou fora · colega importante passou a estar fora (muda minutos e volume) ·
//   a chance do modelo na linha da entrada virou para o outro lado ou caiu 10+ pontos.
// Cada entrada guarda os sinais já vistos (risk); só sinal novo vira alerta. Na primeira passada, só registra.
function nbOver(mu: number, k: number, line: number) {
  mu = Math.max(mu, .01); const thr = Math.floor(line);
  if (k > 400) { let p = Math.exp(-mu), c = 0; for (let x = 0; x <= thr; x++) { c += p; p *= mu / (x + 1); } return Math.max(0, Math.min(1, 1 - c)); }
  let p = Math.pow(k / (k + mu), k), c = 0; const q = mu / (k + mu);
  for (let x = 0; x <= thr; x++) { c += p; p *= (x + k) / (x + 1) * q; }
  return Math.max(0, Math.min(1, 1 - c));
}
function pSide(m: any, stat: string, line: number, side: string) {
  const parts = String(stat).split('+').map(k => m?.s?.[k]); if (!parts.length || parts.some(x => !x)) return null;
  const mu = parts.reduce((a: number, x: any) => a + x[0], 0);
  let k = parts[0][1];
  if (parts.length > 1) { const v = parts.reduce((a: number, x: any) => a + x[0] + x[0] * x[0] / x[1], 0) * 1.1; k = v > mu ? mu * mu / (v - mu) : 500; }
  const po = nbOver(mu, k, line); return side === 'o' ? po : 1 - po;
}
const STLB: Record<string, string> = { questionable: 'em dúvida', doubtful: 'provável fora', out: 'FORA' };
async function risco(bot: any) {
  const now = Date.now();
  const open: any[] = (await sb(`strategy_picks?date=eq.${bot.date}&status=eq.aberta&alerted=eq.true&select=id,strategy_id,pid,name,team,opp,mk,stat,side,line,odd,open_line,open_odd,p,risk,tip_utc`) ?? [])
    .filter(x => !x.tip_utc || Date.parse(x.tip_utc) > now);
  if (!open.length) return { vigiadas: 0, alertas: 0 };
  const inj = new Map<string, any>((bot.injuries ?? []).map((i: any) => [`${i.t}|${i.n}`, i]));
  const items: { x: any; why: string[] }[] = [];
  for (const x of open) {
    const L = +(x.open_line ?? x.line), conds: Record<string, string> = {};
    const own = inj.get(`${x.team}|${x.name}`)?.st;
    if (own && STLB[own]) conds['st:' + own] = own === 'out' ? `${esc(x.name)} está <b>FORA</b> hoje (se não jogar, a aposta costuma ser anulada; confira a regra da casa)` : `${esc(x.name)} está <b>${STLB[own]}</b> para o jogo`;
    for (const r of (bot.rows ?? []).filter((r: any) => r.id === x.pid && r.wo?.x)) {
      conds['wo:' + r.wo.q] = `<b>${esc(r.wo.q)}</b> está fora hoje: sem ele, ${esc(x.name)} teve média de ${n1(+r.wo.a)} em ${r.wo.h?.[1] ?? '?'} jogos (linha da entrada ${n1(L)})`;
    }
    const pn = pSide(bot.mdl?.[x.pid], x.stat, L, x.side);
    // Foco (29/11): não usa o modelo; a chance gravada é a do preço justo, então o modelo não cancela a entrada
    if (pn != null && x.strategy_id !== 'foco' && x.strategy_id !== 'golazo-valor' && x.strategy_id !== 'golazo-kalshi') {
      if (pn < .5) conds['p:virou'] = `O modelo agora dá <b>${Math.round(pn * 100)}%</b> para o nosso lado na linha ${n1(L)} (era ${Math.round(+x.p * 100)}%): virou para o outro lado`;
      else if (+x.p - pn >= .1) conds['p:caiu'] = `O modelo caiu para <b>${Math.round(pn * 100)}%</b> na linha ${n1(L)} (era ${Math.round(+x.p * 100)}%)`;
    }
    const keys = Object.keys(conds), seen = x.risk == null ? null : new Set(String(x.risk).split('|').filter(Boolean));
    const fresh = seen ? keys.filter(k => !seen.has(k) && !(k === 'p:caiu' && seen.has('p:virou'))) : [];
    const patch: Record<string, unknown> = { p_now: pn == null ? null : Math.round(pn * 1000) / 1000 };
    if (seen == null || fresh.length) patch.risk = [...new Set([...(seen ?? []), ...keys])].join('|');
    // 26/11: risco novo depois do alerta cancela a entrada (no papel, 326 entradas com risco: 48% de acerto, ROI −15%).
    // Sai da conta do placar (status 'cancelada'), mas a liquidação registra o resultado dela para medir a regra.
    if (fresh.length) { patch.risk_at = new Date(now).toISOString(); patch.status = 'cancelada'; items.push({ x, why: fresh.map(k => conds[k]) }); }
    await sb(`strategy_picks?id=eq.${x.id}`, { method: 'PATCH', body: JSON.stringify(patch) }).catch(() => null);
  }
  let alertas = 0;
  if (items.length) {
    const token = await cfg('TELEGRAM_BOT_TOKEN'); const subs: any[] = await sb('bot_subs?select=chat_id,odd_min&est=eq.true') ?? [];
    const names = Object.fromEntries(((await sb('strategies?select=id,name')) ?? []).map((s: any) => [s.id, s.name]));
    const mkText = (items: { x: any; why: string[] }[]) => { let text = `🚫 <b>ENTRADA${items.length > 1 ? 'S' : ''} CANCELADA${items.length > 1 ? 'S' : ''} · NÃO ENTRE</b>\n<i>O cenário mudou depois do alerta.</i>\n\n` + items.map(({ x, why }) =>
      `🏀 <b>${esc(x.team)} x ${esc(x.opp)}</b>${x.tip_utc ? ' · ' + hourBR(x.tip_utc) : ''}\n<blockquote><b>${esc(x.name)}</b> · ${MKN[x.mk] ?? x.mk}\n${x.side === 'o' ? '⬆️ Mais' : '⬇️ Menos'} de <b>${n1(+(x.open_line ?? x.line))}</b> · @${n2(+(x.open_odd ?? x.odd))}\n${why.map(w => '• ' + w).join('\n')}</blockquote>`).join('\n\n')
      + `\n\n<i>Se ainda não entrou, não entre. Se já entrou, veja se vale sair ou proteger. A entrada sai da conta do placar (fica como cancelada), mas o resultado dela continua registrado.</i>`;
    if (text.length > 4090) text = text.slice(0, 4000).replace(/<[^>]*$/, '') + '…';
    return text; };
    for (const s of token ? subs : []) {
      // odd mínima do usuário (17/11): só avisa das entradas que ele recebeu
      const mine = items.filter(({ x }) => !+s.odd_min || +(x.open_odd ?? x.odd) >= +s.odd_min - 1e-9); if (!mine.length) continue;
      const text = mkText(mine);
      const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: s.chat_id, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: { inline_keyboard: [[{ text: '🧪 Placar', callback_data: '/estrategias' }, { text: '💼 Banca', callback_data: '/banca' }]] } }) }).then(r => r.json()).catch(() => null);
      if (r?.ok) alertas++;
    }
  }
  return { vigiadas: open.length, novos_riscos: items.length, alertas };
}
async function settle() {
  const res = await getJ('results.json'); if (!res?.stats) return { ok: false, erro: 'results.json indisponível' };
  const open: any[] = await sb('strategy_picks?status=in.(aberta,cancelada)&settled_at=is.null&select=id,date,pid,team,stat,side,line,odd,open_line,open_odd,status') ?? [];
  let n = 0;
  const done = (date: string, team?: string) => { const g = res.games?.[date]; return !!g && (!team || g.some((x: any[]) => x[1] === team || x[2] === team)); };
  for (const r of open) {
    if (!res.dates?.includes(r.date) || !done(r.date, r.team)) continue;
    const a = res.stats[r.date]?.[r.pid];
    // 26/11: fora do boxscore = espera até 2 dias (IDs da ESPN sem ligação viraram "não jogou" em 23/11)
    if (!a && (!res.upTo || (Date.parse(res.upTo) - Date.parse(r.date)) / 864e5 <= 2)) continue;
    const L = +(r.open_line ?? r.line), O = +(r.open_odd ?? r.odd) || ODD_EST; // entrada: linha e odd do alerta
    let status = 'void', result: number | null = null;
    if (a && a[0] > 0) { result = String(r.stat).split('+').reduce((s, k) => s + (IDX[k]?.(a) ?? 0), 0); status = result === L ? 'void' : (r.side === 'o' ? result > L : result < L) ? 'green' : 'red'; }
    if (r.status === 'cancelada') status = 'cancelada'; // cancelada (risco depois do alerta): guarda o resultado, sem lucro
    const profit = status === 'green' ? Math.round((O - 1) * 100) / 100 : status === 'red' ? -1 : 0;
    await sb(`strategy_picks?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ status, result, profit, settled_at: new Date().toISOString() }) }).catch(() => null);
    n++;
  }
  let gabarito: any = null;
  if (n) {
    const secret = await cfg('WEBHOOK_SECRET');
    gabarito = await fetch(`https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/telegram-bot?morning=1`, { headers: { 'x-bh-key': secret ?? '' } }).then(r => r.json()).catch(e => ({ erro: String(e) }));
  }
  return { ok: true, conferidas: n, gabarito };
}
Deno.serve(guarda('estrategias', async (req: Request) => {
  const u = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  try {
    // placar público (só números agregados e as entradas do papel já conferidas; sem dados de usuário)
    if (u.searchParams.get('placar')) {
      const r = await sb('rpc/placar_json', { method: 'POST', body: '{}' });
      return json(r, 200, { ...CORS, 'Cache-Control': 'public, max-age=60' });
    }
    // veredito pelo fechamento: público e agregado (nenhum dado de usuário; as entradas do papel já são públicas no placar)
    if (u.searchParams.get('veredito')) {
      const [rows, st] = await Promise.all([
        sbAll('strategy_picks?select=strategy_id,side,open_line,open_odd,line,odd,edge,status,profit&order=id.asc'),
        sb('strategies?select=id,name'),
      ]);
      const nomes = Object.fromEntries((st ?? []).map((s: any) => [s.id, s.name]));
      return json({ gen: new Date().toISOString(), ...veredito(rows ?? [], { nomes }) }, 200, { ...CORS, 'Cache-Control': 'public, max-age=120' });
    }
    const secret = await cfg('WEBHOOK_SECRET');
    if (autorizado(req, u, 'record', secret)) return json(await record(u.searchParams.get('silent') === '1'));
    if (autorizado(req, u, 'settle', secret)) return json(await settle());
    // prévia: manda o alerta completo de uma entrada de hoje (a de maior EV, ou &k=<pid>-<mk>-<lado>) marcado como TESTE
    if (autorizado(req, u, 'preview', secret)) {
      const bot = await getJ('bot.json'), k = u.searchParams.get('k');
      const ps: any[] = await sb(`strategy_picks?date=eq.${bot.date}&select=*&order=edge.desc.nullslast&limit=200`) ?? [];
      const x = ps.find(p => !k || `${p.pid}-${p.mk}-${p.side}` === k); if (!x) return json({ ok: false, erro: 'sem entrada' });
      const live = (await getJ('strategies.json'))?.picks?.find((p: any) => p.pid === x.pid && p.mk === x.mk && p.strategy_id === x.strategy_id);
      return json({ ok: true, enviadas: await alert([{ ...x, ...(live ?? {}), name: '[TESTE] ' + x.name }], 0, bot) });
    }
    if (u.searchParams.get('stats')) return json(await sb('strategy_stats?select=*&order=lucro.desc.nullslast'));
    const rep = await cfg('REPORT_TOKEN');
    if (rep && safeEq(u.searchParams.get('csv'), rep)) {
      const rows: any[] = await sbAll('strategy_picks?select=*,strategies(name)&order=date.asc,strategy_id.asc,id.asc');
      const head = ['data', 'estrategia', 'jogador', 'time', 'adversario', 'mercado', 'lado', 'linha', 'odd', 'fonte_odd', 'chance_modelo', 'valor_esperado', 'nota', 'resultado', 'status', 'lucro_u', 'linha_fechamento', 'clv_linha'];
      const q = (x: unknown) => { const t = x == null ? '' : String(x); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
      const ST: Record<string, string> = { aberta: 'Aberta', green: 'Green', red: 'Red', void: 'Anulada' };
      const body = rows.map(r => [r.date, r.strategies?.name ?? r.strategy_id, r.name, r.team, r.opp, r.mk, r.side === 'o' ? 'Mais' : 'Menos', r.open_line ?? r.line, r.open_odd ?? r.odd, r.odd_src, r.p, r.edge, r.nota, r.result, ST[r.status] ?? r.status, r.status === 'aberta' ? '' : r.profit, r.line, r.clv_line]);
      return new Response([head, ...body].map(l => l.map(q).join(',')).join('\n'), { headers: { 'Content-Type': 'text/csv; charset=utf-8' } });
    }
    return json({ ok: true });
  } catch (e) { return json({ ok: false, erro: String((e as Error).message) }, 500); }
}));
