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

