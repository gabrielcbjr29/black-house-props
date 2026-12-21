// Gabarito do canal principal (21/11): lê as entradas que o usuário posta no canal (imagem do bilhete + legenda) e
// devolve o que precisa para corrigir. Sem dependências: usado pelo bot (Deno) e pelo pipeline (Node, depois do OCR).
//
// Formato do canal (exemplo real): imagem com "Jaden McDaniels (MIN) mais 4,5 rebotes (incluindo Prorrogação)
// · Minnesota Timberwolves x Memphis Grizzlies" e legenda "🏀 NBA 🏀 · 💰 1 unidade (ou SUPER ODD!) · Clique aqui para
// pegar o bilhete pronto" (link da 99play, Finta ou BR365). SUPER ODD = 1 unidade.

export const nrm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const nameKey = s => nrm(s).replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();

/* legenda: esporte, unidades, casa (pelo link do bilhete) */
export function readCaption(text = '', urls = []) {
  const t = nrm(text);
  const esporte = /\bnba\b/.test(t) ? 'NBA' : /futebol|soccer/.test(t) ? 'Futebol' : /\bnfl\b/.test(t) ? 'NFL' : /\bnhl\b/.test(t) ? 'NHL' : /tenis|tennis/.test(t) ? 'Tênis' : null;
  // 21/12: "💰 0.10 | ODD 37.94" (sem a palavra unidade) também é a stake; antes virava 1u e inflava o placar
  const m = /(\d+(?:[.,]\d+)?)\s*(unidades?|u\b)/.exec(t) ?? /(\d+[.,]\d+)\s*(\|\s*odd)/.exec(t);
  const stake = m ? parseFloat(m[1].replace(',', '.')) : /super\s*odd/.test(t) ? 1 : 1;
  const all = [...urls, text].join(' ').toLowerCase();
  const casa = /finta\./.test(all) ? 'finta' : /br365\./.test(all) ? 'br365' : /99play\./.test(all) ? '99play' : null;
  return { esporte, stake, superOdd: /super\s*odd/.test(t), casa };
}

/* o post é uma aposta? (21/12) grade de jogos, bom dia e aviso ficavam como "pendente" para sempre: aposta tem stake, odd ou link de bilhete */
export function ehAposta(cap = '', urls = [], ocr = null) {
  const t = nrm(cap);
  if (/\d+(?:[.,]\d+)?\s*(unidades?|u\b)|super\s*odd|\bodd\b|bilhete/.test(t) || [...urls].some(u => /share|reservation|betslip/i.test(u))) return true;
  return ocr != null && /@\s*\d+[.,]\d{2}\b|\b(mais|menos)\s+(de\s+)?\d|cota(c|ç)|handicap|vencedor/.test(nrm(ocr));
}

