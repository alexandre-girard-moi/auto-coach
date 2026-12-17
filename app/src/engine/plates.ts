/**
 * Loads the user can actually build with their plates (weighted pull-ups).
 * Without a plate list the app keeps its 1.25 kg rounding.
 */

/** Every distinct sum of a subset of the plates, ascending (0 included). */
export function achievableLoads(plates: number[]): number[] {
  let sums = new Set<number>([0])
  for (const p of plates) {
    if (!(p > 0)) continue
    const next = new Set(sums)
    for (const s of sums) next.add(Math.round((s + p) * 100) / 100)
    sums = next
  }
  return [...sums].sort((a, b) => a - b)
}

/** Heaviest achievable load not above the target (safe side). */
export function snapDown(target: number, plates: number[] | undefined): number {
  if (!plates?.length) return target
  const xs = achievableLoads(plates)
  let best = 0
  for (const x of xs) if (x <= target + 1e-9) best = x
  return best
}

/** Lightest achievable load strictly above `load`, if any. */
export function nextAbove(load: number, plates: number[]): number | undefined {
  return achievableLoads(plates).find((x) => x > load + 1e-9)
}

/** Plates to hang for a load, heaviest first (e.g. 12 kg -> [10, 2]). */
export function plateCombo(load: number, plates: number[] | undefined): number[] | undefined {
  if (!plates?.length || load <= 0) return undefined
  const sorted = [...plates].filter((p) => p > 0).sort((a, b) => b - a)
  let best: number[] | undefined
  const walk = (i: number, left: number, used: number[]) => {
    if (Math.abs(left) < 1e-9) {
      if (!best || used.length < best.length) best = [...used]
      return
    }
    if (i >= sorted.length || left < 0) return
    walk(i + 1, left - sorted[i], [...used, sorted[i]])
    walk(i + 1, left, used)
  }
  walk(0, load, [])
  return best
}

/** Parses "10, 5, 2, 2, 2" (also "3x2", "2,5") into a plate list. */
export function parsePlates(text: string): number[] {
  const out: number[] = []
  for (const part of text.split(/[;+\s]+|,(?=\s)|,(?=\d+\s*x)/)) {
    const t = part.trim()
    if (!t) continue
    const m = t.match(/^(\d+)\s*[x×*]\s*(\d+(?:[.,]\d+)?)$/i)
    if (m) {
      for (let i = 0; i < Number(m[1]); i++) out.push(Number(m[2].replace(',', '.')))
      continue
    }
    const v = Number(t.replace(',', '.'))
    if (v > 0) out.push(v)
  }
  return out
}

export const fmtPlates = (plates: number[]) => plates.map((p) => String(p).replace('.', ',')).join(' + ')

/**
 * Short dumbbell loads: the bar plus plates in pairs (one each side). Empty without a bar weight.
 * e.g. bar 2 kg, plates 10 5 2 2 2 -> [2, 6].
 */
export function dumbbellLoads(bar: number | undefined, plates: number[] | undefined): number[] {
  if (!(bar != null && bar > 0)) return []
  const count = new Map<number, number>()
  for (const p of plates ?? []) if (p > 0) count.set(p, (count.get(p) ?? 0) + 1)
  const pairs: number[] = []
  for (const [p, n] of count) for (let i = 0; i < Math.floor(n / 2); i++) pairs.push(p * 2)
  return achievableLoads(pairs).map((x) => Math.round((bar + x) * 100) / 100)
}

/** Plates on each side of the dumbbell for a load (e.g. 6 kg on a 2 kg bar -> [2]). */
export function dumbbellSide(load: number, bar: number, plates: number[] | undefined): number[] | undefined {
  const perSide = (load - bar) / 2
  if (perSide < 1e-9) return []
  const half: number[] = []
  const count = new Map<number, number>()
  for (const p of plates ?? []) if (p > 0) count.set(p, (count.get(p) ?? 0) + 1)
  for (const [p, n] of count) for (let i = 0; i < Math.floor(n / 2); i++) half.push(p)
  return plateCombo(perSide, half)
}

/** Heaviest value of a load list not above the target, else the lightest one. */
export function snapToList(target: number, list: number[]): number {
  let best = list[0]
  for (const x of list) if (x <= target + 1e-9) best = x
  return best
}
