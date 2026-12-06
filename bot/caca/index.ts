// 🛒 Black House · Caça-odd (06/12, pedido do dono: "sem os parâmetros da 99 a gente consegue achar valor"). Só under.
// pg_cron `caca` a cada 10 min (?run=1 com x-bh-key = bot_config CACA_SECRET). Não gasta crédito da The Odds API: lê as
// fotos das casas dos EUA que o radar do +EV já guarda em ev_ticks, a Kalshi da coleta (Pages) e a Polymarket (API
// pública). Lógica em public/caca.js (testada no Node). Para os jogos que começam entre 10 min e 10 h:
//   1. acha os unders em que o mercado dos EUA andou para o under desde a foto de ~12 h antes do jogo (linha caiu ou
//      chance subiu 3+ pt), com preço justo firme (2+ votos, fontes a até 7 pt);
//   2. grava em caca_picks (1 por jogador×mercado por dia, até CACA_MAX = 15) e avisa no bot do Under com a odd mínima
//      (EV 0), a odd alvo (EV 5%), as linhas vizinhas, as fontes e a 99play quando ela tem a mesma linha;
//   3. segue a chance justa na mesma linha até o jogo (p_close → clv_p) e liquida pelo results.json;
//   4. guarda a lista do momento em bot_config CACA_LISTA para o /caca do bot do Under.
// O botão "Apostei" (bot do Under) grava a odd e a casa em caca_picks.bet; o /banca do Under soma essas apostas.
import { autorizado } from '../_shared/auth.ts';
import { guarda, registraErro } from '../_shared/guarda.ts';
import { CACA, cacaDe, fontesDe, justoAt, polyDe, kalDe, movimento } from '../../public/caca.js';
import { nk, EUA_BOOKS } from '../../public/eua.js';