// mercados (do mais específico para o mais simples)
const MKTS = [
  // 24/11: a BR365/Altenar escreve com hífen ("Pontos - Rebotes- Assistências", "Reb.-Ast")
  [/pontos?\s*[-+]\s*rebotes?\s*[-+]\s*assist|pts\.?\s*[-+]\s*reb\.?\s*[-+]\s*ast|\bpra\b/, 'PRA', 'pts+reb+ast'],
  [/pontos?\s*[-+]\s*rebotes?|pts\.?\s*[-+]\s*reb\b/, 'PR', 'pts+reb'],
  [/pontos?\s*[-+]\s*assist|pts\.?\s*[-+]\s*ast\b/, 'PA', 'pts+ast'],
  [/rebotes?\s*[-+]\s*assist|reb\.?\s*[-+]\s*ast\b/, 'RA', 'reb+ast'],
  [/assist\w*\s*(do jogador)?\s*(\+|and|e)\s*rebot/, 'RA', 'reb+ast'], // Finta: "Assistências do jogador and rebotes"
  [/faltas?\s*(pessoais|cometidas)/, 'PF', 'pf'],
  [/roubos?\s*(de bola)?\s*(do jogador)?\s*\+\s*(tocos?|bloq|blocks?)/, 'SB', 'stl+blk'],
  [/triplo[\s-]*duplo|triple[\s-]*double/, 'TD', 'td'],
  [/duplo[\s-]*duplo|double[\s-]*double/, 'DD', 'dd'],
  // 21/12: "Tentativas de Arremessos de 3 Pontos" caía em bola de 3 convertida (under sempre green); vem antes
  [/tentativas?\s*de\s*arremessos?\s*de\s*(3|tres)|3\s*pt\s*tentad/, '3PA', 'tpa'],
  [/tentativas?\s*de\s*arremessos?\s*de\s*(2|dois)/, '2PA', 'twoa'],
  [/tentativas?\s*de\s*arremessos?/, 'FGA', 'fga'],
  [/arremessos?\s*de\s*campo\s*(convertid|certos)/, 'FGM', 'fgm'],
  [/3\s*pts?\s*(conseguid|convertid|feit)/, '3PM', 'tpm'],
  // arremessos de 2 / de 3 / de quadra (antes de "3 pontos" e de "pontos", que pegariam esses textos)
  [/(arremessos?|cestas?)\s*de\s*(2|dois)\b[^\n]*?(tentad|tentativ)|tentativas?\s*de\s*(2|dois)\b/, '2PA', 'twoa'],
  [/(arremessos?|cestas?)\s*de\s*(2|dois)\b|de\s*2\s*pontos?\s*convertid/, '2PM', 'twom'],
  [/(arremessos?|cestas?)\s*de\s*(3|tres)\b[^\n]*?(tentad|tentativ)|tentativas?\s*de\s*(3|tres)\b/, '3PA', 'tpa'],
  [/arremessos?\s*(de\s*quadra\s*)?tentad|field\s*goals?\s*attempt/, 'FGA', 'fga'],
  [/arremessos?\s*(de\s*quadra\s*)?(convertid|certos|marcad)|field\s*goals?\s*made/, 'FGM', 'fgm'],
  [/cestas?\s*de\s*(3|tres)|bolas?\s*de\s*3|3\s*pontos|tres\s*pontos|triplos?\b|three/, '3PM', 'tpm'],
  [/lances?\s*livres?\s*(convertid|marcad)/, 'FTM', 'ftm'],
  [/lances?\s*livres?/, 'FTA', 'fta'],
  [/assist|\bast\b/, 'AST', 'ast'],
  [/rebot|\breb\b/, 'REB', 'reb'],
  [/roubos?\b|roubadas?/, 'STL', 'stl'],
  [/tocos?\b|bloqueios?|bloks?/, 'BLK', 'blk'],
  [/perdas?\s*de\s*bola|erros?\b|turnovers?/, 'TOV', 'tov'],
  [/pontos?\b|\bpts\b|points/, 'PTS', 'pts'],
];
export function marketOf(s) { const t = nrm(s); for (const [rx, mk, stat] of MKTS) if (rx.test(t)) return { mk, stat }; return null; }

/* lado e linha: "mais 4,5" / "mais de 4.5" / "acima de" / "over" / "+9.5" / "10+" (marco = mais de 9,5) / "menos de" */
export function sideLine(s) {
  const t = nrm(s).replace(/(\d),(\d)/g, '$1.$2');
  // 24/11: na 99play a odd pode vir colada no lado ("menos 1.71" e a linha 2,5 embaixo): número de 2 casas é odd, não linha
  let m = /(mais|acima|over|maior)\s*(de|que)?\s*(?:\d+\.\d{2}\s+)?(\d+(?:\.5|\.0)?)(?![\d.])/.exec(t); if (m) return { side: 'o', line: +m[3] };
  m = /(menos|abaixo|under|menor)\s*(de|que)?\s*(?:\d+\.\d{2}\s+)?(\d+(?:\.5|\.0)?)(?![\d.])/.exec(t); if (m) return { side: 'u', line: +m[3] };
  m = /\+\s*(\d+\.5)\b/.exec(t); if (m) return { side: 'o', line: +m[1] };
  m = /\b(\d{1,2})\s*\+(?!\s*\d)/.exec(t); if (m) return { side: 'o', line: +m[1] - .5 };
  m = /\b(\d{1,2})\s*ou\s*mais/.exec(t); if (m) return { side: 'o', line: +m[1] - .5 };
  return null;
}

