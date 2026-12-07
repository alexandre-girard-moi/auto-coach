import { STRUCTURES } from '../domain/structures'
import type {
  ExerciseSet,
  PainReport,
  RecoveryState,
  RecoveryStatus,
  StructureId,
} from '../domain/types'
import type { Rules } from '../data/rules'
import { hoursBetween, type EngineInput } from './context'
import { stimuliFromSession, type Stimulus } from './load'

const MAX_RESIDUAL = 1.5

export function buildStimuli(input: EngineInput): Stimulus[] {
  const exMap = Object.fromEntries(input.exercises.map((e) => [e.id, e]))
  const setsBySession = new Map<number, ExerciseSet[]>()
  for (const s of input.sets) {
    const arr = setsBySession.get(s.sessionId) ?? []
    arr.push(s)
    setsBySession.set(s.sessionId, arr)
  }
  return input.sessions
    .filter((s) => !s.planned && new Date(s.date) <= input.now)
    .flatMap((s) => stimuliFromSession(s, setsBySession.get(s.id ?? -1) ?? [], exMap))
}

export function residualAt(stimuli: Stimulus[], structure: StructureId, at: Date, rules: Rules): number {
  let r = 0
  for (const st of stimuli) {
    const s = st.stress[structure]
    if (!s) continue
    const h = hoursBetween(st.date, at)
    if (h < 0) continue
    const H = rules.recoveryHours[st.tier][structure]
    r += s * Math.max(0, 1 - h / H)
  }
  return Math.min(MAX_RESIDUAL, r)
}

export function statusFor(residual: number, rules: Rules): RecoveryStatus {
  const t = rules.thresholds
  if (residual < t.available) return 'available'
  if (residual < t.partial) return 'partial'
  if (residual < t.fatigued) return 'fatigued'
  return 'unavailable'
}

/**
 * Active pain per structure: the latest report wins. A report with level 0
 * or a "resolved" mark after it clears the alert. Pain never expires by
 * itself: the coach asks the user instead.
 */
export function activePain(input: EngineInput): Map<StructureId, PainReport & { date: string }> {
  type Ev = { date: string; structure: StructureId; level: number; note?: string }
  const events: Ev[] = []
  for (const s of input.sessions) {
    if (s.planned) continue
    for (const p of s.pain) events.push({ date: s.date, ...p })
  }
  for (const w of input.wellness) {
    for (const p of w.pain) events.push({ date: w.date, ...p })
    for (const st of w.painResolved ?? []) events.push({ date: w.date, structure: st, level: 0 })
  }
  events.sort((a, b) => a.date.localeCompare(b.date))
  const map = new Map<StructureId, PainReport & { date: string }>()
  for (const e of events) {
    if (e.level <= 0) map.delete(e.structure)
    else map.set(e.structure, { structure: e.structure, level: e.level, note: e.note, date: e.date })
  }
  return map
}

/** Declared general fatigue in the last 24 h adds systemic residual. */
function declaredFatigue(input: EngineInput): number {
  const recent = input.wellness
    .filter((w) => w.fatigue != null && hoursBetween(w.date, input.now) <= 24 && hoursBetween(w.date, input.now) >= 0)
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  if (!recent?.fatigue) return 0
  return Math.max(0, (recent.fatigue - 2) * 0.25) // 3 -> 0.25, 4 -> 0.5, 5 -> 0.75
}

export function computeRecovery(input: EngineInput, stimuli = buildStimuli(input)): RecoveryState[] {
  const pain = activePain(input)
  const extraSystemic = declaredFatigue(input)
  return STRUCTURES.map(({ id }) => {
    let residual = residualAt(stimuli, id, input.now, input.rules)
    if (id === 'systemic') residual = Math.min(MAX_RESIDUAL, residual + extraSystemic)
    let hoursToAvailable = 0
    if (residual >= input.rules.thresholds.available) {
      for (let h = 1; h <= 168; h++) {
        const t = new Date(input.now.getTime() + h * 3600_000)
        let r = residualAt(stimuli, id, t, input.rules)
        if (id === 'systemic') r += Math.max(0, extraSystemic * (1 - h / 24))
        if (r < input.rules.thresholds.available) {
          hoursToAvailable = h
          break
        }
        hoursToAvailable = h
      }
    }
    const last = [...stimuli]
      .filter((s) => (s.stress[id] ?? 0) > 0.15 && new Date(s.date) <= input.now)
      .sort((a, b) => b.date.localeCompare(a.date))[0]
    const p = pain.get(id)
    return {
      structure: id,
      residual,
      status: p ? 'pain' : statusFor(residual, input.rules),
      hoursToAvailable,
      lastActivity: last ? { date: last.date, label: last.label } : undefined,
      pain: p,
    }
  })
}

export const recoveryMap = (states: RecoveryState[]) =>
  Object.fromEntries(states.map((s) => [s.structure, s])) as Record<StructureId, RecoveryState>
