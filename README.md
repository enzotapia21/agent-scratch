# Fraud Shield · agente de fraude, bloqueo y reclamos (v1.0)

Agente conversacional del **Banco Demo** (ficticio, Perú) para el **dominio 3: fraude, bloqueo y reclamos**. Construido en el Workshop IA Engineers por el **equipo 08**, desplegado en Azure Container Apps.

**Protege primero, reclama después.** El agente explica la política del banco citando sus fuentes, consulta los movimientos del cliente por MCP y deja el **bloqueo de tarjeta** y el **registro de reclamo** pendientes de la aprobación de un asesor. Cada turno queda trazado en Application Insights.

![Arquitectura v1.0 en Azure](docs/arquitectura-azure.svg)

## Qué hace

| Capacidad | Cómo | Evidencia |
|---|---|---|
| **Conversa** (T1) | `/chat`, `/chat/stream` (SSE) y `/chat/actions`; respuesta tipada (`intent`, `answer`, `citations`, `tools`, `pending_action`, `blocked`); historial por sesión en Cosmos DB; errores tipados (404, 429, 502, 504) | 238 tests (`uv run pytest`) |
| **Sabe** (T2) | RAG híbrido en Azure AI Search (BM25 + vector + RRF + reranker semántico), rewrite de seguimientos, filtro de vigencia y citas validadas | recall@k 1.00 · groundedness 5.0 ([RESULTS_v1.0.md](RESULTS_v1.0.md)) |
| **Actúa** (T3) | tools del MCP compartido con scope `fraud`: `get_transactions`, `get_claim_status`, `block_card`*, `file_claim`*; skill de fraude; Microsoft Agent Framework | trayectoria evaluada en cada conversación |
| **Controla** (HITL) | *las acciones sensibles quedan `pending_approval`; solo el asesor las ejecuta (`/chat/actions`), una vez y sin reintento | 0 acciones sin aprobación |
| **Opera** (T4) | span `chat.turn` por turno (intención, tokens, latencia, tools, citas, bloqueos) y sus dependencias en App Insights | p50 15,4 s · p95 39,2 s · US$ 8,23 por 1 000 conversaciones |
| **Protege** (T4) | decision-1 en la entrada y en la salida (umbral calibrado 0.9), PII enmascarada antes de indexar, cero secretos | 8/8 ataques bloqueados, 0 falsos positivos ([docs/SEGURIDAD.md](docs/SEGURIDAD.md)) |

Fuera de alcance: decidir si un reclamo procede, ejecutar acciones sin asesor y los otros dominios (préstamos, tarjetas, comisiones, atención general).

## Documentación de la v1.0

| Documento | Contenido |
|---|---|
| [RESULTS_v1.0.md](RESULTS_v1.0.md) | métricas de la rúbrica: RAG antes/después, evals con umbral, latencia p50/p95, tokens, costo por 1 000 conversaciones y una traza real |
| [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md) | capas, puerto → servicio de Azure, flujo de un turno y decisiones con sus trade-offs |
| [docs/SEGURIDAD.md](docs/SEGURIDAD.md) | ataques probados, guardrails, PII, identidades y hallazgos abiertos con su mitigación |
| [docs/CASO_DE_NEGOCIO.md](docs/CASO_DE_NEGOCIO.md) | problema en Perú con fuentes, usuario, estimación cuantitativa y KPIs del piloto |
| [docs/DEMO_6MIN.md](docs/DEMO_6MIN.md) | guion de la defensa en 6 minutos, roles y contingencias |
| [devops/DESPLIEGUE.md](devops/DESPLIEGUE.md) | CI/CD con GitHub Actions y OIDC, qué pone Azure y qué pone la imagen |
| `RESULTS_AIE_*.md` | bitácora de cada integrante, sesión por sesión |

## Consola de demo: chat, dashboard y caso de negocio

Frontend web para la defensa, contra el **agente desplegado en Azure**. No forma parte de la imagen del agente: es un BFF que corre en la laptop y usa tu `az login`.

```bash
az login
uv run python demo/server.py          # http://127.0.0.1:8500
```

| Pestaña | Qué muestra | De dónde sale |
|---|---|---|
| **Agente en vivo** | chat con streaming, guion de la demo, citas, tools, tarjeta de aprobación del asesor, banner de guardrail, costo por turno y **cascada de la traza** de cada turno | `/chat/stream` y `/chat/actions` del agente; App Insights |
| **Operación** | turnos en el tiempo, p50/p95 por intención, dónde se va el tiempo por servicio de Azure, tokens, costo por 1 000 conversaciones, tools, HITL, guardrails, errores y turnos recientes (clic = traza) | KQL en vivo sobre `appi-team-08` |
| **Calidad y seguridad** | RAG antes/después, gate de evals, ataques probados y controles | `evals/reports/fraud.json`, `demo/data/rag_metrics.json` |
| **Arquitectura** | el diagrama de esta página (íconos oficiales de Azure) | `docs/arquitectura-azure.svg` (+ `.png`) · versión oscura de la consola: `docs/arquitectura.svg` |
| **Caso de negocio** | datos de Perú con fuente y calculadora de impacto con supuestos ajustables | costo del agente medido en App Insights |

