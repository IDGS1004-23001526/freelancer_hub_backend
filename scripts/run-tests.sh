#!/usr/bin/env bash
# Levanta un entorno de prueba AISLADO y desechable y ejecuta todas las pruebas automáticas.
#
#   bash scripts/run-tests.sh            # una ejecución + reporte
#   bash scripts/run-tests.sh --loop     # repite cada SLA_INTERVAL_SECONDS (300 por defecto) hasta Ctrl+C
#   bash scripts/run-tests.sh --clean    # borra logs/sla antes de empezar
#   bash scripts/run-tests.sh --headed   # muestra el navegador de la prueba E2E (para una demostración)
#   bash scripts/run-tests.sh --only disponibilidad   # solo la prueba 1
#   bash scripts/run-tests.sh --only funcional        # solo la prueba 2
#   bash scripts/run-tests.sh --only sistema          # solo la prueba 3 (navegador)
#
# Pasos: 1) Postgres desechable (Podman, puerto 5434, sin volumen)  2) esquema Prisma
#        3) backend :4100  4) frontend :5174  5) mediador  6) suite API (logs/sla/*.jsonl)
#        7) E2E de sistema completo en navegador (módulo E2E_UI)  8) reporte histórico
#
# Aislamiento: la base de datos de prueba vive solo en memoria del contenedor (tmpfs) y se elimina
# al terminar, junto con el backend y el frontend que arrancó. Usa puertos propios (5434, 4100, 5174),
# así que nunca reutiliza ni toca la base de datos ni los servidores de desarrollo o de producción.
# Lo único que queda al final son los logs en logs/sla/, que son la evidencia de la ejecución.
set -euo pipefail

BACKEND_DIR="$(cd "$(dirname "$0")/.." && pwd)"
FRONTEND_DIR="$(cd "$BACKEND_DIR/../freelancer_hub_frontend" && pwd)"
DB_CONTAINER="freelancer_hub_sla_test_db"
DB_PORT=5434
DB_PASSWORD="sla_test_desechable"
API_PORT=4100
WEB_PORT=5174
API_URL="http://localhost:${API_PORT}/api"
WEB_URL="http://localhost:${WEB_PORT}"
RUN_LOG_DIR="$BACKEND_DIR/logs/sla/run"
LOOP=false
CLEAN=false
HEADED=false
ONLY=""

while [ $# -gt 0 ]; do
    case "$1" in
        --loop) LOOP=true ;;
        --clean) CLEAN=true ;;
        --headed) HEADED=true ;;
        --only)
            ONLY="${2:-}"; shift
            case "$ONLY" in
                disponibilidad|funcional|sistema) ;;
                *) echo "--only acepta: disponibilidad, funcional o sistema"; exit 2 ;;
            esac
            ;;
        *) echo "Opción desconocida: $1"; exit 2 ;;
    esac
    shift
done

STARTED_PIDS=()
# Mata el proceso y todos sus descendientes (npm/pnpm lanzan tsx y vite como hijos).
kill_tree() {
    local child
    for child in $(pgrep -P "$1" 2>/dev/null); do kill_tree "$child"; done
    kill "$1" 2>/dev/null || true
}
cleanup() {
    for pid in "${STARTED_PIDS[@]:-}"; do
        [ -n "$pid" ] && kill_tree "$pid"
    done
    if podman container exists "$DB_CONTAINER" 2>/dev/null; then
        podman rm -f "$DB_CONTAINER" >/dev/null 2>&1 || true
        echo "Entorno de prueba eliminado: base de datos desechable, backend y frontend."
    fi
}
trap cleanup EXIT INT TERM

wait_for() {
    local url="$1" name="$2"
    for _ in $(seq 1 60); do
        curl -s -o /dev/null "$url" && { echo "  $name listo"; return 0; }
        sleep 1
    done
    echo "  ERROR: $name no respondió en 60 s ($url)"
    exit 1
}

