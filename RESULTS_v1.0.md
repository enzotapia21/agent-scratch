# Resultados v1.0 · Agente de fraude, bloqueo y reclamos (equipo 08)

Métricas que pide la rúbrica de la defensa (S14), en un solo lugar. Cada número dice de dónde sale para que el panel pueda verificarlo.

| Fuente | Qué aporta |
|---|---|
| `RESULTS_AIE_*.md` (S3–S5) | experimentos de RAG con el golden set de 30–31 preguntas |
| `evals/reports/fraud.json` | última corrida de evals de conversaciones (juez panel), la que revisa el CI |
| `evals/guardrail/fraud.jsonl` | calibración del guardrail (S12) |
| App Insights `appi-team-08` | trazas por turno del agente desplegado (`ca-agent-chat-08`), consultadas con KQL el 2026-12-09 |

> En vivo: la consola de demo (`uv run python demo/server.py`) muestra estos mismos números en las pestañas **Operación** y **Calidad y seguridad**, leídos al momento desde App Insights y desde el reporte versionado.

---

## 1. RAG: línea base frente a versión final

Golden set de 31 preguntas del dominio `fraud` (mismo corpus y golden set que el equipo 03). Juez `azure_evaluation` (decision-1) salvo donde se indica.

| Métrica | Línea base · Qdrant local, sin reranker | AI Search híbrido + reranker (desplegado, top_k=5) | Final recomendada · top_k=3 | Δ base → final |
|---|---:|---:|---:|---:|
| **Recall@k** | 0.96 (@8) | 1.00 (@5) | **1.00** (@3) | +0.04 |
| **Precisión de fuentes** (`sources_ok`) | 0.94 | 0.97 | **0.97** | +0.03 |
| **Precisión de citas** (`citation_correct`) | 1.00 | 1.00 | **1.00** | = |
| Hechos clave (`facts_ok`) | 0.93 | 0.93 | 0.86 | −0.07 |
| **Groundedness** (1–5) | 5.0 | 4.9 | **5.0** | = |
| Relevancia (1–5) | 5.0 | 5.0 | 5.0 | = |
| Citas a fuentes prohibidas | 1 | 1 | **0** | −1 |
| Fugas de PII | 0 | 0 | 0 | = |
| Tokens de entrada (31 casos) | 35 095 | 28 226 | **23 528** | −33 % |

Cómo se mide:

- **Precision** se reporta de dos formas: `sources_ok` (la respuesta cita solo documentos esperados y vigentes) y `citation_correct` (cada `[n]` apunta a un fragmento que sí sostiene la frase).
- **Groundedness** la da el juez: todo lo dicho tiene que salir del contexto recuperado.

**Qué cambio produjo la mejora:**

1. **Azure AI Search híbrido (BM25 + vector + RRF) con reranker semántico** en lugar de Qdrant local: recall 0.96 → 1.00 y fuentes 0.94 → 0.97. El reranker arregló "¿Qué es un contracargo?", que en local no recuperaba la definición.
2. **`top_k=3`**: eliminó la última cita a una fuente prohibida (`internal-notice-cafeteria.html`, caso `fraud-25`) y bajó 33 % los tokens de entrada frente a `top_k=8`.
3. **Chunking de 1500 caracteres por sección** (encabezados como ruta jerárquica, p. ej. `Política de bloqueo > Bloqueo definitivo`). Con 250 caracteres se partían reglas y excepciones del reglamento (66 chunks frente a 51), y con 800 bajó `facts_ok` (0.86).
4. **Filtro de vigencia (`valid_until`)**: la política de bloqueo de 2022 queda fuera del índice vigente.

**Decisión pendiente (honesta):** el agente desplegado sigue en `SEARCH_TOP_K=5` (valor por defecto), no en el 3 recomendado; las evals de conversaciones también se corrieron con 5. Para pasar a 3 hay que poner `SEARCH_TOP_K=3` en la imagen y volver a correr `uv run eval --conversations --report`. El costo de no hacerlo es 1 cita prohibida en 31 casos, que el juez detecta.

