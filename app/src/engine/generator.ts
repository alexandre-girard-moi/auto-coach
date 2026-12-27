import { dumbbellLoads, snapDown, snapToList } from './plates'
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
import { effectiveMaxPullups, exerciseHistory, fingerReference, FINGER_TEST_EVERY_DAYS, lastFingerTest, MINOR_BLOCKED, scaleSaturated, suggest, type Suggestion } from './progression'
import { DELOAD_FINGER_FACTOR, DELOAD_FINGER_SETS, deloadStatus } from './periodization'
import { recoveryMap } from './recovery'
import { FINGER_MAX_IDS, fingerMaxBlocker, fingerWeekDone, fingerWeekTarget, lastHardClimbHours } from './fingers'
import { returnFromBreak } from './breaks'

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
    const zone = STRUCTURE_SHORT[k].toLowerCase()
    if (st.status === 'pain' && w >= 0.1) {
      // Red flag: nothing on the zone until a medical opinion. Level >= 3: zone not loaded.
      // Level <= 2: light / moderate work stays possible ("stay under 3/10").
      if (st.pain?.redFlag) return `drapeau rouge (${zone}) : avis médical d’abord`
      if ((st.pain?.level ?? 10) >= 3 || hard) return `douleur signalée (${zone})`
    }
    // Return after pain on elbows, shoulders, forearms: first half, no max / power work on the
    // zone; second half, strength work comes back with reduced loads (progressive loading), but
    // power work and the exercises that load the zone the most stay out until the end.
    if (st.reprise && hard && w >= 0.3 && k !== 'fingers' && k !== 'systemic' && (st.reprise.stage === 1 || ex.intensity === 'power' || w >= 0.9)) {
      return `reprise ${zone} (jour ${st.reprise.day}/${st.reprise.totalDays}) : pas d’intensité max`
    }
    // Finger return, first half: no dynamic catches on the bar (strict pulling stays possible).
    if (k === 'fingers' && st.reprise?.stage === 1 && ex.intensity === 'power' && w >= 0.2) {
      return `reprise doigts (jour ${st.reprise.day}/${st.reprise.totalDays}) : pas d’explosif`
    }
    const status = st.status === 'pain' ? st.baseStatus : st.status
    const main = w >= 0.5
    const secondary = w >= 0.2
    let max: RecoveryStatus = 'unavailable'
    // Light work (e.g. light no-hang at 30–40 %) is fine on a fatigued structure, not on an unavailable one.
    if (main) max = hard ? 'available' : ex.intensity === 'light' ? 'fatigued' : 'partial'
    else if (secondary) max = hard ? 'partial' : 'fatigued'
    if (!le(status, max)) return `${zone} : ${STATUS_LABEL[status].toLowerCase()}`
  }
  return null
}

/** Two exercises compete if they load the same structure, or the filler uses grip. */
export function competes(main: Exercise, filler: Exercise): boolean {
  // Light extensor work (wrist extension, elbow prevention) is fine during pull rests, never next to finger work.
  const lightAntagonist =
    filler.intensity === 'light' && filler.tags.includes('antagonistes') && (filler.structures.fingers ?? 0) === 0 && (filler.structures.forearms ?? 0) <= 0.3
  if (lightAntagonist && (main.structures.fingers ?? 0) >= 0.5) return true
  if (!lightAntagonist && ((filler.structures.fingers ?? 0) > 0.15 || (filler.structures.forearms ?? 0) > 0.15)) return true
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
  /** Why an exercise cannot be done now (recovery, pain, finger readiness), null if it can. */
  blocker: (ex: Exercise) => string | null
  lastDone: (id: string) => number // hours since, Infinity if never
}

