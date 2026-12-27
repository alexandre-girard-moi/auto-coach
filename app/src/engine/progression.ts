import type { Exercise, ExerciseSet, StructureId } from '../domain/types'
import { clamp, hoursBetween, roundTo, type EngineInput } from './context'
import { BREAK_DAYS } from './breaks'
import { dumbbellLoads, nextAbove, snapDown, snapToList } from './plates'
import { activePain, lastResolved, repriseFor } from './pain'

/** Finger max loads during a deload week (re-exported by periodization.ts). */
export const DELOAD_FINGER_FACTOR = 0.9
/** Loads restart at 90 % after a break of BREAK_DAYS or more on the exercise. */
export const BREAK_LOAD_FACTOR = 0.9

/** Sessions done during a deload week: lighter on purpose, never a baseline for progression. */
const isDeloadPerf = (input: EngineInput, h: SessionPerf) => !!input.sessions.find((s) => s.id === h.sessionId)?.deload

export interface Suggestion {
  target: number // reps or seconds per set (per repeat for timed repeats)
  loadKg?: number // added load (pull-ups) or finger load
  loadByVariant?: Record<string, number>
  level?: number
  note?: string
  /** Loads already account for a return after pain (no extra −20 % in the generator). */
  reprise?: boolean
}

export interface SessionPerf {
  sessionId: number
  date: string
  sets: ExerciseSet[]
}

/** History of realised sessions for one exercise, most recent first. */
/**
 * Scale reading at 0 without weight on the belt: the whole bodyweight was lifted, the real pull
 * is higher. Only a lower bound, so not a measured load.
 */
export function scaleSaturated(s: ExerciseSet): boolean {
  return s.assistKg != null && s.assistKg <= 0.5 && !(s.packKg != null && s.packKg > 0)
}

export function exerciseHistory(input: EngineInput, exerciseId: string): SessionPerf[] {
  const realised = new Map(
    input.sessions.filter((s) => !s.planned && s.id != null).map((s) => [s.id as number, s]),
  )
  const groups = new Map<number, ExerciseSet[]>()
  for (const st of input.sets) {
    if (st.exerciseId !== exerciseId || st.skipped || !realised.has(st.sessionId)) continue
    const arr = groups.get(st.sessionId) ?? []
    arr.push(scaleSaturated(st) ? { ...st, loadKg: undefined } : st)
    groups.set(st.sessionId, arr)
  }
  return [...groups.entries()]
    .map(([sessionId, sets]) => ({ sessionId, date: realised.get(sessionId)!.date, sets }))
    .sort((a, b) => b.date.localeCompare(a.date))
}

/** Estimated 1RM of added load (Epley with reps in reserve). */
export function estimateAdded1RM(bodyweight: number, load: number, reps: number, rir = 1) {
  return (bodyweight + load) * (1 + (reps + rir) / 30) - bodyweight
}

const RISKY: Partial<Record<string, StructureId[]>> = {
  'weighted-pullup': ['pulling', 'elbowFlexors', 'shoulders', 'fingers'],
  'max-nohang': ['fingers', 'forearms'],
  'gym-hang': ['fingers', 'forearms'],
  'light-nohang': ['fingers', 'forearms'],
  'finger-test': ['fingers', 'forearms'],
  'repeater-nohang': ['fingers', 'forearms'],
}

function hasPain(input: EngineInput, ex: Exercise) {
  const pain = activePain(input)
  const zones = RISKY[ex.id] ?? (Object.keys(ex.structures) as StructureId[])
  return zones.some((z) => pain.has(z))
}

const mode = (vals: number[]) => {
  const counts = new Map<number, number>()
  for (const v of vals) counts.set(v, (counts.get(v) ?? 0) + 1)
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0]
}

/** Under-18 restriction: no maximal finger work, no finger test, no added load. */
export const MINOR_BLOCKED = ['max-nohang', 'repeater-nohang', 'finger-test', 'gym-hang', 'weighted-pullup']

/**
 * Strict pull-ups the user can do: the profile value, or more when strict sets of the base
 * pull-up exercise show it (reps done + ~3 in reserve).
 */
