#!/bin/bash
# Despliegue del backend en el servidor (lo invoca GitHub Actions por SSH: cd ~/freelancer_hub_backend && ./deploy.sh).
# Se detiene ante cualquier error: si el esquema o el build fallan, el contenedor actual sigue sirviendo.
set -euo pipefail
cd "$(dirname "$0")"

echo "Iniciando despliegue FreelancerHub..."

git pull --ff-only origin main

pnpm install --frozen-lockfile
podman build -t localhost/freelancer_hub_backend_backend:latest .

# Sincroniza el esquema de Prisma con la BD antes de arrancar el código nuevo.
# Sin --accept-data-loss: si el cambio borraría datos, prisma falla y el despliegue se aborta.
set -a; [ -f .env ] && . ./.env; set +a
DATABASE_URL="postgresql://${POSTGRES_USER:-postgres}:${POSTGRES_PASSWORD:-postgres}@127.0.0.1:${POSTGRES_PORT:-5432}/${POSTGRES_DB:-freelancer_hub}?schema=public" \
    npx prisma db push --skip-generate

# Recrea solo el contenedor del backend con la imagen nueva (la BD no se toca)
podman-compose up -d --no-build backend

for _ in $(seq 1 30); do
    if curl -sf -o /dev/null "http://127.0.0.1:${PORT:-4000}/api/health"; then
        echo "Backend arriba"
        podman image prune -f
        echo "Despliegue completo"
        exit 0
    fi
    sleep 2
done

echo "ERROR: el backend no respondió /api/health en 60 s"
podman logs --tail 50 freelancer_hub_backend
exit 1
