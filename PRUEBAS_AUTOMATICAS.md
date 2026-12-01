# Pruebas automáticas, logs y niveles de servicio (SLA)

Este documento explica qué pruebas automáticas tiene FreelancerHub, cómo se ejecutan, qué registran en los logs y cómo esos logs sirven para evaluar los niveles de servicio.

## Las 3 pruebas: cómo correrlas

Todo se corre desde la carpeta `freelancer_hub_backend` con **un solo comando**, que es **el mismo en Windows, Linux y macOS** (PowerShell, CMD o terminal). El comando levanta un entorno de prueba aislado y desechable: base de datos en memoria, backend y frontend. Corre la prueba, imprime el reporte y borra todo al terminar. Solo quedan los logs en `logs/sla/`.

### La forma más fácil: el menú

- **Windows:** doble clic en `pruebas.bat` (en la carpeta `freelancer_hub_backend`).
- **Cualquier sistema:** `npm run pruebas`.

Abre un menú con las 3 pruebas y una descripción corta de cada una. También permite:

- Mostrar u ocultar el navegador de la prueba 3.
- Borrar los logs anteriores antes de correr.
- Ver el reporte acumulado.
- **Diagnóstico**: revisa Node, Podman, la máquina de Podman, los dos repos, las dependencias, el `.env`, el navegador y los puertos, y dice exactamente qué falta y cómo resolverlo. Es lo primero que hay que correr en una computadora nueva.

```
═══ FreelancerHub · Pruebas automáticas ═══

  [1] Prueba 1 · Disponibilidad (13 verificaciones, ~5 s)
  [2] Prueba 2 · Funcional por API (70 verificaciones, ~10 s)
  [3] Prueba 3 · Sistema completo en navegador (7 verificaciones, ~10 s)
  [4] Las 3 pruebas juntas (77 verificaciones, ~30 s)

  [N] Mostrar navegador en la prueba 3: SÍ
  [L] Borrar logs anteriores antes de correr: SÍ
  [D] Diagnóstico: revisar que la computadora tenga todo lo necesario
  [R] Ver el reporte acumulado de los logs
  [S] Salir
```

### Por comando

| # | Prueba | Qué responde | Verificaciones | Comando |
|---|---|---|---|---|
| 1 | **Disponibilidad** | ¿Cada módulo está arriba y protegido? | 13 | `npm run test:all -- --clean --only disponibilidad` |
| 2 | **Funcional** (flujo de negocio por API; incluye la 1) | ¿La lógica de negocio funciona de punta a punta? | 70 | `npm run test:all -- --clean --only funcional` |
| 3 | **Sistema completo** (navegador real, sin simulaciones) | ¿Frontend, backend y base de datos funcionan juntos? | 7 | `npm run test:all -- --clean --only sistema --headed` |
| — | **Las 3 juntas** | Todo lo anterior en una sola tirada | 77 | `npm run test:all -- --clean --headed` |
| — | **Modo demostración** | Deja el sistema arriba en http://localhost:5174 y repite las 3 cada 2 min | 77 por vuelta | `npm run test:all -- --clean --cada 120` |

- El `--` después de `test:all` es obligatorio: así npm le pasa las opciones al script.
- `--clean` borra los logs anteriores para que el reporte muestre solo esa ejecución.
- `--headed` muestra el navegador mientras la prueba 3 llena formularios y da clics por su cuenta. Sin esa opción, corre oculto.
- Al final de cada comando sale el reporte por módulo: verificaciones, fallas, disponibilidad y p95.

### Preparar la computadora (una sola vez)

1. **Node.js 20 o superior** y **Podman**.
   - En Windows: instala Podman Desktop y crea la máquina de Podman. El comando la enciende solo si está apagada.
2. Clona los **dos repos en la misma carpeta**, con estos nombres:
   ```
   alguna-carpeta/
   ├── freelancer_hub_backend/
   └── freelancer_hub_frontend/
   ```
3. Instala dependencias en los dos: `npm install` (o `pnpm install`).
4. Pon el archivo `.env` en `freelancer_hub_backend` (el mismo que usan para desarrollo). La prueba **no** usa su `DATABASE_URL`: crea su propia base desechable.
5. Navegador para la prueba 3:
   - **Windows:** no hay que instalar nada. Usa Microsoft Edge, que viene con el sistema.
   - **Linux/macOS:** usa el Chromium o Chrome instalado. Si no hay, ejecuta `npx playwright install chromium` en `freelancer_hub_frontend`.
6. Los puertos 5434, 4100 y 5174 deben estar libres. Si alguno está ocupado, el comando se detiene sin tocar nada.

