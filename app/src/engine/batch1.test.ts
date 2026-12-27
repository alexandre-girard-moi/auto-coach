import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES, EXERCISE_BY_ID } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, Feel } from '../domain/types'
import { buildClimbSession } from '../lib/climbLog'
import { chooseClimbType } from './climbing'
import type { EngineInput } from './context'
import { fingerMaxBlocker } from './fingers'
import { fingerReference, suggest } from './progression'
import { recommend } from './recommend'
import { computeRecovery, recoveryMap } from './recovery'

const NOW = new Date('2026-12-08T18:00:00') // Tuesday
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString()
const withScale = { ...DEFAULT_PROFILE, equipment: [...DEFAULT_PROFILE.equipment, 'scale' as const] }
const input = (over: Partial<EngineInput> = {}): EngineInput => ({
  now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile: withScale, rules: DEFAULT_RULES, exercises: EXERCISES, ...over,
})
const limitClimb = (id: number, h: number): ActivitySession => ({
  id, date: ago(h), type: 'climbing', focus: 'climbing', durationMin: 120, rpe: 8, pain: [],
  climbing: { sessionType: 'force', plan: 'limit', fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true },
})

describe('finger readiness for max work', () => {
  it('max hangs are possible 48 h after a 2 h limit session (residual ~0.24), not 30 h after', () => {
    const at = (h: number) => {
      const inp = input({ sessions: [limitClimb(1, h)] })
      return fingerMaxBlocker(inp, recoveryMap(computeRecovery(inp)))
    }
    expect(at(48)).toBeNull()
    expect(at(30)).not.toBeNull()
  })

  it('the finger test follows the max-hang readiness rule (a Tue + Sat schedule leaves Thursday for it)', () => {
    const soon = input({ sessions: [limitClimb(1, 30)] })
    expect(fingerMaxBlocker(soon, recoveryMap(computeRecovery(soon)), 'finger-test')).not.toBeNull()
    const thursday = input({ sessions: [limitClimb(1, 47)] })
    const rec = recoveryMap(computeRecovery(thursday))
    expect(fingerMaxBlocker(thursday, rec, 'finger-test')).toBe(fingerMaxBlocker(thursday, rec, 'max-nohang'))
  })

  it('caps intense finger exposures at 4 in 7 days', () => {
    const inp = input({ sessions: [limitClimb(1, 60), limitClimb(2, 110), limitClimb(3, 140), limitClimb(4, 160)] })
    expect(fingerMaxBlocker(inp, recoveryMap(computeRecovery(inp)))).toMatch(/4 séances/)
  })

  it('usual climbing days count as planned: no heavy session the day before', () => {
    // Tuesday; climbing day on Wednesday
    const r = recommend(input({ profile: { ...withScale, climbDays: [3] } }))
    expect(r.focus).not.toBe('maxStrength')
    expect(r.focus).not.toBe('climbing') // and no auto climbing proposal
  })

  it('no max strength two days in a row', () => {
    const s: ActivitySession = { id: 1, date: ago(24), type: 'training', focus: 'maxStrength', durationMin: 40, rpe: 8, pain: [] }
    const r = recommend(input({ sessions: [s] }), undefined, { noClimbToday: true })
    expect(r.focus).not.toBe('maxStrength')
  })
})

describe('pre-climb block', () => {
  it('does not turn the limit climbing session into technique', () => {
    const pre: ActivitySession = { id: 9, date: ago(0.2), type: 'training', focus: 'maxStrength', preClimb: true, durationMin: 12, rpe: 8, pain: [] }
    const sets: ExerciseSet[] = [1, 2, 3].map((n) => ({ sessionId: 9, exerciseId: 'max-nohang', setNumber: n, durationSec: 10, variant: '4 doigts semi-arqué' }))
    const inp = input({ sessions: [pre], sets, planned: [{ date: '2026-12-08' }] })
    expect(chooseClimbType(inp, computeRecovery(inp)).type).toBe('limit')
    const r = recommend(inp)
    expect(r.focus).toBe('climbing')
    expect(r.climb?.type).toBe('limit')
    expect(r.option).toBeUndefined() // already done today
  })

  it('is offered on limit days and tagged as pre-climb', () => {
    const r = recommend(input({ planned: [{ date: '2026-12-08' }], profile: { ...withScale, mainGoal: 'maxStrength' } }))
    expect(r.climb?.type).toBe('limit')
    expect(r.option?.kind).toBe('preClimb')
  })
})

