import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES, EXERCISE_BY_ID } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, WorkoutStep } from '../domain/types'
import type { EngineInput } from './context'
import { competes, planSeconds } from './generator'
import { suggest } from './progression'
import { recommend } from './recommend'

const NOW = new Date('2026-12-08T18:00:00') // Tuesday
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString()
const noScale = { ...DEFAULT_PROFILE, equipment: DEFAULT_PROFILE.equipment.filter((e) => e !== 'scale') }
const withScale = { ...DEFAULT_PROFILE, equipment: [...noScale.equipment, 'scale' as const] }
const input = (over: Partial<EngineInput> = {}): EngineInput => ({
  now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile: withScale, rules: DEFAULT_RULES, exercises: EXERCISES, ...over,
})
type Work = Extract<WorkoutStep, { kind: 'work' }>
const works = (steps: WorkoutStep[]) => steps.filter((s): s is Work => s.kind === 'work')

/** A finger test 4 days ago (reference 60 kg on 4 fingers) so the max hangs have a target load. */
const testSession: ActivitySession = { id: 1, date: ago(96), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [] }
const testSets: ExerciseSet[] = [{ sessionId: 1, exerciseId: 'finger-test', setNumber: 1, durationSec: 7, loadKg: 60, variant: '4 doigts semi-arqué' }]

describe('rest filling (idle time)', () => {
  for (const [label, profile] of [['without scale', noScale], ['with scale', withScale]] as const) {
    it(`30-min max strength plan ${label}: real idle < 55 % (was ~70 % with transitions), fits the budget`, () => {
      const plan = recommend(input({ profile: { ...profile, sessionMaxMin: 30 } }), 'maxStrength').plan!
      const total = planSeconds(plan.steps, EXERCISE_BY_ID)
      // Transitions (≤ 20 s) are moving to the next station, not waiting.
      const idle = plan.steps.reduce((t, s) => t + (s.kind === 'rest' && s.sec > 20 ? s.sec : 0), 0)
      expect(idle / total).toBeLessThan(0.55)
      const allRests = plan.steps.reduce((t, s) => t + (s.kind === 'rest' ? s.sec : 0), 0)
      expect(allRests / total).toBeLessThan(0.62)
      expect(total).toBeLessThanOrEqual(30 * 60 + 60)
      expect(plan.estimatedMin).toBe(Math.round(total / 60))
    })
  }

  it('long rests take up to 2 fillers and keep 90 s of real rest before max sets', () => {
    const plan = recommend(input({ profile: noScale }), 'maxStrength').plan!
    const s = plan.steps
    const first = s.findIndex((x) => x.kind === 'work' && x.exerciseId === 'max-nohang' && x.setNumber === 1)
    const second = s.findIndex((x) => x.kind === 'work' && x.exerciseId === 'max-nohang' && x.setNumber === 2)
    const between = s.slice(first + 1, second)
    expect(works(between).filter((w) => w.filler).length).toBe(2)
    const last = between[between.length - 1]
    expect(last.kind === 'rest' && last.sec).toBeGreaterThanOrEqual(90)
  })

  it('wrist extensions fill pull rests but never finger rests', () => {
    const wrist = EXERCISE_BY_ID['wrist-extension']
    expect(wrist.fillerOk).toBe(true)
    expect(competes(EXERCISE_BY_ID['weighted-pullup'], wrist)).toBe(false)
    expect(competes(EXERCISE_BY_ID['max-nohang'], wrist)).toBe(true)
  })

  it('short mobility fillers have no grip and a how-to', () => {
    const mob = EXERCISES.filter((e) => e.tags.includes('mobilite'))
    expect(mob.length).toBeGreaterThanOrEqual(4)
    for (const e of mob) {
      expect(e.workSec).toBeLessThanOrEqual(60)
      expect(e.structures.fingers ?? 0).toBe(0)
      expect(e.fillerOk).toBe(true)
    }
  })
})

