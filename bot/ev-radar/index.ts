// Black House +EV · radar de movimento (04/12, projeto à parte; TESTE no papel, só daqui para frente, sem backtest).
// A cada 10 min (pg_cron, ?run=1 com x-bh-key = EV_SECRET), nas 6 h antes de cada jogo:
//   1. lê na The Odds API (chave EV_ODDS_API_KEY em bot_config) as linhas de PTS/REB/AST/3PM de FanDuel, DraftKings,
//      Pinnacle e Novig (4 créditos por jogo por leitura) e guarda a foto em ev_ticks (histórico para o gráfico);
//   2. compara com a 99play (public/data/ev99.json, da coleta de hora em hora): chance justa = média das casas sem
//      margem na MESMA linha da 99play (2+ casas); EV = chance justa × odd da 99play − 1;
//   3. lê o gráfico (1ª foto do dia × agora): quanto a chance justa do lado andou e quantas casas confirmam;
//   4. grava em ev_picks (EV 4%+): ENTRAR (EV 7%+ e gráfico a favor), PEQUENO (EV 7%+ e neutro), NÃO ENTRAR (EV 7%+ e
//      gráfico contra), PAPEL (EV 4–7%). O 1º veredito fica; linha/odd da 99play e a chance justa seguem até o jogo
//      (fechamento/CLV). Liquida pelo results.json. Sem alerta até o dono mandar o token do bot do +EV.
// 04/12 (pedido do dono: a The Odds API em todo o projeto): jogos de 6 a 48 h também são lidos, a cada 2 h, só para o
// preço justo (sem entrada no +EV). A coleta pega a chave (?chave=1) e a chance justa pronta (?justo=1) com o token OIDC
// da rodada do Actions (aud black-house-odds); o bot principal e o Under usam esse preço.
import { autorizado, oidcOk, bearer } from '../_shared/auth.ts';
import { fromTick, fairLines, topOdds, WIDE_BOOKS } from '../../public/eua.js';
import { pausado } from '../../public/ativos.js';
import { guarda, registraErro } from '../_shared/guarda.ts';

const PAGES = 'https://gabrielcbjr29.github.io/black-house-props/data/';
const API = 'https://api.the-odds-api.com/v4/sports/basketball_nba';
const BOOKS = ['fanduel', 'draftkings', 'pinnacle', 'novig'];
// 05/12 (pedido do dono): lances livres tentados também (player_frees_attempts), 5 créditos por jogo por leitura
const MKT: Record<string, string> = { player_points: 'PTS', player_rebounds: 'REB', player_assists: 'AST', player_threes: '3PM', player_frees_attempts: 'FTA' };
const CFG = { janelaH: 6, longeH: 48, longeMin: 120, evMin: .07, evPapel: .04, evMax: .30, oddMin: 1.6, oddMax: 4.5, minBooks: 2, reserva: 20000, banca: 100, frac: .25, teto: 2 };

async function sb(path: string, init: RequestInit = {}) {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key!, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error('banco ' + r.status + ' ' + (await r.text()).slice(0, 160));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
async function conf() {
  const v: Record<string, string> = {};
  for (const x of await sb('bot_config?select=key,value&key=in.(EV_ODDS_API_KEY,EV_SECRET,RISCO_TETO_JOGADOR,RISCO_TETO_JOGO,RISCO_TETO_DIA)') ?? []) v[x.key] = x.value;
  return v;
}
const norm = (s: string) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z]/g, '');
const r3 = (x: number) => Math.round(x * 1e3) / 1e3;
const etDate = (iso: string) => new Date(Date.parse(iso) - 5 * 36e5).toISOString().slice(0, 10);

