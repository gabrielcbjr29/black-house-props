// Guarda das funções (06/12, plano "Under robusto"): embrulha o handler de cada função para
//  - responder ?ping=1 com { ok, fn, hash } (o deploy confere se o hash publicado é o do commit);
//  - registrar exceções e respostas 5xx em bot_config ERR_<fn> = { n, at, msg } (n = contagem do dia;
//    msg curta e limpa, sem dados de aposta nem chaves), que a função `saude` lê e avisa no Telegram.
// Uso: Deno.serve(guarda('nome', async req => { ... }));
const HASH = (() => { try { return new URL(import.meta.url).pathname.split('/')[3] ?? 'local'; } catch { return 'local'; } })();
const limpa = (s: string) => s.replace(/(bot\d+:[\w-]+|[A-Za-z0-9_\-]{28,}|key=[^&\s]+|token=[^&\s]+)/g, '…').slice(0, 160);
export async function registraErro(fn: string, e: unknown) {
  try {
    const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'); if (!url || !key) return;
    const H = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    const k = 'ERR_' + fn, hoje = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
    const old = (await fetch(`${url}/rest/v1/bot_config?key=eq.${k}&select=value`, { headers: H }).then(r => r.json()).catch(() => []))?.[0]?.value;
    let prev: any = null; try { prev = JSON.parse(old ?? 'null'); } catch { /* valor antigo inválido */ }
    const n = prev?.d === hoje ? (prev.n ?? 0) + 1 : 1;
    const msg = limpa(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
    await fetch(`${url}/rest/v1/bot_config?on_conflict=key`, { method: 'POST', headers: { ...H, Prefer: 'resolution=merge-duplicates' },
      body: JSON.stringify({ key: k, value: JSON.stringify({ n, d: hoje, at: new Date().toISOString(), msg, hash: HASH }), updated_at: new Date().toISOString() }) });
  } catch { /* o registro nunca derruba a função */ }
}
export function guarda(fn: string, h: (req: Request) => Response | Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      const u = new URL(req.url);
      if (req.method === 'GET' && u.searchParams.get('ping') === '1') return Response.json({ ok: true, fn, hash: HASH });
    } catch { /* url estranha segue para o handler */ }
    try {
      const r = await h(req);
      if (r.status >= 500) await registraErro(fn, `HTTP ${r.status}`);
      return r;
    } catch (e) {
      console.error(fn, e); await registraErro(fn, e);
      return new Response(JSON.stringify({ ok: false, erro: 'falha interna' }), { status: 500, headers: { 'Content-Type': 'application/json' } });
    }
  };
}
