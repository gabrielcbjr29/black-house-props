// Webhook externo das análises (15/12, pedido do dono). Código puro (sem Deno), usado pelas funções do Supabase,
// pelo script de teste (scripts/webhook-teste.mjs) e pelos testes (test/webhook.test.js).
// O mesmo arquivo existe no repositório do Black House Futebol: mudou aqui, copie lá.
//
// Regras:
//  - sem BH_WEBHOOK_URL: não envia nada (e não reclama);
//  - POST HTTPS com Content-Type: application/json, X-BH-Secret e Authorization: Bearer <segredo>;
//  - nunca atrasa nem quebra a postagem no Telegram: roda em segundo plano (waitUntil), 10 s de timeout por tentativa,
//    1ª tentativa + 3 novas com espera de 5, 15 e 30 s; falha só vai para o log;
//  - não duplica: o id enviado com sucesso fica na bot_config (chave "whk:<id>") e não sai de novo.

export const WH = { timeoutMs: 10_000, waits: [5_000, 15_000, 30_000], staleMs: 10 * 60_000, keepDias: 45, prefixo: 'whk:' };

// "2026-12-15T20:21:07-03:00" (hora de Brasília, com o fuso)
export function isoBR(d = new Date()) {
  const t = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(+t)) return null;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset' }).formatToParts(t).map(x => [x.type, x.value]));
  const off = /GMT([+-]\d{2}:\d{2})/.exec(p.timeZoneName ?? '')?.[1] ?? '-03:00';
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${off}`;
}
// "Over 24.5" / "Under 2.5"
export const linhaTxt = (side, line) => `${side === 'u' ? 'Under' : 'Over'} ${+line}`;
// valores dos últimos jogos (mais recente primeiro) → "bateu em 9 dos últimos 10 jogos"
export function seqTxt(vals, line, side = 'o', n = 10) {
  const v = (Array.isArray(vals) ? vals : []).slice(0, n).map(Number).filter(Number.isFinite);
  if (!v.length) return null;
  const hit = v.filter(x => side === 'u' ? x < +line : x > +line).length;
  return `bateu em ${hit} dos últimos ${v.length} jogos`;
}
// texto que o Telegram mostra a partir de uma legenda em HTML (tira as tags, desfaz os escapes)
export function htmlParaTexto(html) {
  return String(html ?? '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

const espera = ms => new Promise(ok => setTimeout(ok, ms));
const repete = status => status === 408 || status === 425 || status === 429 || status >= 500;

// cabeçalhos de todo POST: Content-Type, X-BH-Secret e (16/12) Authorization: Bearer <segredo>; sem segredo, vai sem o Authorization
export function cabecalhos(secret) {
  const s = String(secret ?? '').trim();
  return { 'Content-Type': 'application/json', 'X-BH-Secret': s, ...(s ? { Authorization: `Bearer ${s}` } : {}) };
}
// um POST com as novas tentativas. Devolve { ok, status, tentativas, erro }. Não lança exceção.
export async function postWebhook({ url, secret, body, fetchFn = fetch, sleep = espera, timeoutMs = WH.timeoutMs, waits = WH.waits }) {
  const corpo = typeof body === 'string' ? body : JSON.stringify(body);
  let last = { ok: false, status: 0, tentativas: 0, erro: '' };
  for (let i = 0; i <= waits.length; i++) {
    if (i) await sleep(waits[i - 1]);
    const ac = new AbortController(), tm = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetchFn(url, { method: 'POST', headers: cabecalhos(secret), body: corpo, signal: ac.signal });
      await r.text?.().catch(() => '');
      last = { ok: r.ok, status: r.status, tentativas: i + 1, erro: r.ok ? '' : `HTTP ${r.status}` };
      if (r.ok || !repete(r.status)) return last; // 2xx: pronto; 4xx (menos 408/425/429): repetir não adianta
    } catch (e) {
      last = { ok: false, status: 0, tentativas: i + 1, erro: ac.signal.aborted ? `timeout de ${timeoutMs / 1000} s` : String(e?.message ?? e).slice(0, 200) };
    } finally { clearTimeout(tm); }
  }
  return last;
}

// ids já enviados, na bot_config: "whk:<id>" = "env:<hora>" (enviando) ou "ok:<hora>" (enviado).
// rest(path, init) = chamada ao PostgREST com a chave de serviço; devolve o JSON (ou null) e lança erro se falhar.
export function armazemBotConfig(rest, { staleMs = WH.staleMs, keepDias = WH.keepDias, prefixo = WH.prefixo } = {}) {
  const k = id => encodeURIComponent(prefixo + id);
  return {
    // true = este envio é meu; false = já foi enviado (ou outro envio do mesmo id está em andamento)
    async claim(id) {
      const now = new Date().toISOString(), tok = `env:${now}:${Math.random().toString(36).slice(2, 10)}`;
      const ler = async () => ((await rest(`bot_config?key=eq.${k(id)}&select=value,updated_at`)) ?? [])[0];
      // grava "enviando" só se a chave não existe; quem ler o próprio token de volta é o dono do envio
      await rest('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates' },
        body: JSON.stringify({ key: prefixo + id, value: tok, updated_at: now }) });
      const cur = await ler();
      if (!cur) return true; // não ficou gravado: envia mesmo assim (melhor que perder a análise)
      if (cur.value === tok) return true;
      if (String(cur.value).startsWith('ok')) return false;
      if (Date.now() - Date.parse(cur.updated_at) < staleMs) return false; // outro envio em andamento
      // envio que morreu no meio (função encerrada): assume, só se ninguém mexeu
      await rest(`bot_config?key=eq.${k(id)}&value=eq.${encodeURIComponent(cur.value)}`, { method: 'PATCH', body: JSON.stringify({ value: tok, updated_at: now }) });
      return (await ler())?.value === tok;
    },
    done: id => { const now = new Date().toISOString(); return rest(`bot_config?key=eq.${k(id)}`, { method: 'PATCH', body: JSON.stringify({ value: 'ok:' + now, updated_at: now }) }); },
    release: id => rest(`bot_config?key=eq.${k(id)}`, { method: 'DELETE' }),
    jaEnviado: async id => String((await rest(`bot_config?key=eq.${k(id)}&select=value`) ?? [])[0]?.value ?? '').startsWith('ok'),
    // apaga os registros com mais de keepDias
    limpar: () => rest(`bot_config?key=like.${encodeURIComponent(prefixo)}*&updated_at=lt.${new Date(Date.now() - keepDias * 864e5).toISOString()}`, { method: 'DELETE' }),
  };
}

// config(): { url, secret }; store: armazemBotConfig(...) ou null (sem controle de repetição);
// waitUntil(p): mantém a função viva até p terminar (EdgeRuntime.waitUntil no Supabase)
export function criarEnvio({ config, store = null, fetchFn = fetch, sleep = espera, log = console, waitUntil = null }) {
  async function enviar(body) {
    let url = '', secret = '';
    try { ({ url = '', secret = '' } = (await config()) ?? {}); } catch (e) { log.error?.('webhook: config falhou', String(e)); return { ok: false, erro: 'config' }; }
    url = String(url).trim();
    if (!url) return { ok: true, pulado: 'sem BH_WEBHOOK_URL' };
    if (!/^https:\/\//i.test(url)) { log.error?.('webhook: BH_WEBHOOK_URL precisa começar com https://'); return { ok: false, erro: 'BH_WEBHOOK_URL sem https' }; }
    const id = String(body?.id ?? '');
    if (!id) { log.error?.('webhook: análise sem id'); return { ok: false, erro: 'sem id' }; }
    let meu = true;
    if (store) {
      try { meu = await store.claim(id); } catch (e) { log.error?.('webhook: controle de repetição indisponível, envio assim mesmo', String(e).slice(0, 160)); meu = true; }
      if (!meu) return { ok: true, pulado: 'já enviado' };
    }
    const r = await postWebhook({ url, secret, body, fetchFn, sleep });
    if (store) {
      if (r.ok) {
        await Promise.resolve().then(() => store.done(id)).catch(e => log.error?.('webhook: não gravei o id enviado', id, String(e).slice(0, 160)));
        if (store.limpar && Math.random() < .02) await Promise.resolve().then(() => store.limpar()).catch(() => null); // de vez em quando, apaga os registros velhos
      }
      else await Promise.resolve().then(() => store.release(id)).catch(() => null);
    }
    if (!r.ok) log.error?.(`webhook falhou: ${id} · ${r.erro} · ${r.tentativas} tentativa(s)`);
    return r;
  }
  // segundo plano: devolve na hora; nunca lança exceção para quem chamou
  function fundo(body) {
    let p;
    try { p = enviar(body).catch(e => { log.error?.('webhook: erro', String(e)); return { ok: false, erro: String(e) }; }); }
    catch (e) { log.error?.('webhook: erro', String(e)); return Promise.resolve({ ok: false }); }
    try { waitUntil?.(p); } catch { /* sem waitUntil: a promessa segue sozinha */ }
    return p;
  }
  return { enviar, fundo };
}

// ---------- listas do dia (16/12): uma vez por dia por categoria; no máximo uma atualização ----------
// mudou muito = 1/3 ou mais das entradas enviadas saíram da lista (lesão, escalação, linha sumiu) ou saiu alguma das 3 primeiras
export function mudouMuito(antes, agora) {
  if (!antes?.length) return false;
  const n = new Set(agora), saiu = antes.filter(id => !n.has(id));
  return saiu.length / antes.length >= 1 / 3 || antes.slice(0, 3).some(id => !n.has(id));
}
// ---------- partes (16/12): o destino corta corpo grande; cada POST leva no máximo 3 entradas (bingo: 1) e fica abaixo de 3 KB ----------
export const PARTES = { maxBytes: 3000, porParte: 3, pausaMs: 2000 };
export const bytes = o => new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)).length;
export const corta = (s, n) => s == null ? s : (s = String(s), s.length <= n ? s : s.slice(0, Math.max(0, n - 1)).trimEnd() + '…');
// encolhe uma entrada (e as pernas, nos bingos) quando nem sozinha ela cabe no limite
const NIVEIS = [{ resumo: 180, sequencia: 110, status: 110 }, { resumo: 120, sequencia: 80, status: 70 }, { resumo: 80, sequencia: 60, status: 40 }, { resumo: 0, sequencia: 40, status: 0 }];
export function compactar(e, nivel) {
  const L = NIVEIS[Math.min(nivel, NIVEIS.length - 1)], o = { ...e };
  for (const k of ['resumo', 'sequencia', 'status']) if (o[k] != null) { if (L[k]) o[k] = corta(o[k], L[k]); else delete o[k]; }
  if (Array.isArray(o.pernas)) o.pernas = o.pernas.map(p => compactar(p, nivel));
  return o;
}
// cabecalho = campos de sempre (tipo, categoria, gerado_em, esporte, data, atualizacao, teste…); listaId = id da lista
export function partesDaLista({ cabecalho, listaId, entradas, porParte = PARTES.porParte, maxBytes = PARTES.maxBytes }) {
  const corpo = (es, n, t) => ({ ...cabecalho, id: `${listaId}-p${n}`, lista_id: listaId, parte: n, total_partes: t, total: entradas.length, entradas: es });
  const cabe = es => bytes(corpo(es, 99, 99)) < maxBytes;
  const grupos = [];
  for (let i = 0; i < entradas.length; i += porParte) {
    const g = entradas.slice(i, i + porParte);
    if (cabe(g)) { grupos.push(g); continue; }
    for (const e of g) { // não coube junto: uma por parte, encolhendo a que nem sozinha cabe
      let x = e, n = 0;
      while (!cabe([x]) && n < NIVEIS.length) x = compactar(e, n++);
      grupos.push([x]);
    }
  }
  return grupos.map((g, i) => corpo(g, i + 1, grupos.length));
}

// envio = criarEnvio(...); rest = PostgREST (bot_config); base = id da lista do dia (ex.: top-nba_matchups-2026-12-16);
// partes(atualizacao) = os corpos, na ordem; ids = ids das entradas na ordem; inicio = ms do 1º jogo da lista.
// As partes saem uma a uma, com pausa entre elas; parte que falha vai para o log e as outras seguem.
// A foto do que foi enviado fica em bot_config "whk:snap:<base>" (apagada com os registros velhos).
export async function enviarLista({ envio, rest, base, partes, ids, inicio, now = Date.now(), margemMin = 15, prefixo = WH.prefixo,
  pausaMs = PARTES.pausaMs, sleep = ms => new Promise(ok => setTimeout(ok, ms)), log = console }) {
  if (!ids?.length) return { pulado: 'lista vazia' };
  const key = `${prefixo}snap:${base}`, k = encodeURIComponent(key);
  let snap = null;
  try { const v = ((await rest(`bot_config?key=eq.${k}&select=value`)) ?? [])[0]?.value; snap = v ? JSON.parse(v) : null; } catch { snap = null; }
  const gravar = o => rest('bot_config?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' },
    body: JSON.stringify({ key, value: JSON.stringify(o), updated_at: new Date(now).toISOString() }) }).catch(() => null);
  const saiu = r => r.ok && (!r.pulado || r.pulado === 'já enviado'); // sem URL não conta como enviado
  const mandar = async atualizacao => {
    const ps = partes(atualizacao), res = [];
    for (let i = 0; i < ps.length; i++) {
      if (i) await sleep(pausaMs);
      const r = await envio.enviar(ps[i]);
      if (!r.ok) log.error?.(`webhook: parte ${ps[i].parte}/${ps[i].total_partes} de ${ps[i].lista_id} falhou (${r.erro ?? '?'}); sigo com as outras`);
      res.push(r);
      if (r.pulado === 'sem BH_WEBHOOK_URL') break;
    }
    return { ok: res.some(saiu), partes: ps.length, enviadas: res.filter(saiu).length, falhas: res.filter(r => !r.ok).length, pulado: res.every(r => r.pulado === 'sem BH_WEBHOOK_URL') ? 'sem BH_WEBHOOK_URL' : undefined };
  };
  if (!snap) {
    const r = await mandar(false);
    if (r.ok) await gravar({ ids, at: new Date(now).toISOString(), v2: false });
    return { ...r, fase: 'primeira' };
  }
  if (snap.v2) return { pulado: 'já enviada e atualizada hoje' };
  if (!(now < inicio - margemMin * 6e4)) return { pulado: 'primeiro jogo perto ou começou' };
  if (!mudouMuito(snap.ids, ids)) return { pulado: 'sem mudança grande' };
  const r = await mandar(true);
  if (r.ok) await gravar({ ...snap, v2: true, ids2: ids, at2: new Date(now).toISOString() });
  return { ...r, fase: 'atualizacao' };
}