const APP = 'https://gabrielcbjr29.github.io/black-house-props/data/';
const URL_ = Deno.env.get('SUPABASE_URL')!, KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
async function sb(path: string, init: RequestInit = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`banco ${r.status} ${(await r.text()).slice(0, 120)}`); const t = await r.text(); return t ? JSON.parse(t) : null;
}
const setCfg = (key: string, value: string) => sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }) });
const get = (f: string) => fetch(APP + f + '?t=' + Math.floor(Date.now() / 3e5), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
const etDate = (iso: string | number) => new Date(+new Date(iso) - 5 * 36e5).toISOString().slice(0, 10);
const hBR = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).replace(':00', 'h').replace(':', 'h');
const n1 = (v: number) => String(+(+v).toFixed(1)).replace('.', ','), n2 = (v: number) => (+v).toFixed(2).replace('.', ',');
const pct = (p: number) => Math.round(p * 100) + '%';
const esc = (s: string) => String(s ?? '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]!));
const NOME: Record<string, string> = { PTS: 'Pontos', REB: 'Rebotes', AST: 'Assistências', '3PM': 'Bolas de 3', FTA: 'Lances livres tentados' };
const barra = (p: number) => { const n = Math.round(p * 10); return '▰'.repeat(n) + '▱'.repeat(10 - n); };
// results.json: stats[data][pid] = [min, pts, reb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const VAL: Record<string, (a: number[]) => number> = { PTS: a => a[1], REB: a => a[2], AST: a => a[3], '3PM': a => a[10], FTA: a => a[13] };

async function polymarket(now: number) {
  const u = `https://gamma-api.polymarket.com/events?tag_id=745&closed=false&limit=100&end_date_min=${new Date(now).toISOString()}&end_date_max=${new Date(now + 30 * 36e5).toISOString()}`;
  const j = await fetch(u).then(r => r.ok ? r.json() : null).catch(() => null);
  return Array.isArray(j) ? polyDe(j.filter((e: any) => /^nba-[a-z]{2,3}-[a-z]{2,3}-\d{4}-\d{2}-\d{2}$/.test(e.slug ?? ''))) : {};
}

function card(x: any) {
  const nome = `<b>${esc(x.name)}</b>${x.team ? ` (${x.team})` : ''}`;
  const mov = x.motivo === 'linha'
    ? `📉 <b>Linha caiu nos EUA</b>: ${n1(x.de)} → ${n1(x.agora)} (${x.caiu} casas)`
    : `📈 <b>Under subiu ${n1(x.dP * 100)} pt nos EUA</b> desde cedo, na linha ${n1(x.L)}`;
  const odd = x.piso
    ? `🎯 Odd mínima <b>${n2(x.om)}</b> · alvo (EV 5%) <b>${n2(x.oa)}</b>\n<i>   (conta feita no ${n1(x.agora)}; no ${n1(x.L)} o under é ainda mais provável, então essa odd já sobra)</i>`
    : `🎯 Odd mínima <b>${n2(x.om)}</b> · alvo (EV 5%) <b>${n2(x.oa)}</b>`;
  const viz = x.viz?.length ? `\n↔️ ${x.viz.map((v: number[]) => `${n1(v[0])}: mín ${n2(v[2])}`).join(' · ')}` : '';
  const fontes = x.fontes.map((f: any) => `${f.f === 'EUA' ? '🇺🇸 EUA' : f.f} ${pct(f.p)}${f.n ? ` (${f.n} casas)` : ''}`).join(' · ');
  const c99 = x.o99 ? `\n🇧🇷 99play na mesma linha: <code>@${n2(x.o99)}</code> (EV ${x.ev99 >= 0 ? '+' : ''}${n1(x.ev99 * 100)}%)` : '';
  const maior = `\n📏 <i>Linha maior na sua casa? O under fica ainda mais provável: odd ≥ ${n2(x.om)} já vale. Toque em "Achei outra linha" para a conta certa.</i>`;
  return `<blockquote>⬇️ ${nome} · ${NOME[x.mk] ?? x.mk} <b>menos de ${n1(x.L)}</b>\n🕘 ${esc(x.game)} · ${hBR(x.tip)}\n${mov}\n${barra(x.p)} chance justa do under <b>${pct(x.p)}</b>\n${odd}${viz}\n🧮 ${fontes}${c99}${maior}</blockquote>`;
}

async function run(dry = false) {
  const now = Date.now(), out: any = { ok: true, jogos: 0, sinais: 0, novas: 0, avisos: 0, fechamento: 0, liquidadas: 0 };
  const C: Record<string, string> = {};
  for (const x of await sb("bot_config?select=key,value&key=in.(CACA_ON,CACA_MAX,CACA_CHAT,UNDER_BOT_TOKEN,UNDER_ALLOWED,ALLOWED_CHATS)") ?? []) C[x.key] = x.value;
  if (C.CACA_ON === '0') return { ok: true, desligado: true };
  const maxDia = +(C.CACA_MAX ?? CACA.maxDia) || CACA.maxDia;
  // jogos de agora até 10 h (a partir de 10 min antes): foto mais nova e a de ~12 h antes do jogo
  const evs: any[] = await sb(`ev_ticks?select=event_id,home,away,commence&commence=gt.${new Date(now + CACA.leadMin * 6e4).toISOString()}&commence=lt.${new Date(now + CACA.janelaH * 36e5).toISOString()}&order=ts.desc&limit=400`) ?? [];
  const jogos = [...new Map(evs.map(e => [e.event_id, e])).values()];
  const [K, P, E99] = await Promise.all([get('kalshi.json'), polymarket(now), get('ev99.json')]);
  const KAL = K?.date ? kalDe(K) : {};
  const L99 = new Map<string, any[]>(); for (const x of E99?.l ?? []) { const kk = nk(x[1]) + '|' + x[6]; (L99.get(kk) ?? L99.set(kk, []).get(kk)!).push(x); }
  const hoje = new Set<string>(), sinais: any[] = [], fotos = new Map<string, any>();
  for (const g of jogos) {
    const z = (await sb(`ev_ticks?event_id=eq.${g.event_id}&select=ts,data&order=ts.desc&limit=1`))?.[0];
    // o radar fotografa a cada 10 min nas 6 h antes do jogo e a cada 2 h antes disso: foto mais velha que isso = radar parado
    const lim = Date.parse(g.commence) - now > 6 * 36e5 ? 150 : 45;
    if (!z || now - Date.parse(z.ts) > lim * 6e4) continue;
    const a = (await sb(`ev_ticks?event_id=eq.${g.event_id}&ts=gte.${new Date(Date.parse(g.commence) - 12 * 36e5).toISOString()}&select=ts,data&order=ts.asc&limit=1`))?.[0] ?? z;
    out.jogos++; fotos.set(g.event_id, z.data); hoje.add(etDate(g.commence));
    const ks = new Set<string>(); for (const b of EUA_BOOKS) for (const k of Object.keys(z.data?.[b] ?? {})) if (CACA.mks.includes(k.split('|')[1])) ks.add(k);
    for (const k of ks) {
      const mk = k.split('|')[1], x = cacaDe({ k, mk, abre: a.data, agora: z.data, kal: KAL[k], poly: P[k] });
      if (dry) { const F = fontesDe(z.data, k, KAL[k], P[k]); if (F.main != null) { const M = movimento(a.data, z.data, k, F.main), J = justoAt(F, F.main, mk); (out.diag ??= []).push([k, F.main, M.caiu, M.subiu, M.dP, J?.p ?? null, J?.votos ?? 0, J?.desv ?? null, J?.fontes?.map((f: any) => f.f[0]).join('') ?? '']); } }
      if (!x) continue;
      const r99 = (L99.get(k) ?? []).find(y => +y[7] === x.L && y[9] > 1);
      sinais.push({ ...x, event_id: g.event_id, game: `${g.away} @ ${g.home}`, tip: g.commence, date: etDate(g.commence),
        ...(r99 ? { o99: r99[9], ev99: Math.round((x.p * r99[9] - 1) * 1000) / 1000, pid: r99[0], team: r99[2], name: r99[1] } : {}) });
    }
  }
  out.sinais = sinais.length;
  // nomes, ids e times pelo seq.json (todos os jogadores da liga); quem não está lá fica com o nome da chave
  if (sinais.some(s => !s.pid)) {
    const S = await get('seq.json'), M = new Map<string, any[]>((S?.p ?? []).map((p: any[]) => [nk(p[1]), p]));
    for (const s of sinais) if (!s.pid) { const p = M.get(s.k.split('|')[0]); s.pid = p?.[0] ?? null; s.team = p?.[2] ?? null; s.name = p?.[1] ?? s.k.split('|')[0]; }
  }
  sinais.sort((a, b) => (a.motivo === 'linha' ? 0 : 1) - (b.motivo === 'linha' ? 0 : 1) || (b.dP ?? 0) - (a.dP ?? 0) || b.votos - a.votos);
  await setCfg('CACA_LISTA', JSON.stringify({ at: new Date(now).toISOString(), jogos: out.jogos, poly: Object.keys(P).length, kal: Object.keys(KAL).length, l: sinais.slice(0, 40) })).catch(() => null);
  if (dry) { const D = out.diag ?? []; delete out.diag; return { ...out, chaves: D.length, comPoly: D.filter((d: any) => d[8].includes('P')).length, comKalshi: D.filter((d: any) => d[8].includes('K')).length,
    linhaCaiu: D.filter((d: any) => d[2] >= 1).length, maiorDP: D.filter((d: any) => d[4] != null).sort((a: any, b: any) => b[4] - a[4]).slice(0, 8), caiu: D.filter((d: any) => d[2] >= 1).slice(0, 8), amostra: sinais.slice(0, 6) }; }

  // já gravadas hoje: segue o fechamento (mesma linha) até o jogo
  const datas = [...hoje].join(',') || etDate(now);
  const tem: any[] = await sb(`caca_picks?date=in.(${datas})&select=id,date,k,mk,line,tip_utc,event_id,status`) ?? [];
  for (const r of tem) {
    if (r.status !== 'aberta' || Date.parse(r.tip_utc) <= now) continue;
    const z = fotos.get(r.event_id); if (!z) continue;
    const J = justoAt(fontesDe(z, r.k, KAL[r.k], P[r.k]), +r.line, r.mk), F = fontesDe(z, r.k);
    if (J) { await sb(`caca_picks?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ p_close: J.p, close_at: new Date(now).toISOString(), main_close: F.main, updated_at: new Date(now).toISOString() }) }); out.fechamento++; }
  }
  // novas: 1 por jogador×mercado por dia, até maxDia por dia
  const ja = new Set(tem.map(r => r.date + '|' + r.k)), porDia: Record<string, number> = {};
  for (const r of tem) porDia[r.date] = (porDia[r.date] ?? 0) + 1;
  const novas: any[] = [];
  for (const s of sinais) {
    if (ja.has(s.date + '|' + s.k) || (porDia[s.date] ?? 0) >= maxDia) continue;
    porDia[s.date] = (porDia[s.date] ?? 0) + 1; ja.add(s.date + '|' + s.k); novas.push(s);
  }
  const ids = (v?: string) => (v ?? '').split(/[,\s]+/).filter(Boolean);
  const chats = ids(C.CACA_CHAT).length ? ids(C.CACA_CHAT) : ids(C.UNDER_ALLOWED).length ? ids(C.UNDER_ALLOWED) : ids(C.ALLOWED_CHATS).slice(0, 1);
  const quiet = +new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()) < 8;
  for (const s of novas) {
    const row = (await sb('caca_picks?on_conflict=date,k', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({
      date: s.date, k: s.k, name: s.name, pid: s.pid, team: s.team, game: s.game, tip_utc: s.tip, event_id: s.event_id, mk: s.mk, line: s.L, motivo: s.motivo, piso: s.piso,
      p_open: s.p, odd_min: s.om, odd_alvo: s.oa, p_close: s.piso ? null : s.p, close_at: new Date(now).toISOString(), main_close: s.agora,
      ctx: { fontes: s.fontes, viz: s.viz, de: s.de, agora: s.agora, dP: s.dP, caiu: s.caiu, desv: s.desv, votos: s.votos, o99: s.o99 ?? null, ev99: s.ev99 ?? null } }) }))?.[0];
    if (!row) continue; out.novas++;
    if (!C.UNDER_BOT_TOKEN) continue;
    const sob = String(s.name).split(' ').slice(-1)[0];
    for (const chat of chats) {
      const r = await fetch(`https://api.telegram.org/bot${C.UNDER_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        chat_id: chat, parse_mode: 'HTML', disable_notification: quiet,
        text: `🛒 <b>CAÇA-ODD · UNDER</b>\n\n${card({ ...s, id: row.id })}\n<i>Procure nas suas casas: só vale com odd ≥ mínima; mire no alvo. Confira a linha antes; quem confirma é você.</i>`,
        reply_markup: { inline_keyboard: [[{ text: `✅ Apostei · ${sob}`, callback_data: `ac:${row.id}` }, { text: '📊 Sequência', callback_data: (`/seq ${s.name} ${s.mk} ${s.L}`.length <= 60 ? `/seq ${s.name} ${s.mk} ${s.L}` : `/seq ${sob} ${s.mk} ${s.L}`) }], [{ text: '📏 Achei outra linha', callback_data: `cl:${row.id}` }, { text: '🛒 Lista', callback_data: '/caca' }]] } }) }).catch(() => null);
      if (r?.ok) out.avisos++;
    }
  }
  out.liquidadas = await liquidar().catch(e => { registraErro('caca', e); return 'erro'; });
  return out;
}

