import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, UserProfile, WellnessEntry, WorkoutStep } from '../domain/types'
import { chooseClimbType, effectiveLevel, LEVEL_RATCHET_REMOVED_AT } from './climbing'
import type { EngineInput } from './context'
import { fingerMaxBlocker } from './fingers'
import { exerciseBlocker, generatePlan } from './generator'
import { activePain, painEpisodes, repriseFor } from './pain'
import { deloadStatus } from './periodization'
import { effectiveMaxPullups, suggest } from './progression'
import { recommend, weekFingerTarget } from './recommend'
import { computeRecovery, recoveryMap } from './recovery'

// Regression tests for the confirmed findings of the bug hunt (December 2026).

const NOW = new Date('2026-12-08T18:00:00') // Tuesday
const H = 3600_000
const D = 24
const ago = (h: number, now = NOW) => new Date(now.getTime() - h * H).toISOString()
const profile: UserProfile = { ...DEFAULT_PROFILE, equipment: [...DEFAULT_PROFILE.equipment, 'scale'] }
const input = (over: Partial<EngineInput> = {}, p: Partial<UserProfile> = {}): EngineInput => ({
  now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile: { ...profile, ...p }, rules: DEFAULT_RULES, exercises: EXERCISES, ...over,
})
const ex = (id: string) => EXERCISES.find((e) => e.id === id)!
const strength = (id: number, h: number, extra: Partial<ActivitySession> = {}, now = NOW): ActivitySession => ({
  id, date: ago(h, now), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [], ...extra,
})
const hangs = (sessionId: number, kg: number): ExerciseSet[] =>
  [1, 2, 3].map((n) => ({ sessionId, exerciseId: 'max-nohang', setNumber: n, durationSec: 10, loadKg: kg, variant: '4 doigts semi-arqué', plannedSets: 3 }))
const pulls = (sessionId: number, kg: number, reps = 5, rir = 2): ExerciseSet[] =>
  [1, 2, 3].map((n) => ({ sessionId, exerciseId: 'weighted-pullup', setNumber: n, reps, loadKg: kg, rir }))
type Work = Extract<WorkoutStep, { kind: 'work' }>
const works = (steps: WorkoutStep[] = []) => steps.filter((s): s is Work => s.kind === 'work' && s.setNumber > 0)
const climb = (id: number, h: number, plan: 'limit' | 'volume' | 'technique' = 'limit', now = NOW): ActivitySession => ({
  id, date: ago(h, now), type: 'climbing', focus: 'climbing', durationMin: 110, rpe: plan === 'limit' ? 8 : 5, pain: [],
  climbing: { sessionType: plan === 'limit' ? 'force' : plan, plan, fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true },
})
const GRIP = '4 doigts semi-arqué'

describe('deload loads are not a baseline (#0)', () => {
  it('the session after a deload goes back to the normal load, not 90 % of it', () => {
    const sessions = [strength(1, 20 * D), strength(2, 16 * D), strength(3, 6 * D, { deload: true })]
    const sets = [...hangs(1, 20), ...hangs(2, 20), ...hangs(3, 18)]
    const s = suggest(ex('max-nohang'), input({ sessions, sets }))
    expect(s.loadByVariant![GRIP]).toBeGreaterThanOrEqual(20)
  })
})

describe('red flags (#1, #22, #28)', () => {
  const snap: WellnessEntry = { date: ago(10 * D), pain: [{ structure: 'fingers', level: 4, redFlags: ['snap'] }] }
  it('"no more pain" does not close a red flag without a medical opinion', () => {
    const i = input({ wellness: [snap, { date: ago(9 * D), pain: [], painResolved: ['fingers'] }] })
    expect(activePain(i).get('fingers')?.redFlag).toBe(true)
    expect(fingerMaxBlocker(i, recoveryMap(computeRecovery(i)))).toMatch(/drapeau rouge/)
  })
  it('after the medical opinion, resolution gives a long return (42 days)', () => {
    const i = input({ wellness: [snap, { date: ago(9 * D), pain: [], medicalClearance: ['fingers'] }, { date: ago(8 * D), pain: [], painResolved: ['fingers'] }] })
    expect(repriseFor(i, 'fingers')?.totalDays).toBe(42)
  })
  it('the same level repeated after the medical opinion does not raise the flag again', () => {
    const w: WellnessEntry[] = [
      { date: ago(6 * D), pain: [{ structure: 'fingers', level: 6 }] },
      { date: ago(4 * D), pain: [], medicalClearance: ['fingers'] },
      { date: ago(3 * D), pain: [{ structure: 'fingers', level: 6 }] },
      { date: ago(2 * D), pain: [{ structure: 'fingers', level: 6 }] },
    ]
    expect(activePain(input({ wellness: w })).get('fingers')?.redFlag).toBe(false)
    const worse = [...w, { date: ago(1 * D), pain: [{ structure: 'fingers' as const, level: 7 }] }]
    expect(activePain(input({ wellness: worse })).get('fingers')?.redFlag).toBe(true)
  })
})

