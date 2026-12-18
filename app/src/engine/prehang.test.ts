import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, UserProfile } from '../domain/types'
import type { EngineInput } from './context'
import { preClimbOption, recommend } from './recommend'
import { suggest } from './progression'

const NOW = new Date('2026-12-08T18:00:00') // Tuesday
const profile: UserProfile = { ...DEFAULT_PROFILE, equipment: [...DEFAULT_PROFILE.equipment, 'scale'], climbDays: [2, 6] }
const input = (p: Partial<EngineInput> = {}): EngineInput => ({ now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile, rules: DEFAULT_RULES, exercises: EXERCISES, ...p })

describe('pre-climb option shared by Today and the guided climb', () => {
  it('is the same plan Today offers on a limit day', () => {
    const r = recommend(input())
    expect(r.climb?.type).toBe('limit')
    expect(r.option?.kind).toBe('preClimb')
    expect(preClimbOption(input())?.title).toBe(r.option?.title)
  })
  it('is not offered again once done today', () => {
    const done: ActivitySession = { id: 1, date: new Date(NOW.getTime() - 3600000).toISOString(), type: 'training', focus: 'maxStrength', durationMin: 12, rpe: 8, pain: [], preClimb: true }
    expect(preClimbOption(input({ sessions: [done] }))).toBeUndefined()
  })
  it('needs neither Penta nor scale: gym fingerboard hangs set by edge size', () => {
    const o = preClimbOption(input({ profile: { ...profile, equipment: ['pullupBar'] } }))
    const work = o!.steps.filter((s) => s.kind === 'work')
    expect(work.every((s) => s.kind === 'work' && s.exerciseId === 'gym-hang' && s.loadKg == null)).toBe(true)
    expect(work.filter((s) => s.kind === 'work' && s.setNumber > 0).map((s) => s.kind === 'work' && s.levelLabel)).toEqual(['Réglette 20 mm', 'Réglette 20 mm', 'Réglette 20 mm'])
    expect(o!.estimatedMin).toBeLessThanOrEqual(10)
  })
  it('is not offered for minors or without the max-strength goal', () => {
    expect(preClimbOption(input({ profile: { ...profile, mainGoal: 'general' } }))).toBeUndefined()
    expect(preClimbOption(input({ profile: { ...profile, under18: true } }))).toBeUndefined()
  })
  it('is not offered with finger pain', () => {
    expect(preClimbOption(input({ wellness: [{ date: new Date(NOW.getTime() - 86400000).toISOString(), pain: [{ structure: 'fingers', level: 3 }] }] }))).toBeUndefined()
  })
})

describe('gym fingerboard hangs progression', () => {
  const ex = EXERCISES.find((e) => e.id === 'gym-hang')!
  const past = (feel: 'easy' | 'ok' | 'hard', level = 2): Partial<EngineInput> => ({
    sessions: [{ id: 1, date: new Date(NOW.getTime() - 5 * 86400000).toISOString(), type: 'training', focus: 'maxStrength', durationMin: 8, rpe: 8, pain: [], preClimb: true }],
    sets: [1, 2, 3].map((n) => ({ sessionId: 1, exerciseId: 'gym-hang', setNumber: n, durationSec: 10, level, feel })),
  })
  it('starts at 20 mm, easy goes one edge smaller, hard one bigger, ok stays', () => {
    expect(suggest(ex, input()).level).toBe(2)
    expect(suggest(ex, input(past('easy'))).level).toBe(3)
    expect(suggest(ex, input(past('hard'))).level).toBe(1)
    expect(suggest(ex, input(past('ok'))).level).toBe(2)
    expect(suggest(ex, input(past('easy', 6))).note).toMatch(/lestées/)
  })
})
