// O que está ligado e o que está pausado (21/12): lista ÚNICA lida pelo pipeline (scripts/ativos.mjs), pela saúde, pelos
// bots e pelo site. Para religar um método: apague a linha dele aqui (só com o "sim" do dono), commit e push.
// 14/12, pedido do dono: "pausa tudo, mantém só as estatísticas, o GREENDOG e o Foco".
export const PAUSADOS = {
  auditoria: { nome: 'Placar da verdade', desde: '2026-12-14' },
  radar: { nome: 'Radar +EV', desde: '2026-12-14' },
  under: { nome: 'Black House Under', desde: '2026-12-14' },
  ev: { nome: 'Black House +EV', desde: '2026-12-14' },
  arb: { nome: 'Arbitragem 99play × Golazo', desde: '2026-12-14' }, // parou junto: dependia do arquivo do +EV
};
export const pausado = id => PAUSADOS[id] ?? null;
const dm = d => d.slice(8, 10) + '/' + d.slice(5, 7);
export const avisoPausa = id => { const p = PAUSADOS[id]; return p ? `⏸️ <b>${p.nome}</b> está pausado desde ${dm(p.desde)}, a seu pedido.` : ''; };
export const listaPausados = () => Object.values(PAUSADOS).map(p => `${p.nome} (${dm(p.desde)})`);
