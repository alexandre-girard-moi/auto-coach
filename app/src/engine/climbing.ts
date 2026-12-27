import { levelAt, levelIndex, scaleById, type GradeLevel } from '../data/grades'
import type { ActivitySession, BoulderLog, BoulderOrigin, ClimbPlanType, ClimbingSessionType, RecoveryState, StructureId } from '../domain/types'
import { STRUCTURE_SHORT } from '../domain/structures'
import { calendarDays, dayKey, hoursBetween, type EngineInput } from './context'
import { FINGER_MAX_EXPOSURES_PER_WEEK, fingerExposures, isLimitClimb } from './fingers'
import { repriseNearlyDone } from './pain'
import { returnFromBreak } from './breaks'
import { deloadStatus } from './periodization'
import { computeRecovery, recoveryMap } from './recovery'

/**
 * Guided bouldering sessions. Evidence (see docs/research.md, "Guided bouldering"):
 * - rest 3 min between limit attempts, 3 min beats 1 min for repeated max efforts (Watts 2008);
 *   competition boulderers make ~3-5 attempts per problem (White & Olsen 2010);
 * - rest is best spent walking or moving other muscles, not easy climbing or hangs (Krupková 2024);
 * - varied practice and "climb it another way" build the movement repertoire linked to
 *   performance (Hacques 2024, van Bergen 2025, Medernach 2025);
 * - readiness to climb hard comes back ~60 h after a hard bouldering day (Gáspari 2024);
 * - intensity is an injury risk factor (Quarmby 2023): at most 2 limit sessions per week.
 * Climbing close to the limit is the most specific stimulus for grade progress: the second hard
 * session of the week is "mixed" (limit attempts, then volume), which adds hard attempts without
 * doubling the finger load (no pre-climb block on that day).
 */

export interface ClimbGuide {
  type: ClimbPlanType
  title: string
  why: string[]
  warmup: string[]
  main: string[]
  cooldown: string[]
  /** Rest timer after each attempt (s). */
  restSec: number
  /** Suggest moving on after this many failed attempts on one boulder. */
  attemptsPerBoulder: number
  /** Suggest finishing after this much time in the main block (min). */
  mainMin: number
  /** Suggest finishing after this many boulders (volume / technique). */
  targetBoulders?: number
  /** Mixed session: after this many minutes of main block, switch to the volume part. */
  switchAfterMin?: number
  /** Mixed session: rest and targets of the volume part. */
  second?: { restSec: number; attemptsPerBoulder: number; targetLevels: GradeLevel[] }
  targetLevels: GradeLevel[]
  restTip: string
  styleOfDay?: string
  /** Pain or return in progress: cues to protect the zone. */
  cautions?: string[]
}

const ZONE_CUE: Partial<Record<StructureId, string>> = {
  elbowFlexors: 'Coude : pas de blocages bras fléchis ni de jetés.',
  forearms: 'Avant-bras : pas d’arquées ni de petites réglettes, mains ouvertes.',
  shoulders: 'Épaule : pas de jetés ni de mouvements bras tendus au-dessus de la tête.',
}
const ARM_ZONES: StructureId[] = ['forearms', 'elbowFlexors', 'shoulders']

/**
 * Restrictions on climbing from pain or a return in progress (fingers, forearms, elbows, shoulders).
 * - force: session type imposed; noLimit: no limit session; capped: volume one level lower.
 */
