import type { IntensityTier, StructureId } from '../domain/types'

/**
 * Configurable sport rules. Every number here is a starting hypothesis
 * (see docs/research.md) and can be edited in Settings without touching code.
 */
export interface Rules {
  /**
   * Hours for a stimulus of stress 1.0 to fully clear, per intensity tier and structure.
   * Residual fatigue decays linearly: residual = stress * max(0, 1 - hours / H).
   */
  recoveryHours: Record<IntensityTier, Record<StructureId, number>>
  /** Residual thresholds for status (strictly below). */
  thresholds: { available: number; partial: number; fatigued: number }
  /** Minimum hours between two light finger sessions (Baar: ~6 h). */
  minHoursBetweenLightFingers: number
  /** Minimum hours after hard climbing before max finger work. */
  minHoursFingersAfterHardClimb: number
  /** Weekly load (RPE x min) above chronic average x this ratio triggers a soft warning. */
  acwrWarning: number
  /** Default kg increment for weighted pull-ups. */
  pullupIncrementKg: number
  /** Max % increase per step for finger loads. */
  fingerIncrementPct: number
  /** Real rest kept after fillers before next main set, seconds. */
  restAfterFillerSec: number
  /** Transition time between exercises, seconds. */
  transitionSec: number
}

const H = (
  fingers: number,
  forearms: number,
  elbowFlexors: number,
  pulling: number,
  shoulders: number,
  push: number,
  core: number,
  systemic: number,
): Record<StructureId, number> => ({ fingers, forearms, elbowFlexors, pulling, shoulders, push, core, systemic })

export const DEFAULT_RULES: Rules = {
  // A stress of 1.0 becomes "available" (< 0.2) after 80% of H.
  // max: fingers 60 h -> a stress of 1.0 is available after 48 h. A 2 h limit session (stress ~1.2)
  // needs ~50 h, so max finger work uses its own readiness rule (engine/fingers.ts).
  recoveryHours: {
    max: H(60, 48, 54, 60, 54, 48, 36, 36),
    power: H(54, 42, 54, 60, 54, 42, 30, 36),
    moderate: H(42, 36, 36, 36, 36, 36, 30, 24),
    light: H(20, 16, 16, 16, 16, 16, 16, 12),
  },
  thresholds: { available: 0.2, partial: 0.45, fatigued: 0.75 },
  minHoursBetweenLightFingers: 6,
  minHoursFingersAfterHardClimb: 44,
  acwrWarning: 1.3,
  pullupIncrementKg: 2.5,
  fingerIncrementPct: 3,
  restAfterFillerSec: 60,
  transitionSec: 15,
}
