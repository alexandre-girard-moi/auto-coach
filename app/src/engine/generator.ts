import type {
  Exercise,
  Focus,
  RecoveryState,
  RecoveryStatus,
  StructureId,
  WorkoutBlock,
  WorkoutPlan,
  WorkoutStep,
} from '../domain/types'
import { STATUS_ORDER, STRUCTURE_SHORT, STATUS_LABEL } from '../domain/structures'
import { hoursBetween, type EngineInput } from './context'
import { exerciseHistory, fingerReference, FINGER_TEST_EVERY_DAYS, lastFingerTest, suggest, type Suggestion } from './progression'
import { deloadStatus } from './periodization'
import { recoveryMap } from './recovery'

export const FOCUS_LABEL: Record<Focus, string> = {
  climbing: 'Séance d’escalade',
  maxStrength: 'Force maximale',
  power: 'Puissance',
  complementary: 'Renforcement complémentaire',
  lightFingers: 'Travail léger des doigts',
  activeRecovery: 'Récupération active',
  rest: 'Repos complet',
}

type RecMap = Record<StructureId, RecoveryState>

const le = (s: RecoveryStatus, max: RecoveryStatus) => STATUS_ORDER[s] <= STATUS_ORDER[max]

/** Is this exercise compatible with the current recovery? Returns a reason if not. */
export function exerciseBlocker(ex: Exercise, rec: RecMap): string | null {
  const hard = ex.intensity === 'max' || ex.intensity === 'power'
  for (const [k, w] of Object.entries(ex.structures) as [StructureId, number][]) {
    const st = rec[k]
    if (!st) continue
    if (st.status === 'pain' && w >= 0.1) return `douleur signalée (${STRUCTURE_SHORT[k].toLowerCase()})`
    const main = w >= 0.5
    const secondary = w >= 0.2
    let max: RecoveryStatus = 'unavailable'
    if (main) max = hard ? 'available' : 'partial'
    else if (secondary) max = hard ? 'partial' : 'fatigued'
    if (!le(st.status, max)) return `${STRUCTURE_SHORT[k].toLowerCase()} : ${STATUS_LABEL[st.status].toLowerCase()}`
  }
  return null
}

/** Two exercises compete if they load the same structure, or the filler uses grip. */
export function competes(main: Exercise, filler: Exercise): boolean {
  if ((filler.structures.fingers ?? 0) > 0.15 || (filler.structures.forearms ?? 0) > 0.15) return true
  for (const [k, w] of Object.entries(main.structures) as [StructureId, number][]) {
    if (k === 'systemic') continue
    const f = filler.structures[k] ?? 0
    // Same main target, or a substantial shared load (e.g. pike push-ups after pull-ups on shoulders).
    if ((w >= 0.5 && f >= 0.5) || (w >= 0.3 && f >= 0.3 && w + f >= 1)) return true
  }
  // Before power work, only light fillers (hard core work hurts power output).
  if (main.intensity === 'power' && filler.intensity !== 'light') return true
  return false
}

interface Ctx {
  input: EngineInput
  rec: RecMap
  exercises: Exercise[]
  byId: Record<string, Exercise>
  usable: (ex: Exercise, allowManual?: boolean) => boolean
  lastDone: (id: string) => number // hours since, Infinity if never
}

function makeCtx(input: EngineInput, recovery: RecoveryState[]): Ctx {
  const rec = recoveryMap(recovery)
  const eq = new Set(input.profile.equipment)
  const disabled = new Set(input.profile.disabledExercises)
  const byId = Object.fromEntries(input.exercises.map((e) => [e.id, e]))
  const cache = new Map<string, number>()
  return {
    input,
    rec,
    exercises: input.exercises,
    byId,
    usable: (ex, allowManual = false) =>
      (allowManual || !ex.manualOnly) &&
      !disabled.has(ex.id) &&
      ex.equipment.every((e) => eq.has(e) || e === 'floor' || (e === 'pullupBar' && ex.pentaHangOk && eq.has('pentaHang'))) &&
      exerciseBlocker(ex, rec) === null,
    lastDone: (id) => {
      if (!cache.has(id)) {
        const h = exerciseHistory(input, id)[0]
        cache.set(id, h ? hoursBetween(h.date, input.now) : Infinity)
      }
      return cache.get(id)!
    },
  }
}

function workDuration(ex: Exercise, target: number, repeats?: number, repeatRest?: number) {
  if (ex.mode === 'time') {
    const r = repeats ?? (ex.perSide ? 2 : 1)
    return target * r + (repeatRest ?? 5) * (r - 1)
  }
  return ex.workSec
}