export function climbRestriction(rec: Record<StructureId, RecoveryState>): { force?: ClimbPlanType; noLimit: boolean; capped: boolean; cautions: string[]; reasons: string[] } {
  const out = { force: undefined as ClimbPlanType | undefined, noLimit: false, capped: false, cautions: [] as string[], reasons: [] as string[] }
  const f = rec.fingers
  if (f.reprise) {
    if (f.reprise.stage === 1 || !repriseNearlyDone(f.reprise)) out.noLimit = true
    out.capped = true
    out.cautions.push(`Reprise doigts (jour ${f.reprise.day}/${f.reprise.totalDays}) : prises franches, pas de petites réglettes, aucune douleur.`)
    out.reasons.push(`Reprise après douleur aux doigts (jour ${f.reprise.day}/${f.reprise.totalDays}) : ${out.noLimit ? 'pas de séance limite, blocs un niveau en dessous.' : 'séance limite de nouveau possible, le contrôle du matin était bon.'}`)
  }
  for (const k of ARM_ZONES) {
    const st = rec[k]
    if (st.status !== 'pain' && !st.reprise) continue
    out.noLimit = true
    const cue = ZONE_CUE[k]!
    // Same threshold as the pain warning: from 3/10 the zone is not loaded.
    if (st.status === 'pain' && (st.pain!.redFlag || st.pain!.level >= 3)) {
      out.force = 'technique'
      out.reasons.push(`Douleur ${STRUCTURE_SHORT[k].toLowerCase()} ${st.pain!.level}/10 : technique très facile seulement, ou repos.`)
    } else if (st.reprise?.stage === 1) {
      // First half of the return: light work only, as the banner says.
      out.force = 'technique'
      out.reasons.push(`Reprise ${STRUCTURE_SHORT[k].toLowerCase()} (jour ${st.reprise.day}/${st.reprise.totalDays}) : technique facile, travail léger seulement.`)
    } else {
      out.capped = true
      out.reasons.push(st.status === 'pain'
        ? `Douleur ${STRUCTURE_SHORT[k].toLowerCase()} ${st.pain!.level}/10 : volume un niveau en dessous, reste sous 3/10.`
        : `Reprise ${STRUCTURE_SHORT[k].toLowerCase()} (jour ${st.reprise!.day}/${st.reprise!.totalDays}) : pas de séance limite.`)
    }
    out.cautions.push(cue)
  }
  return out
}

export const PLAN_TO_SESSION_TYPE: Record<ClimbPlanType, ClimbingSessionType> = {
  limit: 'force',
  mixed: 'mixte',
  volume: 'volume',
  technique: 'technique',
}

export const PLAN_LABEL: Record<ClimbPlanType, string> = {
  limit: 'Bloc limite',
  mixed: 'Mixte : limite puis volume',
  volume: 'Volume et styles',
  technique: 'Technique facile',
}

const STYLES = [
  'dévers',
  'dalle et pieds',
  'réglettes',
  'plats et compressions',
  'mouvements dynamiques',
  'verticaux techniques',
]

const realisedClimbs = (input: EngineInput) =>
  input.sessions
    .filter((s) => !s.planned && s.type === 'climbing' && new Date(s.date) <= input.now)
    .sort((a, b) => b.date.localeCompare(a.date))

const isLimit = isLimitClimb

/**
 * Before this version the level went up by itself (3 sends of the next level in 60 days) without
 * being saved. Until the user sets a level, that earned level is kept: only climbs from before
 * the change count, so the old automatic rise never comes back.
 */
export const LEVEL_RATCHET_REMOVED_AT = '2026-12-10T12:44:00.000Z'

function legacyLevelIndex(input: EngineInput, idx: number): number {
  // (only an app running this version, now after the change, has legacy history)
  if (input.profile.levelSetAt || input.now.toISOString() < LEVEL_RATCHET_REMOVED_AT) return idx
  const scale = scaleById(input.profile.gradeScale)
  const sentByLevel = new Map<number, number>()
  for (const s of realisedClimbs(input)) {
    if (s.date >= LEVEL_RATCHET_REMOVED_AT || hoursBetween(s.date, LEVEL_RATCHET_REMOVED_AT) > 60 * 24 || (s.climbing?.scale ?? scale.id) !== scale.id) continue
    for (const b of s.climbing?.blocs ?? []) {
      if (!b.sent) continue
      const i = levelIndex(scale, b.level)
      sentByLevel.set(i, (sentByLevel.get(i) ?? 0) + 1)
    }
  }
  while ((sentByLevel.get(idx + 1) ?? 0) >= 3) idx++
  return idx
}

const levelIdx = (input: EngineInput) => {
  const scale = scaleById(input.profile.gradeScale)
  return legacyLevelIndex(input, Math.max(0, levelIndex(scale, input.profile.currentLevel)))
}

/** Level the guided sessions aim at: the profile level, changed only by the user (one-tap validation). */
export function effectiveLevel(input: EngineInput): GradeLevel {
  return levelAt(scaleById(input.profile.gradeScale), levelIdx(input))
}

