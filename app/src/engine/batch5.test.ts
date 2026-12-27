import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, UserProfile, WorkoutStep } from '../domain/types'
import type { EngineInput } from './context'
import { levelStats } from './climbing'
import { generatePlan } from './generator'
import { sessionGains } from './gains'
import { recommend, weekProgress } from './recommend'
import { computeRecovery } from './recovery'

const NOW = new Date('2026-12-10T18:00:00') // Thursday
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString()
const input = (profile: Partial<UserProfile> = {}, over: Partial<EngineInput> = {}): EngineInput => ({
  now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile: { ...DEFAULT_PROFILE, ...profile }, rules: DEFAULT_RULES, exercises: EXERCISES, ...over,
})
type Work = Extract<WorkoutStep, { kind: 'work' }>
const works = (steps: WorkoutStep[]) => steps.filter((s): s is Work => s.kind === 'work' && s.setNumber > 0)
const plan = (inp: EngineInput, focus: 'maxStrength' | 'power' | 'lightFingers' = 'maxStrength') => generatePlan(focus, inp, computeRecovery(inp))

describe('pull-up level as a safeguard', () => {
  it('fewer than 6 pull-ups: negatives (or band-assisted with a band), never added load', () => {
    const p = plan(input({ maxPullups: 3, equipment: ['pullupBar', 'weights', 'floor'] })).plan!
    const pull = works(p.steps).filter((s) => s.exerciseId === 'pullup-base')
    expect(pull.length).toBeGreaterThan(0)
    expect(pull[0].levelLabel).toBe('Négatives 5 s')
    expect(works(p.steps).some((s) => s.exerciseId === 'weighted-pullup')).toBe(false)
    const band = plan(input({ maxPullups: 3, equipment: ['pullupBar', 'band', 'floor'] })).plan!
    expect(works(band.steps).find((s) => s.exerciseId === 'pullup-base')?.levelLabel).toBe('Assistées à l’élastique')
  })

  it('6 to 10: bodyweight pull-ups 4 x (max - 3); above 10: added load', () => {
    const p = plan(input({ maxPullups: 8, equipment: ['pullupBar', 'weights', 'floor'] })).plan!
    const pull = works(p.steps).filter((s) => s.exerciseId === 'pullup-base')
    expect(pull[0].target).toBe(5)
    expect(pull[0].levelLabel).toBe('Strictes au poids du corps')
    expect(p.notes.join(' ')).toMatch(/Moins de 10 tractions/)
    const heavy = plan(input({ maxPullups: 11, equipment: ['pullupBar', 'weights', 'floor'] })).plan!
    expect(works(heavy.steps).some((s) => s.exerciseId === 'weighted-pullup')).toBe(true)
  })

  it('power needs 12 strict pull-ups', () => {
    expect(plan(input({ maxPullups: 10 }), 'power').plan).toBeUndefined()
    expect(recommend(input({ maxPullups: 10 }), 'power').warnings.join(' ')).toMatch(/12 tractions/)
    expect(plan(input({ maxPullups: 14 }), 'power').plan).toBeDefined()
  })
})

describe('under 18', () => {
  it('no max finger work, no test, no added load', () => {
    const p = plan(input({ under18: true })).plan
    const ids = p ? works(p.steps).map((s) => s.exerciseId) : []
    for (const id of ['max-nohang', 'repeater-nohang', 'finger-test', 'weighted-pullup']) expect(ids).not.toContain(id)
    expect(weekProgress(input({ under18: true })).fingers.target).toBe(0)
  })
})

describe('messages without a Penta', () => {
  it('says what is missing, and no scale hint without a Penta', () => {
    const noPenta = input({ equipment: ['pullupBar', 'weights', 'floor'] })
    expect(plan(noPenta, 'lightFingers').reason).toBe('Pas de no-hang léger : pas de matériel doigts coché (Penta).')
    expect(plan(noPenta).plan!.notes.join(' ')).not.toMatch(/Balance/)
  })
})

describe('gains of the day and weekly gauge', () => {
  const s = (id: number, h: number, extra: Partial<ActivitySession> = {}): ActivitySession => ({ id, date: ago(h), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [], ...extra })
  it('compares pull-ups with the last session and flags a 1RM record', () => {
    const prev: ExerciseSet[] = [1, 2, 3].map((n) => ({ sessionId: 1, exerciseId: 'weighted-pullup', setNumber: n, reps: 5, loadKg: 10, rir: 1 }))
    const inp = input({}, { sessions: [s(1, 48)], sets: prev })
    const today = [1, 2, 3].map((n) => ({ exerciseId: 'weighted-pullup', setNumber: n, reps: 4, loadKg: 12.5, rir: 2 }))
    const g = sessionGains(inp, today, 70)
    expect(g[0]).toMatch(/^Tractions 3×4 à \+12,5 kg, \+2,5 kg vs mardi$/)
    expect(g[1]).toMatch(/^Record : 1RM estimé/)
  })

  it('counts the calendar week (Monday to now)', () => {
    const sessions = [s(1, 48), s(2, 24 * 5), { ...s(3, 30), type: 'climbing' as const, focus: 'climbing' as const }]
    const w = weekProgress(input({}, { sessions }))
    expect(w.prep.done).toBe(1) // Tuesday counts, last Saturday does not
    expect(w.climb.done).toBe(1)
  })

  it('flash rate per level over 4 weeks', () => {
    const climb: ActivitySession = {
      id: 9, date: ago(72), type: 'climbing', durationMin: 90, rpe: 7, pain: [],
      climbing: { sessionType: 'volume', plan: 'volume', scale: 'climbup', fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true, blocs: [
        { level: 'rouge', attempts: 1, sent: true }, { level: 'rouge', attempts: 3, sent: true }, { level: 'rouge', attempts: 2, sent: false }, { level: 'blanc', attempts: 4, sent: false },
      ] },
    }
    const st = levelStats(input({}, { sessions: [climb] }), 28, 0)
    expect(st.rouge).toEqual({ tried: 3, flashes: 1, sends: 2, attemptsOnSends: 4, projectSends: 0, repeats: 0 })
    expect(st.blanc.tried).toBe(1)
  })
})
