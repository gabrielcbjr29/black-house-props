// Gabarito do canal · futebol, leitor por seleção (21/12). O leitor antigo (futebol.js) pegava UM mercado por jogo e usava
// sempre o número da partida inteira: "1º tempo - total de escanteios, mais de 4,5" saía corrigido com os escanteios do
// jogo todo. Aqui cada seleção é lida com mercado, período (1º tempo, até 15:00, 0:00 a 4:59), time (1/2 ou nome) e linha,
// e só vira green quando TODAS as seleções do bilhete foram lidas e conferidas; na dúvida fica pendente, nunca chuta.
// Fonte: ESPN (placar por tempo em header.linescores; escanteios e chutes com minuto e jogador em commentary).

export const nrm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/(\d),(\d)/g, '$1.$2');
const word = s => nrm(s).replace(/[^a-z0-9.+\-():/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const semTraco = s => nrm(s).replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/đ|ð/g, 'd');
const plain = s => semTraco(s).replace(/[^a-z0-9]+/g, ' ').trim();
const squeeze = s => plain(s).replace(/ /g, '');

/* nomes dos times: ESPN + como a 99play/BR365 escreve em português (e leituras tortas comuns) */
const PT = {
  'athletic club': ['atletico de bilbao', 'athletic bilbao'], 'bayern munich': ['bayern de munique', 'bayern'], 'paris saint germain': ['psg', 'psc'],
  'red star belgrade': ['estrela vermelha'], internazionale: ['inter', 'inter de milao'], 'atletico madrid': ['atletico de madrid'], 'fc cologne': ['colonia', 'cologne'],
  lyon: ['olympique lyonnais'], marseille: ['olympique de marseille'], 'union st gilloise': ['union saint gilloise'], 'sporting cp': ['sporting'],
  'real betis': ['betis'], 'celta vigo': ['celta', 'celta de vigo'], 'deportivo la coruna': ['deportivo la coruha', 'deportivo'], napoli: ['napoles'], 'fc copenhagen': ['copenhagen'],
  'hapoel be er sheva': ['hapoel beer sheva', 'haoel beer sheva'], 'as roma': ['roma'], 'ac milan': ['milan'], mainz: ['mainz 05'],
  'tottenham hotspur': ['tottenham'], 'psv eindhoven': ['psv'], 'slavia prague': ['slavia praga'], 'sparta prague': ['sparta praga'], 'lask linz': ['lask'], 'fk bodo glimt': ['bodo glimt', 'bod glimt', 'bodg glimt'], 'bodo glimt': ['bod glimt', 'bodg glimt'],
  'nk celje': ['celje'], 'manchester united': ['manchester united'], 'manchester city': ['manchester city'],
};
const FORA = /\b(fc|cf|afc|sc|ac|cd|club|clube|de|futbol|football|the)\b/g;
export function aliasesOf(team) {
  const out = new Set();
  for (const v of [team?.displayName, team?.shortDisplayName, team?.name, team?.location]) {
    const w = plain(v); if (!w) continue;
    if (w.length >= 4) out.add(w);
    const sem = w.replace(FORA, ' ').replace(/\s+/g, ' ').trim(); if (sem.length >= 4) out.add(sem);
    for (const a of PT[w] ?? []) out.add(a);
  }
  return [...out].sort((a, b) => b.length - a.length);
}
const teamsOf = ev => (ev?.competitions?.[0]?.competitors ?? []).map(c => ({ home: c.homeAway === 'home', id: String(c.team?.id ?? ''), score: +c.score, name: String(c.team?.displayName ?? '').trim(), al: aliasesOf(c.team) }));
/* o nome aparece na linha? palavra inteira; ou colado pelo OCR ("RealMadrid") quando tem 6+ letras */
function hitLen(line, T) {
  const p = ' ' + plain(line) + ' ', q = squeeze(line); let best = 0;
  for (const a of T.al) { if (p.includes(' ' + a + ' ') || (a.length >= 6 && q.includes(a.replace(/ /g, '')))) best = Math.max(best, a.length); }
  return best;
}
const DATE = /(\d{1,2})\/(\d{1,2})\D{0,6}?(\d{1,2}):(\d{2})/;
/* "19/12 « 16:45" (Brasília) → UTC */
function whenOf(line, ref) {
  const m = DATE.exec(String(line).replace(/\/\d{2}\b(?=\D+\d{1,2}:)/, x => /\d{1,2}\/\d{1,2}\/\d{2}/.test(line) ? '' : x)); if (!m || +m[1] > 31 || +m[2] > 12 || +m[3] > 23) return null;
  const y = +ref.slice(0, 4) + (+m[2] === 1 && ref.slice(5, 7) === '12' ? 1 : 0);
  return Date.UTC(y, +m[2] - 1, +m[1], +m[3] + 3, +m[4]);
}
/* dias citados no bilhete (AAAA-MM-DD em UTC), para saber quais placares buscar */
export function datesIn(text, ref) {
  const out = new Set(); for (const l of String(text ?? '').split(/\n+/)) { if (/\bid\b/i.test(l)) continue; const w = whenOf(l, ref); if (w) out.add(new Date(w).toISOString().slice(0, 10)); }
  return [...out];
}

const OU = /\b(mais|menos)\s+de\s+(\d{1,3}(?:\.\d+)?)/;
const isMktMaisMenos = l => /mais\s*\/\s*menos|mais de\s*\/\s*menos|\(mais\/menos\)/.test(l);
// linha de mercado (não de seleção)
const MKT = /ambas? (as )?equipes|ambos (os )?(times|tempos)|total|totais|escanteio|chutes?\b|finaliza|faltas|cartoes|cartao|defesas|desarmes|impedimento|assistencia|1x2|resultado|vencedor|vencer (um|o|a)|chance dupla|dupla chance|handicap|corrida aos|marcar gol|para marcar|marcador/;
const isMkt = l => /ambos os tempos mais de 0\.5|multi-gols|empate (devolve|anula)/.test(l) || MKT.test(l) && !OU.test(l.replace(/mais\s*\/\s*menos/g, '').replace(/mais de\s*\/\s*menos de/g, ''));

/* mercado, período e lado a partir do texto do mercado */
export function readMarket(txt) {
  const t = word(txt); const o = { txt: t, per: 'jogo' };
  if (/\b1\s*[o°º]?\s*tempo|primeiro tempo/.test(t)) o.per = '1t'; else if (/\b2\s*[o°º]?\s*tempo|segundo tempo/.test(t)) o.per = '2t';
  let m = /\bate\s*(\d{1,2}):(\d{2})/.exec(t); if (m) { o.per = 'min'; o.ini = 0; o.fim = +m[1] * 60 + +m[2]; }
  m = /de\s*(\d{1,2}):(\d{2})\s*a\s*(\d{1,2}):(\d{2})/.exec(t); if (m) { o.per = 'min'; o.ini = +m[1] * 60 + +m[2]; o.fim = +m[3] * 60 + +m[4] + 1; }
  if (o.per === 'jogo' && (/\bminutos?\b|\bate\b/.test(t))) { o.mk = null; return o; }
  o.mk = /multi-gols/.test(t) ? 'faixa' : /empate (devolve|anula)/.test(t) ? 'dnb' : /ambos os tempos/.test(t) ? (/marcar em ambos/.test(t) ? null : 'ambos_tempos') : /amb[oa]s?/.test(t) && /marca/.test(t) ? 'btts' : /corrida aos/.test(t) ? 'corrida' : /vencer (um|qualquer) dos tempos/.test(t) ? 'um_tempo'
    : /handicap/.test(t) ? 'handicap' : /1x2|resultado|vencedor|chance dupla|dupla chance/.test(t) ? 'result' : /desarmes/.test(t) ? null
    : /defesas/.test(t) ? 'saves' : /(chutes?|finaliza\w*)\s*(no|ao|a|em)\s*(gol|alvo)/.test(t) ? 'sog' : /chutes?|finaliza/.test(t) ? 'shots' : /escanteio/.test(t) ? 'corners'
    : /cartoes|cartao/.test(t) ? 'cards' : /faltas/.test(t) ? 'fouls' : /impedimento/.test(t) ? 'offsides' : /assistencia/.test(t) ? 'assists' : /marcar|marcador/.test(t) ? 'scorer' : /gols?\b|total/.test(t) ? 'goals' : null;
  if (o.mk === 'corrida') o.ate = +(/corrida aos (\d+)/.exec(t)?.[1] ?? 0);
  // "1 Total de faltas", "Total (mais/menos) Chutes 2", "1º tempo - 1 total de escanteios": 1 = 1º time do bilhete, 2 = 2º
  const u = t.replace(/\b[12]\s*[o°º]?\s*tempo/g, ' ').replace(/\d{1,2}:\d{2}/g, ' ').replace(/\b\d+ minutos?/g, ' ');
  m = /(?:^|[^\d.])([12])\s*-?\s*total\b/.exec(u) ?? /chutes?(?: a gol)?\s*([12])\b(?!\.)/.exec(u) ?? /(?:^|\D)([12]) para vencer/.exec(u) ?? /(?:^|\D)([12]) multi-gols/.exec(u); if (m) o.lado = +m[1];
  // mercados parecidos que NÃO são o básico: não corrige com o número errado
  if (/escanteios? 1x2|1x2 escanteio|fora da area|dentro da area|de cabeca|primeiro (gol|marcador)|ultimo (gol|marcador)|asiatic|exat[oa]/.test(t)) o.mk = null;
  if (/marcar ou dar assist/.test(t)) o.mk = 'ga';
  if (/substitut/.test(t)) o.subst = true; // "jogador e substituto": a soma dos dois não está na ESPN
  o.jogador = /\([a-z]{2,4}\)|\bjogador|goleiro|\(\)/.test(t) || ['scorer', 'assists', 'ga'].includes(o.mk);
  return o;
}

function rosterOf(sum) {
  const out = [];
  for (const r of sum?.rosters ?? []) for (const a of r.roster ?? []) {
    const n = String(a.athlete?.displayName ?? ''); if (!n) continue;
    const st = {}; for (const s of a.stats ?? []) st[s.abbreviation] = +s.value || 0;
    out.push({ name: n, key: plain(n), last: plain(n).split(' ').at(-1), played: !!(a.starter || a.subbedIn || st.APP > 0), st });
  }
  const c = new Map(); for (const p of out) c.set(p.last, (c.get(p.last) ?? 0) + 1);
  return out.map(p => ({ ...p, only: p.last.length >= 4 && c.get(p.last) === 1 }));
}
const TIPO_CHUTE = /^(shot|goal|penalty)/, NO_GOL = /^(shot-on-target|goal|penalty---scored|penalty---saved)/;
function lances(sum) {
  return (sum?.commentary ?? []).map(c => { const p = c.play ?? {}; const ty = String(p.type?.type ?? '');
    return { ty, own: /own/.test(ty) || /^own goal/i.test(String(c.text ?? '')), per: +(p.period?.number ?? 0), s: +(p.clock?.value ?? c.time?.value ?? NaN), team: String(p.team?.displayName ?? '').trim(), who: plain(p.participants?.[0]?.athlete?.displayName ?? '') }; }).filter(x => x.ty);
}
const e = (l, mk) => mk === 'corners' ? l.ty === 'corner-awarded' : l.own ? false : mk === 'shots' ? TIPO_CHUTE.test(l.ty) : mk === 'sog' ? NO_GOL.test(l.ty) : false;
const STAT = { corners: 'wonCorners', shots: 'totalShots', sog: 'shotsOnTarget', fouls: 'foulsCommitted', offsides: 'offsides', saves: 'saves' };
const PST = { saves: 'SV', sog: 'SOG', shots: 'SHOT', fouls: 'FC', assists: 'A', goals: 'G', scorer: 'G', cards: 'YC' };
const NOME = { goals: 'Gols', corners: 'Escanteios', shots: 'Chutes', sog: 'Chutes no gol', fouls: 'Faltas', cards: 'Cartões', offsides: 'Impedimentos', saves: 'Defesas', btts: 'Ambas marcam', result: 'Resultado', handicap: 'Handicap', corrida: 'Corrida de escanteios', um_tempo: 'Vencer um dos tempos', ambos_tempos: 'Gol nos dois tempos', assists: 'Assistências', scorer: 'Para marcar', ga: 'Marcar ou dar assistência', faixa: 'Multi-gols', dnb: 'Empate devolve' };
const PER = { jogo: '', '1t': ' 1º tempo', '2t': ' 2º tempo', min: ' (minutos)' };
const cmp = (v, s) => v === s.line ? 'void' : (s.side === 'o' ? v > s.line : v < s.line) ? 'green' : 'red';

/* uma seleção: M = readMarket, sel = texto da seleção, ctx = { T (na ordem do bilhete), ev, sum } */
export function gradeSel(M, sel, { T, ev, sum }) {
  const s = word(sel), base = { jogo: `${T.find(x => x.home)?.name} x ${T.find(x => !x.home)?.name}`, mercado: M.mk ? NOME[M.mk] + PER[M.per] : null };
  const no = why => ({ ...base, status: null, why });
  if (!M.mk) return no('mercado não reconhecido');
  if (M.subst || /substitut/.test(s)) return no('jogador e substituto: sem dado');
  // placar por tempo
  const comp = sum?.header?.competitions?.[0]?.competitors ?? [];
  const ls = T.map(t => { const c = comp.find(c => String(c.team?.displayName ?? '').trim() === t.name || (t.id && String(c.team?.id ?? '') === t.id)); return (c?.linescores ?? []).map(x => +(x.displayValue ?? x.value)); });
  const temTempos = ls.every(l => l.length >= 2 && l.slice(0, 2).every(Number.isFinite));
  const prorr = /AET|PEN|EXTRA/.test(ev?.status?.type?.name ?? '') || ls.some(l => l.length > 2);
  if (!temTempos && (prorr || M.per === '1t' || M.per === '2t' || ['ambos_tempos', 'um_tempo'].includes(M.mk)) && ['goals', 'btts', 'result', 'handicap', 'ambos_tempos', 'um_tempo', 'faixa', 'dnb'].includes(M.mk)) return no('sem placar por tempo');
  const G = per => T.map((t, i) => per === '1t' ? ls[i][0] : per === '2t' ? ls[i][1] : temTempos ? ls[i][0] + ls[i][1] : t.score);
  const mou = [...s.replace(/mais\s*\/\s*menos/g, ' ').matchAll(new RegExp(OU, 'g'))];
  const sl = mou.length === 1 ? { side: mou[0][1] === 'mais' ? 'o' : 'u', line: +mou[0][2] } : null;
  // time da seleção/mercado: número (1/2) ou nome
  const nomeEm = x => { const h = T.map(t => hitLen(x, t)); return h[0] && !h[1] ? 0 : h[1] && !h[0] ? 1 : null; };
  const teamSel = nomeEm(sel);
  const lado = M.lado ? M.lado - 1 : nomeEm(M.txt.replace(/\([^)]*\)/g, ' '));

  if (M.per === 'min' && !['corners', 'shots', 'sog'].includes(M.mk)) return no('mercado por minuto sem dado');
  if (['btts', 'ambos_tempos', 'um_tempo'].includes(M.mk)) {
    const sim = /\bsim\b/.test(s), nao = /\bnao\b/.test(s); if (sim === nao) return no('sim/não não lido');
    let ok, valor;
    if (M.mk === 'btts') { const g = G(M.per); ok = g[0] > 0 && g[1] > 0; valor = g.join('-'); }
    else if (M.mk === 'um_tempo') { const i = lado; if (i == null) return no('time não lido'); const a = G('1t'), b = G('2t'), j = 1 - i; ok = a[i] > a[j] || b[i] > b[j]; valor = `${a.join('-')} / ${b.join('-')}`; }
    else { const a = G('1t'), b = G('2t'); if (!/mais de 0\.5/.test(M.txt)) return no('mercado não reconhecido'); ok = a[0] + a[1] > 0 && b[0] + b[1] > 0; valor = `${a.join('-')} / ${b.join('-')}`; }
    return { ...base, sel: sim ? 'sim' : 'não', valor, status: ok === sim ? 'green' : 'red' };
  }
  if (M.mk === 'faixa') {
    const g = G(M.per), v = lado != null ? g[lado] : g[0] + g[1], f = /(?:^|\s)(\d)\s*-\s*(\d)(?=\s|$)/.exec(s), mais = /\+\s*(\d)(?=\s|$)/.exec(s);
    if (!f && !mais || f && +f[1] >= +f[2]) return no('faixa de gols não lida');
    return { ...base, quem: lado != null ? T[lado].name : 'jogo', sel: f ? `${f[1]} a ${f[2]}` : `${mais[1]} ou mais`, valor: v, status: (f ? v >= +f[1] && v <= +f[2] : v >= +mais[1]) ? 'green' : 'red' };
  }
  if (M.mk === 'dnb') { if (teamSel == null) return no('seleção do resultado não lida'); const g = G(M.per), d = g[teamSel] - g[1 - teamSel]; return { ...base, sel: T[teamSel].name, valor: g.join('-'), status: d > 0 ? 'green' : d < 0 ? 'red' : 'void' }; }
  if (M.mk === 'result' || M.mk === 'handicap') {
    const g = G(M.per), draw = /\bempate\b/.test(s);
    if (M.mk === 'handicap') {
      const h = /\(\s*([+-]\s*\d+(?:\.\d+)?)\s*\)/.exec(s); if (!h || teamSel == null) return no('handicap não lido');
      const d = g[teamSel] - g[1 - teamSel] + parseFloat(h[1].replace(/\s/g, '')); if (Math.abs((d * 2) % 1) > 1e-9) return no('handicap de quarto de gol');
      return { ...base, quem: T[teamSel].name, sel: h[1], valor: g.join('-'), status: d > 0 ? 'green' : d < 0 ? 'red' : 'void' };
    }
    const dupla = /chance dupla|dupla chance/.test(M.txt);
    const os2 = T.every(t => hitLen(sel, t));
    if (dupla ? (os2 ? draw : !(draw && teamSel != null)) : os2 || (draw === (teamSel != null))) return no('seleção do resultado não lida');
    const win = g[0] === g[1] ? null : g[0] > g[1] ? 0 : 1;
    const ok = dupla ? (os2 ? win !== null : win === null || win === teamSel) : draw ? win === null : win === teamSel;
    return { ...base, sel: os2 ? 'um dos dois vence' : [teamSel != null && T[teamSel].name, draw && 'empate'].filter(Boolean).join(' ou '), valor: g.join('-'), status: ok ? 'green' : 'red' };
  }
  const L = lances(sum), comLances = (sum?.commentary?.length ?? 0) >= 30 && L.some(x => x.per === 2);
  if (M.mk === 'corrida') {
    if (!comLances || !M.ate || teamSel == null) return no(teamSel == null ? 'time não lido' : 'sem lance a lance');
    const n = [0, 0]; let first = null;
    for (const l of L) if (e(l, 'corners') && (M.per !== '1t' || l.per === 1)) { const i = T.findIndex(t => t.name === l.team); if (i >= 0 && ++n[i] === M.ate && first == null) first = i; }
    return { ...base, quem: T[teamSel].name, sel: `até ${M.ate}`, valor: n.join('-'), status: first === teamSel ? 'green' : 'red' };
  }
  // jogador: citado no mercado ou na própria seleção ("Anthony Gordon — Mais de 1,5")
  const resto = plain(s.replace(new RegExp(OU, 'g'), ' ').replace(/\d+/g, ' ')).split(' ').filter(x => x.length >= 4 && !T.some(t => t.al.some(a => a.includes(x))));
  const achado = !M.jogador && PST[M.mk] && resto.length ? rosterOf(sum).some(p => resto.includes(p.last) || resto.join(' ').includes(p.key)) : false;
  if (M.jogador || achado) {
    const P = rosterOf(sum), alvo = ' ' + plain(`${sel} ${M.txt}`) + ' ', q = squeeze(`${sel} ${M.txt}`);
    const pl = P.find(p => alvo.includes(' ' + p.key + ' ') || (p.key.length >= 8 && q.includes(p.key.replace(/ /g, '')))) ?? P.find(p => p.only && alvo.includes(' ' + p.last + ' '));
    if (!pl) return no('jogador não achado no elenco');
    if (!pl.played) return { ...base, quem: pl.name, status: 'void', why: 'jogador não entrou' };
    if (M.mk === 'scorer' && /primeiro|ultimo|\b\d\s*\+|ou mais/.test(s)) return no('tipo de marcador não lido');
    const S = M.mk === 'scorer' ? { side: 'o', line: .5 } : sl; if (!S) return no('linha não lida');
    let v;
    if (M.per === 'jogo') { if (prorr) return no('jogo com prorrogação'); v = M.mk === 'ga' ? (pl.st.G ?? 0) + (pl.st.A ?? 0) : M.mk === 'cards' ? (pl.st.YC ?? 0) + (pl.st.RC ?? 0) : pl.st[PST[M.mk]]; if (v == null) return no('estatística sem dado'); }
    else {
      if (!['shots', 'sog'].includes(M.mk) || !comLances) return no('sem lance a lance');
      const todos = L.filter(l => e(l, M.mk) && l.who === pl.key); if (!prorr && todos.length !== (pl.st[PST[M.mk]] ?? 0)) return no('lance a lance não bate com o total');
      v = todos.filter(l => M.per === 'min' ? l.s >= M.ini && l.s < M.fim : l.per === (M.per === '1t' ? 1 : 2)).length;
    }
    return { ...base, quem: pl.name, sel: `${S.side === 'o' ? 'mais' : 'menos'} de ${S.line}`, valor: v, status: cmp(v, S) };
  }
  if (!sl) return no('linha não lida');
  const quem = lado != null ? T[lado].name : 'jogo', fim = (v, S = sl) => ({ ...base, quem, sel: `${S.side === 'o' ? 'mais' : 'menos'} de ${S.line}`, valor: v, status: cmp(v, S) });
  const soma = a => lado != null ? a[lado] : a[0] + a[1];
  if (M.mk === 'goals') return fim(soma(G(M.per)));
  // linha baixa demais para a partida inteira: o "1"/"2" do time não foi lido
  const piso = { fouls: 17, shots: 17.5, sog: 5.5, corners: 6.5 }[M.mk]; if (M.per === 'jogo' && lado == null && piso && sl.line < piso) return no('não sei se é do time ou do jogo');
  const B = new Map(); for (const t of sum?.boxscore?.teams ?? []) { const o = {}; for (const x of t.statistics ?? []) o[x.name] = +x.displayValue; B.set(String(t.team?.displayName ?? '').trim(), o); }
  const box = k => T.map(t => B.get(t.name)?.[k]);
  if (M.mk === 'cards') { if (M.per !== 'jogo' || prorr) return no('cartões por tempo sem dado'); const y = box('yellowCards'), r = box('redCards'); if (![...y, ...r].every(Number.isFinite)) return no('estatística sem dado'); return fim(soma(T.map((_, i) => y[i] + r[i]))); }
  const tot = STAT[M.mk] ? box(STAT[M.mk]) : [];
  if (!tot.length || !tot.every(Number.isFinite)) return no('estatística sem dado');
  if (M.per === 'jogo') return prorr ? no('jogo com prorrogação') : fim(soma(tot));
  if (!['corners', 'shots', 'sog'].includes(M.mk) || !comLances) return no('sem lance a lance');
  // minuto/tempo pelo lance a lance; se ele não fecha com o total da partida, só vale quando a diferença não muda o resultado
  const conta = f => soma(T.map(t => L.filter(l => e(l, M.mk) && l.team === t.name && f(l)).length));
  const dif = prorr ? 0 : Math.abs(soma(tot) - conta(() => true));
  const val = f => { const v = conta(f), a = cmp(v, sl); return dif && (cmp(v + dif, sl) !== a || cmp(Math.max(0, v - dif), sl) !== a) ? null : v; };
  let v = val(l => M.per === 'min' ? l.s >= M.ini && l.s < M.fim : l.per === (M.per === '1t' ? 1 : 2));
  if (v == null) return no('lance a lance não bate com o total');
  if (M.per === 'min') { const w = val(l => l.s >= M.ini && l.s < M.fim - 30); if (w == null || cmp(w, sl) !== cmp(v, sl)) return no('lance no limite do minuto'); } // marcado aos 14:50, cobrado aos 15:10
  return fim(v);
}

