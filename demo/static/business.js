import { api, fmt, state } from "./app.js";

// Supuestos editables del caso (docs/CASO_DE_NEGOCIO.md explica cada uno)
const INPUTS = [
  { id: "contacts", label: "Contactos al mes del dominio (fraude, bloqueo, reclamos)", min: 5000, max: 150000, step: 1000, value: 40000, f: v => fmt.int(v) },
  { id: "containment", label: "Contención: resueltos sin asesor (%)", min: 20, max: 80, step: 1, value: 55, f: v => `${v} %` },
  { id: "human", label: "Costo de un contacto con asesor (S/)", min: 2, max: 12, step: 0.5, value: 4, f: v => fmt.pen(v) },
  { id: "aht", label: "Duración media de la atención humana (min)", min: 3, max: 15, step: 0.5, value: 7, f: v => `${v} min` },
  { id: "ahtCut", label: "Reducción del tiempo en casos derivados (%)", min: 0, max: 80, step: 5, value: 60, f: v => `${v} %` },
  { id: "agent", label: "Costo del agente por conversación (S/) · medido", min: 0.005, max: 0.3, step: 0.005, value: 0.03, f: v => fmt.pen(v, 3) },
  { id: "fixed", label: "Azure fijo al mes: AI Search, Cosmos, Container Apps, App Insights (S/)", min: 500, max: 8000, step: 100, value: 1400, f: v => fmt.pen(v, 0) },
  { id: "ops", label: "Operación y mejora continua del agente (S/ al mes)", min: 0, max: 30000, step: 500, value: 6000, f: v => fmt.pen(v, 0) },
  { id: "blocks", label: "Reportes de robo o pérdida al mes", min: 0, max: 20000, step: 250, value: 3000, f: v => fmt.int(v) },
  { id: "loss", label: "Pérdida evitada por bloqueo inmediato (S/ por caso)", min: 0, max: 100, step: 5, value: 15, f: v => fmt.pen(v, 0) },
];

const FACTS = [
  ["17 %", "de los reclamos del sistema financiero peruano estaban vinculados a operaciones no reconocidas (dato SBS de 2021).", "SBS, citada por Microfinanzas.pe", "https://microfinanzas.pe/la-sbs-endurece-el-estandar-ya-no-basta-con-tener-protocolos-hay-que-gestionar-el-dano-al-cliente/"],
  ["6 852", "reclamos ante Indecopi contra el sistema financiero solo en el 1T 2026: el 22,6 % de todos los reclamos del país.", "Indecopi, vía Revista Ganamás", "https://revistaganamas.com.pe/mas-de-30-mil-peruanos-reclamaron-ante-el-indecopi-en-el-primer-trimestre-de-2026/"],
  ["4 406 + 2 054", "reclamos y denuncias ante Indecopi por operaciones no reconocidas en 2023; casi la mitad de las denuncias se resolvió a favor del usuario.", "Ojo Público", "https://ojo-publico.com/4559/las-millonarias-multas-los-bancos-por-consumos-no-reconocidos"],
  ["01/06/2026", "desde esta fecha el banco asume las pérdidas por operaciones no reconocidas también en tarjetas emitidas antes de julio de 2025, salvo que pruebe responsabilidad del usuario (Res. SBS 02286-2024).", "Infobae", "https://www.infobae.com/peru/2026/03/18/sbs-a-partir-de-junio-bancos-deberan-responder-por-fraudes-en-tarjetas-de-credito-emitidas-antes-de-julio-de-2025/"],
];

const KPIS = [
  ["Tasa de contención", "Conversaciones resueltas sin asesor (informativas y consultas).", "Meta ≥ 55 % · App Insights: turnos sin pending_action"],
  ["Tiempo a bloqueo (TTB)", "Desde que el cliente reporta el robo hasta que el asesor aprueba block_card.", "Meta < 2 min · span chat.turn → chat.decision"],
  ["Tiempo de atención en derivados", "Minutos del asesor por bloqueo o reclamo que el agente ya dejó listo.", "Meta −60 % · 7 → 2,8 min"],
  ["Costo por contacto", "Mezcla del costo humano y del agente.", "Meta S/ 4,00 → S/ 0,94 (escenario base)"],
  ["Reclamos completos al primer contacto", "Con cliente, movimiento (TRX) y motivo: sin ida y vuelta.", "Meta ≥ 90 % · file_claim aprobados"],
  ["Acciones sin aprobación", "Bloqueos o reclamos ejecutados sin un asesor.", "Meta = 0 · control de diseño (HITL)"],
];

const $ = id => document.getElementById(id);