// foto compacta de um jogo: { livro: { "nome|MK": [[linha, over, under], ...] } } (todas as linhas: a Novig e outras
// mandam alternativas; a chance justa usa a linha igual à da 99play e o "movimento de linha" usa a principal)
type Ent = [number, number | null, number | null];
function compact(ev: any) {
  const b: Record<string, Record<string, Ent[]>> = {};
  for (const bk of ev?.bookmakers ?? []) {
    const m: Record<string, Ent[]> = {};
    for (const mk of bk.markets ?? []) {
      const M = MKT[mk.key]; if (!M) continue;
      for (const o of mk.outcomes ?? []) {
        const k = norm(o.description) + '|' + M, arr = m[k] ??= [];
        let e = arr.find(x => x[0] === o.point); if (!e) arr.push(e = [o.point, null, null]);
        if (o.name === 'Over') e[1] = o.price; else if (o.name === 'Under') e[2] = o.price;
      }
    }
    b[bk.key] = m;
  }
  return b;
}
const list = (v: any): Ent[] => !v ? [] : Array.isArray(v[0]) ? v : [v]; // fotos antigas: uma linha só
const at = (v: any, L: number) => list(v).find(e => e[0] === L);
const main = (v: any) => list(v).filter(e => e[1] && e[2]).sort((a, b) => Math.abs(1 / a[1]! - 1 / a[2]!) - Math.abs(1 / b[1]! - 1 / b[2]!))[0];
// chance do OVER sem margem numa linha
const pOver = (e: Ent | undefined) => e && e[1] && e[2] ? (1 / e[1]) / (1 / e[1] + 1 / e[2]) : null;

function score(side: 'o' | 'u', L: number, k: string, open: any, now: any) {
  // dP = quanto a chance justa do NOSSO lado andou desde a 1ª foto, na linha da 99play (casas com essa linha nas duas);
  // a favor = casas que subiram a nossa chance 1pt+ ou mexeram a linha principal para o nosso lado; contra = o inverso
  let fav = 0, con = 0; const d: number[] = [];
  for (const b of BOOKS) {
    const A = open?.[b]?.[k], Z = now?.[b]?.[k]; if (!A || !Z) continue;
    const ma = main(A), mz = main(Z);
    if (ma && mz && ma[0] !== mz[0]) { (side === 'u' ? mz[0] < ma[0] : mz[0] > ma[0]) ? fav++ : con++; continue; }
    const pa = pOver(at(A, L)), pz = pOver(at(Z, L)); if (pa == null || pz == null) continue;
    const dd = side === 'o' ? pz - pa : pa - pz; d.push(dd);
    if (dd >= .01) fav++; else if (dd <= -.01) con++;
  }
  const dP = d.length ? d.reduce((s, x) => s + x, 0) / d.length : 0;
  let sc = 5 + (dP >= .03 ? 2 : dP >= .01 ? 1 : 0) - (dP <= -.03 ? 2 : dP <= -.01 ? 1 : 0) + (fav >= 2 ? 2 : fav) - (con >= 2 ? 2 : con);
  sc = Math.max(0, Math.min(10, sc));
  return { sc, dP: r3(dP), fav, con };
}
const kelly = (p: number, o: number) => Math.max(0, (p * o - 1) / (o - 1));
const stakeOf = (p: number, o: number, meia = false) => { const f = kelly(p, o) * CFG.frac * CFG.banca * (meia ? .5 : 1); return f > 0 ? Math.min(o > 3 ? 1 : CFG.teto, Math.max(.1, Math.round(f * 20) / 20)) : 0; };

