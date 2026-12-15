#!/usr/bin/env node
// Teste do webhook externo: manda uma análise de exemplo (ou um top do dia com --top) para BH_WEBHOOK_URL.
//   BH_WEBHOOK_URL=https://... BH_WEBHOOK_SECRET=... node scripts/webhook-teste.mjs [--top] [--mostrar]
// Também lê um arquivo .env na pasta atual, se existir (nunca commitado). --mostrar só imprime o JSON, sem enviar.
// No ar, o mesmo teste sai pelo bot: /webhookteste (ou /webhookteste top), só para o dono.
import { readFileSync, existsSync } from 'node:fs';
import { postWebhook } from '../bot/_shared/webhook-core.js';
import { exemploNBA, topNBA } from '../bot/_shared/webhook-nba.js';

if (existsSync('.env')) for (const ln of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(ln);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
}
const url = (process.env.BH_WEBHOOK_URL ?? '').trim(), secret = process.env.BH_WEBHOOK_SECRET ?? '';
const ex = exemploNBA();
const body = process.argv.includes('--top')
  ? { ...topNBA({ canalId: 0, canalNome: 'Teste', date: ex.gerado_em.slice(0, 10), itens: [] }), id: 'teste-top-' + Date.now(), teste: true, entradas: [ex] }
  : ex;

if (process.argv.includes('--mostrar')) { console.log(JSON.stringify(body, null, 2)); process.exit(0); }
if (!url) { console.log('BH_WEBHOOK_URL vazia: nada foi enviado (é o comportamento normal do sistema).'); process.exit(0); }
if (!/^https:\/\//i.test(url)) { console.error('BH_WEBHOOK_URL precisa começar com https://'); process.exit(1); }
if (!secret) console.warn('Aviso: BH_WEBHOOK_SECRET vazia; o X-BH-Secret vai em branco e o Authorization não vai.');
console.log(`Enviando ${body.tipo} ${body.id} para ${new URL(url).host}… (até 4 tentativas: espera de 5, 15 e 30 s)`);
const r = await postWebhook({ url, secret, body, sleep: ms => { console.log(`  falhou, nova tentativa em ${ms / 1000} s`); return new Promise(ok => setTimeout(ok, ms)); } });
console.log(r.ok ? `OK · HTTP ${r.status} · ${r.tentativas} tentativa(s)` : `FALHOU · ${r.erro} · ${r.tentativas} tentativa(s)`);
process.exit(r.ok ? 0 : 1);
