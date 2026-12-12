import { api, fmt, INTENT, openTrace } from "./app.js";
import { hbars, legend, vstack } from "./charts.js";

const C = { s1: "#338ced", s2: "#e76624", s3: "#00a888", critical: "#e5675f" };
const dash = { hours: 168, timer: null, loading: false };
const $ = id => document.getElementById(id);

export function initDashboard() {
  $("range").querySelectorAll("button").forEach(b => b.addEventListener("click", () => {
    $("range").querySelectorAll("button").forEach(x => x.classList.toggle("on", x === b));
    dash.hours = Number(b.dataset.h); refreshDashboard(true);
  }));
  $("only-failed").addEventListener("change", () => loadTurns());
  $("auto").addEventListener("change", schedule);
  $("tiles").innerHTML = Array(6).fill(`<div class="card tile"><div class="skeleton" style="height:58px"></div></div>`).join("");
  schedule();
}

function schedule() {
  clearInterval(dash.timer);
  if ($("auto").checked) dash.timer = setInterval(() => { if (location.hash === "#dashboard") refreshDashboard(); }, 30000);
}

export async function refreshDashboard() {
  if (dash.loading) return;
  dash.loading = true;
  try {
    const m = await api(`/api/metrics?hours=${dash.hours}`);
    render(m);
    $("updated").textContent = `actualizado ${new Date().toLocaleTimeString("es-PE")}`;
  } catch (e) {
    $("tiles").innerHTML = `<div class="card err" style="grid-column:1/-1">No se pudo leer App Insights: ${e.message}. Revisa tu az login y el rol de lectura sobre appi-team-08.</div>`;
  }
  dash.loading = false;
  loadTurns();
}

function tile(k, v, d, unit = "") { return `<div class="card tile"><div class="k">${k}</div><div class="v">${v}${unit ? `<small>${unit}</small>` : ""}</div><div class="d">${d}</div></div>`; }

function render(m) {
  const k = m.kpi, p = m.pricing;
  const approve = m.decisions.filter(d => d.decision === "approve").reduce((a, d) => a + d.n, 0);
  const reject = m.decisions.filter(d => d.decision === "reject").reduce((a, d) => a + d.n, 0);
  const blockedIn = m.guardrails.find(g => g.layer === "guardrail.input")?.blocked || 0;
  $("tiles").innerHTML = [
    tile("Turnos atendidos", fmt.int(k.turns), `${fmt.pct(k.success_rate)} sin error · ${fmt.int(k.cited)} con citas`),
    tile("Latencia p50 / p95", `${fmt.s(k.p50)}`, `p95 ${fmt.s(k.p95)} · span chat.turn`),
    tile("Tokens por turno", fmt.int(k.avg_in), `entrada · ${fmt.int(k.avg_out)} de salida`),
    tile("Costo por 1 000 conversaciones", fmt.usd(k.cost_1000_conv_usd, 2), `${fmt.pen(k.cost_1000_conv_usd * p.usd_pen)} · ${p.turns_per_conversation} turnos/conv · gpt-5-mini`),
    tile("Acciones sensibles", fmt.int(k.pending), `quedaron pendientes · asesor: ${approve} aprobadas, ${reject} rechazadas`),
    tile("Ataques bloqueados", fmt.int(k.blocked), `${blockedIn} en la entrada · 0 tokens gastados`),
  ].join("");

  // turnos en el tiempo
  const series = m.series.map(r => {
    const d = new Date(r.bucket);
    const label = dash.hours <= 48 ? d.toLocaleTimeString("es-PE", { hour: "2-digit" }) : d.toLocaleDateString("es-PE", { day: "2-digit", month: "short" });
    return { label, ok: r.turns - r.errors, errors: r.errors, when: d, extra: [["p95", fmt.s(r.p95)]] };
  });
  const sSeries = [{ key: "ok", label: "Atendidos", color: C.s1 }, { key: "errors", label: "Fallidos", color: C.critical }];
  legend($("lg-series"), sSeries);
  vstack($("ch-series"), series, sSeries, { fmt: v => Math.round(v), tipTitle: r => r.when.toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) });

  // latencia por intención
  const iSeries = [{ key: "p50", label: "p50", color: C.s1 }, { key: "p95", label: "p95", color: C.s2 }];
  legend($("lg-intent"), iSeries);
  hbars($("ch-intent"), m.intents.map(r => ({ label: INTENT[r.intent] || r.intent, p50: r.p50, p95: r.p95, extra: [["turnos", r.n]] })), iSeries, { fmt: fmt.s });

  // dónde se va el tiempo
  hbars($("ch-components"), m.components.map(r => ({ label: r.component, v: r.per_turn, extra: [["llamadas", fmt.int(r.calls)], ["p95 por llamada", fmt.ms(r.p95)]] })),
    [{ key: "v", label: "ms por turno", color: C.s1 }], { fmt: fmt.ms, labelWidth: 170 });

  // tokens por intención
  const tSeries = [{ key: "tin", label: "Entrada", color: C.s1 }, { key: "tout", label: "Salida", color: C.s3 }];
  legend($("lg-tokens"), tSeries);
  hbars($("ch-tokens"), m.intents.map(r => ({ label: INTENT[r.intent] || r.intent, tin: r.tin, tout: r.tout,
    extra: [["costo/turno", fmt.usd((r.tin * p.in + r.tout * p.out) / 1e6, 5)]] })), tSeries, { fmt: fmt.int });

  // tools
  $("tools").innerHTML = m.tools.length ? `<table class="t"><tr><th>tool</th><th>estado</th><th class="num">n</th><th class="num">p95</th></tr>${m.tools.map(t =>
    `<tr><td class="mono">${t.tool}</td><td>${statusChip(t.status)}</td><td class="num">${t.n}</td><td class="num">${fmt.ms(t.p95)}</td></tr>`).join("")}</table>` : `<div class="muted tiny">Sin llamadas a tools en el rango.</div>`;

  $("hitl").innerHTML = `<table class="t"><tr><th>decisión</th><th>resultado</th><th class="num">n</th></tr>${m.decisions.map(d =>
    `<tr><td>${d.decision === "approve" ? "aprobar" : "rechazar"}</td><td>${String(d.success) === "True" || d.success === true ? '<span class="chip ok">✓ ok</span>' : '<span class="chip bad">✕ error</span>'}</td><td class="num">${d.n}</td></tr>`).join("") || '<tr><td colspan="3" class="muted">Sin decisiones</td></tr>'}</table>
    <div class="tiny muted" style="margin-top:6px">Un error aquí es el 404 controlado: action_id inexistente o ya resuelto.</div>`;

  $("guards").innerHTML = `<table class="t"><tr><th>capa</th><th class="num">revisiones</th><th class="num">bloqueos</th><th class="num">p50</th></tr>${m.guardrails.map(g =>
    `<tr><td>${g.layer === "guardrail.input" ? "entrada" : "salida"}</td><td class="num">${g.checks}</td><td class="num">${g.blocked}</td><td class="num">${fmt.ms(g.p50)}</td></tr>`).join("")}</table>
    ${m.flagged.length ? `<div style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap">${m.flagged.map(f => `<span class="chip bad">${f.flagged || "—"} · ${f.n}</span>`).join("")}</div>` : ""}`;

  $("errors").innerHTML = m.errors.length ? m.errors.map(e => `<div style="display:flex;justify-content:space-between;padding:4px 0"><span class="chip bad">${e.error || "sin clasificar"}</span><b>${e.n}</b></div>`).join("")
    + `<div class="tiny muted" style="margin-top:6px">upstream = Foundry o el MCP no respondieron: el cliente ve un error controlado (HTTP 502), nunca una respuesta inventada.</div>`
    : `<div class="muted tiny">Sin errores en el rango.</div>`;

  $("cost-note").innerHTML = `Costo estimado con precios de lista de Azure OpenAI (Global Standard) para gpt-5-mini: US$ ${p.in} por 1M tokens de entrada y US$ ${p.out} por 1M de salida; tipo de cambio S/ ${p.usd_pen} por dólar (supuesto).
    Una conversación promedio tiene ${p.turns_per_conversation} turnos (golden set de conversaciones S11). No incluye embeddings (≈20 tokens por pregunta, despreciable), decision-1 ni costos fijos de AI Search, Cosmos DB y Container Apps.
    Fuente de datos: tablas dependencies de App Insights (span chat.turn y sus hijos), consultadas en vivo con KQL.`;
}