async function run() {
  const C = await conf(); if (!C.EV_ODDS_API_KEY) return { ok: false, erro: 'sem EV_ODDS_API_KEY' };
  const now = Date.now();
  const events: any[] = await fetch(`${API}/events?apiKey=${C.EV_ODDS_API_KEY}`).then(r => r.ok ? r.json() : []).catch(() => []); // grátis
  const todos = events.filter(e => { const t = Date.parse(e.commence_time); return t > now + 5 * 6e4 && t < now + CFG.longeH * 36e5; });
  // jogos longe (6–48 h): só se a última foto tem 2 h+
  const longe = todos.filter(e => Date.parse(e.commence_time) >= now + CFG.janelaH * 36e5);
  const ult = new Map<string, number>();
  if (longe.length) for (const t of await sb(`ev_ticks?select=event_id,ts&event_id=in.(${longe.map(e => e.id).join(',')})&order=ts.desc&limit=500`) ?? []) if (!ult.has(t.event_id)) ult.set(t.event_id, Date.parse(t.ts));
  const alvo = todos.filter(e => Date.parse(e.commence_time) < now + CFG.janelaH * 36e5 || now - (ult.get(e.id) ?? 0) >= CFG.longeMin * 6e4);
  const out: any = { ok: true, jogos: alvo.length, creditos: 0, restante: null, fotos: 0, novas: 0, atualizadas: 0 };
  // 06/12: tetos de exposição (só reduzem stake), iguais aos do Under: por jogador, por jogo e por dia (bot_config RISCO_TETO_*)
  const TETO = { j: +(C.RISCO_TETO_JOGADOR ?? 2) || 2, g: +(C.RISCO_TETO_JOGO ?? 3) || 3, d: +(C.RISCO_TETO_DIA ?? 8) || 8 };
  const dia0 = new Date(now - 3 * 36e5).toISOString().slice(0, 10);
  const EXP = { j: new Map<string, number>(), g: new Map<string, number>(), d: 0 };
  for (const x of await sb(`ev_picks?date=eq.${dia0}&stake=gt.0&select=pid,game,stake`).catch(() => []) ?? []) { EXP.j.set(x.pid, (EXP.j.get(x.pid) ?? 0) + +x.stake); EXP.g.set(x.game, (EXP.g.get(x.game) ?? 0) + +x.stake); EXP.d += +x.stake; }
  const teto = (pid: string, jogo: string, st: number) => { const livre = Math.max(0, Math.min(TETO.j - (EXP.j.get(pid) ?? 0), TETO.g - (EXP.g.get(jogo) ?? 0), TETO.d - EXP.d)); const f = Math.round(Math.min(st, livre) * 20) / 20; EXP.j.set(pid, (EXP.j.get(pid) ?? 0) + f); EXP.g.set(jogo, (EXP.g.get(jogo) ?? 0) + f); EXP.d += f; return f; };
  if (alvo.length) {
    const E = await fetch(PAGES + 'ev99.json?t=' + Math.floor(now / 3e5)).then(r => r.ok ? r.json() : null).catch(() => null);
    // 21/12: +EV pausado = só guarda a foto das casas dos EUA (Foco e Caça-odd usam); não grava entrada no papel
    const L99 = pausado('ev') ? [] : (E?.l ?? []).filter((x: any[]) => Date.parse(x[5]) > now + 5 * 6e4);
    for (const e of alvo) {
      const rem0 = out.restante; if (rem0 != null && rem0 < CFG.reserva) { out.parou = 'reserva de créditos'; break; }
      // 05/12: uma leitura ampla (20 casas, top 3 de odds) por hora para os jogos das próximas 6 h; nas outras, as 4 casas de sempre
      const perto = Date.parse(e.commence_time) < now + CFG.janelaH * 36e5;
      const ultW = perto ? (await sb(`ev_ticks?event_id=eq.${e.id}&data->>_wide=not.is.null&select=ts&order=ts.desc&limit=1`))?.[0]?.ts : null;
      const wide = perto && (!ultW || now - Date.parse(ultW) >= 55 * 6e4);
      const r = await fetch(`${API}/events/${e.id}/odds?apiKey=${C.EV_ODDS_API_KEY}&bookmakers=${(wide ? WIDE_BOOKS : BOOKS).join(',')}&markets=${Object.keys(MKT).join(',')}&oddsFormat=decimal`).catch(() => null);
      if (!r?.ok) { out.erro = 'odds ' + (r?.status ?? 'rede'); continue; }
      out.creditos += +(r.headers.get('x-requests-last') ?? 0); out.restante = +(r.headers.get('x-requests-remaining') ?? 0);
      const data: any = compact(await r.json());
      if (wide) { data._wide = 1; out.amplas = (out.amplas ?? 0) + 1; }
      const day = etDate(e.commence_time);
      await sb('ev_ticks', { method: 'POST', body: JSON.stringify({ event_id: e.id, date: day, home: e.home_team, away: e.away_team, commence: e.commence_time, data }) }); out.fotos++;
      if (Date.parse(e.commence_time) >= now + CFG.janelaH * 36e5) continue; // longe: só a foto (preço justo)
      const first = (await sb(`ev_ticks?event_id=eq.${e.id}&select=data&order=ts.asc&limit=1`))?.[0]?.data ?? data;
      // jogadores da 99play neste jogo (casa e visitante pelo horário; o nome bate pela grafia sem acento)
      const tip = Date.parse(e.commence_time);
      const doJogo = L99.filter((x: any[]) => Math.abs(Date.parse(x[5]) - tip) < 90 * 6e4);
      const have: any[] = await sb(`ev_picks?date=eq.${day}&select=id,pid,mk,side,status&pid=in.(${[...new Set(doJogo.map((x: any[]) => x[0]))].join(',') || '0'})`) ?? [];
      const H = new Map(have.map(h => [`${h.pid}|${h.mk}|${h.side}`, h]));
      for (const x of doJogo) {
        const [pid, nome, time, adv, jogo, tipUtc, mk, L, oO, oU, lido, st] = x;
        const k = norm(nome) + '|' + mk;
        const ps = BOOKS.map(b => pOver(at(data[b]?.[k], L))).filter((p): p is number => p != null);
        if (ps.length < CFG.minBooks) continue;
        const pO = ps.reduce((s, p) => s + p, 0) / ps.length;
        for (const side of ['o', 'u'] as const) {
          const odd = side === 'o' ? oO : oU; if (!odd) continue;
          const p = side === 'o' ? pO : 1 - pO, ev = p * odd - 1;
          const h = H.get(`${pid}|${mk}|${side}`);
          const g = score(side, L, k, first, data);
          if (h) { // já gravada: segue o fechamento até o jogo
            if (h.status === 'aberta') { await sb(`ev_picks?id=eq.${h.id}`, { method: 'PATCH', body: JSON.stringify({ line: L, odd, p_close: r3(p), score_now: g.sc, updated_at: new Date(now).toISOString() }) }); out.atualizadas++; }
            continue;
          }
          if (ev < CFG.evPapel || ev > CFG.evMax || odd < CFG.oddMin || odd > CFG.oddMax || (st && st !== 'ok')) continue;
          let verdict = ev < CFG.evMin ? 'papel' : g.sc >= 7 ? 'entrar' : g.sc <= 3 ? 'nao' : 'pequeno';
          const bruto = verdict === 'entrar' ? stakeOf(p, odd) : verdict === 'pequeno' ? stakeOf(p, odd, true) : 0;
          const stake = bruto > 0 ? teto(String(pid), String(jogo), bruto) : 0;
          if (bruto > 0 && stake <= 0) verdict = 'papel'; // teto cheio: vira papel
          await sb('ev_picks?on_conflict=date,pid,mk,side', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({
            date: day, event_id: e.id, pid, name: nome, team: time, opp: adv, game: jogo, tip_utc: tipUtc, mk, side, verdict, score: g.sc, score_now: g.sc,
            open_line: L, open_odd: odd, odd99_at: lido, p_fair: r3(p), ev: r3(ev), n_books: ps.length, move: { dP: g.dP, fav: g.fav, con: g.con },
            books: Object.fromEntries(BOOKS.filter(b => data[b]?.[k]).map(b => [b, at(data[b][k], L) ?? main(data[b][k]) ?? null])), stake: stake || null,
            line: L, odd, p_close: r3(p) }) });
          out.novas++;
        }
      }
    }
  }
  out.liquidadas = await settle().catch(e => String(e));
  // 06/12: créditos da The Odds API para a função `saude` (restante da conta e histórico do 1º valor de cada dia)
  if (out.restante != null && out.creditos > 0) await creditos(out.restante).catch(() => null);
  return out;
}
async function creditos(r: number) {
  const up = (key: string, value: string) => sb('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ key, value, updated_at: new Date().toISOString() }) });
  const d = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
  let h: any[] = []; try { h = JSON.parse((await sb('bot_config?key=eq.ODDS_HIST&select=value'))?.[0]?.value ?? '[]'); } catch { h = []; }
  const last = h.at(-1);
  if (!last || last.d !== d) h.push({ d, r0: r, r }); else last.r = r;
  await up('ODDS_HIST', JSON.stringify(h.slice(-40)));
  await up('ODDS_RESTANTE', JSON.stringify({ r, at: new Date().toISOString() }));
}
// results.json: stats[data][pid] = [min, pts, reb, ast, stl, blk, tov, pf, fgm, fga, tpm, tpa, ftm, fta]
const IDX: Record<string, number> = { PTS: 1, REB: 2, AST: 3, '3PM': 10 };
async function settle() {
  const open: any[] = await sb(`ev_picks?status=eq.aberta&tip_utc=lt.${new Date(Date.now() - 3 * 36e5).toISOString()}&select=id,date,pid,team,mk,side,open_line,open_odd,stake`) ?? [];
  if (!open.length) return 0;
  const res = await fetch(PAGES + 'results.json?t=' + Math.floor(Date.now() / 6e5)).then(r => r.ok ? r.json() : null).catch(() => null);
  if (!res?.stats) return 'results.json indisponível';
  let n = 0;
  for (const r of open) {
    const g = res.games?.[r.date]; if (!res.dates?.includes(r.date) || !g?.some((x: any[]) => x[1] === r.team || x[2] === r.team)) continue;
    const a = res.stats[r.date]?.[r.pid];
    if (!a && (!res.upTo || (Date.parse(res.upTo) - Date.parse(r.date)) / 864e5 <= 2)) continue;
    const L = +r.open_line, O = +r.open_odd, S = +r.stake || 0;
    let status = 'void', result: number | null = null;
    if (a && a[0] > 0) { result = a[IDX[r.mk]] ?? null; if (result != null) status = result === L ? 'void' : (r.side === 'o' ? result > L : result < L) ? 'green' : 'red'; }
    const profit = status === 'green' ? Math.round((O - 1) * 100) / 100 : status === 'red' ? -1 : 0;
    const profit_k = S ? (status === 'green' ? Math.round(S * (O - 1) * 100) / 100 : status === 'red' ? -S : 0) : null;
    await sb(`ev_picks?id=eq.${r.id}`, { method: 'PATCH', body: JSON.stringify({ status, result, profit, profit_k, settled_at: new Date().toISOString() }) }); n++;
  }
  return n;
}

// chance justa mais recente de cada jogo que ainda não começou: { gen, l: { "nome|MK": [[linha, pOver, n, quando], ...] } }
async function justo() {
  const since = new Date(Date.now() - 15 * 6e4).toISOString();
  const T: any[] = await sb(`ev_ticks?commence=gt.${since}&select=event_id,ts,data&order=ts.desc&limit=600`) ?? [];
  const seen = new Set<string>(), sw = new Set<string>(), l: Record<string, any[]> = {}, m: Record<string, any> = {};
  for (const t of T) {
    if (!seen.has(t.event_id)) {
      seen.add(t.event_id);
      for (const [k, byLine] of Object.entries(fromTick(t.data))) if (!l[k]) l[k] = fairLines(byLine as any).map(x => [...x, t.ts]);
    }
    // melhores odds: a foto ampla mais recente de cada jogo (até 2 h)
    if (t.data?._wide && !sw.has(t.event_id) && Date.now() - Date.parse(t.ts) < 2 * 36e5) {
      sw.add(t.event_id);
      for (const [k, v] of Object.entries(topOdds(t.data))) if (!m[k]) m[k] = { ...(v as any), _at: t.ts };
    }
  }
  return { gen: new Date().toISOString(), jogos: seen.size, amplas: sw.size, l, m };
}

Deno.serve(guarda('ev-radar', async req => {
  const u = new URL(req.url);
  const C = await conf().catch(() => ({} as Record<string, string>));
  if (u.searchParams.has('chave') || u.searchParams.has('justo')) {
    const ok = await oidcOk(bearer(req), 'black-house-odds') || autorizado(req, u, u.searchParams.has('chave') ? 'chave' : 'justo', C.EV_SECRET);
    if (!ok) return new Response('não autorizado', { status: 401 });
    if (u.searchParams.has('chave')) return Response.json({ key: C.EV_ODDS_API_KEY ?? null });
    return Response.json(await justo());
  }
  if (autorizado(req, u, 'run', C.EV_SECRET)) { try { return Response.json(await run()); } catch (e) { console.error('ev-radar', e); return Response.json({ ok: false, erro: String(e) }, { status: 500 }); } }
  return new Response('ok');
}));
