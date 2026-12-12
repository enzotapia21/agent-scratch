"""Consola de demo del agente de fraude (v1.0): chat, dashboard de operación, arquitectura y caso de negocio.

    uv run python demo/server.py            → http://127.0.0.1:8500

No es parte del agente (no entra en la imagen ni en la huella de evals): es un BFF que se queda en la laptop del equipo.
- /api/chat/stream y /api/chat/actions: proxy al agente desplegado (AGENT_URL) con un token de Entra de tu az login
  (AGENT_SCOPE). Cada turno lleva un traceparent propio: su id es el operation_Id del turno en App Insights.
- /api/metrics, /api/turns y /api/trace/<id>: consultas KQL al App Insights del equipo (el ApplicationId sale de
  APPLICATIONINSIGHTS_CONNECTION_STRING) con tu identidad (rol Reader / Monitoring Reader sobre appi-team-NN).
- /api/quality: el reporte de evals versionado (evals/reports/<dominio>.json) y la tabla RAG antes/después.

Sin keys: todo con DefaultAzureCredential. Nada de esto se muestra en pantalla.
"""

import asyncio
import json
import os
import re
import secrets
import time
from pathlib import Path
from typing import Any

import httpx
import uvicorn
from azure.identity import DefaultAzureCredential
from dotenv import dotenv_values
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).resolve().parents[1]
DEMO = Path(__file__).resolve().parent
ENV = {**dotenv_values(ROOT / ".env"), **os.environ}

AGENT_URL = (ENV.get("DEMO_AGENT_URL") or ENV.get("AGENT_URL") or "http://127.0.0.1:8000").rstrip("/")
AGENT_SCOPE = ENV.get("DEMO_AGENT_SCOPE", ENV.get("AGENT_SCOPE", "")) if "127.0.0.1" not in AGENT_URL and "localhost" not in AGENT_URL else ""
DOMAIN = ENV.get("DOMAIN", "fraud")
_app_id = re.search(r"ApplicationId=([0-9a-fA-F-]+)", ENV.get("APPLICATIONINSIGHTS_CONNECTION_STRING") or "")
APPINSIGHTS_APP_ID = ENV.get("APPINSIGHTS_APP_ID") or (_app_id.group(1) if _app_id else "")

# Precios de lista (USD por 1M de tokens) de Azure OpenAI Global Standard. Cambiarlos aquí o por variable de entorno.
PRICE_IN = float(ENV.get("PRICE_GPT5MINI_INPUT_PER_M", "0.25"))
PRICE_OUT = float(ENV.get("PRICE_GPT5MINI_OUTPUT_PER_M", "2.00"))
USD_PEN = float(ENV.get("USD_PEN", "3.45"))
TURNS_PER_CONVERSATION = float(ENV.get("TURNS_PER_CONVERSATION", "2.41"))  # golden set S11: 41 turnos / 17 conversaciones

credential = DefaultAzureCredential(exclude_interactive_browser_credential=True)
_tokens: dict[str, tuple[str, float]] = {}


def bearer(scope: str) -> str:
    token, expires = _tokens.get(scope, ("", 0))
    if time.time() > expires - 120:
        access = credential.get_token(scope)
        token, expires = access.token, access.expires_on
        _tokens[scope] = (token, expires)
    return token


def agent_headers(trace_id: str | None = None) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if AGENT_SCOPE:
        headers["Authorization"] = f"Bearer {bearer(AGENT_SCOPE)}"
    if trace_id:  # W3C trace context: el agente continúa esta traza y App Insights la guarda con operation_Id = trace_id
        headers["traceparent"] = f"00-{trace_id}-{secrets.token_hex(8)}-01"
    return headers


app = FastAPI(title="Fraud Shield · consola de demo")


