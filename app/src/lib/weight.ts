import type { WellnessEntry } from '../domain/types'

/** Daily weigh-ins (stored as wellness entries with weightKg). */
export interface WeighIn {
  date: string
  kg: number
}

const DAY = 86400000
const dayKey = (d: string | Date) => {
  const x = new Date(d)
  return `${x.getFullYear()}-${`${x.getMonth() + 1}`.padStart(2, '0')}-${`${x.getDate()}`.padStart(2, '0')}`
}

/** One weigh-in per day (the last one of the day wins), oldest first. */
export function weighIns(wellness: WellnessEntry[]): WeighIn[] {
  const byDay = new Map<string, WeighIn>()
  for (const w of [...wellness].sort((a, b) => a.date.localeCompare(b.date))) {
    if (w.weightKg != null) byDay.set(dayKey(w.date), { date: w.date, kg: w.weightKg })
  }
  return [...byDay.values()]
}

export function weighedToday(wellness: WellnessEntry[], now = new Date()) {
  const today = dayKey(now)
  return weighIns(wellness).find((w) => dayKey(w.date) === today)
}

const startOfDay = (d: string | Date) => {
  const x = new Date(d)
  return new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
}

/** Mean of the weigh-ins of the 7 calendar days ending on the day of `at` (daily weight varies by ±1 kg). */
export function average7(list: WeighIn[], at: Date): number | undefined {
  const xs = list.filter((w) => {
    // Calendar days between local midnights (rounding absorbs daylight saving changes).
    const d = Math.round((startOfDay(at) - startOfDay(w.date)) / DAY)
    return d >= 0 && d <= 6
  })
  if (!xs.length) return undefined
  return Math.round((xs.reduce((s, w) => s + w.kg, 0) / xs.length) * 10) / 10
}

/** Trend summary: current 7-day mean and its change over 4 weeks. */
export function weightTrend(wellness: WellnessEntry[], now = new Date()) {
  const list = weighIns(wellness)
  const avg = average7(list, now)
  const before = average7(list, new Date(now.getTime() - 28 * DAY))
  return { list, avg, change4w: avg != null && before != null ? Math.round((avg - before) * 10) / 10 : undefined, last: list[list.length - 1] }
}
