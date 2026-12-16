#!/usr/bin/env node
// Teste do webhook externo: manda listas de exemplo (dados fictícios, no formato de verdade, em partes) para BH_WEBHOOK_URL.
//   BH_WEBHOOK_URL=https://... BH_WEBHOOK_SECRET=... node scripts/webhook-teste.mjs [--sequencias] [--mostrar]
// Sem --sequencias manda só a 1ª categoria; com ele, um exemplo de cada. --mostrar só imprime o JSON, sem enviar.
// Também lê um arquivo .env na pasta atual, se existir (nunca commitado).
// No ar, o mesmo teste sai pelo bot: /webhookteste (ou /webhookteste sequencias), só para o dono.
import { readFileSync, existsSync } from 'node:fs';
import { postWebhook, bytes } from '../bot/_shared/webhook-core.js';
import { exemplosNBA as exemplos } from '../bot/_shared/webhook-nba.js';

if (existsSync('.env')) for (const ln of readFileSync('.env', 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(ln);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
}
const url = (process.env.BH_WEBHOOK_URL ?? '').trim(), secret = process.env.BH_WEBHOOK_SECRET ?? '';
const todos = exemplos(), lote = process.argv.includes('--sequencias') ? todos : todos.slice(0, 1);

const partes = lote.flatMap(b => b.partes);
if (process.argv.includes('--mostrar')) { console.log(JSON.stringify(partes.length === 1 ? partes[0] : partes, null, 2)); process.exit(0); }
if (!url) { console.log('BH_WEBHOOK_URL vazia: nada foi enviado (é o comportamento normal do sistema).'); process.exit(0); }
if (!/^https:\/\//i.test(url)) { console.error('BH_WEBHOOK_URL precisa começar com https://'); process.exit(1); }
if (!secret) console.warn('Aviso: BH_WEBHOOK_SECRET vazia; o X-BH-Secret vai em branco e o Authorization não vai.');
let falhou = 0;
for (const [i, body] of partes.entries()) {
  if (i) await new Promise(ok => setTimeout(ok, 2000)); // 2 s entre as partes, como no envio de verdade
  console.log(`Enviando ${body.categoria} parte ${body.parte}/${body.total_partes} (${bytes(body)} bytes) para ${new URL(url).host}…`);
  const r = await postWebhook({ url, secret, body, sleep: ms => { console.log(`  falhou, nova tentativa em ${ms / 1000} s`); return new Promise(ok => setTimeout(ok, ms)); } });
  console.log(r.ok ? `  OK · HTTP ${r.status} · ${r.tentativas} tentativa(s)` : `  FALHOU · ${r.erro} · ${r.tentativas} tentativa(s)`);
  if (!r.ok) falhou++;
}
process.exit(falhou ? 1 : 0);
