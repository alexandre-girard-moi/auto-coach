import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, UserProfile } from '../domain/types'
import { describeStep } from '../lib/format'
import type { EngineInput } from './context'
import { generatePlan } from './generator'
import { fingerReference, pullupStartLoad, suggest } from './progression'
import { computeRecovery } from './recovery'
import { recommend } from './recommend'

const NOW = new Date('2026-12-27T17:00:00')
const ago = (d: number) => new Date(NOW.getTime() - d * 86400000).toISOString()
const profile: UserProfile = { ...DEFAULT_PROFILE, bodyweightKg: 61.6, maxPullups: 18, weightedPullupExperienceKg: 0, mainGoal: 'maxStrength', equipment: ['penta', 'weights', 'scale', 'pentaHang', 'band', 'floor'], plates: [10, 5, 2, 2, 2] }
const input = (p: Partial<EngineInput> = {}): EngineInput => ({ now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile, rules: DEFAULT_RULES, exercises: EXERCISES, ...p })
const train = (id: number, d: number): ActivitySession => ({ id, date: ago(d), type: 'training', focus: 'maxStrength', durationMin: 25, rpe: 4, pain: [] })
const pull = (sessionId: number, n: number, reps: number, extra: Partial<ExerciseSet> = {}): ExerciseSet => ({ sessionId, exerciseId: 'weighted-pullup', setNumber: n, reps, loadKg: 0, feel: 'easy', ...extra })
const pullupEx = EXERCISES.find((e) => e.id === 'weighted-pullup')!

describe('weighted pull-up calibration from the bodyweight max', () => {
  it('18 pull-ups at 61.6 kg start at +10 kg, 12 at +5, 10 or fewer at 0', () => {
    expect(pullupStartLoad(input())).toBe(10)
    expect(pullupStartLoad(input({ profile: { ...profile, maxPullups: 12 } }))).toBe(5)
    expect(pullupStartLoad(input({ profile: { ...profile, maxPullups: 10 } }))).toBe(0)
    expect(suggest(pullupEx, input()).loadKg).toBe(10)
  })
  it('easy sessions at 0 kg jump to the start load, even after a 13-day gap', () => {
    const i = input({ sessions: [train(1, 17), train(2, 4)], sets: [pull(1, 1, 4), pull(1, 2, 4, { rir: 4 }), pull(2, 1, 3), pull(2, 2, 3)] })
    const s = suggest(pullupEx, i)
    expect(s.loadKg).toBe(10)
    expect(s.note).toMatch(/Calibration/)
  })
  it('no calibration jump when the last session was hard', () => {
    const i = input({ sessions: [train(1, 4)], sets: [pull(1, 1, 3, { feel: 'hard', rir: 0 }), pull(1, 2, 2, { feel: 'hard', rir: 0 })] })
    expect(suggest(pullupEx, i).loadKg).toBe(0)
  })
})

describe('scale reading at 0: weighted backpack', () => {
  it('the next finger session asks for the backpack', () => {
    const sets: ExerciseSet[] = [{ sessionId: 1, exerciseId: 'max-nohang', setNumber: 1, durationSec: 10, assistKg: 0, loadKg: 61.2, variant: '4 doigts semi-arqué' }]
    const i = input({ sessions: [train(1, 4)], sets })
    const plan = generatePlan('maxStrength', i, computeRecovery(i)).plan!
    expect(plan.notes.join(' ')).toMatch(/ceinture/)
    const withPack = input({ sessions: [train(1, 4)], sets: [{ ...sets[0], packKg: 10, assistKg: 6, loadKg: 65.2 }] })
    expect(generatePlan('maxStrength', withPack, computeRecovery(withPack)).plan!.notes.join(' ')).not.toMatch(/ceinture/)
  })
  it('a target above the bodyweight says to wear the backpack, with it the reading is shown', () => {
    const step = { kind: 'work' as const, exerciseId: 'max-nohang', setNumber: 1, totalSets: 3, mode: 'time' as const, target: 10, loadKg: 63 }
    expect(describeStep(step, 61).target).toMatch(/lest à la ceinture/)
    expect(describeStep(step, 71).target).toMatch(/balance ≈ 8 kg/)
  })
})