// 06/12 (pedido do dono: "às vezes acho a linha maior que o sinal"): preço justo AO VIVO de um jogador×mercado em
// qualquer linha, com as mesmas fontes do aviso (foto mais nova das casas dos EUA, escada da Kalshi interpolada perto,
// escada da Polymarket). Sem preço direto numa linha acima da principal, devolve o PISO pelo under da principal (o
// under de uma linha mais alta é sempre mais provável). Usado pelo bot do Under no "📏 Achei outra linha" e no /avaliar.
async function linha(nome: string, mk: string, L: number, s: string) {
  const now = Date.now(), k = nk(nome) + '|' + mk;
  const evs: any[] = await sb(`ev_ticks?select=event_id,home,away,commence&commence=gt.${new Date(now - 3 * 36e5).toISOString()}&commence=lt.${new Date(now + 30 * 36e5).toISOString()}&order=ts.desc&limit=400`) ?? [];
  let tick: any = null, jogo: any = null;
  for (const g of [...new Map(evs.map(e => [e.event_id, e])).values()].sort((a: any, b: any) => Date.parse(a.commence) - Date.parse(b.commence))) {
    const z = (await sb(`ev_ticks?event_id=eq.${g.event_id}&select=ts,data&order=ts.desc&limit=1`))?.[0];
    if (z && EUA_BOOKS.some(b => z.data?.[b]?.[k])) { tick = z; jogo = g; break; }
  }
  const [K, P] = await Promise.all([get('kalshi.json'), polymarket(now)]);
  const KAL = K?.date ? kalDe(K) : {};
  const F = fontesDe(tick?.data ?? {}, k, KAL[k], P[k]);
  const lado = (j: any) => j && { ...j, p: s === 'o' ? Math.round((1 - j.p) * 1000) / 1000 : j.p, fontes: j.fontes.map((f: any) => ({ ...f, p: s === 'o' ? Math.round((1 - f.p) * 1000) / 1000 : f.p })) };
  const J: any = justoAt(F, L, mk), ancora = F.main != null ? justoAt(F, F.main, mk) : null;
  // fora da principal quase só a escada da Kalshi/Polymarket tem preço: vale sozinha se, na linha principal, ela
  // concorda com as casas dos EUA (até 4 pt) — aí a escada dela está calibrada
  if (J && J.votos < 2 && ancora && ancora.votos >= 2 && ancora.desv <= .04 && ancora.fontes.some((f: any) => f.f === 'EUA')
    && J.fontes.every((f: any) => ancora.fontes.some((a: any) => a.f === f.f))) J.firme = true;
  if (J && J.votos >= 2 && J.desv <= CACA.desvMax) J.firme = true;
  // piso: under numa linha acima da principal (ou over numa linha abaixo) é mais provável que na principal
  const pisoOk = F.main != null && L !== F.main && (s === 'u' ? L > F.main : L < F.main);
  const piso = !J?.firme && pisoOk && ancora && ancora.votos >= 2 ? ancora : null;
  const base = F.main ?? L, tabela: any[] = [];
  for (let x = base - 2; x <= base + 3; x++) { const j = justoAt(F, x, mk); if (j && j.desv <= CACA.desvMax && (j.votos >= 2 || J?.firme || x === L)) tabela.push([x, lado(j).p, j.votos]); }
  return { ok: true, k, main: F.main, L, s, J: lado(J), piso: piso ? { L: F.main, ...lado(piso) } : null, tabela,
    jogo: jogo ? `${jogo.away} @ ${jogo.home}` : null, tip: jogo?.commence ?? null, foto: tick?.ts ?? null, poly: (P[k] ?? []).length, kalshi: (KAL[k] ?? []).length };
}

