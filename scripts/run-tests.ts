/**
 * Ejecuta las 3 pruebas automáticas en un entorno de prueba AISLADO y desechable.
 * Funciona igual en Windows, Linux y macOS (requiere Node, Podman y las dependencias de ambos repos).
 *
 *   npm run test:all                                  # las 3 pruebas + reporte
 *   npm run test:all -- --only disponibilidad         # solo la prueba 1
 *   npm run test:all -- --only funcional              # solo la prueba 2 (incluye la 1)
 *   npm run test:all -- --only sistema --headed       # solo la prueba 3, mostrando el navegador
 *   npm run test:all -- --clean                       # borra logs/sla antes de empezar
 *   npm run test:all -- --loop                        # repite cada SLA_INTERVAL_SECONDS (300) hasta Ctrl+C
 *   npm run test:all -- --cada 120                    # modo demostración: deja el sistema arriba y repite cada 120 s
 *
 * Pasos: 1) Postgres desechable (Podman, puerto 5434, en memoria)  2) esquema Prisma
 *        3) backend :4100  4) frontend :5174  5) mediador  6) pruebas 1 y 2 por API
 *        7) prueba 3 en navegador (módulo E2E_UI)  8) reporte histórico
 *
 * Aislamiento: la base de datos de prueba vive en memoria del contenedor (tmpfs) y se elimina al
 * terminar, junto con el backend y el frontend que se arrancaron. Usa puertos propios (5434, 4100,
 * 5174), así que nunca toca la base de datos ni los servidores de desarrollo o de producción.
 * Solo quedan los logs en logs/sla/, que son la evidencia de la ejecución.
 */
import { spawn, spawnSync, type ChildProcess, type SpawnSyncOptions } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const IS_WINDOWS = process.platform === 'win32';
const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND_DIR = path.resolve(BACKEND_DIR, '..', 'freelancer_hub_frontend');
const DB_CONTAINER = 'freelancer_hub_sla_test_db';
const DB_PORT = 5434;
const DB_PASSWORD = 'sla_test_desechable';
const API_PORT = 4100;
const WEB_PORT = 5174;
const API_URL = `http://localhost:${API_PORT}/api`;
const WEB_URL = `http://localhost:${WEB_PORT}`;
const LOG_DIR = path.join(BACKEND_DIR, 'logs', 'sla');
const RUN_LOG_DIR = path.join(LOG_DIR, 'run');
const DATABASE_URL = `postgresql://postgres:${DB_PASSWORD}@localhost:${DB_PORT}/freelancer_hub_sla_test?schema=public`;
const ADMIN_EMAIL = process.env.SLA_ADMIN_EMAIL || 'sla-mediador@freelancerhub.test';
const ADMIN_PASSWORD = process.env.SLA_ADMIN_PASSWORD || 'MediadorLocal2026x'; // solo existe en la BD desechable

type Only = '' | 'disponibilidad' | 'funcional' | 'sistema';

// ---------------------------------------------------------------- argumentos
const args = process.argv.slice(2);
let loop = false;
let clean = false;
let headed = false;
let only: Only = '';
let intervalSeconds = Number(process.env.SLA_INTERVAL_SECONDS || 300);
for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--loop') loop = true;
    else if (arg === '--clean') clean = true;
    else if (arg === '--headed') headed = true;
    else if (arg === '--cada') {
        intervalSeconds = Number(args[++i]);
        if (!Number.isFinite(intervalSeconds) || intervalSeconds < 30) fail('--cada necesita segundos (mínimo 30), por ejemplo --cada 120');
        loop = true;
    }
    else if (arg === '--only') {
        const value = args[++i];
        if (value !== 'disponibilidad' && value !== 'funcional' && value !== 'sistema') {
            fail('--only acepta: disponibilidad, funcional o sistema');
        }
        only = value;
    } else fail(`Opción desconocida: ${arg}`);
}