describe('light no-hang the day after climbing', () => {
  it('offered on top of the day session once the fingers are only fatigued', () => {
    const climb: ActivitySession = { id: 1, date: ago(1.1), type: 'climbing', focus: 'climbing', durationMin: 120, rpe: 7, pain: [], climbing: { sessionType: 'force', fingerFeel: 4, forearmFatigue: 4 } }
    const r = recommend(input({ sessions: [climb], profile: { ...profile, climbDays: [] } }))
    expect(r.recovery.find((x) => x.structure === 'fingers')!.status).toBe('fatigued')
    expect(r.focus === 'lightFingers' || r.addOn?.focus === 'lightFingers').toBe(true)
  })
  it('not in the first hours after a hard climb', () => {
    const climb: ActivitySession = { id: 1, date: ago(0.2), type: 'climbing', focus: 'climbing', durationMin: 120, rpe: 8, pain: [], climbing: { sessionType: 'force', fingerFeel: 4, forearmFatigue: 4 } }
    const r = recommend(input({ sessions: [climb], profile: { ...profile, climbDays: [] } }))
    expect(r.focus).not.toBe('lightFingers')
    expect(r.addOn).toBeUndefined()
  })
})

describe('saturated scale reading is not a measure', () => {
  it('a reading at 0 without belt weight gives no finger reference', () => {
    const s: ExerciseSet = { sessionId: 1, exerciseId: 'max-nohang', setNumber: 1, durationSec: 10, assistKg: 0, loadKg: 61.2, variant: '4 doigts semi-arqué', plannedSets: 1 }
    expect(fingerReference(input({ sessions: [train(1, 4)], sets: [s] }))).toBeUndefined()
    const withBelt = { ...s, packKg: 10, assistKg: 3, loadKg: 68.2 }
    expect(fingerReference(input({ sessions: [train(1, 4)], sets: [withBelt] }))?.['4 doigts semi-arqué']).toBe(80)
  })
})

describe('light no-hang after the day session', () => {
  const climb: ActivitySession = { id: 1, date: ago(1.1), type: 'climbing', focus: 'climbing', durationMin: 120, rpe: 7, pain: [], climbing: { sessionType: 'force', fingerFeel: 4, forearmFatigue: 4 } }
  const comp: ActivitySession = { id: 2, date: ago(0.05), type: 'training', focus: 'complementary', durationMin: 25, rpe: 6, pain: [] }
  const sets: ExerciseSet[] = ['pike-pushup', 'side-plank', 'band-face-pull', 'wrist-extension', 'l-sit', 'hanging-knee-raise'].flatMap((exerciseId) =>
    [1, 2].map((setNumber) => ({ sessionId: 2, exerciseId, setNumber, reps: 10 })),
  )
  const i = input({ sessions: [climb, comp], sets, profile: { ...profile, climbDays: [] } })
  it('the grip of hanging knee raises does not cancel the light no-hang offered before', () => {
    const before = recommend(input({ sessions: [climb], profile: { ...profile, climbDays: [] } }))
    expect(before.focus === 'lightFingers' || before.addOn?.focus === 'lightFingers').toBe(true)
    expect(before.bonus?.focus).toBe('complementary')
    const after = recommend(i)
    expect(after.addOn?.focus).toBe('lightFingers')
    const forced = recommend(i, 'lightFingers')
    expect(forced.warnings.join(' ')).not.toMatch(/pas le choix recommandé/)
    expect(forced.plan?.focus).toBe('lightFingers')
  })
  it('a real finger session today still blocks it', () => {
    const max: ActivitySession = { id: 3, date: ago(0.1), type: 'fingersLight', focus: 'lightFingers', durationMin: 10, rpe: 3, pain: [] }
    expect(recommend(input({ sessions: [climb, max], sets: [{ sessionId: 3, exerciseId: 'light-nohang', setNumber: 1, durationSec: 10 }], profile: { ...profile, climbDays: [] } })).addOn).toBeUndefined()
  })
})

describe('complementary session does not end on core work only', () => {
  it('no hanging knee raise finisher when the circuit already has 2 core exercises', () => {
    const i = input({ profile: { ...profile, equipment: [...profile.equipment, 'pullupBar'], sessionMaxMin: 45 } })
    const plan = generatePlan('complementary', i, computeRecovery(i)).plan!
    const ids = plan.steps.filter((s) => s.kind === 'work').map((s) => (s as { exerciseId: string }).exerciseId)
    const core = new Set(ids.filter((id) => EXERCISES.find((e) => e.id === id)!.tags.includes('gainage')))
    if (core.size >= 2) expect(ids).not.toContain('hanging-knee-raise')
    expect(core.size).toBeGreaterThan(0)
  })
})
