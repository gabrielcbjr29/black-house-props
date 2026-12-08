#!/usr/bin/env node
// Black House Under · prints (05/12, pedido do dono): o dono manda o print de uma entrada no @blackhouseunder_bot,
// a imagem entra na fila (bot_config UNDER_PRINT_*) e este script, no GitHub Actions (.github/workflows/ler-print.yml,
// a cada 5 min), lê o texto com o tesseract e devolve para o bot, que acha jogador/mercado/linha/odd e manda a avaliação.
// 08/12: também lê a fila do bot do tipster (TIP_PRINT_*: a odd do print da bet que o dono mandou para um canal).
// Lê várias versões (original e invertida/ampliada, para print de tema escuro); o bot fica com a que achar mais.
// Chave: token OIDC da rodada (aud black-house-under / black-house-tipster), sem secret.
//   node scripts/ler-print.mjs --check   → sai com 0 se há print na fila (3 se não há)
//   node scripts/ler-print.mjs           → lê e manda
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = 'https://brtexfomhlvltdsuezsi.supabase.co/functions/v1/';
const ALVOS = [{ fn: 'under-bot', aud: 'black-house-under' }, { fn: 'tipster', aud: 'black-house-tipster' }];
const u = process.env.ACTIONS_ID_TOKEN_REQUEST_URL, t = process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
const check = process.argv.includes('--check');
if (!u || !t) { console.log('prints: sem token OIDC (só roda no Actions)'); process.exit(check ? 3 : 0); }
const token = aud => fetch(u + '&audience=' + aud, { headers: { Authorization: 'Bearer ' + t } }).then(r => r.json()).then(j => j?.value ?? null).catch(() => null);
const filas = [];
for (const a of ALVOS) {
  const jwt = await token(a.aud); if (!jwt) { console.log(`prints ${a.fn}: sem token`); continue; }
  const H = { Authorization: 'Bearer ' + jwt };
  const list = await fetch(BASE + a.fn + '?print=list', { headers: H }).then(r => r.ok ? r.json() : []).catch(() => []);
  console.log(`prints ${a.fn}: ${list.length} na fila`);
  if (list.length) filas.push({ ...a, H, list });
}
if (check) process.exit(filas.length ? 0 : 3);
const dir = mkdtempSync(join(tmpdir(), 'print-'));
const langs = (() => { try { return execFileSync('tesseract', ['--list-langs']).toString(); } catch { return ''; } })();
const lang = /\bpor\b/.test(langs) ? 'por+eng' : 'eng';
const ocr = (f, psm = '4') => { try { return execFileSync('tesseract', [f, '-', '-l', lang, '--psm', psm], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return ''; } };
const cv = (args) => { try { execFileSync('convert', args, { stdio: 'ignore' }); return true; } catch { return false; } };
for (const { fn, H, list } of filas) for (const it of list) {
  const FN = BASE + fn, tag = `${fn}-${it.id}`;
  try {
    const im = await fetch(`${FN}?print=img&id=${encodeURIComponent(it.id)}`, { headers: H });
    if (!im.ok) throw new Error('imagem ' + im.status);
    const f = join(dir, tag + '.img'); writeFileSync(f, Buffer.from(await im.arrayBuffer()));
    // 06/12: três versões da imagem (original, cinza ampliada, invertida com contraste) em dois modos do tesseract;
    // print muito alto (múltipla) também vai em faixas. O bot fica com a leitura que achar mais pernas com odd.
    const texts = [ocr(f, '4'), ocr(f, '6')];
    const g = join(dir, tag + '-g.png'), n = join(dir, tag + '-n.png');
    if (cv([f, '-colorspace', 'Gray', '-resize', '200%', '-sharpen', '0x1', g])) texts.push(ocr(g, '4'));
    if (cv([f, '-colorspace', 'Gray', '-resize', '200%', '-negate', '-normalize', n])) { texts.push(ocr(n, '4'), ocr(n, '6')); }
    try {
      const [w, h] = execFileSync('identify', ['-format', '%w %h', f]).toString().split(' ').map(Number);
      if (h > 2.2 * w) { const fx = join(dir, tag + '-f-%d.png'); if (cv([f, '-crop', `${w}x${Math.round(w * 1.2)}`, '+repage', '-colorspace', 'Gray', '-resize', '200%', fx])) {
        let i = 0, all = ''; while (i < 12) { const p = fx.replace('%d', String(i)); try { all += ocr(p, '6') + '\n'; } catch { break; } i++; } texts.push(all); } }
    } catch { /* sem identify: segue com as versões acima */ }
    const r = await fetch(FN + '?print=ocr', { method: 'POST', headers: { ...H, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: it.id, texts }) }).then(r => r.json()).catch(e => ({ ok: false, erro: String(e) }));
    console.log(`  ${tag}: ${r.ok ? `${r.legs != null ? r.legs + ' perna(s)' : 'lido'}${r.odd ? ' @' + r.odd : ''}` : 'erro ' + r.erro}`);
  } catch (e) { console.log(`  ${tag}: falhou (${e.message})`); }
}