port_busy() {
    curl -s -o /dev/null --max-time 2 "http://localhost:$1" && return 0
    (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && return 0
    return 1
}

cd "$BACKEND_DIR"
mkdir -p "$RUN_LOG_DIR"
$CLEAN && rm -f logs/sla/*.jsonl && echo "Logs anteriores borrados."

for port in "$DB_PORT" "$API_PORT" "$WEB_PORT"; do
    if port_busy "$port" && ! { [ "$port" = "$DB_PORT" ] && podman container exists "$DB_CONTAINER"; }; then
        echo "ERROR: el puerto $port está ocupado. El entorno de prueba necesita 5434, 4100 y 5174 libres."
        exit 1
    fi
done

export DATABASE_URL="postgresql://postgres:${DB_PASSWORD}@localhost:${DB_PORT}/freelancer_hub_sla_test?schema=public"

echo "1) Base de datos desechable"
podman rm -f "$DB_CONTAINER" >/dev/null 2>&1 || true
podman run -d --name "$DB_CONTAINER" \
    -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD="$DB_PASSWORD" -e POSTGRES_DB=freelancer_hub_sla_test \
    -p "127.0.0.1:${DB_PORT}:5432" --tmpfs /var/lib/postgresql/data \
    docker.io/library/postgres:16-alpine >/dev/null
ready=false
for _ in $(seq 1 30); do
    podman exec "$DB_CONTAINER" pg_isready -U postgres -q 2>/dev/null && { ready=true; break; }
    sleep 1
done
$ready || { echo "  ERROR: Postgres no arrancó"; exit 1; }
sleep 2
echo "  Postgres vacío listo en :$DB_PORT (en memoria, se borra al terminar)"

echo "2) Esquema"
npx prisma db push --skip-generate >/dev/null && echo "  Esquema creado"

echo "3) Backend"
PKG_RUN="npm run"; command -v pnpm >/dev/null && PKG_RUN="pnpm"
PORT="$API_PORT" AUTH_RATE_LIMIT_MAX=200 $PKG_RUN dev > "$RUN_LOG_DIR/backend.log" 2>&1 &
STARTED_PIDS+=($!)
wait_for "$API_URL/health" "Backend en :$API_PORT"

echo "4) Frontend"
(cd "$FRONTEND_DIR" && VITE_API_URL="$API_URL" npm run dev -- --host localhost --port "$WEB_PORT" --strictPort > "$RUN_LOG_DIR/frontend.log" 2>&1) &
STARTED_PIDS+=($!)
wait_for "$WEB_URL" "Frontend en :$WEB_PORT"

echo "5) Mediador local (ADMIN)"
# Cuenta de mediador solo para la BD desechable: permite probar también la resolución de disputas.
# Se puede sobreescribir con SLA_ADMIN_EMAIL / SLA_ADMIN_PASSWORD.
export SLA_ADMIN_EMAIL="${SLA_ADMIN_EMAIL:-sla-mediador@freelancerhub.test}"
export SLA_ADMIN_PASSWORD="${SLA_ADMIN_PASSWORD:-MediadorLocal2026x}"  # solo existe en la BD desechable
reg_status="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$API_URL/v1/auth/register" \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$SLA_ADMIN_EMAIL\",\"password\":\"$SLA_ADMIN_PASSWORD\",\"fullName\":\"Mediador SLA\",\"role\":\"CLIENT\"}")"
case "$reg_status" in
    201) echo "  Cuenta creada" ;;
    409) echo "  La cuenta ya existía" ;;
    *) echo "  AVISO: registro respondió $reg_status; la suite omitirá la parte del mediador si no puede entrar" ;;
esac
NODE_ENV=production npx tsx scripts/promote-admin.ts "$SLA_ADMIN_EMAIL" 2>&1 | tail -1 | sed "s/^/  /" || true

run_once() {
    if [ -z "$ONLY" ] || [ "$ONLY" = funcional ]; then
        echo
        echo "6) Pruebas 1 y 2: disponibilidad + funcional por API  $(date '+%Y-%m-%d %H:%M:%S')"
        API_URL="$API_URL" WEB_URL="$WEB_URL" npx tsx tests/sla/sla-suite.ts || true
    elif [ "$ONLY" = disponibilidad ]; then
        echo
        echo "6) Prueba 1: disponibilidad  $(date '+%Y-%m-%d %H:%M:%S')"
        SLA_MODE=availability API_URL="$API_URL" WEB_URL="$WEB_URL" npx tsx tests/sla/sla-suite.ts || true
    fi
    if [ -z "$ONLY" ] || [ "$ONLY" = sistema ]; then
        echo
        echo "7) Prueba 3: sistema completo en navegador (sin simulaciones)"
    # Usa el Chromium del sistema si Playwright no descargó el suyo.
    local chromium_path=""
    if ! ls "$HOME/.cache/ms-playwright"/chromium* >/dev/null 2>&1; then
        chromium_path="$(command -v chromium || command -v chromium-browser || command -v google-chrome || true)"
    fi
    (cd "$FRONTEND_DIR" && \
        WEB_URL="$WEB_URL" API_URL="$API_URL" SLA_LOG_DIR="$BACKEND_DIR/logs/sla" E2E_OUTPUT_DIR="$RUN_LOG_DIR/e2e" \
        CHROMIUM_PATH="$chromium_path" E2E_HEADED="$($HEADED && echo 1 || echo 0)" \
        npx playwright test --config playwright.fullstack.config.ts) || true
    fi
    echo
    echo "8) Reporte histórico"
    npx tsx tests/sla/sla-report.ts
}

if $LOOP; then
    interval="${SLA_INTERVAL_SECONDS:-300}"
    echo "Modo continuo: cada ${interval}s. Ctrl+C para terminar."
    while true; do
        run_once
        sleep "$interval"
    done
else
    run_once
fi
