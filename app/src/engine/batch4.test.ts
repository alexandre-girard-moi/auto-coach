import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ClimbPlanType, ExerciseSet, UserProfile, WorkoutStep } from '../domain/types'
import { dayKey, type EngineInput } from './context'
import { chooseClimbType, climbGuide, levelDownSuggestion, PLAN_TO_SESSION_TYPE } from './climbing'
import { deloadStatus } from './periodization'
import { suggest } from './progression'
import { recommend } from './recommend'
import { computeRecovery } from './recovery'

const NOW = new Date('2026-12-08T18:00:00') // Tuesday
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString()
const withScale: UserProfile = { ...DEFAULT_PROFILE, equipment: [...DEFAULT_PROFILE.equipment, 'scale'] }
const input = (over: Partial<EngineInput> = {}): EngineInput => ({
  now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile: withScale, rules: DEFAULT_RULES, exercises: EXERCISES, ...over,
})
type Work = Extract<WorkoutStep, { kind: 'work' }>
const works = (steps: WorkoutStep[]) => steps.filter((s): s is Work => s.kind === 'work' && s.setNumber > 0)
const climb = (id: number, h: number, plan: ClimbPlanType, extra: Partial<NonNullable<ActivitySession['climbing']>> = {}): ActivitySession => ({
  id, date: ago(h), type: 'climbing', durationMin: 100, rpe: plan === 'limit' || plan === 'mixed' ? 8 : 6, pain: [],
  climbing: { sessionType: PLAN_TO_SESSION_TYPE[plan], plan, scale: 'climbup', fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true, ...extra },
})
const strength = (id: number, days: number, extra: Partial<ActivitySession> = {}): ActivitySession => ({
  id, date: ago(days * 24), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [], ...extra,
})

describe('mixed climbing session', () => {
  it('limit attempts first (rouge, blanc only for 1-2 tries, 3 min), then volume (violet, 90 s) after 40 min', () => {
    const g = climbGuide('mixed', input())
    // Colour scale: one colour is 2-3 Font grades, the next colour is not a main target.
    expect(g.targetLevels.map((l) => l.id)).toEqual(['rouge'])
    expect(g.main.join(' ')).toContain('blanc te tente ? 1–2 essais max')
    expect(g.restSec).toBe(180)
    expect(g.switchAfterMin).toBe(40)
    expect(g.second?.restSec).toBe(90)
    expect(g.second?.targetLevels.map((l) => l.id)).toEqual(['violet'])
  })

  it('no pre-climb finger block on a mixed day', () => {
    const sessions = [climb(1, 72, 'limit')]
    const r = recommend(input({ sessions, planned: [{ date: dayKey(NOW) }] }))
    expect(r.climb?.type).toBe('mixed')
    expect(r.option).toBeUndefined()
  })

  it('deload week: volume instead of limit or mixed', () => {
    const sessions = [29, 22, 15, 8, 3].map((d, i) => strength(i + 1, d))
    const inp = input({ sessions })
    expect(deloadStatus(inp).active).toBe(true)
    expect(chooseClimbType(inp, computeRecovery(inp)).type).toBe('volume')
  })
})

describe('climbing level without ratchet', () => {
  it('Font limit targets stop at one grade above; volume aims at 12-15 boulders', () => {
    const font = input({ profile: { ...withScale, gradeScale: 'font', currentLevel: '6c' } })
    const g = climbGuide('limit', font)
    expect(g.targetLevels.length).toBe(2)
    const v = climbGuide('volume', input())
    expect(v.targetBoulders).toBe(14)
    expect(v.main.join(' ')).toMatch(/12–15 blocs/)
  })

  it('proposes one level down after 3 guided limit sessions without a send at the level', () => {
    const fail = [{ level: 'rouge', attempts: 5, sent: false }, { level: 'violet', attempts: 1, sent: true }]
    const three = [climb(1, 72, 'limit', { blocs: fail }), climb(2, 200, 'mixed', { blocs: fail }), climb(3, 350, 'limit', { blocs: fail })]
    expect(levelDownSuggestion(input({ sessions: three }))?.id).toBe('violet')
    const sent = [climb(4, 30, 'limit', { blocs: [{ level: 'rouge', attempts: 2, sent: true }] }), ...three]
    expect(levelDownSuggestion(input({ sessions: sent }))).toBeUndefined()
    // A level just set by hand starts over.
    expect(levelDownSuggestion(input({ sessions: three, profile: { ...withScale, levelSetAt: ago(100) } }))).toBeUndefined()
  })
})

