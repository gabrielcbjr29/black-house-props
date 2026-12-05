#!/usr/bin/env node
// Black House Under · prints (05/12, pedido do dono): o dono manda o print de uma entrada no @blackhouseunder_bot,
// a imagem entra na fila (bot_config UNDER_PRINT_*) e este script, no GitHub Actions (.github/workflows/ler-print.yml,
// a cada 5 min), lê o texto com o tesseract e devolve para o bot, que acha jogador/mercado/linha/odd e manda a avaliação.
// Lê duas versões (original e invertida/ampliada, para print de tema escuro); o bot fica com a que achar mais.
// Chave: token OIDC da rodada (aud black-house-under), sem secret.
//   node scripts/ler-print.mjs --check   → sai com 0 se há print na fila (3 se não há)
//   node scripts/ler-print.mjs           → lê e manda
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FN = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/under-bot';
const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
const jwt = u && t ? (await fetch(u + '&audience=black-house-under', { headers: { Authorization: 'Bearer ' + t } }).then(r => r.json()).catch(() => null))?.value : null;
const check = process.argv.includes('--check');
if (!jwt) { console.log('prints: sem token OIDC (só roda no Actions)'); process.exit(check ? 3 : 0); }
const H = { Authorization: 'Bearer ' + jwt };
const list = await fetch(FN + '?print=list', { headers: H }).then(r => r.ok ? r.json() : []).catch(() => []);
console.log(`prints: ${list.length} na fila`);
if (check) process.exit(list.length ? 0 : 3);
const dir = mkdtempSync(join(tmpdir(), 'print-'));
const langs = (() => { try { return execFileSync('tesseract', ['--list-langs']).toString(); } catch { return ''; } })();
const lang = /\bpor\b/.test(langs) ? 'por+eng' : 'eng';
const ocr = f => { try { return execFileSync('tesseract', [f, '-', '-l', lang, '--psm', '4'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return ''; } };
for (const it of list) {
  try {
    const im = await fetch(`${FN}?print=img&id=${encodeURIComponent(it.id)}`, { headers: H });
    if (!im.ok) throw new Error('imagem ' + im.status);
    const f = join(dir, it.id + '.img'); writeFileSync(f, Buffer.from(await im.arrayBuffer()));
    const texts = [ocr(f)];
    try { const g = join(dir, it.id + '-inv.png'); execFileSync('convert', [f, '-colorspace', 'Gray', '-resize', '200%', '-negate', '-normalize', g]); texts.push(ocr(g)); } catch {}
    const r = await fetch(FN + '?print=ocr', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id, texts }) }).then(r => r.json()).catch(e => ({ ok: false, erro: String(e) }));
    console.log(`  ${it.id}: ${r.ok ? `${r.legs} perna(s)${r.odd ? ' @' + r.odd : ''}` : 'erro ' + r.erro}`);
  } catch (e) { console.log(`  ${it.id}: falhou (${e.message})`); }
}
