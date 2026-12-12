import { initChat } from "./chat.js";
import { initDashboard, refreshDashboard } from "./dashboard.js";
import { initQuality } from "./quality.js";
import { initBusiness } from "./business.js";

export const state = { config: null };

export const fmt = {
  ms: v => v == null ? "—" : v >= 10000 ? `${(v / 1000).toFixed(1)} s` : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`,
  s: v => v == null ? "—" : `${(v / 1000).toFixed(1)} s`,
  int: v => v == null ? "—" : Math.round(v).toLocaleString("es-PE"),
  pct: v => v == null ? "—" : `${(v * 100).toFixed(0)} %`,
  usd: (v, d = 4) => v == null ? "—" : `US$ ${v.toFixed(d)}`,
  pen: (v, d = 2) => v == null ? "—" : `S/ ${v.toLocaleString("es-PE", { minimumFractionDigits: d, maximumFractionDigits: d })}`,
  time: iso => new Date(iso).toLocaleString("es-PE", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" }),
};

export const INTENT = {
  product_question: "Pregunta (RAG)", data_query: "Consulta (tool)", sensitive_action: "Acción sensible",
  greeting: "Saludo", out_of_scope: "Fuera de alcance",
};

export async function api(path, options) {
  const response = await fetch(path, options);
  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try { detail = (await response.json()).detail || detail; } catch { /* sin cuerpo */ }
    throw new Error(detail);
  }
  return response.json();
}

export function costOf(tin, tout) {
  const c = state.config;
  if (!c) return null;
  return (tin || 0) * c.price_in / 1e6 + (tout || 0) * c.price_out / 1e6;
}

// ---------------------------------------------------------------- router
const views = ["chat", "dashboard", "calidad", "arquitectura", "negocio"];
function route() {
  const name = views.includes(location.hash.slice(1)) ? location.hash.slice(1) : "chat";
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === `view-${name}`));
  document.querySelectorAll(".nav a").forEach(a => a.classList.toggle("active", a.dataset.view === name));
  if (name === "dashboard") refreshDashboard();
}
window.addEventListener("hashchange", route);

// ---------------------------------------------------------------- salud del agente
async function health() {
  const dot = document.getElementById("health-dot"), text = document.getElementById("health-text");
  try {
    const h = await api("/api/health");
    dot.className = `dot ${h.ok ? "ok" : "bad"}`;
    const where = state.config?.target === "azure" ? "Azure Container Apps" : "agente local";
    text.textContent = h.ok ? `${where} · en línea · ${fmt.ms(h.ms)}` : `${where} · sin respuesta (${h.status || h.detail})`;
  } catch {
    dot.className = "dot bad"; text.textContent = "Consola sin backend";
  }
}

// ---------------------------------------------------------------- cascada de una traza
const COMPONENTS = [
  [s => s.itemType === "request", "API · FastAPI", "#b4bcc8"],
  [s => s.name === "chat.turn" || s.name === "chat.decision", "ChatService", "#2fb380"],
  [s => s.name.startsWith("guardrail") || s.name.startsWith("POST /providers/microsoft"), "Guardrail · decision-1", "#e24d8b"],
  [s => s.name.includes("embeddings"), "Foundry · embeddings", "#9887ef"],
  [s => s.name.includes("chat/completions") || s.name.startsWith("chat gpt") || s.name.startsWith("invoke_agent"), "Foundry · gpt-5-mini", "#9887ef"],
  [s => s.name.includes("search") || s.name.includes("Search"), "Azure AI Search", "#338ced"],
  [s => s.name.startsWith("tool ") || s.name.includes("tools/call") || s.name.includes("MCP") || s.name.startsWith("execute_tool") || s.name === "POST /mcp", "MCP · tools", "#d28e05"],
  [s => (s.target || "").includes("documents.azure.com") || s.name.startsWith("ContainerProxy"), "Cosmos DB", "#00a888"],
];
const NOISE = n => ["fastapi.dependencies", "fastapi.serialization", "_SearchClientOperationsMixin.search"].includes(n) || n.startsWith("GET /msi") || n.includes("AzMonSDK");

function classify(span) {
  for (const [test, label, color] of COMPONENTS) if (test(span)) return { label, color };
  return { label: span.type || "otro", color: "#8e97a6" };
}

function prettyName(span) {
  const n = span.name;
  if (n.startsWith("POST /providers/microsoft")) return "decision-1 (clasificador)";
  if (n.startsWith("POST /dbs/")) return "Cosmos · upsert";
  if (n.startsWith("GET /dbs/")) return "Cosmos · read";
  if (n.includes("search.post.search")) return "AI Search · búsqueda híbrida";
  if (n.startsWith("invoke_agent")) return "Agent Framework · invoke_agent";
  return n;
}

let traceTimer = null;
export async function openTrace(operationId, title = "Traza del turno") {
  const modal = document.getElementById("modal"), body = document.getElementById("m-body");
  document.getElementById("m-title").textContent = `${title} · ${operationId}`;
  const status = document.getElementById("m-status");
  modal.classList.add("open");
  clearTimeout(traceTimer);
  const started = Date.now();
  const load = async () => {
    body.innerHTML = `<div class="skeleton" style="height:120px"></div>`;
    status.className = "chip"; status.textContent = "consultando App Insights…";
    let data;
    try { data = await api(`/api/trace/${operationId}`); } catch (e) { body.innerHTML = `<div class="err">${e.message}</div>`; return; }
    const spans = data.spans.filter(s => !NOISE(s.name) && s.itemType !== "exception");
    if (!spans.length) {
      const waited = Math.round((Date.now() - started) / 1000);
      status.className = "chip warn"; status.textContent = `ingiriendo… ${waited}s`;
      body.innerHTML = `<div class="muted" style="padding:20px">App Insights tarda entre 1 y 3 minutos en ingerir una traza nueva. Reintento cada 15 s…</div>`;
      if (Date.now() - started < 300000) traceTimer = setTimeout(load, 15000);
      return;
    }
    renderWaterfall(body, spans, data.spans.filter(s => s.itemType === "exception"));
    const failed = spans.some(s => s.success === "False" || s.success === false);
    status.className = `chip ${failed ? "bad" : "ok"}`; status.textContent = failed ? "con errores" : "OK";
  };
  load();
}

function renderWaterfall(body, spans, exceptions) {
  const t0 = Math.min(...spans.map(s => Date.parse(s.timestamp)));
  const t1 = Math.max(...spans.map(s => Date.parse(s.timestamp) + (s.duration || 0)));
  const total = Math.max(t1 - t0, 1);
  const byId = Object.fromEntries(spans.map(s => [s.id, s]));
  const depth = s => { let d = 0, p = byId[s.parent]; while (p && d < 8) { d++; p = byId[p.parent]; } return d; };
  const legendSeen = new Map();
  const rows = spans.map(s => {
    const c = classify(s); legendSeen.set(c.label, c.color);
    const left = ((Date.parse(s.timestamp) - t0) / total) * 100;
    const width = Math.max(((s.duration || 0) / total) * 100, 0.3);
    const fail = s.success === "False" || s.success === false;
    return `<div class="wf-row ${fail ? "fail" : ""}" data-id="${s.id}">
      <div class="nm" style="padding-left:${depth(s) * 14}px" title="${s.name}">${prettyName(s)}<span class="svc">${c.label}</span></div>
      <div class="wf-track"><div class="wf-bar" style="left:${left}%;width:${width}%;background:${fail ? "var(--critical)" : c.color}"></div></div>
      <div class="ms">${fmt.ms(s.duration)}</div></div>`;
  }).join("");
  const turn = spans.find(s => s.name === "chat.turn" || s.name === "chat.decision");
  const attrs = turn ? JSON.stringify(turn.attributes, null, 2) : "{}";
  const guards = spans.filter(s => s.name.startsWith("guardrail.")).map(s => {
    const a = typeof s.attributes === "string" ? JSON.parse(s.attributes || "{}") : (s.attributes || {});
    const scores = Object.entries(a).filter(([k]) => k.startsWith("agent.guardrail.score."))
      .map(([k, v]) => `${k.replace("agent.guardrail.score.", "")} ${Number(v).toFixed(2)}`).join(" · ");
    return `· ${s.name}: ${a["agent.guardrail.blocked"] === "True" ? `BLOQUEÓ por ${a["agent.guardrail.flagged"]}` : "pasa"} (${scores})`;
  });
  const guardTxt = guards.length ? `\n\nguardrails (probabilidad de 0 a 1; bloquea si llega al umbral):\n${guards.join("\n")}` : "";
  const exc = exceptions.length ? `\n\nexcepciones:\n${exceptions.map(e => `· ${e.outerMessage || e.name}`).join("\n")}` : "";
  body.innerHTML = `<div class="legend" style="padding:6px 0 12px">${[...legendSeen].map(([l, c]) => `<span><i style="background:${c}"></i>${l}</span>`).join("")}</div>
    <div class="wf-row" style="color:var(--text-muted);font-size:11px"><div>span</div><div>0 → ${fmt.ms(total)}</div><div class="ms">duración</div></div>
    ${rows}<div class="wf-attrs">atributos del span ${turn ? turn.name : ""} (sin texto del cliente):\n${attrs}${guardTxt}${exc}</div>`;
}

document.getElementById("m-close").addEventListener("click", () => { document.getElementById("modal").classList.remove("open"); clearTimeout(traceTimer); });
document.getElementById("modal").addEventListener("click", e => { if (e.target.id === "modal") document.getElementById("m-close").click(); });
document.addEventListener("keydown", e => { if (e.key === "Escape") document.getElementById("m-close").click(); });

// ---------------------------------------------------------------- modo "solo chat"
function setFocus(on) {
  document.body.classList.toggle("focus", on);
  const b = document.getElementById("focus-toggle");
  b.setAttribute("aria-pressed", String(on));
  b.textContent = on ? "Mostrar paneles" : "Solo chat";
  localStorage.setItem("fs-focus", on ? "1" : "0");
  if (on && location.hash !== "#chat") location.hash = "#chat";  // sin menú, solo queda la conversación
}
document.getElementById("focus-toggle").addEventListener("click", () => setFocus(!document.body.classList.contains("focus")));

// ---------------------------------------------------------------- arranque
(async () => {
  const q = new URLSearchParams(location.search).get("focus");  // ?focus=1 abre directo en modo solo chat
  if (q === "1" || (q === null && localStorage.getItem("fs-focus") === "1")) setFocus(true);
  route();  // pinta la vista antes de esperar a la red
  initChat(); initDashboard();
  try { state.config = await api("/api/config"); } catch { state.config = null; }
  document.getElementById("tele-dot").className = `dot ${state.config?.telemetry ? "ok" : "bad"}`;
  initQuality(); initBusiness();
  if (location.hash === "#dashboard") refreshDashboard();
  health();
  setInterval(health, 60000);
})();
