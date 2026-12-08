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