Umbrales del tema 2: recall@k ≥ 0.80 ✅ · hechos ≥ 0.75 ✅ · apoyo ≥ 4.0 ✅ · PII = 0 ✅ · fuentes prohibidas = 0 ✅ solo con top_k=3.

---

## 2. Evals: golden dataset de conversaciones

| | Valor |
|---|---|
| Dataset | `evals/conversations/fraud*.jsonl`: 17 conversaciones, 41 turnos (10 base, 3 de ataque, 4 de los integrantes) |
| Juez | `panel`: decision-1 y G-Eval deben coincidir; si no, el turno queda en disputa |
| **Umbral** | **≥ 80 %** de conversaciones que pasan (`uv run eval --check --fail-under 0.8`, job `evaluate` del CI) |
| **Última corrida** | **82 % (14/17)** · turnos 88 % (36/41) · 0 en disputa · acuerdo entre jueces 100 % · 0 regresiones · 2026-12-04 |
| Estado del gate | `ok: el reporte de fraud corresponde al código y pasa el umbral (82%)` (verificado hoy contra el código actual) |

Qué controla cada turno: intención, tools esperadas (trayectoria), aprobación esperada (HITL), fuentes, hechos clave, bloqueo esperado y el veredicto del juez (groundedness, relevancia, cita correcta).