Si se interrumpe con **Ctrl+C**, igual se borran la base desechable, el backend y el frontend de prueba.

En el servidor de producción, las pruebas 1 y 2 corren solas por timer: la 1 cada 5 minutos y la 2 cada hora, con limpieza de sus datos al terminar (ver sección 2.4). La prueba 3 se ejecuta en local.

## 1. Resumen

| Qué | Dónde | Cuándo |
|---|---|---|
| Suite de **disponibilidad** (13 verificaciones) | Servidor de producción, timer systemd | Cada 5 minutos |
| Suite **funcional** (flujo de negocio completo, ~70 verificaciones) | Servidor de producción, timer systemd | Cada hora (minuto :02) |
| Pruebas unitarias e integración (`pnpm test`) | GitHub Actions | En cada push; el deploy solo corre si pasan |
| Pruebas E2E de interfaz (Playwright, API simulada) | GitHub Actions (repo frontend) | En cada push; el deploy del frontend solo corre si pasan |
| **E2E de sistema completo** (Playwright, sin simulaciones, 7 verificaciones) | Local, con `npm run test:all` | En cada ejecución local, después de la suite |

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

### 2.3 ¿Qué capa verifica cada prueba?

| Prueba | Backend | Frontend |
|---|---|---|
| Suite SLA (disponibilidad y funcional) | **Completo**: llama a la API real por HTTP, igual que la app, y valida códigos, reglas de negocio, permisos y saldos en la BD | Solo disponibilidad: que la aplicación web publicada cargue (200) |
| Playwright E2E (`e2e/core-business-flow.spec.ts`) | No: las respuestas de la API se simulan con `page.route` | **Completo**: abre un navegador real, llena formularios, da clics y valida lo que se ve en pantalla |
| **E2E de sistema completo** (`freelancer_hub_frontend/e2e-fullstack/system-flow.spec.ts`) | **Sí, el real** | **Sí, el real** |
| `pnpm test` (unitarias e integración) | Casos de uso, estrategias (RICE) y validaciones | No |

La suite SLA no da clics en la interfaz: prueba la lógica a través de la API. La E2E con API simulada prueba la interfaz por separado. La **E2E de sistema completo** une las dos capas: un navegador real usa el frontend real, que habla con el backend y la base de datos reales.

### 2.3.1 E2E de sistema completo (módulo `E2E_UI`)

Es 100% automática: Playwright abre un navegador (Chromium, o Edge en Windows) y llena los formularios y da los clics por su cuenta. Cada paso hace algo en pantalla y luego lo comprueba por **otra vía**, para demostrar que el dato atravesó todas las capas:

```
navegador -> frontend -> API -> base de datos -> API -> frontend de otro usuario
```

| # | Paso | Qué demuestra |
|---|---|---|
| 1 | UI: cliente se registra en el formulario | El formulario valida y la app lleva al onboarding |
| 2 | API confirma que la cuenta existe en la BD | El registro hecho en pantalla se guardó en la base de datos |
| 3 | UI: cliente publica una convocatoria | Formulario de convocatoria con habilidades, fecha y presupuesto |
| 4 | API confirma que la convocatoria se guardó | El dato capturado en pantalla llegó a la base de datos |
| 5 | UI: freelancer se registra en el formulario | El registro funciona con el otro rol |
| 6 | UI: freelancer cierra sesión e inicia sesión | El login por pantalla funciona contra la API real |
| 7 | UI: freelancer ve la convocatoria del cliente en el feed | Lo que capturó un usuario lo ve otro en su pantalla, pasando por la BD |

Cada paso se registra en el mismo log (`logs/sla/AAAA-MM-DD.jsonl`) con `module: "E2E_UI"` y `method: "UI"`, así que aparece en el reporte por módulo junto a los demás. Su latencia p95 (~2.4 s) es mayor porque mide un paso completo de usuario (cargar la página, llenar y enviar), no una sola petición HTTP.

Cuando un paso falla, se guardan una captura de pantalla y una traza en `logs/sla/run/e2e/`. Durante el desarrollo la prueba detectó una regla real del formulario: el nombre no admite números.

Corre en local, no en el servidor de producción, porque requiere un navegador instalado.

### 2.4 ¿Insertan datos? ¿Se quedan?

