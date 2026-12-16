// Webhook externo das análises (15/12)
import test from 'node:test';
import assert from 'node:assert/strict';
import { postWebhook, cabecalhos, criarEnvio, isoBR, htmlParaTexto, seqTxt, linhaTxt, WH } from '../bot/_shared/webhook-core.js';
import { listasNBA, corpoLista, exemplosNBA, CATEGORIAS_NBA, inicioDe } from '../bot/_shared/webhook-nba.js';
import { mudouMuito, enviarLista } from '../bot/_shared/webhook-core.js';

const resp = status => ({ ok: status >= 200 && status < 300, status, text: async () => '' });
const semEspera = () => { const w = []; return { w, sleep: async ms => { w.push(ms); } }; };
const CAMPOS = ['id', 'gerado_em', 'esporte', 'jogo', 'liga', 'inicio_jogo', 'mercado', 'jogador', 'linha', 'odd_referencia', 'confianca', 'sequencia', 'estatisticas', 'texto_telegram'];

test('isoBR: hora de Brasília com o fuso', () => {
  assert.equal(isoBR(new Date('2026-12-15T23:21:07Z')), '2026-12-15T20:21:07-03:00');
  assert.equal(isoBR('lixo'), null);
});
test('textos: linha, sequência e HTML', () => {
  assert.equal(linhaTxt('o', 24.5), 'Over 24.5');
  assert.equal(linhaTxt('u', 2.5), 'Under 2.5');
  assert.equal(seqTxt([30, 20, 25, 26], 24.5, 'o'), 'bateu em 3 dos últimos 4 jogos');
  assert.equal(seqTxt([1, 3, 2], 2.5, 'u'), 'bateu em 2 dos últimos 3 jogos');
  assert.equal(htmlParaTexto('<b>Mais</b> de 24,5 &amp; <i>@1,87</i>'), 'Mais de 24,5 & @1,87');
});

test('postWebhook: cabeçalhos, corpo e sucesso na 1ª', async () => {
  let req; const { sleep, w } = semEspera();
  const r = await postWebhook({ url: 'https://x.test/h', secret: 's3', body: { id: 'a' }, sleep, fetchFn: async (u, init) => { req = { u, init }; return resp(200); } });
  assert.deepEqual([r.ok, r.tentativas], [true, 1]);
  assert.equal(req.init.method, 'POST');
  assert.equal(req.init.headers['Content-Type'], 'application/json');
  assert.equal(req.init.headers['X-BH-Secret'], 's3');
  assert.equal(req.init.headers.Authorization, 'Bearer s3');
  assert.deepEqual(JSON.parse(req.init.body), { id: 'a' });
  assert.deepEqual(w, []);
});
test('cabecalhos: sem segredo não manda Authorization', () => {
  assert.deepEqual(cabecalhos(''), { 'Content-Type': 'application/json', 'X-BH-Secret': '' });
  assert.equal(cabecalhos(' abc ').Authorization, 'Bearer abc');
});
test('postWebhook: 5xx e erro de rede repetem com 5, 15 e 30 s', async () => {
  const { sleep, w } = semEspera(); let n = 0;
  const r = await postWebhook({ url: 'https://x.test', body: {}, sleep, fetchFn: async () => { n++; if (n === 1) throw new Error('rede'); return resp(n < 4 ? 503 : 200); } });
  assert.deepEqual([r.ok, r.tentativas, n], [true, 4, 4]);
  assert.deepEqual(w, WH.waits);
});
test('postWebhook: desiste depois de todas as tentativas; 4xx não repete', async () => {
  const a = semEspera();
  const r = await postWebhook({ url: 'https://x.test', body: {}, sleep: a.sleep, fetchFn: async () => resp(500) });
  assert.deepEqual([r.ok, r.tentativas, r.erro], [false, 4, 'HTTP 500']);
  const b = semEspera();
  const r2 = await postWebhook({ url: 'https://x.test', body: {}, sleep: b.sleep, fetchFn: async () => resp(401) });
  assert.deepEqual([r2.ok, r2.tentativas, b.w.length], [false, 1, 0]);
});
test('postWebhook: timeout corta a tentativa', async () => {
  const { sleep } = semEspera();
  const r = await postWebhook({ url: 'https://x.test', body: {}, sleep, timeoutMs: 20, waits: [], fetchFn: (u, init) => new Promise((_, no) => init.signal.addEventListener('abort', () => no(new Error('abort')))) });
  assert.equal(r.ok, false); assert.match(r.erro, /timeout/);
});

