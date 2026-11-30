import { z } from 'zod';

export const prioritizeMilestonesSchema = z.object({
    milestones: z
        .array(
            z.object({
                milestoneId: z.string().uuid('ID de hito inválido'),
                reach: z.number({ required_error: 'Reach es obligatorio' }).int('Reach debe ser entero').positive('Reach debe ser mayor a 0'),
                impact: z
                    .number({ required_error: 'Impact es obligatorio' })
                    .refine((v) => [0.25, 0.5, 1, 2, 3].includes(v), 'Impact debe ser 0.25, 0.5, 1, 2 o 3'),
                confidence: z
                    .number({ required_error: 'Confidence es obligatorio' })
                    .min(0, 'Confidence va de 0 a 1')
                    .max(1, 'Confidence va de 0 a 1'),
                effort: z
                    .number({ required_error: 'Effort es obligatorio' })
                    .positive('El esfuerzo (Effort) debe ser un número estrictamente positivo'),
            })
        )
        .min(2, 'Se necesitan al menos 2 hitos para priorizar'),
});

export type PrioritizeMilestonesDto = z.infer<typeof prioritizeMilestonesSchema>;
