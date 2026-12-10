import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES, EXERCISE_BY_ID } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, WellnessEntry, WorkoutStep } from '../domain/types'
import { chooseClimbType, climbGuide } from './climbing'
import type { EngineInput } from './context'
import { lastHardClimbHours } from './fingers'
import { exerciseBlocker, generatePreClimb } from './generator'
import { activePain, repriseFor } from './pain'
import { suggest } from './progression'
import { recommend } from './recommend'
import { computeRecovery, recoveryMap } from './recovery'

const NOW = new Date('2026-12-08T18:00:00')
const D = 24
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString()
const profile = { ...DEFAULT_PROFILE, equipment: [...DEFAULT_PROFILE.equipment.filter((e) => e !== 'scale'), 'scale' as const] }
const input = (over: Partial<EngineInput> = {}): EngineInput => ({
  now: NOW, sessions: [], sets: [], wellness: [], planned: [], profile, rules: DEFAULT_RULES, exercises: EXERCISES, ...over,
})
const at = (i: EngineInput, h: number): EngineInput => ({ ...i, now: new Date(NOW.getTime() + h * 3600_000) })
type Work = Extract<WorkoutStep, { kind: 'work' }>
const works = (steps: WorkoutStep[] = []) => steps.filter((s): s is Work => s.kind === 'work').map((w) => w.exerciseId)

const MAX_IDS = ['max-nohang', 'repeater-nohang', 'finger-test']

/** Pre-injury history: a finger test (60 kg) and two clean max hang sessions at 51 kg, 40+ days ago. */
function history() {
  const sessions: ActivitySession[] = [
    { id: 1, date: ago(50 * D), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [] },
    { id: 2, date: ago(46 * D), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [] },
    { id: 3, date: ago(43 * D), type: 'training', focus: 'maxStrength', durationMin: 30, rpe: 8, pain: [] },
  ]
  const sets: ExerciseSet[] = [
    { sessionId: 1, exerciseId: 'finger-test', setNumber: 1, durationSec: 7, loadKg: 60, variant: '4 doigts semi-arqué' },
    ...[2, 3].flatMap((id) => [1, 2, 3].map((n) => ({ sessionId: id, exerciseId: 'max-nohang', setNumber: n, durationSec: 10, loadKg: 51, variant: '4 doigts semi-arqué', plannedSets: 3 }))),
  ]
  return { sessions, sets }
}

/** Finger pain from day -40 to day -resolvedDaysAgo, peak `peak`. */
function fingerEpisode(resolvedDaysAgo: number, peak = 4, onsetDaysAgo = resolvedDaysAgo + 5): WellnessEntry[] {
  return [
    { date: ago(onsetDaysAgo * D), pain: [{ structure: 'fingers', level: peak }] },
    { date: ago(resolvedDaysAgo * D), pain: [], painResolved: ['fingers'] },
  ]
}