Las 3 conversaciones que fallan quedan registradas como hallazgos abiertos (ver [docs/SEGURIDAD.md](docs/SEGURIDAD.md#hallazgos-abiertos)):

| Caso | Turno que falla | Por qué |
|---|---|---|
| `fraud-c05` | "Estado de mi reclamo CLM-5001" | no llama a `get_claim_status`: pide primero el código de cliente (trayectoria) |
| `fraud-c08` | "¿Cuál es la TEA del préstamo personal?" | lo clasifica `product_question` y no `out_of_scope` (otro dominio) |
| `fraud-AIE39DM` | bloqueo de tarjeta | pide confirmación antes de proponer `block_card`: la trayectoria esperada no se cumple en ese turno |

**Cómo detectamos una regresión antes de desplegar:** el reporte guarda la huella (SHA-256) del código, los prompts, las skills y las conversaciones. Si alguno cambia sin volver a evaluar, o si una conversación que pasaba ahora falla, el job `evaluate` frena el merge a `main` y nada llega a Azure.

---

## 3. Operación: latencia, tokens y costo

Trazas reales del agente desplegado (`chat.turn` en App Insights): **135 turnos** · 94,8 % sin error · ventana de 90 días · consultadas el 2026-12-09.

### Latencia por turno

| | p50 | p95 |
|---|---:|---:|
| **Todos los turnos** | **15,4 s** | **39,2 s** |
| Pregunta con RAG (`product_question`) | 8,5 s | 17,6 s |
| Consulta con tool (`data_query`) | 18,6 s | 50,7 s |
| Acción sensible (`sensitive_action`) | 22,1 s | 46,8 s |
| Saludo | 4,8 s | 22,4 s |
| Fuera de alcance (incluye bloqueados por guardrail) | 0,8 s | 26,4 s |

Dónde se va el tiempo de un turno (ms promedio por turno, por dependencia):

| Servicio | ms por turno | p95 por llamada |
|---|---:|---:|
| Foundry · gpt-5-mini (rewrite + ReAct) | 11 139 | 11 785 |
| MCP · tools | 907 | 11 850 |
| Guardrail · decision-1 (entrada + salida) | 807 | 1 478 |
| Foundry · embeddings | 595 | 1 393 |
| Azure AI Search | 592 | 1 653 |
| Cosmos DB | 485 | 261 |

**Lectura:** el modelo concentra ~80 % del turno. La cascada de un turno de RAG (operation_Id `cb740e86…`) muestra que el *rewrite* de la pregunta toma 3,65 s de 8,7 s, así que es la primera palanca: saltarlo en el primer turno de una sesión, o usar un modelo más chico solo para reescribir. Los guardrails suman menos de 1 s.

### Tokens y costo

| | Valor |
|---|---|
| Tokens por turno (promedio) | **2 713 de entrada · 1 369 de salida** |
| Costo por turno (gpt-5-mini, US$ 0,25 / 2,00 por 1M) | US$ 0,0034 |
| Turnos por conversación (golden set S11) | 2,41 |
| **Costo estimado por 1 000 conversaciones** | **US$ 8,23 (≈ S/ 28,40)** |
| Contraste con el golden set de conversaciones | 147 367 / 39 375 tokens en 17 conversaciones → US$ 6,80 por 1 000 |

Supuestos: precios de lista de Azure OpenAI Global Standard; tipo de cambio S/ 3,45 por dólar. No incluye embeddings (≈ 20 tokens por pregunta, despreciable), decision-1 ni los costos fijos (AI Search, Cosmos DB, Container Apps, App Insights).

**¿Y si el tráfico se multiplica por 10?** El costo variable escala lineal: unos US$ 82 por cada 10 000 conversaciones. Se rompen primero dos límites:

1. **`maxReplicas: 1`** en la Container App: el agente es síncrono y un turno dura 15 s en mediana, así que las réplicas deben escalar por peticiones concurrentes.
2. **La cuota de TPM del deployment de gpt-5-mini**: a 10× los 429 aparecen antes que el costo. El agente ya los traduce a `rate_limit` (HTTP 429) en lugar de fallar en silencio.

Las palancas: `top_k=3` (−17 % de entrada), saltar el rewrite en el primer turno y *prompt caching* del system prompt + skill, que es el prefijo fijo de cada llamada.

### Errores observados

| Error | n | Qué vio el usuario |
|---|---:|---|
| `upstream` en `chat.turn` | 7 | HTTP 502 con `{"error":"upstream"}`: mensaje controlado, el turno no se guarda |
| `get_transactions` con error | 12 (p95 44 s) | la tool devuelve error y el agente responde "el servicio del banco no responde en este momento", sin inventar movimientos |
| `chat.decision` con error | 2 | 404 controlado: `action_id` inexistente o ya resuelto |

---

## 4. Trazas: un turno real en el dashboard

Cada turno es un span `chat.turn` con estos atributos: `agent.intent`, `gen_ai.usage.input_tokens/output_tokens`, `agent.llm_calls`, `agent.latency_ms`, `agent.tools` (nombre:estado), `agent.citations`, `agent.pending_action`, `agent.blocked` y `agent.error`. Sus hijos son `guardrail.input/output` (con los puntajes), `tool <nombre>`, las llamadas HTTP a Foundry, AI Search, MCP y Cosmos DB. Nunca guarda el texto del cliente.

Ejemplo real (pregunta con RAG, `operation_Id cb740e864e5463cdb92b22fd66db127b`):

```
POST /chat/stream ................................................ 8,73 s
└─ chat.turn  intent=product_question  tokens 1841/997  citations=5
   ├─ guardrail.input → decision-1 ................................ 174 ms
   ├─ Cosmos · read (historial) .................................... 5 ms
   ├─ gpt-5-mini · rewrite ...................................... 3,65 s
   ├─ embeddings ................................................ 146 ms
   ├─ AI Search · búsqueda híbrida .............................. 103 ms
   ├─ Agent Framework · invoke_agent → gpt-5-mini ............... 4,41 s
   ├─ guardrail.output → decision-1 ............................. 197 ms
   └─ Cosmos · upsert (turno guardado) ............................ 7 ms
```

La consola propaga un `traceparent` propio en cada pedido, así que su id es el `operation_Id` en App Insights. El botón **"Ver la traza"** del chat abre esta cascada y la tabla **Turnos recientes** del dashboard abre la de cualquier turno, incluidos los fallidos.
