// Gabarito do canal · mercados de time da NBA (21/12): vencedor, handicap, total de pontos e 1º tempo, simples ou múltipla.
// Cada time joga no máximo uma vez por dia: basta achar o time da seleção e o dia do bilhete. Placar por quarto da ESPN
// (basketball/nba/scoreboard). Só vira green quando todas as seleções foram lidas; na dúvida fica pendente.
import { nrm } from './gabarito.js';

const N = { ATL: ['hawks'], BOS: ['celtics'], BKN: ['nets'], CHA: ['hornets'], CHI: ['bulls'], CLE: ['cavaliers'], DAL: ['mavericks'], DEN: ['nuggets'], DET: ['pistons'], GSW: ['warriors', 'golden state'], HOU: ['rockets'], IND: ['pacers'], LAC: ['clippers'], LAL: ['lakers'],
  MEM: ['grizzlies'], MIA: ['miami heat', 'heat'], MIL: ['bucks'], MIN: ['timberw', 'minnesota'], NOP: ['pelicans'], NYK: ['knicks'], OKC: ['thunder', 'oklahoma'], ORL: ['orlando magic', 'magic'], PHI: ['76ers'], PHX: ['suns', 'phoenix sun'], POR: ['trail blazers', 'portland'], SAC: ['kings'], SAS: ['spurs', 'san antonio'], TOR: ['raptors'], UTA: ['jazz'], WAS: ['wizards'] };
const ESPN = { WSH: 'WAS', GS: 'GSW', NO: 'NOP', NY: 'NYK', SA: 'SAS', UTAH: 'UTA', UTH: 'UTA', PHO: 'PHX' };
const sq = s => nrm(s).replace(/[^a-z0-9]/g, '');
export const timesEm = l => { const q = sq(l); return Object.keys(N).filter(k => N[k].some(a => q.includes(a.replace(/ /g, '')))); };
const DATE = /(\d{1,2})\/(\d{1,2})\D{0,6}?(\d{1,2}):(\d{2})/;
/* dia da rodada (horário do leste) a partir de "21/12 « 00:00" em Brasília */
export function diaNBA(line, ref) {
  const m = DATE.exec(String(line)); if (!m || +m[1] > 31 || +m[2] > 12) return null;
  const y = +ref.slice(0, 4) + (+m[2] === 1 && ref.slice(5, 7) === '12' ? 1 : 0);
  return new Date(Date.UTC(y, +m[2] - 1, +m[1], +m[3]) - 6 * 36e5).toISOString().slice(0, 10); // madrugada conta no dia anterior
}
export const diasNBA = (text, ref) => [...new Set([ref, ...String(text ?? '').split(/\n+/).filter(l => !/\bid\b/i.test(l)).map(l => diaNBA(l, ref)).filter(d => d && Math.abs(Date.parse(d) - Date.parse(ref)) <= 4 * 864e5)])];
/* placar da ESPN → { 'AAAA-MM-DD': [{ t: [casa, fora], p: [[quartos], [quartos]], s: [total, total], fim }] } */
export function placar(events) {
  return (events ?? []).map(e => { const c = [...(e.competitions?.[0]?.competitors ?? [])].sort((a, b) => (b.homeAway === 'home') - (a.homeAway === 'home')); const st = e.status?.type ?? {};
    return { t: c.map(x => ESPN[x.team?.abbreviation] ?? x.team?.abbreviation), s: c.map(x => +x.score), p: c.map(x => (x.linescores ?? []).map(l => +(l.value ?? l.displayValue))), fim: st.state === 'post' && st.completed !== false, adiado: /POSTPONED|CANCEL/.test(st.name ?? '') }; });
}
const MK = l => { const t = nrm(l); return /mais de\s*\/|jogador|rebote|assist|ponto|3pt|arremesso|lance|duplo/.test(t) ? null : /handicap/.test(t) ? 'handicap' : /vencedor|1x2|resultado/.test(t) ? 'venc' : /^\W*(?:[12]\s*[º°o]?\s*tempo\s*-\s*)?\W*total\b/.test(t) ? 'total' : null; };
const HC = /\(\s*([+-]\s*\d+(?:[.,]\d+)?)\s*\)/, OU = /(mais|menos)\s+de\s+(\d+(?:[.,]\d+)?)/;
const LIXO = /^\W*(aposta\b|ganhos? pote|cotac|valor total|multipla|simples|criar aposta)|\bid:/;

