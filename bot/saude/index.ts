// Black House · saúde do pipeline (06/12, plano "Under robusto", aprovado pelo dono).
// pg_cron `saude` a cada 10 min (?run=1 com x-bh-key = bot_config SAUDE_SECRET). Só lê: Pages + bot_config.
// Avisa no bot Under (o dono) uma vez quando algo quebra e uma vez quando volta (estado em SAUDE_ST_<checagem>);
// sem som de 0h a 8h. Painel para o /saude do Under em bot_config SAUDE_PAINEL.
// Limites (bot_config, com padrão): SAUDE_ON (1), SAUDE_COLETA_MIN (80), SAUDE_QUEDA (0.30), SAUDE_GRAVA_MIN (120),
// SAUDE_ODDS_MIN (25000), SAUDE_ERROS_MIN (1), SAUDE_CHAT (padrão = UNDER_ALLOWED ou o dono).
import { autorizado } from '../_shared/auth.ts';
import { guarda } from '../_shared/guarda.ts';
import { pausado, listaPausados } from '../../public/ativos.js';

const APP = 'https://gabrielcbjr29.github.io/black-house-props/data/';
const URL_ = Deno.env.get('SUPABASE_URL')!, KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
async function sb(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`banco ${r.status}`); const t = await r.text(); return t ? JSON.parse(t) : null;
}
const setCfg = (key: string, value: string) => sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }) });
const get = (f: string) => fetch(APP + f + '?t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
const hBR = (iso: string | number) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const FUT = 'https://gabrielcbjr29.github.io/black-house-futebol/data/';
const dhBR = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const minDe = (iso?: string | null) => iso ? Math.round((Date.now() - Date.parse(iso)) / 6e4) : null;
const num = (v: any, d: number) => { const n = parseFloat(String(v ?? '')); return Number.isFinite(n) ? n : d; };
const fmt = (n: number) => n.toLocaleString('pt-BR');

type Ck = { id: string; nome: string; ok: boolean; msg: string; sig: string };

async function run() {
  const rows: any[] = await sb("bot_config?select=key,value&or=(key.like.SAUDE_*,key.like.ERR_*,key.in.(UNDER_REC_AT,EST_REC_AT,ODDS_RESTANTE,ODDS_HIST,UNDER_BOT_TOKEN,UNDER_ALLOWED,ALLOWED_CHATS,TELEGRAM_BOT_TOKEN))") ?? [];
  const C: Record<string, string> = Object.fromEntries(rows.map(r => [r.key, r.value]));
  if (C.SAUDE_ON === '0') return { ok: true, desligado: true };
  const L = { coleta: num(C.SAUDE_COLETA_MIN, 80), queda: num(C.SAUDE_QUEDA, .3), grava: num(C.SAUDE_GRAVA_MIN, 120), odds: num(C.SAUDE_ODDS_MIN, 25000), erros: num(C.SAUDE_ERROS_MIN, 1) };
  const [bot, sd] = await Promise.all([get('bot.json'), get('saude.json')]);
  const ck: Ck[] = [];
  // 1) coleta atrasada ou com passo falhando
  const idade = minDe(bot?.gen);
  ck.push({ id: 'coleta', nome: 'Coleta', ok: idade != null && idade <= L.coleta, sig: String(bot?.gen ?? 'sem'),
    msg: idade == null ? 'não achei o bot.json no site' : `última rodada às ${hBR(bot.gen)} (há ${idade} min; a rodada é de hora em hora)` });
  const falhas: string[] = sd?.falhas ?? [];
  ck.push({ id: 'passos', nome: 'Passos da coleta', ok: !falhas.length, sig: falhas.length ? `${String(sd.gen).slice(0, 10)}|${falhas.join(',')}` : '',
    msg: falhas.length ? `falharam na rodada das ${hBR(sd.gen)}: <b>${falhas.join(', ')}</b>` : 'todos ok' });
  // 2) volume da 99play (linhas por jogo ainda por começar) contra a média de 24 h; fontes vazias perto dos jogos
  let hist: any[] = []; try { hist = JSON.parse(C.SAUDE_HIST ?? '[]'); } catch { hist = []; }
  const f = sd?.fontes, fut = sd?.jogos?.futuros ?? 0;
  if (f?.c99?.jogos > 0 && fut > 0 && !hist.some(h => h.g === f.c99.gen)) hist.push({ t: Date.now(), g: f.c99.gen, pj: f.c99.porJogo });
  hist = hist.filter(h => Date.now() - h.t < 24 * 36e5).slice(-60);
  await setCfg('SAUDE_HIST', JSON.stringify(hist));
  const base = hist.slice(0, -1).map(h => h.pj).filter(v => v > 0), media = base.length ? base.reduce((a, b) => a + b, 0) / base.length : 0, atual = hist.at(-1)?.pj ?? 0;
  const caiu = base.length >= 4 && media >= 20 && fut > 0 && atual < (1 - L.queda) * media;
  ck.push({ id: 'volume', nome: 'Volume da 99play', ok: !caiu, sig: caiu ? String(f?.c99?.gen ?? '').slice(0, 13) : '',
    msg: caiu ? `<b>${atual}</b> linhas por jogo, contra média de ${Math.round(media)} nas últimas 24 h (queda de ${Math.round((1 - atual / media) * 100)}%)` : `${atual || '—'} linhas por jogo (média 24 h: ${media ? Math.round(media) : '—'})` });
  const perto = sd?.jogos?.primeiro && Date.parse(sd.jogos.primeiro) - Date.now() < 6 * 36e5 && fut > 0;
  const vazias = perto ? ['golazo', 'kalshi', 'eua'].filter(k => !(f?.[k]?.linhas > 0)) : [];
  ck.push({ id: 'fontes', nome: 'Fontes de preço', ok: !vazias.length, sig: vazias.length ? `${String(sd.gen).slice(0, 10)}|${vazias.join(',')}` : '',
    msg: vazias.length ? `vazias com jogo em até 6 h: <b>${vazias.map(v => ({ golazo: 'Golazo', kalshi: 'Kalshi', eua: 'casas dos EUA' } as any)[v]).join(', ')}</b>` : `Golazo ${f?.golazo?.linhas ?? 0} · Kalshi ${f?.kalshi?.linhas ?? 0} · EUA ${f?.eua?.linhas ?? 0}` });
  // 3) gravação parada em horário de jogo (6 h antes do 1º jogo até o último começar)
  const tips = (bot?.games ?? []).map((g: any) => Date.parse(g.utc)).filter(Boolean).sort((a: number, b: number) => a - b);
  const janela = tips.length && Date.now() > tips[0] - 6 * 36e5 && Date.now() < tips.at(-1);
  for (const [id, nome, k] of [['grava-under', 'Gravação do Under', 'UNDER_REC_AT'], ['grava-estr', 'Gravação das estratégias', 'EST_REC_AT']] as const) {
    if (id === 'grava-under' && pausado('under')) { if (C['SAUDE_ST_grava-under']) await setCfg('SAUDE_ST_grava-under', ''); continue; } // 21/12: pausado de propósito não é defeito
    const m = minDe(C[k]); const parado = !!janela && m != null && m > L.grava; // sem batimento ainda = desconhecido, não alerta
    ck.push({ id, nome, ok: !parado, sig: parado ? String(C[k] ?? 'nunca') : '', msg: m == null ? 'nunca gravou' : `última gravação às ${hBR(C[k])} (há ${m} min)${janela ? '' : ' · fora do horário de jogo'}` });
  }
  // 4) créditos da The Odds API (restante, ritmo do mês e pico do dia)
  let oh: any[] = []; try { oh = JSON.parse(C.ODDS_HIST ?? '[]'); } catch { oh = []; }
  let rest: any = null; try { rest = JSON.parse(C.ODDS_RESTANTE ?? 'null'); } catch { rest = null; }
  const gastos = oh.slice(0, -1).map((h, i) => (h.r0 ?? 0) - (oh[i + 1]?.r0 ?? h.r0)).filter(v => v > 0).slice(-7);
  const ritmo = gastos.length ? gastos.reduce((a, b) => a + b, 0) / gastos.length : 0;
  const hoje = oh.at(-1), gHoje = hoje ? hoje.r0 - hoje.r : 0;
  const d = new Date(Date.now() - 3 * 36e5), fimMes = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate() - d.getUTCDate() + 1;
  const pouco = rest?.r != null && rest.r < L.odds, acaba = rest?.r != null && ritmo > 0 && ritmo * fimMes > rest.r, pico = ritmo > 0 && gHoje > 2 * ritmo && gHoje > 1000;
  ck.push({ id: 'odds', nome: 'Créditos da The Odds API', ok: !(pouco || acaba || pico), sig: [pouco && 'pouco', acaba && 'ritmo', pico && 'pico'].filter(Boolean).join(',') + '|' + (hoje?.d ?? ''),
    msg: rest?.r == null ? 'sem leitura ainda' : `restam <b>${fmt(rest.r)}</b>${ritmo ? ` · gasto médio ${fmt(Math.round(ritmo))}/dia · hoje ${fmt(gHoje)}` : ''}${acaba ? ` · <b>no ritmo atual acaba em ${Math.floor(rest.r / ritmo)} dias</b>` : ''}${pico ? ' · <b>gasto de hoje acima de 2× a média</b>' : ''}` });
  // 21/12: Black House Futebol. De 17 a 21/12 a coleta de lá ficou parada (conta da API-Football suspensa) sem ninguém saber
  const ft = await fetch(FUT + 'saude.json?t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  const fb = ft?.dados ?? await fetch(FUT + 'bot.json?t=' + Date.now(), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).then(j => j?.gen ?? null).catch(() => null);
  const fi = minDe(fb), fv = fi != null && fi > num(C.SAUDE_FUT_MIN, 180);
  ck.push({ id: 'futebol', nome: 'Black House Futebol', ok: !fv && !ft?.motivo, sig: ft?.motivo ? 'motivo:' + ft.tipo : fv ? 'parado:' + String(fb).slice(0, 10) : '',
    msg: fi == null ? 'não achei os dados do futebol' : `dados de ${dhBR(fb)} (há ${fi < 180 ? fi + ' min' : Math.round(fi / 60) + ' h'})${ft?.motivo ? ` · <b>${String(ft.motivo).replace(/[<>&]/g, '')}</b>` : ''}` });
  // 5) erros nas funções nas últimas 2 h
  const errs = rows.filter(r => r.key.startsWith('ERR_')).map(r => { try { return { fn: r.key.slice(4), ...JSON.parse(r.value) }; } catch { return null; } })
    .filter((e: any) => e && Date.now() - Date.parse(e.at) < 2 * 36e5 && e.n >= L.erros);
  ck.push({ id: 'erros', nome: 'Erros nas funções', ok: !errs.length, sig: errs.map((e: any) => e.fn + e.at).join('|'),
    msg: errs.length ? errs.map((e: any) => `<b>${e.fn}</b> ${e.n}× hoje, último às ${hBR(e.at)}: <code>${String(e.msg).replace(/[<>&]/g, '')}</code>`).join('\n') : 'nenhum nas últimas 2 h' });
  // avisos: uma vez quando quebra, uma vez quando volta
  const ids = (v?: string) => (v ?? '').split(/[,\s]+/).filter(Boolean);
  const chats = ids(C.SAUDE_CHAT).length ? ids(C.SAUDE_CHAT) : ids(C.UNDER_ALLOWED).length ? ids(C.UNDER_ALLOWED) : ids(C.ALLOWED_CHATS).slice(0, 1);
  const quiet = +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()) < 8;
  const env: string[] = [];
  for (const c of ck) {
    const st = C['SAUDE_ST_' + c.id] ?? '';
    if (!c.ok && st !== c.sig) { env.push(`⚠️ <b>${c.nome}</b>: ${c.msg}`); await setCfg('SAUDE_ST_' + c.id, c.sig); }
    else if (c.ok && st) { env.push(`✅ <b>${c.nome}</b> voltou ao normal: ${c.msg}`); await setCfg('SAUDE_ST_' + c.id, ''); }
  }
  // 06/12: SAUDE_BOTS = under (padrão) | principal | ambos — em qual bot o aviso chega
  const qual = (C.SAUDE_BOTS ?? 'under').toLowerCase();
  const tokens = [qual !== 'principal' ? C.UNDER_BOT_TOKEN : null, qual === 'principal' || qual === 'ambos' ? C.TELEGRAM_BOT_TOKEN : null].filter(Boolean);
  if (env.length) for (const tk of tokens) for (const chat of (tk === C.TELEGRAM_BOT_TOKEN ? (ids(C.SAUDE_CHAT).length ? ids(C.SAUDE_CHAT) : ids(C.ALLOWED_CHATS).slice(0, 1)) : chats))
    await fetch(`https://api.telegram.org/bot${tk}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chat, text: `🩺 <b>Saúde do Black House</b>\n\n${env.join('\n\n')}\n\n<i>/saude mostra o painel completo.</i>`, parse_mode: 'HTML', disable_notification: quiet,
        reply_markup: { inline_keyboard: [[{ text: '🩺 Painel', callback_data: '/saude' }]] } }) }).catch(() => null);
  const painel = { at: new Date().toISOString(), pausados: listaPausados(), ck: ck.map(c => ({ id: c.id, nome: c.nome, ok: c.ok, msg: c.msg })) };
  await setCfg('SAUDE_PAINEL', JSON.stringify(painel));
  return { ok: true, avisos: env.length, ck: painel.ck.map(c => `${c.ok ? 'ok' : 'ALERTA'} ${c.id}`) };
}

Deno.serve(guarda('saude', async req => {
  const u = new URL(req.url);
  const sec = (await sb('bot_config?key=eq.SAUDE_SECRET&select=value').catch(() => null))?.[0]?.value;
  if (!sec || !autorizado(req, u, 'run', sec)) return new Response('não autorizado', { status: 401 });
  return Response.json(await run());
}));
