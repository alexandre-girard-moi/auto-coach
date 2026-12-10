import type { ActivitySession, ClimbPlanType, ClimbingSessionType, PainReport } from '../domain/types'

export interface ClimbForm {
  date: string // ISO
  durationMin: number
  type: ClimbingSessionType
  rpe: number
  fatigueAfter: number
  pain: PainReport[]
  notes?: string
  gradeMax?: string
  scale: string
  attempts?: number
  sends?: number
  fingerFeel: number
  forearmFatigue: number
}

const TYPE_TO_PLAN: Partial<Record<ClimbingSessionType, ClimbPlanType>> = { force: 'limit', mixte: 'mixed', volume: 'volume', technique: 'technique' }

/**
 * Session to store from the manual climbing form. When editing, everything the form does not
 * show (boulders of a guided session, plan, title, scale) is kept from the existing session.
 */
export function buildClimbSession(form: ClimbForm, existing?: ActivitySession): ActivitySession {
  const prev = existing?.climbing
  const guided = !!prev?.blocs?.length
  const typeChanged = !prev || prev.sessionType !== form.type
  return {
    ...(existing ?? {}),
    date: form.date,
    type: 'climbing',
    focus: 'climbing',
    durationMin: form.durationMin,
    rpe: form.rpe,
    fatigueAfter: form.fatigueAfter,
    pain: form.pain,
    notes: form.notes || undefined,
    climbing: {
      ...(prev ?? { warmupIncluded: true }),
      sessionType: form.type,
      plan: typeChanged ? TYPE_TO_PLAN[form.type] : prev?.plan,
      scale: prev?.scale ?? form.scale,
      // For a guided session these come from the logged boulders.
      gradeMax: guided ? prev!.gradeMax : form.gradeMax,
      attempts: guided ? prev!.attempts : form.attempts,
      sends: guided ? prev!.sends : form.sends,
      fingerFeel: form.fingerFeel,
      forearmFatigue: form.forearmFatigue,
      warmupIncluded: prev?.warmupIncluded ?? true,
    },
  }
}