describe('finger safety', () => {
  it('stepped finger warm-up before max hangs: 4 × 7 s at rising loads', () => {
    const plan = recommend(input({ sessions: [testSession], sets: testSets }), 'maxStrength').plan!
    const firstMax = plan.steps.findIndex((x) => x.kind === 'work' && x.exerciseId === 'max-nohang' && x.setNumber > 0)
    expect(firstMax).toBeGreaterThan(0)
    const warm = works(plan.steps.slice(0, firstMax)).filter((w) => w.exerciseId === 'light-nohang')
    expect(warm.map((w) => w.target)).toEqual([7, 7, 7, 7])
    expect(warm.every((w) => w.setNumber === 0)).toBe(true)
    const loads = warm.map((w) => w.loadKg!)
    expect(loads.every((l) => l != null)).toBe(true)
    expect([...loads].sort((a, b) => a - b)).toEqual(loads)
    expect(loads[3]).toBeLessThan(suggest(EXERCISE_BY_ID['max-nohang'], input({ sessions: [testSession], sets: testSets })).loadByVariant!['4 doigts semi-arqué'])
  })

  it('the max test adds 2 × 5 s at 90 % and 3 min before the first attempt', () => {
    // First test at the 3rd finger session: 2 sessions of max hangs before.
    const hangs = [240, 150].map((h, i): ActivitySession => ({ id: 20 + i, date: ago(h), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 7, pain: [] }))
    const hangSets = hangs.map((s): ExerciseSet => ({ sessionId: s.id!, exerciseId: 'max-nohang', setNumber: 1, durationSec: 10, variant: '4 doigts semi-arqué' }))
    const plan = recommend(input({ sessions: hangs, sets: hangSets }), 'maxStrength').plan!
    const firstTest = plan.steps.findIndex((x) => x.kind === 'work' && x.exerciseId === 'finger-test')
    expect(firstTest).toBeGreaterThan(0)
    const warm = works(plan.steps.slice(0, firstTest)).filter((w) => w.exerciseId === 'light-nohang')
    expect(warm.map((w) => w.target)).toEqual([7, 7, 7, 7, 5, 5])
    const tail = plan.steps.slice(plan.steps.indexOf(warm[5]) + 1, firstTest)
    expect(planSeconds(tail, EXERCISE_BY_ID)).toBeGreaterThanOrEqual(180)
  })

  it('weighted pull-ups ramp at 50 % × 3 then 75 % × 2', () => {
    const plan = recommend(input({ profile: noScale }), 'maxStrength').plan!
    const ramp = works(plan.steps).filter((w) => w.exerciseId === 'weighted-pullup' && w.setNumber === 0)
    expect(ramp.map((w) => w.target)).toEqual([3, 2])
  })

  it('light no-hang: no 2-finger grips by default, ~35 % of the reference, one set less in deload', () => {
    const light = EXERCISE_BY_ID['light-nohang']
    expect(light.variants!.map((v) => v.label)).toEqual(['4 doigts', '3 doigts'])
    const sug = suggest(light, input({ sessions: [testSession], sets: testSets }))
    expect(sug.loadByVariant!['4 doigts']).toBe(21)

    const normal = recommend(input(), 'lightFingers').plan!
    const mainSets = (p: typeof normal) => works(p.steps).filter((w) => w.exerciseId === 'light-nohang' && w.setNumber > 0).length
    expect(mainSets(normal)).toBe(light.defaultSets)
    // Week 5 of the cycle: 3 strength sessions, the first 4 weeks ago.
    const old = [29, 22, 15, 8].map((d, i): ActivitySession => ({ id: 10 + i, date: ago(d * 24), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 7, pain: [] }))
    const deload = recommend(input({ sessions: old }), 'lightFingers').plan!
    expect(mainSets(deload)).toBe(light.defaultSets - 1)
  })
})