/* odds no texto: "@2,10", "odd 2.10", "odds total 38.91" (múltipla) */
export function oddsOf(s) {
  const t = nrm(s).replace(/(\d),(\d)/g, '$1.$2');
  // total da múltipla: "odds total 38.91", "Cotações totais 27,31" ou a legenda do dono "| ODD 29.40"
  const tot = /(?:odds?\s*total|cotac(?:ao|oes)\s*tota(?:l|is)|\|\s*odd|multipla de \d+ selecoes[^\n\d]*)\s*:?\s*(\d+\.\d{1,2})/.exec(t);
  const at = [...t.matchAll(/(?:@|odds?\s*(?:turbinada)?\s*:?)\s*(\d+\.\d{2})\b/g)].map(m => +m[1]).filter(x => x > 1 && x < 1000);
  // odd solta no fim da linha do bilhete: "Cam Spencer (MEM) 1.66", "Arsenal 456 > 1,70" (2 casas; linha de prop tem 1)
  // (linha de prop nunca tem 2 casas: "menos 1.71" no fim da linha é a odd da 99play)
  const solta = t.split('\n')
    .map(l => /(?:^|[\s>)])(\d{1,2}\.\d{2})\s*$/.exec(l)?.[1]).filter(Boolean).map(Number).filter(x => x > 1 && x < 50);
  return { total: tot ? +tot[1] : null, list: [...at, ...solta.filter(x => !at.includes(x))] };
}

/* acha os jogadores do dia no texto (nome completo; sobrenome só quando é único no dia) */
export function findPlayers(text, players) {
  const t = ' ' + nameKey(text) + ' ';
  const out = [];
  const last = new Map(); for (const p of players) { const k = nameKey(p.name).split(' ').at(-1); last.set(k, (last.get(k) ?? 0) + 1); }
  for (const p of players) {
    const full = nameKey(p.name), parts = full.split(' '), ln = parts.at(-1);
    let i = t.indexOf(' ' + full + ' ');
    // 21/12: nome colado ("YaxelLendeborg") ou com letra trocada no fim ("PoeltI" = Poeltl)
    if (i < 0 && full.length >= 9) { const j = t.indexOf(' ' + full.replace(/ /g, '') + ' '); if (j >= 0) i = j; }
    if (i < 0 && parts.length > 1 && /l/.test(ln)) { const f = x => x.replace(/l/g, 'i'); const j = f(t).indexOf(' ' + f(full) + ' '); if (j >= 0) i = j; }
    // OCR come letra do começo ("len McDaniels"): aceita o fim do primeiro nome + sobrenome
    const inteiro = i >= 0;
    if (i < 0 && parts.length > 1) { const rx = new RegExp(`[a-z]*${parts[0].slice(-2)} ${parts.slice(1).join(' ')} `); const m = rx.exec(t); if (m) i = m.index; }
    if (i < 0 && ln.length >= 5 && last.get(ln) === 1) { const j = t.indexOf(' ' + ln + ' '); if (j >= 0) i = j; }
    // OCR come o primeiro nome e o começo do sobrenome ("gecombe (PHI)" = VJ Edgecombe): sobra de 5+ letras, faltando até 3, sobrenome único no dia
    if (i < 0 && ln.length >= 7 && last.get(ln) === 1) { for (let n = 1; n <= 3 && i < 0; n++) { const j = t.indexOf(' ' + ln.slice(n) + ' '); if (j >= 0) i = j; } }
    if (i >= 0) out.push({ p, i, inteiro, fim: i + full.length });
  }
  // 21/12: sobrenome solto não vale dentro do nome inteiro de outro ("Cooper Flagg" ≠ Carson Cooper) nem com a sigla de outro time
  const sigla = /\(([A-Z]{2,3})\)/.exec(String(text ?? ''))?.[1], cheios = out.filter(x => x.inteiro);
  const bons = out.filter(x => x.inteiro || (!cheios.some(c => x.i >= c.i && x.i <= c.fim) && (!sigla || !x.p.team || x.p.team === 'NBA' || x.p.team === sigla)));
  out.length = 0; out.push(...bons);
  // o mesmo trecho não vale para dois jogadores: fica o de nome mais longo
  out.sort((a, b) => a.i - b.i || nameKey(b.p.name).length - nameKey(a.p.name).length);
  const seen = new Set(); return out.filter(x => { if (seen.has(x.p.id)) return false; seen.add(x.p.id); return true; });
}

/* texto da imagem (OCR) + legenda → entrada.
   players: [{ id, name, team, opp, game, tip }] do dia (bot.json). Devolve { kind, legs, odd, faltando[] }.
   Lê linha a linha: cada linha com um jogador abre uma perna; mercado, lado e linha vêm dela ou das 2 linhas seguintes
   (até aparecer outro jogador). O mesmo jogador pode ter duas pernas (Criar Aposta). */