// ---------------------------------------------------------------- utilidades
function fail(message: string): never {
    console.error(`ERROR: ${message}`);
    process.exit(1);
}

/** Ejecuta un comando y espera a que termine. En Windows usa shell para resolver npx.cmd / npm.cmd. */
function run(command: string, commandArgs: string[], options: SpawnSyncOptions = {}) {
    return spawnSync(command, commandArgs, { shell: IS_WINDOWS, encoding: 'utf8', ...options });
}

/**
 * Ejecuta un comando largo sin bloquear el proceso, para que Ctrl+C se atienda de inmediato y se
 * limpie el entorno aunque una prueba esté en curso.
 */
function runAsync(command: string, commandArgs: string[], options: { cwd: string; env: NodeJS.ProcessEnv; capture?: boolean }) {
    return new Promise<{ status: number | null; output: string }>((resolve) => {
        const child = spawn(command, commandArgs, {
            cwd: options.cwd,
            env: options.env,
            shell: IS_WINDOWS,
            stdio: options.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
        });
        let output = '';
        child.stdout?.on('data', (d) => (output += d));
        child.stderr?.on('data', (d) => (output += d));
        child.on('close', (status) => resolve({ status, output }));
    });
}

function commandExists(command: string): boolean {
    return run(command, ['--version'], { stdio: 'ignore' }).status === 0;
}

function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function portBusy(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port });
        socket.setTimeout(1500);
        socket.once('connect', () => { socket.destroy(); resolve(true); });
        socket.once('timeout', () => { socket.destroy(); resolve(false); });
        socket.once('error', () => resolve(false));
    });
}

async function waitFor(url: string, name: string) {
    for (let i = 0; i < 90; i++) {
        try {
            await fetch(url);
            console.log(`  ${name} listo`);
            return;
        } catch {
            await sleep(1000);
        }
    }
    fail(`${name} no respondió en 90 s (${url}). Revisa ${RUN_LOG_DIR}`);
}

// ---------------------------------------------------------------- procesos y limpieza
const started: ChildProcess[] = [];

function startService(command: string, commandArgs: string[], cwd: string, env: NodeJS.ProcessEnv, logName: string) {
    const out = fs.openSync(path.join(RUN_LOG_DIR, logName), 'w');
    const child = spawn(command, commandArgs, {
        cwd,
        env: { ...process.env, ...env },
        stdio: ['ignore', out, out],
        shell: IS_WINDOWS,
        detached: !IS_WINDOWS, // en Linux/macOS, grupo propio para poder matar a todos los hijos
    });
    started.push(child);
    return child;
}

function killTree(child: ChildProcess) {
    if (!child.pid || child.exitCode !== null) return;
    try {
        if (IS_WINDOWS) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        else process.kill(-child.pid, 'SIGTERM');
    } catch {
        /* ya terminó */
    }
}

let cleanedUp = false;
function cleanup() {
    if (cleanedUp) return;
    cleanedUp = true;
    started.forEach(killTree);
    const removed = run('podman', ['rm', '-f', DB_CONTAINER], { stdio: 'ignore' });
    if (removed.status === 0) console.log('\nEntorno de prueba eliminado: base de datos desechable, backend y frontend.');
}
process.on('exit', cleanup);
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
        cleanup();
        process.exit(130);
    });
}

// ---------------------------------------------------------------- navegador para la prueba 3
function playwrightBrowserInstalled(): boolean {
    const cacheDir =
        process.env.PLAYWRIGHT_BROWSERS_PATH ||
        (IS_WINDOWS
            ? path.join(process.env.LOCALAPPDATA || '', 'ms-playwright')
            : process.platform === 'darwin'
              ? path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright')
              : path.join(os.homedir(), '.cache', 'ms-playwright'));
    try {
        return fs.readdirSync(cacheDir).some((name) => name.startsWith('chromium'));
    } catch {
        return false;
    }
}