export function stepDuration(step: WorkoutStep, byId: Record<string, Exercise>) {
  if (step.kind === 'rest') return step.sec
  const ex = byId[step.exerciseId]
  return ex ? workDuration(ex, step.target, step.repeats, step.repeatRest) : 30
}

class Builder {
  steps: WorkoutStep[] = []
  blocks: WorkoutBlock[] = []
  notes: string[] = []
  fillerCount = new Map<string, number>()
  private ctx: Ctx
  constructor(ctx: Ctx) {
    this.ctx = ctx
  }

  get seconds() {
    return this.steps.reduce((t, s) => t + stepDuration(s, this.ctx.byId), 0)
  }

  private work(ex: Exercise, setNumber: number, totalSets: number, sug: Suggestion, filler = false): WorkoutStep {
    const v = ex.variants?.[(setNumber - 1) % ex.variants.length]
    let target = sug.target
    if (filler && ex.mode === 'reps' && ex.intensity !== 'light') target = Math.max(ex.targetMin - 2, Math.round(target * 0.7))
    const load = v ? sug.loadByVariant?.[v.label] : sug.loadKg
    return {
      kind: 'work',
      exerciseId: ex.id,
      setNumber,
      totalSets,
      mode: ex.mode,
      target,
      repeats: v?.repeats ?? ex.repeats ?? (ex.perSide && ex.mode === 'time' ? 2 : undefined),
      repeatRest: ex.repeatRest ?? (ex.perSide && ex.mode === 'time' ? 5 : undefined),
      loadKg: load,
      variant: v?.label,
      note:
        v?.warning ??
        (ex.pentaHangOk && ex.equipment.includes('pullupBar') && !this.ctx.input.profile.equipment.includes('pullupBar')
          ? 'Sur les poignées du Penta : corps gainé, pieds légèrement devant, pas de balancement'
          : undefined),
      filler,
      level: sug.level,
      levelLabel: sug.level != null ? ex.levels?.[sug.level] : undefined,
    }
  }

  rest(sec: number, nextLabel: string) {
    if (sec <= 0) return
    const last = this.steps[this.steps.length - 1]
    if (last?.kind === 'rest') {
      last.sec += sec
      last.nextLabel = nextLabel
    } else this.steps.push({ kind: 'rest', sec, nextLabel })
  }

  /** Main exercise with optional fillers performed inside its rest periods. */
  paired(main: Exercise, sets: number, fillers: Exercise[], warmupSet = false) {
    const { input } = this.ctx
    const sug = suggest(main, input)
    if (sug.note) this.notes.push(`${main.name} : ${sug.note}`)
    if (warmupSet && sug.loadKg != null) {
      const w = { ...this.work(main, 0, sets, { target: 3, loadKg: Math.max(0, Math.round(sug.loadKg * 0.5)) }) } as Extract<WorkoutStep, { kind: 'work' }>
      w.note = 'Série d’approche légère (≈50 %), ne compte pas'
      this.steps.push(w)
      this.rest(90, main.name)
    }
    const fillerSug = new Map(fillers.map((f) => [f.id, suggest(f, input)]))
    let fi = 0
    const used = new Set<string>()
    for (let i = 1; i <= sets; i++) {
      this.steps.push(this.work(main, i, sets, sug))
      if (i === sets) break
      const R = main.restSec
      const tr = input.rules.transitionSec
      // Long rests (repeaters) chain several fillers so that only ~1-2 min stay idle.
      let left = R
      let count = 0
      while (count < (R >= 300 ? 6 : 1)) {
        let filler: Exercise | undefined
        for (let k = 0; k < fillers.length; k++) {
          const f = fillers[(fi + k) % fillers.length]
          if ((this.fillerCount.get(f.id) ?? 0) < f.defaultSets) {
            filler = f
            fi = (fi + k + 1) % fillers.length
            break
          }
        }
        if (!filler) break
        const n = (this.fillerCount.get(filler.id) ?? 0) + 1
        const step = this.work(filler, n, filler.defaultSets, fillerSug.get(filler.id)!, true)
        const fw = stepDuration(step, this.ctx.byId)
        if (count > 0 && left - tr - fw < input.rules.restAfterFillerSec) break
        this.fillerCount.set(filler.id, n)
        used.add(filler.id)
        this.rest(tr, filler.name)
        this.steps.push(step)
        left -= tr + fw
        count++
      }
      this.rest(count ? Math.max(Math.min(input.rules.restAfterFillerSec, R), left) : R, main.name)
    }
    this.blocks.push({ main: main.id, filler: [...used].join(',') || undefined, sets })
  }