describe('pain during a return reopens the same episode (#2)', () => {
  it('keeps the onset and peak: the next return is still 21 days', () => {
    const w: WellnessEntry[] = [
      { date: ago(30 * D), pain: [{ structure: 'fingers', level: 5 }] },
      { date: ago(20 * D), pain: [], painResolved: ['fingers'] },
      { date: ago(14 * D), pain: [{ structure: 'fingers', level: 3 }] },
      { date: ago(13 * D), pain: [], painResolved: ['fingers'] },
    ]
    const i = input({ wellness: w })
    expect(painEpisodes(i).get('fingers')!.length).toBe(1)
    expect(repriseFor(i, 'fingers')?.totalDays).toBe(21)
  })
})

describe('red flag on a planned climbing day (#21)', () => {
  it('no climbing as the priority activity', () => {
    const i = input({ wellness: [{ date: ago(D), pain: [{ structure: 'fingers', level: 4, redFlags: ['snap'] }] }] }, { climbDays: [NOW.getDay()] })
    expect(recommend(i).focus).not.toBe('climbing')
    expect(chooseClimbType(i, computeRecovery(i)).reasons[0]).toMatch(/avis médical/)
  })
})

describe('pull-ups after an elbow pain (#23, #24)', () => {
  // Pre-injury 20 kg, elbow pain from day -30 to day -21 (3/10), return of 14 days in stage 2 now.
  const base = () => ({
    sessions: [strength(1, 40 * D), strength(2, 35 * D)],
    sets: [...pulls(1, 20), ...pulls(2, 20)],
    wellness: [
      { date: ago(30 * D), pain: [{ structure: 'elbowFlexors' as const, level: 3 }] },
      { date: ago(12 * D), pain: [], painResolved: ['elbowFlexors' as const] },
    ],
  })
  it('stage 2 of the return: weighted pull-ups come back, from 80 % of the pre-injury load', () => {
    const i = input(base())
    const rec = recoveryMap(computeRecovery(i))
    expect(rec.elbowFlexors.reprise?.stage).toBe(2)
    expect(exerciseBlocker(ex('weighted-pullup'), rec)).toBeNull()
    expect(exerciseBlocker(ex('explosive-pullup'), rec)).not.toBeNull()
    const s = suggest(ex('weighted-pullup'), i)
    expect(s.loadKg).toBe(16.25)
    // The generator does not cut it again.
    const plan = generatePlan('maxStrength', i, computeRecovery(i)).plan!
    expect(works(plan.steps).find((w) => w.exerciseId === 'weighted-pullup')?.loadKg).toBe(16.25)
  })
  it('first session after the return: never above the pre-injury load', () => {
    const b = base()
    const i = input({ ...b, now: new Date(NOW.getTime() + 10 * D * H) })
    expect(suggest(ex('weighted-pullup'), i).loadKg!).toBeLessThanOrEqual(20)
  })
})

describe('no band ticked (#29)', () => {
  it('base pull-ups never go to the band-assisted level', () => {
    const p = { equipment: ['pullupBar', 'floor'] as UserProfile['equipment'], maxPullups: 4 }
    const sessions = [strength(1, 2 * D)]
    const sets: ExerciseSet[] = [1, 2, 3, 4].map((n) => ({ sessionId: 1, exerciseId: 'pullup-base', setNumber: n, reps: 8, level: 0 }))
    const s = suggest(ex('pullup-base'), input({ sessions, sets }, p))
    expect(s.level).toBe(2)
  })
})

describe('strict pull-ups at the top of the range unlock the next step (#35)', () => {
  it('4 x 8 strict counts as 12 pull-ups', () => {
    const sets: ExerciseSet[] = [1, 2, 3, 4].map((n) => ({ sessionId: 1, exerciseId: 'pullup-base', setNumber: n, reps: 8, level: 2, feel: 'ok' }))
    expect(effectiveMaxPullups(input({ sessions: [strength(1, 2 * D)], sets }, { maxPullups: 8 }))).toBe(12)
  })
})

describe('finger test without a scale reading (#30)', () => {
  it('is not repeated at every session', () => {
    const sessions = [strength(1, 9 * D), strength(2, 6 * D), strength(3, 3 * D)]
    const sets: ExerciseSet[] = [...hangs(1, 20), ...hangs(2, 20), { sessionId: 3, exerciseId: 'finger-test', setNumber: 1, durationSec: 6, variant: GRIP }]
    const i = input({ sessions, sets }, { climbDays: [] })
    const plan = generatePlan('maxStrength', i, computeRecovery(i)).plan!
    expect(works(plan.steps).some((w) => w.exerciseId === 'finger-test')).toBe(false)
    expect(plan.notes.join(' ')).toMatch(/lecture de balance/)
  })
})