function makeCtx(input: EngineInput, recovery: RecoveryState[]): Ctx {
  const rec = recoveryMap(recovery)
  const eq = new Set(input.profile.equipment)
  const disabled = new Set(input.profile.disabledExercises)
  const byId = Object.fromEntries(input.exercises.map((e) => [e.id, e]))
  const cache = new Map<string, number>()
  // Max finger work has its own readiness rule (engine/fingers.ts); other structures use the generic one.
  const blocker = (ex: Exercise) =>
    input.profile.under18 && MINOR_BLOCKED.includes(ex.id)
      ? 'moins de 18 ans : ni travail max des doigts, ni lest'
      : FINGER_MAX_IDS.includes(ex.id)
      ? fingerMaxBlocker(input, rec, ex.id) ?? exerciseBlocker(ex, { ...rec, fingers: { ...rec.fingers, status: 'available' } })
      : exerciseBlocker(ex, rec)
  return {
    input,
    rec,
    exercises: input.exercises,
    byId,
    blocker,
    usable: (ex, allowManual = false) =>
      (allowManual || !ex.manualOnly) &&
      !disabled.has(ex.id) &&
      ex.equipment.every((e) => eq.has(e) || e === 'floor' || (e === 'pullupBar' && ex.pentaHangOk && eq.has('pentaHang'))) &&
      blocker(ex) === null,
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

/** "Prépare-toi" countdown before every timed set in the player (seconds). */
export const READY_SEC = 5

/** Real duration of a list of steps as played: work + rest + the ready countdown of timed sets. */
export function planSeconds(steps: WorkoutStep[], byId: Record<string, Exercise>) {
  return steps.reduce((t, s) => t + stepDuration(s, byId) + (s.kind === 'work' && s.mode === 'time' ? READY_SEC : 0), 0)
}

export function stepDuration(step: WorkoutStep, byId: Record<string, Exercise>) {
  if (step.kind === 'rest') return step.sec
  const ex = byId[step.exerciseId]
  return ex ? workDuration(ex, step.target, step.repeats, step.repeatRest) : 30
}

/** Loads scaled by a factor (deload week), rounded like the rest of the app. */
function scaleSug(sug: Suggestion, f: number): Suggestion {
  if (f === 1) return sug
  return {
    ...sug,
    loadKg: sug.loadKg != null ? Math.max(0, Math.round((sug.loadKg * f) / 1.25) * 1.25) : undefined,
    loadByVariant: sug.loadByVariant ? Object.fromEntries(Object.entries(sug.loadByVariant).map(([k, v]) => [k, Math.round(v * f * 2) / 2])) : undefined,
  }
}

/** Elbow / shoulder / forearm return after pain: loads -20 % on exercises loading the zone. */
function withRepriseLoads(ex: Exercise, sug: Suggestion, rec: RecMap, notes: string[]): Suggestion {
  const zones = (['forearms', 'elbowFlexors', 'shoulders'] as StructureId[]).filter((k) => rec[k]?.reprise && (ex.structures[k] ?? 0) >= 0.3)
  if (!zones.length || sug.reprise || (sug.loadKg == null && !sug.loadByVariant)) return sug
  notes.push(`Reprise (${zones.map((k) => STRUCTURE_SHORT[k].toLowerCase()).join(', ')}) : charges −20 % sur ${ex.name.toLowerCase()}.`)
  return {
    ...sug,
    loadKg: sug.loadKg != null ? Math.max(0, Math.round((sug.loadKg * 0.8) / 1.25) * 1.25) : undefined,
    loadByVariant: sug.loadByVariant ? Object.fromEntries(Object.entries(sug.loadByVariant).map(([k, v]) => [k, Math.round(v * 0.8 * 2) / 2])) : undefined,
  }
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
    return planSeconds(this.steps, this.ctx.byId)
  }

  private painNoted = new Set<StructureId>()

  /** Cue once per zone when an exercise loads a zone with a low-level pain. */
  private painCue(ex: Exercise) {
    for (const [k, w] of Object.entries(ex.structures) as [StructureId, number][]) {
      const st = this.ctx.rec[k]
      if (w >= 0.1 && st?.status === 'pain' && !this.painNoted.has(k)) {
        this.painNoted.add(k)
        this.notes.push(`Douleur légère (${STRUCTURE_SHORT[k].toLowerCase()}) : reste sous 3/10, et pas pire demain matin.`)
      }
    }
  }

  private work(ex: Exercise, setNumber: number, totalSets: number, sug: Suggestion, filler = false): WorkoutStep {
    if (setNumber > 0) this.painCue(ex)
    const v = ex.variants?.[(setNumber - 1) % ex.variants.length]
    let target = sug.target
    if (filler && ex.mode === 'reps' && ex.intensity !== 'light') target = Math.max(ex.targetMin - 2, Math.round(target * 0.7))
    let load = v ? sug.loadByVariant?.[v.label] : sug.loadKg
    // Added weight (pull-ups): only loads the user's plates can build.
    if (load != null && ex.id === 'weighted-pullup') load = snapDown(load, this.ctx.input.profile.plates)
    // Dumbbell: only what the bar and plate pairs build, never below the empty bar.
    if (load != null && ex.dumbbell) {
      const loads = dumbbellLoads(this.ctx.input.profile.dumbbellBarKg, this.ctx.input.profile.plates)
      if (loads.length) load = snapToList(load, loads)
    }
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

  /**
   * Long warm-up / transition rest filled with one short dynamic mobility drill (no grip),
   * keeping `keep` seconds of real rest before the next effort.
   */
  restWithMobility(sec: number, nextLabel: string, keep = 60) {
    const tr = this.ctx.input.rules.transitionSec
    const mob = this.ctx.exercises
      .filter((e) => e.tags.includes('mobilite') && this.ctx.usable(e) && (this.fillerCount.get(e.id) ?? 0) < e.defaultSets)
      .sort((a, b) => (this.fillerCount.get(a.id) ?? 0) - (this.fillerCount.get(b.id) ?? 0))[0]
    if (!mob || sec < keep + tr + mob.workSec) {
      this.rest(sec, nextLabel)
      return
    }
    const n = (this.fillerCount.get(mob.id) ?? 0) + 1
    this.fillerCount.set(mob.id, n)
    this.rest(tr, mob.name)
    this.steps.push(this.work(mob, n, mob.defaultSets, { target: mob.targetMin }, true))
    this.rest(Math.max(keep, sec - tr - mob.workSec), nextLabel)
  }

  /** Main exercise with optional fillers performed inside its rest periods. */
  paired(main: Exercise, sets: number, fillers: Exercise[], warmupSet = false, loadFactor = 1) {
    const { input } = this.ctx
    const sug = withRepriseLoads(main, scaleSug(suggest(main, input), loadFactor), this.ctx.rec, this.notes)
    if (sug.note) this.notes.push(`${main.name} : ${sug.note}`)
    if (warmupSet && sug.loadKg != null) {
      // Ramp: 50 % x3 then 75 % x2 (approach sets, not stored).
      const ramp: [number, number, number][] = [[0.5, 3, 60], [0.75, 2, 90]]
      for (const [pct, reps, rest] of ramp) {
        const load = Math.max(0, Math.round((sug.loadKg * pct) / 1.25) * 1.25)
        const w = { ...this.work(main, 0, sets, { target: reps, loadKg: load }) } as Extract<WorkoutStep, { kind: 'work' }>
        w.note = `Série d’approche (≈${Math.round(pct * 100)} %), ne compte pas`
        this.steps.push(w)
        if (rest >= 90) this.restWithMobility(rest + 30, main.name)
        else this.rest(rest, main.name)
      }
    }
    const fillerSug = new Map(fillers.map((f) => [f.id, suggest(f, input)]))
    let fi = 0
    const used = new Set<string>()
    for (let i = 1; i <= sets; i++) {
      this.steps.push(this.work(main, i, sets, sug))
      if (i === sets) break
      const R = main.restSec
      const tr = input.rules.transitionSec
      // Fillers fill the rest so that only the real recovery stays idle:
      // 90 s before a max-intensity set, 60 s otherwise. Long rests take several fillers.
      // The rest can stretch to fit the fillers + the real recovery (fillers do not load the main structures).
      const restAfter = main.intensity === 'max' ? 90 : input.rules.restAfterFillerSec
      const maxFillers = R >= 300 ? 6 : R >= 150 ? 2 : 1
      let left = R
      let count = 0
      while (count < maxFillers) {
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
        // Up to 2 fillers always (the rest stretches); very long rests add more while the real recovery is kept.
        if (count >= 2 && left - tr - fw < restAfter) break
        this.fillerCount.set(filler.id, n)
        used.add(filler.id)
        this.rest(tr, filler.name)
        this.steps.push(step)
        left -= tr + fw
        count++
      }
      this.rest(count ? Math.max(Math.min(R >= 150 ? restAfter : input.rules.restAfterFillerSec, R), left) : R, main.name)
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

function pickFillers(ctx: Ctx, main: Exercise, max = main.restSec >= 150 ? 3 : 2): Exercise[] {
  const cands = ctx.exercises.filter(
    (e) => e.fillerOk && e.category !== 'recovery' && ctx.usable(e) && !competes(main, e),
  )
  // Prefer covering different structures: one core, one push/shoulder. Around finger and pulling
  // work, injury prevention first (shoulders, extensors, push), core after.
  const prevention = (e: Exercise) => e.tags.includes('epaules') || e.tags.includes('antagonistes')
  const prevFirst = (main.structures.fingers ?? 0) >= 0.5 || (main.structures.pulling ?? 0) >= 0.5
  const ordered = freshest(ctx, cands)
  if (prevFirst) ordered.sort((a, b) => Number(prevention(b)) - Number(prevention(a)))
  const out: Exercise[] = []
  const coveredMain = new Set<string>()
  for (const e of ordered) {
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
function chooseFingerMax(ctx: Ctx, b: Builder, deload = false): Exercise {
  const { input, byId } = ctx
  const base = byId['max-nohang']
  // Deload week: max hangs only, lighter (no test, no repeaters).
  if (deload) return base
  const test = byId['finger-test']
  // First test at the 3rd finger strength session: two sessions of max hangs to learn the
  // device and the grip before an all-out effort.
  const hangSessions = exerciseHistory(input, 'max-nohang').length
  if (test && ctx.usable(test, true) && !lastFingerTest(input) && hangSessions < 2) {
    b.notes.push(`Test de force doigts à ta 3e séance doigts (après ${2 - hangSessions} séance${hangSessions === 1 ? '' : 's'} de suspensions pour prendre tes repères).`)
  } else if (test && ctx.usable(test, true)) {
    const last = lastFingerTest(input)
    // A test done without entering the scale reading still counts: no new all-out test every session.
    const lastDone = exerciseHistory(input, 'finger-test')[0]
    const unmeasured = lastDone && (!last || lastDone.date > last.date) && hoursBetween(lastDone.date, input.now) < FINGER_TEST_EVERY_DAYS * 24
    if (unmeasured) {
      b.notes.push('Ton dernier test n’a pas de lecture de balance : suspensions à la sensation (8/10). Au prochain test, entre la lecture pendant le repos.')
    } else if (!last || hoursBetween(last.date, input.now) >= FINGER_TEST_EVERY_DAYS * 24) {
      b.notes.push(last ? 'Test de force doigts : ça fait 6 semaines, on remesure pour recaler les charges.' : 'Premier test de force doigts : il sert à calculer tes charges.')
      return test
    }
  } else if (test && test.equipment.every((e) => input.profile.equipment.includes(e)) && !input.profile.disabledExercises.includes(test.id)) {
    // Test due but not possible today: say why instead of silently doing max hangs.
    const last = lastFingerTest(input)
    const why = ctx.blocker(test)
    if (why && !input.profile.under18 && ctx.usable(base) && (!last || hoursBetween(last.date, input.now) >= FINGER_TEST_EVERY_DAYS * 24)) b.notes.push(`Test de force doigts reporté (${why}).`)
  } else if (!input.profile.equipment.includes('scale') && input.profile.equipment.includes('penta') && !input.profile.disabledExercises.includes('finger-test')) {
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

/**
 * Progressive finger warm-up before max finger work: 4 x 7 s at 40 / 60 / 75 / 85 % of the
 * target load (scale reading shown and spoken), 45 s apart, then 2 min. Before the max test,
 * 2 extra hangs of 5 s at 90 % and 3 min of rest. Warm-up steps are not stored.
 */
function fingerWarmup(b: Builder, ctx: Ctx, main: Exercise, loadFactor = 1, steps = [0.4, 0.6, 0.75, 0.85]) {
  const light = ctx.byId['light-nohang']
  if (!light) return
  const grip = '4 doigts semi-arqué'
  const ref = main.id === 'finger-test' ? fingerReference(ctx.input)?.[grip] : suggest(main, ctx.input).loadByVariant?.[grip]
  const target = ref != null ? ref * loadFactor : undefined
  const hang = (pct: number, sec: number, label: string): WorkoutStep => ({
    kind: 'work',
    exerciseId: light.id,
    setNumber: 0,
    totalSets: 1,
    mode: 'time',
    target: sec,
    variant: '4 doigts',
    loadKg: target != null ? Math.round(target * pct * 2) / 2 : undefined,
    note: `Échauffement doigts ${label} : ≈${Math.round(pct * 100)} %${target != null ? '' : ' de ton effort max'}`,
  })
  steps.forEach((pct, i) => {
    b.steps.push(hang(pct, 7, `${i + 1}/${steps.length}`))
    if (i < steps.length - 1) b.rest(45, 'Palier suivant')
    else if (main.id === 'finger-test') b.rest(60, 'Palier suivant')
    else b.restWithMobility(150, main.name, 90)
  })
  if (main.id === 'finger-test') {
    b.steps.push(hang(0.9, 5, 'test 1/2'))
    b.rest(60, 'Palier suivant')
    b.steps.push(hang(0.9, 5, 'test 2/2'))
    b.restWithMobility(180, main.name, 90)
  }
}

/** Last measured finger set read 0 on the scale without a backpack: the bodyweight was not enough. */
function lastReadingSaturated(input: EngineInput): boolean {
  const ids = new Set(['max-nohang', 'finger-test', 'repeater-nohang'])
  const sessions = new Map(input.sessions.map((s) => [s.id, s.date]))
  const last = input.sets
    .filter((s) => ids.has(s.exerciseId) && !s.skipped && s.assistKg != null && sessions.has(s.sessionId))
    .sort((a, b) => sessions.get(a.sessionId)!.localeCompare(sessions.get(b.sessionId)!))
    .pop()
  return !!last && scaleSaturated(last)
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

/** Finger / pull set counts that fit the budget: pull shrinks first down to 2, fingers down to 3. */
function fitBudget(f: number, p: number, over: (f: number, p: number) => boolean) {
  while (over(f, p) && (f > 3 || p > 2)) {
    if (p > 2 && (p >= f || f <= 3)) p--
    else f--
  }
  return { f, p }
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
  // Plans generated during a deload week are flagged, and the session saved from them too.
  const tagDeload = (p: WorkoutPlan): WorkoutPlan => (dl.active ? { ...p, deload: true } : p)
  const vol = (n: number) => Math.max(2, Math.round(n * dl.volumeFactor))
  if (dl.active && dl.reason && focus !== 'lightFingers' && focus !== 'activeRecovery') b.notes.push(dl.reason)

  if (focus === 'maxStrength') {
    const fingers = chooseFingerMax(ctx, b, dl.active)
    if (lastReadingSaturated(input)) {
      b.notes.push('La dernière fois, ta balance est tombée à 0 : tu soulèves tout ton poids, la vraie charge n’est pas mesurée. Accroche environ 10 kg à ta ceinture, debout sur la balance : l’app les compte (réglable au début de la séance).')
    }
    const fingerFactor = dl.active && fingers.id === 'max-nohang' ? DELOAD_FINGER_FACTOR : 1
    const grip = input.profile.pentaGrip?.trim()
    if (grip) b.notes.push(`Prise Penta : ${grip} (la même à chaque séance).`)
    // Pull choice from the strict pull-ups the user can do: base work up to 10, added load above,
    // archer pull-ups (no weights) from 12.
    const maxPull = effectiveMaxPullups(input)
    const pull =
      maxPull > 10 && ctx.usable(ex('weighted-pullup'))
        ? ex('weighted-pullup')
        : maxPull >= 12 && ex('archer-pullup') && ctx.usable(ex('archer-pullup'), true)
          ? ex('archer-pullup')
          : ex('pullup-base') && ctx.usable(ex('pullup-base'), true)
            ? ex('pullup-base')
            : undefined
    // Finger strength of the week already done (pre-climb blocks count): pulling session.
    const fingerTarget = fingerWeekTarget(input, dl.active)
    const fingerWeekFull = fingerTarget > 0 && fingerWeekDone(input) >= fingerTarget && !!pull
    if (fingerWeekFull) b.notes.push(`Doigts : ${fingerTarget}/${fingerTarget} séances de force cette semaine, c’est fait. Séance centrée sur les tractions.`)
    const fingersOk = fingers && !fingerWeekFull && ctx.usable(fingers, true)
    if (!pull && !fingersOk) {
      const why = exerciseBlocker(ex('weighted-pullup'), ctx.rec)
      return { reason: why ? `Pas de force max possible aujourd’hui : ${why}.` : 'Pas de force max possible aujourd’hui (exercice désactivé ou matériel manquant).' }
    }

    // Build the real session and shrink it until it fits the time budget (exact duration:
    // warm-ups, ramps, fillers and the player's ready countdowns included).
    const build = (fingerSets: number, pullSets: number, extraNote?: string) => {
      const nb = new Builder(ctx)
      nb.notes.push(...b.notes)
      if (extraNote) nb.notes.push(extraNote)
      warmupPull(nb, ctx)
      if (fingerSets) {
        if (fingerFactor < 1) nb.notes.push(`Décharge doigts : ${fingerSets} séries à −10 %.`)
        fingerWarmup(nb, ctx, fingers, fingerFactor)
        nb.paired(fingers, fingerSets, pickFillers(ctx, fingers), false, fingerFactor)
        nb.notes.push('Doigts avant le tirage : la qualité des suspensions passe en premier.')
        if (pullSets) nb.restWithMobility(120, pull!.name, 60)
      } else if (!fingerWeekFull && fingers && fingers.equipment.every((e) => input.profile.equipment.includes(e)) && !input.profile.disabledExercises.includes(fingers.id)) {
        // (no note when the user simply has no finger equipment)
        const why = ctx.blocker(fingers)
        if (why) nb.notes.push(`Pas de doigts en force aujourd’hui (${why}).`)
      }
      if (pullSets && pull) nb.paired(pull, pullSets, pickFillers(ctx, pull), pull.loadable)
      nb.trimTrailingRest()
      return nb
    }
    // Normal volume first, fitted to the time budget; a deload then cuts what would really be done
    // (cutting the default counts did nothing when the budget had already shrunk them).
    let fingerSets = fingersOk ? fingers.defaultSets : 0
    // Without fingers, one more pull set (the time is there).
    let pullSets = pull ? pull.defaultSets + (fingerSets ? 0 : 1) : 0
    if (dl.active) {
      const fit = fitBudget(fingerSets, pullSets, (f, p) => build(f, p).seconds > budget)
      fingerSets = fit.f ? Math.min(DELOAD_FINGER_SETS, Math.max(2, fit.f - 1)) : 0
      pullSets = fit.p ? (fingerSets ? Math.max(1, Math.round(fit.p * dl.volumeFactor)) : vol(fit.p)) : 0
    }
    let nb = build(fingerSets, pullSets)
    // Shrink pull first down to 2 sets (secondary block), fingers down to 3.
    while (nb.seconds > budget && (fingerSets > 3 || pullSets > 2)) {
      if (pullSets > 2 && (pullSets >= fingerSets || fingerSets <= 3)) pullSets--
      else fingerSets--
      nb = build(fingerSets, pullSets)
    }
    if (nb.seconds > budget && fingerSets && pullSets) {
      // keep the one done least recently
      if (ctx.lastDone(fingers.id) >= ctx.lastDone(pull!.id)) pullSets = 0
      else fingerSets = 0
      nb = build(fingerSets, pullSets, 'Temps limité : un seul bloc principal aujourd’hui.')
    }
    return { plan: tagDeload(finish(nb, focus, 'Force maximale')) }
  }

  if (focus === 'power') {
    const main = ex('explosive-pullup')
    if (effectiveMaxPullups(input) < 12) return { reason: 'Puissance : il faut d’abord 12 tractions strictes. On construit la force de base.' }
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
    if (campusReady(input)) b.notes.push('Campus board débloqué : à la salle, tu peux remplacer cette séance par 5 montées 1-3-5 / 1-4-7 sur grosses lattes (voir l’exercice).')
    return { plan: tagDeload(finish(b, focus, 'Puissance')) }
  }

  if (focus === 'complementary') {
    const pool = ctx.exercises.filter((e) => e.category === 'complementary' && !e.warmup && !e.finisherOnly && !e.tags.includes('mobilite') && ctx.usable(e))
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
    // Hanging knee raises only when the circuit has less than 2 core exercises: otherwise the
    // session ends on core work only (and they add grip on the day after a climb).
    const fin = ex('hanging-knee-raise')
    if (fin && ctx.usable(fin) && list.filter((e) => e.tags.includes('gainage')).length < 2 && b.seconds + 200 < budget) {
      b.rest(60, fin.name)
      b.straight(fin, 2)
    }
    b.trimTrailingRest()
    b.notes.push('Circuit sans temps mort : les exercices s’enchaînent sur des zones différentes.')
    return { plan: tagDeload(finish(b, focus, 'Renforcement complémentaire')) }
  }

  if (focus === 'lightFingers') {
    const light = ex('light-nohang')
    if (!light || !ctx.usable(light)) {
      const eq = new Set(input.profile.equipment)
      const why = !light
        ? 'exercice manquant'
        : input.profile.disabledExercises.includes(light.id)
          ? 'exercice désactivé dans Réglages'
          : !light.equipment.every((e) => eq.has(e) || e === 'floor')
            ? 'pas de matériel doigts coché (Penta)'
            : ctx.blocker(light) ?? 'non disponible'
      return { reason: `Pas de no-hang léger : ${why}.` }
    }
    const fillers = [ex('finger-extension'), ex('band-external-rotation')].filter((e): e is Exercise => !!e && ctx.usable(e))
    const rep = ctx.rec.fingers.reprise
    // Finger return, first half: 4 fingers only, <= 40 % of max.
    const lightEx = rep?.stage === 1 ? { ...light, variants: light.variants?.filter((v) => v.label.startsWith('4')) } : light
    if (rep) b.notes.push(`Reprise doigts (jour ${rep.day}/${rep.totalDays}) : ${rep.stage === 1 ? '4 doigts seulement, ≤ 40 % de ta force max' : 'charge progressive, toujours sans douleur'}.`)
    // Deload week: one set less.
    b.paired(lightEx, dl.active ? Math.max(2, light.defaultSets - 1) : light.defaultSets, fillers)
    b.trimTrailingRest()
    b.notes.push('Effort ≤ 4/10 (30–40 % de ta force max), pieds au sol.')
    return { plan: tagDeload(finish(b, focus, 'No-hang léger')) }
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
  return { plan: tagDeload(finish(b, focus, 'Récupération active')) }
}

/**
 * Optional short finger block on a climbing day, done after the climbing warm-up and
 * before limit attempts ("keep hard days hard", Lattice). Only when fingers are fresh.
 * Done at the gym: 10 s hangs on the gym fingerboard (no scale, no Penta), the edge size sets the
 * load. Rests are taken off the board so that others can use it.
 */
export function generatePreClimb(input: EngineInput, recovery: RecoveryState[]): WorkoutPlan | undefined {
  const ctx = makeCtx(input, recovery)
  const fingers = ctx.byId['gym-hang']
  if (!fingers || !ctx.usable(fingers, true)) return undefined
  if (lastHardClimbHours(input) < 48) return undefined
  // No pre-climb block during a return after pain, or with pain / return on arms and shoulders.
  if ((['fingers', 'forearms', 'elbowFlexors', 'shoulders'] as StructureId[]).some((k) => ctx.rec[k].reprise || ctx.rec[k].status === 'pain')) return undefined
  // Deload week, or first days back after a break: no extra finger exposure.
  if (deloadStatus(input).active || returnFromBreak(input)) return undefined
  const b = new Builder(ctx)
  // Done after the climbing warm-up, which already loads the fingers progressively (easy boulders,
  // small edges): two short hangs on a big hold are enough.
  for (const [i, note] of ['Échauffement 1/2 : grosse prise (30 mm ou plus), effort 5/10', 'Échauffement 2/2 : grosse prise, effort 7/10'].entries()) {
    b.steps.push({ kind: 'work', exerciseId: fingers.id, setNumber: 0, totalSets: 1, mode: 'time', target: 5, note })
    b.rest(i === 0 ? 60 : 120, i === 0 ? 'Échauffement 2/2' : fingers.name)
  }
  b.paired(fingers, 3, [])
  b.trimTrailingRest()
  b.notes.push('Au fingerboard de la salle, après ton échauffement sur blocs faciles, avant les essais durs. Repos loin de la planche : laisse la place aux autres. Puis 10 min de transition avant tes blocs max.')
  return { ...finish(b, 'maxStrength', 'Doigts avant de grimper'), kind: 'preClimb' }
}

/**
 * Campus board unlocked: finger strength at least ~115 % of bodyweight on 20 mm (max hangs,
 * reference grip) and 6 months since the first max finger session. Campus work loads the pulleys
 * dynamically: done too early it is a classic cause of pulley injury.
 */
export const CAMPUS_FINGER_PCT = 1.15
export function campusReady(input: EngineInput): boolean {
  if (input.profile.under18) return false
  const ref = fingerReference(input)?.['4 doigts semi-arqué']
  if (ref == null || ref / input.profile.bodyweightKg < CAMPUS_FINGER_PCT) return false
  const first = input.sets.filter((s) => !s.skipped && FINGER_MAX_IDS.includes(s.exerciseId)).map((s) => input.sessions.find((x) => x.id === s.sessionId)?.date).filter(Boolean).sort()[0]
  return !!first && hoursBetween(first, input.now) >= 182 * 24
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

export { lastHardClimbHours }
