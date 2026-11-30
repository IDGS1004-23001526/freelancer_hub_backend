/**
 * Módulo de Toma de Decisiones (MDP) — Priorización de hitos (HU-09).
 *
 * Patrón Strategy: el caso de uso depende de la interfaz `MilestonePrioritizationStrategy`,
 * no de una fórmula concreta. Hoy se usa RICE; se puede agregar otra estrategia (p. ej. WSJF)
 * sin tocar el caso de uso.
 */

export interface RiceMetrics {
    /** Alcance: usuarios o procesos beneficiados por la entrega (entero > 0). */
    reach: number;
    /** Impacto: escala 0.25 (mínimo), 0.5, 1, 2, 3 (masivo). */
    impact: number;
    /** Confianza en la estimación: 0 a 1 (p. ej. 0.8 = 80%). */
    confidence: number;
    /** Esfuerzo en días-persona; debe ser estrictamente positivo. */
    effort: number;
}

export interface MilestonePrioritizationStrategy<TMetrics> {
    readonly name: string;
    score(metrics: TMetrics): number;
}

export class RicePrioritizationStrategy implements MilestonePrioritizationStrategy<RiceMetrics> {
    public readonly name = 'RICE';

    /** RICE Score = (Reach × Impact × Confidence) / Effort, redondeado a 4 decimales. */
    public score({ reach, impact, confidence, effort }: RiceMetrics): number {
        if (!(effort > 0)) {
            throw new RangeError('El esfuerzo (Effort) debe ser un número estrictamente positivo.');
        }
        return Math.round(((reach * impact * confidence) / effort) * 10000) / 10000;
    }
}
