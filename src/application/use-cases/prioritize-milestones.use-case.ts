import { prisma } from '../../infrastructure/persistence/prisma/prisma.client.js';
import { ContractStatus } from '../../domain/entities/contract.entity.js';
import {
    ContractNotFoundException,
    InvalidStateActionException,
    UnauthorizedContractActionException,
} from '../../domain/exceptions/domain.exception.js';
import {
    MilestonePrioritizationStrategy,
    RiceMetrics,
} from '../../domain/services/milestone-prioritization.strategy.js';
import { PrioritizeMilestonesDto } from '../validation/prioritization.schemas.js';

/**
 * HU-09: calcula el puntaje de cada hito con la estrategia inyectada (RICE) y reordena
 * el cronograma de mayor a menor puntaje. Solo aplica a contratos en borrador (DRAFT),
 * antes del fondeo, para no alterar el plan de un contrato ya en ejecución.
 */
export class PrioritizeMilestonesUseCase {
    constructor(private readonly strategy: MilestonePrioritizationStrategy<RiceMetrics>) {}

    public async execute(userId: string, contractId: string, dto: PrioritizeMilestonesDto) {
        const contract = await prisma.contract.findUnique({
            where: { id: contractId },
            include: { milestones: true },
        });
        if (!contract) throw new ContractNotFoundException(contractId);
        if (contract.clientId !== userId && contract.freelancerId !== userId) {
            throw new UnauthorizedContractActionException('No participas en este contrato.');
        }
        if (contract.status !== ContractStatus.DRAFT) {
            throw new InvalidStateActionException('Solo se pueden priorizar hitos de un contrato en borrador (antes del fondeo).');
        }

        const ids = new Set(contract.milestones.map((m) => m.id));
        const received = new Set(dto.milestones.map((m) => m.milestoneId));
        if (received.size !== dto.milestones.length || received.size !== ids.size || [...received].some((id) => !ids.has(id))) {
            throw new InvalidStateActionException('Debes enviar las métricas de todos los hitos del contrato, una vez cada uno.');
        }

        const ranked = dto.milestones
            .map(({ milestoneId, ...metrics }) => ({ milestoneId, metrics, score: this.strategy.score(metrics) }))
            .sort((a, b) => b.score - a.score);

        await prisma.$transaction(
            ranked.map((r, i) =>
                prisma.contractMilestone.update({
                    where: { id: r.milestoneId },
                    data: { order: i + 1, riceScore: r.score, riceMetrics: r.metrics },
                })
            )
        );

        const byId = new Map(contract.milestones.map((m) => [m.id, m]));
        return {
            contractId,
            strategy: this.strategy.name,
            milestones: ranked.map((r, i) => ({
                id: r.milestoneId,
                title: byId.get(r.milestoneId)!.title,
                amount: Number(byId.get(r.milestoneId)!.amount),
                order: i + 1,
                riceScore: r.score,
                riceMetrics: r.metrics,
            })),
        };
    }
}
