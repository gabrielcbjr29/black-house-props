// Bets do tipster (08/12, pedido do dono): ele manda no bot do tipster o print da bet + o link com o share code; o bot
// pergunta o canal, troca o ref de afiliado pelo do canal ("trackeia"), devolve o print no padrão do grupo e planilha.
// Regras puras (usadas pela função tipster e pelos testes).

/* acha a casa e o código no link: BR365 e 99play (shareCode; reservationCode do nosso script = "R:<código>") */
export function parseShare(text) {
  for (const raw of String(text ?? '').match(/https?:\/\/[^\s<>"]+/gi) ?? []) {
    let u; try { u = new URL(raw.replace(/[).,;]+$/, '')); } catch { continue; }
    const h = u.hostname.toLowerCase(), all = h + u.pathname.toLowerCase();
    const casa = /br365/.test(h) ? '365' : /99play|partnerzz.*\/99|\/99\b/.test(all) || /99play/.test(h) ? '99' : null;
    const sc = u.searchParams.get('shareCode') ?? u.searchParams.get('sharecode') ?? u.searchParams.get('code');
    const rc = u.searchParams.get('reservationCode');
    const code = sc ?? rc;
    if (!casa || !code || !/^[A-Za-z0-9]{4,24}$/.test(code)) continue;
    return { casa, code, rv: !sc && !!rc, host: h, url: u.toString() };
  }
  return null;
}
/* link trackeado: domínio da casa (o do link enviado, se for da própria casa), código e o ref do canal
   (99play também leva utm_source = ref, como nos links de afiliado do dono) */
export function trackLink(sh, ref, dom99 = 'https://99play.icu', dom365 = 'https://br365.io') {
  const host = sh.casa === '365' ? (/^(www\.)?br365\.[a-z]+$/.test(sh.host) ? sh.host : new URL(dom365).hostname)
    : (/^(www\.)?99play\.[a-z]+$/.test(sh.host) ? sh.host : new URL(dom99).hostname);
  const p = new URLSearchParams(); p.set(sh.rv ? 'reservationCode' : 'shareCode', sh.code);
  if (ref) { p.set('ref', ref); if (sh.casa === '99') p.set('utm_source', ref); }
  return `https://${host}/sports?${p}`;
}
// ---------- casas extras (10/12, pedido do dono: "adicionar uma nova casa e um novo link de afiliado caso eu precise rodar outras") ----------
// Cada pessoa cadastra nome + site; o link da bet é reconhecido pelo domínio e recebe os parâmetros do link de afiliado do grupo.
export const CASAS_BASE = { '365': 'BR365', '99': '99play' };
/* id curto da casa (vai nos botões): só letras e números, sem acento; não pode ser só número nem repetir as fixas */
export function slugCasa(nome) {
  const s = String(nome ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 16);
  return s && !/^\d+$/.test(s) && !CASAS_BASE[s] ? s : null;
}
/* domínio de um site ou link colado ('https://www.betano.bet.br/x' → 'betano.bet.br') */
export function domCasa(text) {
  const m = /(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})(?=[/:?#\s]|$)/i.exec(String(text ?? '').trim());
  return m ? m[1].toLowerCase().replace(/^www\./, '') : null;
}
const GENERICO = new Set(['www', 'm', 'mobile', 'sport', 'sports', 'br', 'app', 'esporte', 'esportes', 'bet', 'go', 'link', 'com', 'net']);
/* nome-base do domínio (troca de TLD não quebra: betano.com e betano.bet.br) */
export const baseDom = dom => String(dom ?? '').split('.').find(p => p.length >= 3 && !GENERICO.has(p)) ?? null;
export function casaDoHost(host, casas) {
  const h = String(host ?? '').toLowerCase().replace(/^www\./, ''), labels = h.split('.');
  return (casas ?? []).find(c => c.dom && (h === c.dom || h.endsWith('.' + c.dom) || (baseDom(c.dom) && labels.includes(baseDom(c.dom))))) ?? null;
}
/* link da bet: primeiro as casas fixas (share code); depois as casas da pessoa, pelo domínio (código é opcional) */
export function parseShareX(text, casas = []) {
  const b = parseShare(text); if (b) return b;
  for (const raw of String(text ?? '').match(/https?:\/\/[^\s<>"]+/gi) ?? []) {
    let u; try { u = new URL(raw.replace(/[).,;]+$/, '')); } catch { continue; }
    const c = casaDoHost(u.hostname, casas); if (!c) continue;
    const code = ['shareCode', 'sharecode', 'bookingCode', 'bookingcode', 'betslip', 'code', 'reservationCode'].map(k => u.searchParams.get(k)).find(v => v && /^[A-Za-z0-9_-]{3,40}$/.test(v)) ?? null;
    return { casa: c.id, code, host: u.hostname.toLowerCase(), url: u.toString(), gen: true };
  }
  return null;
}
const NAO_COPIA = /^(open|register|lang|locale|redirect|redirect_?url|url|return_?url|next|page|path|sharecode|reservationcode|bookingcode|betslip)$/i;
const REF_LIKE = /^(ref|refcode|ref_?id|btag|aff|affid|aff_?id|affiliate|affiliate_?id|pid|clickid|cid|promo|promocode|invite|utm_[a-z]+)$/i;
/* link trackeado das casas extras: o link da bet com os parâmetros do link de afiliado do grupo
   (só o código, sem link: vira ref=<código>). Parâmetro que já está no link da bet só é trocado se for de afiliado. */
export function trackGen(sh, aff) {
  const u = new URL(sh.url), a = String(aff ?? '').trim();
  if (!a) return u.toString();
  if (!/^https?:\/\//i.test(a)) { u.searchParams.set('ref', a); return u.toString(); }
  let au; try { au = new URL(a); } catch { return u.toString(); }
  for (const [k, v] of au.searchParams) { if (NAO_COPIA.test(k) || (u.searchParams.has(k) && !REF_LIKE.test(k))) continue; u.searchParams.set(k, v); }
  return u.toString();
}
/* o link de afiliado tem algum parâmetro para levar ao link da bet? (link encurtado não tem) */
export function affTemParam(a) {
  const t = String(a ?? '').trim(); if (!t) return false; if (!/^https?:\/\//i.test(t)) return true;
  try { return [...new URL(t).searchParams.keys()].some(k => !NAO_COPIA.test(k)); } catch { return false; }
}
/* ref para mostrar (link longo vira "param=valor") */
export function refCurto(a) {
  const t = String(a ?? '').trim(); if (!/^https?:\/\//i.test(t)) return t || null;
  try { const u = new URL(t), ks = [...u.searchParams].filter(([k]) => !NAO_COPIA.test(k)); const r = ks.find(([k]) => REF_LIKE.test(k)) ?? ks[0];
    return r ? `${r[0]}=${r[1]}` : u.hostname; } catch { return t.slice(0, 40); }
}
/* ref de afiliado num link colado pelo dono (ex.: https://link.partnerzz.app/99?open=register&ref=sxzd6) */
export function refDoLink(text) {
  const m = /[?&]ref=([A-Za-z0-9_-]{3,30})/.exec(String(text ?? '')); if (m) return m[1];
  const t = String(text ?? '').trim(); return /^[A-Za-z0-9_-]{3,30}$/.test(t) ? t : null;
}

const money = s => { const t = String(s).replace(/\s/g, ''); return +(/,\d{1,2}$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '')); };
const r2 = x => Math.round(x * 100) / 100;
/* odd da bet lida do print (OCR): odd total escrita > retorno ÷ aposta > a única odd do print; senão null.
   Várias leituras do mesmo print (versões da imagem): fica o valor que mais aparece. */
export function oddDoPrint(texts) {
  const votos = new Map();
  for (const t0 of [].concat(texts ?? [])) {
    const t = String(t0 ?? '').replace(/[|]/g, ' ');
    let odd = null;
    const tot = /(odds?\s*(totais|total)|cota[çc](?:[aã]o|oes|ões)\s*total|odd\s*final)\D{0,14}(\d{1,4}[.,]\d{2})/i.exec(t);
    if (tot) odd = money(tot[3]);
    if (!odd) {
      const ap = /aposta\D{0,12}?(\d{1,6}(?:[.,]\d{1,2})?)\b/i.exec(t), ret = /retornos?\s*(potenciai?s|poss[ií]ve(l|is))?\D{0,12}?(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:[.,]\d{2})?)/i.exec(t);
      if (ap && ret) { const a = money(ap[1]), r = money(ret[3]); if (a > 0 && r > a && r / a < 10000) odd = r2(r / a); }
    }
    if (!odd) {
      const c = [...t.matchAll(/(?<![\d$.,])(\d{1,3}[.,]\d{2})(?![.,]?\d)/g)].filter(m => !/R\$\s*$/.test(t.slice(Math.max(0, m.index - 4), m.index))).map(m => money(m[1])).filter(x => x >= 1.01 && x <= 500);
      const u = [...new Set(c)]; if (u.length === 1) odd = u[0];
    }
    if (odd >= 1.01) votos.set(odd, (votos.get(odd) ?? 0) + 1);
  }
  return [...votos.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
}
/* odd escrita pelo dono na legenda (@1,74 / odd 1.74) */
export function oddDaLegenda(text) { const m = /(?:@|\bodds?\s*:?\s*)(\d{1,4}[.,]\d{1,2})/i.exec(String(text ?? '')); return m ? money(m[1]) : null; }

/* gabarito automático (08/12): as pernas lidas no print só valem se baterem com a odd da bet
   (1 perna: odd dela ≈ odd da bet; várias: produto das odds ≈ odd total). Leitura pela metade nunca corrige sozinha. */
export function legsConferem(legs, odd) {
  if (!legs?.length) return false;
  const os = legs.map(l => +l.odd).filter(x => x > 1);
  if (legs.length === 1) return !(os[0] && +odd > 1 && Math.abs(os[0] / odd - 1) > 0.03);
  if (os.length !== legs.length || !(+odd > 1)) return false;
  return Math.abs(os.reduce((a, b) => a * b, 1) / odd - 1) <= 0.05;
}

/* tipo pela odd: até 5 = simples (1u); acima de 5 = bingo (0,1u). Super odd o dono marca no bot (1u, conta como bônus). */
export const TIPOS = { man: { nome: 'Simples', kind: 'simples', u: 1 }, manb: { nome: 'Bingo', kind: 'multipla', u: 0.1 }, super: { nome: 'Super odd', kind: 'simples', u: 1 } };
export const tipoDe = odd => (+odd > 5 ? 'manb' : 'man');
export const MAN = new Set(Object.keys(TIPOS));
export function lucro(status, odd, u) { return status === 'green' ? (+odd > 1 ? r2(u * (+odd - 1)) : 0) : status === 'red' ? -u : 0; }
