import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISE_BY_ID, EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet } from '../domain/types'
import { fmtDumbbell } from '../lib/format'
import { dumbbellLoads, dumbbellSide } from './plates'
import { suggest } from './progression'

const P = [10, 5, 2, 2, 2]
const NOW = new Date('2026-12-17T18:00:00')
const ex = EXERCISE_BY_ID['wrist-extension']

const run = (last?: { load?: number; reps: number; feel?: 'easy' | 'ok' | 'hard' }, bar: number | undefined = 2) => {
  const sessions: ActivitySession[] = last ? [{ id: 1, date: new Date(NOW.getTime() - 2 * 86400000).toISOString(), type: 'training', focus: 'complementary', durationMin: 30, rpe: 5, pain: [] }] : []
  const sets: ExerciseSet[] = last ? [1, 2].map((n) => ({ sessionId: 1, exerciseId: ex.id, setNumber: n, reps: last.reps, loadKg: last.load, plannedSets: 2, feel: last.feel ?? 'ok' })) : []
  return suggest(ex, { now: NOW, sessions, sets, wellness: [], planned: [], rules: DEFAULT_RULES, exercises: EXERCISES, profile: { ...DEFAULT_PROFILE, plates: P, dumbbellBarKg: bar } })
}

describe('dumbbell (wrist extensions)', () => {
  it('builds loads from the bar and plate pairs only', () => {
    expect(dumbbellLoads(2, P)).toEqual([2, 6])
    expect(dumbbellLoads(2, [2, 2, 2, 2, 1, 1])).toEqual([2, 4, 6, 8, 10, 12])
    expect(dumbbellLoads(undefined, P)).toEqual([])
    expect(dumbbellSide(6, 2, P)).toEqual([2])
    expect(fmtDumbbell(6, 2, P)).toBe('6 kg (barre + 2 kg de chaque côté)')
    expect(fmtDumbbell(2, 2, P)).toBe('2 kg (barre seule)')
  })
  it('starts with the empty bar', () => {
    expect(run()).toMatchObject({ loadKg: 2, target: ex.targetMin })
  })
  it('big jump (2 -> 6 kg): reps go past 15 up to 25 first', () => {
    const s = run({ load: 2, reps: 15 })
    expect(s).toMatchObject({ loadKg: 2, target: 16 })
    expect(s.note).toMatch(/6 kg/)
    expect(run({ load: 2, reps: 25 })).toMatchObject({ loadKg: 6, target: 10 })
  })
  it('top load: stays and says how to progress', () => {
    const s = run({ load: 6, reps: 15 })
    expect(s.loadKg).toBe(6)
    expect(s.note).toMatch(/max/)
  })
  it('too hard: back to the bottom of the range', () => {
    expect(run({ load: 6, reps: 9, feel: 'hard' })).toMatchObject({ loadKg: 6, target: ex.targetMin })
  })
  it('without a bar weight: reps only, as before', () => {
    expect(run({ reps: 13 }, 0).loadKg).toBeUndefined()
  })
})

import { generatePlan } from './generator'
import { computeRecovery } from './recovery'
import { describeStep } from '../lib/format'
import type { Focus } from '../domain/types'

describe('dumbbell in generated plans', () => {
  it('every wrist extension step carries a buildable dumbbell load', () => {
    const profile = { ...DEFAULT_PROFILE, maxPullups: 12, plates: P, dumbbellBarKg: 2, equipment: [...new Set([...DEFAULT_PROFILE.equipment, 'weights' as const])].filter((e) => e !== 'band') }
    const input = { now: NOW, sessions: [], sets: [], wellness: [], planned: [], rules: DEFAULT_RULES, exercises: EXERCISES, profile }
    const found: string[] = []
    for (const f of ['maxStrength', 'power', 'complementary', 'activeRecovery'] as Focus[]) {
      const plan = generatePlan(f, input, computeRecovery(input)).plan
      for (const s of plan?.steps ?? []) {
        if (s.kind !== 'work' || s.exerciseId !== 'wrist-extension') continue
        expect([2, 6]).toContain(s.loadKg)
        found.push(`${f}: ${describeStep(s, 70, P, 2).target}`)
      }
    }
    console.log(found.join('\n'))
    expect(found.length).toBeGreaterThan(0)
    expect(found[0]).toMatch(/2 kg \(barre seule\)/)
  })
})
