/**
 * Suite automática de disponibilidad y funcionalidad de FreelancerHub.
 *
 * Ejecuta contra una instancia real (local o desplegada):
 *   1. Disponibilidad: cada módulo responde y con el código esperado.
 *   2. Funcionalidad: recorre el flujo de negocio completo
 *      registro -> convocatoria -> propuesta -> contrato -> método de pago -> fondeo Escrow
 *      -> priorización RICE -> entrega -> aprobación/liberación -> billetera y retiro -> reseñas -> chat
 *      -> disputa con fondos congelados (y resolución por mediador si hay credenciales ADMIN).
 *
 * Cada verificación se registra como una línea JSON en logs/sla/YYYY-MM-DD.jsonl
 * (timestamp, suite, módulo, paso, método, ruta, status, latencia, resultado).
 * Al final se calcula por módulo: disponibilidad (%), latencia p50/p95 y tasa de error,
 * y se compara contra los objetivos de nivel de servicio (SLO) definidos abajo.
 *
 * Uso:
 *   pnpm test:sla                          # contra http://localhost:4000/api
 *   API_URL=https://api.freelancerhub.org/api WEB_URL=https://freelancerhub.org pnpm test:sla
 *   SLA_MODE=availability pnpm test:sla   # solo disponibilidad (sin crear datos); por defecto: full
 *   SLA_ADMIN_EMAIL=... SLA_ADMIN_PASSWORD=...  # opcional: prueba también la resolución de disputas
 *
 * Alertas: cuando un módulo pasa de cumplir a no cumplir el SLO (o se recupera) se registra en
 * logs/sla/alerts.jsonl y, si SLA_ALERT_WEBHOOK_URL está definido (webhook de Discord), se envía aviso.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const API = (process.env.API_URL || 'http://localhost:4000/api').replace(/\/$/, '');
const WEB = process.env.WEB_URL || 'http://localhost:5173';
const RUN_ID = randomUUID().slice(0, 8);
const MODE = process.env.SLA_MODE === 'availability' ? 'availability' : 'full';
const LOG_DIR = path.resolve(process.cwd(), 'logs', 'sla');
const DAY = new Date().toISOString().slice(0, 10);
const LOG_FILE = path.join(LOG_DIR, `${DAY}.jsonl`);
const SUMMARY_FILE = path.join(LOG_DIR, `summary-${DAY}.jsonl`);
const ALERTS_FILE = path.join(LOG_DIR, 'alerts.jsonl');
const ALERT_STATE_FILE = path.join(LOG_DIR, 'alert-state.json');
const ALERT_WEBHOOK = process.env.SLA_ALERT_WEBHOOK_URL;
const ADMIN_EMAIL = process.env.SLA_ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.SLA_ADMIN_PASSWORD;
const TEST_CLABE = '012180001234567891';

/** Objetivos de nivel de servicio por verificación. */
const SLO = {
    availabilityPct: 99,
    latencyP95Ms: 800,
};

type Suite = 'AVAILABILITY' | 'FUNCTIONAL';

interface CheckRecord {
    timestamp: string;
    runId: string;
    suite: Suite;
    module: string;
    step: string;
    method: string;
    path: string;
    status: number;
    expected: number[];
    latencyMs: number;
    result: 'PASS' | 'FAIL';
    error?: string;
}

const records: CheckRecord[] = [];

fs.mkdirSync(LOG_DIR, { recursive: true });

