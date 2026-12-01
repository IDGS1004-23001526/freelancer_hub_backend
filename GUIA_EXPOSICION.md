# Guía para exponer las pruebas y los logs

Guía rápida para la revisión del 3er parcial. Sigue el orden en que el profesor pregunta, según lo que contó otro equipo que ya pasó:

1. **Los logs:** en qué archivo y formato los guardan, y qué estructura tienen (quién, cuándo, qué pasó).
2. **Un flujo en vivo:** él dice "son las 9:10, desde ahorita quiero ver su log". Ustedes hacen algo en la app y le muestran las líneas que se generaron.
3. **El pipeline:** cómo saben, de forma constante, que el sistema está bien, y cómo se ve eso en los logs desde la hora que él diga.

> Detalle completo de las pruebas: [PRUEBAS_AUTOMATICAS.md](PRUEBAS_AUTOMATICAS.md).

---

## 0. Antes de entrar (5 minutos antes)

```bash
ssh freelancer                                    # entra al servidor
cd ~/freelancer_hub_backend
systemctl --user list-timers | grep freelancerhub # deben salir 2 timers con su próxima ejecución
```

- Ten abierta https://freelancerhub.org en el navegador, con una cuenta **tuya** (no crees cuentas nuevas en vivo).
- Ten una segunda terminal ya dentro del servidor.
- **No hagas push a `main` antes de la revisión.** El deploy recrea el contenedor del backend y borra el log de aplicación del día (vive dentro del contenedor). El log de las pruebas no se borra, porque está en el servidor.

### La hora: el detalle que confunde

Los logs guardan la hora en **UTC** (termina en `Z`). México centro es **UTC−6**:

| Hora en el salón | Cómo aparece en el archivo |
|---|---|
| 09:10 | `15:10Z` |
| 11:30 | `17:30Z` |

Qué decir: *"Guardamos en UTC, que es el estándar para servidores; restamos 6 horas. El script que usamos para leerlos ya los muestra en hora local."*

`npm run logs` (o `~/ver-logs.ts` en el servidor) recibe la hora local y la convierte sola. El encabezado muestra las dos horas.

---

## 1. "¿En qué archivo exportan sus logs? ¿Qué estructura tienen?"

**Respuesta corta:** *"En archivos JSON Lines: una línea JSON por evento, un archivo por día. Tenemos dos logs: el de la aplicación, que registra lo que hace cada usuario, y el de las pruebas automáticas, que mide el nivel de servicio. Además, podemos exportarlos a CSV."*

| Log | Dónde | Qué registra |
|---|---|---|
| Aplicación | `logs/AAAA-MM-DD/combined.log` (dentro del contenedor del backend) | Cada petición y cada acción de negocio: login, convocatorias, contratos, pagos, chat |
| Aplicación por tema | `http.log`, `business.log`, `chat.log`, `warn.log` y `error.log` en la misma carpeta | El mismo evento, separado por tipo para buscar más rápido |
| Pruebas | `logs/sla/AAAA-MM-DD.jsonl` (en el servidor) | Cada verificación automática: módulo, paso, código HTTP, latencia, PASS/FAIL |
| Resumen | `logs/sla/summary-AAAA-MM-DD.jsonl` | Por módulo y corrida: disponibilidad, p50, p95, si cumple el SLO |
| Alertas | `logs/sla/alerts.jsonl` | DEGRADADO / RECUPERADO con la duración del incidente |

**¿Por qué JSONL y no TXT?** Cada línea se procesa sola, se puede filtrar por campo (`jq`, Excel, Python) y no se corrompe si el proceso se cae a la mitad. Además, a diferencia de un TXT, tiene campos con nombre, y a diferencia de un CSV, cada evento puede traer campos distintos.

### Explicar una línea del log de aplicación (quién, cuándo, qué)

```json
{"timestamp":"2026-12-01T16:02:15.171Z","level":"INFO","message":"Autenticación de usuario exitosa","context":"AUTH","action":"LOGIN_SUCCESS","statusCode":200,"userId":"bf0ff4ab-…","metadata":{"email":"…","role":"ADMIN"}}
```

