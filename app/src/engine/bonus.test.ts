import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, UserProfile } from '../domain/types'
import type { EngineInput } from './context'
import { fingerExposures } from './fingers'
import { campusReady, generatePlan } from './generator'
import { computeRecovery } from './recovery'
import { recommend, weekProgress } from './recommend'

const NOW = new Date('2026-12-27T17:00:00') // Sunday
const ago = (d: number) => new Date(NOW.getTime() - d * 86400000).toISOString()
const profile: UserProfile = { ...DEFAULT_PROFILE, bodyweightKg: 61.6, maxPullups: 18, mainGoal: 'maxStrength', weeklyClimbing: 3, equipment: ['penta', 'weights', 'scale', 'pentaHang', 'band', 'floor', 'pullupBar'], plates: [10, 5, 2, 2, 2] }
const input = (p: Partial<EngineInput> = {}): EngineInput => ({ now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile, rules: DEFAULT_RULES, exercises: EXERCISES, ...p })
const limit = (id: number, d: number): ActivitySession => ({ id, date: ago(d), type: 'climbing', focus: 'climbing', durationMin: 120, rpe: 7, pain: [], climbing: { sessionType: 'force', plan: 'limit', fingerFeel: 3, forearmFatigue: 3 } })
const pre = (id: number, d: number): ActivitySession => ({ id, date: ago(d), type: 'training', focus: 'maxStrength', durationMin: 12, rpe: 7, pain: [], preClimb: true })
const hang = (sessionId: number): ExerciseSet => ({ sessionId, exerciseId: 'gym-hang', setNumber: 1, durationSec: 10, level: 2, feel: 'ok' })
const workIds = (i: EngineInput, f: 'maxStrength' | 'complementary') =>
  generatePlan(f, i, computeRecovery(i)).plan!.steps.filter((s) => s.kind === 'work' && s.setNumber > 0).map((s) => (s as { exerciseId: string }).exerciseId)

describe('complementary work is a bonus', () => {
  it('never the main recommendation and not counted in the prep target', () => {
    const comp: ActivitySession = { id: 1, date: ago(2), type: 'training', focus: 'complementary', durationMin: 25, rpe: 6, pain: [] }
    const i = input({ sessions: [limit(2, 1.1), comp] })
    expect(recommend(i).focus).not.toBe('complementary')
    expect(weekProgress(i).prep.done).toBe(0)
  })
  it('offered as a bonus the day after a limit session, still forceable', () => {
    const i = input({ sessions: [limit(1, 1.1)] })
    const r = recommend(i)
    expect(r.bonus?.focus).toBe('complementary')
    expect(recommend(i, 'complementary').plan?.focus).toBe('complementary')
  })
})

describe('pre-climb block and its limit session are one exposure', () => {
  it('counted once', () => {
    const i = input({ sessions: [pre(1, 2), limit(2, 1.98)], sets: [hang(1)] })
    expect(fingerExposures(i)).toBe(1)
    const j = input({ sessions: [pre(1, 2), limit(2, 1.98), pre(3, 5), limit(4, 4.98)], sets: [hang(1), hang(3)] })
    expect(fingerExposures(j)).toBe(2)
  })
})

describe('home strength session', () => {
  it('finger dose of the week done: pull-ups only, one more set', () => {
    // Thursday 2026-12-24 and Friday 12-25: two pre-climb blocks this calendar week
    const sessions = [pre(1, 3), limit(2, 2.98), pre(3, 2.5), limit(4, 2.48)]
    const i = input({ sessions, sets: [hang(1), hang(3)], now: new Date('2026-12-27T17:00:00') })
    const ids = workIds({ ...i, profile: { ...profile, sessionMaxMin: 45 } }, 'maxStrength')
    expect(ids.some((x) => ['max-nohang', 'repeater-nohang', 'finger-test'].includes(x))).toBe(false)
    expect(ids.filter((x) => x === 'weighted-pullup').length).toBe(5)
  })
  it('prevention first in the rests of pull-ups', () => {
    const i = input({ profile: { ...profile, sessionMaxMin: 45 } })
    const plan = generatePlan('maxStrength', i, computeRecovery(i)).plan!
    const fillers = plan.blocks.flatMap((b) => (b.filler ? b.filler.split(',') : []))
    const first = EXERCISES.find((e) => e.id === fillers[0])!
    expect(first.tags.some((t) => t === 'epaules' || t === 'antagonistes')).toBe(true)
  })
})

describe('campus board unlock', () => {
  const maxSet = (sessionId: number, loadKg: number): ExerciseSet => ({ sessionId, exerciseId: 'max-nohang', setNumber: 1, durationSec: 10, loadKg, assistKg: 5, packKg: 10, variant: '4 doigts semi-arqué', plannedSets: 1 })
  const tr = (id: number, d: number): ActivitySession => ({ id, date: ago(d), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [] })
  it('locked below ~115 % or before 6 months of hangs', () => {
    expect(campusReady(input({ sessions: [tr(1, 4)], sets: [maxSet(1, 66)] }))).toBe(false)
    expect(campusReady(input({ sessions: [tr(1, 200), tr(2, 4)], sets: [maxSet(1, 50), maxSet(2, 55)] }))).toBe(false)
    expect(campusReady(input({ sessions: [tr(1, 200), tr(2, 4)], sets: [maxSet(1, 50), maxSet(2, 62)] }))).toBe(true)
  })
})