export function effectiveMaxPullups(input: EngineInput): number {
  const hist = exerciseHistory(input, 'pullup-base')
  const strict = hist.flatMap((h) => h.sets.filter((s) => s.level === 2).map((s) => (s.reps ?? 0) + 3))
  // 3+ strict sets at the top of the range (8) without "too hard": the max is at least 12.
  // Without it, users with no weights (and minors) stayed on 4 x 8 forever.
  const base = input.exercises.find((e) => e.id === 'pullup-base')
  const solid =
    !!base &&
    hist.some((h) => {
      const st = h.sets.filter((s) => s.level === 2)
      return st.length >= 3 && st.every((s) => (s.reps ?? 0) >= base.targetMax) && sessionFeel(h) !== 'hard'
    })
  return Math.max(input.profile.maxPullups, ...strict, solid ? 12 : 0)
}

export function suggest(ex: Exercise, input: EngineInput): Suggestion {
  const hist = exerciseHistory(input, ex.id)
  const pain = hasPain(input, ex)
  if (ex.id === 'pullup-base' && !hist.length) {
    // Below 6 pull-ups: negatives (or band-assisted with a band), 6-10: bodyweight 4 x (max - 3).
    const m = input.profile.maxPullups
    const level = m >= 6 ? 2 : input.profile.equipment.includes('band') ? 1 : 0
    return {
      target: level === 2 ? clamp(m - 3, ex.targetMin, ex.targetMax) : level === 1 ? 5 : 3,
      level,
      note: 'Moins de 10 tractions : on construit d’abord la base, le lest viendra ensuite.',
    }
  }
  if (ex.id === 'weighted-pullup') return suggestWeightedPullup(ex, input, hist, pain)
  if (ex.id === 'max-nohang') return suggestMaxNohang(ex, input, hist, pain)
  if (ex.id === 'finger-test') return suggestFingerTest(ex, input)
  if (ex.id === 'repeater-nohang') return suggestRepeater(ex, input, hist, pain)
  if (ex.id === 'light-nohang') {
    // With a max reference (test or clean max hangs): aim ~35 % of it (30–40 % band, Gilmore 2024).
    const ref = fingerReference(input)
    const fromRef: Record<string, number> = {}
    if (ref) {
      const four = ref['4 doigts semi-arqué']
      const three = ref['3 doigts tendu'] ?? (four != null ? four * 0.85 : undefined)
      if (four != null) fromRef['4 doigts'] = roundTo(four * 0.35, 0.5)
      if (three != null) fromRef['3 doigts'] = roundTo(three * 0.35, 0.5)
    }
    const hasRef = Object.keys(fromRef).length > 0
    return {
      target: ex.targetMin,
      loadByVariant: hasRef ? fromRef : lastLoadByVariant(hist),
      note: hasRef
        ? 'Charge ≈ 35 % de ta force max mesurée (zone 30–40 %). Effort ≤ 4/10, pas d’augmentation automatique.'
        : 'Protocole de référence. Pas d’augmentation automatique : effort ≤ 4/10.',
    }
  }
  if (ex.id === 'pullup-base') return suggestPullupBase(ex, input, hist, pain)
  if (ex.id === 'gym-hang') return suggestGymHang(ex, hist, pain)
  if (ex.dumbbell) return suggestDumbbell(ex, input, hist, pain)
  return suggestBodyweight(ex, hist, pain)
}

/**
 * Gym fingerboard hangs (no scale): always 10 s, the edge size is the load. Declared feel moves
 * one edge size: easy -> smaller, hard -> bigger, ok -> same edge.
 */
function suggestGymHang(ex: Exercise, hist: SessionPerf[], pain: boolean): Suggestion {
  const max = ex.levels!.length - 1
  const start = ex.startLevel ?? 0
  const last = hist[0]
  if (!last) return { target: ex.targetMin, level: start, note: 'Première fois : réglette de 20 mm. Trop facile (tu tiendrais bien plus de 13 s) ? Prends plus petit dès la suspension suivante et réponds « facile » en fin de séance.' }
  const level = last.sets.find((s) => s.level != null)?.level ?? start
  if (pain) return { target: ex.targetMin, level, note: 'Douleur signalée : même réglette.' }
  const feel = sessionFeel(last)
  if (feel === 'hard' && level > 0) return { target: ex.targetMin, level: level - 1, note: `Trop dur la dernière fois : ${ex.levels![level - 1]}.` }
  if (feel === 'easy' && level < max) return { target: ex.targetMin, level: level + 1, note: `Trop facile la dernière fois : ${ex.levels![level + 1]}.` }
  if (feel === 'easy') return { target: ex.targetMin, level, note: 'Plus petite réglette atteinte : passe aux suspensions lestées à la maison.' }
  return { target: ex.targetMin, level }
}

