import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES, EXERCISE_BY_ID } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, ExerciseSet, WellnessEntry } from '../domain/types'
import type { EngineInput } from './context'
import { competes } from './generator'
import { suggest } from './progression'
import { recommend } from './recommend'
import { computeRecovery, recoveryMap } from './recovery'

const NOW = new Date('2026-12-07T18:00:00')
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString()

function input(over: Partial<EngineInput> = {}): EngineInput {
  return {
    now: NOW,
    sessions: [],
    sets: [],
    wellness: [],
    planned: [],
    profile: DEFAULT_PROFILE,
    rules: DEFAULT_RULES,
    exercises: EXERCISES,
    ...over,
  }
}

const hardClimb = (id: number, h: number): ActivitySession => ({
  id,
  date: ago(h),
  type: 'climbing',
  durationMin: 120,
  rpe: 8,
  pain: [],
  climbing: { sessionType: 'force', fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true },
})

describe('recommendation engine', () => {
  it('fresh user: climbing first (coach picks the days), else a max strength session that fits the time budget', () => {
    const first = recommend(input())
    expect(first.focus).toBe('climbing')
    expect(first.climb?.type).toBe('limit')
    const r = recommend(input(), undefined, { noClimbToday: true })
    expect(r.focus).toBe('maxStrength')
    expect(r.plan).toBeDefined()
    expect(r.plan!.estimatedMin).toBeLessThanOrEqual(DEFAULT_PROFILE.sessionMaxMin + 2)
    const ids = r.plan!.steps.filter((s) => s.kind === 'work').map((s) => (s.kind === 'work' ? s.exerciseId : ''))
    expect(ids).toContain('weighted-pullup')
    // rest periods are filled
    expect(r.plan!.steps.some((s) => s.kind === 'work' && s.filler)).toBe(true)
  })

  it('never fills pull-up rests with grip exercises', () => {
    const main = EXERCISE_BY_ID['weighted-pullup']
    for (const id of ['hanging-knee-raise', 'grip-ring', 'scap-pullup', 'light-nohang']) {
      expect(competes(main, EXERCISE_BY_ID[id])).toBe(true)
    }
    expect(competes(main, EXERCISE_BY_ID['pushup'])).toBe(false)
    expect(competes(main, EXERCISE_BY_ID['hollow-body'])).toBe(false)
  })

  it('no hard finger work the day after hard bouldering', () => {
    const r = recommend(input({ sessions: [hardClimb(1, 16)] }))
    expect(['complementary', 'activeRecovery', 'rest']).toContain(r.focus)
    const rec = recoveryMap(computeRecovery(input({ sessions: [hardClimb(1, 16)] })))
    expect(rec.fingers.status).not.toBe('available')
    const forced = recommend(input({ sessions: [hardClimb(1, 16)] }), 'maxStrength')
    const ids = forced.plan?.steps.map((s) => (s.kind === 'work' ? s.exerciseId : '')) ?? []
    expect(ids).not.toContain('max-nohang')
  })

  it('fingers are available ~2 days after hard bouldering', () => {
    const rec = recoveryMap(computeRecovery(input({ sessions: [hardClimb(1, 52)] })))
    expect(rec.fingers.status).toBe('available')
  })

  it('planned climb today wins', () => {
    const r = recommend(input({ planned: [{ date: '2026-12-07' }] }))
    expect(r.focus).toBe('climbing')
  })

  it('finger pain blocks every finger exercise and warns', () => {
    const w: WellnessEntry = { date: ago(30), pain: [{ structure: 'fingers', level: 2 }] }
    const r = recommend(input({ wellness: [w] }))
    expect(r.warnings.join(' ')).toMatch(/Douleur/)
    const ids = r.plan?.steps.map((s) => (s.kind === 'work' ? s.exerciseId : '')) ?? []
    expect(ids).not.toContain('max-nohang')
    expect(ids).not.toContain('light-nohang')
    expect(ids).not.toContain('weighted-pullup') // hanging on a bar loads the fingers
    // resolved pain clears the alert
    const ok: WellnessEntry = { date: ago(1), pain: [], painResolved: ['fingers'] }
    const rec = recoveryMap(computeRecovery(input({ wellness: [w, ok] })))
    expect(rec.fingers.status).not.toBe('pain')
  })

  it('weighted pull-up double progression', () => {
    const s: ActivitySession = { id: 5, date: ago(72), type: 'training', durationMin: 25, rpe: 8, pain: [], focus: 'maxStrength' }
    const sets: ExerciseSet[] = [1, 2, 3, 4].map((n) => ({ sessionId: 5, exerciseId: 'weighted-pullup', setNumber: n, reps: 5, loadKg: 10, rir: 1 }))
    const sug = suggest(EXERCISE_BY_ID['weighted-pullup'], input({ sessions: [s], sets }))
    expect(sug.loadKg).toBe(12.5)
    expect(sug.target).toBe(3)
    const fail = sets.map((x, i) => ({ ...x, reps: i === 3 ? 2 : 4 }))
    const sug2 = suggest(EXERCISE_BY_ID['weighted-pullup'], input({ sessions: [s], sets: fail }))
    expect(sug2.loadKg).toBe(10)
  })

  it('does not recommend heavy work the day before a planned climb', () => {
    const r = recommend(input({ planned: [{ date: '2026-12-08' }] }))
    expect(r.focus).not.toBe('maxStrength')
    expect(r.focus).not.toBe('power')
  })

  it('light no-hang does not block weighted pull-ups', () => {
    const s: ActivitySession = { id: 9, date: ago(1), type: 'fingersLight', durationMin: 10, rpe: 3, pain: [], focus: 'lightFingers' }
    const sets: ExerciseSet[] = ['4 doigts', '3 doigts'].map((v, i) => ({ sessionId: 9, exerciseId: 'light-nohang', setNumber: i + 1, reps: 6, durationSec: 10, variant: v }))
    const r = recommend(input({ sessions: [s], sets }), 'maxStrength')
    const ids = r.plan?.steps.map((x) => (x.kind === 'work' ? x.exerciseId : '')) ?? []
    expect(ids).toContain('weighted-pullup')
  })

  it('light fingers respect the minimum spacing', () => {
    const s: ActivitySession = { id: 9, date: ago(3), type: 'fingersLight', durationMin: 10, rpe: 3, pain: [], focus: 'lightFingers' }
    const r = recommend(input({ sessions: [s] }), 'lightFingers')
    expect(r.warnings.join(' ')).toMatch(/pas le choix recommandé/)
  })
})

