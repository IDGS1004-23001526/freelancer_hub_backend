#!/usr/bin/env bash
# Atajo para Linux/macOS. La lógica vive en scripts/run-tests.ts, que funciona igual en Windows:
#   npm run test:all -- [--only disponibilidad|funcional|sistema] [--headed] [--clean] [--loop]
set -euo pipefail
cd "$(dirname "$0")/.."
exec npx tsx scripts/run-tests.ts "$@"
