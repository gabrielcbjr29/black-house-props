#!/usr/bin/env node
// Laboratório (29/11): peças prontas para testar uma ideia nos dados que já temos, sem reescrever o script toda vez.
// Usado pela skill "black-house-laboratorio". Nada aqui muda método, banco ou site: só lê e mede.
//
//   import { dias, fotoDoDia, auditoriaDia, resumo, linhasComProps } from './scripts/lab.mjs';
//   node scripts/lab.mjs dias            → dias com auditoria liquidada e se a foto do slate do dia existe no git
//
// Medidas (sempre na odd de ABERTURA da 99play, que é a que a gente pega):
//   n, acerto, ROI (1u), resíduo = acerto − chance sem margem da 99play na abertura (pontos), CLV = chance do lado no
//   fechamento − na abertura (pontos; só quando a linha não mudou). Resíduo e CLV ~0 = o mercado já sabia.
import { execSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProps, evaluate } from '../public/engine.js';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sh = c => execSync(c, { cwd: ROOT, maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore'] }).toString();

/* o clone do pipeline é raso: busca o histórico desde a data (uma vez) para poder ler as fotos antigas */
export function garanteHistorico(desde = '2026-11-12') {
  const raso = sh('git rev-parse --is-shallow-repository').trim() === 'true';
  const ok = raso ? sh(`git log --format=%h --before=${desde}T23:59Z -1 -- public/data/slate.json`).trim() : 'ok';
  if (raso && !ok) try { sh(`git fetch -q --shallow-since=${desde} origin main`); } catch { }
}
/* dias com auditoria liquidada (data/auditoria/AAAA-MM-DD.json) */
export function dias(de = '0000', ate = '9999') {
  return readdirSync(join(ROOT, 'data', 'auditoria')).filter(f => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map(f => f.slice(0, 10)).filter(d => d >= de && d <= ate).sort();
}
/* foto de um arquivo de public/data como estava no dia (último commit antes de dia + hora UTC); null se não for daquele dia */
export function fotoDoDia(dia, arquivo = 'slate.json', hora = '21:00') {
  garanteHistorico(dia);
  const c = sh(`git log --before=${dia}T${hora}Z --format=%h -1 -- public/data/${arquivo}`).trim(); if (!c) return null;
  try { const j = JSON.parse(sh(`git show ${c}:public/data/${arquivo}`)); return (j.meta?.date ?? j.date) === dia ? j : null; } catch { return null; }
}
/* linhas liquidadas do dia como objetos: pid, mk, L (fech.), o, u, q (fech.), fL, fo, fu, fq (abertura), k, y (resultado)… */
export function auditoriaDia(dia) {
  const f = join(ROOT, 'data', 'auditoria', dia + '.json'); if (!existsSync(f)) return [];
  const A = JSON.parse(readFileSync(f, 'utf8'));
  return A.rows.map(r => Object.fromEntries(A.cols.map((c, i) => [c, r[i]])));
}
/* auditoria do dia casada com o buildProps da foto do dia (avaliado na linha de abertura): cada item tem a linha da
   auditoria, pr (props) e e (evaluate). Use para medir qualquer campo de hits/ctx/rank contra o resultado. */
export function linhasComProps(dia, { w = .4, hora = '21:00' } = {}) {
  const slate = fotoDoDia(dia, 'slate.json', hora); if (!slate) return [];
  let P; try { P = buildProps(slate, { calib: true }); } catch { return []; }
  const by = new Map(P.map(pr => [String(pr.p.id) + '|' + pr.mk, pr])), out = [];
  for (const a of auditoriaDia(dia)) {
    const pr = by.get(String(a.pid) + '|' + a.mk); if (!pr || a.y == null || a.y === a.fL) continue;
    let e; try { e = evaluate(pr, { line: a.fL }, { w }); } catch { continue; }
    out.push({ ...a, ov: a.y > a.fL, pr, e });
  }
  return out;
}
/* mede uma lista de apostas: x = linha da auditoria (com fo/fu/fq/q/L/fL/y), lado(x) = 'o' | 'u' */
export function resumo(L, lado = () => 'o') {
  let n = 0, g = 0, lucro = 0, q = 0, clv = 0, nc = 0;
  for (const x of L) {
    const s = lado(x); if (s !== 'o' && s !== 'u') continue;
    const odd = s === 'o' ? x.fo : x.fu; if (!(odd > 1) || x.fq == null || x.y == null || x.y === x.fL) continue;
    const win = s === 'o' ? x.y > x.fL : x.y < x.fL, p0 = s === 'o' ? x.fq : 1 - x.fq;
    n++; if (win) g++; lucro += win ? odd - 1 : -1; q += p0;
    if (x.q != null && x.L === x.fL) { clv += (s === 'o' ? x.q : 1 - x.q) - p0; nc++; }
  }
  const r1 = v => Math.round(v * 1000) / 10;
  return { n, acerto: n ? r1(g / n) : null, lucro: Math.round(lucro * 10) / 10, roi: n ? r1(lucro / n) : null,
    residuo: n ? r1(g / n - q / n) : null, clv: nc ? r1(clv / nc) : null, ruido: n ? r1(2 / Math.sqrt(n) * .5) : null };
}
export const linhaResumo = (lb, R) => `${lb.padEnd(34)} ${String(R.n).padStart(6)}  acerto ${R.acerto ?? '–'}%  ROI ${R.roi ?? '–'}% (${R.lucro}u)  resíduo ${R.residuo ?? '–'} pt (±${R.ruido ?? '–'})  CLV ${R.clv ?? '–'} pt`;

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2];
  if (cmd === 'dias') { garanteHistorico(); for (const d of dias()) console.log(d, auditoriaDia(d).length, 'linhas', fotoDoDia(d) ? 'foto ok' : 'sem foto'); }
  else console.log('uso: node scripts/lab.mjs dias');
}