/** Reps cap before a load jump of more than 50 % (e.g. 2 -> 6 kg): build more reps first. */
export const DUMBBELL_BIG_JUMP_REPS = 25

/**
 * Dumbbell exercise (wrist extensions): double progression on the loads the bar and plate pairs
 * can build. Reps go up to the top of the range, then the next load restarts at the bottom.
 * A jump of more than 50 % waits for 25 reps and restarts at 10.
 * Without a bar weight: reps only, as before.
 */
function suggestDumbbell(ex: Exercise, input: EngineInput, hist: SessionPerf[], pain: boolean): Suggestion {
  const loads = input.profile.equipment.includes('weights') ? dumbbellLoads(input.profile.dumbbellBarKg, input.profile.plates) : []
  if (!loads.length) return suggestBodyweight(ex, hist, pain)
  const last = hist.find((h) => h.sets.some((s) => s.loadKg != null))
  const kg = (x: number) => `${String(x).replace('.', ',')} kg`
  if (!last) return { target: ex.targetMin, loadKg: loads[0], note: `Charge de départ : ${kg(loads[0])}.` }
  const L = snapToList(mode(last.sets.map((s) => s.loadKg ?? loads[0])) ?? loads[0], loads)
  const atL = last.sets.filter((s) => (s.loadKg ?? loads[0]) === L).map((s) => s.reps ?? 0).filter((r) => r > 0)
  const minR = atL.length ? Math.min(...atL) : ex.targetMin
  const next = loads.find((x) => x > L + 1e-9)
  const big = next != null && next > L * 1.5
  const cap = big ? DUMBBELL_BIG_JUMP_REPS : ex.targetMax
  const feel = sessionFeel(last)
  if (pain) return { target: clamp(minR, ex.targetMin, cap), loadKg: L, note: 'Douleur signalée : charge et reps maintenues.' }
  if (feel === 'hard') return { target: ex.targetMin, loadKg: L, note: `Trop dur la dernière fois : ${ex.targetMin} reps à ${kg(L)}.` }
  if (minR >= cap) {
    if (next == null) return { target: cap, loadKg: L, note: `Charge max de ton haltère (${kg(L)}) : ralentis la descente (3 s) pour progresser, ou ajoute une paire de disques.` }
    return { target: big ? 10 : ex.targetMin, loadKg: next, note: `Charge suivante : ${kg(next)}.` }
  }
  const inc = feel === 'easy' ? 3 : 1
  return {
    target: clamp(minR + inc, ex.targetMin, cap),
    loadKg: L,
    note: big ? `Prochaine charge possible ${kg(next!)} (gros saut) : monte d’abord à ${cap} reps à ${kg(L)}. Une paire de disques de 1 kg rendrait la progression plus douce.` : undefined,
  }
}

/** Base pull-ups: the band-assisted level is skipped when no band is ticked. */
function suggestPullupBase(ex: Exercise, input: EngineInput, hist: SessionPerf[], pain: boolean): Suggestion {
  const s = suggestBodyweight(ex, hist, pain)
  if (s.level === ex.levels!.length - 1 && s.note === 'Niveau max atteint : bravo.') {
    return { ...s, note: 'Séries de 8 strictes réussies : la suite passe aux tractions lestées (ou archer sans lest).' }
  }
  if (s.level !== 1 || input.profile.equipment.includes('band')) return s
  const prev = hist[0]?.sets.find((x) => x.level != null)?.level
  if (prev === 2) return { ...s, level: 0, target: clamp(ex.targetMin + 1, ex.targetMin, ex.targetMax), note: `Trop dur la dernière fois : version plus facile (${ex.levels![0]}).` }
  if (prev === 0) return { ...s, level: 2, target: ex.targetMin, note: `Niveau suivant : ${ex.levels![2]}.` }
  return { ...s, level: 0 }
}

/** Session feel: any "hard" wins, then "easy" if all easy, else ok. */
export function sessionFeel(p: SessionPerf) {
  const feels = p.sets.map((s) => s.feel).filter(Boolean)
  if (feels.includes('hard')) return 'hard'
  if (feels.length && feels.every((f) => f === 'easy')) return 'easy'
  return 'ok'
}

/**
 * Bodyweight progression on reps / seconds and difficulty levels, driven by the
 * declared feel: too hard -> step back, too easy -> faster increase, top of range -> next level.
 */