describe('deload rework', () => {
  it('a break of 10 days or more resets the cycle (no deload on the way back)', () => {
    const sessions = [60, 53, 46, 39, 4, 2].map((d, i) => strength(i + 1, d))
    expect(deloadStatus(input({ sessions })).active).toBe(false)
  })

  it('at least 21 days between two deloads', () => {
    // Deload flagged 15 days ago, then two weak pull-up sessions: no new deload yet.
    const sessions = [strength(1, 40), strength(2, 33), strength(3, 15, { deload: true }), strength(4, 6), strength(5, 2)]
    const sets: ExerciseSet[] = [
      { sessionId: 1, exerciseId: 'weighted-pullup', setNumber: 1, reps: 5, loadKg: 20, rir: 1 },
      { sessionId: 2, exerciseId: 'weighted-pullup', setNumber: 1, reps: 5, loadKg: 20, rir: 1 },
      { sessionId: 4, exerciseId: 'weighted-pullup', setNumber: 1, reps: 3, loadKg: 10, rir: 0 },
      { sessionId: 5, exerciseId: 'weighted-pullup', setNumber: 1, reps: 3, loadKg: 10, rir: 0 },
    ]
    expect(deloadStatus(input({ sessions, sets })).active).toBe(false)
    // Same history without the recent deload: the drop triggers one.
    expect(deloadStatus(input({ sessions: sessions.map((s) => ({ ...s, deload: undefined })), sets })).active).toBe(true)
  })

  it('the performance drop only compares with the last 8 weeks', () => {
    const sessions = [strength(1, 120), strength(2, 110), strength(3, 30), strength(4, 6), strength(5, 2)]
    const set = (sessionId: number, loadKg: number): ExerciseSet => ({ sessionId, exerciseId: 'weighted-pullup', setNumber: 1, reps: 5, loadKg, rir: 1 })
    const sets = [set(1, 30), set(2, 30), set(3, 10), set(4, 10), set(5, 10)]
    expect(deloadStatus(input({ sessions, sets })).active).toBe(false)
  })

  it('finger triggers: too hard on the last 2 finger sessions, or fingers 4/5 twice in 14 days', () => {
    const base = [strength(1, 20), strength(2, 13)]
    const hang = (sessionId: number, feel: 'hard' | 'ok'): ExerciseSet => ({ sessionId, exerciseId: 'max-nohang', setNumber: 1, durationSec: 10, loadKg: 30, feel })
    const sessions = [...base, strength(3, 5), strength(4, 2)]
    expect(deloadStatus(input({ sessions, sets: [hang(3, 'hard'), hang(4, 'hard')] })).active).toBe(true)
    expect(deloadStatus(input({ sessions, sets: [hang(3, 'ok'), hang(4, 'hard')] })).active).toBe(false)
    const sore = [...sessions, climb(10, 100, 'limit', { fingerFeel: 4 }), climb(11, 30, 'volume', { fingerFeel: 4 })]
    expect(deloadStatus(input({ sessions: sore })).reason).toMatch(/4\/5/)
  })

  it('deload week: max hangs only, fewer sets at -10 %, no test', () => {
    const sessions = [29, 22, 15, 8, 3].map((d, i) => strength(i + 1, d))
    const test: ExerciseSet = { sessionId: 1, exerciseId: 'finger-test', setNumber: 1, durationSec: 6, loadKg: 50, variant: '4 doigts semi-arqué' }
    // Test 29 days ago: no new test due anyway; check the deload loads.
    const r = recommend(input({ sessions, sets: [test] }), 'maxStrength')
    expect(r.plan!.deload).toBe(true)
    const hangs = works(r.plan!.steps).filter((s) => s.exerciseId === 'max-nohang')
    // Normal session fitted to 30 min has 3 sets: the deload does 2.
    expect(hangs.length).toBe(2)
    const normal = suggest(EXERCISES.find((e) => e.id === 'max-nohang')!, input({ sessions, sets: [test] })).loadByVariant!['4 doigts semi-arqué']
    expect(hangs[0].loadKg).toBe(Math.round(normal * 0.9 * 2) / 2)
    expect(works(r.plan!.steps).some((s) => s.exerciseId === 'finger-test' || s.exerciseId === 'repeater-nohang')).toBe(false)
  })

  it('weighted pull-ups back off only after 3 stalled sessions (docs/research.md)', () => {
    const ex = EXERCISES.find((e) => e.id === 'weighted-pullup')!
    const s = (id: number, d: number) => strength(id, d)
    const failed = (sessionId: number): ExerciseSet => ({ sessionId, exerciseId: 'weighted-pullup', setNumber: 1, reps: 2, loadKg: 20, rir: 0 })
    const two = suggest(ex, input({ sessions: [s(1, 6), s(2, 2)], sets: [failed(1), failed(2)] }))
    expect(two.loadKg).toBe(20)
    const three = suggest(ex, input({ sessions: [s(1, 10), s(2, 6), s(3, 2)], sets: [failed(1), failed(2), failed(3)] }))
    expect(three.loadKg).toBe(17.5)
  })

  it('simulation with a 3-week break: never two deloads less than 21 days apart', () => {
    const sessions: ActivitySession[] = []
    const sets: ExerciseSet[] = []
    let id = 1
    const start = new Date('2026-06-01T18:00:00')
    const starts: number[] = []
    let prev = false
    for (let d = 0; d < 16 * 7; d++) {
      const now = new Date(start.getTime() + d * 86400000)
      const inp: EngineInput = { now, sessions, sets, wellness: [], planned: [], profile: withScale, rules: DEFAULT_RULES, exercises: EXERCISES }
      const dl = deloadStatus(inp).active
      if (dl && !prev) starts.push(d)
      prev = dl
      if (d >= 42 && d < 63) continue // 3-week break
      const r = recommend(inp)
      if (r.focus === 'climbing') {
        const t = r.climb!.type
        sessions.push({ id: id++, date: now.toISOString(), type: 'climbing', durationMin: 100, rpe: 7, pain: [], deload: dl || undefined, climbing: { sessionType: PLAN_TO_SESSION_TYPE[t], plan: t, fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true } })
      } else if (r.plan) {
        const sid = id++
        sessions.push({ id: sid, date: now.toISOString(), type: r.focus === 'lightFingers' ? 'fingersLight' : 'training', focus: r.focus, durationMin: r.plan.estimatedMin, rpe: 7, pain: [], deload: r.plan.deload })
        for (const s of works(r.plan.steps))
          sets.push({ sessionId: sid, exerciseId: s.exerciseId, setNumber: s.setNumber, reps: s.mode === 'reps' ? s.target : s.repeats, durationSec: s.mode === 'time' ? s.target : undefined, loadKg: s.loadKg ?? (s.exerciseId === 'finger-test' ? 40 : undefined), variant: s.variant, plannedSets: s.totalSets, rir: s.exerciseId === 'weighted-pullup' ? 2 : undefined, feel: 'ok' })
      }
    }
    expect(starts.length).toBeGreaterThanOrEqual(2)
    for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(21)
    // Back from the break (day 63): no deload in the first 3 weeks.
    expect(starts.some((s) => s >= 63 && s < 63 + 21)).toBe(false)
  })
})
