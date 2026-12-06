// Defesa por zona de arremesso (05/12, ideia do PropsMadness, testada no laboratório antes de entrar):
// zonas = garrafão (pt), meia distância (md), 3 de canto (c3) e 3 acima do arco (a3), pelas coordenadas da ESPN
// (x 0–50 pés, y a partir do aro). Para cada jogador, o peso de cada zona nos arremessos dele; para cada defesa, quanto
// ela cede por jogo em cada zona contra a média da liga. "extra" = o quanto a defesa fecha (−) ou abre (+) NAS ZONAS DELE
// além do que ela cede no total. Teste (24/11–04/12, 1.254 linhas de 3PA/3PM/2PA): o terço "fechada" (extra ≤ −0,005)
// teve under com resíduo +7 pt (ruído 4,9; +8 e +4,7 nas duas metades; +6 a +7,5 nos três mercados), CLV ~0 e ROI ~+2%.
// É contexto: não decide entrada sem o "sim" do dono.
export const ZMK = { '3PA': ['c3', 'a3'], '3PM': ['c3', 'a3'], '2PA': ['pt', 'md'] };
export const zona = (x, y, p) => p === 3 ? (y <= 9 && Math.abs(x - 25) >= 20 ? 'c3' : 'a3') : (Math.abs(x - 25) <= 8 && y <= 14 ? 'pt' : 'md');
export const ZNOME = { pt: 'garrafão', md: 'meia distância', c3: '3 de canto', a3: '3 acima do arco' };
const Z4 = ['pt', 'md', 'c3', 'a3'];
// times = conteúdo de public/data/jogador/<TIME>.json → { at, lg: {zona: por time-jogo}, def: {TIME: {g, pt, md, c3, a3}}, pl: {pid: {pt, md, c3, a3}} }
export function buildZonas(times, at = new Date().toISOString()) {
  const def = {}, pl = {}, jogos = new Set(), lgN = { pt: 0, md: 0, c3: 0, a3: 0 };
  for (const t of times) for (const s of t.sh ?? []) {
    const g = t.jogos?.[s[0]]; if (!g || s[5] == null || s[6] == null) continue;
    const z = zona(s[5], s[6], s[4]), opp = g[2], pid = String(s[1]);
    const d = (def[opp] ??= { g: new Set(), pt: 0, md: 0, c3: 0, a3: 0 }); d.g.add(g[0]); d[z]++;
    (pl[pid] ??= { pt: 0, md: 0, c3: 0, a3: 0 })[z]++;
    lgN[z]++; jogos.add(g[0] + '|' + t.t);
  }
  const lg = Object.fromEntries(Z4.map(z => [z, +(lgN[z] / Math.max(1, jogos.size)).toFixed(3)]));
  for (const k of Object.keys(def)) { const d = def[k]; def[k] = { g: d.g.size, ...Object.fromEntries(Z4.map(z => [z, d[z]])) }; }
  return { at, lg, def, pl };
}
// mk 3PA/3PM/2PA → { tag: 'fechada' | 'neutra' | 'aberta', zm (cede nas zonas dele ÷ média), extra, top (zona principal dele), n }
export function zonaMatch(Z, pid, opp, mk) {
  const zs = ZMK[mk]; if (!Z || !zs || !opp) return null;
  const p = Z.pl?.[String(pid)], d = Z.def?.[opp]; if (!p || !d || d.g < 5) return null;
  const n = zs.reduce((s, z) => s + p[z], 0); if (n < 15) return null;
  const al = z => d[z] / d.g / Z.lg[z];
  const zm = zs.reduce((s, z) => s + p[z] / n * al(z), 0);
  const tot = zs.reduce((s, z) => s + d[z] / d.g, 0) / zs.reduce((s, z) => s + Z.lg[z], 0);
  const extra = zm - tot, top = zs.reduce((a, b) => p[a] >= p[b] ? a : b);
  return { tag: extra <= -0.005 ? 'fechada' : extra >= 0.004 ? 'aberta' : 'neutra', zm: Math.round(zm * 1000) / 1000, extra: Math.round(extra * 1000) / 1000, top, sh: Math.round(p[top] / n * 100), n };
}
// texto curto para os bots (lado u = under, o = over)
export function zonaTxt(m, lado = 'u') {
  if (!m) return '';
  const pct = Math.round((m.zm - 1) * 100), lb = m.tag === 'fechada' ? (lado === 'u' ? 'ajuda o under' : 'contra o over') : m.tag === 'aberta' ? (lado === 'u' ? 'contra o under' : 'ajuda o over') : 'neutro';
  return `🎯 Zonas: ${m.sh}% dos arremessos dele de ${ZNOME[m.top]}; a defesa cede ${pct >= 0 ? '+' : ''}${pct}% nessas zonas · <b>${m.tag}</b> (${lb})`;
}