@app.middleware("http")
async def no_cache(request: Request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"  # en la demo siempre la última versión del front
    return response


app.mount("/static", StaticFiles(directory=DEMO / "static"), name="static")
app.mount("/docs-assets", StaticFiles(directory=ROOT / "docs"), name="docs-assets")


@app.get("/")
def index() -> FileResponse:
    return FileResponse(DEMO / "static" / "index.html", headers={"Cache-Control": "no-store"})


@app.get("/api/config")
def config() -> dict[str, Any]:
    target = "local" if "127.0.0.1" in AGENT_URL or "localhost" in AGENT_URL else "azure"
    return {"agent_url": AGENT_URL, "target": target, "domain": DOMAIN, "telemetry": bool(APPINSIGHTS_APP_ID),
            "price_in": PRICE_IN, "price_out": PRICE_OUT, "usd_pen": USD_PEN,
            "turns_per_conversation": TURNS_PER_CONVERSATION}


@app.get("/api/health")
async def health() -> JSONResponse:
    started = time.perf_counter()
    try:
        async with httpx.AsyncClient(timeout=90) as client:
            response = await client.get(f"{AGENT_URL}/health", headers=await asyncio.to_thread(agent_headers))
        ms = int((time.perf_counter() - started) * 1000)
        return JSONResponse({"ok": response.status_code == 200, "status": response.status_code, "ms": ms})
    except Exception as error:  # noqa: BLE001 - la consola solo informa
        return JSONResponse({"ok": False, "status": 0, "ms": 0, "detail": type(error).__name__})


@app.post("/api/chat/stream")
async def chat_stream(request: Request) -> StreamingResponse:
    body = await request.body()
    trace_id = secrets.token_hex(16)
    headers = await asyncio.to_thread(agent_headers, trace_id)

    async def relay():
        yield f"event: trace\ndata: {json.dumps({'trace_id': trace_id})}\n\n"
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(180, connect=30)) as client:
                async with client.stream("POST", f"{AGENT_URL}/chat/stream", content=body, headers=headers) as response:
                    if response.status_code != 200:
                        detail = (await response.aread()).decode("utf-8", "replace")
                        try:
                            payload = json.loads(detail)
                        except ValueError:
                            payload = {"error": "http", "detail": detail[:300] or f"HTTP {response.status_code}"}
                        payload["status"] = response.status_code
                        yield f"event: error\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
                        return
                    async for chunk in response.aiter_text():
                        yield chunk
        except httpx.HTTPError as error:
            payload = {"error": "network", "detail": f"No se pudo hablar con el agente ({type(error).__name__})"}
            yield f"event: error\ndata: {json.dumps(payload)}\n\n"

    return StreamingResponse(relay(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@app.post("/api/chat/actions")
async def chat_actions(request: Request) -> JSONResponse:
    body = await request.body()
    trace_id = secrets.token_hex(16)
    headers = await asyncio.to_thread(agent_headers, trace_id)
    async with httpx.AsyncClient(timeout=180) as client:
        response = await client.post(f"{AGENT_URL}/chat/actions", content=body, headers=headers)
    try:
        payload = response.json()
    except ValueError:
        payload = {"error": "http", "detail": response.text[:300]}
    payload["trace_id"] = trace_id
    return JSONResponse(payload, status_code=response.status_code)


# ---------------------------------------------------------------- App Insights (KQL)

_cache: dict[str, tuple[float, Any]] = {}


async def kql(query: str, ttl: float = 30) -> list[dict[str, Any]]:
    if not APPINSIGHTS_APP_ID:
        raise HTTPException(503, "Falta APPLICATIONINSIGHTS_CONNECTION_STRING en el .env: sin ella no hay dashboard.")
    cached = _cache.get(query)
    if cached and time.time() - cached[0] < ttl:
        return cached[1]
    token = await asyncio.to_thread(bearer, "https://api.applicationinsights.io/.default")
    async with httpx.AsyncClient(timeout=60) as client:
        response = await client.post(f"https://api.applicationinsights.io/v1/apps/{APPINSIGHTS_APP_ID}/query",
                                     headers={"Authorization": f"Bearer {token}"}, json={"query": query})
    if response.status_code != 200:
        raise HTTPException(502, f"App Insights respondió {response.status_code}: {response.text[:300]}")
    table = response.json()["tables"][0]
    columns = [column["name"] for column in table["columns"]]
    rows = [dict(zip(columns, row)) for row in table["rows"]]
    _cache[query] = (time.time(), rows)
    return rows


TURN = 'dependencies | where timestamp > ago({h}h) and name == "chat.turn"'
DIM = 'customDimensions["{}"]'


def _range(hours: int) -> int:
    return max(1, min(hours, 24 * 90))


def _bin(hours: int) -> str:
    return "1h" if hours <= 48 else "6h" if hours <= 24 * 8 else "1d"


@app.get("/api/metrics")
async def metrics(hours: int = 168) -> dict[str, Any]:
    h = _range(hours)
    turn = TURN.format(h=h)
    kpi_q = f"""{turn}
| extend tin = toint({DIM.format('gen_ai.usage.input_tokens')}), tout = toint({DIM.format('gen_ai.usage.output_tokens')})
| summarize turns = count(), ok = countif(success == true), p50 = percentile(duration, 50), p95 = percentile(duration, 95),
    tin = sum(tin), tout = sum(tout), measured = countif(isnotnull(tin)),
    blocked = countif(tostring({DIM.format('agent.blocked')}) != ""),
    pending = countif(tostring({DIM.format('agent.pending_action')}) != ""),
    cited = countif(toint({DIM.format('agent.citations')}) > 0)"""
    series_q = f"""{turn}
| summarize turns = count(), errors = countif(success == false), p95 = percentile(duration, 95) by bucket = bin(timestamp, {_bin(h)})
| order by bucket asc"""
    intent_q = f"""{turn} and success == true
| extend intent = tostring({DIM.format('agent.intent')})
| summarize n = count(), p50 = percentile(duration, 50), p95 = percentile(duration, 95),
    tin = avg(toint({DIM.format('gen_ai.usage.input_tokens')})), tout = avg(toint({DIM.format('gen_ai.usage.output_tokens')})) by intent
| order by n desc"""
    components_q = f"""let ops = {turn} | distinct operation_Id;
let turns = toscalar({turn} | count);
dependencies | where timestamp > ago({h}h) and operation_Id in (ops)
| extend component = case(
    name == "POST /openai/v1/chat/completions", "Foundry · gpt-5-mini",
    name == "POST /openai/v1/embeddings", "Foundry · embeddings",
    name startswith "POST /providers/microsoft", "Guardrail · decision-1",
    name has "search.post.search", "Azure AI Search",
    name startswith "MCP send tools/call", "MCP · tools",
    target has "documents.azure.com" and type == "HTTP", "Cosmos DB", "")
| where component != ""
| summarize calls = count(), total = sum(duration), p95 = percentile(duration, 95) by component
| extend per_turn = total / turns
| order by per_turn desc"""
    tools_q = f"""dependencies | where timestamp > ago({h}h) and name startswith "tool "
| summarize n = count(), p95 = percentile(duration, 95) by tool = tostring({DIM.format('gen_ai.tool.name')}), status = tostring({DIM.format('agent.tool.status')})
| order by n desc"""
    guard_q = f"""dependencies | where timestamp > ago({h}h) and name startswith "guardrail."
| summarize checks = count(), blocked = countif(tostring({DIM.format('agent.guardrail.blocked')}) =~ "true"),
    p50 = percentile(duration, 50), p95 = percentile(duration, 95) by layer = name"""
    flagged_q = f"""dependencies | where timestamp > ago({h}h) and name startswith "guardrail." and tostring({DIM.format('agent.guardrail.blocked')}) =~ "true"
| summarize n = count() by flagged = tostring({DIM.format('agent.guardrail.flagged')}), layer = name | order by n desc"""
    decision_q = f"""dependencies | where timestamp > ago({h}h) and name == "chat.decision"
| summarize n = count() by decision = tostring({DIM.format('agent.decision')}), success"""
    errors_q = f"""{turn} and success == false
| summarize n = count() by error = tostring({DIM.format('agent.error')}) | order by n desc"""
    results = await asyncio.gather(*(kql(q) for q in (kpi_q, series_q, intent_q, components_q, tools_q, guard_q,
                                                       flagged_q, decision_q, errors_q)))
    kpi, series, intents, components, tools, guards, flagged, decisions, errors = results
    k = kpi[0] if kpi else {}
    measured = k.get("measured") or 0
    avg_in = (k.get("tin") or 0) / measured if measured else 0
    avg_out = (k.get("tout") or 0) / measured if measured else 0
    cost_turn = avg_in * PRICE_IN / 1e6 + avg_out * PRICE_OUT / 1e6
    return {
        "hours": h,
        "kpi": {**k, "avg_in": avg_in, "avg_out": avg_out, "cost_turn_usd": cost_turn,
                "cost_1000_conv_usd": cost_turn * TURNS_PER_CONVERSATION * 1000,
                "success_rate": (k.get("ok") or 0) / k["turns"] if k.get("turns") else None},
        "series": series, "intents": intents, "components": components, "tools": tools, "guardrails": guards,
        "flagged": flagged, "decisions": decisions, "errors": errors,
        "pricing": {"in": PRICE_IN, "out": PRICE_OUT, "usd_pen": USD_PEN, "turns_per_conversation": TURNS_PER_CONVERSATION},
    }


@app.get("/api/turns")
async def turns(hours: int = 168, only_failed: bool = False) -> list[dict[str, Any]]:
    h = _range(hours)
    failed = "and success == false" if only_failed else ""
    query = f"""dependencies | where timestamp > ago({h}h) and name in ("chat.turn", "chat.decision") {failed}
| top 30 by timestamp desc
| project timestamp, name, duration, success, operation_Id,
    intent = tostring({DIM.format('agent.intent')}), tin = toint({DIM.format('gen_ai.usage.input_tokens')}),
    tout = toint({DIM.format('gen_ai.usage.output_tokens')}), tools = tostring({DIM.format('agent.tools')}),
    citations = toint({DIM.format('agent.citations')}), blocked = tostring({DIM.format('agent.blocked')}),
    pending = tostring({DIM.format('agent.pending_action')}), decision = tostring({DIM.format('agent.decision')}),
    error = tostring({DIM.format('agent.error')})"""
    return await kql(query, ttl=10)


@app.get("/api/trace/{operation_id}")
async def trace(operation_id: str) -> dict[str, Any]:
    if not re.fullmatch(r"[0-9a-f]{32}", operation_id):
        raise HTTPException(400, "operation_id inválido")
    query = f"""union requests, dependencies, exceptions
| where timestamp > ago(30d) and operation_Id == "{operation_id}"
| project timestamp, itemType, name, duration, success, id, parent = operation_ParentId, type, target,
    resultCode, outerMessage, customDimensions
| order by timestamp asc"""
    rows = await kql(query, ttl=5)
    spans = []
    for row in rows:
        dims = row.get("customDimensions")
        dims = json.loads(dims) if isinstance(dims, str) else (dims or {})
        dims = {key: value for key, value in dims.items() if key.startswith(("agent.", "gen_ai.", "session"))}
        spans.append({**{k: v for k, v in row.items() if k != "customDimensions"}, "attributes": dims})
    return {"operation_id": operation_id, "spans": spans}


# ---------------------------------------------------------------- Calidad (evals versionados)

@app.get("/api/quality")
def quality() -> dict[str, Any]:
    report_file = ROOT / "evals" / "reports" / f"{DOMAIN}.json"
    report = json.loads(report_file.read_text(encoding="utf-8")) if report_file.exists() else None
    rag = json.loads((DEMO / "data" / "rag_metrics.json").read_text(encoding="utf-8"))
    conversations = []
    if report:
        for conversation in report["conversations"]:
            conversations.append({"id": conversation["id"], "passed": conversation["passed"],
                                  "turns": len(conversation["turns"]), "disputed": conversation.get("disputed", False)})
    return {"report": {"summary": report["summary"], "created_at": report["created_at"], "judge": report["judge"],
                       "regressions": report["regressions"], "conversations": conversations} if report else None,
            "rag": rag}


if __name__ == "__main__":
    print(f"Consola de demo en http://127.0.0.1:8500  →  agente: {AGENT_URL}  ·  App Insights: {'sí' if APPINSIGHTS_APP_ID else 'no'}")
    uvicorn.run(app, host="127.0.0.1", port=int(ENV.get("DEMO_PORT", "8500")), log_level="warning")
