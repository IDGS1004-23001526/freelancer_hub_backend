/**
 * Limpieza de los datos que generan las pruebas automáticas.
 *
 * La suite funcional crea datos reales (usuarios, convocatorias, contratos, billeteras, chats,
 * disputas) para comprobar que el sistema guarda de verdad. Este script los elimina al terminar
 * cada corrida, para que nunca se acumulen ni se mezclen con los datos de los usuarios reales.
 * La evidencia de la corrida no se pierde: vive en logs/sla/*.jsonl, no en esos registros.
 *
 * Solo borra cuentas del dominio reservado @freelancerhub.test creadas por las pruebas:
 *   sla-client-*, sla-freelancer-*  (suite funcional)
 *   e2e-ui-*                        (E2E de sistema completo)
 * Todo lo demás de esas cuentas (convocatorias, propuestas, contratos, hitos, billetera,
 * movimientos, reseñas, chats y mensajes) se elimina en cascada (onDelete: Cascade en el esquema).
 * Nunca toca la cuenta del mediador (SLA_ADMIN_EMAIL) ni ninguna cuenta fuera de ese dominio.
 *
 * Uso:
 *   npx tsx tests/sla/sla-cleanup.ts               # borra los datos de prueba
 *   npx tsx tests/sla/sla-cleanup.ts --dry-run     # solo muestra cuántos borraría
 *   npx tsx tests/sla/sla-cleanup.ts --all-test    # cualquier cuenta @freelancerhub.test (menos el mediador)
 */
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient, type Prisma } from '@prisma/client';

dotenv.config({ quiet: true });

const TEST_DOMAIN = '@freelancerhub.test';
const SUITE_PREFIXES = ['sla-client-', 'sla-freelancer-', 'e2e-ui-'];
const DRY_RUN = process.argv.includes('--dry-run');
const ALL_TEST = process.argv.includes('--all-test');
const MEDIATOR = (process.env.SLA_ADMIN_EMAIL || 'sla-mediador@freelancerhub.test').trim().toLowerCase();
const LOG_FILE = path.resolve(process.cwd(), 'logs', 'sla', 'cleanup.jsonl');

const where: Prisma.UserWhereInput = {
    AND: [
        { email: { endsWith: TEST_DOMAIN } },
        { email: { not: MEDIATOR } },
        { role: { not: 'ADMIN' } },
        ALL_TEST ? {} : { OR: SUITE_PREFIXES.map((prefix) => ({ email: { startsWith: prefix } })) },
    ],
};

// El modo de disponibilidad no crea datos: no hay nada que limpiar.
if (process.env.SLA_MODE === 'availability') process.exit(0);

const prisma = new PrismaClient();

try {
    const users = await prisma.user.findMany({ where, select: { id: true } });
    const ids = users.map((u) => u.id);
    const projects = ids.length ? await prisma.project.count({ where: { clientId: { in: ids } } }) : 0;

    if (DRY_RUN) {
        console.log(`[dry-run] Se borrarían ${ids.length} cuentas de prueba y ${projects} convocatorias (con todo lo relacionado).`);
    } else {
        const { count } = ids.length ? await prisma.user.deleteMany({ where: { id: { in: ids } } }) : { count: 0 };
        const record = { timestamp: new Date().toISOString(), usersDeleted: count, projectsDeleted: projects, scope: ALL_TEST ? 'all-test' : 'suite' };
        fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
        fs.appendFileSync(LOG_FILE, `${JSON.stringify(record)}\n`, 'utf8');
        console.log(`Limpieza: ${count} cuentas de prueba y ${projects} convocatorias eliminadas (con todo lo relacionado).`);
    }
} finally {
    await prisma.$disconnect();
}