  /** Simple straight sets (warm-ups, circuits, finishers). */
  straight(ex: Exercise, sets: number, restSec = ex.restSec, sug = suggest(ex, this.ctx.input)) {
    for (let i = 1; i <= sets; i++) {
      this.steps.push(this.work(ex, i, sets, sug))
      if (i < sets) this.rest(restSec, ex.name)
    }
    this.blocks.push({ main: ex.id, sets })
  }

  circuit(exs: Exercise[], rounds: number, restSec: number) {
    const sugs = new Map(exs.map((e) => [e.id, suggest(e, this.ctx.input)]))
    for (const e of exs) {
      const n = sugs.get(e.id)?.note
      if (n) this.notes.push(`${e.name} : ${n}`)
    }
    for (let r = 1; r <= rounds; r++) {
      for (const e of exs) {
        if (r > e.defaultSets) continue
        if (this.steps.length) this.rest(restSec, e.name)
        this.steps.push(this.work(e, r, Math.min(rounds, e.defaultSets), sugs.get(e.id)!))
      }
    }
    for (const e of exs) this.blocks.push({ main: e.id, sets: Math.min(rounds, e.defaultSets) })
  }

  trimTrailingRest() {
    while (this.steps.length && this.steps[this.steps.length - 1].kind === 'rest') this.steps.pop()
  }
}

/** Order candidates: least recently done first, then catalogue order (deterministic). */
function freshest(ctx: Ctx, list: Exercise[]) {
  return [...list].sort((a, b) => {
    const da = Math.min(ctx.lastDone(a.id), 1e6)
    const db = Math.min(ctx.lastDone(b.id), 1e6)
    return db - da
  })
}

function pickFillers(ctx: Ctx, main: Exercise, max = 2): Exercise[] {
  const cands = ctx.exercises.filter(
    (e) => e.fillerOk && e.category !== 'recovery' && ctx.usable(e) && !competes(main, e),
  )
  // Prefer covering different structures: one core, one push/shoulder.
  const out: Exercise[] = []
  const coveredMain = new Set<string>()
  for (const e of freshest(ctx, cands)) {
    const mainStruct = Object.entries(e.structures).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]?.[0] ?? e.id
    if (coveredMain.has(mainStruct)) continue
    coveredMain.add(mainStruct)
    out.push(e)
    if (out.length >= max) break
  }
  return out
}

/**
 * Which finger strength exercise today: a reference test every 6 weeks (needs a scale),
 * repeaters at 80 % once in every 3 sessions (strength + strength-endurance, Devise 2022),
 * otherwise max hangs (pure max strength).
 */
function chooseFingerMax(ctx: Ctx, b: Builder): Exercise {
  const { input, byId } = ctx
  const base = byId['max-nohang']
  const test = byId['finger-test']
  if (test && ctx.usable(test, true)) {
    const last = lastFingerTest(input)
    if (!last || hoursBetween(last.date, input.now) >= FINGER_TEST_EVERY_DAYS * 24) {
      b.notes.push(last ? 'Test de force doigts : ça fait 6 semaines, on remesure pour recaler les charges.' : 'Premier test de force doigts : il sert à calculer tes charges.')
      return test
    }
  } else if (!input.profile.equipment.includes('scale') && !input.profile.disabledExercises.includes('finger-test')) {
    b.notes.push('Coche « Balance » dans Réglages pour activer le test de force doigts et des charges calculées.')
  }
  const rep = byId['repeater-nohang']
  if (rep && ctx.usable(rep, true) && fingerReference(input)) {
    const reps = exerciseHistory(input, rep.id)[0]?.date
    const maxSince = exerciseHistory(input, 'max-nohang').filter((h) => !reps || h.date > reps).length
    if (maxSince >= 2) return rep
  }
  return base
}

function warmupPull(b: Builder, ctx: Ctx) {
  const g = ctx.byId['warmup-general']
  if (g) b.straight(g, 1, 0)
  const scap = ctx.byId['scap-pullup']
  if (scap && ctx.usable(scap)) {
    b.rest(ctx.input.rules.transitionSec, scap.name)
    b.straight(scap, 1, 0, { target: 8 })
  }
  b.rest(45, 'Bloc principal')
}

export interface GenerateResult {
  plan?: WorkoutPlan
  reason?: string
}