function loja() {
  const m = new Map();
  return { m, claim: async id => { if (m.has(id)) return false; m.set(id, 'env'); return true; }, done: async id => { m.set(id, 'ok'); }, release: async id => { m.delete(id); } };
}
const quieto = { error: () => {} };
test('criarEnvio: sem URL não envia nada', async () => {
  let chamou = false;
  const E = criarEnvio({ config: async () => ({ url: '' }), fetchFn: async () => { chamou = true; return resp(200); }, log: quieto });
  assert.equal((await E.enviar({ id: 'a' })).pulado, 'sem BH_WEBHOOK_URL');
  assert.equal(chamou, false);
});
test('criarEnvio: só https', async () => {
  const E = criarEnvio({ config: async () => ({ url: 'http://x.test' }), fetchFn: async () => resp(200), log: quieto });
  assert.equal((await E.enviar({ id: 'a' })).ok, false);
});
test('criarEnvio: não duplica o que já foi enviado; falha libera para tentar de novo', async () => {
  const L = loja(); let n = 0, falha = true;
  const E = criarEnvio({ config: async () => ({ url: 'https://x.test', secret: 's' }), store: L, sleep: async () => {}, log: quieto, fetchFn: async () => { n++; return resp(falha ? 500 : 200); } });
  assert.equal((await E.enviar({ id: 'a' })).ok, false);
  assert.equal(L.m.has('a'), false);
  falha = false;
  assert.equal((await E.enviar({ id: 'a' })).ok, true);
  assert.equal(L.m.get('a'), 'ok');
  const antes = n;
  assert.equal((await E.enviar({ id: 'a' })).pulado, 'já enviado');
  assert.equal(n, antes);
});
test('criarEnvio.fundo: devolve na hora, entrega ao waitUntil e nunca lança', async () => {
  let segurou = null;
  const E = criarEnvio({ config: async () => { throw new Error('banco fora'); }, waitUntil: p => { segurou = p; }, log: quieto });
  const p = E.fundo({ id: 'a' });
  assert.ok(segurou instanceof Promise);
  assert.equal((await p).ok, false);
});

const CAMPOS_LISTA = ['id', 'esporte', 'jogo', 'liga', 'inicio_jogo', 'mercado', 'jogador', 'linha', 'odd_referencia', 'confianca', 'sequencia', 'estatisticas', 'status'];
test('exemplosNBA: um corpo por categoria, no formato de lista', () => {
  const ex = exemplosNBA(new Date('2026-12-16T17:00:00Z'));
  assert.deepEqual(ex.map(b => b.categoria), CATEGORIAS_NBA);
  for (const b of ex) {
    assert.equal(b.tipo, 'top_do_dia'); assert.equal(b.teste, true); assert.match(b.id, /^teste-/); assert.equal(b.atualizacao, false);
    assert.ok(b.entradas.length >= 1, b.categoria);
    for (const e of b.entradas) for (const k of CAMPOS_LISTA) assert.ok(k in e, `${b.categoria}.${k}`);
  }
  const s = ex[0].entradas[0];
  assert.equal(s.linha, 'Over 24.5'); assert.equal(s.odd_referencia, 1.87); assert.equal(s.jogo, 'NYK x BOS');
  assert.match(s.sequencia, /^bateu em 8 dos últimos 10/);
  assert.match(s.estatisticas, /média 27 e mediana 27,5/);
  assert.match(s.estatisticas, /em casa .* e fora .*hoje em casa/);
  assert.match(s.estatisticas, /minutos: /);
  assert.match(s.estatisticas, /NYK: 27º de 30/);
  assert.match(s.status, /BOS sem Colega Exemplo/);
  const b = ex[2].entradas[0];
  assert.equal(b.odd_total, 12.4); assert.equal(b.pernas.length, 2);
  assert.match(b.pernas[1].sequencia, /over em 12 jogos seguidos/);
});
test('listasNBA: filtros, ordem, um por jogador, jogo começado e jogador fora ficam de fora', () => {
  const date = '2026-12-16', tip = '2026-12-17T00:00:00Z', velho = '2026-12-16T10:00:00Z';
  const r = (id, o) => ({ id, n: 'J' + id, t: 'BOS', o: 'NYK', home: true, g: 'g1', m: 'PTS', s: 'o', l: 20.5, d: 1.8, l10: [8, 10], l5: [4, 5], ss: [20, 30], hh: [1, 2], mn: 30, st: 'ok', dv: { r: 15, of: 30 }, ...o });
  const bot = { date, games: [{ id: 'g1', a: 'NYK', h: 'BOS', utc: tip }, { id: 'g2', a: 'X', h: 'Y', utc: velho }], injuries: [], rows: [
    r('a', { l10: [10, 10], l5: [5, 5] }), r('a', { m: 'REB', l: 5.5 }), r('b'), r('c', { st: 'out', l10: [10, 10] }), r('d', { g: 'g2', l10: [10, 10] }),
    r('e', { l10: [6, 10] }), r('f', { mn: 10, l10: [10, 10] }), r('g', { dv: { r: 30, of: 30 }, l10: [7, 10], l5: [3, 5] })] };
  const L = listasNBA({ bot, seq: { p: [] }, now: Date.parse('2026-12-16T15:00:00Z') });
  assert.deepEqual(L.nba_sequencias_jogadores.map(e => e.jogador), ['Ja', 'Jb']);
  assert.deepEqual(L.nba_matchups.map(e => e.jogador), ['Jg']);
  assert.deepEqual(L.nba_bingos, []);
  assert.equal(inicioDe(L.nba_matchups), Date.parse(tip));
});
test('mudouMuito: 1/3 fora ou uma das 3 primeiras', () => {
  const a = ['1', '2', '3', '4', '5', '6'];
  assert.equal(mudouMuito(a, a), false);
  assert.equal(mudouMuito(a, ['1', '2', '3', '4', '5', '9']), false);
  assert.equal(mudouMuito(a, ['1', '2', '3', '4', '8', '9']), true);
  assert.equal(mudouMuito(a, ['1', '9', '3', '4', '5', '6']), true);
});
test('enviarLista: 1ª vez envia, depois só reenvia uma vez se mudar muito antes do jogo; sem URL não marca', async () => {
  const { db, rest } = fakeRest(), corpos = [];
  const envio = { enviar: async b => { corpos.push(b); return { ok: true }; } };
  const o = (ids, now) => enviarLista({ envio, rest, base: 'top-x-d', ids, inicio: Date.parse('2026-12-16T23:00:00Z'), now: Date.parse(now), corpo: at => ({ at }) });
  const semUrl = { enviar: async () => ({ ok: true, pulado: 'sem BH_WEBHOOK_URL' }) };
  await enviarLista({ envio: semUrl, rest, base: 'top-x-d', ids: ['a'], inicio: 0, corpo: () => ({}) });
  assert.equal(db.has('whk:snap:top-x-d'), false);
  assert.equal((await o([], '2026-12-16T17:00:00Z')).pulado, 'lista vazia');
  assert.equal((await o(['a', 'b', 'c'], '2026-12-16T17:00:00Z')).fase, 'primeira');
  assert.equal((await o(['a', 'b', 'c'], '2026-12-16T17:15:00Z')).pulado, 'sem mudança grande');
  assert.equal((await o(['x', 'b', 'c'], '2026-12-16T22:50:00Z')).pulado, 'primeiro jogo perto ou começou');
  assert.equal((await o(['x', 'b', 'c'], '2026-12-16T20:00:00Z')).fase, 'atualizacao');
  assert.equal((await o(['y', 'z', 'c'], '2026-12-16T20:15:00Z')).pulado, 'já enviada e atualizada hoje');
  assert.deepEqual(corpos, [{ at: false }, { at: true }]);
});