/* jogos citados: os dois times perto (até 5 linhas), ou um time só quando o horário do bilhete é o do jogo */
export function findGames(lines, events, ref) {
  const when = lines.map(l => /\bid\b/i.test(l) ? null : whenOf(l, ref)), C = [];
  for (const ev of events ?? []) {
    const T = teamsOf(ev); if (T.length !== 2) continue;
    const H = T.map(t => lines.map((l, i) => { const n = hitLen(l, t); return n ? { i, n } : null; }).filter(Boolean));
    const ko = Date.parse(ev.date);
    const hora = (a, b) => { let r = 0; for (let i = Math.max(0, a - 3); i <= Math.min(lines.length - 1, b + 3); i++) if (when[i] != null) { const d = Math.abs(when[i] - ko); if (d <= 10 * 6e4) return 1; if (d > 3 * 36e5) r = r || -1; } return r; };
    for (const a of H[0]) for (const b of H[1]) {
      const d = Math.abs(a.i - b.i); if (d > 5 || (d && (isMkt(word(lines[a.i])) || isMkt(word(lines[b.i]))))) continue;
      // no meio só pode ter o horário e sobras do OCR: outro mercado ou seleção no meio = são de bilhetes diferentes
      const lo = Math.min(a.i, b.i), hi = Math.max(a.i, b.i); if (lines.slice(lo + 1, hi).some(l => OU.test(word(l)) || isMkt(word(l)))) continue;
      const h = hora(lo, hi); C.push({ ev, T, lo, hi, first: a.i <= b.i ? 0 : 1, sc: 4 + 3 * h - d * .3 + (a.n + b.n) / 100 });
    }
    for (const k of [0, 1]) for (const a of H[k]) if (hora(a.i, a.i) === 1 && a.n >= 4 && !isMkt(word(lines[a.i]))) C.push({ ev, T, lo: a.i, hi: a.i, first: null, sc: 2 - .01 + a.n / 100 });
  }
  C.sort((a, b) => b.sc - a.sc || b.lo - a.lo);
  const used = new Set(), evs = new Set(), out = [];
  for (const c of C) { if (evs.has(c.ev.id)) continue; let livre = true; for (let i = c.lo; i <= c.hi; i++) if (used.has(i)) livre = false; if (!livre) continue;
    // um time só: não pode haver outro jogo, no mesmo horário, com o mesmo nome
    if (c.first == null && C.some(o => o !== c && o.first == null && o.lo === c.lo && o.ev.id !== c.ev.id && Math.abs(o.sc - c.sc) < .5)) continue;
    evs.add(c.ev.id); for (let i = c.lo; i <= c.hi; i++) used.add(i); out.push(c); }
  return out.sort((a, b) => a.lo - b.lo);
}