describe('max hang progression from what was really held', () => {
  const ex = EXERCISE_BY_ID['max-nohang']
  const V = '4 doigts semi-arqué'
  const session = (id: number, days: number, load: number, held: number[], feel: Feel = 'ok'): [ActivitySession, ExerciseSet[]] => [
    { id, date: ago(days * 24), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [] },
    held.map((d, i) => ({ sessionId: id, exerciseId: 'max-nohang', setNumber: i + 1, durationSec: d, loadKg: load, variant: V, plannedSets: held.length, feel })),
  ]
  const run = (...xs: [ActivitySession, ExerciseSet[]][]) =>
    suggest(ex, input({ sessions: xs.map((x) => x[0]), sets: xs.flatMap((x) => x[1]) })).loadByVariant?.[V]
  const full = [10, 10, 10, 10, 10]

  it('+3 % after two clean sessions at the same load', () => {
    expect(run(session(1, 4, 30, full), session(2, 8, 30, full))).toBe(31)
  })
  it('holds after one clean session only', () => {
    expect(run(session(1, 4, 30, full), session(2, 8, 28, [10, 10, 7]))).toBe(30)
  })
  it('holds when a hang was let go early', () => {
    expect(run(session(1, 4, 30, [10, 10, 7, 10, 10]), session(2, 8, 30, full))).toBe(30)
  })
  it('−5 % after two failed sessions', () => {
    expect(run(session(1, 4, 30, [10, 6, 10, 10, 10]), session(2, 8, 30, full, 'hard'))).toBe(28.5)
  })
  it('+5 % once when easy', () => {
    expect(run(session(1, 4, 30, full, 'easy'), session(2, 8, 30, [10, 10, 9]))).toBe(31.5)
  })
  it('never more than +5 % over 3 weeks without a new test', () => {
    expect(run(session(1, 4, 31, full, 'easy'), session(2, 8, 30, full))).toBe(31.5)
  })
  it('only clean sessions raise the finger reference', () => {
    const xs = [session(1, 4, 40, [10, 5, 4])]
    expect(fingerReference(input({ sessions: xs.map((x) => x[0]), sets: xs.flatMap((x) => x[1]) }))).toBeUndefined()
  })
})

describe('weighted pull-up reps in reserve', () => {
  const ex = EXERCISE_BY_ID['weighted-pullup']
  const s = (id: number, h: number): ActivitySession => ({ id, date: ago(h), type: 'training', focus: 'maxStrength', durationMin: 25, rpe: 8, pain: [] })
  const sets = (id: number, load: number, rir?: number): ExerciseSet[] =>
    [1, 2, 3, 4].map((n) => ({ sessionId: id, exerciseId: 'weighted-pullup', setNumber: n, reps: 5, loadKg: load, rir }))

  it('holds the load when no reps in reserve were entered', () => {
    const sug = suggest(ex, input({ sessions: [s(1, 72)], sets: sets(1, 10) }))
    expect(sug.loadKg).toBe(10)
    expect(sug.note).toMatch(/reps en réserve/)
  })
  it('never more than +2.5 kg in 7 days', () => {
    const sug = suggest(ex, input({ sessions: [s(1, 72), s(2, 150)], sets: [...sets(1, 12.5, 2), ...sets(2, 10, 2)] }))
    expect(sug.loadKg).toBe(12.5)
  })
})

describe('editing a climbing session', () => {
  it('keeps the logged boulders, plan, title and scale', () => {
    const existing: ActivitySession = {
      id: 3, date: ago(30), type: 'climbing', focus: 'climbing', title: 'Bloc guidé', durationMin: 100, rpe: 8, pain: [],
      climbing: { sessionType: 'force', plan: 'limit', scale: 'climbup', gradeMax: 'blanc', attempts: 12, sends: 4, fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true,
        blocs: [{ level: 'blanc', attempts: 3, sent: true }] },
    }
    const out = buildClimbSession(
      { date: existing.date, durationMin: 110, type: 'force', rpe: 7, fatigueAfter: 3, pain: [], scale: 'font', gradeMax: '6A', attempts: 0, sends: 0, fingerFeel: 2, forearmFatigue: 3 },
      existing,
    )
    expect(out.id).toBe(3)
    expect(out.title).toBe('Bloc guidé')
    expect(out.durationMin).toBe(110)
    expect(out.climbing?.blocs?.length).toBe(1)
    expect(out.climbing?.plan).toBe('limit')
    expect(out.climbing?.scale).toBe('climbup')
    expect(out.climbing?.gradeMax).toBe('blanc')
    // Grade, attempts and sends follow the boulders.
    expect(out.climbing?.sends).toBe(1)
    expect(out.climbing?.attempts).toBe(3)
  })
})