Cómo se conecta: la consola obtiene un token de Entra para `AGENT_SCOPE` y manda cada pedido con un `traceparent` propio, cuyo id es el `operation_Id` del turno en App Insights. El `ApplicationId` de App Insights sale de `APPLICATIONINSIGHTS_CONNECTION_STRING`. Para usar un agente local, define `DEMO_AGENT_URL=http://127.0.0.1:8000`.

## Levantarlo

| Herramienta | Para qué |
|---|---|
| Python 3.12, [uv](https://docs.astral.sh/uv/) y Git | todo |
| Azure CLI (`az login`) con acceso al sandbox del workshop | Foundry, AI Search, Cosmos, MCP, App Insights |
| Docker | imagen y tests en contenedor (opcional) |

**Sin Azure** (mocks de Foundry y del MCP, índice local):

```bash
cp .env.example .env
uv sync
uv run pytest                                          # 238 tests, sin red
uv run python dev/mock_foundry.py                      # terminal 1
uv run python dev/mcp/mock_mcp.py                      # terminal 2
uv run uvicorn agent.infrastructure.bootstrap:create_app --factory   # terminal 3
uv run python dev/chat.py                              # terminal 4: consola con SSE y aprobación del asesor
```

**Contra Azure:** en `.env`, `FOUNDRY_AUTH_PROVIDER=entra_id`, `KNOWLEDGE_BASE=azure_search`, `SEARCH_*`, `MCP_URL`, `MCP_SCOPE`, `COSMOS_*`, `AGENT_RUNTIME=agent_framework`, `GUARDRAILS=decision` y `GUARD_THRESHOLD=0.9` (ver `.env.example`).

**El agente desplegado:** `AGENT_URL=<url de ca-agent-chat-08>` y `AGENT_SCOPE=<scope de la ficha>` en `.env`, y después `uv run python dev/chat.py` o la consola de demo.

## Corpus, índice y evaluación

```bash
uv run ingest build                                    # convierte, enmascara PII, chunkea (1500) y embebe data/corpus/fraud
uv run ingest publish                                  # publica en el índice (local o AI Search)

uv run eval                                            # golden set RAG (recall, fuentes, hechos, groundedness, citas)
uv run eval --conversations --judge panel --report     # conversaciones de varios turnos → evals/reports/fraud.json
uv run eval --check --fail-under 0.8                   # lo que corre el CI: umbral, regresiones y huella del código
uv run eval --guardrail                                # calibra GUARD_THRESHOLD con evals/guardrail/fraud.jsonl
```

## Despliegue

Merge a `main` → GitHub Actions: tests en contenedor → **gate de evals** (`eval --check` ≥ 80 %) → imagen `runtime` → smoke test → ACR `team-08/agent:<sha>` → nueva revisión de `ca-agent-chat-08`. Sin secretos: OIDC federado solo desde `main` y Managed Identity en runtime. Detalle en [devops/DESPLIEGUE.md](devops/DESPLIEGUE.md).

La imagen fija `DOMAIN=fraud`, `KNOWLEDGE_BASE=azure_search`, `AGENT_RUNTIME=agent_framework`, `GUARDRAILS=decision` y `GUARD_THRESHOLD=0.9`. Terraform pone los endpoints y la identidad.

## Estructura

```
src/agent/
├── domain/          contratos y puertos; no importa nada externo
├── application/     casos de uso (ChatService, ingesta, evaluación, calibración); solo conocen los puertos
└── infrastructure/  API, Foundry, Agent Framework, AI Search, MCP, Cosmos, guardrails, telemetría, prompts y skills
tests/               238 tests por capa, con fakes de cada puerto
evals/               golden sets, conversaciones, ataques, calibración del guardrail y el reporte que revisa el CI
dev/                 mocks de Foundry y del MCP, consola de terminal y utilidades
demo/                consola web de la defensa: chat, dashboard de App Insights, calidad y caso de negocio
docs/                arquitectura, seguridad, caso de negocio y guion de la demo
devops/              Dockerfile multi-stage, compose y guía de despliegue
```

## Historial de versiones

| Versión | Qué agregó |
|---|---|
| `t1-v0.1` | `/chat` tipado, historial por sesión, errores controlados, consumo por turno y Entra ID |
| `t2-v0.2` | ingesta del corpus, chunking por sección, RAG híbrido con citas, golden set y Azure AI Search con reranker |
| `t3-v0.3` | tools del MCP, skill de fraude, Agent Framework, memoria en Cosmos DB y aprobación humana |
| `t4-v0.4` | despliegue con CI/CD, trazas por turno en App Insights, evals de conversaciones como gate y guardrails con decision-1 |
| **`v1.0`** | integración final: `GUARD_THRESHOLD=0.9` en la imagen, consola de demo con dashboard en vivo, diagrama de arquitectura y documentación de métricas, seguridad, caso de negocio y demo |

> Los tags `t*-v0.*` y `v1.0` todavía no están publicados en el remoto: se crean al cerrar el release.
