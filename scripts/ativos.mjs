#!/usr/bin/env node
// Passo "Métodos ligados" do pipeline: escreve <id>=1|0 para cada método (public/ativos.js) no GITHUB_OUTPUT.
import { appendFileSync } from 'node:fs';
import { PAUSADOS } from '../public/ativos.js';
const out = ['auditoria', 'radar', 'under', 'ev', 'arb'].map(id => `${id}=${PAUSADOS[id] ? 0 : 1}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, out.join('\n') + '\n');
console.log('métodos: ' + out.join(' '));
