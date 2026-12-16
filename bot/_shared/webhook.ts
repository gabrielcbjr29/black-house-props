// Webhook externo das análises (15/12): liga o webhook-core.js ao Supabase.
// Config: variáveis de ambiente BH_WEBHOOK_URL e BH_WEBHOOK_SECRET (secrets das funções no Supabase);
// sem elas, vale a bot_config com as mesmas chaves. URL vazia = não envia nada.
import { criarEnvio, armazemBotConfig, enviarLista as enviarListaCore } from './webhook-core.js';
import { postWebhook } from './webhook-core.js';
export { isoBR, linhaTxt, seqTxt, htmlParaTexto, postWebhook } from './webhook-core.js';

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

async function rest(path: string, init: RequestInit = {}) {
  const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) throw new Error('sem SUPABASE_URL/SERVICE_ROLE_KEY');
  const r = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error('banco ' + r.status + ' ' + (await r.text()).slice(0, 120));
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
async function val(k: string) {
  const e = Deno.env.get(k);
  if (e != null && e !== '') return e;
  return ((await rest(`bot_config?key=eq.${k}&select=value`).catch(() => null)) ?? [])[0]?.value ?? '';
}
export const webhookConfig = async () => ({ url: await val('BH_WEBHOOK_URL'), secret: await val('BH_WEBHOOK_SECRET') });
export const webhookStore = armazemBotConfig(rest);
export const webhook = criarEnvio({
  config: webhookConfig,
  store: webhookStore,
  waitUntil: (p: Promise<unknown>) => { try { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(p); } catch { /* segue sem */ } },
});
// teste do dono (/webhookteste): manda uma análise de exemplo sem o controle de repetição e devolve o resultado
export async function testeWebhook(body: unknown) {
  const { url, secret } = await webhookConfig();
  if (!String(url).trim()) return { ok: false, tentativas: 0, erro: 'BH_WEBHOOK_URL vazia (nada foi enviado)' };
  if (!/^https:\/\//i.test(String(url).trim())) return { ok: false, tentativas: 0, erro: 'BH_WEBHOOK_URL precisa começar com https://' };
  return postWebhook({ url: String(url).trim(), secret, body });
}
export const emSegundoPlano = (p: Promise<unknown>) => { try { if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(p); } catch { /* segue sem */ } };
// lista do dia (16/12): manda uma vez, em partes; reenvia uma vez com atualizacao: true se mudar muito antes do 1º jogo
export const enviarLista = (o: { base: string; partes: (atualizacao: boolean) => any[]; ids: string[]; inicio: number }) =>
  enviarListaCore({ envio: webhook, rest, ...o });