function suggestBodyweight(ex: Exercise, hist: SessionPerf[], pain: boolean): Suggestion {
  const step = ex.mode === 'time' ? 5 : 1
  const maxLevel = (ex.levels?.length ?? 1) - 1
  const last = hist[0]
  const startLevel = ex.levels ? ex.startLevel ?? 0 : undefined
  if (!last) return { target: ex.targetMin, level: startLevel }
  const level = last.sets.find((s) => s.level != null)?.level ?? startLevel
  const vals = last.sets.map((s) => (ex.mode === 'time' ? s.durationSec ?? 0 : s.reps ?? 0)).filter((v) => v > 0)
  const minV = vals.length ? Math.min(...vals) : ex.targetMin
  const feel = sessionFeel(last)
  const name = (l?: number) => (l != null && ex.levels ? ex.levels[l] : '')

  if (pain) return { target: clamp(minV, ex.targetMin, ex.targetMax), level, note: 'Douleur signalée : pas de progression.' }

  if (feel === 'hard') {
    if (minV <= ex.targetMin && level != null && level > 0) {
      return { target: clamp(ex.targetMin + step, ex.targetMin, ex.targetMax), level: level - 1, note: `Trop dur la dernière fois : version plus facile (${name(level - 1)}).` }
    }
    return { target: clamp(minV - step, ex.targetMin, ex.targetMax), level, note: 'Trop dur la dernière fois : objectif réduit.' }
  }

  const inc = feel === 'easy' ? step * 3 : step
  if (minV >= ex.targetMax || (feel === 'easy' && minV + inc >= ex.targetMax)) {
    if (level != null && level < maxLevel) {
      return { target: ex.targetMin, level: level + 1, note: `Niveau suivant : ${name(level + 1)}.` }
    }
    return { target: ex.targetMax, level, note: ex.levels ? 'Niveau max atteint : bravo.' : undefined }
  }
  return { target: clamp(minV + inc, ex.targetMin, ex.targetMax), level, note: feel === 'easy' ? 'Trop facile la dernière fois : on monte plus vite.' : undefined }
}

const PULL_ZONES: StructureId[] = ['pulling', 'elbowFlexors', 'shoulders']

function suggestWeightedPullup(ex: Exercise, input: EngineInput, hist: SessionPerf[], pain: boolean): Suggestion {
  const s = suggestWeightedPullupRaw(ex, input, hist, pain)
  const plates = input.profile.plates
  if (!plates?.length || s.loadKg == null) return s
  const snapped = snapDown(s.loadKg, plates)
  if (snapped === s.loadKg) return s
  const note = `${s.note ? s.note + ' ' : ''}Avec tes disques : ${String(snapped).replace('.', ',')} kg.`
  return { ...s, loadKg: snapped, note }
}

/**
 * Added load for a first weighted pull-up session, from the bodyweight max: half the 6-rep
 * estimate (Epley), so that 4 reps stay well in reserve. 0 up to 10 pull-ups.
 * 18 pull-ups at 61.6 kg: about +10 kg.
 */
export function pullupStartLoad(input: EngineInput): number {
  const m = effectiveMaxPullups(input)
  if (m <= 10) return 0
  const bw = input.profile.bodyweightKg
  const sixRm = (bw * (1 + m / 30)) / (1 + 6 / 30) - bw
  return Math.max(0, roundTo(sixRm * 0.5, 2.5))
}