| Campo | Responde | Ejemplo |
|---|---|---|
| `timestamp` | **Cuándo** (UTC, con milisegundos) | `2026-12-01T16:02:15.171Z` = 10:02:15 local |
| `userId` (y `metadata.email` en login/registro) | **Quién** | El usuario que hizo la acción |
| `context` + `action` | **Qué** y en qué módulo | `AUTH` · `LOGIN_SUCCESS` |
| `message` | Qué pasó, en palabras | "Autenticación de usuario exitosa" |
| `statusCode` | Resultado | 200 éxito, 4xx error del usuario, 5xx error del servidor |
| `level` | Gravedad | `INFO`, `WARN` (4xx), `ERROR` (5xx) |
| `durationMs` | Cuánto tardó (en líneas HTTP) | `12` |

### Exportar a CSV (si lo pide)

```bash
node_modules/.bin/tsx ~/ver-logs.ts --desde 09:10 --csv logs-revision.csv
```

El CSV trae la hora local y la UTC, y se abre en Excel con acentos.

---

## 2. "Hagan un flujo en su sistema y muéstrenme el log desde ahorita"

1. **Anota la hora que dice el profesor.** Ejemplo: 09:10.
2. En https://freelancerhub.org, con tu cuenta:
   - Inicia sesión.
   - Haz 2 o 3 acciones: ver convocatorias, abrir una, mandar un mensaje de chat o ver la billetera.
   - Si quieres mostrar un error, intenta entrar con una contraseña incorrecta.
3. En la terminal del servidor:

```bash
cd ~/freelancer_hub_backend
podman cp freelancer_hub_backend:/app/logs/. logs/                        # trae el log de la app al servidor
node_modules/.bin/tsx ~/ver-logs.ts --desde 09:10 --usuario tu@correo.com # solo lo que hiciste tú
```

Sale algo así:

```
10:02:15  APP     INFO   tu@correo.com    AUTH · LOGIN_SUCCESS
                          Autenticación de usuario exitosa [200]
10:02:15  APP     INFO   tu@correo.com    CONTRACT · LIST_DISPUTES
                          Disputas abiertas consultadas [200]
10:02:15  APP     INFO   tu@correo.com    HTTP · GET_/api/v1/contracts/disputes
                          GET /api/v1/contracts/disputes -> 200 (12ms)
```

Qué decir mientras lo enseñas: *"A las 9:12 este usuario inició sesión. Se registró la acción de negocio (`LOGIN_SUCCESS`) y la petición HTTP con su código y lo que tardó. Después consultó convocatorias…"*

- **Sin `--usuario`** sale todo, también las peticiones de las pruebas automáticas que corren cada 5 minutos. Eso sirve para la parte 3.
- **El intento de login fallido** sale como anónimo, con `WARN` y `InvalidCredentialsException [401]`, porque todavía no hay sesión. Es un buen ejemplo de que también se registran los errores.

Para ver la línea cruda (si quiere el archivo original):

```bash
podman exec freelancer_hub_backend tail -5 logs/$(date -u +%F)/combined.log
```

---

## 3. "¿Cómo saben que su sistema está bien? ¿Dónde se ve en los logs?"

**Respuesta corta:** *"Tenemos pruebas automáticas que corren solas en el servidor con timers de systemd. La de disponibilidad corre cada 5 minutos y revisa los 15 módulos. La funcional corre cada hora y hace un caso de negocio completo: registro, convocatoria, propuesta, contrato, pago en custodia, entregas, retiro, reseñas, chat y disputa. Cada verificación queda en el log, y con eso calculamos disponibilidad, latencia p95 y tiempo de recuperación por módulo contra nuestro objetivo: 99% de disponibilidad y p95 de 800 ms o menos."*

Enséñalo así:

```bash
systemctl --user list-timers | grep freelancerhub                     # 1. el pipeline está programado
node_modules/.bin/tsx ~/ver-logs.ts --desde 09:10 --solo pruebas      # 2. lo que verificó desde la hora que dijo
node_modules/.bin/tsx tests/sla/sla-report.ts                         # 3. el nivel de servicio por módulo
cat logs/sla/alerts.jsonl                                             # 4. incidentes y cuánto duraron
```

