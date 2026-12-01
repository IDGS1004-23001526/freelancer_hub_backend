# Guía para exponer las pruebas y los logs

Guía rápida para la revisión del 3er parcial. **La demostración se hace en local**, en un entorno desechable que no toca la base de datos real ni producción. Sigue el orden en que el profesor pregunta, según lo que contó otro equipo que ya pasó:

1. **Los logs:** en qué archivo y formato los guardan, y qué estructura tienen (quién, cuándo, qué pasó).
2. **Un flujo en vivo:** él dice "son las 9:10, desde ahorita quiero ver su log". Ustedes hacen algo en la app y le muestran las líneas que se generaron.
3. **El pipeline:** cómo saben, de forma constante, que el sistema está bien, y cómo se ve eso en los logs desde la hora que él diga.

> Detalle completo de las pruebas: [PRUEBAS_AUTOMATICAS.md](PRUEBAS_AUTOMATICAS.md).

---

## 0. Antes de entrar (10 minutos antes)

Arranca el **modo demostración**. Deja el sistema completo encendido y corre las pruebas automáticas cada 2 minutos:

- **Windows:** doble clic en `pruebas.bat`, opción **5**.
- **Cualquier sistema:**

  ```bash
  cd freelancer_hub_backend
  npm run test:all -- --clean --cada 120
  ```

Espera a que aparezca esto (tarda ~1 minuto):

```
================ SISTEMA ARRIBA ================
  Aplicación:  http://localhost:5174   (registra una cuenta y usa la app)
  API:         http://localhost:4100/api
  Mediador:    sla-mediador@freelancerhub.test / MediadorLocal2026x
  Pruebas:     se repiten cada 120 s
  Ver logs:    en otra terminal, npm run logs -- --desde HH:MM
  Ctrl+C apaga todo y borra la base de datos desechable.
================================================
```

Luego deja preparado:

- **Navegador:** http://localhost:5174, con una cuenta que registres ahí mismo (por ejemplo `demo@equipo.com`). La base es desechable, así que puedes crear lo que quieras.
- **Segunda terminal:** abierta en `freelancer_hub_backend`, para ver los logs.
- **No cierres la primera terminal.** Ctrl+C ahí apaga todo; hazlo solo al terminar la revisión.

### Qué decir si pregunta por qué en local

*"Es el mismo sistema que está en producción, levantado en un entorno aislado: base de datos desechable, backend y frontend. Así demostramos sin arriesgar los datos reales. En producción, las mismas pruebas corren solas cada 5 minutos desde hace días, y esos resultados están en el reporte impreso."*

### La hora: el detalle que confunde

Los logs guardan la hora en **UTC** (termina en `Z`). México centro es **UTC−6**:

| Hora en el salón | Cómo aparece en el archivo |
|---|---|
| 09:10 | `15:10Z` |
| 11:30 | `17:30Z` |

Qué decir: *"Guardamos en UTC, que es el estándar para servidores; restamos 6 horas. El script que usamos para leerlos ya los muestra en hora local."*

`npm run logs` recibe la hora local y la convierte sola. El encabezado muestra las dos horas.

---

## 1. "¿En qué archivo exportan sus logs? ¿Qué estructura tienen?"

**Respuesta corta:** *"En archivos JSON Lines: una línea JSON por evento, un archivo por día. Tenemos dos logs: el de la aplicación, que registra lo que hace cada usuario, y el de las pruebas automáticas, que mide el nivel de servicio. Además, podemos exportarlos a CSV."*

Todos están en `freelancer_hub_backend/logs/`:

| Log | Archivo | Qué registra |
|---|---|---|
| Aplicación | `logs/AAAA-MM-DD/combined.log` | Cada petición y cada acción de negocio: registro, login, convocatorias, contratos, pagos, chat |
| Aplicación por tema | `http.log`, `business.log`, `chat.log`, `warn.log` y `error.log` en la misma carpeta | El mismo evento, separado por tipo para buscar más rápido |
| Pruebas | `logs/sla/AAAA-MM-DD.jsonl` | Cada verificación automática: módulo, paso, código HTTP, latencia, PASS/FAIL |
| Resumen | `logs/sla/summary-AAAA-MM-DD.jsonl` | Por módulo y corrida: disponibilidad, p50, p95, si cumple el SLO |
| Alertas | `logs/sla/alerts.jsonl` | DEGRADADO / RECUPERADO con la duración del incidente |

Para enseñar el archivo crudo, ábrelo en VS Code o:

```bash
# Windows (PowerShell)
Get-Content logs\sla\2026-12-01.jsonl -Tail 3
# Linux/macOS
tail -3 logs/sla/2026-12-01.jsonl
```