describe('deload', () => {
  it('cuts volume every 5th week', () => {
    const sessions: ActivitySession[] = [29, 22, 15, 8, 3].map((d, i) => ({ id: i + 1, date: ago(24 * d), type: 'training', durationMin: 25, rpe: 8, pain: [], focus: 'maxStrength' }))
    const r = recommend(input({ sessions }), 'maxStrength')
    const pullSets = r.plan!.steps.filter((s) => s.kind === 'work' && s.exerciseId === 'weighted-pullup' && s.setNumber > 0).length
    expect(pullSets).toBe(2)
    expect(r.explanation.join(' ')).toMatch(/décharge/)
  })
})

describe('catalogue', () => {
  it('every exercise has a how-to', async () => {
    const { HOWTO } = await import('../data/howto')
    for (const e of EXERCISES) expect(HOWTO[e.id], e.id).toBeDefined()
  })
})

describe('feel-based progression', () => {
  const s: ActivitySession = { id: 7, date: ago(48), type: 'training', durationMin: 18, rpe: 6, pain: [], focus: 'complementary' }
  const mk = (exerciseId: string, v: Partial<ExerciseSet>) => [1, 2, 3].map((n) => ({ sessionId: 7, exerciseId, setNumber: n, ...v }))
  it('too hard at the bottom of the range drops one level', () => {
    const sets = mk('hollow-body', { durationSec: 20, feel: 'hard' })
    const sug = suggest(EXERCISE_BY_ID['hollow-body'], input({ sessions: [s], sets }))
    expect(sug.level).toBe(2) // from "complet" (3) to "jambes tendues, bras le long du corps"
  })
  it('too easy jumps faster then moves to the next level', () => {
    const sets = mk('pushup', { reps: 10, feel: 'easy', level: 1 })
    const sug = suggest(EXERCISE_BY_ID['pushup'], input({ sessions: [s], sets }))
    expect(sug.target).toBe(13)
    const top = mk('pushup', { reps: 14, feel: 'easy', level: 1 })
    expect(suggest(EXERCISE_BY_ID['pushup'], input({ sessions: [s], sets: top })).level).toBe(2)
  })
  it('ok keeps the slow progression', () => {
    const sets = mk('dead-bug', { reps: 8, feel: 'ok', level: 1 })
    const sug = suggest(EXERCISE_BY_ID['dead-bug'], input({ sessions: [s], sets }))
    expect(sug.target).toBe(9)
    expect(sug.level).toBe(1)
  })
})