- **El paso 2** muestra cada verificación con módulo, código esperado y obtenido, latencia y PASS/FAIL. Si pasaron más de 5 minutos desde la hora que dijo, ya hay al menos una corrida.
- **Si no ha pasado ninguna corrida** desde esa hora, lánzala a mano:

  ```bash
  systemctl --user start freelancerhub-sla@availability.service
  ```

  Luego repite el paso 2.
- **Sin `--solo pruebas`** se ven juntas, en la misma línea de tiempo, la línea `PRUEBA` y la línea `APP` que esa prueba generó en el backend. Esa es la prueba de que el monitoreo se refleja en los dos logs.

Además de esto:
- GitHub Actions corre pruebas unitarias y E2E en cada push y solo despliega si pasan.
- `npm run test:all` corre las 3 pruebas en local con un navegador real.

### Caso real que conviene contar

El 30 de noviembre la prueba funcional marcó CONTRACTS con error 500 al crear contratos. En el log de aplicación vimos `column contracts.dispute_reason does not exist`: faltaba una migración. La aplicamos, corregimos `deploy.sh` y en 26 minutos estaba recuperado. **El log de pruebas detecta; el de aplicación diagnostica.**

---

## 4. Preguntas probables

| Pregunta | Respuesta |
|---|---|
| ¿Cada cuánto corren las pruebas? | Disponibilidad cada 5 min y funcional cada hora (minuto :02), las dos con systemd en el servidor de producción. |
| ¿Las pruebas ensucian la base de datos? | No. Usan cuentas del dominio reservado `@freelancerhub.test` y, al terminar cada corrida, un script las borra en cascada. La limpieza queda registrada en `logs/sla/cleanup.jsonl`. |
| ¿Qué es p95? | El 95% de las peticiones tardó eso o menos. Mide la experiencia del usuario mejor que el promedio, porque no esconde las lentas. |
| ¿Qué pasa si un módulo falla? | Al final de cada corrida se compara contra el SLO; si deja de cumplir se escribe `DEGRADADO` en `alerts.jsonl` (y opcionalmente se avisa a Discord). Cuando se recupera, se escribe `RECUPERADO` con la duración. De ahí sale el MTTR. |
| ¿Cuánto guardan los logs? | El de aplicación, 14 días (se purga solo). El de pruebas, indefinido. |
| ¿Por qué hay tantos 401 en el log? | Son las pruebas de disponibilidad: entran a rutas protegidas sin token a propósito. Que respondan 401 demuestra que el módulo está vivo y que exige sesión. |
| ¿Cómo prueban front y back juntos? | Con la prueba 3: Playwright abre un navegador real, registra un cliente, publica una convocatoria y un freelancer la ve. Cada paso se confirma contra la API. |
| ¿Resultados? | En 21.5 h hubo 5,291 de 5,296 verificaciones OK (99.91%), un p95 de 422 ms y 3 incidentes con un MTTR de unos 12 min. Están en el reporte impreso. |

---

## 5. Plan B: todo en local

Si no hay internet o falla el servidor:

```bash
cd freelancer_hub_backend
npm run test:all -- --clean --headed            # levanta todo, corre las 3 pruebas y apaga
npm run logs -- --desde 09:10                   # logs de app y pruebas desde esa hora (hora local)
npm run logs -- --desde 09:10 --csv logs.csv    # exportado a CSV
```

En Windows: doble clic en `pruebas.bat` (opción 4) y luego `npm run logs -- --desde 09:10`.

---

## Acordeón de comandos (servidor)

```bash
ssh freelancer && cd ~/freelancer_hub_backend
podman cp freelancer_hub_backend:/app/logs/. logs/               # SIEMPRE antes de ver el log de app
node_modules/.bin/tsx ~/ver-logs.ts --desde HH:MM                # todo, en hora local
node_modules/.bin/tsx ~/ver-logs.ts --desde HH:MM --usuario CORREO
node_modules/.bin/tsx ~/ver-logs.ts --desde HH:MM --solo pruebas
node_modules/.bin/tsx ~/ver-logs.ts --desde HH:MM --csv salida.csv
node_modules/.bin/tsx tests/sla/sla-report.ts                    # nivel de servicio por módulo
cat logs/sla/alerts.jsonl                                        # incidentes
systemctl --user list-timers | grep freelancerhub                # pipeline programado
systemctl --user start freelancerhub-sla@availability.service    # forzar una corrida ahora
```
