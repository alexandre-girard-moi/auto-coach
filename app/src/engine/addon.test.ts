import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, UserProfile } from '../domain/types'
import type { EngineInput } from './context'
import { recommend } from './recommend'

const NOW = new Date('2026-12-08T18:00:00') // Tuesday
const DAY = 86400000
const profile: UserProfile = { ...DEFAULT_PROFILE, equipment: [...DEFAULT_PROFILE.equipment, 'scale'], climbDays: [2, 6] }
const input = (p: Partial<EngineInput> = {}): EngineInput => ({ now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile, rules: DEFAULT_RULES, exercises: EXERCISES, ...p })
const s = (daysAgo: number, x: Partial<ActivitySession>): ActivitySession => ({ date: new Date(NOW.getTime() - daysAgo * DAY).toISOString(), type: 'training', durationMin: 45, rpe: 7, pain: [], ...x })

describe('light finger add-on', () => {
  it('climbing day: none (the fingers get their dose at the wall)', () => {
    const r = recommend(input())
    expect(r.focus).toBe('climbing')
    expect(r.addOn).toBeUndefined()
  })
  it('climb skipped today, climbing tomorrow: light no-hang, no complementary bonus', () => {
    const r = recommend(input({ planned: [{ date: '2026-12-09' }] }), undefined, { noClimbToday: true })
    expect(r.focus === 'lightFingers' || r.addOn?.focus === 'lightFingers').toBe(true)
    expect(r.focus).not.toBe('complementary')
    expect(r.bonus).toBeUndefined()
  })
  it('not offered when a light no-hang was done less than 6 h ago', () => {
    const r = recommend(input({ planned: [{ date: '2026-12-09' }], sessions: [s(0.1, { type: 'fingersLight', focus: 'lightFingers', durationMin: 10, rpe: 3 })] }), undefined, { noClimbToday: true })
    expect(r.addOn).toBeUndefined()
  })
  it('not offered on top of a max strength session', () => {
    const r = recommend(input({ profile: { ...profile, climbDays: [], weeklyClimbing: 0 } }))
    expect(r.focus).toBe('maxStrength')
    expect(r.addOn).toBeUndefined()
  })
})