export function parseEntry(ocr, caption, players) {
  const text = `${ocr ?? ''}\n${caption ?? ''}`;
  // 21/12: nome comprido quebra a linha antes do time ("Shai / Gilgeous-Alexander / (OKC) mais 9,5"): junta a linha do "(TIME)"
  // com a de cima quando sozinha ela não tem o jogador inteiro
  let lines = text.split(/\n+/).map(x => x.trim()).filter(Boolean);
  for (let i = 1; i < lines.length; i++) {
    const m = /\([A-Z]{2,3}\)/.exec(lines[i]); if (!m || findPlayers(lines[i], players).length) continue;
    for (const k of [1, 2, 3]) { if (i - k < 0) break; const j = lines.slice(i - k, i + 1).join(' '); if (/\([A-Z]{2,3}\)/.test(lines[i - k])) break; if (findPlayers(j, players).length) { lines = [...lines.slice(0, i - k), j, ...lines.slice(i + 1)]; i -= k; break; } }
  }
  const who = lines.map(l => findPlayers(l, players)[0]?.p ?? null);
  const legs = [];
  // layout do bilhete: na BR365 e no Criar Aposta novo da 99play o mercado vem ANTES do jogador; no antigo, depois
  // (a linha de cima repete o mesmo jogador quando o nome quebra: "Karl-Anthony Towns — / Karl-Anthony Towns (NYK) mais 3,5")
  const acima = i => { let b = '', j = i - 1; while (j >= 0 && who[j] && who[j] === who[i] && !marketOf(lines[j])) j--; for (const k = j; j >= Math.max(0, k - 1) && !who[j]; j--) b = lines[j] + '\n' + b; return b; };
  const first = who.findIndex(Boolean), antes = first >= 0 && !marketOf(lines[first]) && !!marketOf(acima(first));
  for (let i = 0; i < lines.length; i++) {
    const p = who[i]; if (!p) continue;
    let ctx = lines[i];
    for (let j = i + 1; j < Math.min(lines.length, i + 3) && !who[j]; j++) ctx += '\n' + lines[j];
    // na BR365 o mercado vem ANTES do jogador ("Reb.-Ast Mais de/Menos de" / "Naz Reid (CHA) mais 10,5"): olha até 2 linhas para trás
    const back = acima(i);
    const mk = marketOf(lines[i]) ?? (antes ? marketOf(back) ?? marketOf(ctx) : marketOf(ctx) ?? (back ? marketOf(back) : null));
    const sl = mk && (mk.mk === 'DD' || mk.mk === 'TD') ? { side: 'o', line: .5 } : sideLine(lines[i]) ?? sideLine(ctx);
    if (!mk || !sl) continue;
    const leg = { pid: String(p.id), name: p.name, team: p.team, opp: p.opp, game: p.game, tip: p.tip, mk: mk.mk, stat: mk.stat, side: sl.side, line: sl.line, odd: oddsOf(ctx).list[0] ?? null };
    if (!legs.some(l => l.pid === leg.pid && l.mk === leg.mk && l.side === leg.side && l.line === leg.line)) legs.push(leg);
  }
  const O = oddsOf(text);
  const odd = legs.length > 1 ? O.total ?? null : legs[0]?.odd ?? O.total ?? O.list[0] ?? null;
  if (legs.length === 1 && odd && !legs[0].odd) legs[0].odd = odd;
  // bilhete de múltipla em que o OCR só achou uma perna: não corrige pela metade (a odd é da múltipla inteira)
  // 21/12: "Múltipla de N seleções" com menos de N pernas lidas também não corrige pela metade
  const nSel = +(/m[uú]ltipla\s*(?:de|-)?\s*(\d{1,2})\s*sele/i.exec(ocr ?? '')?.[1] ?? 0), criar = /criar aposta/i.test(ocr ?? '');
  const multi = /m[uú]ltipla/i.test(ocr ?? '') && (legs.length === 1 || (nSel && !criar && legs.length < nSel));
  const faltando = [!legs.length && 'jogador/mercado', multi && 'perna da múltipla', legs.length && !odd && 'odd'].filter(Boolean);
  if (multi) return { kind: 'multipla', legs: [], odd, faltando };
  return { kind: legs.length > 1 ? 'multipla' : 'simples', legs, odd, faltando };
}
