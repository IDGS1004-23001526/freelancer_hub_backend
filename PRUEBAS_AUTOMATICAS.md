# Pruebas automáticas, logs y niveles de servicio (SLA)

Este documento explica qué pruebas automáticas tiene FreelancerHub, cómo se ejecutan, qué registran en los logs y cómo esos logs sirven para evaluar los niveles de servicio.

## 1. Resumen

| Qué | Dónde | Cuándo |
|---|---|---|
| Suite de **disponibilidad** (13 verificaciones) | Servidor de producción, timer systemd | Cada 5 minutos |
| Suite **funcional** (flujo de negocio completo, ~70 verificaciones) | Servidor de producción, timer systemd | Cada hora (minuto :02) |
| Pruebas unitarias e integración (`pnpm test`) | GitHub Actions | En cada push; el deploy solo corre si pasan |
| Pruebas E2E de interfaz (Playwright) | GitHub Actions (repo frontend) | En cada push |

Código de la suite: [`tests/sla/sla-suite.ts`](tests/sla/sla-suite.ts). Reporte histórico: [`tests/sla/sla-report.ts`](tests/sla/sla-report.ts). Timers: [`deploy/systemd/`](deploy/systemd/).

La suite le pega al sistema **real y público**: `https://api.freelancerhub.org/api` y `https://freelancerhub.org`. Mide lo mismo que vive un usuario, incluyendo Cloudflare, el backend y la base de datos.

## 2. Qué verifica

### 2.1 Disponibilidad (cada 5 min, no crea datos)

Comprueba que cada módulo responde y con el código HTTP correcto. En las rutas protegidas, la respuesta esperada es **401**: demuestra que el módulo está vivo y que la seguridad funciona.

| Módulo | Verificación | Espera |
|---|---|---|
| HEALTH | `/api/health`: API y base de datos arriba | 200 |
| FRONTEND | La aplicación web carga | 200 |
| PROJECTS | Feed público de convocatorias | 200 |
| SKILLS | Catálogo de habilidades | 200 |
| AUTH | El login rechaza credenciales inválidas | 401 |
| PROPOSALS, CONTRACTS, WALLET, PAYMENTS, CHAT, REVIEWS | La ruta exige token | 401 |
| **DECISIONS** *(nuevo)* | La priorización RICE exige token | 401 |
| **DISPUTES** *(nuevo)* | El panel de mediación exige token | 401 |

### 2.2 Funcional (cada hora)

Simula un caso de negocio real de punta a punta. Cada corrida usa usuarios de prueba nuevos (`@freelancerhub.test`):

1. **AUTH:**
   - Registro de cliente y de freelancer.
   - Login.
   - Un freelancer no puede crear convocatorias (403).
2. **PROJECTS:** el cliente publica una convocatoria.
3. **PROPOSALS:**
   - El freelancer envía una propuesta de 8,000 en 2 hitos.
   - Una propuesta duplicada se rechaza (409).
   - El cliente ve las propuestas recibidas.
4. **CONTRACTS:**
   - Se crea el contrato en borrador (DRAFT).
   - La convocatoria pasa a CLOSED.
5. **DECISIONS (RICE, nuevo):**
   - Un esfuerzo 0 se rechaza (400).
   - Se calculan los puntajes y se reordenan los hitos.
   - Se verifica que el hito de mayor puntaje (40) quede primero.
6. **MILESTONES:** no se puede aprobar un hito sin fondos.
7. **PAYMENTS:** el cliente registra una tarjeta tokenizada.
8. **ESCROW:** el cliente fondea; se verifica estado IN_PROGRESS y custodia = 8,000.
9. **CONTRACTS:** un tercero no puede ver el contrato (403).
10. **MILESTONES:**
    - Cada hito se entrega y se aprueba, en el orden que definió RICE.
    - Una doble aprobación se rechaza (409).
11. **CONTRACTS:** el contrato queda COMPLETED con custodia = 0.
12. **WALLET (retiro, nuevo en web):**
    - El freelancer recibió 7,200 (8,000 menos 10% de comisión).
    - Un retiro mayor al saldo se rechaza.
    - Una CLABE inválida se rechaza.
    - Un retiro de 1,000 deja el saldo en 6,200.
13. **REVIEWS:**
    - Reseña ciega: la del cliente no se ve hasta que el freelancer califica.
    - Después se publican las dos.
14. **CHAT:** se abre una conversación, se envía un mensaje y el otro lo lee.
15. **DISPUTES (nuevo), sobre un segundo contrato fondeado:**
    - Un motivo muy corto se rechaza (400).
    - Un tercero no puede abrir la disputa (403).
    - El freelancer abre la disputa; el contrato queda DISPUTED con los fondos retenidos.
    - No se puede aprobar el hito mientras dura la disputa (fondos congelados).
    - Un usuario que no es ADMIN no puede ver el panel de mediación (403).
    - Si hay credenciales de mediador, el ADMIN ve la disputa, dictamina un reembolso y el contrato se cierra con custodia = 0.

## 3. Módulos nuevos solicitados por el cliente y su efecto en las pruebas

Durante el proyecto, el cliente pidió completar en web tres funciones del documento de requerimientos:

| Solicitud | HU | Qué se agregó | Cómo lo cubre la prueba |
|---|---|---|---|
| Priorizar hitos con RICE | HU-09 | Endpoint `POST /v1/contracts/:id/milestones/prioritize` (patrón Strategy) y pantalla `/contracts/:id/rice` | Módulo `DECISIONS`: disponibilidad (401), validación de esfuerzo, cálculo y reordenamiento |
| Disputas con mediación | HU-12 | Botón y formulario "Abrir disputa" en el contrato, `GET /v1/contracts/disputes` y panel `/admin/disputes` | Módulo `DISPUTES`: apertura, fondos congelados, permisos, dictamen del mediador |
| Billetera en web | HU-14 | Pantalla `/wallet`: saldo, custodia, historial y retiro a CLABE | Módulo `WALLET`: retiro válido, retiro excedido y CLABE inválida |