export const LEVEL_UP_SENDS = 5
export const LEVEL_UP_SESSIONS = 3
export const LEVEL_WINDOW_DAYS = 56

/** Guided climbs on the profile scale since the level was last set (and within 8 weeks). */
function climbsSinceLevel(input: EngineInput) {
  const scale = scaleById(input.profile.gradeScale)
  const set = input.profile.levelSetAt
  return realisedClimbs(input).filter(
    (s) => hoursBetween(s.date, input.now) <= LEVEL_WINDOW_DAYS * 24 && (!set || s.date > set) && (s.climbing?.scale ?? scale.id) === scale.id,
  )
}

/**
 * Next level to propose: at least 5 boulders of a higher level sent, over at least 3 different
 * sessions, in the last 8 weeks and since the level was last set. Never applied automatically.
 */
export function levelUpSuggestion(input: EngineInput): GradeLevel | undefined {
  const scale = scaleById(input.profile.gradeScale)
  const idx = levelIdx(input)
  if (idx >= scale.levels.length - 1) return undefined
  let sends = 0
  let sessions = 0
  for (const s of climbsSinceLevel(input)) {
    // A repeat of a boulder already sent says nothing new about the level.
    const n = (s.climbing?.blocs ?? []).filter((b) => b.sent && b.origin !== 'repeat' && levelIndex(scale, b.level) > idx).length
    sends += n
    if (n) sessions++
  }
  return sends >= LEVEL_UP_SENDS && sessions >= LEVEL_UP_SESSIONS ? levelAt(scale, idx + 1) : undefined
}

/** Level one step lower when the last 3 guided limit sessions sent nothing at the current level. */
export function levelDownSuggestion(input: EngineInput): GradeLevel | undefined {
  const scale = scaleById(input.profile.gradeScale)
  const idx = levelIdx(input)
  if (idx === 0) return undefined
  const last = climbsSinceLevel(input).filter((s) => isLimit(s) && s.climbing?.blocs?.length).slice(0, 3)
  if (last.length < 3) return undefined
  const sentAtLevel = last.some((s) => s.climbing!.blocs!.some((b) => b.sent && levelIndex(scale, b.level) >= idx))
  return sentAtLevel ? undefined : levelAt(scale, idx - 1)
}

/** Which kind of bouldering session today, with the reasons. */
export function chooseClimbType(input: EngineInput, recovery: RecoveryState[]): { type: ClimbPlanType; reasons: string[] } {
  // Today's pre-climb finger block is part of this climbing session: it must not turn the limit day into technique.
  const today = dayKey(input.now)
  const preClimbToday = (s: ActivitySession) => !s.planned && !!s.preClimb && dayKey(s.date) === today
  if (input.sessions.some(preClimbToday)) {
    input = { ...input, sessions: input.sessions.filter((s) => !preClimbToday(s)) }
    recovery = computeRecovery(input)
  }
  const rec = recoveryMap(recovery)
  const climbs = realisedClimbs(input)
  const last = climbs[0]
  const hLast = last ? hoursBetween(last.date, input.now) : Infinity
  // Rolling week in calendar days: a Tuesday limit does not count against the next Tuesday.
  const limitsWeek = climbs.filter((s) => calendarDays(s.date, input.now) < 7 && isLimit(s)).length

  // Red flag on a zone used to climb: no climbing before a medical opinion (shown if forced).
  const flagged = (['fingers', ...ARM_ZONES] as StructureId[]).find((k) => rec[k].pain?.redFlag)
  if (flagged) {
    return { type: 'technique', reasons: [`Signe d’alerte (${STRUCTURE_SHORT[flagged].toLowerCase()}) : pas d’escalade avant un avis médical. Repos aujourd’hui.`] }
  }
  if (rec.fingers.status === 'pain') {
    return { type: 'technique', reasons: ['Douleur aux doigts signalée : séance technique très facile, ou repos si ça tire.'] }
  }
  const r = climbRestriction(rec)
  if (r.force) return { type: r.force, reasons: r.reasons }
  if (rec.fingers.reprise?.stage === 1) return { type: 'technique', reasons: r.reasons }
  const base = pickClimbType(input, rec, climbs, last, hLast, limitsWeek)
  if ((base.type === 'limit' || base.type === 'mixed') && r.noLimit) return { type: 'volume', reasons: r.reasons }
  // First days back after a break: below the limit, the intensity comes back over 2-3 sessions.
  const brk = returnFromBreak(input)
  if (brk && (base.type === 'limit' || base.type === 'mixed')) {
    const type = brk.sessionsSince === 0 ? 'volume' : 'mixed'
    return { type, reasons: [...r.reasons, `Reprise après ${brk.days} jours d’arrêt : ${type === 'volume' ? 'volume et styles, pas d’essais au max' : 'quelques essais durs seulement, puis du volume'}. L’intensité revient sur 2–3 séances.`] }
  }
  return r.reasons.length ? { type: base.type, reasons: [...r.reasons, ...base.reasons] } : base
}

