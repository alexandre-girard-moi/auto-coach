/**
 * Rough finger strength of boulderers by Font grade: maximal pull on a 20 mm edge, two hands,
 * half crimp, in % of bodyweight (bodyweight + added load when hanging). Indicative averages from
 * hangboard surveys and studies (Lattice Training data; Giles et al. 2021), with a wide spread
 * between climbers: technique and style matter as much.
 */
export const FINGER_BENCH: [grade: string, pct: number][] = [
  ['6B+', 100],
  ['6C', 105],
  ['6C+', 112],
  ['7A', 118],
  ['7A+', 125],
  ['7B', 132],
  ['7B+', 138],
  ['7C', 145],
  ['7C+', 152],
  ['8A', 160],
]

/** Grade whose average finger strength is reached, and the next benchmark. */
export function fingerBenchmark(pct: number): { grade?: string; next?: { grade: string; pct: number } } {
  let grade: string | undefined
  let next: { grade: string; pct: number } | undefined
  for (const [g, p] of FINGER_BENCH) {
    if (pct >= p) grade = g
    else {
      next = { grade: g, pct: p }
      break
    }
  }
  return { grade, next }
}