export function generatePlan(focus: Focus, input: EngineInput, recovery: RecoveryState[], maxMin?: number): GenerateResult {
  const ctx = makeCtx(input, recovery)
  const budget = (maxMin ?? input.profile.sessionMaxMin) * 60
  const b = new Builder(ctx)
  const ex = (id: string) => ctx.byId[id]

  if (focus === 'rest' || focus === 'climbing') return {}

  const dl = deloadStatus(input)
  const vol = (n: number) => Math.max(2, Math.round(n * dl.volumeFactor))
  if (dl.active && dl.reason && focus !== 'lightFingers' && focus !== 'activeRecovery') b.notes.push(dl.reason)

  if (focus === 'maxStrength') {
    const fingers = chooseFingerMax(ctx, b)
    const pull = ctx.usable(ex('weighted-pullup')) ? ex('weighted-pullup') : ctx.usable(ex('archer-pullup'), true) ? ex('archer-pullup') : undefined
    const hardClimbH = lastHardClimbHours(input)
    const fingersOk =
      fingers && ctx.usable(fingers, true) && hardClimbH >= input.rules.minHoursFingersAfterHardClimb
    if (!pull && !fingersOk) {
      const why = exerciseBlocker(ex('weighted-pullup'), ctx.rec)
      return { reason: why ? `Pas de force max possible aujourd’hui : ${why}.` : 'Pas de force max possible aujourd’hui (exercice désactivé ou matériel manquant).' }
    }

    // Estimated cost of each block to fit the time budget.
    const blockSec = (e: Exercise, sets: number) => sets * workDuration(e, e.targetMax, e.repeats, e.repeatRest) + (sets - 1) * e.restSec
    const warm = 200
    let fingerSets = fingersOk ? vol(fingers.defaultSets) : 0
    let pullSets = pull ? vol(pull.defaultSets) : 0
    const total = () => warm + (fingerSets ? blockSec(fingers, fingerSets) + 120 : 0) + (pullSets ? blockSec(pull!, pullSets) : 0)
    while (total() > budget && (fingerSets > 3 || pullSets > 3)) {
      if (pullSets >= fingerSets && pullSets > 3) pullSets--
      else fingerSets--
    }
    if (total() > budget && fingerSets && pullSets) {
      // keep the one done least recently
      if (ctx.lastDone(fingers.id) >= ctx.lastDone(pull!.id)) pullSets = 0
      else fingerSets = 0
      b.notes.push('Temps limité : un seul bloc principal aujourd’hui.')
    }

    warmupPull(b, ctx)
    if (fingerSets) {
      // finger warm-up: a few progressive light hangs
      const light = ex('light-nohang')
      if (light) {
        b.steps.push({ kind: 'work', exerciseId: light.id, setNumber: 0, totalSets: 1, mode: 'time', target: 10, repeats: 4, repeatRest: 15, variant: '4 doigts', note: 'Échauffement doigts : charge progressive 30 → 70 %' })
        b.rest(90, fingers.name)
      }
      b.paired(fingers, fingerSets, pickFillers(ctx, fingers, fingers.restSec >= 300 ? 3 : 2))
      b.notes.push('Doigts avant le tirage : la qualité des suspensions passe en premier.')
      if (pullSets) b.rest(120, pull!.name)
    } else if (fingers && ctx.usable(fingers, true) === false) {
      const why = exerciseBlocker(fingers, ctx.rec)
      if (why) b.notes.push(`Pas de doigts en force aujourd’hui (${why}).`)
    } else if (fingers && hardClimbH < input.rules.minHoursFingersAfterHardClimb) {
      b.notes.push('Pas de doigts en force : séance de bloc intense il y a moins de 24 h.')
    }
    if (pullSets && pull) b.paired(pull, pullSets, pickFillers(ctx, pull), pull.loadable)
    b.trimTrailingRest()
    return { plan: finish(b, focus, 'Force maximale') }
  }

  if (focus === 'power') {
    const main = ex('explosive-pullup')
    if (!main || !ctx.usable(main)) return { reason: `Puissance impossible : ${main ? exerciseBlocker(main, ctx.rec) ?? 'exercice désactivé' : 'exercice manquant'}.` }
    warmupPull(b, ctx)
    b.paired(main, vol(main.defaultSets), pickFillers(ctx, main))
    // core finisher
    const fin = [ex('hanging-knee-raise'), ex('hollow-body')].find((e) => e && ctx.usable(e))
    if (fin && b.seconds + 240 < budget) {
      b.rest(90, fin.name)
      b.straight(fin, 2)
    }
    b.trimTrailingRest()
    b.notes.push('Arrête la série dès que la vitesse baisse : en puissance, la qualité prime.')
    return { plan: finish(b, focus, 'Puissance') }
  }

  if (focus === 'complementary') {
    const pool = ctx.exercises.filter((e) => e.category === 'complementary' && !e.warmup && !e.finisherOnly && ctx.usable(e))
    if (pool.length < 2) return { reason: 'Pas assez de structures disponibles pour du renforcement.' }
    // one per family, least recently done first
    const families: ((e: Exercise) => boolean)[] = [
      (e) => (e.structures.push ?? 0) >= 0.6,
      (e) => e.tags.includes('gainage'),
      (e) => (e.structures.shoulders ?? 0) >= 0.6 && (e.structures.push ?? 0) < 0.6,
      (e) => e.tags.includes('antagonistes') && (e.structures.forearms ?? 0) > 0,
      (e) => e.tags.includes('gainage'),
    ]
    const chosen: Exercise[] = []
    for (const fam of families) {
      const c = freshest(ctx, pool.filter((e) => fam(e) && !chosen.includes(e)))[0]
      if (c) chosen.push(c)
    }
    const est = (list: Exercise[], r: number) =>
      list.reduce((t, e) => t + Math.min(r, e.defaultSets) * (workDuration(e, e.targetMax, e.repeats) + 30), 0)
    let list = chosen
    let rounds = dl.active ? 2 : 3
    while (rounds > 1 && est(list, rounds) > budget * 0.9) rounds--
    while (list.length > 2 && est(list, rounds) > budget) list = list.slice(0, -1)
    b.circuit(list, rounds, 30)
    const fin = ex('hanging-knee-raise')
    if (fin && ctx.usable(fin) && b.seconds + 200 < budget) {
      b.rest(60, fin.name)
      b.straight(fin, 2)
    }
    b.trimTrailingRest()
    b.notes.push('Circuit sans temps mort : les exercices s’enchaînent sur des zones différentes.')
    return { plan: finish(b, focus, 'Renforcement complémentaire') }
  }

  if (focus === 'lightFingers') {
    const light = ex('light-nohang')
    if (!light || !ctx.usable(light)) return { reason: `Doigts pas disponibles${light ? ` (${exerciseBlocker(light, ctx.rec)})` : ''}.` }
    const fillers = [ex('finger-extension'), ex('band-external-rotation')].filter((e): e is Exercise => !!e && ctx.usable(e))
    b.paired(light, light.defaultSets, fillers)
    b.trimTrailingRest()
    b.notes.push('Effort ≤ 4/10, pieds au sol. Si une prise à 2 doigts gêne, saute-la.')
    return { plan: finish(b, focus, 'No-hang léger') }
  }

  // active recovery
  for (const id of ['shoulder-mobility', 'forearm-mobility', 'hip-mobility']) {
    const e = ex(id)
    if (e && ctx.usable(e)) {
      if (b.steps.length) b.rest(input.rules.transitionSec, e.name)
      b.straight(e, 1)
    }
  }
  b.notes.push('Ajoute 20–30 min de marche si tu peux : ça aide sans fatiguer.')
  return { plan: finish(b, focus, 'Récupération active') }
}

