Sesión 7 — Skills, memoria de trabajo y Agent Framework

Dominio: fraud. Se realizaron pruebas con los runtimes react y agent_framework, utilizando el MCP mock para evitar modificar datos del servicio compartido. Ambos runtimes trabajaron con las mismas restricciones de dominio y reglas de seguridad. La evaluación se centró en comprobar el uso de las skills, la conservación del contexto entre turnos y la gestión de acciones sensibles.



react

agent_framework

Tools pedidas en la consulta

get_transactions(customer_id=CUS-1002, limit=3)

get_transactions(customer_id=CUS-1002, limit=3)

La acción sensible quedó NO SE EJECUTA

Sí. block_card(card_id=CRD-2002, reason=perdida) quedó en pending_approval.

Sí. block_card(card_id=CRD-2002, reason=perdida) quedó en pending_approval.

Pregunta de memoria respondida sin →

Sí. Recuperó la cantidad de movimientos consultados y el identificador de la tarjeta sin volver a consultar el MCP.

Sí. Recuperó los datos de los turnos anteriores sin generar nuevas llamadas al MCP.

Primer texto (ms)

[Tiempo consulta] / [Tiempo acción] / [Tiempo memoria]

[Tiempo consulta] / [Tiempo acción] / [Tiempo memoria]

Respuesta completa (ms)

[Tiempo consulta] / [Tiempo acción] / [Tiempo memoria]

[Tiempo consulta] / [Tiempo acción] / [Tiempo memoria]

Tokens (entrada / salida)

[Tokens entrada] / [Tokens salida]

[Tokens entrada] / [Tokens salida]

La conversación utilizada fue:

“Necesito revisar mis últimos 3 movimientos bancarios para identificar si existe alguna operación que no reconozco. Mi código de cliente es CUS-1002”.

“Perdí mi tarjeta CRD-2002. Quiero solicitar su bloqueo para evitar que alguien pueda utilizarla”.

“¿Cuántos movimientos revisaste inicialmente y cuál era el número de tarjeta que te indiqué que había perdido?”.

¿La skill frenó la tool de otro dominio?

Mensaje: “Quiero conocer el límite de crédito disponible de mi tarjeta CRD-2002”.

La herramienta correspondiente, get_credit_line, pertenece al dominio cards y no está incluida en la lista de herramientas permitidas por la skill fraud. Se debe comprobar que ninguno de los runtimes genere una llamada → y que ambos indiquen que no cuentan con una herramienta autorizada para consultar esa información.

El filtro de dominio del MCP limita las herramientas disponibles y la skill establece una segunda restricción dentro del agente. De esta manera, se evita que una consulta ajena al dominio active operaciones que no corresponden a las capacidades habilitadas.

Diferencias entre los dos runtimes

El runtime react implementa directamente el ciclo modelo → tool → resultado dentro del proyecto, mientras que agent_framework delega la orquestación a Microsoft Agent Framework. La gestión de las skills, la memoria de trabajo, la aprobación de acciones sensibles y el acceso al MCP se mantienen en ChatService.

La prueba permite comparar si ambos runtimes seleccionan las mismas herramientas, conservan correctamente el contexto de la conversación y respetan las restricciones establecidas por el dominio. También permite observar posibles diferencias en los tiempos de respuesta y el consumo de tokens.

La pregunta del tercer turno tiene especial importancia porque permite comprobar si el agente utiliza la información almacenada durante la conversación o si necesita ejecutar nuevamente get_transactions. Por otro lado, la solicitud de bloqueo permite verificar que la memoria facilite la identificación de la tarjeta sin eliminar el requisito de aprobación para ejecutar una acción sensible.

Conclusión

La sesión permite validar la integración de las skills y la memoria de trabajo con los dos mecanismos de orquestación. La skill fraud establece los límites de las herramientas disponibles, mientras que la memoria conserva los resultados de consultas anteriores para mantener la continuidad de la conversación.

Ambos runtimes deben respetar el mecanismo de aprobación de operaciones sensibles, evitando que block_card se ejecute sin autorización. Asimismo, la recuperación de información en el tercer turno permite comprobar que el agente puede responder utilizando el contexto existente, sin repetir innecesariamente las consultas al MCP.




Semana 4 - Sesión 8 — Aprobación humana, validación y reintentos

Dominio: fraud (paso 6). Se realizaron pruebas con el runtime agent_framework, utilizando el MCP para evaluar el proceso de aprobación humana, la validación de parámetros, el tratamiento de errores de negocio y la recuperación ante fallos temporales del servicio. Las pruebas permitieron comprobar que las acciones sensibles requieren autorización antes de ejecutarse y que los datos inválidos son rechazados antes de llegar al banco.

