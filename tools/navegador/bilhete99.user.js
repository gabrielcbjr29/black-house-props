// ==UserScript==
// @name         Black House · bilhetes 99
// @namespace    blackhouse
// @version      1.2
// @description  Monta na 99play o cupom de cada entrada entregue pelo bot do tipster, gera o código de reserva do cupom (botão de reserva da própria 99play, SEM apostar) e manda para o bot trocar o link do card pelo bilhete pronto. Um clique: ▶️ Montar todos.
// @include      /^https:\/\/([a-z0-9-]+\.)?99play\.[a-z]{2,10}\//
// @updateURL    __C99_SELF__
// @downloadURL  __C99_SELF__
// @grant        none
// @run-at       document-start
// ==/UserScript==
// Regras (CLAUDE.md): roda só no seu navegador; nunca clica em "Fazer Aposta", "Apostar", "Confirmar", depositar, sacar
// ou cash out (toda ação passa por clique(), que recusa esses botões). Na 99play o bilhete pronto não precisa de aposta:
// o botão de reserva do cupom (ícone de marcador) devolve um código que abre o mesmo cupom em
// /sports?reservationCode=<código> (testado em 06/12). Depois de reservar, o script limpa o cupom e vai para a próxima.
(() => {
  const TOKEN = '__C99_TOKEN__';
  const API = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/c99-ingest';
  const WIDGET = 'https://sb2frontend-altenar2.biahosted.com/api/widget/';
  const JOB = 'bh_b99_job';
  const PROIBIDO = /fazer\s*aposta|^apostar|confirmar|depositar|sacar|cash\s*out|encerrar|login ou cadastr/i;

  // ---------- escuta passiva: a resposta do reserveBet traz o código ----------
  const ouvintes = new Set();
  const avisa = (tipo, dado) => ouvintes.forEach(f => { try { f(tipo, dado); } catch { } });
  const olha = (url, texto) => { try { if (/Betslip\/reserveBet/i.test(url)) { const j = JSON.parse(texto); const k = j?.Result?.ReservationKey; if (k && /^[A-Za-z0-9]{4,12}$/.test(k)) avisa('reserva', k); } } catch { } };
  const of = window.fetch;
  window.fetch = async function (input, init) {
    const r = await of.apply(this, arguments);
    try { const u = typeof input === 'string' ? input : input?.url || ''; if (/reserveBet/i.test(u)) r.clone().text().then(t => olha(u, t)).catch(() => { }); } catch { }
    return r;
  };
  const xo = XMLHttpRequest.prototype.open, xs = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__bhU = String(u || ''); return xo.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    if (/reserveBet/i.test(this.__bhU || '')) this.addEventListener('load', () => { try { olha(this.__bhU, typeof this.response === 'string' ? this.response : JSON.stringify(this.response)); } catch { } });
    return xs.apply(this, arguments);
  };
  if (window.top !== window) return;
  // 1.1: link da lista do bot sem o id do jogo (?bhjogo=VIS-CASA): o script acha o jogo pelos times e abre direto
  const BJ = new URLSearchParams(location.search).get('bhjogo');

  // ---------- utilidades ----------
  const dorme = ms => new Promise(r => setTimeout(r, ms));
  const nrm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const chaveNome = s => nrm(s).replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const raizes = () => [document, ...[...document.querySelectorAll('*')].filter(e => e.shadowRoot).map(e => e.shadowRoot)];
  const todos = sel => raizes().flatMap(r => [...r.querySelectorAll(sel)]);
  const txt = e => (e?.textContent || '').replace(/\s+/g, ' ').trim();
  const espera = async (fn, ms = 15000, passo = 250) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const v = fn(); if (v) return v; await dorme(passo); } return null; };
  const clique = el => {
    if (!el) throw new Error('não achei o botão');
    if (PROIBIDO.test(txt(el)) || /PlaceBet/i.test(String(el.className))) throw new Error('trava: o script não clica em "' + (txt(el).slice(0, 30) || 'apostar') + '"');
    el.scrollIntoView({ block: 'center' }); el.click();
  };
  const lerJ = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch { return d; } };
  const gravaJ = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { } };
  const num = s => parseFloat(String(s).replace(',', '.'));
  const n2 = x => (+x).toFixed(2).replace('.', ',');

  // mercado do bot → título do bloco "Mais de/Menos de" (mesma leitura do bilhete da BR365)
  const MKTS = [
    [/pontos?\s*[-+]\s*rebotes?\s*[-+]\s*assist/, 'PRA'], [/pontos?\s*[-+]\s*rebotes?/, 'PR'], [/pontos?\s*[-+]\s*assist/, 'PA'], [/rebotes?\s*[-+]\s*assist/, 'RA'],
    [/faltas?\s*(pessoais|cometidas)/, 'PF'], [/(bloqueios?|tocos?)\s*[-+]\s*roubos?|roubos?\s*[-+]\s*(tocos?|bloq)/, 'SB'],
    [/tentativas?\s*de\s*arremessos?\s*de\s*2|arremessos?\s*de\s*2[^\n]*tentad/, '2PA'], [/arremessos?\s*de\s*2\s*pontos?\s*convertid/, '2PM'],
    [/tentativas?\s*de\s*arremessos?\s*de\s*3|arremessos?\s*de\s*3[^\n]*tentad/, '3PA'],
    [/tentativas?\s*de\s*arremessos?\s*de\s*campo|arremessos?\s*de\s*campo\s*tentad/, 'FGA'], [/arremessos?\s*de\s*campo\s*convertid/, 'FGM'],
    [/(cestas?|arremessos?)\s*de\s*3|3\s*pt|3\s*pontos|tres\s*pontos/, '3PM'],
    [/lances?\s*livres?\s*convertid/, 'FTM'], [/(tentativas?\s*de\s*)?lances?\s*livres?/, 'FTA'],
    [/assist/, 'AST'], [/rebot/, 'REB'], [/roubos?\b/, 'STL'], [/tocos?\b|bloqueios?/, 'BLK'], [/perdas?\s*de\s*bola|turnovers?|erros?\b/, 'TOV'], [/pontos?\b/, 'PTS'],
  ];
  const mkDe = titulo => { const t = nrm(titulo); for (const [rx, mk] of MKTS) if (rx.test(t)) return mk; return null; };
  const MKN = { PTS: 'pontos', REB: 'rebotes', AST: 'assistências', '3PM': 'bolas de 3', PRA: 'pts+reb+ast', PR: 'pts+reb', PA: 'pts+ast', RA: 'reb+ast', FGM: 'arremessos convertidos', FGA: 'arremessos tentados', '2PM': 'arremessos de 2', '2PA': 'tentativas de 2', '3PA': 'tentativas de 3', FTM: 'lances livres convertidos', FTA: 'lances livres tentados', STL: 'roubos', BLK: 'tocos', SB: 'roubos+tocos', TOV: 'erros', PF: 'faltas' };
  // 1.2 (06/12): futebol do canal ODD VIP (gols, gols no 1º tempo, ambas marcam; o id do jogo vem da leitura da 99play)
  const FUTN = { GOLS: 'gols', GOLS1T: 'gols no 1º tempo', BTTS: 'ambas marcam', BTTS1T: 'ambas marcam no 1º tempo' };
  const FUTT = { GOLS: /^total de gols$/, GOLS1T: /^1.? tempo\s*-\s*total de gols$/, BTTS: /^ambas (as )?equipes marcam$/, BTTS1T: /^1.? tempo\s*-\s*ambas (as )?equipes marcam$/ };
  const rotulo = l => l.sp === 'fut' ? `${l.name}: ${FUTN[l.mk]} ${/^BTTS/.test(l.mk) ? (l.side === 'u' ? 'não' : 'sim') : `${l.side === 'o' ? 'mais' : 'menos'} ${String(l.line).replace('.', ',')}`}`
    : `${l.name} ${l.side === 'o' ? 'mais' : 'menos'} ${String(l.line).replace('.', ',')} ${MKN[l.mk] ?? l.mk}`;

  // ---------- achar o jogo na 99play pelos times (o feed da ClearEdge não traz o id do evento) ----------
  const APELIDO = { ATL: 'hawks', BOS: 'celtics', BKN: 'nets', BRK: 'nets', CHA: 'hornets', CHO: 'hornets', CHI: 'bulls', CLE: 'cavaliers', DAL: 'mavericks', DEN: 'nuggets', DET: 'pistons', GSW: 'warriors', GS: 'warriors', HOU: 'rockets', IND: 'pacers', LAC: 'clippers', LAL: 'lakers', MEM: 'grizzlies', MIA: 'heat', MIL: 'bucks', MIN: 'timberwolves', NOP: 'pelicans', NO: 'pelicans', NYK: 'knicks', NY: 'knicks', OKC: 'thunder', ORL: 'magic', PHI: '76ers', PHX: 'suns', PHO: 'suns', POR: 'blazers', SAC: 'kings', SAS: 'spurs', SA: 'spurs', TOR: 'raptors', UTA: 'jazz', UTAH: 'jazz', WAS: 'wizards', WSH: 'wizards' };
  let EVS = null, EVS_AT = 0;
  async function eventos() {
    if (EVS && Date.now() - EVS_AT < 10 * 60e3) return EVS;
    const qs = new URLSearchParams({ culture: 'pt-BR', timezoneOffset: '180', integration: '24games1', deviceType: '1', numFormat: 'en-GB', countryCode: 'BR', eventCount: '0', sportId: '0', champIds: '2980' });
    const j = await of(WIDGET + 'GetEvents?' + qs).then(r => r.json());
    const comp = new Map((j.competitors ?? []).map(c => [c.id, c]));
    EVS = (j.events ?? []).map(e => ({ id: e.id, start: Date.parse(e.startDate), times: (e.competitorIds ?? []).map(id => comp.get(id)).filter(Boolean) }));
    EVS_AT = Date.now(); return EVS;
  }
  const bate = (c, ab) => !!ab && (nrm(c.abbreviation) === nrm(ab) || (APELIDO[ab] && nrm(c.name).includes(APELIDO[ab])));
  async function eventoDe(l) {
    if (l.ev) return l.ev;
    const evs = await eventos(), t = Date.parse(l.tip) || null, lados = [l.home, l.away].filter(Boolean);
    const ok = e => lados.length === 2 && lados.every(ab => e.times.some(c => bate(c, ab))) && (t ? Math.abs(e.start - t) < 8 * 36e5 : e.start > Date.now() - 3 * 36e5);
    const e = evs.filter(ok).sort((a, b) => Math.abs(a.start - (t ?? 0)) - Math.abs(b.start - (t ?? 0)))[0];
    if (!e) throw new Error(`não achei ${l.away} x ${l.home} na 99play (NBA)`);
    return e.id;
  }

  // ---------- painel ----------
  let painel, lista, status;
  const css = `#bh99{position:fixed;left:12px;bottom:12px;z-index:2147483647;width:350px;max-height:70vh;display:flex;flex-direction:column;font:13px/1.35 system-ui,sans-serif;background:#111;color:#eee;border:1px solid #2a2;border-radius:10px;box-shadow:0 6px 24px #000a}
#bh99 header{display:flex;align-items:center;gap:6px;padding:8px 10px;background:#173;border-radius:10px 10px 0 0;font-weight:600}
#bh99 header span{flex:1}#bh99 button{font:inherit;cursor:pointer;border:0;border-radius:6px;padding:5px 9px;background:#2a2;color:#fff}
#bh99 button.sec{background:#333}#bh99 .lst{overflow:auto;padding:6px 10px}#bh99 .it{padding:6px 0;border-bottom:1px solid #222}
#bh99 .it b{color:#9f9}#bh99 .it.ok{opacity:.55}#bh99 .it.err b{color:#f99}#bh99 .st{padding:8px 10px;border-top:1px solid #222;white-space:pre-wrap}#bh99 .st.err{color:#f99}#bh99.min .lst,#bh99.min .st{display:none}`;
  function montaPainel() {
    if (painel?.isConnected) return;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    painel = document.createElement('div'); painel.id = 'bh99';
    painel.innerHTML = '<header><span>🎟️ BH · bilhetes 99</span><button data-a="todos">▶️ Montar todos</button><button class="sec" data-a="atual">↻</button><button class="sec" data-a="min">–</button></header><div class="lst"></div><div class="st">Carregando as entradas…</div>';
    document.body.appendChild(painel);
    lista = painel.querySelector('.lst'); status = painel.querySelector('.st');
    painel.addEventListener('click', e => {
      const a = e.target.closest('[data-a]')?.dataset.a; if (!a) return;
      if (a === 'min') painel.classList.toggle('min');
      else if (a === 'atual') carrega();
      else if (a === 'todos') iniciaFila(entradas.map(p => p.id));
      else if (a === 'um') iniciaFila([+e.target.dataset.id]);
      else if (a === 'parar') { gravaJ(JOB, null); diz('Parado.'); carrega(); }
    });
  }
  const diz = (m, erro = false) => { if (!status) return; status.textContent = m; status.classList.toggle('err', erro); };
  let entradas = [], ultErros = {};
  async function carrega() {
    try {
      const r = await of(API + '?bilhetes=1&casa=99&token=' + TOKEN); if (!r.ok) throw new Error('bot respondeu ' + r.status);
      entradas = (await r.json()).sort((a, b) => a.canal_id - b.canal_id || a.id - b.id);
      desenha();
      const job = lerJ(JOB, null);
      if (!job) diz(entradas.length ? `${entradas.length} entrada(s) sem bilhete pronto. Toque em ▶️ Montar todos.` : 'Nenhuma entrada sem bilhete agora. Peça a rodada no bot.');
    } catch (e) { diz('⚠️ ' + (e?.message || e), true); }
  }
  function desenha() {
    const job = lerJ(JOB, null) ?? {}, errs = job.erros ?? ultErros;
    let canal = '';
    lista.innerHTML = entradas.length ? entradas.map(p => {
      const cab = p.canal !== canal ? `<div style="margin-top:6px;color:#8c8;font-weight:600">${(canal = p.canal)}</div>` : '';
      const atual = job.atual === p.id ? ' ⏳' : '';
      return `${cab}<div class="it${errs[p.id] ? ' err' : ''}"><b>#${p.id}</b>${atual} · ${p.kind === 'multipla' ? `bingo ${p.legs.length} pernas` : 'simples'} @${n2(p.odd)}<br>${p.legs.map(rotulo).join('<br>')}${errs[p.id] ? `<br><i>⚠️ ${errs[p.id]}</i>` : ''}<br><button class="sec" data-a="um" data-id="${p.id}">Montar só esta</button></div>`;
    }).join('') : '<div class="it">Nenhuma entrada sem bilhete agora.</div>';
  }

  // ---------- cupom ----------
  const cupomQtd = () => { const c = todos('[class*="BetSlipSelectionCount"]')[0]; return c ? +txt(c) || 0 : 0; };
  async function abreCupom() {
    if (todos('button').some(b => /ReservationButton|ClearAll/.test(String(b.className)) || /^Limpar tudo$/.test(txt(b)))) return;
    const h = todos('[class*="BetSlipHeaderContainer"]')[0]; if (h) { h.click(); await dorme(1200); }
  }
  async function limpaCupom() {
    if (!cupomQtd()) return;
    await abreCupom();
    const manter = todos('button').find(b => /KeepSelections/.test(String(b.className))); if (manter) { clique(manter); await dorme(1000); }
    const lim = todos('button').find(b => /^Limpar tudo$/.test(txt(b))); if (lim) { clique(lim); await espera(() => !cupomQtd(), 4000); }
    if (cupomQtd()) throw new Error('não consegui limpar o cupom. Limpe à mão e toque em ▶️ de novo.');
  }
  async function abreJogo(ev) {
    if (!/\/sports/.test(location.pathname)) { location.href = location.origin + '/sports#/event/' + ev; await dorme(60000); }
    if (!new RegExp('event/' + ev + '\\b').test(location.hash)) location.hash = '#/event/' + ev;
    let tentativas = 0;
    const pronto = await espera(() => {
      const aba = todos('button').find(b => txt(b) === 'Especiais de Jogadores'); if (aba) return aba;
      const denovo = todos('button,a').find(b => /^tentar de novo$/i.test(txt(b)));
      if (denovo && tentativas < 3 && Date.now() - (abreJogo.ultimo || 0) > 3000) { tentativas++; abreJogo.ultimo = Date.now(); diz(`A 99play não carregou o jogo. Tentando de novo (${tentativas}/3)…`); denovo.click(); }
      return null;
    }, 30000);
    if (!pronto) throw new Error('o jogo não abriu (evento ' + ev + ') ou não tem mercado de jogador agora');
    clique(pronto); await dorme(1200);
  }
  // desenho do sportsbook (classes EventDetails*/ChildMarket*/OddBox, o mesmo da BR365), dentro de um shadow root
  function blocoDoMercado(mk) {
    const nomes = todos('[class*="EventDetailsMarketName"], h2, h3').filter(n => /mais de\s*\/\s*menos de/i.test(txt(n)) && !/quarto|tempo|multi/i.test(txt(n)));
    const n = nomes.find(x => mkDe(txt(x).replace(/mais de\s*\/\s*menos de.*$/i, '')) === mk);
    return n ? { nome: n, caixa: n.closest('[class*="MarketBoxRoot"]') || n.closest('section') || n.parentElement?.parentElement?.parentElement } : null;
  }
  const folhas = e => [...e.querySelectorAll('*')].filter(x => !x.children.length).map(txt).filter(Boolean);
  const valorOdd = bt => { const f = folhas(bt).filter(t => /^\d+[.,]\d{2}$/.test(t)); return f.length ? num(f[f.length - 1]) : NaN; };
  const botoesOdd = caixa => [...caixa.querySelectorAll('button')].filter(b => !isNaN(valorOdd(b)));
  function nomeDaLinha(r) {
    const fora = [...r.querySelectorAll('*')].filter(x => !x.children.length && !x.closest('button') && /[a-zà-ú]{2}/i.test(txt(x))).map(txt);
    return fora.filter(t => !/^[A-Z]{2,4}$/.test(t) && !/^(linha|mais|menos)( de)?$/i.test(t)).join(' ').trim();
  }
  function linhasDoBloco(caixa) {
    const rs = new Set();
    for (const b of botoesOdd(caixa)) { let e = b.parentElement; while (e && e !== caixa && !nomeDaLinha(e)) e = e.parentElement; if (e && e !== caixa) rs.add(e); }
    return [...rs];
  }
  function achaJogador(caixa, nome) {
    const k = chaveNome(nome), sob = k.split(' ').pop(), rs = linhasDoBloco(caixa);
    return rs.find(r => chaveNome(nomeDaLinha(r)) === k) || rs.find(r => { const c = chaveNome(nomeDaLinha(r)); return c.endsWith(' ' + sob) && c[0] === k[0]; });
  }
  async function procuraNoBloco(caixa, nome) {
    const tentar = async () => {
      for (let i = 0; i < 6; i++) {
        const r = achaJogador(caixa, nome); if (r) return r;
        const mais = [...caixa.querySelectorAll('button')].find(b => /mostrar (mais|todos)/i.test(txt(b))); if (!mais) break;
        clique(mais); await dorme(700);
      }
      return achaJogador(caixa, nome);
    };
    let r = await tentar(); if (r) return r;
    for (const aba of [...caixa.querySelectorAll('[class*="MarketBoxTab"]')]) { clique(aba); await dorme(700); r = await tentar(); if (r) return r; }
    return null;
  }
  // ---------- futebol: mercado principal do jogo (sem aba de jogadores) ----------
  const nomeMercado = n => nrm(txt(n)).replace(/\s+/g, ' ').trim();
  const blocoFut = mk => { const n = todos('[class*="EventDetailsMarketName"], h2, h3').find(x => FUTT[mk].test(nomeMercado(x)));
    return n ? { nome: n, caixa: n.closest('[class*="MarketBoxRoot"]') || n.closest('section') || n.parentElement?.parentElement?.parentElement } : null; };
  async function abreJogoFut(ev, mk) {
    if (!/\/sports/.test(location.pathname)) { location.href = location.origin + '/sports#/event/' + ev; await dorme(60000); }
    if (!new RegExp('event/' + ev + '\\b').test(location.hash)) location.hash = '#/event/' + ev;
    let tentativas = 0, abas = 0;
    const b = await espera(() => {
      const x = blocoFut(mk); if (x) return x;
      const denovo = todos('button,a').find(e => /^tentar de novo$/i.test(txt(e)));
      if (denovo && tentativas < 3 && Date.now() - (abreJogoFut.ultimo || 0) > 3000) { tentativas++; abreJogoFut.ultimo = Date.now(); denovo.click(); }
      // o mercado pode estar em outra aba do jogo (Todos / Gols / 1º tempo)
      if (todos('[class*="EventDetailsMarketName"]').length && Date.now() - (abreJogoFut.aba || 0) > 2500) {
        const aba = todos('button,[role="tab"]').filter(e => /^(todos|todos os mercados|gols|1.? tempo|principais)$/i.test(nrm(txt(e))))[abas++];
        if (aba) { abreJogoFut.aba = Date.now(); aba.click(); }
      }
      return null;
    }, 30000);
    if (!b) throw new Error(`não achei ${FUTN[mk]} neste jogo (evento ${ev})`);
    if (!botoesOdd(b.caixa).length) { clique(b.nome.closest('[class*="MarketHeader"]') || b.nome); await espera(() => botoesOdd(b.caixa).length, 5000); }
    return b;
  }
  async function poeFut(l) {
    if (!l.ev) throw new Error(`sem o id do jogo de ${l.name} (a 99play ainda não foi lida)`);
    diz(`Abrindo ${l.name}…`);
    const b = await abreJogoFut(l.ev, l.mk), L = +l.line, btts = /^BTTS/.test(l.mk);
    const quer = btts ? (l.side === 'u' ? /^n[aã]o\b/ : /^sim\b/) : (l.side === 'o' ? /^mais de/ : /^menos de/);
    const acha = () => {
      const bts = botoesOdd(b.caixa);
      // botão com o rótulo ("Mais de 2.5", "Sim")
      const rot = bts.find(x => { const t = nrm(folhas(x).filter(f => !/^\d+[.,]\d{2}$/.test(f)).join(' ')); if (!quer.test(t)) return false; if (btts) return true; const m = /([\d]+[.,]\d)/.exec(t); return m && Math.abs(num(m[1]) - L) < .01; });
      if (rot) return rot;
      if (btts) return null;
      // linhas com a linha fora do botão (coluna "2.5" + Mais/Menos)
      for (const x of bts) { let e = x.parentElement; while (e && e !== b.caixa) { const f = [...e.querySelectorAll('*')].filter(y => !y.children.length && !y.closest('button')).map(txt).find(t => /^\d+[.,]5$/.test(t)); if (f) { if (Math.abs(num(f) - L) < .01) { const os = [...e.querySelectorAll('button')].filter(y => !isNaN(valorOdd(y))); return os[l.side === 'o' ? 0 : 1] ?? null; } break; } e = e.parentElement; } }
      return null;
    };
    let bt = acha();
    for (let i = 0; !bt && i < 4; i++) { const mais = [...b.caixa.querySelectorAll('button')].find(x => /mostrar (mais|todos)/i.test(txt(x))); if (!mais) break; clique(mais); await dorme(700); bt = acha(); }
    if (!bt) throw new Error(`a linha ${rotulo(l)} não está na 99play agora`);
    const odd = valorOdd(bt), antes = cupomQtd();
    clique(bt);
    if (!await espera(() => cupomQtd() > antes, 5000)) throw new Error(`cliquei na odd (${rotulo(l)}), mas não entrou no cupom`);
    return odd;
  }
  async function poeNoCupom(l) {
    if (l.sp === 'fut') return poeFut(l);
    diz(`Abrindo o jogo de ${l.name}…`);
    await abreJogo(await eventoDe(l));
    const b = await espera(() => blocoDoMercado(l.mk), 10000);
    if (!b) throw new Error(`não achei ${MKN[l.mk] ?? l.mk} (Mais de/Menos de) neste jogo`);
    if (!botoesOdd(b.caixa).length) { clique(b.nome.closest('[class*="MarketHeader"]') || b.nome); await espera(() => botoesOdd(b.caixa).length, 5000); }
    const row = await procuraNoBloco(b.caixa, l.name);
    if (!row) throw new Error(`${l.name} não aparece em ${MKN[l.mk] ?? l.mk} agora`);
    const odds = [...row.querySelectorAll('button')].filter(x => !isNaN(valorOdd(x)) || /OddBox/.test(x.className));
    const f = [...row.querySelectorAll('*')].filter(x => !x.children.length && !x.closest('button')).map(txt).find(t => /^\d+[.,](5|0)$/.test(t));
    const linha = f ? num(f) : NaN;
    if (!(Math.abs(linha - l.line) < 0.01)) throw new Error(`a linha de ${l.name} mudou: na 99play está ${isNaN(linha) ? '?' : String(linha).replace('.', ',')}, a entrada é ${String(l.line).replace('.', ',')}`);
    const bt = odds[l.side === 'o' ? 0 : 1]; if (!bt || isNaN(valorOdd(bt))) throw new Error(`sem odd de ${l.side === 'o' ? 'mais' : 'menos'} para ${l.name}`);
    const odd = valorOdd(bt), antes = cupomQtd();
    clique(bt);
    if (!await espera(() => cupomQtd() > antes, 5000)) throw new Error(`cliquei na odd de ${l.name}, mas não entrou no cupom`);
    return odd;
  }
  async function reserva() {
    await abreCupom();
    const bt = await espera(() => todos('button').find(b => /ReservationButton/.test(String(b.className))), 6000);
    if (!bt) throw new Error('não achei o botão de reserva do cupom');
    const pelaRede = new Promise(ok => { const f = (t, c) => { if (t === 'reserva') { ouvintes.delete(f); ok(c); } }; ouvintes.add(f); setTimeout(() => { ouvintes.delete(f); ok(null); }, 12000); });
    clique(bt);
    const code = await Promise.race([pelaRede, espera(() => { const c = txt(todos('[class*="BetReservationCode"]')[0]); return /^[A-Za-z0-9]{4,12}$/.test(c) ? c : null; }, 12000)]);
    if (!code) throw new Error('a 99play não devolveu o código de reserva');
    return code;
  }
  async function entrega(id, code) {
    const r = await of(`${API}?bilhete=${id}&code=${encodeURIComponent(code)}&tipo=reserva&token=${TOKEN}`, { method: 'POST' });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.ok === false) throw new Error(`o bot não trocou o link (${j.erro || r.status}). Código: ${code}`);
  }

  // ---------- fila: uma entrada depois da outra, sem parar (o estado fica no navegador se a página recarregar) ----------
  function iniciaFila(ids) {
    if (!ids.length) { diz('Nada para montar.'); return; }
    gravaJ(JOB, { fila: ids, feitos: [], erros: {}, em: Date.now() }); roda().catch(e => diz('⚠️ ' + (e?.message || e), true));
  }
  let rodando = false;
  async function roda() {
    if (rodando) return; rodando = true;
    try {
      while (true) {
        const job = lerJ(JOB, null); if (!job) return;
        const id = job.fila.find(x => !job.feitos.includes(x) && !job.erros[x]);
        if (id == null) {
          const ok = job.feitos.length, nok = Object.keys(job.erros).length;
          gravaJ(JOB, null); await limpaCupom().catch(() => { });
          diz(`✅ Pronto: ${ok} bilhete(s) no bot${nok ? `, ${nok} com problema (veja na lista)` : ''}.`);
          ultErros = job.erros; await carrega();
          return;
        }
        gravaJ(JOB, { ...job, atual: id }); desenha();
        const p = entradas.find(x => x.id === id);
        const n = job.feitos.length + Object.keys(job.erros).length + 1;
        try {
          if (!p) throw new Error('a entrada saiu da lista (já tem bilhete ou o jogo começou)');
          diz(`(${n}/${job.fila.length}) #${id}: limpando o cupom…`);
          await limpaCupom();
          const odds = [];
          for (const l of p.legs) odds.push(await poeNoCupom(l));
          if (cupomQtd() !== p.legs.length) throw new Error(`o cupom ficou com ${cupomQtd()} seleções, a entrada tem ${p.legs.length}`);
          diz(`(${n}/${job.fila.length}) #${id}: gerando o código…`);
          const code = await reserva();
          await entrega(id, code);
          const oc = odds.reduce((a, b) => a * (b || 1), 1);
          job.feitos.push(id);
          diz(`(${n}/${job.fila.length}) ✅ #${id} com bilhete (${code})${oc < p.odd * 0.97 ? `. Atenção: a odd caiu de ${n2(p.odd)} para ${n2(oc)}` : ''}`);
          await limpaCupom();
        } catch (e) {
          job.erros[id] = String(e?.message || e).slice(0, 160);
          console.warn('[BH bilhete 99]', id, e);
          await limpaCupom().catch(() => { });
        }
        gravaJ(JOB, { ...job, atual: null }); desenha();
        await dorme(800);
      }
    } finally { rodando = false; }
  }

  window.bhBilhete99 = { poeNoCupom, carrega, eventoDe };
  const inicia = async () => {
    montaPainel();
    if (BJ && !lerJ(JOB, null)) { const [away, home] = BJ.split('-'); try { diz(`Abrindo ${away} x ${home}…`); await abreJogo(await eventoDe({ away, home })); } catch (e) { diz('⚠️ ' + (e?.message || e), true); } }
    await carrega(); if (lerJ(JOB, null)) { diz('Continuando a fila…'); roda().catch(e => diz('⚠️ ' + (e?.message || e), true)); } };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inicia); else inicia();
})();
