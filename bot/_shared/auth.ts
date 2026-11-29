// Chaves das funções (29/11, revisão de segurança). Usado por canal, estrategias, c99-ingest e telegram.
//  • safeEq: compara segredos em tempo constante (não vaza, pelo tempo de resposta, quantos caracteres bateram).
//  • autorizado: o pedido escolhe a ação pelo parâmetro (?run=1, ?record=1…) e manda a chave no cabeçalho x-bh-key,
//    que não fica gravado no log do endereço. O formato antigo (?run=<segredo>) continua valendo.
//  • oidcOk: token OIDC de uma rodada do GitHub Actions deste repositório no main (assinado pelo GitHub; não precisa
//    de secret guardado no GitHub). Confere assinatura RS256, emissor, público (aud), repositório, branch e validade.
const enc = new TextEncoder();
export function safeEq(a?: string | null, b?: string | null) {
  if (!a || !b) return false;
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}
export function chaveDoPedido(req: Request) { return req.headers.get('x-bh-key'); }
export function autorizado(req: Request, u: URL, nome: string, segredo?: string | null) {
  if (!segredo || !u.searchParams.has(nome)) return false;
  return safeEq(chaveDoPedido(req), segredo) || safeEq(u.searchParams.get(nome), segredo);
}

const OIDC_ISS = 'https://token.actions.githubusercontent.com', OIDC_REPO = 'gabrielcbjr29/black-house-props';
let JWKS: { at: number; keys: any[] } | null = null;
const b64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), c => c.charCodeAt(0));
export async function oidcOk(jwt: string | null | undefined, aud: string) {
  try {
    if (!jwt) return false;
    const [h64, p64, s64] = jwt.split('.'); if (!s64) return false;
    const hd = JSON.parse(new TextDecoder().decode(b64u(h64))), pl = JSON.parse(new TextDecoder().decode(b64u(p64)));
    const now = Date.now() / 1000;
    if (hd.alg !== 'RS256' || pl.iss !== OIDC_ISS || pl.repository !== OIDC_REPO || pl.ref !== 'refs/heads/main' || !(pl.exp > now) || (pl.nbf && pl.nbf > now + 60)) return false;
    if (!(Array.isArray(pl.aud) ? pl.aud.includes(aud) : pl.aud === aud)) return false;
    if (!JWKS || Date.now() - JWKS.at > 36e5 || !JWKS.keys.some(k => k.kid === hd.kid)) JWKS = { at: Date.now(), keys: (await fetch(OIDC_ISS + '/.well-known/jwks').then(r => r.json())).keys ?? [] };
    const jwk = JWKS.keys.find(k => k.kid === hd.kid); if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64u(s64), enc.encode(h64 + '.' + p64));
  } catch { return false; }
}
export const bearer = (req: Request) => (req.headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/i)?.[1] ?? null;
