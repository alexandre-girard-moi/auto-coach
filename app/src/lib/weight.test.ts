import { describe, expect, it } from 'vitest'
import type { WellnessEntry } from '../domain/types'
import { average7, weighedToday, weighIns, weightTrend } from './weight'

const NOW = new Date('2026-12-10T08:00:00')
const day = (d: number, kg: number, h = 8): WellnessEntry => ({ date: new Date(NOW.getTime() - d * 86400000 + (h - 8) * 3600000).toISOString(), pain: [], weightKg: kg })

describe('weight tracking', () => {
  it('keeps one weigh-in per day, the last one', () => {
    const list = weighIns([day(0, 70, 7), day(0, 70.4, 8), day(1, 71), { date: NOW.toISOString(), pain: [] }])
    expect(list.map((x) => x.kg)).toEqual([71, 70.4])
    expect(weighedToday([day(0, 70)], NOW)?.kg).toBe(70)
    expect(weighedToday([day(1, 70)], NOW)).toBeUndefined()
  })
  it('7-day mean and 4-week change', () => {
    const w = [...[0, 1, 2, 3, 4, 5, 6].map((d) => day(d, 70)), ...[28, 29, 30].map((d) => day(d, 72))]
    expect(average7(weighIns(w), NOW)).toBe(70)
    expect(weightTrend(w, NOW).change4w).toBe(-2)
  })
})
