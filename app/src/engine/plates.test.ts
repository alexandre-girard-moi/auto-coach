import { describe, expect, it } from 'vitest'
import { achievableLoads, nextAbove, parsePlates, plateCombo, snapDown } from './plates'

const P = [10, 5, 2, 2, 2]

describe('plates', () => {
  it('parses the usual ways of writing plates', () => {
    expect(parsePlates('10, 5, 3x2')).toEqual([10, 5, 2, 2, 2])
    expect(parsePlates('10 5 2 2 2')).toEqual([10, 5, 2, 2, 2])
    expect(parsePlates('2,5 ; 1,25')).toEqual([2.5, 1.25])
  })
  it('lists achievable loads', () => {
    expect(achievableLoads(P)).toEqual([0, 2, 4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 17, 19, 21])
  })
  it('snaps down and steps up', () => {
    expect(snapDown(12.5, P)).toBe(12)
    expect(snapDown(8, P)).toBe(7)
    expect(snapDown(30, P)).toBe(21)
    expect(snapDown(12.5, undefined)).toBe(12.5)
    expect(nextAbove(12, P)).toBe(14)
    expect(nextAbove(21, P)).toBeUndefined()
  })
  it('gives the fewest plates', () => {
    expect(plateCombo(12, P)).toEqual([10, 2])
    expect(plateCombo(9, P)).toEqual([5, 2, 2])
    expect(plateCombo(13, P)).toBeUndefined()
  })
})

import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISE_BY_ID, EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet } from '../domain/types'
import { suggest } from './progression'

describe('weighted pull-ups with plates', () => {
  const NOW = new Date('2026-12-13T18:00:00')
  const run = (load: number, plates?: number[], daysAgo = 3) => {
    const sessions: ActivitySession[] = [{ id: 1, date: new Date(NOW.getTime() - daysAgo * 86400000).toISOString(), type: 'training', focus: 'maxStrength', durationMin: 40, rpe: 8, pain: [] }]
    const sets: ExerciseSet[] = [1, 2, 3].map((n) => ({ sessionId: 1, exerciseId: 'weighted-pullup', setNumber: n, reps: 6, loadKg: load, rir: 2, plannedSets: 3, feel: 'ok' }))
    // Older session at the same load so the 7-day cap is not the limit.
    sessions.push({ id: 2, date: new Date(NOW.getTime() - 10 * 86400000).toISOString(), type: 'training', focus: 'maxStrength', durationMin: 40, rpe: 8, pain: [] })
    return suggest(EXERCISE_BY_ID['weighted-pullup'], {
      now: NOW, sessions, sets, wellness: [], planned: [], rules: DEFAULT_RULES, exercises: EXERCISES,
      profile: { ...DEFAULT_PROFILE, plates },
    })
  }
  it('steps to the next real load instead of an impossible one', () => {
    expect(run(12, P).loadKg).toBe(14)
    expect(run(10, P).loadKg).toBe(12)
    expect(run(12).loadKg).toBe(14.5)
  })
  it('says so at the top of the plates', () => {
    const s = run(21, P)
    expect(s.loadKg).toBe(21)
    expect(s.note).toMatch(/maximum de tes disques/)
  })
})
