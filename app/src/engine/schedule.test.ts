import { appendFileSync } from 'node:fs'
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
  /** Pre-climb option offered (taken or not). */
  offered?: string[]
}

/** A user who follows every recommendation (and the pre-climb option when offered, unless skipOptions). */
function simulate(profile: UserProfile, weeks: number, skipOptions = false): Day[] {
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
      if (r.option) day.offered = r.option.notes
      if (r.option && !skipOptions) {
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

function check(days: Day[], fingerEveryWeek = true, label = '') {
  const out: string[] = []
  for (let w = 0; w < days.length / 7; w++)
    out.push(days.slice(w * 7, w * 7 + 7).map((d) => `${'DLMMJVS'[d.dow]}:${d.focus}${d.climb ? `(${d.climb})` : ''}${d.preClimb ? '+pre' : ''}${d.fingerMax ? '*' : ''}`).join(' '))
  if (process.env.SIM_PRINT) console.log(out.join('\n'))
  if (process.env.SIM_FILE) appendFileSync(process.env.SIM_FILE, `== ${label}\n${out.join('\n')}\n\n`)
  for (let w = 0; w < days.length / 7; w++) {
    const week = days.slice(w * 7, w * 7 + 7)
    const deload = week.some((d) => d.deload)
    if (!deload && fingerEveryWeek) expect(week.some((d) => d.fingerMax || d.preClimb), `week ${w + 1}: ${out[w]}`).toBe(true)
    // At least one rest or mobility day in every calendar week.
    expect(week.some((d) => d.focus === 'rest' || d.focus === 'activeRecovery'), `week ${w + 1} without rest: ${out[w]}`).toBe(true)
  }
  // Never 7 active days in a row.
  let streak = 0
  for (const d of days) {
    streak = d.focus === 'rest' || d.focus === 'activeRecovery' ? 0 : streak + 1
    expect(streak, `${d.key}: 7 active days in a row`).toBeLessThan(7)
  }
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
  check(days, true, 'fixed Tue + Sat')
  expect(days.filter((d) => d.focus === 'climbing').length).toBe(24)
})

it('auto climbing days, 12 weeks: finger strength every week too', () => {
  const days = simulate(withScale({}), 12)
  check(days, true, 'auto 2')
  const climbs = days.filter((d) => d.focus === 'climbing').length
  // Target is 2 a week on a rolling 7-day window; with a fixed 18:00 clock a climb from the
  // same weekday still counts a week later, so a few weeks end with only one climb.
  expect(climbs).toBeGreaterThanOrEqual(18)
})

it.each([
  ['Mon + Wed + Fri', [1, 3, 5]],
  ['Tue + Thu + Sat', [2, 4, 6]],
  ['Mon + Thu + Sat', [1, 4, 6]],
])('3 climbing days (%s), 12 weeks: finger strength every week, never heavy the day before', (_, climbDays) => {
  const days = simulate(withScale({ climbDays, weeklyClimbing: 3 }), 12)
  check(days, true, `fixed ${climbDays.join(',')}`)
  expect(days.filter((d) => d.focus === 'climbing').length).toBe(36)
})

it('auto climbing days at 3 a week, 12 weeks', () => {
  const days = simulate(withScale({ weeklyClimbing: 3 }), 12)
  check(days, true, 'auto 3')
  expect(days.filter((d) => d.focus === 'climbing').length).toBeGreaterThanOrEqual(32)
})

/** Finger strength sessions (max hangs or pre-climb) in every 14-day window. */
function fingerEvery2Weeks(days: Day[]) {
  for (let i = 0; i + 14 <= days.length; i++) {
    const win = days.slice(i, i + 14)
    if (win.some((d) => d.deload)) continue
    expect(win.some((d) => d.fingerMax || d.preClimb), `no finger strength from ${win[0].key}`).toBe(true)
  }
}

it.each([
  ['Tue + Sat', [2, 6], 2],
  ['Mon + Wed + Fri', [1, 3, 5], 3],
  ['Tue + Thu + Sat', [2, 4, 6], 3],
  ['Mon + Thu + Sat', [1, 4, 6], 3],
  ['auto 2', undefined, 2],
  ['auto 3', undefined, 3],
])('user who never takes the pre-climb option (%s): finger strength at least every 2 weeks', (_, climbDays, weeklyClimbing) => {
  const days = simulate(withScale({ climbDays, weeklyClimbing }), 12, true)
  check(days, false, `no option ${_}`)
  if (climbDays && climbDays.length >= 3) {
    // No free slot for a separate finger session: the pre-climb option is offered every week
    // and says it is the weekly finger dose.
    for (let w = 0; w < 12; w++) {
      const week = days.slice(w * 7, w * 7 + 7)
      if (week.some((d) => d.deload)) continue
      expect(week.some((d) => d.offered?.[0]?.includes('ta dose de force doigts')), `week ${w + 1}`).toBe(true)
    }
  } else fingerEvery2Weeks(days)
})