function pickClimbType(
  input: EngineInput,
  rec: Record<StructureId, RecoveryState>,
  climbs: ActivitySession[],
  last: ActivitySession | undefined,
  hLast: number,
  limitsWeek: number,
): { type: ClimbPlanType; reasons: string[] } {
  void climbs
  if (rec.fingers.status === 'fatigued' || rec.fingers.status === 'unavailable' || rec.systemic.status === 'fatigued' || rec.systemic.status === 'unavailable') {
    return { type: 'technique', reasons: ['Doigts ou fatigue générale pas récupérés : séance technique facile, l’intensité augmente le risque de blessure.'] }
  }
  if (last && isLimit(last) && hLast < 60) {
    return {
      type: 'volume',
      reasons: [`Dernière séance limite il y a ${Math.round(hLast)} h : il faut ~60 h pour être prêt à regrimper à fond (Gáspari 2024). Aujourd’hui : volume et styles variés.`],
    }
  }
  if (fingerExposures(input) >= FINGER_MAX_EXPOSURES_PER_WEEK) {
    return { type: 'volume', reasons: [`Déjà ${FINGER_MAX_EXPOSURES_PER_WEEK} séances doigts intenses en 7 jours : volume et styles aujourd’hui pour protéger les poulies.`] }
  }
  if (limitsWeek >= 2) {
    return { type: 'volume', reasons: ['Déjà 2 séances limite cette semaine : l’intensité est le 1er facteur de blessure en bloc (Quarmby 2023). Volume et styles aujourd’hui.'] }
  }
  const dl = deloadStatus(input)
  if (dl.active) {
    return { type: 'volume', reasons: ['Semaine de décharge : volume et styles variés, pas d’essais au max. L’intensité revient la semaine prochaine.'] }
  }
  if (rec.fingers.status === 'partial') {
    return { type: 'mixed', reasons: ['Doigts pas totalement récupérés : quelques essais durs en début de séance, puis du volume sur des blocs plus faciles.'] }
  }
  if (last && isLimit(last) && last.climbing?.plan !== 'mixed' && hLast <= 100) {
    return {
      type: 'mixed',
      reasons: [`Dernière séance limite il y a ${Math.round(hLast / 24)} jours : séance mixte, tes essais durs d’abord, puis du volume pour élargir ton répertoire. Deux séances dures par semaine, c’est ce qui fait le plus progresser en cotation.`],
    }
  }
  return {
    type: 'limit',
    reasons: ['Doigts frais : séance limite. Essayer des blocs à ton max est ce qui fait le plus progresser en cotation.'],
  }
}