function suggestWeightedPullupRaw(ex: Exercise, input: EngineInput, hist: SessionPerf[], pain: boolean): Suggestion {
  const inc = input.rules.pullupIncrementKg
  const last = hist[0]
  const calib = pullupStartLoad(input)
  if (!last) {
    const start = Math.max(calib, roundTo(input.profile.weightedPullupExperienceKg * 0.75, 2.5))
    return {
      target: 4,
      loadKg: start,
      note: `Première séance : ${start} kg pour calibrer. Indique les reps en réserve, j’ajusterai la charge.`,
    }
  }
  const loads = last.sets.map((s) => s.loadKg ?? 0)
  const L = mode(loads) ?? 0
  const atL = last.sets.filter((s) => (s.loadKg ?? 0) === L)
  const reps = atL.map((s) => s.reps ?? 0)
  const allTop = reps.length >= Math.min(3, ex.defaultSets) && reps.every((r) => r >= ex.targetMax)
  const rirs = atL.map((s) => s.rir).filter((r): r is number => r != null)
  const minRir = rirs.length ? Math.min(...rirs) : 1
  const failed = reps.some((r) => r < ex.targetMin) || minRir <= 0

  if (pain) return { target: ex.targetMin, loadKg: L, note: 'Douleur signalée : charge maintenue, aucune augmentation.' }

  // Return after pain on the pulling chain: from the load used before the pain, 80 % then +5 %
  // per clean session, never above it (the generator does not cut it again).
  for (const z of PULL_ZONES) {
    const e = lastResolved(input, z)
    if (!e || !repriseFor(input, z)) continue
    const before = hist.find((h) => h.date < e.onset)
    const preL = before ? mode(before.sets.map((s) => s.loadKg ?? 0)) ?? 0 : L
    const clean = hist.filter(
      (h) => h.date > e.resolvedAt! && sessionFeel(h) !== 'hard' && h.sets.every((s) => (s.reps ?? 0) >= ex.targetMin && (s.rir ?? 1) > 0),
    ).length
    const f = Math.min(1, 0.8 * 1.05 ** clean)
    const load = Math.max(0, roundTo(preL * f, 1.25))
    return { target: ex.targetMin, loadKg: load, reprise: true, note: `Reprise : ${Math.round(f * 100)} % de ta charge d’avant la douleur (${preL} kg), +5 % par séance propre.` }
  }
  // Pain resolved (or a break) since the last session: restart a little lower, no increase.
  const resolvedSince = [...PULL_ZONES, 'fingers' as StructureId].some((z) => {
    const e = lastResolved(input, z)
    return !!e?.resolvedAt && e.resolvedAt > last.date
  })
  // Still calibrating: every session so far below the start load estimated from the bodyweight max,
  // and the last one too easy. Straight to that load, without the weekly cap or the break reset.
  const easy = sessionFeel(last) === 'easy' || minRir >= 3
  if (!resolvedSince && easy && !failed && calib > L && hist.every((h) => (mode(h.sets.map((s) => s.loadKg ?? 0)) ?? 0) < calib)) {
    return {
      target: ex.targetMin,
      loadKg: calib,
      note: `Calibration : ${L} kg était bien trop facile pour tes ${effectiveMaxPullups(input)} tractions, on passe à ${calib} kg.`,
    }
  }
  const daysOff = hoursBetween(last.date, input.now) / 24
  if (resolvedSince || daysOff >= BREAK_DAYS) {
    const nl = Math.max(0, roundTo(L * BREAK_LOAD_FACTOR, 1.25))
    return {
      target: ex.targetMin,
      loadKg: nl,
      note: resolvedSince ? `Première séance depuis la fin de la douleur : ${nl} kg (90 %), sans augmentation.` : `Pas de tractions lestées depuis ${Math.floor(daysOff)} jours : on repart à ${nl} kg (90 %).`,
    }
  }
  if (sessionFeel(last) === 'hard') return { target: ex.targetMin, loadKg: L, note: `Jugé trop dur la dernière fois : on reste à ${L} kg.` }

  if (failed) {
    // Stalled 3 sessions in a row at this load -> back off 10% (docs/research.md).
    const failedAt = (h?: SessionPerf) =>
      !!h && (mode(h.sets.map((s) => s.loadKg ?? 0)) ?? 0) === L && h.sets.some((s) => (s.reps ?? 0) < ex.targetMin || (s.rir ?? 1) <= 0)
    if (failedAt(hist[1]) && failedAt(hist[2])) {
      const nl = Math.max(0, roundTo(L * 0.9, 1.25))
      return { target: ex.targetMax, loadKg: nl, note: `Trois séances difficiles à ${L} kg : on redescend à ${nl} kg pour reconstruire.` }
    }
    return { target: ex.targetMin, loadKg: L, note: `Charge maintenue à ${L} kg : vise ${ex.targetMin} reps propres.` }
  }
  // No reps-in-reserve declared: the load does not go up on data never entered.
  if (!rirs.length) return { target: clamp(Math.min(...reps), ex.targetMin, ex.targetMax), loadKg: L, note: 'Indique tes reps en réserve pour que la charge monte.' }
  if (allTop && minRir >= 1) {
    // Cap: at most +2.5 kg over the lowest load of the last 7 days.
    const recent = hist.filter((h) => hoursBetween(h.date, input.now) <= 7 * 24).map((h) => mode(h.sets.map((x) => x.loadKg ?? 0)) ?? 0)
    const room = Math.min(...recent, L) + 2.5 - L
    let jump = Math.min(minRir >= 4 ? inc * 2 : inc, room)
    // With plates, the smallest real step up may be bigger than the rounding of L + jump.
    const plates = input.profile.plates
    if (plates?.length && jump > 0 && snapDown(L + jump, plates) <= L) {
      const up = nextAbove(L, plates)
      jump = up != null && up - L <= Math.max(room, 0) ? up - L : 0
      if (up == null) return { target: ex.targetMax, loadKg: L, note: `Tu es au maximum de tes disques (${L} kg) : vise ${ex.targetMax} reps, ou ajoute un disque.` }
    }
    if (jump <= 0) return { target: ex.targetMin, loadKg: L, note: `Plafond de +2,5 kg par semaine atteint : on reste à ${L} kg.` }
    return {
      target: ex.targetMin,
      loadKg: L + jump,
      note: `Toutes les séries à ${ex.targetMax} reps la dernière fois : +${jump} kg, on repart à ${ex.targetMin} reps.`,
    }
  }
  const best = Math.min(...reps)
  return {
    target: clamp(best + 1, ex.targetMin, ex.targetMax),
    loadKg: L,
    note: `Même charge (${L} kg), vise une rep de plus par série.`,
  }
}