// PostgREST de mentira (só o que o armazém usa) para conferir a trava de repetição
import { armazemBotConfig } from '../bot/_shared/webhook-core.js';
function fakeRest() {
  const db = new Map();
  const q = path => { const u = new URL('http://x/' + path); return { tabela: u.pathname.slice(1), key: u.searchParams.get('key')?.replace(/^eq\./, ''), value: u.searchParams.get('value')?.replace(/^eq\./, '') }; };
  const rest = async (path, init = {}) => {
    const { key, value } = q(path), m = init.method ?? 'GET';
    if (m === 'POST') { const b = JSON.parse(init.body), merge = /merge-duplicates/.test(init.headers?.Prefer ?? ''); if (merge || !db.has(b.key)) db.set(b.key, { value: b.value, updated_at: b.updated_at }); return null; }
    if (m === 'GET') return db.has(key) ? [db.get(key)] : [];
    if (m === 'PATCH') { const cur = db.get(key); if (cur && (value == null || cur.value === value)) db.set(key, { ...cur, ...JSON.parse(init.body) }); return null; }
    if (m === 'DELETE') { db.delete(key); return null; }
  };
  return { db, rest };
}
test('armazemBotConfig: um dono por id, enviado não sai de novo, envio morto é retomado', async () => {
  const { db, rest } = fakeRest(), S = armazemBotConfig(rest, { staleMs: 1000 });
  assert.equal(await S.claim('a'), true);
  assert.equal(await S.claim('a'), false); // em andamento
  await S.done('a');
  assert.match(db.get('whk:a').value, /^ok:/);
  assert.equal(await S.claim('a'), false); // já enviado
  assert.equal(await S.claim('b'), true);
  db.set('whk:b', { ...db.get('whk:b'), updated_at: new Date(Date.now() - 5000).toISOString() }); // morreu no meio
  assert.equal(await S.claim('b'), true);
  await S.release('b');
  assert.equal(db.has('whk:b'), false);
});
