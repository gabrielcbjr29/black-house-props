// Tela de entrada (30/11, exemplo 1 aprovado pelo dono, com a abertura trocada a pedido dele):
// escuro, uma bola sobe e cai no meio da quadra; no quique a quadra acende do centro para fora (onda verde),
// os holofotes ligam e os botões aparecem. Depois a câmera fica viva com o dedo/mouse.
// Three.js do próprio app (public/vendor/three). Sem WebGL: não monta (a página já tem fundo e botões).
// Com "reduzir movimento": abre direto na quadra acesa, sem a bola.
const calmo = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const tem3d = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
const ease = x => { x = Math.min(1, Math.max(0, x)); return x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };

export async function montaEntrada(box, { onPronto, url = './vendor/three/three.module.min.js' } = {}) {
  if (!tem3d || !box) { onPronto?.(); return null; }
  const THREE = await import(url);
  const leve = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
  const canvas = document.createElement('canvas'); canvas.className = 'c3d'; canvas.setAttribute('aria-hidden', 'true'); box.prepend(canvas);
  const r = new THREE.WebGLRenderer({ canvas, antialias: !leve, powerPreference: 'low-power' });
  r.setPixelRatio(Math.min(leve ? 1.5 : 1.75, devicePixelRatio || 1)); r.toneMapping = THREE.ACESFilmicToneMapping; r.outputColorSpace = THREE.SRGBColorSpace; r.setClearColor(0x050605);
  const sc = new THREE.Scene(); sc.fog = new THREE.Fog(0x050605, 60, 190);
  const cam = new THREE.PerspectiveCamera(42, 1, .1, 500);

  // quadra 94 x 50 pés, comprimento no eixo z, com a revelação em onda a partir do centro
  const S = 20, W = 50 * S, H = 94 * S, c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  g.fillStyle = '#131714'; g.fillRect(0, 0, W, H); for (let i = 0; i < W / 12; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,.025)' : 'rgba(0,0,0,.2)'; g.fillRect(i * 12, 0, 1, H); }
  g.strokeStyle = '#7C8A82'; g.lineWidth = 5; g.strokeRect(3, 3, W - 6, H - 6); g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke(); g.beginPath(); g.arc(W / 2, H / 2, 6 * S, 0, Math.PI * 2); g.stroke();
  for (const sd of [0, 1]) { g.save(); if (sd) { g.translate(0, H); g.scale(1, -1); }
    g.fillStyle = 'rgba(45,180,110,.12)'; g.fillRect(17 * S, 0, 16 * S, 19 * S); g.strokeRect(17 * S, 0, 16 * S, 19 * S); g.beginPath(); g.arc(25 * S, 19 * S, 6 * S, 0, Math.PI * 2); g.stroke();
    const a = Math.acos(22 / 23.75); g.beginPath(); g.moveTo(3 * S, 0); g.lineTo(3 * S, 14 * S); g.arc(25 * S, 5.25 * S, 23.75 * S, Math.PI - a, a, true); g.lineTo(47 * S, 0); g.stroke(); g.restore(); }
  g.save(); g.translate(W / 2, H / 2); g.rotate(-Math.PI / 2); g.fillStyle = 'rgba(69,207,136,.2)'; g.font = '800 150px Manrope, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('BH', 0, 6); g.restore();
  const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.anisotropy = leve ? 4 : 8;
  const U = { uR: { value: calmo() ? 200 : 0 }, uG: { value: 0 } };
  const pisoM = new THREE.MeshStandardMaterial({ map: tx, roughness: .5, emissive: 0xffffff, emissiveMap: tx, emissiveIntensity: .22 });
  pisoM.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = 'varying vec3 vW;\n' + sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\n  vW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = 'uniform float uR; uniform float uG; varying vec3 vW;\n' + sh.fragmentShader.replace('#include <dithering_fragment>',
      '#include <dithering_fragment>\n  float d = length(vW.xz);\n  gl_FragColor.rgb *= smoothstep(uR, uR - 7.0, d);\n  gl_FragColor.rgb += vec3(0.27, 0.81, 0.53) * uG * smoothstep(2.2, 0.0, abs(d - uR));');
  };
  const piso = new THREE.Mesh(new THREE.PlaneGeometry(50, 94), pisoM); piso.rotation.x = -Math.PI / 2; sc.add(piso);
  // tabelas e aros
  const cestas = new THREE.Group();
  for (const z of [-47]) { const sd = Math.sign(z); // só a cesta do fundo: a da frente tapava a quadra
    const tab = new THREE.Mesh(new THREE.BoxGeometry(6, 3.5, .2), new THREE.MeshStandardMaterial({ color: 0x1A1F1C, emissive: 0x2DB46E, emissiveIntensity: .12, transparent: true, opacity: .85 })); tab.position.set(0, 11.5, z - sd * 1.2);
    const aro = new THREE.Mesh(new THREE.TorusGeometry(.75, .07, 10, 32), new THREE.MeshBasicMaterial({ color: 0xFF7A3D })); aro.rotation.x = Math.PI / 2; aro.position.set(0, 10, z - sd * 2);
    cestas.add(tab, aro); }
  sc.add(cestas);
  // poeira no ar
  const N = leve ? 160 : 300, pg = new THREE.BufferGeometry(), pp = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { pp[i * 3] = (Math.random() - .5) * 90; pp[i * 3 + 1] = Math.random() * 34; pp[i * 3 + 2] = (Math.random() - .5) * 120; }
  pg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
  const poeira = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0xA6F0C8, size: .3, transparent: true, opacity: 0, depthWrite: false })); sc.add(poeira);
  const amb = new THREE.AmbientLight(0xffffff, .04); sc.add(amb);
  const spots = [[-14, -20], [14, -20], [-14, 20], [14, 20], [0, 0]].map(([x, z]) => { const s = new THREE.SpotLight(0xE6FFF0, 0, 120, .45, .6, 1.1); s.position.set(x, 46, z); s.target.position.set(x * .6, 0, z * .7); sc.add(s, s.target); return s; });
  // a bola (gomos desenhados)
  const bc = document.createElement('canvas'); bc.width = 512; bc.height = 256; const bg = bc.getContext('2d');
  bg.fillStyle = '#D9621F'; bg.fillRect(0, 0, 512, 256); for (let i = 0; i < 2500; i++) { bg.fillStyle = `rgba(0,0,0,${Math.random() * .12})`; bg.fillRect(Math.random() * 512, Math.random() * 256, 2, 2); }
  bg.strokeStyle = '#1B0E06'; bg.lineWidth = 7; bg.beginPath(); bg.moveTo(0, 128); bg.lineTo(512, 128); bg.stroke();
  for (const x of [128, 384]) { bg.beginPath(); bg.moveTo(x, 0); bg.lineTo(x, 256); bg.stroke(); }
  bg.beginPath(); bg.ellipse(0, 128, 90, 128, 0, -Math.PI / 2, Math.PI / 2); bg.stroke(); bg.beginPath(); bg.ellipse(512, 128, 90, 128, 0, Math.PI / 2, Math.PI * 1.5); bg.stroke();
  const btx = new THREE.CanvasTexture(bc); btx.colorSpace = THREE.SRGBColorSpace;
  const bola = new THREE.Mesh(new THREE.SphereGeometry(.9, 32, 20), new THREE.MeshStandardMaterial({ map: btx, roughness: .75, emissive: 0xD9621F, emissiveMap: btx, emissiveIntensity: .12 })); sc.add(bola);
  const luzBola = new THREE.PointLight(0xFFE2C4, 60, 18, 1.6); sc.add(luzBola);
  const sombra = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: .5, depthWrite: false })); sombra.rotation.x = -Math.PI / 2; sombra.position.y = .02; sc.add(sombra);

  // trajetória: sobe da mão, cai no centro (t = 1,9 s), quica três vezes e rola para fora
  const GV = 46, R0 = .9, Z0 = 6, quiques = [8.5, 2.6, .8];
  const tSob = Math.sqrt(2 * (21 - 2) / GV), tDes = Math.sqrt(2 * (21 - R0) / GV), T1 = tSob + tDes;
  const fases = []; let t = T1; for (const h of quiques) { const d = 2 * Math.sqrt(2 * h / GV); fases.push([t, d, h]); t += d; }
  const TFIM = t;
  const bolaEm = s => { // posição da bola no tempo s
    if (s < tSob) { const v = Math.sqrt(2 * GV * (21 - 2)); return [0, 2 + v * s - GV * s * s / 2, Z0 * (1 - s / T1)]; }
    if (s < T1) { const u = s - tSob; return [0, 21 - GV * u * u / 2, Z0 * (1 - s / T1)]; }
    for (const [a, d, h] of fases) if (s < a + d) { const u = s - a, v = Math.sqrt(2 * GV * h); return [(s - T1) * -2.2, R0 + v * u - GV * u * u / 2, (s - T1) * 1.4]; }
    const u = s - TFIM; return [(TFIM - T1) * -2.2 - u * 2.2 * Math.exp(-u * .6), R0, (TFIM - T1) * 1.4 + u * 1.4 * Math.exp(-u * .6)];
  };
  const camA = new THREE.Vector3(0, 7, 30), olhoA = new THREE.Vector3(0, 9, 0), camB = new THREE.Vector3(0, 30, 74), olhoB = new THREE.Vector3(0, 0, -6), p = new THREE.Vector3(), o = new THREE.Vector3();
  const ptr = { x: 0, y: 0 }; const mv = e => { ptr.x = e.clientX / innerWidth * 2 - 1; ptr.y = e.clientY / innerHeight * 2 - 1; }; addEventListener('pointermove', mv, { passive: true });
  let t0 = performance.now(), pronto = false, raf = 0, vis = true;
  const tam = () => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; r.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < 700 ? 52 : 42; cam.updateProjectionMatrix(); };
  const quadro = now => {
    raf = 0; const s = calmo() ? 99 : (now - t0) / 1000;
    const [bx, by, bz] = bolaEm(s); const amassa = s > T1 - .04 && s < T1 + .08 ? .78 : 1;
    bola.position.set(bx, by * (amassa < 1 ? 1 : 1), bz); bola.scale.set(1 / Math.sqrt(amassa), amassa, 1 / Math.sqrt(amassa)); bola.rotation.x -= s < TFIM + 3 ? .09 : 0; bola.rotation.z += s > T1 ? .05 * Math.exp(-(s - T1)) : 0;
    sombra.position.set(bx, .02, bz); sombra.scale.setScalar(.6 + Math.min(1, 6 / (by + 4))); sombra.material.opacity = .55 * Math.min(1, 4 / (by + 1));
    luzBola.position.set(bx + 2, by + 5, bz + 6); luzBola.intensity = 60 * (1 - ease((s - T1 - .4) / 1.2) * .85);
    // quadra acende em onda a partir do quique
    const k = Math.max(0, s - T1); U.uR.value = calmo() ? 200 : k <= 0 ? 0 : 70 * (1 - Math.exp(-k * .9)) + k * 5; U.uG.value = k > 0 ? Math.max(0, 1 - k / 2.2) : 0;
    const luz = calmo() ? 1 : ease((s - T1 - .15) / 1.1); spots.forEach((sp, i) => { sp.intensity = 1900 * luz * (i === 4 ? .6 : 1); }); amb.intensity = .04 + luz * .3; poeira.material.opacity = .5 * luz;
    cestas.visible = luz > .05;
    if (!pronto && (calmo() || s > T1 + .35)) { pronto = true; onPronto?.(); }
    // câmera: perto da bola na subida, abre para a quadra depois do quique
    const kc = calmo() ? 1 : ease((s - T1 + .1) / 1.8); p.lerpVectors(camA, camB, kc); o.lerpVectors(olhoA, olhoB, kc);
    if (kc < 1 && s < T1) { o.y = Math.max(4, by * .55 + 2); }
    p.x += ptr.x * 6 * kc; p.y += -ptr.y * 3 * kc; poeira.rotation.y = s * .02;
    cam.position.copy(p); cam.lookAt(o); r.render(sc, cam);
    if (vis && !document.hidden && !(calmo() && pronto)) raf = requestAnimationFrame(quadro);
  };
  const toca = () => { if (!raf) raf = requestAnimationFrame(quadro); };
  const ro = new ResizeObserver(() => { tam(); toca(); }); ro.observe(box);
  const io = new IntersectionObserver(es => { vis = es[0].isIntersecting; if (vis) toca(); }); io.observe(box);
  const vc = () => { if (!document.hidden) toca(); }; document.addEventListener('visibilitychange', vc);
  tam(); toca();
  return {
    repetir: () => { t0 = performance.now(); pronto = false; toca(); },
    pular: () => { t0 = performance.now() - (TFIM + 4) * 1000; toca(); },
    parar: () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); removeEventListener('pointermove', mv); document.removeEventListener('visibilitychange', vc);
      sc.traverse(m => { m.geometry?.dispose(); for (const x of [].concat(m.material || [])) { x.map?.dispose(); x.emissiveMap?.dispose(); x.dispose(); } }); r.dispose(); canvas.remove(); },
  };
}