Este cambio de alcance se gestionó como dicta el **Triángulo de Hierro**: más alcance a cambio de más tiempo, sin bajar la calidad. **Antes de liberar cada módulo nuevo se agregaron sus verificaciones a la suite**, que pasó de 46 a ~70 verificaciones por corrida. Así, el nivel de servicio de los módulos nuevos se mide igual que el de los existentes desde el primer día.

Al agregar los módulos también se corrigió una falla de seguridad: el registro público permitía crear cuentas `ADMIN`. Ahora solo se admite CLIENT o FREELANCER, y un mediador se nombra con `scripts/promote-admin.ts`.

## 4. Logs que genera

Todos los logs se guardan en `logs/sla/` del servidor:

| Archivo | Contenido |
|---|---|
| `AAAA-MM-DD.jsonl` | Una línea JSON por verificación |
| `summary-AAAA-MM-DD.jsonl` | Una línea por módulo y corrida: disponibilidad, p50, p95 y si cumple el SLO |
| `alerts.jsonl` | Cambios de estado: `DEGRADADO` y `RECUPERADO` (con duración del incidente) |

Ejemplo de verificación:

```json
{"timestamp":"2026-11-30T19:02:07.134Z","runId":"b1d60269","suite":"FUNCTIONAL","module":"CONTRACTS","step":"Cliente formaliza contrato (DRAFT)","method":"POST","path":"/v1/contracts","status":500,"expected":[201],"latencyMs":179,"result":"FAIL","error":"Ocurrió un error inesperado en el servidor."}
```

Ejemplo de resumen:

```json
{"timestamp":"2026-11-30T19:20:03.512Z","runId":"bd71855f","module":"HEALTH","checks":1,"passed":1,"availabilityPct":100,"latencyP50Ms":412,"latencyP95Ms":412,"sloMet":true}
```

Ejemplo de alerta:

```json
{"timestamp":"...","runId":"...","type":"RECUPERADO","module":"CONTRACTS","detail":"Cliente formaliza contrato (DRAFT): ...","since":"...","durationMin":31}
```

Además, el backend escribe su propio **log de aplicación**: cada petición con contexto, acción, código, usuario y latencia. Los dos logs se usan juntos. El de SLA **detecta** el problema y el de aplicación sirve para **diagnosticar** la causa.

## 5. Cómo se evalúan los niveles de servicio

Objetivos (SLO) por módulo, definidos en `tests/sla/sla-suite.ts`:

| Indicador (SLI) | Objetivo (SLO) | Justificación |
|---|---|---|
| Disponibilidad = verificaciones OK / totales | ≥ 99% | Equivale a un máximo de ~7 h de falla al mes |
| Latencia p95 | ≤ 800 ms | El 95% de las operaciones se siente fluido para el usuario |
| MTTR (tiempo medio de recuperación) | Se mide con `alerts.jsonl` | Diferencia entre `DEGRADADO` y `RECUPERADO` |

Cómo leerlos:

```bash
# Histórico por módulo: verificaciones, fallas, disponibilidad, p95 y última falla
node_modules/.bin/tsx tests/sla/sla-report.ts
node_modules/.bin/tsx tests/sla/sla-report.ts 2026-12-01   # un solo día

# Incidentes y su duración
cat logs/sla/alerts.jsonl
```

### Caso real detectado

El 30-nov-2026, la suite marcó **CONTRACTS** en 90.91% por un error 500 al crear contratos:

1. **Detección.** La línea `FAIL` del log SLA indicaba el módulo, el paso y el código 500.
2. **Diagnóstico.** El log de aplicación mostró `The column contracts.dispute_reason does not exist`: a la base de datos le faltaba una migración.
3. **Corrección.** Se aplicó la migración (respaldo previo con `pg_dump`) y se ajustó `deploy.sh` para sincronizar el esquema en cada despliegue.
4. **Verificación.** La siguiente corrida salió 46/46 OK, y el módulo recuperó el cumplimiento del SLO.

## 6. Cómo ejecutarla (demostración)

Desde `freelancer_hub_backend`, con dependencias instaladas (`npm install`):

```bash
# Contra producción, flujo completo
API_URL=https://api.freelancerhub.org/api WEB_URL=https://freelancerhub.org npx tsx tests/sla/sla-suite.ts

# Solo disponibilidad (no crea datos)
SLA_MODE=availability API_URL=https://api.freelancerhub.org/api WEB_URL=https://freelancerhub.org npx tsx tests/sla/sla-suite.ts

# Reporte de lo acumulado en esta máquina
npx tsx tests/sla/sla-report.ts

# Todo en local (Postgres en Podman, backend, frontend y suite)
bash scripts/run-tests.sh
```

En el servidor:

```bash
systemctl --user list-timers 'freelancerhub-sla*'        # próximas ejecuciones
journalctl --user -u 'freelancerhub-sla@*' -n 100        # salida de las últimas corridas
tail -5 ~/freelancer_hub_backend/logs/sla/$(date +%F).jsonl
```

Variables opcionales:

| Variable | Uso |
|---|---|
| `SLA_MODE=availability` | Solo disponibilidad |
| `SLA_ADMIN_EMAIL` / `SLA_ADMIN_PASSWORD` | Prueba también la resolución de disputas por el mediador |
| `SLA_ALERT_WEBHOOK_URL` | Envía las alertas a un canal de Discord |

En el servidor se definen en `~/.config/freelancerhub-sla.env`, con permisos 600.