describe('equipment', () => {
  it('hanging Penta replaces the pull-up bar for pull-ups', () => {
    const profile = { ...DEFAULT_PROFILE, equipment: DEFAULT_PROFILE.equipment.filter((e) => e !== 'pullupBar') }
    const r = recommend(input({ profile }), 'maxStrength')
    const steps = r.plan!.steps.filter((s) => s.kind === 'work' && s.exerciseId === 'weighted-pullup' && s.setNumber > 0)
    expect(steps.length).toBeGreaterThan(0)
    expect(steps[0].kind === 'work' && steps[0].note).toMatch(/Penta/)
    const none = recommend(input({ profile: { ...profile, equipment: profile.equipment.filter((e) => e !== 'pentaHang') } }), 'maxStrength')
    const ids = none.plan?.steps.map((s) => (s.kind === 'work' ? s.exerciseId : '')) ?? []
    expect(ids).not.toContain('weighted-pullup')
  })
})

describe('finger test and repeaters (Devise 2022)', () => {
  const withScale = { ...DEFAULT_PROFILE, equipment: [...DEFAULT_PROFILE.equipment, 'scale' as const] }
  const work = (r: ReturnType<typeof recommend>) =>
    (r.plan?.steps ?? []).flatMap((s) => (s.kind === 'work' && s.setNumber > 0 ? [s] : []))
  const testSession = (id: number, h: number): [ActivitySession, ExerciseSet[]] => [
    { id, date: ago(h), type: 'training', durationMin: 20, rpe: 8, pain: [], focus: 'maxStrength' },
    [
      { sessionId: id, exerciseId: 'finger-test', setNumber: 1, durationSec: 6, variant: '4 doigts semi-arqué', loadKg: 40 },
      { sessionId: id, exerciseId: 'finger-test', setNumber: 2, durationSec: 6, variant: '3 doigts tendu', loadKg: 30 },
    ],
  ]
  const maxHang = (id: number, h: number): [ActivitySession, ExerciseSet[]] => [
    { id, date: ago(h), type: 'training', durationMin: 20, rpe: 8, pain: [], focus: 'maxStrength' },
    [1, 2].map((n) => ({ sessionId: id, exerciseId: 'max-nohang', setNumber: n, durationSec: 10, variant: n === 1 ? '4 doigts semi-arqué' : '3 doigts tendu', loadKg: n === 1 ? 34 : 25.5 })),
  ]
  const build = (...xs: [ActivitySession, ExerciseSet[]][]) => ({ sessions: xs.map((x) => x[0]), sets: xs.flatMap((x) => x[1]) })

  it('asks for a reference test at the 3rd finger session when a scale is available', () => {
    const first = recommend(input({ profile: withScale }), 'maxStrength')
    expect(work(first).some((s) => s.exerciseId === 'finger-test')).toBe(false)
    expect(first.plan!.notes.join(' ')).toMatch(/3e séance doigts/)
    const r = recommend(input({ profile: withScale, ...build(maxHang(2, 24 * 10), maxHang(3, 24 * 6)) }), 'maxStrength')
    expect(work(r).some((s) => s.exerciseId === 'finger-test')).toBe(true)
    const none = recommend(input({ profile: { ...DEFAULT_PROFILE, equipment: DEFAULT_PROFILE.equipment.filter((e) => e !== 'scale') } }), 'maxStrength')
    expect(work(none).some((s) => s.exerciseId === 'finger-test')).toBe(false)
    expect(none.plan!.notes.join(' ')).toMatch(/Balance/)
  })

  it('max hangs are set at 85 % of the last test', () => {
    const r = recommend(input({ profile: withScale, ...build(testSession(1, 24 * 10)) }), 'maxStrength')
    const hangs = work(r).filter((s) => s.exerciseId === 'max-nohang')
    expect(hangs.find((s) => s.variant === '4 doigts semi-arqué')?.loadKg).toBe(34)
    expect(hangs.find((s) => s.variant === '3 doigts tendu')?.loadKg).toBe(25.5)
  })

  it('every third finger session is repeaters at 80 %, with rests filled', () => {
    const data = build(testSession(1, 24 * 20), maxHang(2, 24 * 13), maxHang(3, 24 * 6))
    const r = recommend(input({ profile: withScale, ...data }), 'maxStrength')
    const steps = r.plan!.steps
    const reps = work(r).filter((s) => s.exerciseId === 'repeater-nohang')
    expect(reps.length).toBe(2)
    expect(reps[0].loadKg).toBe(32)
    expect(reps[0].repeats).toBe(12)
    // the 6 min rest between the two repeater sets is filled: no idle block over 2.5 min
    const a = steps.indexOf(reps[0])
    const b = steps.indexOf(reps[1])
    const between = steps.slice(a + 1, b)
    expect(between.filter((s) => s.kind === 'work').length).toBeGreaterThanOrEqual(2)
    expect(Math.max(...between.map((s) => (s.kind === 'rest' ? s.sec : 0)))).toBeLessThanOrEqual(150)
  })
})