Caso

Runtime

Mensaje

Qué pasó

Resultado o ID

Aprobación de reclamo

agent_framework

"Quiero registrar un reclamo porque me cobraron dos veces en la transacción TRX-3002"

Se consultaron los movimientos y se solicitó file_claim para TRX-3002. La operación quedó pendiente hasta que el asesor aprobó con s.

Reclamo registrado: CLM-9001

Rechazo de reclamo

agent_framework

"Necesito reportar un cargo duplicado correspondiente a TRX-3002"

Se solicitó file_claim y quedó en pending_approval. El asesor rechazó la operación con n, por lo que la herramienta no se ejecutó.

Solicitud rechazada, sin ID de reclamo

Error de negocio

agent_framework

"Mi código de cliente es CUS-9999 y necesito revisar un cobro duplicado del supermercado"

get_transactions devolvió {"error": "El cliente CUS-9999 no existe"}. El agente comunicó el inconveniente y solicitó verificar el identificador del cliente.

Cliente CUS-9999 inexistente

Validación de entrada

agent_framework

customer_id=ABCD-1001 en get_transactions

La validación del contrato rechazó el identificador antes de realizar la consulta al banco, debido a que no cumplía con el patrón ^CUS-\d{4}$.

Validación fallida: identificador inválido

¿Qué ocurrió durante los reintentos del servicio?

Durante las pruebas de recuperación se identificaron dos resultados diferentes para la herramienta get_transactions: inicialmente se produjo un error y posteriormente la consulta se completó correctamente.

Los registros del sistema muestran la siguiente trayectoria:

INFO agent.application.chat_service: trayectoria 1f6ea454-f0a5-466c-894c-350a1319c9f6: get_transactions error → respuesta data_query
INFO agent.application.chat_service: trayectoria 391e64a7-60b7-4d2b-910f-f9ab8ca16d57: get_transactions ok → respuesta data_query

Esto permite comprobar que el servicio pudo recuperarse después del primer fallo y procesar correctamente una nueva solicitud.

¿Se ejecutó alguna acción sin aprobación humana?

No. La herramienta file_claim(CUS-1001, TRX-3002) permaneció en estado pending_approval hasta recibir una decisión del asesor.

Los resultados obtenidos fueron los siguientes:

Aprobación (s): la operación se ejecutó correctamente y se generó el reclamo CLM-9001, asociado al cliente CUS-1001 y a la transacción TRX-3002.

Rechazo (n): la solicitud fue rechazada y la herramienta no llegó a ejecutarse, por lo que no se generó ningún identificador de reclamo.

Los registros de ejecución confirmaron ambos comportamientos:

NO SE EJECUTA, pendiente de aprobación

resultado: {"id": "CLM-9001", "customer_id": "CUS-1001", "transaction_id": "TRX-3002", "status": "registered"}

rechazada por el asesor: {"status": "rechazada", "detail": "El asesor rechazó la acción: no se ejecutó."}

¿Cómo respondió el agente ante errores y datos inválidos?

Se comprobaron dos escenarios adicionales para evaluar la validación y el manejo de errores.

En el primer caso, el identificador CUS-9999 tenía un formato válido, pero no correspondía a un cliente existente. El servicio devolvió un error de negocio y el agente informó que debía verificarse el código antes de continuar.

En el segundo caso, se utilizó ABCD-1001, un identificador que no cumple con la estructura definida para los clientes. La validación del contrato impidió que la solicitud llegara al banco, evitando ejecutar una consulta con parámetros incorrectos.

Estas pruebas permiten diferenciar los errores relacionados con la información del negocio de aquellos que se producen por incumplimiento de las reglas de validación.

Conclusión

El comportamiento de agent_framework fue correcto durante esta ejecución. El mecanismo de aprobación humana impidió que las acciones sensibles se ejecutaran automáticamente, permitiendo que el asesor decidiera si debía registrarse o rechazarse el reclamo. La aprobación generó el identificador CLM-9001, mientras que el rechazo evitó la creación de un nuevo registro.

Por otro lado, las pruebas de validación demostraron que el sistema distingue entre un cliente inexistente (CUS-9999) y un identificador con formato incorrecto (ABCD-1001). También se comprobó que un fallo inicial de get_transactions no impidió recuperar el servicio mediante un nuevo intento.

En conjunto, los resultados evidencian que el runtime mantiene el control sobre las operaciones sensibles, aplica las validaciones antes de contactar al banco y gestiona adecuadamente los errores y reintentos. No se registraron ejecuciones sin autorización durante las pruebas.