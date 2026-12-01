/**
 * Muestra en una sola línea de tiempo el log de aplicación y el de las pruebas automáticas,
 * a partir de una hora dada en hora local. Sirve para la revisión: "desde las 9:10 quiero ver su log".
 *
 * Los logs guardan la hora en UTC (terminación Z). Este script recibe y muestra la hora local
 * de la computadora, así que no hay que convertir a mano.
 *
 *   npm run logs -- --desde 09:10                    # todo lo que pasó desde las 9:10 de hoy
 *   npm run logs -- --desde 09:10 --solo app         # solo el log de aplicación (quién, cuándo, qué)
 *   npm run logs -- --desde 09:10 --solo pruebas     # solo el log de las pruebas automáticas
 *   npm run logs -- --desde 09:10 --sin-pruebas      # app sin las peticiones de las cuentas de prueba
 *   npm run logs -- --desde 09:10 --usuario ana@x.com  # solo lo que hizo ese usuario (desde que inició sesión)
 *   npm run logs -- --desde 09:10 --csv salida.csv   # además lo exporta a CSV (se abre en Excel)
 *   npm run logs -- --dir otra/carpeta               # carpeta de logs (por defecto logs/)
 *
 * Lee logs/AAAA-MM-DD/combined.log (aplicación) y logs/sla/AAAA-MM-DD.jsonl (pruebas).
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
};

const dir = path.resolve(arg('--dir') ?? 'logs');
const solo = arg('--solo');
const csvPath = arg('--csv');
const sinPruebas = args.includes('--sin-pruebas');
const usuario = arg('--usuario')?.trim().toLowerCase();
const desdeArg = arg('--desde');

function parseDesde(value: string | undefined): Date {
    if (!value) return new Date(Date.now() - 60 * 60 * 1000); // última hora
    const m = /^(\d{1,2}):(\d{2})$/.exec(value);
    if (!m) {
        console.error('Formato de --desde: HH:MM, por ejemplo --desde 09:10');
        process.exit(1);
    }
    const d = new Date();
    d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    return d;
}
const desde = parseDesde(desdeArg);

interface Row {
    ts: Date;
    origen: 'APP' | 'PRUEBA';
    nivel: string;
    quien: string;
    que: string;
    detalle: string;
}

function readJsonl(file: string): any[] {
    if (!fs.existsSync(file)) return [];
    return fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .filter(Boolean)
        .flatMap((line) => {
            try {
                return [JSON.parse(line)];
            } catch {
                return [];
            }
        });
}

const rows: Row[] = [];
// Se emparenta cada userId con su email cuando el log lo trae (login, registro).
const emailById = new Map<string, string>();

if (solo !== 'pruebas' && fs.existsSync(dir)) {
    const appEntries = fs
        .readdirSync(dir)
        .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
        .flatMap((d) => readJsonl(path.join(dir, d, 'combined.log')));
    for (const e of appEntries) {
        if (e.userId && e.metadata?.email) emailById.set(e.userId, e.metadata.email);
    }
    for (const e of appEntries) {
        const ts = new Date(e.timestamp);
        if (ts < desde) continue;
        const quien = e.metadata?.email ?? (e.userId ? emailById.get(e.userId) ?? `usuario ${e.userId.slice(0, 8)}` : 'anónimo');
        if (sinPruebas && quien.endsWith('@freelancerhub.test')) continue;
        if (usuario && quien.toLowerCase() !== usuario) continue;
        rows.push({
            ts,
            origen: 'APP',
            nivel: e.level,
            quien,
            que: [e.context, e.action].filter(Boolean).join(' · '),
            // Las líneas HTTP ya traen código y duración en el mensaje.
            detalle: e.context === 'HTTP' ? e.message : `${e.message}${e.statusCode !== undefined ? ` [${e.statusCode}]` : ''}${e.error ? ` · ${e.error}` : ''}`,
        });
    }
}

if (solo !== 'app' && !usuario) {
    const slaDir = path.join(dir, 'sla');
    const files = fs.existsSync(slaDir) ? fs.readdirSync(slaDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)) : [];
    for (const f of files) {
        for (const e of readJsonl(path.join(slaDir, f))) {
            const ts = new Date(e.timestamp);
            if (ts < desde) continue;
            rows.push({
                ts,
                origen: 'PRUEBA',
                nivel: e.result,
                quien: e.suite === 'AVAILABILITY' ? 'prueba disponibilidad' : e.suite === 'FUNCTIONAL' ? 'prueba funcional' : 'prueba navegador',
                que: `${e.module} · ${e.step}`,
                detalle: `${e.method} ${e.path} [${e.status}, esperado ${(e.expected ?? []).join('/')}] ${e.latencyMs}ms${e.error ? ` · ${e.error}` : ''}`,
            });
        }
    }
}

rows.sort((a, b) => a.ts.getTime() - b.ts.getTime());

const hora = (d: Date) => d.toLocaleTimeString('es-MX', { hour12: false });
const color = (nivel: string, t: string) =>
    nivel === 'ERROR' || nivel === 'FAIL' ? `\x1b[31m${t}\x1b[0m` : nivel === 'WARN' ? `\x1b[33m${t}\x1b[0m` : `\x1b[32m${t}\x1b[0m`;

console.log(`\nLogs desde las ${hora(desde)} (hora local; en el archivo: ${desde.toISOString()} UTC) · carpeta ${dir}\n`);
for (const r of rows) {
    console.log(`${hora(r.ts)}  ${r.origen.padEnd(6)}  ${color(r.nivel, r.nivel.padEnd(5))}  ${r.quien.padEnd(38).slice(0, 38)}  ${r.que}\n${' '.repeat(26)}${'\x1b[2m'}${r.detalle}\x1b[0m`);
}

const count = (o: string, bad: string[]) => rows.filter((r) => r.origen === o && bad.includes(r.nivel)).length;
console.log(
    `\n${rows.length} eventos · APP: ${rows.filter((r) => r.origen === 'APP').length} (${count('APP', ['WARN'])} WARN, ${count('APP', ['ERROR'])} ERROR) · PRUEBAS: ${rows.filter((r) => r.origen === 'PRUEBA').length} (${count('PRUEBA', ['FAIL'])} FAIL)`,
);

if (csvPath) {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const lines = ['hora_local,timestamp_utc,origen,nivel,quien,que,detalle'].concat(
        rows.map((r) => [hora(r.ts), r.ts.toISOString(), r.origen, r.nivel, r.quien, r.que, r.detalle].map(esc).join(',')),
    );
    // BOM para que Excel respete los acentos.
    fs.writeFileSync(csvPath, `﻿${lines.join('\n')}\n`, 'utf8');
    console.log(`Exportado a ${path.resolve(csvPath)}`);
}