function lastLoadByVariant(hist: SessionPerf[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const h of [...hist].reverse()) {
    for (const s of h.sets) if (s.variant && s.loadKg != null) out[s.variant] = s.loadKg
  }
  return out
}

/** Ratio between a 10 s max hang at ~8/10 and the 6 s all-out test. */
export const MAXHANG_PCT = 0.85
export const REPEATER_PCT = 0.8
export const FINGER_TEST_EVERY_DAYS = 42

const measuredOnly = (hist: SessionPerf[]) => hist.filter((h) => h.sets.some((s) => s.loadKg != null))

/** Finger pain resolved in the last 120 days: finger loads restart from what was done after it. */
export function fingerCutoff(input: EngineInput): { onset: string; resolvedAt: string } | undefined {
  const e = lastResolved(input, 'fingers')
  return e?.resolvedAt && hoursBetween(e.resolvedAt, input.now) < 120 * 24 ? { onset: e.onset, resolvedAt: e.resolvedAt } : undefined
}

/** Most recent finger test with a measured load: best pull per grip. */
export function lastFingerTest(input: EngineInput): { date: string; byVariant: Record<string, number> } | undefined {
  const cut = fingerCutoff(input)
  const t = measuredOnly(exerciseHistory(input, 'finger-test')).filter((h) => !cut || h.date > cut.resolvedAt)[0]
  if (!t) return undefined
  const byVariant: Record<string, number> = {}
  for (const s of t.sets) {
    if (s.loadKg == null) continue
    const k = s.variant ?? '4 doigts semi-arqué'
    byVariant[k] = Math.max(byVariant[k] ?? 0, s.loadKg)
  }
  return { date: t.date, byVariant }
}

type HangOutcome = 'clean' | 'ok' | 'failed'

const variantSets = (h: SessionPerf, v: string) => h.sets.filter((s) => (s.variant ?? '') === v && s.loadKg != null)
const variantLoad = (h: SessionPerf, v: string) => Math.max(...variantSets(h, v).map((s) => s.loadKg!))

/**
 * How a timed finger exercise went for one grip, from what was really held:
 * - failed: a set let go before 80 % of the target time, or the session was declared too hard;
 * - clean: every planned set done and each held to the end (0.5 s tolerance);
 * - ok: anything in between (e.g. session cut short).
 */
export function hangOutcome(ex: Exercise, h: SessionPerf, v: string): HangOutcome {
  const sets = variantSets(h, v)
  const held = (s: ExerciseSet) => s.durationSec ?? ex.targetMin
  if (sessionFeel(h) === 'hard' || sets.some((s) => held(s) < 0.8 * ex.targetMin)) return 'failed'
  const planned = Math.max(...h.sets.map((s) => s.plannedSets ?? ex.defaultSets))
  if (h.sets.length >= planned && sets.every((s) => held(s) >= ex.targetMin - 0.5)) return 'clean'
  return 'ok'
}

/**
 * Current max finger strength per grip (kg pulled): the last test, or an estimate from
 * clean max-hang sessions done since (load / 85 %) if they show more.
 */