function statusChip(s) {
  const map = { ok: ["ok", "ok"], error: ["error", "bad"], pending_approval: ["pendiente", "warn"], rejected: ["rechazada", "bad"] };
  const [l, c] = map[s] || [s, ""];
  return `<span class="chip ${c}">${l}</span>`;
}

async function loadTurns() {
  try {
    const rows = await api(`/api/turns?hours=${dash.hours}&only_failed=${$("only-failed").checked}`);
    $("turns").innerHTML = `<table class="t"><tr><th>hora</th><th>span</th><th>intención</th><th class="num">latencia</th><th class="num">tokens</th><th>tools</th><th>estado</th></tr>${rows.map(r => {
      const ok = String(r.success) === "True" || r.success === true;
      const state_ = !ok ? `<span class="chip bad">${r.error || "error"}</span>` : r.blocked ? `<span class="chip bad">bloqueado ${r.blocked}</span>` : r.pending ? `<span class="chip warn">pendiente</span>` : r.decision ? `<span class="chip ${r.decision === "approve" ? "ok" : "bad"}">${r.decision}</span>` : `<span class="chip ok">ok</span>`;
      return `<tr class="click" data-op="${r.operation_Id}"><td>${fmt.time(r.timestamp)}</td><td class="mono">${r.name}</td><td>${INTENT[r.intent] || r.intent || "—"}</td>
        <td class="num">${fmt.ms(r.duration)}</td><td class="num">${r.tin ? `${fmt.int(r.tin)}/${fmt.int(r.tout)}` : "—"}</td><td class="mono tiny">${r.tools || "—"}</td><td>${state_}</td></tr>`;
    }).join("")}</table>`;
    $("turns").querySelectorAll("tr[data-op]").forEach(tr => tr.addEventListener("click", () => openTrace(tr.dataset.op)));
  } catch (e) {
    $("turns").innerHTML = `<div class="err">${e.message}</div>`;
  }
}
