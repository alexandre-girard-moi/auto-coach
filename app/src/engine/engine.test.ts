import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES, EXERCISE_BY_ID } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, WellnessEntry } from '../domain/types'
import type { EngineInput } from './context'
import { competes } from './generator'
import { suggest } from './progression'
import { recommend } from './recommend'
import { computeRecovery, recoveryMap } from './recovery'

const NOW = new Date('2026-12-07T18:00:00')
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString()

function input(over: Partial<EngineInput> = {}): EngineInput {
  return {
    now: NOW,
    sessions: [],
    sets: [],
    wellness: [],
    planned: [],
    profile: DEFAULT_PROFILE,
    rules: DEFAULT_RULES,
    exercises: EXERCISES,
    ...over,
  }
}

const hardClimb = (id: number, h: number): ActivitySession => ({
  id,
  date: ago(h),
  type: 'climbing',
  durationMin: 120,
  rpe: 8,
  pain: [],
  climbing: { sessionType: 'force', fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true },
})

describe('recommendation engine', () => {
  it('fresh user gets a max strength session that fits the time budget', () => {
    const r = recommend(input())
    expect(r.focus).toBe('maxStrength')
    expect(r.plan).toBeDefined()
    expect(r.plan!.estimatedMin).toBeLessThanOrEqual(DEFAULT_PROFILE.sessionMaxMin + 2)
    const ids = r.plan!.steps.filter((s) => s.kind === 'work').map((s) => (s.kind === 'work' ? s.exerciseId : ''))
    expect(ids).toContain('weighted-pullup')
    // rest periods are filled
    expect(r.plan!.steps.some((s) => s.kind === 'work' && s.filler)).toBe(true)
  })

  it('never fills pull-up rests with grip exercises', () => {
    const main = EXERCISE_BY_ID['weighted-pullup']
    for (const id of ['hanging-knee-raise', 'grip-ring', 'scap-pullup', 'light-nohang']) {
      expect(competes(main, EXERCISE_BY_ID[id])).toBe(true)
    }
    expect(competes(main, EXERCISE_BY_ID['pushup'])).toBe(false)
    expect(competes(main, EXERCISE_BY_ID['hollow-body'])).toBe(false)
  })

  it('no hard finger work the day after hard bouldering', () => {
    const r = recommend(input({ sessions: [hardClimb(1, 16)] }))
    expect(['complementary', 'activeRecovery', 'rest']).toContain(r.focus)
    const rec = recoveryMap(computeRecovery(input({ sessions: [hardClimb(1, 16)] })))
    expect(rec.fingers.status).not.toBe('available')
    const forced = recommend(input({ sessions: [hardClimb(1, 16)] }), 'maxStrength')
    const ids = forced.plan?.steps.map((s) => (s.kind === 'work' ? s.exerciseId : '')) ?? []
    expect(ids).not.toContain('max-nohang')
  })

  it('fingers are available ~2 days after hard bouldering', () => {
    const rec = recoveryMap(computeRecovery(input({ sessions: [hardClimb(1, 52)] })))
    expect(rec.fingers.status).toBe('available')
  })

  it('planned climb today wins', () => {
    const r = recommend(input({ planned: [{ date: '2026-12-07' }] }))
    expect(r.focus).toBe('climbing')
  })

  it('finger pain blocks every finger exercise and warns', () => {
    const w: WellnessEntry = { date: ago(30), pain: [{ structure: 'fingers', level: 2 }] }
    const r = recommend(input({ wellness: [w] }))
    expect(r.warnings.join(' ')).toMatch(/Douleur/)
    const ids = r.plan?.steps.map((s) => (s.kind === 'work' ? s.exerciseId : '')) ?? []
    expect(ids).not.toContain('max-nohang')
    expect(ids).not.toContain('light-nohang')
    expect(ids).not.toContain('weighted-pullup') // hanging on a bar loads the fingers
    // resolved pain clears the alert
    const ok: WellnessEntry = { date: ago(1), pain: [], painResolved: ['fingers'] }
    const rec = recoveryMap(computeRecovery(input({ wellness: [w, ok] })))
    expect(rec.fingers.status).not.toBe('pain')
  })

  it('weighted pull-up double progression', () => {
    const s: ActivitySession = { id: 5, date: ago(72), type: 'training', durationMin: 25, rpe: 8, pain: [], focus: 'maxStrength' }
    const sets: ExerciseSet[] = [1, 2, 3, 4].map((n) => ({ sessionId: 5, exerciseId: 'weighted-pullup', setNumber: n, reps: 5, loadKg: 10, rir: 1 }))
    const sug = suggest(EXERCISE_BY_ID['weighted-pullup'], input({ sessions: [s], sets }))
    expect(sug.loadKg).toBe(12.5)
    expect(sug.target).toBe(3)
    const fail = sets.map((x, i) => ({ ...x, reps: i === 3 ? 2 : 4 }))
    const sug2 = suggest(EXERCISE_BY_ID['weighted-pullup'], input({ sessions: [s], sets: fail }))
    expect(sug2.loadKg).toBe(10)
  })

  it('does not recommend heavy work the day before a planned climb', () => {
    const r = recommend(input({ planned: [{ date: '2026-12-08' }] }))
    expect(r.focus).not.toBe('maxStrength')
    expect(r.focus).not.toBe('power')
  })

  it('light no-hang does not block weighted pull-ups', () => {
    const s: ActivitySession = { id: 9, date: ago(1), type: 'fingersLight', durationMin: 10, rpe: 3, pain: [], focus: 'lightFingers' }
    const sets: ExerciseSet[] = ['4 doigts', '3 doigts'].map((v, i) => ({ sessionId: 9, exerciseId: 'light-nohang', setNumber: i + 1, reps: 6, durationSec: 10, variant: v }))
    const r = recommend(input({ sessions: [s], sets }), 'maxStrength')
    const ids = r.plan?.steps.map((x) => (x.kind === 'work' ? x.exerciseId : '')) ?? []
    expect(ids).toContain('weighted-pullup')
  })

  it('light fingers respect the minimum spacing', () => {
    const s: ActivitySession = { id: 9, date: ago(3), type: 'fingersLight', durationMin: 10, rpe: 3, pain: [], focus: 'lightFingers' }
    const r = recommend(input({ sessions: [s] }), 'lightFingers')
    expect(r.warnings.join(' ')).toMatch(/pas le choix recommandé/)
  })
})