async function liquidar() {
  const open: any[] = await sb(`caca_picks?status=eq.aberta&tip_utc=lt.${new Date(Date.now() - 3 * 36e5).toISOString()}&select=id,date,pid,team,mk,line,bet`) ?? [];
  if (!open.length) return 0;
  const res = await get('results.json'); if (!res?.stats) return 0;
  let n = 0;
  for (const r of open) {
    if (!res.dates?.includes(r.date)) continue;
    const a = r.pid ? res.stats[r.date]?.[r.pid] : null;
    const velho = res.upTo && (Date.parse(res.upTo) - Date.parse(r.date)) / 864e5 > 2;
    if (!a && !velho) continue; // fora do boxscore: espera até 2 dias
    let status = 'void', result: number | null = null;
    if (a && a[0] > 0) { result = VAL[r.mk]?.(a) ?? null; if (result != null) status = result === +r.line ? 'void' : result < +r.line ? 'green' : 'red'; }
    // a aposta pode ter sido numa linha diferente da do aviso (bet.line): o resultado dela é calculado na linha dela
    const b = r.bet, bl = b?.line != null ? +b.line : +r.line;
    const bst = !b ? null : result == null || !(a && a[0] > 0) ? 'void' : result === bl ? 'void' : result < bl ? 'green' : 'red';
    const profit = b ? (bst === 'green' ? Math.round(b.u * (b.odd - 1) * 100) / 100 : bst === 'red' ? -b.u : 0) : null;
    await sb(`caca_picks?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ status, result, profit, ...(b ? { bet: { ...b, st: bst } } : {}), settled_at: new Date().toISOString(), updated_at: new Date().toISOString() }) }); n++;
  }
  return n;
}

Deno.serve(guarda('caca', async req => {
  const u = new URL(req.url);
  const sec = (await sb('bot_config?key=eq.CACA_SECRET&select=value').catch(() => null))?.[0]?.value;
  if (!sec || !autorizado(req, u, 'run', sec)) return new Response('não autorizado', { status: 401 });
  if (u.searchParams.get('linha') === '1') {
    const L = parseFloat(String(u.searchParams.get('L') ?? '').replace(',', '.')), mk = String(u.searchParams.get('mk') ?? '').toUpperCase();
    if (!u.searchParams.get('n') || !Number.isFinite(L) || !mk) return Response.json({ ok: false, erro: 'faltou n, mk ou L' }, { status: 400 });
    return Response.json(await linha(u.searchParams.get('n')!, mk, L, u.searchParams.get('s') === 'o' ? 'o' : 'u'));
  }
  return Response.json(await run(u.searchParams.get('dry') === '1'));
}));