export function climbGuide(type: ClimbPlanType, input: EngineInput): ClimbGuide {
  const scale = scaleById(input.profile.gradeScale)
  const cur = effectiveLevel(input)
  const restr = climbRestriction(recoveryMap(computeRecovery(input)))
  // Pain or return: every level one step lower.
  const i = levelIndex(scale, cur.id) - (restr.capped ? 1 : 0)
  const cautions = restr.cautions.length ? restr.cautions : undefined
  const font = scale.id === 'font'
  const lv = (d: number) => levelAt(scale, i + d)
  const name = (l: GradeLevel) => (font ? l.label : `${l.label.toLowerCase()}s`)
  const dayIdx = Math.floor(input.now.getTime() / (24 * 3600_000))
  const style = STYLES[dayIdx % STYLES.length]
  const restTip = 'Pendant le repos : marche, secoue les bras, mobilité des épaules. Pas de bloc facile ni de suspension, ça récupère moins bien (Krupková 2024).'
  const warmBase = [
    '3 min : rotations des épaules, poignets, hanches, quelques squats.',
    `8–10 min : blocs faciles en montant progressivement (${name(lv(-3))} puis ${name(lv(-2))}).`,
  ]

  // On colour scales one step is 2-3 Font grades: limit attempts aim at the current colour, the
  // next one only for 1-2 tries. On the Font scale, current grade and the one above.
  const hardTargets = font ? [lv(0), lv(1)] : [lv(0)]
  const nextTry = font || lv(1).id === lv(0).id ? '' : ` Un ${lv(1).label.toLowerCase()} te tente ? 1–2 essais max.`
  if (type === 'mixed') {
    const targets = hardTargets
    const second = font ? [lv(-2), lv(-1)] : [lv(-1)]
    return {
      type,
      title: PLAN_LABEL.mixed,
      why: [],
      warmup: [
        ...warmBase,
        '3 suspensions de 10 s sur des réglettes de plus en plus petites (ou au Penta à 40 / 60 / 75 %), 1 min entre chaque.',
        `5 min : 2 blocs ${name(lv(-1))} à réglettes.`,
      ],
      main: [
        `35–40 min de limite : 3 à 4 blocs ${targets.map(name).join(' ou ')}, repos 3 min entre les essais.${nextTry}`,
        `Puis 20 min de volume : blocs ${second.map(name).join(' et ')}, 1 à 2 essais chacun, repos 1 min 30 (1 min si réussi du 1er coup).`,
        'L’app passe toute seule au volume après 40 min.',
        'Arrête les essais durs dès que tu rates des mouvements que tu passais avant.',
      ],
      cooldown: ['5 min de blocs très faciles ou de marche.', 'Étirements doux des avant-bras.'],
      restSec: 180,
      attemptsPerBoulder: 5,
      mainMin: 60,
      switchAfterMin: 40,
      second: { restSec: 90, attemptsPerBoulder: 2, targetLevels: second },
      targetLevels: targets,
      restTip,
      cautions,
    }
  }
  if (type === 'limit') {
    const targets = hardTargets
    return {
      type,
      title: PLAN_LABEL.limit,
      why: [],
      warmup: [
        ...warmBase,
        '3 suspensions de 10 s sur des réglettes de plus en plus petites (ou au Penta à 40 / 60 / 75 %), 1 min entre chaque.',
        `5 min : 2 blocs ${name(lv(-1))} à réglettes, puis 1–2 mouvements durs sur un ${font ? lv(0).label : lv(0).label.toLowerCase()} (sans forcer).`,
      ],
      main: [
        `Choisis 3 à 5 blocs ${targets.map(name).join(' ou ')} que tu ne réussis pas du premier coup.${nextTry}`,
        'Après chaque essai, appuie sur Raté ou Réussi : le minuteur de 3 min démarre.',
        'Vers 5 essais sans progrès sur un bloc : change de bloc (garde-le en projet). Reviens sur tes projets d’une séance à l’autre.',
        'Bloc réussi : 1 répétition propre si tu as de la marge, pas plus (elle fixe la méthode sans user les doigts).',
        'Arrête quand tu rates des mouvements que tu passais avant : la qualité baisse.',
      ],
      cooldown: ['5 min de blocs très faciles ou de marche.', 'Étirements doux des avant-bras.'],
      restSec: 180,
      attemptsPerBoulder: 5,
      mainMin: 60,
      targetLevels: targets,
      restTip,
      cautions,
    }
  }
  if (type === 'volume') {
    const targets = font ? [lv(-2), lv(-1)] : [lv(-1), lv(0)]
    return {
      type,
      title: PLAN_LABEL.volume,
      why: [],
      warmup: [...warmBase, '2–3 blocs à réglettes de plus en plus petites avant d’attaquer la série (montée en charge des doigts).'],
      main: [
        `12–15 blocs ${targets.map(name).join(' et ')}, 1 à 2 essais chacun.`,
        `Des ${name(targets[0])} nouveaux, et des ${name(targets[targets.length - 1])} déjà réussis à refaire plus propre (pieds silencieux, sans pause) : répéter rend le mouvement fluide, varier aide à s’adapter (Orth 2018). Un ${font ? targets[targets.length - 1].label : targets[targets.length - 1].label.toLowerCase()} nouveau prend plus de 2 essais ? Garde-le pour une séance limite.`,
        `Style du jour : ${style}. Va chercher des blocs que tu évites d’habitude.`,
        'Défi : refais certains blocs d’une 2e façon (autre méthode, autres pieds). Savoir varier ses méthodes est lié au niveau (van Bergen 2025).',
        `Repos après chaque bloc (le minuteur démarre seul) : 2 min sur un ${font ? targets[targets.length - 1].label : targets[targets.length - 1].label.toLowerCase()}, 1 min 30 sinon, 1 min sur un ${font ? targets[0].label : targets[0].label.toLowerCase()} réussi du 1er coup. Frais avant la fin ? Touche Prêt.`,
      ],
      cooldown: ['5 min de marche ou blocs très faciles.', 'Étirements doux des avant-bras.'],
      restSec: 90,
      attemptsPerBoulder: 2,
      mainMin: 50,
      targetBoulders: 14,
      targetLevels: targets,
      restTip,
      styleOfDay: style,
      cautions,
    }
  }
  const targets = [lv(-3), lv(-2)]
  return {
    type,
    title: PLAN_LABEL.technique,
    why: [],
    warmup: warmBase.slice(0, 1).concat([`5 min : blocs ${name(lv(-3))}.`]),
    main: [
      `Blocs ${targets.map(name).join(' et ')} uniquement, effort facile. Refais surtout des blocs que tu connais : toute ton attention va au mouvement, pas à la lecture.`,
      'Pieds silencieux : pose chaque pied sans bruit.',
      'Mains qui survolent : marque 1 s au-dessus de la prise avant de la prendre.',
      'Même bloc, 2 méthodes différentes.',
      'Repos après chaque bloc (le minuteur démarre seul) : 1 min, 30 s si réussi du 1er coup. Frais avant la fin ? Touche Prêt.',
    ],
    cooldown: ['Étirements doux des avant-bras et des épaules.'],
    restSec: 60,
    attemptsPerBoulder: 3,
    mainMin: 40,
    targetBoulders: 15,
    targetLevels: targets,
    restTip,
    cautions,
  }
}