const semTimes = (l, T) => { let x = word(l); for (const t of T) for (const a of t.al) x = x.replace(new RegExp('(^|[^a-z0-9])' + a.replace(/ /g, '[^a-z0-9]+') + '(?![a-z0-9])', 'g'), ' '); return x; };

/* o bilhete inteiro. sums = { [id]: resumo }. status null = não dá para corrigir com segurança */
export function gradeBilhete(text, events, sums, ref) {
  const lines = String(text ?? '').split(/\n+/).map(x => x.trim()).filter(Boolean);
  const w = lines.map(word);
  const games = findGames(lines, events, ref);
  if (!games.length) return { status: null, legs: [], why: 'jogo não encontrado' };
  const mk = w.map(isMkt), iM = mk.indexOf(true);
  if (iM < 0) return { status: null, legs: [], why: 'mercado não reconhecido', jogos: games.map(g => g.ev.id) };
  const junto = games.some(g => g.lo === g.hi && mk[g.lo]); // "Mais de 1.5 / Defesas - Jogador - Real Madrid x Celta Vigo": mercado e times na mesma linha
  const novo = junto || iM < games[0].lo; // bilhete novo: seleção, mercado, times; antigo: times, mercado, seleção
  const legs = [], marked = new Set();
  games.forEach((g, k) => {
    const st = g.ev?.status?.type ?? {}, T = g.first === 1 ? [g.T[1], g.T[0]] : g.first === 0 ? g.T : [...g.T].sort((a, b) => b.home - a.home);
    const jogo = `${T.find(x => x.home)?.name} x ${T.find(x => !x.home)?.name}`;
    if (/POSTPONED|CANCEL|ABANDON|SUSPEND/.test(st.name ?? '')) { legs.push({ k, jogo, status: 'void', why: 'jogo adiado/cancelado' }); return; }
    if (st.state !== 'post' || st.completed === false) { legs.push({ k, jogo, status: null, why: 'jogo não terminou', espera: true }); return; }
    const sum = sums?.[g.ev.id]; if (!sum) { legs.push({ k, jogo, status: null, why: 'sem resumo da partida', espera: true }); return; }
    let ini = novo ? (k ? games[k - 1].hi + 1 : 0) : g.hi + 1, fim = novo ? g.lo + (junto ? 1 : 0) : k + 1 < games.length ? games[k + 1].lo : lines.length;
    // horário de outro jogo no meio = perna cujos times o OCR perdeu: as seleções dela não são deste jogo
    const ko = Date.parse(g.ev.date), dt = i => { const t = /\bid\b/i.test(lines[i]) ? null : whenOf(lines[i], ref); return t; };
    if (novo) { for (let i = fim - 1; i >= ini; i--) { const t = dt(i); if (t != null && Math.abs(t - ko) > 10 * 6e4) { ini = i + 1; break; } } }
    else for (let i = ini; i < fim; i++) if (dt(i) != null) { fim = i; break; }
    const idx = []; for (let i = ini; i < fim; i++) if (!/\bid\b|^aposta\b|ganhos? pote|ganho poss|valor total|cotac(ao|oes) tota|^multipla|^simples|criar aposta|99play\.|reutilizar/.test(w[i]) && whenOf(lines[i], ref) == null) idx.push(i);
    const M = idx.filter(i => mk[i]).filter((i, n, a) => !(n && a[n - 1] === i - 1 && !OU.test(w[i - 1]) && /\b(de|do|da|a|e|até|ate)$|\($/.test(w[i - 1]))); // mercado quebrado em duas linhas
    if (!M.length) { legs.push({ k, jogo, status: null, why: 'mercado não reconhecido' }); return; }
    M.forEach((m, n) => {
      const prox = M[n + 1] ?? Infinity, ant = M[n - 1] ?? -1;
      // texto do mercado: a linha e as seguintes que não são seleção (nome quebrado, "15:00?")
      const mt = [m]; if (!junto) for (const i of idx) if (i > m && i < prox && i === mt.at(-1) + 1 && !OU.test(w[i]) && !/^\W*(\w\s)?(sim|nao)\b/.test(w[i]) && !(!novo && /[—–]|\b(mais|menos)$/i.test(lines[i])) && (novo ? !(prox !== Infinity && i === prox - 1 && T.some(t => hitLen(lines[i], t))) : !T.some(t => hitLen(lines[i], t)) && !/empate/.test(w[i]))) mt.push(i);
      const sel = novo ? idx.filter(i => i < m && i > ant && !(n && marked.has(i))) : idx.filter(i => i > mt.at(-1) && i < prox);
      mt.forEach(i => marked.add(i));
      legs.push({ k, ...gradeSel(readMarket(junto ? semTimes(lines[m], g.T) : mt.map(i => lines[i]).join(' ')), sel.map(i => lines[i]).join(' '), { T, ev: g.ev, sum }) });
    });
  });
  const N = +(/m[uú]ltipla\s*(?:de|-)?\s*(\d{1,2})\s*sele/i.exec(text ?? '')?.[1] ?? 0) || (/m[uú]ltipla/i.test(text ?? '') ? lines.filter(l => !/\bid\b/i.test(l) && whenOf(l, ref) != null).length || 99 : 1);
  const lidos = new Set(legs.map(l => l.k)).size, st = legs.map(l => l.status);
  let status = st.includes('red') ? 'red' : st.includes(null) ? null : lidos < N ? null : st.every(x => x === 'void') ? 'void' : 'green';
  let why = status === null ? legs.find(l => l.status === null)?.why ?? `li ${lidos} de ${N === 99 ? 'várias' : N} jogos` : undefined;
  if (status === 'green' && st.includes('void')) { status = null; why = 'perna anulada: a odd muda, confira'; }
  return { status, legs: legs.map(({ k, ...l }) => l), why, espera: status === null && legs.some(l => l.espera), jogos: games.map(g => g.ev.id) };
}
