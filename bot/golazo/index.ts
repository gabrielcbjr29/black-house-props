// Golazo (29/11, pedido do dono): props de NBA da exchange Golazo (golazo44.com), que roda sobre a 4casters
// (api.4casters.io). A chave da API fica SÓ na bot_config (GOLAZO_KEY); esta função lê o livro de ofertas e devolve
// linhas limpas para a coleta: melhor odd para quem pega cada lado (decimal) e o dinheiro disponível nela.
//   GET ?props=1  (chave: token OIDC da rodada do GitHub Actions, aud black-house-golazo; ou x-bh-key = WEBHOOK_SECRET)
// Nunca aposta: só lê.
import { autorizado, oidcOk, bearer } from '../_shared/auth.ts';
import { guarda, registraErro } from '../_shared/guarda.ts';

const API = 'https://api.4casters.io';
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
async function sb(path: string) {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const r = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key!, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error('banco ' + r.status);
  return r.json();
}
const cfg = async (k: string) => (await sb(`bot_config?key=eq.${k}&select=value`).catch(() => null))?.[0]?.value ?? null;

// mercado da 4casters (texto entre parênteses no nome do evento) → código do sistema
const MK: Record<string, string> = { 'POINTS': 'PTS', 'REBOUNDS': 'REB', 'ASSISTS': 'AST', '3 POINT FG': '3PM', 'STEALS': 'STL', 'BLOCKS': 'BLK', 'P+R+A': 'PRA', 'P+R': 'PR', 'P+A': 'PA', 'R+A': 'RA' };
const dec = (a: number) => a > 0 ? 1 + a / 100 : 1 + 100 / -a;
// melhor oferta viva de um lado numa linha: maior odd (americana) entre as ofertas com dinheiro e sem expirar
function best(offers: any[] | undefined, now: number) {
  let b: any = null;
  for (const o of offers ?? []) {
    if (!(+o.sumUntaken > 0) || (o.expiry && Date.parse(o.expiry) <= now)) continue;
    if (!b || +o.odds > +b.odds) b = o;
  }
  return b ? { o: Math.round(dec(+b.odds) * 1e4) / 1e4, liq: Math.round(+b.sumUntaken) } : null;
}

async function props(key: string) {
  const now = Date.now(), lines: any[] = [];
  let skip = 0, pages = 0, nGames = 0;
  while (pages++ < 6) {
    const q = new URLSearchParams({ limit: '500', skip: String(skip), sportRequested: 'basketball', timeZone: 'America/New_York' });
    const r = await fetch(`${API}/exchange/getAllProps?${q}`, { headers: { authorization: key, 'Content-Type': 'application/json' } });
    if (!r.ok) throw new Error('4casters ' + r.status + ' ' + (await r.text()).slice(0, 120));
    const d = (await r.json())?.data ?? {}, games: any[] = d.games ?? [];
    for (const g of games) {
      if (g.league !== 'NBA-PROPS' || g.live || g.ended) continue;
      const m = String(g.eventName ?? '').match(/^(.*)\s+\(([^)]+)\)\s*$/); if (!m) continue;
      const mk = MK[m[2].trim().toUpperCase()]; if (!mk) continue;
      nGames++;
      const teams = (g.participants ?? []).map((p: any) => p.shortName), ls = new Set([...Object.keys(g.over ?? {}), ...Object.keys(g.under ?? {})]);
      for (const L of ls) {
        const o = best(g.over?.[L], now), u = best(g.under?.[L], now); if (!o && !u) continue;
        lines.push({ name: m[1].trim(), mk, line: +L, o: o?.o ?? null, u: u?.o ?? null, lo: o?.liq ?? null, lu: u?.liq ?? null, teams, start: g.start, game: g.parentGameID ?? null });
      }
    }
    if (!d.hasMore || !games.length) break;
    skip += games.length;
  }
  return { ok: true, gen: new Date(now).toISOString(), mercados: nGames, lines };
}

Deno.serve(guarda('golazo', async (req: Request) => {
  const u = new URL(req.url);
  try {
    if (!u.searchParams.has('props')) return json({ ok: true });
    const ok = await oidcOk(bearer(req), 'black-house-golazo') || autorizado(req, u, 'props', await cfg('WEBHOOK_SECRET'));
    if (!ok) return json({ ok: false, erro: 'chave' }, 403);
    const key = await cfg('GOLAZO_KEY'); if (!key) return json({ ok: false, erro: 'sem GOLAZO_KEY na bot_config' }, 500);
    return json(await props(key));
  } catch (e) { return json({ ok: false, erro: String(e) }, 500); }
}));
