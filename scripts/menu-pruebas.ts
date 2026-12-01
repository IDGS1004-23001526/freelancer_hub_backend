/**
 * Menú interactivo de las pruebas automáticas. Funciona igual en Windows, Linux y macOS.
 *
 *   npm run pruebas            (o doble clic en pruebas.bat en Windows)
 *
 * Cada opción llama a scripts/run-tests.ts con las opciones correspondientes. La opción de
 * diagnóstico revisa que la computadora tenga todo lo necesario y dice qué falta.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

const IS_WINDOWS = process.platform === 'win32';
const BACKEND_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND_DIR = path.resolve(BACKEND_DIR, '..', 'freelancer_hub_frontend');

const C = {
    bold: (t: string) => `\x1b[1m${t}\x1b[0m`,
    dim: (t: string) => `\x1b[2m${t}\x1b[0m`,
    green: (t: string) => `\x1b[32m${t}\x1b[0m`,
    red: (t: string) => `\x1b[31m${t}\x1b[0m`,
    yellow: (t: string) => `\x1b[33m${t}\x1b[0m`,
    wine: (t: string) => `\x1b[35m${t}\x1b[0m`,
};

interface Option {
    key: string;
    title: string;
    description: string;
    args: string[];
}

const OPTIONS: Option[] = [
    {
        key: '1',
        title: 'Prueba 1 · Disponibilidad (13 verificaciones, ~5 s)',
        description: 'Revisa que cada módulo responda y que las rutas protegidas exijan sesión (401). No crea datos.',
        args: ['--only', 'disponibilidad'],
    },
    {
        key: '2',
        title: 'Prueba 2 · Funcional por API (70 verificaciones, ~10 s)',
        description:
            'Simula el negocio completo: registro, convocatoria, propuesta, contrato, RICE, escrow, entregas, pago, retiro, reseñas, chat y disputa con mediador. Incluye la prueba 1.',
        args: ['--only', 'funcional'],
    },
    {
        key: '3',
        title: 'Prueba 3 · Sistema completo en navegador (7 verificaciones, ~10 s)',
        description:
            'Un navegador real (sin simulaciones) registra un cliente, publica una convocatoria y entra con un freelancer que la ve en su feed. Cada paso se confirma contra la API.',
        args: ['--only', 'sistema'],
    },
    {
        key: '4',
        title: 'Las 3 pruebas juntas (77 verificaciones, ~30 s)',
        description: 'Corre las pruebas 1, 2 y 3 en una sola tirada e imprime el reporte por módulo.',
        args: [],
    },
    {
        key: '5',
        title: 'Modo demostración: sistema arriba + pruebas cada 2 minutos',
        description:
            'Levanta todo, corre las pruebas y deja la aplicación abierta en http://localhost:5174 para hacer un flujo en vivo. Las pruebas se repiten solas. Ver logs en otra terminal: npm run logs -- --desde HH:MM. Ctrl+C para apagar.',
        args: ['--cada', '120'],
    },
];

// ------------------------------------------------------------------ diagnóstico
function check(command: string, commandArgs: string[]) {
    const r = spawnSync(command, commandArgs, { shell: IS_WINDOWS, encoding: 'utf8' });
    return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
}

function portFree(port: number): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = net.connect({ host: '127.0.0.1', port });
        socket.setTimeout(1500);
        socket.once('connect', () => { socket.destroy(); resolve(false); });
        socket.once('timeout', () => { socket.destroy(); resolve(true); });
        socket.once('error', () => resolve(true));
    });
}

async function diagnose() {
    console.log(`\n${C.bold('Diagnóstico de la computadora')}\n`);
    let problems = 0;
    const line = (ok: boolean, label: string, hint = '') => {
        if (!ok) problems++;
        console.log(`  ${ok ? C.green('OK  ') : C.red('FALTA')} ${label}${!ok && hint ? `\n        ${C.yellow(hint)}` : ''}`);
    };

    const major = Number(process.versions.node.split('.')[0]);
    line(major >= 20, `Node.js ${process.versions.node}`, 'Instala Node.js 20 o superior desde https://nodejs.org');

    const podman = check('podman', ['--version']);
    line(podman.ok, podman.ok ? podman.out.split('\n')[0] : 'Podman', 'Instala Podman Desktop desde https://podman-desktop.io');

    if (podman.ok && IS_WINDOWS) {
        const machine = check('podman', ['machine', 'list', '--format', '{{.Name}}']);
        const hasMachine = machine.ok && machine.out.length > 0;
        line(hasMachine, `Máquina de Podman ${hasMachine ? `(${machine.out.split('\n')[0]})` : ''}`, 'En Podman Desktop crea una máquina, o ejecuta: podman machine init');
    }
    if (podman.ok) {
        const info = check('podman', ['info', '--format', '{{.Host.Arch}}']);
        line(info.ok, 'Podman responde', IS_WINDOWS ? 'Enciende la máquina: podman machine start' : info.out.split('\n')[0]);
    }

    line(fs.existsSync(FRONTEND_DIR), `Repo frontend en ${FRONTEND_DIR}`, 'Clona freelancer_hub_frontend junto a freelancer_hub_backend, con ese nombre exacto.');
    line(fs.existsSync(path.join(BACKEND_DIR, 'node_modules')), 'Dependencias del backend', 'En freelancer_hub_backend ejecuta: npm install');
    line(fs.existsSync(path.join(FRONTEND_DIR, 'node_modules')), 'Dependencias del frontend', 'En freelancer_hub_frontend ejecuta: npm install');
    line(fs.existsSync(path.join(BACKEND_DIR, '.env')), 'Archivo .env del backend', 'Copia el .env de desarrollo a freelancer_hub_backend (pídelo al equipo).');

    if (IS_WINDOWS) {
        const edge = ['ProgramFiles(x86)', 'ProgramFiles']
            .map((v) => process.env[v])
            .filter(Boolean)
            .some((base) => fs.existsSync(path.join(base as string, 'Microsoft', 'Edge', 'Application', 'msedge.exe')));
        line(edge, 'Microsoft Edge (navegador de la prueba 3)', 'Instala Microsoft Edge o ejecuta en el frontend: npx playwright install chromium');
    } else {
        const browser = ['chromium', 'chromium-browser', 'google-chrome'].some((b) => check('which', [b]).ok);
        line(browser, 'Navegador Chromium/Chrome (prueba 3)', 'En freelancer_hub_frontend ejecuta: npx playwright install chromium');
    }

    for (const port of [5434, 4100, 5174]) {
        line(await portFree(port), `Puerto ${port} libre`, `Cierra lo que esté usando el puerto ${port} (otro backend, vite o contenedor).`);
    }

    console.log(problems === 0 ? `\n  ${C.green('Todo listo para correr las pruebas.')}` : `\n  ${C.red(`${problems} cosa(s) por resolver antes de correr las pruebas.`)}`);
}

// ------------------------------------------------------------------ ejecución
function runTests(args: string[]): Promise<number | null> {
    return new Promise((resolve) => {
        // Mientras corre la prueba, Ctrl+C lo atiende el runner (que limpia el entorno); el menú sigue vivo.
        const ignore = () => {};
        process.on('SIGINT', ignore);
        const child = spawn('npx', ['tsx', 'scripts/run-tests.ts', ...args], { cwd: BACKEND_DIR, stdio: 'inherit', shell: IS_WINDOWS });
        child.on('close', (code) => {
            process.off('SIGINT', ignore);
            resolve(code);
        });
    });
}

function printMenu(headed: boolean, clean: boolean) {
    console.log(`\n${C.wine(C.bold('═══ FreelancerHub · Pruebas automáticas ═══'))}\n`);
    for (const o of OPTIONS) {
        console.log(`  ${C.bold(`[${o.key}]`)} ${o.title}`);
        console.log(`      ${C.dim(o.description)}`);
    }
    console.log(`\n  ${C.bold('[N]')} Mostrar navegador en la prueba 3: ${headed ? C.green('SÍ') : C.dim('no')}`);
    console.log(`  ${C.bold('[L]')} Borrar logs anteriores antes de correr: ${clean ? C.green('SÍ') : C.dim('no')}`);
    console.log(`  ${C.bold('[D]')} Diagnóstico: revisar que la computadora tenga todo lo necesario`);
    console.log(`  ${C.bold('[R]')} Ver el reporte acumulado de los logs`);
    console.log(`  ${C.bold('[S]')} Salir\n`);
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
// Si la entrada se cierra (Ctrl+D o fin de archivo), salir sin error.
rl.on('close', () => process.exit(0));
let headed = true;
let clean = true;

for (;;) {
    printMenu(headed, clean);
    const answer = (await rl.question('Elige una opción: ')).trim().toUpperCase();
    const option = OPTIONS.find((o) => o.key === answer);

    if (option) {
        // En modo demostración el navegador de la prueba 3 no se muestra, para no tapar el flujo en vivo.
        const args = [...option.args, ...(clean ? ['--clean'] : []), ...(headed && option.key !== '5' ? ['--headed'] : [])];
        console.log(`\n${C.bold(`▶ ${option.title}`)}\n${C.dim(option.description)}\n`);
        rl.pause();
        const code = await runTests(args);
        rl.resume();
        console.log(code === 0 ? C.green('\n✔ Terminó. El reporte por módulo está arriba.') : C.red(`\n✘ Terminó con error (código ${code}). Revisa los mensajes de arriba y logs/sla/run/.`));
    } else if (answer === 'N') {
        headed = !headed;
        continue;
    } else if (answer === 'L') {
        clean = !clean;
        continue;
    } else if (answer === 'D') {
        await diagnose();
    } else if (answer === 'R') {
        spawnSync('npx', ['tsx', 'tests/sla/sla-report.ts'], { cwd: BACKEND_DIR, stdio: 'inherit', shell: IS_WINDOWS });
    } else if (answer === 'S' || answer === '') {
        if (answer === 'S') break;
        continue;
    } else {
        console.log(C.yellow('Opción no válida.'));
        continue;
    }
    await rl.question(C.dim('\nPresiona Enter para volver al menú...'));
}

rl.removeAllListeners('close');
rl.close();