El log de aplicación de la carpeta del día es `combined.log`. El nombre de la carpeta es la fecha.

**¿Por qué JSONL y no TXT?** Cada línea se procesa sola, se puede filtrar por campo (Excel, Python, `jq`) y no se corrompe si el proceso se cae a la mitad. Además, a diferencia de un TXT, tiene campos con nombre, y a diferencia de un CSV, cada evento puede traer campos distintos.

### Explicar una línea del log de aplicación (quién, cuándo, qué)

```json
{"timestamp":"2026-12-01T16:28:56.709Z","level":"INFO","message":"Autenticación de usuario exitosa","context":"AUTH","action":"LOGIN_SUCCESS","statusCode":200,"userId":"9f1c…","metadata":{"email":"demo@equipo.com","role":"CLIENT"}}
```

| Campo | Responde | Ejemplo |
|---|---|---|
| `timestamp` | **Cuándo** (UTC, con milisegundos) | `2026-12-01T16:28:56.709Z` = 10:28:56 local |
| `userId` (y `metadata.email` en login/registro) | **Quién** | El usuario que hizo la acción |
| `context` + `action` | **Qué** y en qué módulo | `AUTH` · `LOGIN_SUCCESS` |
| `message` | Qué pasó, en palabras | "Autenticación de usuario exitosa" |
| `statusCode` | Resultado | 200 éxito, 4xx error del usuario, 5xx error del servidor |
| `level` | Gravedad | `INFO`, `WARN` (4xx), `ERROR` (5xx) |
| `durationMs` | Cuánto tardó (en líneas HTTP) | `4` |

### Exportar a CSV (si lo pide)

```bash
npm run logs -- --desde 09:10 --csv logs-revision.csv
```

El CSV trae la hora local y la UTC, y se abre en Excel con acentos.

---

## 2. "Hagan un flujo en su sistema y muéstrenme el log desde ahorita"

1. **Anota la hora que dice el profesor.** Ejemplo: 09:10.
2. En http://localhost:5174:
   - Inicia sesión con tu cuenta de demostración.
   - Haz 2 o 3 acciones: publicar una convocatoria, verla en el feed o abrir la billetera.
   - Si quieres mostrar un error, intenta entrar con una contraseña incorrecta.
3. En la segunda terminal:

```bash
npm run logs -- --desde 09:10 --usuario demo@equipo.com    # solo lo que hiciste tú
```

Sale así (salida real de una prueba):

```
10:28:56  APP     INFO   demo.equipo@ejemplo.com   AUTH · REGISTER_USER
                          Nuevo usuario registrado exitosamente [201]
10:28:56  APP     INFO   demo.equipo@ejemplo.com   AUTH · LOGIN_SUCCESS
                          Autenticación de usuario exitosa [200]
10:28:56  APP     INFO   demo.equipo@ejemplo.com   WALLET · GET_WALLET
                          Balance e historial de billetera digital consultado [200]
10:28:56  APP     INFO   demo.equipo@ejemplo.com   HTTP · GET_/api/v1/wallet
                          GET /api/v1/wallet -> 200 (4ms)
```

Qué decir mientras lo enseñas: *"A las 9:12 este usuario inició sesión. Se registró la acción de negocio (`LOGIN_SUCCESS`) y la petición HTTP con su código y lo que tardó. Después consultó su billetera…"*

- **Sin `--usuario`** sale todo, también las peticiones de las pruebas automáticas. Eso sirve para la parte 3.
- **El login fallido** no sale con `--usuario`, porque todavía no hay sesión y se registra como anónimo. Para enseñarlo, quita `--usuario` y búscalo: `WARN · DOMAIN · InvalidCredentialsException [401]`. Es un buen ejemplo de que también se registran los errores.

---

## 3. "¿Cómo saben que su sistema está bien? ¿Dónde se ve en los logs?"

**Respuesta corta:** *"Tenemos pruebas automáticas que corren solas. En producción, la de disponibilidad corre cada 5 minutos y revisa los 15 módulos; la funcional, cada hora, hace un caso de negocio completo: registro, convocatoria, propuesta, contrato, pago en custodia, entregas, retiro, reseñas, chat y disputa. Aquí en local las tenemos corriendo cada 2 minutos. Cada verificación queda en el log, y con eso calculamos disponibilidad, latencia p95 y tiempo de recuperación por módulo contra nuestro objetivo: 99% de disponibilidad y p95 de 800 ms o menos."*

Enséñalo así, en la segunda terminal:

```bash
npm run logs -- --desde 09:10 --solo pruebas    # 1. lo que verificó desde la hora que dijo
npx tsx tests/sla/sla-report.ts                 # 2. el nivel de servicio por módulo
```

- **Paso 1:** cada verificación con módulo, código esperado y obtenido, latencia y PASS/FAIL.
- **La primera terminal** también muestra en vivo cada corrida y a qué hora será la siguiente ("Siguiente corrida: 09:14:02"). Si el profesor quiere verla, espera a esa hora y repite el paso 1.
- **Sin `--solo pruebas`** se ven juntas, en la misma línea de tiempo, la línea `PRUEBA` y la línea `APP` que esa prueba generó en el backend. Esa es la prueba de que el monitoreo se refleja en los dos logs.
- **La prueba 3** (navegador real) también corre en cada vuelta y aparece como módulo `E2E_UI`. Así se demuestra que front, back y base de datos funcionan juntos.

Además de esto, GitHub Actions corre pruebas unitarias y E2E en cada push y solo despliega si pasan.

### Caso real que conviene contar

El 30 de noviembre, en producción, la prueba funcional marcó CONTRACTS con error 500 al crear contratos. En el log de aplicación vimos `column contracts.dispute_reason does not exist`: faltaba una migración. La aplicamos, corregimos `deploy.sh` y en 26 minutos estaba recuperado. **El log de pruebas detecta; el de aplicación diagnostica.**

---

## 4. Preguntas probables

| Pregunta | Respuesta |
|---|---|
| ¿Cada cuánto corren las pruebas? | En producción, disponibilidad cada 5 min y funcional cada hora, las dos con systemd. En esta demostración, cada 2 min. |
| ¿Esto corre en producción o solo aquí? | Las dos cosas. En producción corre siempre, y de ahí salen los números del reporte (21.5 h y 5,296 verificaciones). Aquí lo mostramos en un entorno aislado para no tocar datos reales. |
| ¿Las pruebas ensucian la base de datos? | No. En local, la base es desechable y se borra al apagar. En producción, usan cuentas del dominio reservado `@freelancerhub.test` y un script las borra en cascada al terminar cada corrida (queda registrado en `logs/sla/cleanup.jsonl`). |
| ¿Qué es p95? | El 95% de las peticiones tardó eso o menos. Mide la experiencia del usuario mejor que el promedio, porque no esconde las lentas. |
| ¿Qué pasa si un módulo falla? | Al final de cada corrida se compara contra el SLO; si deja de cumplir se escribe `DEGRADADO` en `alerts.jsonl` (y opcionalmente se avisa a Discord). Cuando se recupera, se escribe `RECUPERADO` con la duración. De ahí sale el MTTR. |
| ¿Cuánto guardan los logs? | El de aplicación, 14 días (se purga solo). El de pruebas, indefinido. |
| ¿Por qué hay tantos 401 en el log? | Son las pruebas de disponibilidad: entran a rutas protegidas sin token a propósito. Que respondan 401 demuestra que el módulo está vivo y que exige sesión. |
| ¿Resultados? | En producción, en 21.5 h hubo 5,291 de 5,296 verificaciones OK (99.91%), un p95 de 422 ms y 3 incidentes con un MTTR de unos 12 min. Están en el reporte impreso. |

---

## 5. Si algo falla en local

- **Antes de la revisión**, corre `pruebas.bat` opción **D** (o `npm run pruebas` y luego D). Te dice qué falta: Podman, dependencias, `.env`, puertos.
- **"Puerto ocupado":** cierra otros backend o vite que tengas abiertos y vuelve a intentar.
- **Plan B, en el servidor y solo lectura:** `ssh freelancer`, luego `cd ~/freelancer_hub_backend` y `node_modules/.bin/tsx tests/sla/sla-report.ts`. Muestra el nivel de servicio real de producción sin tocar nada.

---

## Acordeón de comandos (local, en `freelancer_hub_backend`)

```bash
npm run test:all -- --clean --cada 120                     # terminal 1: modo demostración (o pruebas.bat, opción 5)
npm run logs -- --desde HH:MM                              # terminal 2: todo, en hora local
npm run logs -- --desde HH:MM --usuario CORREO             # solo lo que hizo ese usuario
npm run logs -- --desde HH:MM --solo pruebas               # solo las pruebas automáticas
npm run logs -- --desde HH:MM --solo app                   # solo el log de aplicación
npm run logs -- --desde HH:MM --csv salida.csv             # exportar a CSV
npx tsx tests/sla/sla-report.ts                            # nivel de servicio por módulo
```

Al terminar: Ctrl+C en la terminal 1. Se apaga todo y se borra la base de datos desechable.