export interface Project {
  label: string
  level: string
  attempts: number
  sessions: number
  lastDate: string
}

/** Named boulders tried but not sent in the last 45 days (and not sent since). */
export function openProjects(input: EngineInput): Project[] {
  const scale = scaleById(input.profile.gradeScale)
  const map = new Map<string, Project & { sent: boolean }>()
  for (const s of [...realisedClimbs(input)].reverse()) {
    if (hoursBetween(s.date, input.now) > 45 * 24 || (s.climbing?.scale ?? scale.id) !== scale.id) continue
    for (const b of s.climbing?.blocs ?? []) {
      const label = b.label?.trim()
      if (!label) continue
      const key = `${label.toLowerCase()}|${b.level}`
      const p = map.get(key) ?? { label, level: b.level, attempts: 0, sessions: 0, lastDate: s.date, sent: false }
      p.attempts += b.attempts
      p.sessions += 1
      p.lastDate = s.date
      p.sent = p.sent || b.sent
      map.set(key, p)
    }
  }
  return [...map.values()]
    .filter((p) => !p.sent)
    .sort((a, b) => levelIndex(scale, b.level) - levelIndex(scale, a.level) || b.lastDate.localeCompare(a.lastDate))
    .map(({ sent: _s, ...p }) => p)
}

export interface LevelStat {
  /** New boulders and projects (repeats of boulders already sent are counted apart). */
  tried: number
  flashes: number
  sends: number
  /** Attempts spent on the boulders that were sent. */
  attemptsOnSends: number
  /** Projects (tried in an earlier session) sent. */
  projectSends: number
  /** Boulders already sent before, climbed again. */
  repeats: number
}