function log(record: CheckRecord): void {
    records.push(record);
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(record)}\n`, 'utf8');
    const mark = record.result === 'PASS' ? 'PASS' : 'FAIL';
    const extra = record.error ? `  -> ${record.error}` : '';
    console.log(
        `[${mark}] ${record.suite.padEnd(12)} ${record.module.padEnd(14)} ${record.step.padEnd(42)} ${String(record.status).padEnd(4)} ${String(record.latencyMs).padStart(5)}ms${extra}`
    );
}

interface CallOptions {
    suite: Suite;
    module: string;
    step: string;
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    url: string;
    token?: string;
    body?: unknown;
    expected: number[];
}

/** Ejecuta una petición, mide latencia y registra el resultado. Devuelve el JSON de respuesta. */
async function call(opts: CallOptions): Promise<any> {
    const method = opts.method ?? 'GET';
    const started = performance.now();
    let status = 0;
    let json: any = null;
    let error: string | undefined;

    try {
        const res = await fetch(opts.url, {
            method,
            headers: {
                ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
                ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
            },
            body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
            signal: AbortSignal.timeout(10_000),
        });
        status = res.status;
        const text = await res.text();
        try {
            json = text ? JSON.parse(text) : null;
        } catch {
            json = null;
        }
        if (!opts.expected.includes(status)) {
            error = json?.message || `status inesperado ${status}`;
        }
    } catch (err) {
        error = err instanceof Error ? err.message : String(err);
    }

    const latencyMs = Math.round(performance.now() - started);
    log({
        timestamp: new Date().toISOString(),
        runId: RUN_ID,
        suite: opts.suite,
        module: opts.module,
        step: opts.step,
        method,
        path: opts.url.replace(API, '').replace(WEB, '[web]') || '/',
        status,
        expected: opts.expected,
        latencyMs,
        result: error ? 'FAIL' : 'PASS',
        ...(error ? { error } : {}),
    });

    if (error) {
        throw new Error(`${opts.module}/${opts.step}: ${error}`);
    }
    return json;
}

/** Registra una verificación lógica (sin petición HTTP), p. ej. un saldo esperado. */
function assertStep(module: string, step: string, condition: boolean, detail: string): void {
    log({
        timestamp: new Date().toISOString(),
        runId: RUN_ID,
        suite: 'FUNCTIONAL',
        module,
        step,
        method: 'ASSERT',
        path: '-',
        status: condition ? 200 : 0,
        expected: [200],
        latencyMs: 0,
        result: condition ? 'PASS' : 'FAIL',
        ...(condition ? {} : { error: detail }),
    });
    if (!condition) throw new Error(`${module}/${step}: ${detail}`);
}

async function availabilitySuite(): Promise<void> {
    const A: Suite = 'AVAILABILITY';
    const checks: Omit<CallOptions, 'suite'>[] = [
        { module: 'HEALTH', step: 'API y base de datos arriba', url: `${API}/health`, expected: [200] },
        { module: 'FRONTEND', step: 'Aplicación web carga', url: WEB, expected: [200] },
        { module: 'PROJECTS', step: 'Feed público de convocatorias', url: `${API}/v1/projects`, expected: [200] },
        { module: 'SKILLS', step: 'Catálogo de habilidades', url: `${API}/v1/skills`, expected: [200, 401] },
        { module: 'AUTH', step: 'Login rechaza credenciales inválidas', method: 'POST', url: `${API}/v1/auth/login`, body: { email: 'sonda@freelancerhub.test', password: 'Invalida123' }, expected: [401] },
        { module: 'PROPOSALS', step: 'Ruta protegida exige token', url: `${API}/v1/proposals/me`, expected: [401] },
        { module: 'CONTRACTS', step: 'Ruta protegida exige token', url: `${API}/v1/contracts`, expected: [401] },
        { module: 'WALLET', step: 'Ruta protegida exige token', url: `${API}/v1/wallet`, expected: [401] },
        { module: 'PAYMENTS', step: 'Ruta protegida exige token', url: `${API}/v1/payment-methods`, expected: [401] },
        { module: 'CHAT', step: 'Ruta protegida exige token', url: `${API}/v1/chats`, expected: [401] },
        { module: 'REVIEWS', step: 'Ruta protegida exige token', method: 'POST', url: `${API}/v1/reviews`, body: {}, expected: [401] },
        { module: 'DECISIONS', step: 'Priorización RICE exige token', method: 'POST', url: `${API}/v1/contracts/00000000-0000-4000-8000-000000000000/milestones/prioritize`, body: {}, expected: [401] },
        { module: 'DISPUTES', step: 'Panel de mediación exige token', url: `${API}/v1/contracts/disputes`, expected: [401] },
    ];
    for (const c of checks) {
        await call({ suite: A, ...c }).catch(() => undefined);
    }
}

async function register(role: 'CLIENT' | 'FREELANCER') {
    const email = `sla-${role.toLowerCase()}-${RUN_ID}-${randomUUID().slice(0, 4)}@freelancerhub.test`;
    const password = 'PruebaSla123';
    const res = await call({
        suite: 'FUNCTIONAL',
        module: 'AUTH',
        step: `Registro ${role}`,
        method: 'POST',
        url: `${API}/v1/auth/register`,
        body: { fullName: `Prueba SLA ${role === 'CLIENT' ? 'Cliente' : 'Freelancer'}`, email, password, role },
        expected: [201],
    });
    return {
        token: res.data.accessToken as string,
        userId: res.data.user.id as string,
        email,
        password,
    };
}

async function functionalSuite(): Promise<void> {
    const F: Suite = 'FUNCTIONAL';

    const client = await register('CLIENT');
    const freelancer = await register('FREELANCER');
    await call({ suite: F, module: 'AUTH', step: 'Login con credenciales válidas', method: 'POST', url: `${API}/v1/auth/login`, body: { email: client.email, password: client.password }, expected: [200] });

    await call({ suite: F, module: 'AUTH', step: 'Rol FREELANCER no puede crear convocatoria', method: 'POST', url: `${API}/v1/projects`, token: freelancer.token, body: {}, expected: [400, 403] });

    const estimated = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    const project = await call({
        suite: F, module: 'PROJECTS', step: 'Cliente publica convocatoria', method: 'POST',
        url: `${API}/v1/projects`, token: client.token,
        body: {
            title: `Prueba SLA ${RUN_ID} tienda en linea`,
            description: 'Convocatoria generada por la suite automatica de niveles de servicio de FreelancerHub.',
            budget: 10000,
            skills: ['React', 'Node.js', 'PostgreSQL'],
            estimatedDate: estimated,
        },
        expected: [201],
    });
    const projectId: string = project.data.id;

    const proposal = await call({
        suite: F, module: 'PROPOSALS', step: 'Freelancer envía propuesta por hitos', method: 'POST',
        url: `${API}/v1/proposals`, token: freelancer.token,
        body: {
            projectId,
            coverLetter: 'Propuesta generada por la suite automatica para validar el flujo completo.',
            totalPrice: 8000,
            estimatedDays: 20,
            milestones: [
                { title: 'Diseño y maquetado', amount: 3000, deliveryDays: 7, order: 1 },
                { title: 'Integración y despliegue', amount: 5000, deliveryDays: 13, order: 2 },
            ],
        },
        expected: [201],
    });
    const proposalId: string = proposal.data.id;

    await call({ suite: F, module: 'PROPOSALS', step: 'Propuesta duplicada se rechaza', method: 'POST', url: `${API}/v1/proposals`, token: freelancer.token, body: { projectId, coverLetter: 'Segunda propuesta para la misma convocatoria de prueba.', totalPrice: 100, estimatedDays: 1, milestones: [{ title: 'Unico hito', amount: 100, deliveryDays: 1, order: 1 }] }, expected: [409] });
    await call({ suite: F, module: 'PROPOSALS', step: 'Cliente lista propuestas de su convocatoria', url: `${API}/v1/proposals/project/${projectId}`, token: client.token, expected: [200] });

    const contract = await call({ suite: F, module: 'CONTRACTS', step: 'Cliente formaliza contrato (DRAFT)', method: 'POST', url: `${API}/v1/contracts`, token: client.token, body: { proposalId }, expected: [201] });
    const contractId: string = contract.data.id;
    const milestones: { id: string }[] = contract.data.milestones;

    const closed = await call({ suite: F, module: 'PROJECTS', step: 'Convocatoria pasa a CLOSED', url: `${API}/v1/projects/${projectId}`, token: client.token, expected: [200] });
    assertStep('PROJECTS', 'Estado de convocatoria = CLOSED', closed.data.status === 'CLOSED', `estado=${closed.data.status}`);

    // HU-09 (módulo nuevo): priorización RICE de hitos mientras el contrato está en borrador.
    // Hito 1: (10 x 1 x 0.5) / 5 = 1   |   Hito 2: (100 x 2 x 0.8) / 4 = 40   => el hito 2 debe quedar primero.
    const riceUrl = `${API}/v1/contracts/${contractId}/milestones/prioritize`;
    await call({
        suite: F, module: 'DECISIONS', step: 'RICE rechaza esfuerzo 0', method: 'POST', url: riceUrl, token: client.token,
        body: { milestones: milestones.map((m) => ({ milestoneId: m.id, reach: 10, impact: 1, confidence: 0.5, effort: 0 })) },
        expected: [400],
    });
    const rice = await call({
        suite: F, module: 'DECISIONS', step: 'RICE calcula puntajes y reordena hitos', method: 'POST', url: riceUrl, token: client.token,
        body: {
            milestones: [
                { milestoneId: milestones[0].id, reach: 10, impact: 1, confidence: 0.5, effort: 5 },
                { milestoneId: milestones[1].id, reach: 100, impact: 2, confidence: 0.8, effort: 4 },
            ],
        },
        expected: [200],
    });
    const plan: { id: string; riceScore: number }[] = rice.data.milestones;
    assertStep('DECISIONS', 'Hito con mayor RICE (40) queda primero', plan[0].id === milestones[1].id && plan[0].riceScore === 40 && plan[1].riceScore === 1, `orden=${plan.map((m) => m.riceScore).join(',')}`);

    await call({ suite: F, module: 'MILESTONES', step: 'No se aprueba hito sin fondos', method: 'POST', url: `${API}/v1/milestones/${milestones[0].id}/approve`, token: client.token, expected: [403, 409] });

    await call({
        suite: F, module: 'PAYMENTS', step: 'Cliente registra tarjeta tokenizada', method: 'POST',
        url: `${API}/v1/payment-methods`, token: client.token,
        body: { gatewayToken: `tok_visa_sla_${RUN_ID}`, cardBrand: 'visa', last4: '4242', expMonth: 12, expYear: new Date().getFullYear() + 3, isDefault: true },
        expected: [201],
    });

    const funded = await call({ suite: F, module: 'ESCROW', step: 'Cliente fondea custodia Escrow', method: 'POST', url: `${API}/v1/contracts/${contractId}/fund`, token: client.token, body: { paymentMethod: 'card', cardLast4: '4242' }, expected: [200] });
    assertStep('ESCROW', 'Contrato IN_PROGRESS con escrow = total', funded.data.status === 'IN_PROGRESS' && Number(funded.data.escrowBalance) === 8000, `estado=${funded.data.status} escrow=${funded.data.escrowBalance}`);

    const outsider = await register('CLIENT');
    await call({ suite: F, module: 'CONTRACTS', step: 'Tercero no puede ver el contrato', url: `${API}/v1/contracts/${contractId}`, token: outsider.token, expected: [403] });

    // Las entregas siguen el orden definido por RICE
    for (const [i, m] of plan.entries()) {
        await call({ suite: F, module: 'MILESTONES', step: `Hito ${i + 1}: freelancer entrega`, method: 'POST', url: `${API}/v1/milestones/${m.id}/deliveries`, token: freelancer.token, body: { notes: 'Entrega automatica de prueba' }, expected: [200, 201] });
        await call({ suite: F, module: 'MILESTONES', step: `Hito ${i + 1}: cliente aprueba y libera pago`, method: 'POST', url: `${API}/v1/milestones/${m.id}/approve`, token: client.token, expected: [200] });
    }
    await call({ suite: F, module: 'MILESTONES', step: 'Doble aprobación se rechaza', method: 'POST', url: `${API}/v1/milestones/${milestones[0].id}/approve`, token: client.token, expected: [409] });

    const finalContract = await call({ suite: F, module: 'CONTRACTS', step: 'Consulta de contrato finalizado', url: `${API}/v1/contracts/${contractId}`, token: client.token, expected: [200] });
    assertStep('CONTRACTS', 'Contrato COMPLETED con escrow = 0', finalContract.data.status === 'COMPLETED' && Number(finalContract.data.escrowBalance) === 0, `estado=${finalContract.data.status} escrow=${finalContract.data.escrowBalance}`);

    const wallet = await call({ suite: F, module: 'WALLET', step: 'Billetera del freelancer', url: `${API}/v1/wallet`, token: freelancer.token, expected: [200] });
    assertStep('WALLET', 'Freelancer recibió 8000 - 10% comisión = 7200', Number(wallet.data.availableBalance) === 7200, `saldo=${wallet.data.availableBalance}`);

    // HU-14 (módulo nuevo en web): retiro a CLABE
    const withdrawUrl = `${API}/v1/wallet/withdraw`;
    await call({ suite: F, module: 'WALLET', step: 'Retiro mayor al saldo se rechaza', method: 'POST', url: withdrawUrl, token: freelancer.token, body: { amount: 999999, clabeAccount: TEST_CLABE }, expected: [400] });
    await call({ suite: F, module: 'WALLET', step: 'CLABE inválida se rechaza', method: 'POST', url: withdrawUrl, token: freelancer.token, body: { amount: 100, clabeAccount: '123' }, expected: [400] });
    const withdrawn = await call({ suite: F, module: 'WALLET', step: 'Freelancer retira 1000 a CLABE', method: 'POST', url: withdrawUrl, token: freelancer.token, body: { amount: 1000, clabeAccount: TEST_CLABE }, expected: [200, 201] });
    assertStep('WALLET', 'Saldo tras retiro = 6200', Number(withdrawn.data.availableBalance) === 6200, `saldo=${withdrawn.data.availableBalance}`);

    await call({ suite: F, module: 'REVIEWS', step: 'Cliente califica (reseña ciega)', method: 'POST', url: `${API}/v1/reviews`, token: client.token, body: { contractId, rating: 5, comment: 'Excelente trabajo en la prueba automatica.' }, expected: [201] });
    const hidden = await call({ suite: F, module: 'REVIEWS', step: 'Freelancer aún no ve reseña del cliente', url: `${API}/v1/reviews/contract/${contractId}`, token: freelancer.token, expected: [200] });
    assertStep('REVIEWS', 'Reseña oculta hasta que ambos califiquen', hidden.data.length === 0, `visibles=${hidden.data.length}`);
    await call({ suite: F, module: 'REVIEWS', step: 'Freelancer califica', method: 'POST', url: `${API}/v1/reviews`, token: freelancer.token, body: { contractId, rating: 5, comment: 'Cliente claro y pagos puntuales.' }, expected: [201] });
    const both = await call({ suite: F, module: 'REVIEWS', step: 'Ambas reseñas publicadas', url: `${API}/v1/reviews/contract/${contractId}`, token: freelancer.token, expected: [200] });
    assertStep('REVIEWS', 'Se publican las 2 reseñas', both.data.length === 2, `visibles=${both.data.length}`);

    const conv = await call({ suite: F, module: 'CHAT', step: 'Cliente abre conversación con freelancer', method: 'POST', url: `${API}/v1/chats`, token: client.token, body: { peerId: freelancer.userId, projectId }, expected: [200, 201] });
    const conversationId: string = conv.data?.id ?? conv.data?.conversation?.id;
    await call({ suite: F, module: 'CHAT', step: 'Envío de mensaje', method: 'POST', url: `${API}/v1/chats/${conversationId}/messages`, token: client.token, body: { content: 'Mensaje de prueba automatica' }, expected: [200, 201] });
    await call({ suite: F, module: 'CHAT', step: 'Freelancer lee mensajes', url: `${API}/v1/chats/${conversationId}/messages`, token: freelancer.token, expected: [200] });

    await disputeFlow(client, freelancer, outsider);
}

type TestUser = Awaited<ReturnType<typeof register>>;

/**
 * HU-12 (módulo nuevo en web): disputa sobre un segundo contrato fondeado.
 * Verifica que la disputa congela los fondos y que solo un ADMIN puede dictaminar.
 */
async function disputeFlow(client: TestUser, freelancer: TestUser, outsider: TestUser): Promise<void> {
    const F: Suite = 'FUNCTIONAL';
    const project = await call({
        suite: F, module: 'PROJECTS', step: 'Cliente publica 2a convocatoria (disputa)', method: 'POST',
        url: `${API}/v1/projects`, token: client.token,
        body: {
            title: `Prueba SLA ${RUN_ID} disputa`,
            description: 'Convocatoria generada por la suite automatica para validar el flujo de disputas.',
            budget: 3000,
            skills: ['React', 'Node.js', 'PostgreSQL'],
            estimatedDate: new Date(Date.now() + 15 * 24 * 3600 * 1000).toISOString(),
        },
        expected: [201],
    });
    const proposal = await call({
        suite: F, module: 'PROPOSALS', step: 'Propuesta de un hito (disputa)', method: 'POST', url: `${API}/v1/proposals`, token: freelancer.token,
        body: { projectId: project.data.id, coverLetter: 'Propuesta generada por la suite automatica para validar disputas.', totalPrice: 2000, estimatedDays: 5, milestones: [{ title: 'Entrega unica', amount: 2000, deliveryDays: 5, order: 1 }] },
        expected: [201],
    });
    const contract = await call({ suite: F, module: 'CONTRACTS', step: 'Contrato a disputar', method: 'POST', url: `${API}/v1/contracts`, token: client.token, body: { proposalId: proposal.data.id }, expected: [201] });
    const contractId: string = contract.data.id;
    const milestoneId: string = contract.data.milestones[0].id;
    await call({ suite: F, module: 'ESCROW', step: 'Fondeo del contrato a disputar', method: 'POST', url: `${API}/v1/contracts/${contractId}/fund`, token: client.token, body: { paymentMethod: 'card', cardLast4: '4242' }, expected: [200] });

    const disputeUrl = `${API}/v1/contracts/${contractId}/dispute`;
    await call({ suite: F, module: 'DISPUTES', step: 'Motivo demasiado corto se rechaza', method: 'POST', url: disputeUrl, token: freelancer.token, body: { reason: 'corto' }, expected: [400] });
    await call({ suite: F, module: 'DISPUTES', step: 'Tercero no puede abrir disputa', method: 'POST', url: disputeUrl, token: outsider.token, body: { reason: 'Intento de disputa de un usuario ajeno al contrato.' }, expected: [403] });
    const opened = await call({ suite: F, module: 'DISPUTES', step: 'Freelancer abre disputa', method: 'POST', url: disputeUrl, token: freelancer.token, body: { reason: 'El cliente agregó requisitos fuera de alcance sin aprobar el ajuste.' }, expected: [200] });
    assertStep('DISPUTES', 'Contrato DISPUTED con escrow retenido = 2000', opened.data.status === 'DISPUTED' && Number(opened.data.escrowBalance) === 2000, `estado=${opened.data.status} escrow=${opened.data.escrowBalance}`);
    await call({ suite: F, module: 'DISPUTES', step: 'Fondos congelados: no se aprueba hito', method: 'POST', url: `${API}/v1/milestones/${milestoneId}/approve`, token: client.token, expected: [400, 403, 409] });
    await call({ suite: F, module: 'DISPUTES', step: 'Panel de mediación prohibido a no-ADMIN', url: `${API}/v1/contracts/disputes`, token: client.token, expected: [403] });

    if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
        console.log('  (sin SLA_ADMIN_EMAIL/SLA_ADMIN_PASSWORD: se omite la resolución por mediador)');
        return;
    }
    const admin = await call({ suite: F, module: 'AUTH', step: 'Login de mediador (ADMIN)', method: 'POST', url: `${API}/v1/auth/login`, body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD }, expected: [200] });
    const adminToken: string = admin.data.accessToken;
    const queue = await call({ suite: F, module: 'DISPUTES', step: 'Mediador lista disputas abiertas', url: `${API}/v1/contracts/disputes`, token: adminToken, expected: [200] });
    assertStep('DISPUTES', 'La disputa aparece en el panel de mediación', queue.data.some((c: { id: string }) => c.id === contractId), `abiertas=${queue.data.length}`);
    const resolved = await call({ suite: F, module: 'DISPUTES', step: 'Mediador dictamina reembolso al cliente', method: 'POST', url: `${disputeUrl}/resolve`, token: adminToken, body: { resolution: 'REFUND' }, expected: [200] });
    assertStep('DISPUTES', 'Contrato cerrado con escrow = 0', resolved.data.status === 'COMPLETED' && Number(resolved.data.escrowBalance) === 0, `estado=${resolved.data.status} escrow=${resolved.data.escrowBalance}`);
}

function percentile(values: number[], p: number): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, idx)];
}

function summarize(moduleStatus: Map<string, { met: boolean; detail: string }>): boolean {
    const byModule = new Map<string, CheckRecord[]>();
    for (const r of records) {
        if (!byModule.has(r.module)) byModule.set(r.module, []);
        byModule.get(r.module)!.push(r);
    }

    console.log('\nResumen por módulo (objetivo: disponibilidad >= %d%%, p95 <= %dms)', SLO.availabilityPct, SLO.latencyP95Ms);
    console.log('MÓDULO         CHECKS  OK   DISPONIB.  P50ms  P95ms  SLO');
    let allMet = true;
    for (const [module, list] of byModule) {
        const http = list.filter((r) => r.method !== 'ASSERT');
        const passed = list.filter((r) => r.result === 'PASS').length;
        const availability = Math.round((passed / list.length) * 10000) / 100;
        const latencies = http.map((r) => r.latencyMs);
        const p50 = percentile(latencies, 50);
        const p95 = percentile(latencies, 95);
        const met = availability >= SLO.availabilityPct && p95 <= SLO.latencyP95Ms;
        allMet &&= met;
        const lastFail = list.filter((r) => r.result === 'FAIL').at(-1);
        moduleStatus.set(module, {
            met,
            detail: lastFail
                ? `${lastFail.step}: ${lastFail.error ?? `status ${lastFail.status}`}`
                : `disponibilidad ${availability}%, p95 ${p95}ms`,
        });

        console.log(
            `${module.padEnd(14)} ${String(list.length).padStart(6)} ${String(passed).padStart(4)}   ${String(availability).padStart(6)}%  ${String(p50).padStart(5)}  ${String(p95).padStart(5)}  ${met ? 'CUMPLE' : 'NO CUMPLE'}`
        );
        fs.appendFileSync(
            SUMMARY_FILE,
            `${JSON.stringify({ timestamp: new Date().toISOString(), runId: RUN_ID, module, checks: list.length, passed, availabilityPct: availability, latencyP50Ms: p50, latencyP95Ms: p95, sloMet: met })}\n`,
            'utf8'
        );
    }

    const failed = records.filter((r) => r.result === 'FAIL').length;
    console.log(`\nRun ${RUN_ID}: ${records.length - failed}/${records.length} verificaciones OK. Logs: ${path.relative(process.cwd(), LOG_FILE)}`);
    return failed === 0 && allMet;
}

interface AlertState {
    /** Módulos que actualmente NO cumplen el SLO, con el momento en que empezó el incidente. */
    failing: Record<string, { since: string; detail: string }>;
}

function readAlertState(): AlertState {
    try {
        return JSON.parse(fs.readFileSync(ALERT_STATE_FILE, 'utf8')) as AlertState;
    } catch {
        return { failing: {} };
    }
}

/**
 * Compara el resultado de esta corrida con el estado anterior y alerta solo en cambios de estado:
 * DEGRADADO (cumplía y dejó de cumplir) o RECUPERADO (con la duración del incidente, base del MTTR).
 * Así no se envía un aviso cada 5 minutos mientras dura una misma falla.
 */
async function processAlerts(moduleStatus: Map<string, { met: boolean; detail: string }>): Promise<void> {
    const state = readAlertState();
    const now = new Date();
    const events: { type: 'DEGRADADO' | 'RECUPERADO'; module: string; detail: string; since: string; durationMin?: number }[] = [];

    for (const [module, { met, detail }] of moduleStatus) {
        const open = state.failing[module];
        if (!met && !open) {
            state.failing[module] = { since: now.toISOString(), detail };
            events.push({ type: 'DEGRADADO', module, detail, since: now.toISOString() });
        } else if (met && open) {
            const durationMin = Math.round((now.getTime() - new Date(open.since).getTime()) / 60000);
            delete state.failing[module];
            events.push({ type: 'RECUPERADO', module, detail: open.detail, since: open.since, durationMin });
        }
    }

    if (events.length === 0) return;
    fs.writeFileSync(ALERT_STATE_FILE, JSON.stringify(state, null, 2), 'utf8');

    for (const e of events) {
        fs.appendFileSync(ALERTS_FILE, `${JSON.stringify({ timestamp: now.toISOString(), runId: RUN_ID, ...e })}\n`, 'utf8');
        console.log(`ALERTA ${e.type} ${e.module}: ${e.detail}${e.durationMin !== undefined ? ` (duró ${e.durationMin} min)` : ''}`);
    }

    if (!ALERT_WEBHOOK) return;
    const lines = events.map((e) =>
        e.type === 'DEGRADADO'
            ? `🔴 **${e.module}** no cumple SLO: ${e.detail}`
            : `🟢 **${e.module}** recuperado tras ${e.durationMin} min (falla: ${e.detail})`
    );
    try {
        const res = await fetch(ALERT_WEBHOOK, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: `**FreelancerHub SLA** (run ${RUN_ID}, ${API})\n${lines.join('\n')}` }),
            signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) console.error(`Webhook de alertas respondió ${res.status}`);
    } catch (err) {
        console.error(`No se pudo enviar la alerta: ${err instanceof Error ? err.message : String(err)}`);
    }
}

async function main(): Promise<void> {
    console.log(`FreelancerHub SLA suite  run=${RUN_ID}  mode=${MODE}  api=${API}  web=${WEB}\n`);
    await availabilitySuite();
    if (MODE === 'full') {
        try {
            await functionalSuite();
        } catch (err) {
            console.error(`\nFlujo funcional detenido: ${err instanceof Error ? err.message : String(err)}`);
        }
    }
    const moduleStatus = new Map<string, { met: boolean; detail: string }>();
    const ok = summarize(moduleStatus);
    await processAlerts(moduleStatus);
    process.exitCode = ok ? 0 : 1;
}

main();