export function gradeNBAjogo(text, dias, ref) {
  const lines = String(text ?? '').split(/\n+/).map(x => x.trim()).filter(Boolean), n = lines.map(l => nrm(l).replace(/(\d),(\d)/g, '$1.$2'));
  const mk = lines.map(MK), M = mk.map((x, i) => x ? i : -1).filter(i => i >= 0);
  if (!M.length) return null;
  const tm = lines.map(timesEm), dia = lines.map((l, i) => LIXO.test(n[i]) ? null : diaNBA(l, ref));
  const legs = M.map((m, k) => {
    // antes: até o mercado anterior ou a linha de horário; depois: até o próximo mercado
    const ini = Math.max((M[k - 1] ?? -1) + 1, m - 5), fim = Math.min(M[k + 1] ?? lines.length, m + 7);
    let a = []; for (let i = m - 1; i >= ini && dia[i] == null && !LIXO.test(n[i]); i--) a.unshift(i);
    const d = []; for (let i = m + 1; i < fim && !LIXO.test(n[i]); i++) d.push(i);
    const hor = d.find(i => dia[i] != null), quando = hor != null ? dia[hor] : ref;
    const per1 = /1\s*[º°o]?\s*tempo/.test(n[m]), base = { mercado: { handicap: 'Handicap', venc: 'Vencedor', total: 'Total de pontos' }[mk[m]] + (per1 ? ' 1º tempo' : ''), sp: 'nbajogo' }, no = why => ({ ...base, status: null, why });
    // bilhete antigo: "Time A / Time B / mercado / seleção / horário"; novo: "seleção / mercado / Time A / horário / Time B"
    const depoisSel = d.filter(i => hor == null || i < hor), txtA = a.map(i => n[i]).join(' '), txtD = depoisSel.map(i => n[i]).join(' ');
    const tA = [...new Set(a.flatMap(i => tm[i]))], tD = [...new Set(d.flatMap(i => tm[i]))];
    let time = null, hc = null, ou = null;
    if (mk[m] === 'handicap') { const inA = HC.exec(txtA), inD = HC.exec(txtD); if (!!inA === !!inD) return no('handicap não lido'); hc = parseFloat((inA ?? inD)[1].replace(/\s/g, ''));
      if (inA) { // o time da seleção é o da linha do parêntese ou da linha de cima (nome comprido quebra)
        const i = a.find(i => HC.test(n[i])) ?? a.find(i => HC.test(n[i] + ' ' + (n[i + 1] ?? ''))) ?? -1; time = [i, i - 1].map(j => tm[j] ?? []).find(x => x.length === 1)?.[0]; }
      else time = depoisSel.map(i => tm[i]).find(x => x.length === 1)?.[0]; }
    else if (mk[m] === 'venc') { const antigo = tA.length === 2 && !tD.some(t => !tA.includes(t)); time = antigo ? depoisSel.map(i => tm[i]).find(x => x.length === 1)?.[0] : tA.length === 1 && tD.includes(tA[0]) ? tA[0] : null; }
    else { const inA = OU.exec(txtA), inD = OU.exec(txtD); if (!!inA === !!inD) return no('linha não lida'); const x = inA ?? inD; ou = { side: x[1] === 'mais' ? 'o' : 'u', line: +x[2] }; if (/\b[12]\s*-?\s*total/.test(n[m].replace(/[12]\s*[º°o]?\s*tempo/, ''))) return no('total de um time'); time = (tA[0] ?? tD[0]); }
    if (!time) return no('time não lido');
    const g = (dias?.[quando] ?? []).find(x => x.t.includes(time)); if (!g) return no(dias?.[quando] ? 'jogo não encontrado' : 'sem placar do dia');
    const jogo = g.t.join(' x '); if (g.adiado) return { ...base, jogo, status: 'void', why: 'jogo adiado' }; if (!g.fim) return { ...base, jogo, status: null, why: 'jogo não terminou', espera: true };
    const s = per1 ? g.p.map(q => q[0] + q[1]) : g.s; if (!s.every(Number.isFinite)) return no('sem placar');
    const i = g.t.indexOf(time), dif = s[i] - s[1 - i], valor = s.join('-');
    if (mk[m] === 'total') { const v = s[0] + s[1]; if (!per1 && (ou.line < 170 || ou.line > 290)) return no('linha estranha para o jogo'); return { ...base, jogo, quem: 'jogo', sel: `${ou.side === 'o' ? 'mais' : 'menos'} de ${ou.line}`, valor: v, status: v === ou.line ? 'void' : (ou.side === 'o') === (v > ou.line) ? 'green' : 'red' }; }
    if (mk[m] === 'venc') return { ...base, jogo, quem: time, sel: 'vence', valor, status: dif > 0 ? 'green' : 'red' }; // 1º tempo 1x2: empate = red
    return { ...base, jogo, quem: time, sel: (hc > 0 ? '+' : '') + hc, valor, status: dif + hc > 0 ? 'green' : dif + hc < 0 ? 'red' : 'void' };
  });
  const multi = /m[uú]ltipla/i.test(text ?? ''), Nn = +(/m[uú]ltipla\s*(?:de|-)?\s*(\d{1,2})\s*sele/i.exec(text ?? '')?.[1] ?? 0) || (multi ? 99 : 1), st = legs.map(l => l.status);
  let status = st.includes('red') ? 'red' : st.includes(null) || legs.length < Nn ? null : st.every(x => x === 'void') ? 'void' : 'green';
  let why = status === null ? legs.find(l => l.status === null)?.why ?? `li ${legs.length} de ${Nn} seleções` : undefined;
  if (status === 'green' && st.includes('void')) { status = null; why = 'perna devolvida: a odd muda, confira'; }
  return { status, legs, why, espera: status === null && legs.some(l => l.espera), multi };
}