export function fingerReference(input: EngineInput): Record<string, number> | undefined {
  const test = lastFingerTest(input)
  const ref: Record<string, number> = { ...(test?.byVariant ?? {}) }
  const hang = input.exercises.find((e) => e.id === 'max-nohang')
  const cut = fingerCutoff(input)
  const since = measuredOnly(exerciseHistory(input, 'max-nohang')).filter(
    (h) => (!test || h.date > test.date) && (!cut || h.date > cut.resolvedAt) && !isDeloadPerf(input, h),
  )
  if (hang) {
    for (const v of new Set(since.flatMap((h) => h.sets.map((s) => s.variant ?? '')))) {
      const clean = since.find((h) => variantSets(h, v).length && hangOutcome(hang, h, v) === 'clean')
      if (clean) ref[v] = Math.max(ref[v] ?? 0, roundTo(variantLoad(clean, v) / MAXHANG_PCT, 0.5))
    }
  }
  return Object.keys(ref).length ? ref : undefined
}

const scaled = (ref: Record<string, number>, pct: number) =>
  Object.fromEntries(Object.entries(ref).map(([k, v]) => [k, roundTo(v * pct, 0.5)]))

function suggestFingerTest(ex: Exercise, input: EngineInput): Suggestion {
  const prev = lastFingerTest(input)
  const rec = prev ? Object.entries(prev.byVariant).map(([k, v]) => `${k} ${v} kg`).join(', ') : ''
  return {
    target: ex.targetMin,
    note: prev
      ? `Nouveau test de référence (dernier : ${rec}). À fond 6 s, puis entre la lecture de la balance pendant le repos.`
      : 'Premier test de référence : à fond 6 s, puis entre la lecture de la balance pendant le repos. Les charges des prochaines séances en découlent.',
  }
}

function suggestRepeater(ex: Exercise, input: EngineInput, hist: SessionPerf[], pain: boolean): Suggestion {
  const ref = fingerReference(input)
  const last = hist[0]
  if (pain) return { target: ex.targetMin, loadByVariant: last ? lastLoadByVariant([last]) : undefined, note: 'Douleur signalée : charge maintenue.' }
  if (!ref) return { target: ex.targetMin, note: 'Pas encore de test : intensité à la sensation (7/10 au début, dur à la fin).' }
  const droppedEarly = !!last && last.sets.some((x) => x.reps != null && x.reps < 8)
  const feel = last ? (droppedEarly ? 'hard' : sessionFeel(last)) : 'ok'
  const pct = feel === 'hard' ? 0.75 : feel === 'easy' ? 0.85 : REPEATER_PCT
  // "Tested" only when the reference really comes from a test (not from clean max hangs).
  const test = lastFingerTest(input)
  const tested = !!test && Object.entries(ref).every(([k, v]) => test.byVariant[k] === v)
  const note =
    feel === 'hard' ? (droppedEarly ? 'Lâché avant 8 répétitions la dernière fois : 75 % de ta force max.' : 'Trop dur la dernière fois : 75 % de ta force max.') : feel === 'easy' ? 'Trop facile la dernière fois : 85 % de ta force max.' : tested ? '80 % de ta force max testée.' : '80 % de ta force max estimée (d’après tes suspensions).'
  return { target: ex.targetMin, loadByVariant: scaled(ref, pct), note }
}