describe('weekly targets (#15, #32)', () => {
  it('finger target is 1 in a deload week', () => {
    const sessions = [strength(1, 3 * D, { deload: true }), strength(2, 10 * D), strength(3, 13 * D)]
    expect(deloadStatus(input({ sessions })).active).toBe(true)
    expect(weekFingerTarget(input({ sessions }))).toBe(1)
  })
  it('prep target reached: no extra heavy session', () => {
    const sessions = [strength(1, 3 * D), strength(2, 5 * D), climb(3, 2 * D, 'volume'), climb(4, 4 * D, 'volume')]
    const sets = [...hangs(1, 20), ...hangs(2, 20)]
    // Both finger sessions were last week (calendar week starts Monday): finger work still missing.
    const missing = recommend(input({ sessions, sets }, { weeklyTraining: 2, weeklyClimbing: 2 }), undefined, { noClimbToday: true })
    expect(missing.focus).toBe('maxStrength')
    // Without finger work to do, the reached target is a ceiling.
    const noPenta = DEFAULT_PROFILE.equipment.filter((e) => e !== 'penta' && e !== 'pentaHang')
    const r = recommend(input({ sessions, sets }, { weeklyTraining: 2, weeklyClimbing: 2, equipment: noPenta }), undefined, { noClimbToday: true })
    expect(['maxStrength', 'power']).not.toContain(r.focus)
  })
})

describe('missed climbing day (#19) and light fingers done today (#20)', () => {
  it('a skipped usual climbing day can be made up', () => {
    // Tuesday; usual days Sunday (missed) and Friday.
    const sessions = [climb(1, 5 * D, 'volume')]
    const r = recommend(input({ sessions }, { climbDays: [0, 5], weeklyClimbing: 2 }))
    expect(r.focus).toBe('climbing')
  })
  it('after light finger work today, no other session is proposed in the evening', () => {
    const sessions: ActivitySession[] = [{ id: 1, date: ago(3), type: 'fingersLight', focus: 'lightFingers', durationMin: 12, rpe: 3, pain: [] }]
    const r = recommend(input({ sessions }), undefined, { noClimbToday: true })
    expect(['maxStrength', 'power', 'complementary', 'climbing']).not.toContain(r.focus)
  })
})

describe('return after a break (#33)', () => {
  it('first day back: no limit climbing, no pre-climb option, loads at 90 %', () => {
    const sessions = [strength(1, 30 * D), strength(2, 26 * D), strength(3, 23 * D), climb(4, 22 * D)]
    const sets = [...hangs(1, 20), ...hangs(2, 20), ...hangs(3, 20), ...pulls(1, 20), ...pulls(2, 20), ...pulls(3, 20)]
    const i = input({ sessions, sets }, { climbDays: [NOW.getDay()] })
    const r = recommend(i)
    expect(r.focus).toBe('climbing')
    expect(r.climb?.type).not.toBe('limit')
    expect(r.option).toBeUndefined()
    expect(suggest(ex('weighted-pullup'), i).loadKg).toBe(17.5)
    expect(suggest(ex('max-nohang'), i).loadByVariant![GRIP]).toBeLessThan(20)
  })
})

describe('data from before the update (#10, #11)', () => {
  const after = new Date('2026-12-12T18:00:00')
  it('the level earned by the old automatic rise is kept until the user sets one', () => {
    const blocs = [1, 2, 3].map(() => ({ level: 'blanc', attempts: 2, sent: true }))
    const old: ActivitySession = { ...climb(1, 4 * D, 'limit', after), climbing: { ...climb(1, 4 * D, 'limit', after).climbing!, scale: 'climbup', blocs } }
    expect(old.date < LEVEL_RATCHET_REMOVED_AT).toBe(true)
    expect(effectiveLevel(input({ now: after, sessions: [old] })).id).toBe('blanc')
    expect(effectiveLevel(input({ now: after, sessions: [old] }, { levelSetAt: ago(1, after) })).id).toBe('rouge')
  })
  it('deloads of the old calendar count for the minimum gap', () => {
    // Strength every 3 days from 120 to 40 days ago, a 12-day break, then every 3 days to yesterday.
    const sessions: ActivitySession[] = []
    let id = 1
    for (let d = 120; d >= 40; d -= 3) sessions.push(strength(id++, d * D, {}, after))
    for (let d = 28; d >= 1; d -= 3) sessions.push(strength(id++, d * D, {}, after))
    expect(deloadStatus(input({ now: after, sessions })).active).toBe(false)
  })
})

describe('finger test with a Tue + Sat schedule (#13)', () => {
  it('Thursday after a Tuesday limit session: the test is prescribed', () => {
    const thu = new Date('2026-12-10T18:00:00')
    const sessions = [strength(1, 9 * D, {}, thu), strength(2, 5 * D, {}, thu), climb(3, 47, 'limit', thu)]
    const sets = [...hangs(1, 20), ...hangs(2, 20)]
    const i = input({ now: thu, sessions, sets }, { climbDays: [2, 6] })
    const r = recommend(i)
    expect(r.focus).toBe('maxStrength')
    expect(works(r.plan!.steps).some((w) => w.exerciseId === 'finger-test')).toBe(true)
  })
})