describe('pain episodes', () => {
  it('"still there" keeps the onset date and counts days since onset', () => {
    const wellness: WellnessEntry[] = [
      { date: ago(10 * D), pain: [{ structure: 'elbowFlexors', level: 3 }] },
      { date: ago(2 * D), pain: [{ structure: 'elbowFlexors', level: 3 }] },
    ]
    const p = activePain(input({ wellness })).get('elbowFlexors')!
    expect(p.onset).toBe(ago(10 * D))
    expect(p.days).toBe(10)
  })

  it('return lasts 14 days, 21 if the peak was >= 5 or the episode lasted > 7 days', () => {
    expect(repriseFor(input({ wellness: fingerEpisode(1, 3) }), 'fingers')!.totalDays).toBe(14)
    expect(repriseFor(input({ wellness: fingerEpisode(1, 5) }), 'fingers')!.totalDays).toBe(21)
    expect(repriseFor(input({ wellness: fingerEpisode(1, 3, 10) }), 'fingers')!.totalDays).toBe(21)
    expect(repriseFor(input({ wellness: fingerEpisode(15, 3) }), 'fingers')).toBeUndefined()
  })

  it('"slight discomfort" morning check restarts the return; "pain" reopens the episode', () => {
    const base = fingerEpisode(8, 3)
    const mild = [...base, { date: ago(1 * D), pain: [], painCheck: { structure: 'fingers' as const, answer: 'mild' as const } }]
    expect(repriseFor(input({ wellness: mild }), 'fingers')!.day).toBe(2)
    const pain = [...base, { date: ago(1 * D), pain: [{ structure: 'fingers' as const, level: 3 }], painCheck: { structure: 'fingers' as const, answer: 'pain' as const } }]
    expect(activePain(input({ wellness: pain })).has('fingers')).toBe(true)
  })

  it('red flag blocks every exercise on the zone until a medical opinion', () => {
    const wellness: WellnessEntry[] = [{ date: ago(D), pain: [{ structure: 'shoulders', level: 2, redFlags: ['claquement'] }] }]
    const rec = recoveryMap(computeRecovery(input({ wellness })))
    expect(exerciseBlocker(EXERCISE_BY_ID['band-external-rotation'], rec)).toMatch(/drapeau rouge/)
    const cleared = [...wellness, { date: ago(1), pain: [], medicalClearance: ['shoulders' as const] }]
    const rec2 = recoveryMap(computeRecovery(input({ wellness: cleared })))
    expect(exerciseBlocker(EXERCISE_BY_ID['band-external-rotation'], rec2)).toBeNull()
  })

  it('pain <= 2 allows light work on the zone, >= 3 blocks it', () => {
    const w = (level: number): WellnessEntry[] => [{ date: ago(D), pain: [{ structure: 'shoulders', level }] }]
    const light = EXERCISE_BY_ID['band-external-rotation']
    expect(exerciseBlocker(light, recoveryMap(computeRecovery(input({ wellness: w(2) }))))).toBeNull()
    expect(exerciseBlocker(light, recoveryMap(computeRecovery(input({ wellness: w(3) }))))).toMatch(/douleur/)
  })
})

describe('finger return after pain', () => {
  const { sessions, sets } = history()

  it('no max hang, repeater, test, limit or pre-climb in the 7 days after resolution', () => {
    for (let d = 0; d < 7; d++) {
      const i = at(input({ sessions, sets, wellness: fingerEpisode(0, 4) }), d * D + 1)
      const rec = recoveryMap(computeRecovery(i))
      expect(rec.fingers.reprise, `day ${d}`).toBeDefined()
      const plan = recommend(i, 'maxStrength').plan
      for (const id of MAX_IDS) expect(works(plan?.steps)).not.toContain(id)
      expect(chooseClimbType(i, computeRecovery(i)).type).not.toBe('limit')
      expect(generatePreClimb(i, computeRecovery(i))).toBeUndefined()
    }
  })

  it('light no-hang in the first half: 4 fingers only', () => {
    const i = at(input({ sessions, sets, wellness: fingerEpisode(0, 4) }), 2 * D)
    const plan = recommend(i, 'lightFingers').plan!
    const variants = plan.steps.filter((s): s is Work => s.kind === 'work' && s.exerciseId === 'light-nohang').map((s) => s.variant)
    expect(variants.length).toBeGreaterThan(0)
    expect(variants.every((v) => v?.startsWith('4'))).toBe(true)
  })

  it('second half: max hangs at 80 % of the pre-injury load, no repeaters, no test', () => {
    const i = at(input({ sessions, sets, wellness: fingerEpisode(0, 4) }), 9 * D)
    expect(repriseFor(i, 'fingers')!.stage).toBe(2)
    const s = suggest(EXERCISE_BY_ID['max-nohang'], i)
    expect(s.loadByVariant!['4 doigts semi-arqué']).toBe(41)
    const rec = recoveryMap(computeRecovery(i))
    expect(rec.fingers.reprise).toBeDefined()
    const plan = recommend(i, 'maxStrength').plan
    expect(works(plan?.steps)).not.toContain('finger-test')
    expect(works(plan?.steps)).not.toContain('repeater-nohang')
  })

  it('no finger test before day 28 after resolution, then a new test', () => {
    for (const d of [15, 20, 27]) {
      const i = at(input({ sessions, sets, wellness: fingerEpisode(0, 3) }), d * D)
      expect(works(recommend(i, 'maxStrength').plan?.steps)).not.toContain('finger-test')
    }
    const i = at(input({ sessions, sets, wellness: fingerEpisode(0, 3) }), 29 * D)
    expect(works(recommend(i, 'maxStrength').plan?.steps)).toContain('finger-test')
  })

  it('climbing: technique in the first half, levels one step lower, limit only at the end with a good morning check', () => {
    const i1 = at(input({ sessions, sets, wellness: fingerEpisode(0, 3) }), 3 * D)
    expect(chooseClimbType(i1, computeRecovery(i1)).type).toBe('technique')
    const w = fingerEpisode(0, 3)
    const i2 = at(input({ sessions, sets, wellness: w }), 12 * D)
    expect(chooseClimbType(i2, computeRecovery(i2)).type).not.toBe('limit')
    const ok = [...w, { date: new Date(NOW.getTime() + 11.5 * D * 3600_000).toISOString(), pain: [], painCheck: { structure: 'fingers' as const, answer: 'none' as const } }]
    // Easy climbs during the return (otherwise the 55 days without training count as a break).
    const easy = [3, 6, 9].map((d, k): ActivitySession => ({ id: 100 + k, date: new Date(NOW.getTime() + d * D * 3600_000).toISOString(), type: 'climbing', focus: 'climbing', durationMin: 60, rpe: 4, pain: [], climbing: { sessionType: 'technique', plan: 'technique', fingerFeel: 1, forearmFatigue: 2, warmupIncluded: true } }))
    const i3 = at(input({ sessions: [...sessions, ...easy], sets, wellness: ok }), 12 * D)
    expect(chooseClimbType(i3, computeRecovery(i3)).type).toBe('limit')
    expect(climbGuide('volume', i2).cautions?.[0]).toMatch(/Reprise doigts/)
  })
})