/** Boulders per level between fromDays and toDays ago (guided sessions on the profile scale). */
export function levelStats(input: EngineInput, fromDays: number, toDays: number): Record<string, LevelStat> {
  const scale = scaleById(input.profile.gradeScale)
  const out: Record<string, LevelStat> = {}
  for (const s of realisedClimbs(input)) {
    const h = hoursBetween(s.date, input.now)
    if (h < toDays * 24 || h >= fromDays * 24 || (s.climbing?.scale ?? scale.id) !== scale.id) continue
    for (const b of s.climbing?.blocs ?? []) {
      const st = (out[b.level] ??= { tried: 0, flashes: 0, sends: 0, attemptsOnSends: 0, projectSends: 0, repeats: 0 })
      if (b.origin === 'repeat') {
        st.repeats++
        continue
      }
      st.tried++
      if (b.sent) {
        st.sends++
        st.attemptsOnSends += b.attempts
        // A project sent on its first go of the day is not a flash.
        if (b.attempts === 1 && b.origin !== 'project') st.flashes++
        if (b.origin === 'project') st.projectSends++
      }
    }
  }
  return out
}

/** Summary numbers of a guided session. */
export function summarizeBlocs(blocs: BoulderLog[], scaleId: string) {
  const scale = scaleById(scaleId)
  const attempts = blocs.reduce((t, b) => t + b.attempts, 0)
  const sent = blocs.filter((b) => b.sent)
  const hardest = (list: BoulderLog[]) => list.map((b) => b.level).sort((a, b) => levelIndex(scale, b) - levelIndex(scale, a))[0]
  return {
    attempts,
    sends: sent.length,
    hardestSent: hardest(sent),
    hardestTried: hardest(blocs),
    newSends: sent.filter((b) => b.origin !== 'project' && b.origin !== 'repeat').length,
    projectSends: sent.filter((b) => b.origin === 'project').length,
    repeats: sent.filter((b) => b.origin === 'repeat').length,
  }
}

export const ORIGIN_LABEL: Record<BoulderOrigin, string> = { new: 'Nouveau', project: 'Déjà essayé', repeat: 'Déjà réussi' }

/**
 * Kind of boulder advised (Orth 2018: repeating builds fluency, variety builds adaptability):
 * limit attempts on new boulders or projects; volume on new boulders below the top level and
 * boulders already sent at the top level; technique on known boulders.
 */
export function defaultOrigin(type: ClimbPlanType, hardPart: boolean, levelIdx: number, topIdx: number): BoulderOrigin {
  if (hardPart) return 'new'
  if (type === 'technique') return 'repeat'
  if (type === 'volume' && levelIdx >= topIdx) return 'repeat'
  return 'new'
}

/** One line telling which boulders to pick, matching defaultOrigin. */
export function originAdvice(type: ClimbPlanType, hardPart: boolean, targets: GradeLevel[], font: boolean): string {
  const name = (l: GradeLevel) => (font ? l.label : `${l.label.toLowerCase()}s`)
  if (hardPart) return 'Conseil : un projet (ci-dessous) ou un nouveau bloc. Un bloc déjà réussi ne compte pas comme essai limite.'
  if (type === 'technique') return 'Conseil : surtout des blocs déjà réussis, pour soigner le geste.'
  if (type === 'volume' && targets.length > 1) return `Conseil : des ${name(targets[0])} nouveaux, des ${name(targets[targets.length - 1])} déjà réussis.`
  return 'Conseil : des blocs nouveaux de préférence.'
}

/**
 * Rest after an attempt. Hard boulders (limit) always get the full rest. In volume / technique
 * every boulder gets a rest too, so the next one starts fresh: +30 s from `topIdx` up (hardest level
 * of a volume session, near max), -30 s after flashing an easier one (min 30 s).
 */
export function restAfter(baseSec: number, hardPart: boolean, levelIdx: number, topIdx: number, flash: boolean): number {
  if (hardPart) return baseSec
  if (levelIdx >= topIdx) return baseSec + 30
  return flash ? Math.max(30, baseSec - 30) : baseSec
}
