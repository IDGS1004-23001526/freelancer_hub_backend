import { Router } from 'express';
import { healthRouter } from './health.route.js';
import { authRouter } from '../presentation/routes/auth.routes.js';

import { usersRouter } from './user.routes.js';
import { skillsRouter } from './skills.routes.js';

import { profileRouter } from './profile.routes.js';
import { internalTasksRouter } from './internal-tasks.routes.js';
import { internalTeamRouter } from './internal-team.routes.js';
import { projectRouter } from '../presentation/routes/project.routes.js';
import { proposalRouter } from '../presentation/routes/proposal.routes.js';
import { contractRouter } from '../presentation/routes/contract.routes.js';
import { milestoneRouter } from '../presentation/routes/milestone.routes.js';
import { walletRouter } from '../presentation/routes/wallet.routes.js';
import { paymentMethodRouter } from '../presentation/routes/payment-method.routes.js';
import { reviewRouter } from '../presentation/routes/review.routes.js';
import { chatRouter } from './chat.routes.js';


export const apiRouter = Router();

// Endpoint de diagnóstico
apiRouter.use('/health', healthRouter);

// Rutas de la API v1 (Módulo de Autenticación y Usuarios)
apiRouter.use('/v1/auth', authRouter);

// Rutas de la API v1 (Módulo de Perfiles y Onboarding)
apiRouter.use('/v1/profile', profileRouter);


// Rutas de la API v1 (Módulo de Usuarios - Swagger Spec)
apiRouter.use('/v1/users', usersRouter);
apiRouter.use('/users', usersRouter);

// Rutas de la API v1 (Catálogo Global de Habilidades)
apiRouter.use('/v1/skills', skillsRouter);

// Rutas de la API v1 (Módulo de Proyectos)
apiRouter.use('/v1/projects', projectRouter);

// Rutas de la API v1 (Módulo de Propuestas y Cotizaciones)
apiRouter.use('/v1/proposals', proposalRouter);

// Rutas de la API v1 (Módulo de Contratos y Custodia Escrow - FLH-ESCROW-01)
apiRouter.use('/v1/contracts', contractRouter);

// Rutas de la API v1 (Módulo de Hitos, Entregables y Liberación Escrow - FLH-BE-DELIVERY / FLH-BE-RELEASE)
apiRouter.use('/v1/milestones', milestoneRouter);
apiRouter.use('/milestones', milestoneRouter);

// Rutas de la API v1 (Módulo de Billetera Digital, Service Fee y Retiros - FLH-WALLET-01)
apiRouter.use('/v1/wallet', walletRouter);

// Rutas de la API v1 (Módulo de Métodos de Pago PCI-DSS - FREEL-31 / PAY-01)
apiRouter.use('/v1/payment-methods', paymentMethodRouter);

// Rutas de la API v1 (Módulo de Reseñas Ciegas - HU-13)
apiRouter.use('/v1/reviews', reviewRouter);

// Rutas de la API v1 (Módulo de Chats y Mensajería en Tiempo Real)
apiRouter.use('/v1/chats', chatRouter);

// Rutas de la API v1 (Módulo Interno de Tareas / Mini-Jira Equipo)
apiRouter.use('/v1/internal/tasks', internalTasksRouter);
apiRouter.use('/v1/internal/team', internalTeamRouter);