export async function initBusiness() {
  $("view-negocio").innerHTML = `
  <div class="biz-hero">
    <div class="card" style="padding:22px 24px">
      <div class="eyebrow">Caso de negocio · Perú · dominio 3</div>
      <h1>Cada minuto entre el robo y el bloqueo ahora lo paga el banco.</h1>
      <p>Desde 2025 la SBS hace responsable a la entidad de las pérdidas por operaciones no reconocidas, salvo que pruebe la responsabilidad del usuario. Desde junio de 2026 la regla alcanza a todas las tarjetas de crédito.
      Las líneas de fraude y reclamos se saturan justo cuando el cliente más necesita rapidez.</p>
      <p><b style="color:var(--text-primary)">Fraud Shield</b> atiende 24/7: explica la política con fuentes, revisa los movimientos, deja el bloqueo y el reclamo listos para que el asesor los apruebe con un clic,
      y resuelve sin asesor las consultas informativas y de estado.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
        <span class="chip intent">Usuario: cliente persona natural del Banco Demo</span><span class="chip intent">Comprador: Gerencia de Canales y Prevención de Fraude</span><span class="chip">Fuera de alcance: decidir si el reclamo procede, otros dominios y ejecutar sin asesor</span>
      </div>
    </div>
    <div class="facts">${FACTS.map(([v, k, s, u]) => `<div class="card fact"><div class="v">${v}</div><div class="k">${k}</div><div class="s"><a href="${u}" target="_blank" rel="noopener">${s}</a></div></div>`).join("")}</div>
  </div>
  <div class="calc">
    <div class="card"><div class="card-h"><h3>Supuestos (ajustables en vivo)</h3><span class="sub">escenario base: banco mediano</span></div>
      <div class="card-b" id="biz-inputs"></div></div>
    <div class="card"><div class="card-h"><h3>Impacto mensual estimado</h3><span class="sub" id="biz-src">costo del agente medido en App Insights</span></div>
      <div class="card-b">
        <div class="muted tiny">Beneficio neto al mes</div><div class="result-big" id="biz-net">—</div>
        <div class="muted" id="biz-year" style="margin-bottom:14px">—</div>
        <table class="t" id="biz-table"></table>
        <div class="tiny muted" style="margin-top:10px">Supuestos del escenario, no datos del banco: se reemplazan por los del piloto. El costo del agente por conversación sale de las trazas reales (gpt-5-mini, ${state.config?.turns_per_conversation || 2.41} turnos por conversación).</div>
      </div></div>
  </div>
  <div class="card" style="margin-top:16px"><div class="card-h"><h3>Indicadores del piloto</h3><span class="sub">cómo sabremos que funciona</span></div>
    <div class="card-b kpis">${KPIS.map(([k, d, g]) => `<div class="card kpi"><div class="k">${k}</div><div class="d">${d}</div><div class="g">${g}</div></div>`).join("")}</div></div>
  <div class="sources" style="margin-top:12px">Fuentes: ${FACTS.map(f => `<a href="${f[3]}" target="_blank" rel="noopener">${f[2]}</a>`).join(" · ")} · precios de lista de Azure OpenAI (gpt-5-mini US$ 0,25 / 2,00 por 1M tokens).</div>`;

  const box = $("biz-inputs");
  INPUTS.forEach(input => {
    box.insertAdjacentHTML("beforeend", `<div class="field"><label for="b-${input.id}">${input.label}</label><output id="o-${input.id}"></output>
      <input type="range" id="b-${input.id}" min="${input.min}" max="${input.max}" step="${input.step}" value="${input.value}"></div>`);
  });
  INPUTS.forEach(input => $(`b-${input.id}`).addEventListener("input", compute));
  compute();
  // costo real por conversación desde las trazas (últimos 30 días)
  try {
    const m = await api("/api/metrics?hours=720");
    const pen = (m.kpi.cost_1000_conv_usd / 1000) * m.pricing.usd_pen;
    if (pen > 0) { $("b-agent").value = Math.max(0.005, Math.round(pen * 1000 / 5) * 5 / 1000 + 0.005).toFixed(3); compute(); }
    $("biz-src").textContent = `agente: ${fmt.pen(pen, 3)} por conversación (LLM, 30 días) + margen para guardrail y embeddings`;
  } catch { $("biz-src").textContent = "sin App Insights: costo del agente supuesto"; }
}

function compute() {
  const v = Object.fromEntries(INPUTS.map(i => [i.id, Number($(`b-${i.id}`).value)]));
  INPUTS.forEach(i => { $(`o-${i.id}`).textContent = i.f(v[i.id]); });
  const contained = v.contacts * v.containment / 100;
  const derived = v.contacts - contained;
  const saveContain = contained * v.human;
  const saveAht = derived * v.human * v.ahtCut / 100;
  const lossAvoided = v.blocks * v.loss;
  const costAgent = v.contacts * v.agent;
  const costs = costAgent + v.fixed + v.ops;
  const gross = saveContain + saveAht + lossAvoided;
  const net = gross - costs;
  const hours = (contained * v.aht + derived * v.aht * v.ahtCut / 100) / 60;
  const blended = (derived * v.human * (1 - v.ahtCut / 100) + costAgent + v.fixed + v.ops) / v.contacts;
  $("biz-net").textContent = fmt.pen(net, 0);
  $("biz-net").style.color = net >= 0 ? "var(--good-text)" : "#ff8a8b";
  $("biz-year").textContent = `${fmt.pen(net * 12, 0)} al año · ROI ${costs ? Math.round(net / costs * 100) / 100 : "—"}× sobre el costo del agente`;
  $("biz-table").innerHTML = [
    ["Contactos resueltos sin asesor", fmt.int(contained)],
    ["Ahorro por contención", fmt.pen(saveContain, 0)],
    ["Ahorro de tiempo en casos derivados", fmt.pen(saveAht, 0)],
    ["Pérdida por fraude evitada (bloqueo inmediato)", fmt.pen(lossAvoided, 0)],
    ["Costo del agente (variable + Azure fijo + operación)", `− ${fmt.pen(costs, 0)}`],
    ["Horas de asesor liberadas", `${fmt.int(hours)} h · ≈ ${(hours / 160).toFixed(1)} FTE`],
    ["Costo por contacto (antes → después)", `${fmt.pen(v.human)} → ${fmt.pen(blended)}`],
  ].map(([k, val]) => `<tr><td>${k}</td><td class="num"><b>${val}</b></td></tr>`).join("");
}