describe('guided bouldering', async () => {
  const { chooseClimbType, climbGuide, effectiveLevel, levelUpSuggestion, openProjects, PLAN_TO_SESSION_TYPE } = await import('./climbing')
  const climb = (id: number, h: number, plan: 'limit' | 'mixed' | 'volume' | 'technique', blocs: import('../domain/types').BoulderLog[] = []): ActivitySession => ({
    id,
    date: ago(h),
    type: 'climbing',
    durationMin: 100,
    rpe: plan === 'limit' || plan === 'mixed' ? 8 : 6,
    pain: [],
    climbing: { sessionType: PLAN_TO_SESSION_TYPE[plan], plan, scale: 'climbup', blocs, fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true },
  })
  const type = (sessions: ActivitySession[]) => {
    const inp = input({ sessions })
    return chooseClimbType(inp, computeRecovery(inp)).type
  }

  it('fresh climber gets a limit session on red and white (Climb Up)', () => {
    expect(type([])).toBe('limit')
    const g = climbGuide('limit', input())
    expect(g.targetLevels.map((l) => l.id)).toEqual(['rouge'])
    expect(g.restSec).toBe(180)
  })

  it('volume less than 60 h after a limit session, mixed 60-100 h after it, limit again after a mixed one', () => {
    expect(type([climb(1, 40, 'limit')])).toBe('volume')
    expect(type([climb(1, 72, 'limit')])).toBe('mixed')
    expect(type([climb(1, 96, 'volume'), climb(2, 200, 'limit')])).toBe('limit')
    expect(type([climb(1, 72, 'mixed'), climb(2, 168, 'limit')])).toBe('limit')
  })

  it('never more than 2 limit sessions in 7 days', () => {
    expect(type([climb(1, 72, 'limit'), climb(2, 150, 'limit')])).toBe('volume')
  })

  it('proposes the next level after 5 sends over 3 sessions (never applied by itself), and follows named projects', () => {
    const blocs = [
      { level: 'blanc', label: 'Toit jaune', attempts: 6, sent: false },
      { level: 'blanc', attempts: 3, sent: true },
      { level: 'blanc', attempts: 2, sent: true },
    ]
    expect(levelUpSuggestion(input({ sessions: [climb(1, 100, 'limit', blocs)] }))).toBeUndefined()
    const more = [climb(1, 100, 'limit', blocs), climb(2, 300, 'limit', [{ level: 'blanc', attempts: 4, sent: true }])]
    // 3 sends over 2 sessions: not yet.
    expect(levelUpSuggestion(input({ sessions: more }))).toBeUndefined()
    const five = [...more, climb(4, 500, 'mixed', [{ level: 'blanc', attempts: 1, sent: true }, { level: 'blanc', attempts: 2, sent: true }])]
    expect(levelUpSuggestion(input({ sessions: five }))?.id).toBe('blanc')
    // The guided sessions keep aiming at the validated level.
    expect(effectiveLevel(input({ sessions: five })).id).toBe('rouge')
    // Sends before the level was last set do not count.
    expect(levelUpSuggestion(input({ sessions: five, profile: { ...DEFAULT_PROFILE, levelSetAt: ago(200) } }))).toBeUndefined()
    const p = openProjects(input({ sessions: more }))
    expect(p.map((x) => x.label)).toEqual(['Toit jaune'])
    const sent = [...more, climb(3, 50, 'limit', [{ level: 'blanc', label: 'toit jaune', attempts: 1, sent: true }])]
    expect(openProjects(input({ sessions: sent }))).toEqual([])
  })
})

describe('free weekly training target', async () => {
  const { trainingTarget, TRAINING_AUTO } = await import('./recommend')
  it('adapts to how much the user climbs', () => {
    const p = (weeklyClimbing: number) => input({ profile: { ...DEFAULT_PROFILE, weeklyTraining: TRAINING_AUTO, weeklyClimbing } })
    expect(trainingTarget(p(0), 0)).toBe(3)
    expect(trainingTarget(p(1), 0)).toBe(3)
    expect(trainingTarget(p(1), 2)).toBe(2) // climbed more than planned this week
    expect(trainingTarget(p(2), 0)).toBe(2)
    expect(trainingTarget(p(3), 0)).toBe(1) // pre-climb blocks bring the second finger dose
    expect(trainingTarget(input({ profile: { ...DEFAULT_PROFILE, weeklyTraining: 4 } }), 3)).toBe(4)
  })
})