- **Disponibilidad (cada 5 min): no.** Solo consulta y recibe 200/401.
- **Funcional (cada hora): sí, pero se borran al terminar la corrida.**
  - Durante la corrida crea datos reales: 3 usuarios, 2 convocatorias, propuestas, 2 contratos, movimientos de billetera, reseñas, un chat y una disputa. Así se comprueba que escribir en la base de datos funciona de verdad.
  - Al terminar, el timer ejecuta [`tests/sla/sla-cleanup.ts`](tests/sla/sla-cleanup.ts), que elimina esas cuentas y todo lo relacionado en cascada (`onDelete: Cascade` en el esquema).
  - Solo borra cuentas del dominio reservado `@freelancerhub.test` con los prefijos de la suite (`sla-client-`, `sla-freelancer-`, `e2e-ui-`). Nunca toca al mediador ni a ninguna cuenta real.
  - Cada limpieza queda registrada en `logs/sla/cleanup.jsonl`.
- **Local (`npm run test:all`): no deja nada.** Cada ejecución crea una base de datos **desechable** en Podman, en memoria (tmpfs) y sin volumen, con puertos propios (5434, 4100 y 5174). Al terminar, se eliminan la base, el backend y el frontend de prueba. Nunca usa ni modifica la base de datos de desarrollo ni la de producción.

Mientras existen, los datos de prueba tampoco se ven: las convocatorias quedan en `CLOSED` y las cuentas de prueba se excluyen del chat.

**La evidencia no se pierde con la limpieza**: vive en los logs (`logs/sla/*.jsonl`), no en esos registros. Por eso se puede entregar el sistema a un cliente y correr las pruebas cuantas veces sea sin ensuciar sus datos.

### 2.5 Respuesta corta para la exposición

> **¿La prueba verifica el backend y el frontend?**
>
> Cada capa tiene su prueba.
>
> - La suite que corre siempre en producción (cada 5 minutos y cada hora) prueba el **backend a fondo**: lógica de negocio, permisos, saldos y base de datos, todo a través de la API real. Del frontend verifica que la aplicación web publicada esté arriba.
> - Las **pantallas** (clics, formularios y lo que ve el usuario) las prueba **Playwright** en GitHub Actions en cada push. El despliegue del frontend solo ocurre si esas pruebas pasan.
> - El **sistema completo junto** lo prueba la **E2E de sistema completo**, que corre en local con `npm run test:all`. Un navegador real, sin simulaciones, se registra, publica una convocatoria y entra con otro usuario a verla. Cada paso se comprueba también contra la API, así que demuestra que el dato viajó de la pantalla a la base de datos y de regreso a la pantalla de otra persona. Es 100% automática.
>
> **¿Las pruebas insertan datos?**
>
> - La de disponibilidad no.
> - La funcional sí, en la base de datos real y a propósito, para demostrar que guardar datos funciona. Pero **al terminar cada corrida se borran solos**: solo las cuentas de prueba `@freelancerhub.test` y todo lo que crearon. La evidencia queda en los logs.
> - La ejecución local usa una **base de datos desechable** que se elimina al terminar, así que no toca ni los datos de desarrollo ni los de producción.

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

# Todo en local, en una sola tirada (Windows, Linux o macOS)
npm run test:all -- --clean

# Igual, pero mostrando el navegador de la E2E para que se vea en vivo
npm run test:all -- --clean --headed
```

`npm run test:all` ejecuta [`scripts/run-tests.ts`](scripts/run-tests.ts) y hace todo sin pasos manuales (en Linux/macOS, `bash scripts/run-tests.sh` es un atajo al mismo script):

1. Levanta una base de datos **desechable** en Podman: vacía, en memoria y en el puerto 5434.
2. Crea el esquema de Prisma.
3. Arranca el backend (:4100) y el frontend (:5174) de prueba.
4. Crea el mediador `sla-mediador@freelancerhub.test` (ADMIN) en esa base.
5. Corre la suite de la API (70 verificaciones).
6. Corre la E2E de sistema completo en navegador (7 verificaciones, módulo `E2E_UI`).
7. Imprime el reporte por módulo (77 verificaciones).
8. Elimina la base de datos desechable y apaga el backend y el frontend de prueba. Solo quedan los logs.

Opciones:

- `--clean` borra los logs anteriores.
- `--headed` muestra el navegador mientras trabaja la E2E.
- `--only disponibilidad|funcional|sistema` corre solo una de las 3 pruebas.
- `--loop` repite todo cada 5 minutos hasta Ctrl+C.
- `--cada 120` es el modo demostración: igual que `--loop`, pero cada 120 s y mostrando la URL de la aplicación para usarla en vivo.
- `npm run logs -- --desde 09:10` muestra los logs de aplicación y de pruebas desde esa hora local (`--usuario`, `--solo app|pruebas`, `--csv`). Guía de la exposición: [GUIA_EXPOSICION.md](GUIA_EXPOSICION.md).

Requisitos: ver "Preparar la computadora" al inicio de este documento.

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