/** Usa el Chromium de Playwright si está; si no, Edge en Windows o el Chromium/Chrome del sistema. */
function browserEnv(): NodeJS.ProcessEnv {
    if (playwrightBrowserInstalled()) return {};
    if (IS_WINDOWS) return { E2E_CHANNEL: 'msedge' };
    for (const candidate of ['chromium', 'chromium-browser', 'google-chrome']) {
        const found = run('which', [candidate]);
        const foundPath = String(found.stdout ?? '').trim();
        if (found.status === 0 && foundPath) return { CHROMIUM_PATH: foundPath };
    }
    if (process.platform === 'darwin') return { E2E_CHANNEL: 'chrome' };
    return {};
}

// ---------------------------------------------------------------- pasos
async function prepareEnvironment() {
    fs.mkdirSync(RUN_LOG_DIR, { recursive: true });
    fs.mkdirSync(LOG_DIR, { recursive: true });
    if (clean) {
        for (const f of fs.readdirSync(LOG_DIR)) if (f.endsWith('.jsonl') || f === 'alert-state.json') fs.rmSync(path.join(LOG_DIR, f));
        console.log('Logs anteriores borrados.');
    }

    if (!commandExists('podman')) fail('Podman no está instalado o no está en el PATH.');
    if (IS_WINDOWS) {
        // En Windows, Podman corre dentro de una máquina virtual que debe estar encendida.
        const state = run('podman', ['machine', 'inspect', '--format', '{{.State}}']);
        if (state.status === 0 && !String(state.stdout).toLowerCase().includes('running')) {
            console.log('Iniciando Podman Machine...');
            run('podman', ['machine', 'start'], { stdio: 'inherit' });
        }
    }

    run('podman', ['rm', '-f', DB_CONTAINER], { stdio: 'ignore' });
    for (const port of [DB_PORT, API_PORT, WEB_PORT]) {
        if (await portBusy(port)) fail(`El puerto ${port} está ocupado. El entorno de prueba necesita 5434, 4100 y 5174 libres.`);
    }

    console.log('1) Base de datos desechable');
    const db = run('podman', [
        'run', '-d', '--name', DB_CONTAINER,
        '-e', 'POSTGRES_USER=postgres', '-e', `POSTGRES_PASSWORD=${DB_PASSWORD}`, '-e', 'POSTGRES_DB=freelancer_hub_sla_test',
        '-p', `127.0.0.1:${DB_PORT}:5432`, '--tmpfs', '/var/lib/postgresql/data',
        'docker.io/library/postgres:16-alpine',
    ]);
    if (db.status !== 0) fail(`No se pudo crear el contenedor de Postgres:\n${db.stderr}`);
    let ready = false;
    for (let i = 0; i < 30 && !ready; i++) {
        ready = run('podman', ['exec', DB_CONTAINER, 'pg_isready', '-U', 'postgres', '-q'], { stdio: 'ignore' }).status === 0;
        if (!ready) await sleep(1000);
    }
    if (!ready) fail('Postgres no arrancó.');
    await sleep(2000);
    console.log(`  Postgres vacío listo en :${DB_PORT} (en memoria, se borra al terminar)`);

    console.log('2) Esquema');
    const push = await runAsync('npx', ['prisma', 'db', 'push', '--skip-generate'], { cwd: BACKEND_DIR, env: { ...process.env, DATABASE_URL }, capture: true });
    if (push.status !== 0) fail(`prisma db push falló:\n${push.output}`);
    console.log('  Esquema creado');

    console.log('3) Backend');
    const [pkg, pkgArgs] = commandExists('pnpm') ? ['pnpm', ['dev']] : ['npm', ['run', 'dev']];
    startService(pkg, pkgArgs, BACKEND_DIR, { DATABASE_URL, PORT: String(API_PORT), AUTH_RATE_LIMIT_MAX: '200' }, 'backend.log');
    await waitFor(`${API_URL}/health`, `Backend en :${API_PORT}`);

    console.log('4) Frontend');
    if (!fs.existsSync(FRONTEND_DIR)) fail(`No se encontró el frontend en ${FRONTEND_DIR}`);
    startService('npm', ['run', 'dev', '--', '--host', 'localhost', '--port', String(WEB_PORT), '--strictPort'], FRONTEND_DIR, { VITE_API_URL: API_URL }, 'frontend.log');
    await waitFor(WEB_URL, `Frontend en :${WEB_PORT}`);

    console.log('5) Mediador (ADMIN)');
    const res = await fetch(`${API_URL}/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD, fullName: 'Mediador SLA', role: 'CLIENT' }),
    });
    console.log(res.status === 201 ? '  Cuenta creada' : `  AVISO: registro respondió ${res.status}`);
    const promote = await runAsync('npx', ['tsx', 'scripts/promote-admin.ts', ADMIN_EMAIL], {
        cwd: BACKEND_DIR,
        env: { ...process.env, DATABASE_URL, NODE_ENV: 'production' },
        capture: true,
    });
    console.log(`  ${promote.output.trim().split('\n').pop()}`);
}

async function runOnce() {
    const testEnv = { ...process.env, API_URL, WEB_URL, DATABASE_URL, SLA_ADMIN_EMAIL: ADMIN_EMAIL, SLA_ADMIN_PASSWORD: ADMIN_PASSWORD };
    const stamp = new Date().toLocaleString('es-MX');

    if (only === '' || only === 'funcional') {
        console.log(`\n6) Pruebas 1 y 2: disponibilidad + funcional por API  ${stamp}`);
        await runAsync('npx', ['tsx', 'tests/sla/sla-suite.ts'], { cwd: BACKEND_DIR, env: testEnv });
    } else if (only === 'disponibilidad') {
        console.log(`\n6) Prueba 1: disponibilidad  ${stamp}`);
        await runAsync('npx', ['tsx', 'tests/sla/sla-suite.ts'], { cwd: BACKEND_DIR, env: { ...testEnv, SLA_MODE: 'availability' } });
    }

    if (only === '' || only === 'sistema') {
        console.log('\n7) Prueba 3: sistema completo en navegador (sin simulaciones)');
        await runAsync('npx', ['playwright', 'test', '--config', 'playwright.fullstack.config.ts'], {
            cwd: FRONTEND_DIR,
            env: {
                ...testEnv,
                ...browserEnv(),
                SLA_LOG_DIR: LOG_DIR,
                E2E_OUTPUT_DIR: path.join(RUN_LOG_DIR, 'e2e'),
                E2E_HEADED: headed ? '1' : '0',
            },
        });
    }

    console.log('\n8) Reporte histórico');
    await runAsync('npx', ['tsx', 'tests/sla/sla-report.ts'], { cwd: BACKEND_DIR, env: process.env });
}

await prepareEnvironment();
if (loop) {
    const banner = () =>
        console.log(
            `\n================ SISTEMA ARRIBA ================\n` +
                `  Aplicación:  ${WEB_URL}   (registra una cuenta y usa la app)\n` +
                `  API:         ${API_URL}\n` +
                `  Mediador:    ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}\n` +
                `  Pruebas:     se repiten cada ${intervalSeconds} s\n` +
                `  Ver logs:    en otra terminal, npm run logs -- --desde HH:MM\n` +
                `  Ctrl+C apaga todo y borra la base de datos desechable.\n` +
                `================================================`,
        );
    for (;;) {
        await runOnce();
        banner();
        console.log(`Siguiente corrida: ${new Date(Date.now() + intervalSeconds * 1000).toLocaleTimeString('es-MX', { hour12: false })}`);
        await sleep(intervalSeconds * 1000);
    }
} else {
    await runOnce();
}
process.exit(0);
