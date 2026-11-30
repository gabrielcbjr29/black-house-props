// Cenas 3D das abas (30/11, aprovadas pelo dono): Jogos = quadra nas cores dos dois times (opção A);
// Jogador = mapa de arremessos em colunas (opção A); Tendências = figurinhas flutuando ao fundo (opção C).
// Mesmo Three.js do topo das Props (public/vendor/three, r181). Sem WebGL: não monta (a página tem fundo próprio).
// Com "reduzir movimento": desenha um quadro parado. Pausa fora da tela e com a aba escondida.
let THREE = null;
const carrega = async () => THREE ??= await import('./vendor/three/three.module.min.js');
const calmo = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
export const tem3d = (() => { try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch { return false; } })();
const ease = x => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

function base(box, { fov = 38, pos = [0, 8, 12], look = [0, 0, 0] } = {}) {
  const canvas = document.createElement('canvas'); canvas.className = 'c3d'; canvas.setAttribute('aria-hidden', 'true'); box.prepend(canvas);
  const leve = matchMedia('(max-width: 760px), (pointer: coarse)').matches;
  const r = new THREE.WebGLRenderer({ canvas, antialias: !leve, alpha: true, powerPreference: 'low-power' });
  r.setPixelRatio(Math.min(leve ? 1.5 : 1.75, devicePixelRatio || 1)); r.toneMapping = THREE.ACESFilmicToneMapping; r.outputColorSpace = THREE.SRGBColorSpace;
  const sc = new THREE.Scene(), cam = new THREE.PerspectiveCamera(fov, 1, .1, 400); cam.position.set(...pos); cam.lookAt(...look);
  const o = { r, sc, cam, canvas, tick: null, leve };
  let raf = 0, vis = true, t0 = performance.now();
  const tam = () => { const w = box.clientWidth, h = box.clientHeight; if (!w || !h) return; r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); };
  const quadro = now => { raf = 0; o.tick?.(calmo() ? 4 : (now - t0) / 1000); r.render(sc, cam); if (!calmo() && vis && !document.hidden) raf = requestAnimationFrame(quadro); };
  const toca = () => { if (!raf) raf = requestAnimationFrame(quadro); };
  const ro = new ResizeObserver(() => { tam(); toca(); }); ro.observe(box);
  const io = new IntersectionObserver(es => { vis = es[0].isIntersecting; if (vis) toca(); }); io.observe(box);
  const vc = () => { if (!document.hidden) toca(); }; document.addEventListener('visibilitychange', vc);
  o.toca = toca;
  o.parar = () => { cancelAnimationFrame(raf); raf = 0; ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', vc);
    sc.traverse(m => { m.geometry?.dispose(); for (const x of [].concat(m.material || [])) { x.map?.dispose(); x.emissiveMap?.dispose(); x.dispose(); } }); r.dispose(); canvas.remove(); };
  tam(); toca(); return o;
}
function quadraTex(meia) {
  const S = 20, W = meia ? 50 * S : 94 * S, H = meia ? 47 * S : 50 * S, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d');
  g.fillStyle = '#121513'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < H / 12; i++) { g.fillStyle = i % 2 ? 'rgba(255,255,255,.025)' : 'rgba(0,0,0,.2)'; g.fillRect(0, i * 12, W, 1); }
  g.strokeStyle = '#7C8A82'; g.lineWidth = 5; g.lineCap = 'round';
  if (!meia) {
    g.strokeRect(3, 3, W - 6, H - 6); g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H); g.stroke(); g.beginPath(); g.arc(W / 2, H / 2, 6 * S, 0, Math.PI * 2); g.stroke();
    for (const sd of [0, 1]) { g.save(); if (sd) { g.translate(W, 0); g.scale(-1, 1); }
      g.strokeRect(0, 17 * S, 19 * S, 16 * S); g.beginPath(); g.arc(19 * S, 25 * S, 6 * S, 0, Math.PI * 2); g.stroke();
      const a = Math.atan2(22, 8.95); g.beginPath(); g.moveTo(0, 3 * S); g.lineTo(14.2 * S, 3 * S); g.arc(5.25 * S, 25 * S, 23.75 * S, -a, a); g.lineTo(0, 47 * S); g.stroke(); g.restore(); }
    g.fillStyle = 'rgba(69,207,136,.18)'; g.font = '800 130px Manrope, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('BH', W / 2, H / 2 + 4);
  } else { // aro embaixo (linha de fundo em H), meio da quadra em cima
    const hy = H - 5.25 * S, cx = W / 2;
    g.strokeRect(3, 3, W - 6, H - 6); g.strokeRect(cx - 8 * S, H - 19 * S, 16 * S, 19 * S); g.beginPath(); g.arc(cx, H - 19 * S, 6 * S, 0, Math.PI * 2); g.stroke();
    const a = Math.acos(22 / 23.75); g.beginPath(); g.moveTo(3 * S, H); g.lineTo(3 * S, H - 14 * S); g.arc(cx, hy, 23.75 * S, Math.PI + a, -a); g.lineTo(47 * S, H); g.stroke();
    g.beginPath(); g.arc(cx, hy, 4 * S, Math.PI, 0); g.stroke(); g.beginPath(); g.arc(cx, 0, 6 * S, 0, Math.PI); g.stroke();
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

/* Jogos: a quadra se pinta com as cores dos dois times; o aro de cada lado acende na cor do time */
export async function montaJogos(box, ca, ch) {
  if (!tem3d || !box) return null; await carrega();
  const o = base(box, { fov: 34, pos: [0, 44, 66] }); o.sc.fog = new THREE.Fog(0x050605, 70, 150);
  const tx = quadraTex(false);
  const piso = new THREE.Mesh(new THREE.PlaneGeometry(94, 50), new THREE.MeshStandardMaterial({ map: tx, roughness: .55, metalness: .1, emissive: 0xffffff, emissiveMap: tx, emissiveIntensity: .35 }));
  piso.rotation.x = -Math.PI / 2; o.sc.add(piso, new THREE.AmbientLight(0xffffff, .35));
  const cores = [new THREE.Color(ca), new THREE.Color(ch)], alvo = cores.map(c => c.clone());
  const metades = [-1, 1].map((sd, i) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(47, 50), new THREE.MeshBasicMaterial({ color: cores[i], transparent: true, opacity: .3, blending: THREE.AdditiveBlending, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(sd * 23.5, .05, 0); o.sc.add(m); return m; });
  const luzes = [-1, 1].map((sd, i) => { const l = new THREE.SpotLight(cores[i], 900, 120, .55, .6, 1.4); l.position.set(sd * 30, 40, 10); l.target.position.set(sd * 30, 0, 0); o.sc.add(l, l.target); return l; });
  const aros = [-1, 1].map((sd, i) => { const m = new THREE.Mesh(new THREE.TorusGeometry(1.6, .22, 12, 40), new THREE.MeshBasicMaterial({ color: cores[i] }));
    m.position.set(sd * 41.75, 10, 0); m.rotation.x = Math.PI / 2;
    const tab = new THREE.Mesh(new THREE.BoxGeometry(.3, 3.5, 6), new THREE.MeshStandardMaterial({ color: 0x222826, emissive: cores[i], emissiveIntensity: .25 })); tab.position.set(sd * 43.5, 11.5, 0); o.sc.add(m, tab); return m; });
  const N = o.leve ? 140 : 260, pg = new THREE.BufferGeometry(), pp = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { pp[i * 3] = (Math.random() - .5) * 100; pp[i * 3 + 1] = Math.random() * 30; pp[i * 3 + 2] = (Math.random() - .5) * 60; }
  pg.setAttribute('position', new THREE.BufferAttribute(pp, 3));
  const poeira = new THREE.Points(pg, new THREE.PointsMaterial({ color: 0x9fe8bf, size: .35, transparent: true, opacity: .45, depthWrite: false })); o.sc.add(poeira);
  o.tick = t => {
    for (let i = 0; i < 2; i++) { cores[i].lerp(alvo[i], calmo() ? 1 : .06); metades[i].material.color.copy(cores[i]); luzes[i].color.copy(cores[i]); aros[i].material.color.copy(cores[i]).multiplyScalar(1.6); }
    const a = Math.sin(t * .12) * .5; o.cam.position.set(Math.sin(a) * 74, 40, Math.cos(a) * 74); o.cam.lookAt(0, 0, 0);
    poeira.rotation.y = t * .02; aros.forEach((m, i) => m.scale.setScalar(1 + .08 * Math.sin(t * 3 + i * Math.PI)));
  };
  return { setGame: (a, h) => { alvo[0].set(a); alvo[1].set(h); o.toca(); }, parar: o.parar };
}

/* Jogador: colunas na meia quadra. pontos = [{ x, y, ok, h }] em pés da ESPN (aro em (25, 0)); ok = verde e alto, senão disco */
export async function montaArremessos(box, pontos, { cor = 0x2DB46E, erro = 0x7A2A24 } = {}) {
  if (!tem3d || !box) return null; await carrega();
  const o = base(box, { fov: 40, pos: [0, 38, 50], look: [0, 0, 9] });
  o.sc.add(new THREE.AmbientLight(0xffffff, .55)); const d = new THREE.DirectionalLight(0xffffff, 1.5); d.position.set(-10, 30, 20); o.sc.add(d);
  const piso = new THREE.Mesh(new THREE.PlaneGeometry(50, 47), new THREE.MeshStandardMaterial({ map: quadraTex(true), roughness: .6 })); piso.rotation.x = -Math.PI / 2; o.sc.add(piso);
  const aro = new THREE.Mesh(new THREE.TorusGeometry(.9, .12, 10, 30), new THREE.MeshBasicMaterial({ color: 0xFF7A3D })); aro.rotation.x = Math.PI / 2; aro.position.set(0, 3, 23.5 - 5.25); o.sc.add(aro);
  const pos = p => [p.x - 25, 23.5 - (p.y + 5.25)];
  const bons = pontos.filter(p => p.ok && p.x != null), maus = pontos.filter(p => !p.ok && p.x != null);
  const M = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s3 = new THREE.Vector3();
  const imC = new THREE.InstancedMesh(new THREE.CylinderGeometry(.42, .42, 1, 10), new THREE.MeshStandardMaterial({ color: cor, emissive: cor, emissiveIntensity: .45, roughness: .3 }), Math.max(1, bons.length));
  const imE = new THREE.InstancedMesh(new THREE.CylinderGeometry(.38, .38, .12, 10), new THREE.MeshBasicMaterial({ color: erro, transparent: true, opacity: .85 }), Math.max(1, maus.length));
  imC.count = bons.length; imE.count = maus.length; o.sc.add(imC, imE);
  maus.forEach((p, i) => { const [x, z] = pos(p); M.compose(v.set(x, .07, z), q, s3.set(1, 1, 1)); imE.setMatrixAt(i, M); });
  const ang = { a: 0, da: 0 }; let x0 = null; const c = o.canvas;
  c.style.touchAction = 'pan-y'; c.style.cursor = 'grab';
  c.addEventListener('pointerdown', e => { x0 = e.clientX; }); c.addEventListener('pointermove', e => { if (x0 == null) return; ang.da += (e.clientX - x0) * .008; x0 = e.clientX; o.toca(); });
  const solta = () => { x0 = null; }; c.addEventListener('pointerup', solta); c.addEventListener('pointercancel', solta); c.addEventListener('pointerleave', solta);
  let cresceu = false;
  o.tick = t => {
    if (!cresceu) { bons.forEach((p, i) => { const [x, z] = pos(p), h = (p.h || 2.6) * ease((t - (i % 40) * .03) / .9) + .001; M.compose(v.set(x, h / 2, z), q, s3.set(1, h, 1)); imC.setMatrixAt(i, M); }); imC.instanceMatrix.needsUpdate = true; if (t > 3.5) cresceu = true; }
    ang.a += ang.da * .12; ang.da *= .88; const a = ang.a + Math.sin(t * .1) * .35;
    o.cam.position.set(Math.sin(a) * 50, 38, Math.cos(a) * 50); o.cam.lookAt(0, 0, 9);
  };
  return { parar: o.parar };
}

/* Tendências: figurinhas nas cores dos times flutuando ao fundo */
export async function montaAlbum(box, cores) {
  if (!tem3d || !box || !cores.length) return null; await carrega();
  const o = base(box, { fov: 50, pos: [0, 0, 16] }); o.sc.fog = new THREE.Fog(0x07080A, 10, 34);
  const cartas = [];
  for (let i = 0; i < (o.leve ? 16 : 26); i++) {
    const cv = document.createElement('canvas'); cv.width = 160; cv.height = 220; const g = cv.getContext('2d'), c = cores[i % cores.length];
    const gr = g.createLinearGradient(0, 0, 160, 220); gr.addColorStop(0, c); gr.addColorStop(1, '#050505'); g.fillStyle = gr; g.beginPath(); g.roundRect(4, 4, 152, 212, 18); g.fill();
    g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 3; g.stroke();
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.2), new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: .7, side: THREE.DoubleSide, depthWrite: false }));
    m.userData = { x: (Math.random() - .5) * 24, y: (Math.random() - .5) * 20, z: -Math.random() * 16, v: .25 + Math.random() * .5, r: (Math.random() - .5) * 1.4 };
    o.sc.add(m); cartas.push(m);
  }
  o.tick = t => { for (const m of cartas) { const u = m.userData; m.position.set(u.x + Math.sin(t * .3 + u.r) * .6, ((u.y + t * u.v + 10) % 20) - 10, u.z); m.rotation.set(Math.sin(t * .4 + u.r) * .5, t * u.r * .5, Math.cos(t * .3 + u.r) * .3); } };
  return { parar: o.parar };
}
