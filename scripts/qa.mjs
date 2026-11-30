// Teste visual e de acessibilidade das páginas do app (29/11, pedido do dono).
// Abre cada página no celular e no computador com o Playwright, anota os erros do console e os arquivos que não
// carregaram, roda o axe-core (WCAG 2.2 A/AA) e marca na foto da tela onde está cada problema.
// Uso: npm i --no-save playwright-core axe-core && node scripts/qa.mjs [pasta de saída]   (padrão: qa-out/)
// Saída: relatorio.html (fotos + lista do mais grave para o mais leve) e resultado.json.
// Chrome: CHROME_PATH, senão /usr/bin/google-chrome, senão o Chromium do Playwright.
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const OUT = process.argv[2] || join(ROOT, '..', 'qa-out');
const PAGES = [
  ['index.html', 'Início'], ['index.html#props', 'Props'], ['index.html#jogos', 'Jogos'], ['index.html#tendencias', 'Tendências'], ['jogador.html', 'Jogador'], ['matriz.html', 'Matriz'], ['radar.html', 'Radar'], ['resultados.html', 'Resultados'],
];
const VIEWS = [['celular', { width: 390, height: 844 }], ['computador', { width: 1366, height: 900 }]];
// fotos tela a tela, rolando a página como no aparelho (a foto da página inteira de uma vez abre a gaveta de filtros e
// solta o menu de baixo no meio, porque o Chrome estica a tela): 3 telas no celular, 2 no computador
const TELAS = { celular: 3, computador: 2 };
const IMPACT = { critical: ['Crítico', 4], serious: ['Grave', 3], moderate: ['Médio', 2], minor: ['Leve', 1] };

// o que cada regra quer dizer, em português (as que mais aparecem); as outras usam o texto do axe
const RULE_PT = {
  'color-contrast': ['Contraste fraco', 'Texto com pouca diferença de cor do fundo: difícil de ler no sol ou em tela fraca.'],
  'button-name': ['Botão sem nome', 'O leitor de tela fala só "botão": falta texto ou aria-label.'],
  'link-name': ['Link sem nome', 'Link sem texto que diga para onde vai.'],
  'image-alt': ['Imagem sem descrição', 'Falta o alt da imagem.'],
  'label': ['Campo sem rótulo', 'Campo de formulário (busca, filtro) sem nome ligado a ele.'],
  'select-name': ['Seletor sem rótulo', 'Lista de opções sem nome.'],
  'target-size': ['Toque pequeno demais', 'Botão ou link menor que 24×24 px: fácil errar o toque no celular.'],
  'heading-order': ['Títulos fora de ordem', 'Pula de nível (h1 → h3): atrapalha quem navega pelos títulos.'],
  'page-has-heading-one': ['Sem título principal', 'A página não tem um h1.'],
  'region': ['Conteúdo fora das regiões', 'Parte da página fora de header/main/nav/footer.'],
  'landmark-one-main': ['Sem região principal', 'Falta o <main>.'],
  'landmark-unique': ['Regiões repetidas', 'Duas regiões iguais sem nome que as diferencie.'],
  'nested-interactive': ['Botão dentro de botão', 'Elemento clicável dentro de outro: o leitor de tela se perde.'],
  'scrollable-region-focusable': ['Rolagem sem teclado', 'Área com rolagem que não dá para alcançar pelo teclado.'],
  'aria-allowed-attr': ['ARIA errado', 'Atributo aria que não vale para esse elemento.'],
  'aria-required-children': ['ARIA incompleto', 'Papel ARIA sem os filhos que ele exige.'],
  'aria-required-parent': ['ARIA fora do lugar', 'Papel ARIA sem o pai que ele exige.'],
  'aria-prohibited-attr': ['ARIA proibido', 'aria-label em elemento que não aceita.'],
  'aria-hidden-focus': ['Escondido mas focável', 'Elemento escondido do leitor de tela que ainda recebe foco.'],
  'list': ['Lista malformada', '<ul>/<ol> com filhos que não são <li>.'],
  'listitem': ['Item fora da lista', '<li> sem <ul>/<ol>.'],
  'duplicate-id-aria': ['ID repetido', 'Dois elementos com o mesmo id usado pelo ARIA.'],
  'svg-img-alt': ['Desenho sem descrição', 'SVG com papel de imagem sem nome.'],
  'role-img-alt': ['Imagem sem descrição', 'Elemento com papel de imagem sem nome.'],
  'meta-viewport': ['Zoom bloqueado', 'A página impede o zoom com os dedos.'],
  'document-title': ['Sem título na aba', 'Falta o <title>.'],
  'html-has-lang': ['Sem idioma', 'Falta lang no <html>.'],
  'empty-heading': ['Título vazio', 'Título sem texto.'],
  'link-in-text-block': ['Link igual ao texto', 'Link no meio do texto só se diferencia pela cor.'],
  'frame-title': ['Quadro sem título', 'iframe sem title.'],
  'tabindex': ['Ordem de foco forçada', 'tabindex maior que 0 bagunça a ordem do teclado.'],
  'label-content-name-mismatch': ['Nome falado diferente do texto', 'O aria-label não contém o texto que aparece na tela: quem usa comando de voz ("tocar em Black House") não consegue acionar.'],
};