describe('deload', () => {
  it('cuts volume every 5th week', () => {
    const sessions: ActivitySession[] = [{ id: 1, date: ago(24 * 7 * 4 + 24), type: 'training', durationMin: 25, rpe: 8, pain: [], focus: 'maxStrength' },
      { id: 2, date: ago(24 * 14), type: 'training', durationMin: 25, rpe: 8, pain: [], focus: 'maxStrength' },
      { id: 3, date: ago(24 * 7), type: 'training', durationMin: 25, rpe: 8, pain: [], focus: 'maxStrength' }]
    const r = recommend(input({ sessions }), 'maxStrength')
    const pullSets = r.plan!.steps.filter((s) => s.kind === 'work' && s.exerciseId === 'weighted-pullup' && s.setNumber > 0).length
    expect(pullSets).toBe(2)
    expect(r.explanation.join(' ')).toMatch(/décharge/)
  })
})

describe('catalogue', () => {
  it('every exercise has a how-to', async () => {
    const { HOWTO } = await import('../data/howto')
    for (const e of EXERCISES) expect(HOWTO[e.id], e.id).toBeDefined()
  })
})

describe('feel-based progression', () => {
  const s: ActivitySession = { id: 7, date: ago(48), type: 'training', durationMin: 18, rpe: 6, pain: [], focus: 'complementary' }
  const mk = (exerciseId: string, v: Partial<ExerciseSet>) => [1, 2, 3].map((n) => ({ sessionId: 7, exerciseId, setNumber: n, ...v }))
  it('too hard at the bottom of the range drops one level', () => {
    const sets = mk('hollow-body', { durationSec: 20, feel: 'hard' })
    const sug = suggest(EXERCISE_BY_ID['hollow-body'], input({ sessions: [s], sets }))
    expect(sug.level).toBe(2) // from "complet" (3) to "jambes tendues, bras le long du corps"
  })
  it('too easy jumps faster then moves to the next level', () => {
    const sets = mk('pushup', { reps: 10, feel: 'easy', level: 1 })
    const sug = suggest(EXERCISE_BY_ID['pushup'], input({ sessions: [s], sets }))
    expect(sug.target).toBe(13)
    const top = mk('pushup', { reps: 14, feel: 'easy', level: 1 })
    expect(suggest(EXERCISE_BY_ID['pushup'], input({ sessions: [s], sets: top })).level).toBe(2)
  })
  it('ok keeps the slow progression', () => {
    const sets = mk('dead-bug', { reps: 8, feel: 'ok', level: 1 })
    const sug = suggest(EXERCISE_BY_ID['dead-bug'], input({ sessions: [s], sets }))
    expect(sug.target).toBe(9)
    expect(sug.level).toBe(1)
  })
})

describe('equipment', () => {
  it('hanging Penta replaces the pull-up bar for pull-ups, not for archer', () => {
    const profile = { ...DEFAULT_PROFILE, equipment: DEFAULT_PROFILE.equipment.filter((e) => e !== 'pullupBar') }
    const r = recommend(input({ profile }), 'maxStrength')
    const steps = r.plan!.steps.filter((s) => s.kind === 'work' && s.exerciseId === 'weighted-pullup' && s.setNumber > 0)
    expect(steps.length).toBeGreaterThan(0)
    expect(steps[0].kind === 'work' && steps[0].note).toMatch(/Penta/)
    const none = recommend(input({ profile: { ...profile, equipment: profile.equipment.filter((e) => e !== 'pentaHang') } }), 'maxStrength')
    const ids = none.plan?.steps.map((s) => (s.kind === 'work' ? s.exerciseId : '')) ?? []
    expect(ids).not.toContain('weighted-pullup')
  })
})