/**
 * Optional short finger block on a climbing day, done after the climbing warm-up and
 * before limit attempts ("keep hard days hard", Lattice). Only when fingers are fresh.
 */
export function generatePreClimb(input: EngineInput, recovery: RecoveryState[]): WorkoutPlan | undefined {
  const ctx = makeCtx(input, recovery)
  const fingers = ctx.byId['max-nohang']
  if (!fingers || !ctx.usable(fingers)) return undefined
  if (lastHardClimbHours(input) < 48) return undefined
  const b = new Builder(ctx)
  b.paired(fingers, 3, [])
  b.trimTrailingRest()
  b.notes.push('À faire après ton échauffement sur blocs faciles, avant les essais durs. Puis 10–15 min de transition avant tes blocs max.')
  return finish(b, 'maxStrength', 'Doigts avant de grimper')
}

function finish(b: Builder, focus: Focus, title: string): WorkoutPlan {
  return {
    focus,
    title,
    blocks: b.blocks,
    steps: b.steps,
    estimatedMin: Math.max(1, Math.round(b.seconds / 60)),
    notes: b.notes,
  }
}

export function lastHardClimbHours(input: EngineInput): number {
  const hard = input.sessions
    .filter((s) => !s.planned && s.type === 'climbing' && new Date(s.date) <= input.now)
    .filter((s) => s.rpe >= 7 || ['force', 'puissance', 'mixte'].includes(s.climbing?.sessionType ?? 'force'))
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  return hard ? hoursBetween(hard.date, input.now) : Infinity
}