function serve() {
  const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg' };
  const srv = createServer(async (req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(ROOT, p)); if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    let body; try { body = await readFile(file); } catch { res.writeHead(404).end('não encontrado'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }).end(body);
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function main() {
  const { chromium } = require('playwright-core');
  const axeSrc = await readFile(require.resolve('axe-core/axe.min.js'), 'utf8');
  const exe = process.env.CHROME_PATH || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined);
  const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const srv = await serve(), base = `http://127.0.0.1:${srv.address().port}/`;
  await mkdir(OUT, { recursive: true });
  const res = [];
  for (const [file, nome] of PAGES) for (const [vista, vp] of VIEWS) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: 1, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const erros = [], faltou = [];
    page.on('console', m => { if (m.type() === 'error') erros.push(m.text().slice(0, 300)); });
    page.on('pageerror', e => erros.push(String(e.message || e).slice(0, 300)));
    page.on('response', r => { if (r.status() >= 400) faltou.push(`${r.status()} ${r.url().startsWith(base) ? r.url().slice(base.length) : r.url().split('?')[0]}`); });
    // a fonte já vem da pasta fonts/ (styles.css); o link do Google Fonts é bloqueado na rede do teste, então responde vazio
    await page.route(/fonts\.(googleapis|gstatic)\.com/, rt => rt.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    const t0 = Date.now();
    await page.goto(base + file, { waitUntil: 'networkidle', timeout: 45000 }).catch(e => erros.push('carregar: ' + e.message.split('\n')[0]));
    await page.waitForTimeout(file === 'index.html' ? 5000 : 1500); // o Início tem a abertura da bola (~3 s)
    const ms = Date.now() - t0;
    await page.addScriptTag({ content: axeSrc });
    const ax = await page.evaluate(async () => {
      // @ts-ignore
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] }, resultTypes: ['violations'] });
      return r.violations.map(v => ({ id: v.id, impact: v.impact, help: v.help, url: v.helpUrl, nodes: v.nodes.map(n => ({ target: n.target.join(' '), html: n.html.slice(0, 160), fix: (n.any[0] || n.all[0] || n.none[0])?.message || '' })) }));
    });
    ax.sort((a, b) => (IMPACT[b.impact]?.[1] ?? 0) - (IMPACT[a.impact]?.[1] ?? 0) || b.nodes.length - a.nodes.length);
    // marca na tela: contorno e número do problema em cada elemento (até 30 por problema)
    await page.evaluate(list => {
      const COR = { critical: '#ff2d55', serious: '#ff7a00', moderate: '#ffd60a', minor: '#5ac8fa' };
      list.forEach((v, i) => v.nodes.slice(0, 30).forEach(n => {
        let el; try { el = document.querySelector(n.target); } catch { return; } if (!el) return;
        const r = el.getBoundingClientRect(); if (!r.width && !r.height) return;
        const b = document.createElement('div');
        b.style.cssText = `position:absolute;left:${r.left + scrollX - 2}px;top:${r.top + scrollY - 2}px;width:${r.width + 4}px;height:${r.height + 4}px;outline:3px solid ${COR[v.impact] || '#ff2d55'};border-radius:4px;pointer-events:none;z-index:2147483646`;
        const t = document.createElement('span'); t.textContent = i + 1;
        t.style.cssText = `position:absolute;left:-3px;top:-14px;background:${COR[v.impact] || '#ff2d55'};color:#000;font:700 11px/14px system-ui;padding:0 4px;border-radius:7px`;
        b.appendChild(t); document.body.appendChild(b);
      }));
    }, ax);
    const h = await page.evaluate(() => document.documentElement.scrollHeight);
    const shots = [];
    for (let i = 0; i < TELAS[vista] && i * vp.height < h; i++) {
      await page.evaluate(y => window.scrollTo(0, y), i * vp.height); await page.waitForTimeout(400);
      const shot = await page.screenshot({ type: 'jpeg', quality: 72 });
      const img = `${file.replace('.html', '').replace('#', '-')}-${vista}-${i + 1}.jpg`;
      await writeFile(join(OUT, img), shot); shots.push({ img, b64: shot.toString('base64') });
    }
    res.push({ file, nome, vista, ms, altura: h, imgs: shots.map(x => x.img), erros: [...new Set(erros)], faltou: [...new Set(faltou)], ax, b64: shots.map(x => x.b64) });
    console.log(`${nome} (${vista}): ${ax.length} tipos de problema, ${ax.reduce((a, v) => a + v.nodes.length, 0)} elementos, ${erros.length} erros no console, ${faltou.length} arquivos faltando, ${ms} ms`);
    await ctx.close();
  }
  await browser.close(); srv.close();
  await writeFile(join(OUT, 'resultado.json'), JSON.stringify(res.map(({ b64, ...r }) => r), null, 1));
  await writeFile(join(OUT, 'relatorio.html'), report(res));
  console.log('relatório:', join(OUT, 'relatorio.html'));
}

