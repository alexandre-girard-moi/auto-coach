import { expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, UserProfile, WorkoutPlan } from '../domain/types'
import { dayKey, type EngineInput } from './context'
import { FINGER_MAX_IDS } from './fingers'
import { deloadStatus } from './periodization'
import { recommend } from './recommend'
import { PLAN_TO_SESSION_TYPE } from './climbing'

interface Day {
  key: string
  dow: number
  focus: string
  climb?: string
  fingerMax: boolean
  preClimb: boolean
  deload: boolean
}

/** A user who follows every recommendation (and the pre-climb option when offered). */
function simulate(profile: UserProfile, weeks: number): Day[] {
  const sessions: ActivitySession[] = []
  const sets: ExerciseSet[] = []
  let id = 1
  const start = new Date('2026-11-02T18:00:00') // Monday
  const days: Day[] = []
  const log = (plan: WorkoutPlan, date: Date, extra: Partial<ActivitySession> = {}) => {
    const sid = id++
    sessions.push({
      id: sid,
      date: date.toISOString(),
      type: plan.focus === 'lightFingers' ? 'fingersLight' : 'training',
      focus: plan.focus,
      durationMin: plan.estimatedMin,
      rpe: plan.focus === 'lightFingers' || plan.focus === 'activeRecovery' ? 3 : 8,
      pain: [],
      deload: plan.deload,
      ...extra,
    })
    for (const s of plan.steps)
      if (s.kind === 'work' && s.setNumber > 0)
        sets.push({
          sessionId: sid,
          exerciseId: s.exerciseId,
          setNumber: s.setNumber,
          reps: s.mode === 'reps' ? s.target : s.repeats,
          durationSec: s.mode === 'time' ? s.target : undefined,
          loadKg: s.loadKg ?? (s.exerciseId === 'finger-test' ? 40 : undefined),
          variant: s.variant,
          plannedSets: s.totalSets,
          rir: s.exerciseId === 'weighted-pullup' ? 2 : undefined,
          feel: 'ok',
        })
    return plan.steps.some((s) => s.kind === 'work' && s.setNumber > 0 && FINGER_MAX_IDS.includes(s.exerciseId))
  }
  for (let d = 0; d < weeks * 7; d++) {
    const now = new Date(start.getTime() + d * 86400000)
    const input: EngineInput = { now, sessions, sets, wellness: [], planned: [], profile, rules: DEFAULT_RULES, exercises: EXERCISES }
    const r = recommend(input)
    const day: Day = { key: dayKey(now), dow: now.getDay(), focus: r.focus, fingerMax: false, preClimb: false, deload: deloadStatus(input).active }
    if (r.focus === 'climbing') {
      if (r.option) {
        day.preClimb = true
        log(r.option, now, { preClimb: true })
      }
      const t = recommend({ ...input, now: new Date(now.getTime() + 20 * 60000) }).climb?.type ?? r.climb!.type
      day.climb = t
      sessions.push({
        id: id++,
        date: new Date(now.getTime() + 30 * 60000).toISOString(),
        type: 'climbing',
        focus: 'climbing',
        durationMin: 110,
        rpe: t === 'limit' || t === 'mixed' ? 8 : t === 'volume' ? 6 : 4,
        deload: day.deload || undefined,
        pain: [],
        climbing: { sessionType: PLAN_TO_SESSION_TYPE[t], plan: t, fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true },
      })
    } else if (r.plan) {
      day.fingerMax = log(r.plan, now)
    }
    days.push(day)
  }
  return days
}

const withScale = (p: Partial<UserProfile>): UserProfile => ({ ...DEFAULT_PROFILE, equipment: [...DEFAULT_PROFILE.equipment, 'scale'], ...p })

function check(days: Day[]) {
  const out: string[] = []
  for (let w = 0; w < days.length / 7; w++) {
    const week = days.slice(w * 7, w * 7 + 7)
    out.push(week.map((d) => `${'DLMMJVS'[d.dow]}:${d.focus}${d.climb ? `(${d.climb})` : ''}${d.preClimb ? '+pre' : ''}${d.fingerMax ? '*' : ''}`).join(' '))
    const deload = week.some((d) => d.deload)
    if (!deload) expect(week.some((d) => d.fingerMax || d.preClimb), `week ${w + 1}: ${out[w]}`).toBe(true)
  }
  if (process.env.SIM_PRINT) console.log(out.join('\n'))
  days.forEach((d, i) => {
    const heavy = ['maxStrength', 'power']
    if (heavy.includes(d.focus)) {
      expect(days[i + 1]?.focus === 'climbing' && days[i + 1]?.climb !== 'technique' && days[i + 1]?.climb !== 'volume', `${d.key} heavy before climb`).toBe(false)
      expect(heavy.includes(days[i + 1]?.focus ?? ''), `${d.key} heavy two days in a row`).toBe(false)
    }
  })
  return out
}

it('fixed Tue + Sat climbing, 12 weeks: finger strength every week, never heavy the day before or two days in a row', () => {
  const days = simulate(withScale({ climbDays: [2, 6] }), 12)
  check(days)
  expect(days.filter((d) => d.focus === 'climbing').length).toBe(24)
})

it('auto climbing days, 12 weeks: finger strength every week too', () => {
  const days = simulate(withScale({}), 12)
  check(days)
  const climbs = days.filter((d) => d.focus === 'climbing').length
  // Target is 2 a week on a rolling 7-day window; with a fixed 18:00 clock a climb from the
  // same weekday still counts a week later, so a few weeks end with only one climb.
  expect(climbs).toBeGreaterThanOrEqual(18)
})
