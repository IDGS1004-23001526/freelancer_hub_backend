/**
 * Otorga el rol ADMIN (mediador de disputas) a un usuario ya registrado.
 * El registro público no permite elegir ADMIN; este script es la única vía.
 *
 * Uso: npx tsx scripts/promote-admin.ts correo@dominio.com
 */
import { prisma } from '../src/infrastructure/persistence/prisma/prisma.client.js';

const email = process.argv[2]?.trim().toLowerCase();
if (!email) {
    console.error('Uso: npx tsx scripts/promote-admin.ts correo@dominio.com');
    process.exit(2);
}

const user = await prisma.user.findUnique({ where: { email } });
if (!user) {
    console.error(`No existe un usuario con el correo ${email}. Regístralo primero en la app.`);
    process.exit(1);
}

await prisma.user.update({ where: { id: user.id }, data: { role: 'ADMIN' } });
console.log(`${email} ahora es ADMIN.`);
await prisma.$disconnect();