function suggestMaxNohang(ex: Exercise, input: EngineInput, hist: SessionPerf[], pain: boolean): Suggestion {
  const measuredAll = hist.filter((h) => h.sets.every((s) => s.loadKg != null))
  // Deload sessions (−10 % on purpose) never become the baseline.
  let measured = measuredAll.filter((h) => !isDeloadPerf(input, h))
  const deloadOnly = measuredAll.filter((h) => isDeloadPerf(input, h))
  const cut = fingerCutoff(input)
  if (cut) {
    const rep = repriseFor(input, 'fingers')
    const after = measured.filter((h) => h.date > cut.resolvedAt)
    if (rep) {
      // Return, second half: 80 % of the last load before the pain, +5 % per clean session, never above it.
      const pre = lastLoadByVariant(measured.filter((h) => h.date < cut.onset))
      if (!Object.keys(pre).length) return { target: ex.targetMin, note: 'Reprise doigts : intensité à la sensation, 6/10 maximum, aucune douleur.' }
      const clean = after.filter((h) => sessionFeel(h) !== 'hard' && h.sets.every((s) => (s.durationSec ?? ex.targetMin) >= ex.targetMin - 0.5)).length
      const f = Math.min(1, 0.8 * 1.05 ** clean)
      return {
        target: ex.targetMin,
        loadByVariant: scaled(pre, f),
        note: `Reprise doigts : ${Math.round(f * 100)} % de ta charge d’avant la douleur (+5 % par séance propre).`,
      }
    }
    // After the return, progression only reads sessions done since the pain was resolved.
    measured = after
  }
  const test = lastFingerTest(input)
  if (test && (!measured.length || test.date > measured[0].date)) {
    const loads = scaled(test.byVariant, MAXHANG_PCT)
    if (pain) return { target: ex.targetMin, loadByVariant: measured.length ? lastLoadByVariant(measured) : loads, note: 'Douleur signalée : charge maintenue.' }
    return { target: ex.targetMin, loadByVariant: loads, note: 'Charges recalculées depuis ton test : 85 % de ta force max.' }
  }
  if (!measured.length && deloadOnly.length && !cut) {
    const back = lastLoadByVariant(deloadOnly)
    return {
      target: ex.targetMin,
      loadByVariant: Object.fromEntries(Object.entries(back).map(([k, v]) => [k, roundTo(v / DELOAD_FINGER_FACTOR, 0.5)])),
      note: 'Après la décharge : retour à ta charge normale.',
    }
  }
  if (!measured.length) {
    return {
      target: ex.targetMin,
      note: 'Charge non mesurée : intensité à la sensation (8/10). Entre la lecture de la balance pendant le repos pour activer la progression automatique.',
    }
  }
  const loads = lastLoadByVariant(measured)
  if (pain) return { target: ex.targetMin, loadByVariant: loads, note: 'Douleur signalée : charge maintenue.' }
  // Per grip, from what was really held (see hangOutcome). No increase on undeclared data.
  const pct = input.rules.fingerIncrementPct / 100
  const out: Record<string, number> = {}
  const notes: string[] = []
  for (const [v, L0] of Object.entries(loads)) {
    const hv = measured.filter((h) => variantSets(h, v).length)
    const L = hv.length ? variantLoad(hv[0], v) : L0
    const o0 = hv[0] ? hangOutcome(ex, hv[0], v) : 'ok'
    const o1 = hv[1] ? hangOutcome(ex, hv[1], v) : undefined
    let next = L
    let note: string
    if (o0 === 'failed' && o1 === 'failed') {
      next = roundTo(L * 0.95, 0.5)
      note = 'deux séances difficiles : −5 % pour repartir propre'
    } else if (o0 === 'failed') {
      note = 'lâché avant la fin ou trop dur : on consolide'
    } else if (o0 === 'clean' && sessionFeel(hv[0]) === 'easy' && !(hv[1] && sessionFeel(hv[1]) === 'easy')) {
      next = roundTo(L * 1.05, 0.5)
      note = 'trop facile : +5 %'
    } else if (o0 === 'clean' && o1 === 'clean' && variantLoad(hv[1], v) === L) {
      next = roundTo(L * (1 + pct), 0.5)
      note = `deux séances propres : +${input.rules.fingerIncrementPct} %`
    } else {
      note = o0 === 'clean' ? 'une séance propre de plus à cette charge avant d’augmenter' : 'séance incomplète : charge maintenue'
    }
    // Cap: never more than +5 % above the lowest load of the last 21 days (unless a new test).
    if (next > L) {
      const recent = hv.filter((h) => hoursBetween(h.date, input.now) <= 21 * 24).map((h) => variantLoad(h, v))
      const floor = recent.length ? Math.min(...recent) : L
      const cap = Math.floor(floor * 1.05 * 2) / 2
      if (next > cap) {
        next = Math.max(L, cap)
        note = next === L ? 'plafond de +5 % sur 3 semaines atteint : charge maintenue' : `plafond de +5 % sur 3 semaines : +${String(next - L).replace('.', ',')} kg seulement`
      }
    }
    out[v] = next
    notes.push(`${v} : ${note}`)
  }
  // Break of BREAK_DAYS or more since the last max hangs: restart at 90 % (not a failure).
  // (deload sessions count as hangs done here)
  const daysOff = hoursBetween((measuredAll[0] ?? measured[0]).date, input.now) / 24
  if (daysOff >= BREAK_DAYS) {
    return {
      target: ex.targetMin,
      loadByVariant: scaled(out, BREAK_LOAD_FACTOR),
      note: `Pas de suspensions max depuis ${Math.floor(daysOff)} jours : on repart à 90 %, ça remonte vite.`,
    }
  }
  return { target: ex.targetMin, loadByVariant: out, note: notes.join(' · ') + '.' }
}
