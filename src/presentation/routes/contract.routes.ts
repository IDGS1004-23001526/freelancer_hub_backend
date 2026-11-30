import { Router } from 'express';
import { Container } from '../../container.js';
import { validateBody } from '../middlewares/validate-request.middleware.js';
import { createContractSchema, openDisputeSchema, resolveDisputeSchema } from '../../application/validation/escrow-wallet.schemas.js';
import { roleGuard } from '../middlewares/role.middleware.js';
import { UserRole } from '../../domain/value-objects/user-role.enum.js';
import { createChangeRequestSchema, signChangeRequestSchema } from '../../application/validation/scope-change.schemas.js';
import { prioritizeMilestonesSchema } from '../../application/validation/prioritization.schemas.js';


export const contractRouter = Router();

/**
 * @ruta GET /api/v1/contracts
 * @descripcion Lista los contratos activos del usuario (Cliente o Freelancer)
 */
contractRouter.get(
    '/',
    Container.authMiddleware,
    Container.contractController.listMine
);

/**
 * @ruta GET /api/v1/contracts/:id
 * @descripcion Obtiene el detalle de un contrato y sus hitos
 */
// Debe ir antes de '/:id' para que 'disputes' no se interprete como ID
contractRouter.get(
    '/disputes',
    Container.authMiddleware,
    roleGuard([UserRole.ADMIN]),
    Container.contractController.listDisputes
);

contractRouter.get(
    '/:id',
    Container.authMiddleware,
    Container.contractController.getById
);

/**
 * @ruta POST /api/v1/contracts
 * @descripcion Crea un contrato formal en estado DRAFT al aceptar una propuesta
 * @acceso Protegido (Rol CLIENT)
 */
contractRouter.post(
    '/',
    Container.authMiddleware,
    roleGuard([UserRole.CLIENT]),
    validateBody(createContractSchema),
    Container.contractController.create
);

/**
 * @ruta POST /api/v1/contracts/:id/fund
 * @descripcion Retiene el saldo del cliente en custodia Escrow (DRAFT -> FUNDED)
 * @acceso Protegido (Rol CLIENT)
 */
contractRouter.post(
    '/:id/fund',
    Container.authMiddleware,
    roleGuard([UserRole.CLIENT]),
    Container.contractController.fund
);

/**
 * @ruta POST /api/v1/contracts/:id/progress
 * @descripcion Avanza el estado del contrato (FUNDED -> IN_PROGRESS). Bloquea si no está fondeado.
 */
contractRouter.post(
    '/:id/progress',
    Container.authMiddleware,
    roleGuard([UserRole.FREELANCER]),
    Container.contractController.advanceProgress
);

contractRouter.post(
    '/:id/change-requests',
    Container.authMiddleware,
    validateBody(createChangeRequestSchema),
    Container.contractController.createChangeRequest
);

contractRouter.post(
    '/:id/change-requests/:changeRequestId/approve',
    Container.authMiddleware,
    validateBody(signChangeRequestSchema),
    Container.contractController.approveChangeRequest
);

contractRouter.post(
    '/:id/change-requests/:changeRequestId/reject',
    Container.authMiddleware,
    Container.contractController.rejectChangeRequest
);

contractRouter.get(
    '/:id/versions',
    Container.authMiddleware,
    Container.contractController.getVersions
);

contractRouter.post(
    '/:id/milestones/prioritize',
    Container.authMiddleware,
    validateBody(prioritizeMilestonesSchema),
    Container.contractController.prioritizeMilestones
);

contractRouter.post(
    '/:id/dispute',
    Container.authMiddleware,
    validateBody(openDisputeSchema),
    Container.contractController.openDispute
);

contractRouter.post(
    '/:id/dispute/resolve',
    Container.authMiddleware,
    roleGuard([UserRole.ADMIN]),
    validateBody(resolveDisputeSchema),
    Container.contractController.resolveDispute
);