function report(res) {
  const when = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date());
  // resumo: cada regra somada em todas as páginas
  const tot = {};
  for (const r of res) for (const v of r.ax) { const t = tot[v.id] ??= { id: v.id, impact: v.impact, n: 0, pages: new Set() }; t.n += v.nodes.length; t.pages.add(`${r.nome} (${r.vista})`); }
  const TOT = Object.values(tot).sort((a, b) => (IMPACT[b.impact]?.[1] ?? 0) - (IMPACT[a.impact]?.[1] ?? 0) || b.n - a.n);
  const name = v => RULE_PT[v.id]?.[0] ?? v.help ?? v.id, why = v => RULE_PT[v.id]?.[1] ?? v.help ?? '';
  const pill = imp => `<span class="pill ${imp}">${IMPACT[imp]?.[0] ?? imp}</span>`;
  const count = imp => res.reduce((a, r) => a + r.ax.filter(v => v.impact === imp).reduce((s, v) => s + v.nodes.length, 0), 0);
  const erros = res.reduce((a, r) => a + r.erros.length + r.faltou.length, 0);
  const sec = r => `
  <section class="pg" id="${r.file.replace('#', '-')}-${r.vista}">
    <header><h2>${esc(r.nome)} <small>${r.vista} · ${r.ms} ms · ${r.ax.length ? `${r.ax.reduce((a, v) => a + v.nodes.length, 0)} pontos marcados` : 'sem problema de acessibilidade'}</small></h2></header>
    <div class="grid ${r.vista}">
      <figure><div class="telas">${r.b64.map((b, i) => `<img loading="lazy" src="data:image/jpeg;base64,${b}" alt="${esc(r.nome)} no ${r.vista}, tela ${i + 1}, com os problemas marcados">`).join('')}</div><figcaption>${r.b64.length} ${r.b64.length === 1 ? 'tela' : 'telas'}, rolando de cima para baixo (página com ${r.altura} px). Contorno = onde está o problema; o número é o da lista.</figcaption></figure>
      <div class="lst">
        ${r.erros.length || r.faltou.length ? `<div class="err"><b>Erros da página</b><ul>${[...r.erros.map(e => `<li>${esc(e)}</li>`), ...r.faltou.map(f => `<li>Não carregou: <code>${esc(f)}</code></li>`)].join('')}</ul></div>` : '<p class="ok">Sem erro no console e todos os arquivos carregaram.</p>'}
        <ol>${r.ax.map(v => `<li>${pill(v.impact)} <b>${esc(name(v))}</b> · ${v.nodes.length} ${v.nodes.length === 1 ? 'lugar' : 'lugares'}<br><span class="why">${esc(why(v))}</span>
          <details><summary>Onde</summary><ul>${v.nodes.slice(0, 8).map(n => `<li><code>${esc(n.html)}</code>${n.fix ? `<br><span class="fix">${esc(n.fix)}</span>` : ''}</li>`).join('')}${v.nodes.length > 8 ? `<li>… e mais ${v.nodes.length - 8}</li>` : ''}</ul><a href="${esc(v.url)}">regra ${esc(v.id)}</a></details></li>`).join('')}</ol>
      </div>
    </div>
  </section>`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Teste das páginas · Black House Props</title>
