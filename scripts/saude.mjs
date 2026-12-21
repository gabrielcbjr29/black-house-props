#!/usr/bin/env node
// Saúde da rodada (06/12, plano "Under robusto"): último passo do job `coletar`, roda sempre (if: always()).
// Grava public/data/saude.json com o resultado de cada passo (muitos têm continue-on-error e falhariam calados)
// e as contagens de cada fonte. A função `saude` (Supabase, a cada 10 min) lê este arquivo e avisa no bot Under.
//   PASSOS = JSON do contexto `steps` do GitHub Actions (só os passos com `id`)
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PAUSADOS } from '../public/ativos.js';
const dir = resolve(process.argv[2] ?? 'public', 'data');
const J = f => { try { return JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch { return null; } };
let passos = {}; try { passos = Object.fromEntries(Object.entries(JSON.parse(process.env.PASSOS || '{}')).map(([k, v]) => [k, v?.outcome ?? '?'])); } catch { /* fora do Actions */ }
const slate = J('slate.json'), f99 = J('fonte99.json'), gz = J('golazo.json'), k = J('kalshi.json'), eua = J('eua.json'), bot = J('bot.json'), und = J('under.json');
const now = Date.now(), tips = (slate?.games ?? []).map(g => Date.parse(g.timeUTC)).filter(Boolean).sort((a, b) => a - b);
const fut = tips.filter(t => t > now).length;
const out = {
  gen: new Date().toISOString(), run: process.env.GITHUB_RUN_ID ?? null, passos,
  pausados: Object.keys(PAUSADOS),
  // pulado sem estar na lista de pausados = passo que não rodou e ninguém pediu
  pulados: Object.entries(passos).filter(([k, o]) => o === 'skipped' && !PAUSADOS[k]).map(([k]) => k),
  falhas: Object.entries(passos).filter(([, o]) => o === 'failure').map(([k]) => k),
  jogos: { total: tips.length, futuros: fut, primeiro: tips[0] ? new Date(tips[0]).toISOString() : null, ultimo: tips.at(-1) ? new Date(tips.at(-1)).toISOString() : null },
  fontes: {
    c99: { linhas: f99?.linhas ?? 0, jogos: f99?.jogos ?? 0, gen: f99?.gen ?? null, porJogo: f99?.jogos ? Math.round(f99.linhas / f99.jogos) : 0 },
    golazo: { linhas: gz?.lines?.length ?? 0, gen: gz?.gen ?? null },
    kalshi: { linhas: k?.list?.length ?? 0, gen: k?.gen ?? null },
    eua: { linhas: Object.keys(eua?.l ?? {}).length, gen: eua?.gen ?? null },
    bot: { linhas: bot?.rows?.length ?? 0, gen: bot?.gen ?? null },
    under: { lista: und?.list?.length ?? 0, tent: und?.tent?.length ?? 0, gen: und?.gen ?? null },
  },
  avisos: (slate?.meta?.warnings ?? []).slice(0, 8),
};
writeFileSync(join(dir, 'saude.json'), JSON.stringify(out));
console.log(`saúde: ${out.falhas.length ? 'falhas em ' + out.falhas.join(', ') : 'nenhum passo falhou'}${out.pulados.length ? ' · pulados: ' + out.pulados.join(', ') : ''} · pausados: ${out.pausados.join(', ') || 'nenhum'} · 99play ${out.fontes.c99.linhas} linhas em ${out.fontes.c99.jogos} jogos`);
