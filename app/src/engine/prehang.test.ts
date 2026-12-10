import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, UserProfile } from '../domain/types'
import type { EngineInput } from './context'
import { preClimbOption, recommend } from './recommend'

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
  it('is not offered without a Penta, for minors or without the max-strength goal', () => {
    expect(preClimbOption(input({ profile: { ...profile, equipment: profile.equipment.filter((e) => e !== 'penta') } }))).toBeUndefined()
    expect(preClimbOption(input({ profile: { ...profile, mainGoal: 'general' } }))).toBeUndefined()
    expect(preClimbOption(input({ profile: { ...profile, under18: true } }))).toBeUndefined()
  })
  it('is not offered with finger pain', () => {
    expect(preClimbOption(input({ wellness: [{ date: new Date(NOW.getTime() - 86400000).toISOString(), pain: [{ structure: 'fingers', level: 3 }] }] }))).toBeUndefined()
  })
})