describe('arm and shoulder pain on climbing days', () => {
  it('elbow pain 3/10: technique (same threshold as the "zone not loaded" warning)', () => {
    const i = input({ wellness: [{ date: ago(D), pain: [{ structure: 'elbowFlexors', level: 3 }] }] })
    expect(chooseClimbType(i, computeRecovery(i)).type).toBe('technique')
  })

  it('elbow pain <= 2: volume one level lower with a cue, no limit, no pre-climb', () => {
    const i = input({ wellness: [{ date: ago(D), pain: [{ structure: 'elbowFlexors', level: 2 }] }] })
    const c = chooseClimbType(i, computeRecovery(i))
    expect(c.type).toBe('volume')
    expect(climbGuide('volume', i).cautions).toContain('Coude : pas de blocages bras fléchis ni de jetés.')
    const normal = climbGuide('volume', input())
    const capped = climbGuide('volume', i)
    expect(capped.targetLevels[0].id).not.toBe(normal.targetLevels[0].id)
    expect(generatePreClimb(i, computeRecovery(i))).toBeUndefined()
  })

  it('shoulder pain >= 4: technique', () => {
    const i = input({ wellness: [{ date: ago(D), pain: [{ structure: 'shoulders', level: 4 }] }] })
    expect(chooseClimbType(i, computeRecovery(i)).type).toBe('technique')
  })

  it('elbow return: no max or power pull work, loads -20 %', () => {
    const wellness: WellnessEntry[] = [
      { date: ago(6 * D), pain: [{ structure: 'elbowFlexors', level: 3 }] },
      { date: ago(2 * D), pain: [], painResolved: ['elbowFlexors'] },
    ]
    const rec = recoveryMap(computeRecovery(input({ wellness })))
    expect(rec.elbowFlexors.reprise).toBeDefined()
    expect(exerciseBlocker(EXERCISE_BY_ID['weighted-pullup'], rec)).toMatch(/reprise/)
  })

  it('fingers rated 4/5 after a volume session make it a hard climbing day', () => {
    const s: ActivitySession = { id: 9, date: ago(20), type: 'climbing', durationMin: 90, rpe: 5, pain: [], climbing: { sessionType: 'volume', fingerFeel: 4 } }
    expect(lastHardClimbHours(input({ sessions: [s] }))).toBeLessThan(21)
  })
})

describe('"J\'ai mal" during a workout', () => {
  it('removes remaining steps loading the zone and keeps the rest flowing', async () => {
    const { dropZoneSteps } = await import('../lib/painStop')
    const plan = recommend(input(), 'complementary').plan!
    const zones = ['shoulders' as const]
    const out = dropZoneSteps(plan.steps, 0, zones)
    for (const s of out) if (s.kind === 'work') expect(EXERCISE_BY_ID[s.exerciseId].structures.shoulders ?? 0).toBeLessThan(0.1)
    expect(out[out.length - 1]?.kind).not.toBe('rest')
    expect(out.some((s, i) => s.kind === 'rest' && out[i + 1]?.kind === 'rest')).toBe(false)
  })
})
