// Recebe as linhas de jogador da 99play lidas pelo navegador do app Claude no computador do usuário
// (tarefa agendada) e guarda no banco. A coleta do GitHub lê a foto mais recente por GET ?latest=1.
// POST: corpo {events, competitors, details} já filtrado (só NBA e mercados de jogador), com ?token=<C99_TOKEN>.
import { safeEq, oidcOk, bearer } from '../_shared/auth.ts';
import { guarda, registraErro } from '../_shared/guarda.ts';
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'content-type, x-bh-key' };
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
async function sb(path: string, init: RequestInit = {}) {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key!, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error('banco ' + r.status + ' ' + (await r.text()).slice(0, 120));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
// 20/11: a leitura pedida no bot (/ler) dispara o pipeline na hora, com o token do GitHub guardado em
// bot_config.GH_DISPATCH (só permissão de Actions neste repositório). No máximo 1 disparo a cada 8 min.
// data da rodada da NBA (horário de Nova York), como etDate() na função canal; off em dias
const etDate = (off = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() + off * 864e5));
async function cfgVal(k: string) { return (await sb(`bot_config?key=eq.${k}&select=value`).catch(() => null))?.[0]?.value ?? null; }
export async function ghDispatch(minGapMin = 8): Promise<string> {
  const tok = await cfgVal('GH_DISPATCH'); if (!tok) return 'sem token';
  const last = Date.parse(await cfgVal('GH_LAST') ?? ''); if (last && Date.now() - last < minGapMin * 6e4) return 'já disparado há pouco';
  const r = await fetch('https://api.github.com/repos/gabrielcbjr29/black-house-props/actions/workflows/atualizar.yml/dispatches', {
    method: 'POST', headers: { Authorization: `Bearer ${tok}`, Accept: 'application/vnd.github+json', 'User-Agent': 'blackhouse-bot', 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: 'main' }) });
  if (r.status !== 204) return 'erro ' + r.status;
  await sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: 'GH_LAST', value: new Date().toISOString() }) }).catch(() => null);
  return 'ok';
}
// chave do leitor: cabeçalho x-bh-key (preferido) ou ?token= (os scripts do navegador e o link de instalação)
const tokOk = (req: Request, url: URL, tok: string | null) => !!tok && (safeEq(req.headers.get('x-bh-key'), tok) || safeEq(url.searchParams.get('token'), tok));
Deno.serve(guarda('c99-ingest', async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  try {
    if (req.method === 'GET') {
      // instalação e atualização automática do leitor (19/11): .../c99-ingest/leitor99.user.js?token=<C99_TOKEN>
      // devolve o script do repositório com o token e o próprio endereço (para o Tampermonkey buscar as versões novas)
      // o mesmo para o script da Finta, que desde 29/11 só lê futebol (.../c99-ingest/finta.user.js?token=...)
      const script = /\/(leitor99|finta|bilhete365|bilhete99)\.user\.js$/.exec(url.pathname)?.[1];
      if (script) {
        const tok = (await sb('bot_config?key=eq.C99_TOKEN&select=value'))?.[0]?.value;
        if (!tokOk(req, url, tok)) return new Response('token inválido', { status: 403 });
        const src = await fetch(`https://raw.githubusercontent.com/gabrielcbjr29/black-house-props/main/tools/navegador/${script}.user.js?t=` + Date.now()).then(r => r.text());
        const self = `https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/c99-ingest/${script}.user.js?token=${encodeURIComponent(tok)}`;
        return new Response(src.replaceAll('__C99_TOKEN__', tok).replaceAll('__C99_SELF__', self), { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      // bilhete automático (24/11, tools/navegador/bilhete365.user.js): posts dos canais de hoje e de ontem ainda sem
      // bilhete pronto, com o que o script precisa para montar o cupom na casa (o usuário confirma a aposta)
      if (url.searchParams.get('bilhetes')) {
        const tok = await cfgVal('C99_TOKEN');
        if (!tokOk(req, url, tok)) return json({ ok: false, erro: 'token' }, 403);
        const d = etDate(), y = etDate(-1);
        const ks: any[] = await sb('canais?ativo=eq.true&select=id,title') ?? [];
        // fora o gabarito (band 'gab'): são os posts do próprio dono no canal dele, onde o bot nunca edita nada
        // 06/12: ?casa=99 (script bilhete99): posts da 99play, mesmo sem o id do evento (o feed da ClearEdge não traz;
        // o script acha o jogo pelos times na própria 99play). Sem casa: como antes (precisa do id do evento).
        const casa = url.searchParams.get('casa');
        const rows: any[] = await sb(`channel_posts?date=in.(${d},${y})&share_code=is.null&status=eq.postada&legs=not.is.null&or=(band.is.null,band.not.in.(gab,man,manb,super))${casa ? `&casa=eq.${encodeURIComponent(casa)}` : ''}&select=id,canal_id,date,kind,band,odd,stake,casa,legs,created_at&order=id.desc&limit=60`) ?? [];
        return json(rows.filter(p => (p.legs ?? []).length && (p.legs ?? []).every((l: any) => (l.ev || casa === '99') && l.mk && l.side && l.line != null)
          && (casa !== '99' || (p.legs ?? []).every((l: any) => !l.tip || Date.parse(l.tip) > Date.now()))).map(p => ({
          id: p.id, canal_id: p.canal_id, canal: ks.find(k => k.id === p.canal_id)?.title ?? String(p.canal_id), date: p.date, kind: p.kind, odd: +p.odd, stake: +p.stake || 1, casa: p.casa,
          legs: p.legs.map((l: any) => ({ name: l.name, team: l.team, opp: l.opp, home: l.home, away: l.away, ev: l.ev, mk: l.mk, side: l.side, line: +l.line, odd: +l.odd, tip: l.tip, ...(l.sp ? { sp: l.sp } : {}) })),
        })));
      }
      // "Ler 99play agora" (bot /combo): o leitor confere a cada minuto se há pedido mais novo que a última leitura
      if (url.searchParams.get('pedido')) return json({ pedido: (await sb('bot_config?key=eq.C99_PEDIDO&select=value'))?.[0]?.value ?? null });
      // hora da última leitura (leve, para o bot explicar a pauta vazia)
      if (url.searchParams.get('ultima')) { const r = await sb('c99_snapshots?select=taken_at,n_events,versao:payload->>versao&order=taken_at.desc&limit=1'); return json(r?.[0] ?? null); }
      // 06/12: linhas de gols/1º tempo/ambas marcam da 99play (ODD VIP), lidas pelo leitor; a coleta lê com o OIDC
      if (url.searchParams.get('fut')) {
        if (!(await oidcOk(bearer(req), 'black-house-c99')) && !tokOk(req, url, await cfgVal('C99_TOKEN'))) return json({ ok: false, erro: 'chave' }, 403);
        const v = await cfgVal('FUT99'); return json(v ? JSON.parse(v) : { at: null, lines: [] });
      }
      if (!url.searchParams.get('latest')) return json({ ok: true });
      // 29/11 (revisão de segurança): a foto inteira da 99play só sai com chave: o token OIDC da rodada do GitHub
      // Actions (a coleta, sem secret) ou a chave do leitor. Antes saía para qualquer um que tivesse o endereço.
      if (!(await oidcOk(bearer(req), 'black-house-c99')) && !tokOk(req, url, await cfgVal('C99_TOKEN'))) return json({ ok: false, erro: 'chave' }, 403);
      const r = await sb('c99_snapshots?select=taken_at,n_events,n_markets,payload&order=taken_at.desc&limit=1');
      return json(r?.[0] ?? { payload: null });
    }
    const tok = (await sb('bot_config?key=eq.C99_TOKEN&select=value'))?.[0]?.value;
    if (!tokOk(req, url, tok)) return json({ ok: false, erro: 'token' }, 403);
    // bilhete automático: o script devolve o share code do bilhete que o usuário apostou; a função canal troca o
    // link do post pelo bilhete pronto (com o ref do dono), como quando o dono manda o link no privado do bot
    if (url.searchParams.get('bilhete')) {
      // 06/12: na 99play o script usa o código de RESERVA do cupom (botão de reserva, sem apostar; 5 letras/números),
      // que abre o mesmo cupom por ?reservationCode=. Vai gravado como "R:<código>" (a função canal monta o link certo).
      const id = url.searchParams.get('bilhete') ?? '', raw = url.searchParams.get('code') ?? '', reserva = url.searchParams.get('tipo') === 'reserva';
      if (!/^\d+$/.test(id) || !(reserva ? /^[A-Za-z0-9]{4,12}$/ : /^[A-Za-z0-9]{6,20}$/).test(raw)) return json({ ok: false, erro: 'post ou código inválido' }, 400);
      const code = reserva ? 'R:' + raw : raw;
      const [post] = await sb(`channel_posts?id=eq.${id}&select=id,band,share_code,status`) ?? [];
      if (!post) return json({ ok: false, erro: 'post não encontrado' }, 404);
      if (post.band === 'gab') return json({ ok: false, erro: 'post do gabarito: o bot não mexe no canal do dono' }, 400);
      if (post.share_code) return json({ ok: false, erro: 'o post já tem bilhete pronto' }, 409);
      const secret = await cfgVal('WEBHOOK_SECRET'); if (!secret) return json({ ok: false, erro: 'sem segredo' }, 500);
      const r = await fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/canal?relink=1&id=${id}&code=${encodeURIComponent(code)}`, { headers: { 'x-bh-key': secret } });
      return json(await r.json().catch(() => ({ ok: false, erro: 'canal ' + r.status })), r.ok ? 200 : 502);
    }
    const raw = await req.text();
    // captura do Criar Aposta (99play), lida passivamente pelo script do navegador (29/11: a Finta saiu da NBA)
    if (url.searchParams.get('captura')) {
      if (raw.length > 400_000) return json({ ok: false, erro: 'grande demais' }, 413);
      const c = JSON.parse(raw);
      if (c?.casa !== '99play') return json({ ok: false, erro: 'casa' }, 400);
      await sb('capturas', { method: 'POST', body: JSON.stringify({ casa: c.casa, fonte: String(c.fonte ?? '').slice(0, 200), odd: +c.odd > 1 ? +c.odd : null, pernas: c.pernas ?? null, bruto: c.bruto ?? null }) });
      return json({ ok: true });
    }
    // 06/12: linhas de gols do futebol (ODD VIP): guarda só a última leitura (as próximas 48 h)
    if (url.searchParams.get('fut')) {
      if (raw.length > 1_500_000) return json({ ok: false, erro: 'grande demais' }, 413);
      const f = JSON.parse(raw), MK = new Set(['GOLS', 'GOLS1T', 'BTTS', 'BTTS1T']);
      const lines = (Array.isArray(f?.lines) ? f.lines : []).filter((l: any) => MK.has(l?.mk) && +l.odd > 1 && +l.line >= 0 && l.home && l.away)
        .map((l: any) => ({ ev: +l.ev || null, home: String(l.home).slice(0, 60), away: String(l.away).slice(0, 60), utc: String(l.utc ?? ''), league: String(l.league ?? '').slice(0, 40), mk: l.mk, line: +l.line, side: l.side === 'u' ? 'u' : 'o', odd: +l.odd }));
      await sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key: 'FUT99', value: JSON.stringify({ at: new Date().toISOString(), lines }) }) });
      return json({ ok: true, linhas: lines.length });
    }
    if (raw.length > 6_000_000) return json({ ok: false, erro: 'grande demais' }, 413);
    const p = JSON.parse(raw);
    if (!Array.isArray(p?.events) || typeof p?.details !== 'object') return json({ ok: false, erro: 'formato' }, 400);
    const nm = Object.values(p.details as Record<string, any>).reduce((a: number, d: any) => a + (d?.childMarkets?.length || 0), 0);
    await sb('c99_snapshots', { method: 'POST', body: JSON.stringify({ n_events: p.events.length, n_markets: nm, payload: p }) });
    // 20/11 (pedido do usuário): não roda a cada leitura; só roda quando a leitura veio de um pedido no bot (/ler)
    const rodada = p.motivo === 'pedido no bot' ? await Promise.race([ghDispatch().catch(e => 'erro ' + e.message), new Promise<string>(r => setTimeout(() => r('sem resposta'), 6000))]) : 'não pedida';
    // guarda todas as fotos: são o histórico de linhas reais da 99play para testar estratégias (backtest e CLV)
    return json({ ok: true, jogos: p.events.length, mercados: nm, rodada });
  } catch (e) { return json({ ok: false, erro: String((e as Error).message) }, 500); }
}));