<style>
:root{--bg:#0f1115;--card:#171a21;--line:#262b36;--tx:#e9edf3;--mut:#9aa4b2;--crit:#ff2d55;--ser:#ff7a00;--mod:#ffd60a;--min:#5ac8fa;--ok:#34c759}
@media (prefers-color-scheme:light){:root{--bg:#f5f6f8;--card:#fff;--line:#dfe3ea;--tx:#151820;--mut:#5b6472}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1240px;margin:0 auto;padding:24px 18px 60px}h1{font-size:26px;margin:0 0 4px}.sub{color:var(--mut);margin:0 0 20px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:22px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px}.kpi b{display:block;font-size:26px}.kpi span{color:var(--mut);font-size:13px}
.kpi.crit b{color:var(--crit)}.kpi.ser b{color:var(--ser)}.kpi.mod b{color:var(--mod)}.kpi.min b{color:var(--min)}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin-bottom:28px}
th,td{text-align:left;padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--mut);font-weight:600;font-size:13px}
.pill{display:inline-block;font-size:12px;font-weight:700;padding:1px 8px;border-radius:9px;color:#000}.pill.critical{background:var(--crit)}.pill.serious{background:var(--ser)}.pill.moderate{background:var(--mod)}.pill.minor{background:var(--min)}
nav.jump{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:18px}nav.jump a{color:var(--tx);background:var(--card);border:1px solid var(--line);border-radius:8px;padding:4px 10px;text-decoration:none;font-size:14px}
.pg{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin-bottom:22px}.pg h2{margin:0 0 12px;font-size:19px}.pg h2 small{color:var(--mut);font-weight:400;font-size:13px}
.grid{display:grid;gap:18px;align-items:start;grid-template-columns:1fr}
.telas{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:6px}.telas img{scroll-snap-align:start;flex:0 0 auto}
.celular .telas img{width:min(300px,78vw)}.computador .telas img{width:min(100%,900px)}
figure{margin:0}figure img{height:auto;border:1px solid var(--line);border-radius:10px;display:block}figcaption{color:var(--mut);font-size:12px;margin-top:6px}
.lst ol{padding-left:20px;margin:0}.lst li{margin-bottom:10px}.why{color:var(--mut);font-size:14px}.fix{color:var(--mut);font-size:12px}
details summary{cursor:pointer;color:var(--mut);font-size:13px}code{font-size:12px;word-break:break-all}a{color:var(--min)}
.err{border-left:3px solid var(--crit);padding:4px 10px;margin-bottom:12px}.ok{color:var(--ok);margin-top:0}
</style></head><body><main>
<h1>Teste das páginas</h1><p class="sub">Black House Props · ${when} · 5 páginas, no celular (390 px) e no computador (1366 px) · acessibilidade pelo axe-core (WCAG 2.2 AA)</p>
<div class="kpis"><div class="kpi crit"><b>${count('critical')}</b><span>pontos críticos</span></div><div class="kpi ser"><b>${count('serious')}</b><span>graves</span></div><div class="kpi mod"><b>${count('moderate')}</b><span>médios</span></div><div class="kpi min"><b>${count('minor')}</b><span>leves</span></div><div class="kpi"><b>${erros}</b><span>erros de página</span></div></div>
<h2>Do mais grave para o mais leve</h2>
<table><thead><tr><th>Problema</th><th>Peso</th><th>Lugares</th><th>Onde aparece</th></tr></thead><tbody>
${TOT.map(t => `<tr><td><b>${esc(name(t))}</b><br><span class="why">${esc(why(t))}</span></td><td>${pill(t.impact)}</td><td>${t.n}</td><td>${esc([...t.pages].join(', '))}</td></tr>`).join('') || '<tr><td colspan="4">Nenhum problema encontrado.</td></tr>'}
</tbody></table>
<nav class="jump">${res.map(r => `<a href="#${r.file.replace('#', '-')}-${r.vista}">${esc(r.nome)} · ${r.vista}</a>`).join('')}</nav>
${res.map(sec).join('')}
<p class="sub">O axe pega ~30–40% dos problemas de acessibilidade (o resto precisa de teste com leitor de tela e teclado). Fotos sem foto de jogador e sem logo de time, como o app.</p>
</main></body></html>`;
}

main().catch(e => { console.error(e); process.exit(1); });
