import { describe, expect, it } from 'vitest'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { EXERCISES } from '../data/exercises'
import { DEFAULT_RULES } from '../data/rules'
import type { ActivitySession, BoulderLog } from '../domain/types'
import { buildClimbSession } from '../lib/climbLog'
import { fingerBenchmark } from './benchmarks'
import { defaultOrigin, levelStats, summarizeBlocs } from './climbing'
import type { EngineInput } from './context'

const NOW = new Date('2026-12-27T17:00:00')
const input = (sessions: ActivitySession[]): EngineInput => ({ now: NOW, sessions, sets: [], wellness: [], planned: [], profile: { ...DEFAULT_PROFILE, gradeScale: 'climbup', currentLevel: 'rouge' }, rules: DEFAULT_RULES, exercises: EXERCISES })
const climb = (blocs: BoulderLog[]): ActivitySession => ({ id: 1, date: new Date(NOW.getTime() - 86400000).toISOString(), type: 'climbing', durationMin: 90, rpe: 7, pain: [], climbing: { sessionType: 'force', plan: 'limit', scale: 'climbup', fingerFeel: 2, forearmFatigue: 3, warmupIncluded: true, blocs } })

describe('new boulder, project or repeat', () => {
  it('advised kind: limit new, volume new below the top and repeat at the top, technique repeat', () => {
    expect(defaultOrigin('limit', true, 4, Infinity)).toBe('new')
    expect(defaultOrigin('volume', false, 3, 4)).toBe('new')
    expect(defaultOrigin('volume', false, 4, 4)).toBe('repeat')
    expect(defaultOrigin('technique', false, 2, Infinity)).toBe('repeat')
    expect(defaultOrigin('mixed', false, 3, Infinity)).toBe('new')
  })
  it('a repeat flash is not a flash, a project sent first go neither', () => {
    const st = levelStats(input([climb([
      { level: 'rouge', attempts: 1, sent: true, origin: 'repeat' },
      { level: 'rouge', attempts: 1, sent: true, origin: 'project' },
      { level: 'rouge', attempts: 1, sent: true, origin: 'new' },
      { level: 'rouge', attempts: 4, sent: false },
    ])]), 28, 0)
    expect(st.rouge).toEqual({ tried: 3, flashes: 1, sends: 2, attemptsOnSends: 2, projectSends: 1, repeats: 1 })
  })
  it('session summary splits the sends', () => {
    const s = summarizeBlocs([{ level: 'rouge', attempts: 1, sent: true, origin: 'repeat' }, { level: 'blanc', attempts: 5, sent: true, origin: 'project' }, { level: 'rouge', attempts: 2, sent: true }], 'climbup')
    expect([s.newSends, s.projectSends, s.repeats, s.hardestSent]).toEqual([1, 1, 1, 'blanc'])
  })
  it('manual log with boulders: grade, attempts and sends come from them', () => {
    const out = buildClimbSession({ date: NOW.toISOString(), durationMin: 120, type: 'force', rpe: 7, fatigueAfter: 3, pain: [], scale: 'climbup', fingerFeel: 2, forearmFatigue: 3, attempts: 99,
      blocs: [{ level: 'rouge', attempts: 3, sent: true, origin: 'new' }, { level: 'blanc', attempts: 4, sent: false, origin: 'project' }] })
    expect(out.climbing?.blocs?.length).toBe(2)
    expect([out.climbing?.attempts, out.climbing?.sends, out.climbing?.gradeMax]).toEqual([7, 1, 'rouge'])
  })
})

describe('finger strength benchmarks', () => {
  it('maps % bodyweight to a grade and the next step', () => {
    expect(fingerBenchmark(120)).toEqual({ grade: '7A', next: { grade: '7A+', pct: 125 } })
    expect(fingerBenchmark(90).grade).toBeUndefined()
  })
})
