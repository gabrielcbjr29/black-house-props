#!/usr/bin/env node
// Defesa por zona de arremesso (05/12): lê public/data/jogador/<TIME>.json (jogada a jogada da ESPN) e grava
// public/data/zonas.json para o bot.json (campo zn), o Black House Under e o /avaliar. Lógica em public/zonas.js.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildZonas } from '../public/zonas.js';
const D = resolve(process.argv[2] ?? 'public', 'data', 'jogador');
const times = readdirSync(D).filter(f => /^[A-Z]{2,4}\.json$/.test(f)).map(f => { try { return JSON.parse(readFileSync(join(D, f), 'utf8')); } catch { return null; } }).filter(Boolean);
const Z = buildZonas(times);
writeFileSync(resolve(process.argv[2] ?? 'public', 'data', 'zonas.json'), JSON.stringify(Z));
console.log(`zonas: ${Object.keys(Z.def).length} defesas, ${Object.keys(Z.pl).length} jogadores`);
