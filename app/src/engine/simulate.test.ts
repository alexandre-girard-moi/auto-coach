import { appendFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, PlannedClimb } from '../domain/types'
import { dayKey } from './context'
import { recommend } from './recommend'
import { PLAN_TO_SESSION_TYPE } from './climbing'

// Simulate a user who follows every recommendation, climbing Tue + Sat (planned the day before).
it('6-week simulation stays balanced and safe', () => {
  const foci: string[] = []
  const sessions: ActivitySession[] = []
  const sets: ExerciseSet[] = []
  const planned: PlannedClimb[] = []
  let id = 1
  const start = new Date('2026-11-02T18:00:00') // Monday
  const out: string[] = []
  for (let d = 0; d < 42; d++) {
    const now = new Date(start.getTime() + d * 86400000)
    const dow = now.getDay()
    const tomorrow = new Date(now.getTime() + 86400000)
    if ([2, 6].includes(tomorrow.getDay())) planned.push({ date: dayKey(tomorrow) })
    if ([2, 6].includes(dow) && !planned.some((p) => p.date === dayKey(now))) planned.push({ date: dayKey(now) })
    const r = recommend({ now, sessions, sets, wellness: [], planned, profile: { ...DEFAULT_PROFILE, climbScheduling: 'manual' }, rules: DEFAULT_RULES, exercises: EXERCISES })
    let line = `${dayKey(now)} ${['D','L','M','M','J','V','S'][dow]} ${r.focus.padEnd(15)}`
    if (r.focus === 'climbing') {
      sessions.push({ id: id++, date: now.toISOString(), type: 'climbing', durationMin: 120, rpe: 8, pain: [], climbing: { sessionType: 'force', fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true } })
    } else if (r.plan) {
      const sid = id++
      sessions.push({ id: sid, date: now.toISOString(), type: r.focus === 'lightFingers' ? 'fingersLight' : 'training', focus: r.focus, durationMin: r.plan.estimatedMin, rpe: r.focus === 'lightFingers' || r.focus === 'activeRecovery' ? 3 : 8, pain: [] })
      for (const s of r.plan.steps) if (s.kind === 'work' && s.setNumber > 0)
        sets.push({ sessionId: sid, exerciseId: s.exerciseId, setNumber: s.setNumber, reps: s.mode === 'reps' ? 5 : s.repeats, durationSec: s.mode === 'time' ? s.target : undefined, loadKg: s.loadKg, variant: s.variant, plannedSets: s.totalSets })
      const main = r.plan.blocks.filter((b) => !['warmup-general', 'scap-pullup'].includes(b.main)).map((b) => b.main).join('+')
      const pull = r.plan.steps.find((s) => s.kind === 'work' && s.exerciseId === 'weighted-pullup' && s.setNumber === 1)
      line += ` ${r.plan.estimatedMin}min ${main}${pull && pull.kind === 'work' ? ` @${pull.loadKg}kg x${pull.target}` : ''}`
    }
    out.push(line)
    foci.push(r.focus)
  }
  if (process.env.SIM_PRINT) console.log(out.join('\n'))
  // Never heavy work the day before a climb, never two heavy pulling days in a row.
  foci.forEach((f, i) => {
    if (foci[i + 1] === 'climbing') expect(['maxStrength', 'power']).not.toContain(f)
    if (['maxStrength', 'power'].includes(f)) expect(['maxStrength', 'power']).not.toContain(foci[i + 1])
  })
  const count = (f: string) => foci.filter((x) => x === f).length
  expect(count('climbing')).toBe(12)
  // Thursday is the only heavy slot here and this user skips the pre-climb finger block: finger
  // strength (max hangs) keeps that slot every week rather than power (weekly finger target).
  expect(count('maxStrength') + count('power')).toBeGreaterThanOrEqual(5)
  expect(count('maxStrength')).toBeGreaterThanOrEqual(4)
  expect(count('rest')).toBeGreaterThanOrEqual(6)
  expect(count('lightFingers')).toBeLessThanOrEqual(6 * DEFAULT_PROFILE.lightFingersPerWeek)
})

// Same user, but letting the coach pick climbing days (nothing planned).
it('auto climbing days: about 2 climbs a week, never right after heavy work', () => {
  const foci: string[] = []
  const sessions: ActivitySession[] = []
  const sets: ExerciseSet[] = []
  let id = 1
  const start = new Date('2026-11-02T18:00:00')
  const out: string[] = []
  const types: string[] = []
  for (let d = 0; d < 42; d++) {
    const now = new Date(start.getTime() + d * 86400000)
    const r = recommend({ now, sessions, sets, wellness: [], planned: [], profile: DEFAULT_PROFILE, rules: DEFAULT_RULES, exercises: EXERCISES })
    out.push(`${dayKey(now)} ${['D', 'L', 'M', 'M', 'J', 'V', 'S'][now.getDay()]} ${r.focus} ${r.climb?.type ?? ''}`)
    if (r.focus === 'climbing') {
      const t = r.climb!.type
      types.push(t)
      sessions.push({ id: id++, date: now.toISOString(), type: 'climbing', durationMin: 110, rpe: t === 'limit' ? 8 : t === 'volume' ? 6 : 4, pain: [], climbing: { sessionType: PLAN_TO_SESSION_TYPE[t], plan: t, fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true } })
    } else if (r.plan) {
      const sid = id++
      sessions.push({ id: sid, date: now.toISOString(), type: r.focus === 'lightFingers' ? 'fingersLight' : 'training', focus: r.focus, durationMin: r.plan.estimatedMin, rpe: r.focus === 'lightFingers' || r.focus === 'activeRecovery' ? 3 : 8, pain: [], deload: r.plan.deload })
      for (const s of r.plan.steps) if (s.kind === 'work' && s.setNumber > 0)
        sets.push({ sessionId: sid, exerciseId: s.exerciseId, setNumber: s.setNumber, reps: s.mode === 'reps' ? 5 : s.repeats, durationSec: s.mode === 'time' ? s.target : undefined, loadKg: s.loadKg, variant: s.variant, plannedSets: s.totalSets })
    }
    foci.push(r.focus)
  }
  if (process.env.SIM_PRINT) console.log(out.join('\n'))
  if (process.env.SIM_FILE) appendFileSync(process.env.SIM_FILE, out.join('\n') + '\n')
  const count = (f: string) => foci.filter((x) => x === f).length
  expect(count('climbing')).toBeGreaterThanOrEqual(10)
  expect(count('climbing')).toBeLessThanOrEqual(14)
  // One heavy day a week at least: with 2 climbs, the rest-day rule (5 active days out of 6) leaves one heavy slot.
  expect(count('maxStrength') + count('power')).toBeGreaterThanOrEqual(6)
  // Two hard sessions a week: limit, then mixed (limit attempts + volume) a few days later.
  expect(types.filter((t) => t === 'limit').length).toBeGreaterThanOrEqual(4)
  expect(types.filter((t) => t === 'limit' || t === 'mixed').length).toBeGreaterThanOrEqual(9)
  foci.forEach((f, i) => {
    if (f === 'climbing') expect(['maxStrength', 'power']).not.toContain(foci[i - 1])
    if (f === 'climbing') expect(foci[i - 1]).not.toBe('climbing')
  })
})
