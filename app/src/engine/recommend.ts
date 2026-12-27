import { STRUCTURE_SHORT } from '../domain/structures'
import type { ActivitySession, Focus, Recommendation, RecoveryState, StructureId, WorkoutPlan } from '../domain/types'
import { dayKey, DAY, hoursBetween, type EngineInput } from './context'
import { chooseClimbType } from './climbing'
import { FOCUS_LABEL, generatePlan, generatePreClimb } from './generator'
import { fingerMaxBlocker, fingerWeekDone, fingerWeekTarget, inCalendarWeek } from './fingers'
import { effectiveMaxPullups } from './progression'
import { deloadStatus } from './periodization'
import { returnFromBreak } from './breaks'
import { sessionLoad } from './load'
import { buildStimuli, computeRecovery, recoveryMap } from './recovery'

interface Candidate {
  focus: Focus
  score: number
  reasons: string[]
  blocked?: string
}

/**
 * Sessions that count in the weekly prep target. Complementary work (core, shoulders, push) is a
 * bonus: it has no proven effect on climbing performance and must not take the slot of finger and
 * pulling strength (docs/research.md).
 */
const TRAINING_FOCUS: Focus[] = ['maxStrength', 'power']

export const TRAINING_AUTO = -1
/** Active days among the previous 6 (yesterday included) that make today a rest day. */
export const REST_DAY_AFTER_ACTIVE = 5

/**
 * Weekly strength-session target (max strength and power; complementary work is a bonus). In
 * "free" mode it depends on how much the user climbs:
 * climbing stays the priority (Saeterbakken 2024: extra strength work did not improve bouldering
 * on its own), and the studies that improved finger strength used 2 sessions a week
 * (Devise 2022, Hermans 2022). 0-1 climb a week: 3 sessions, 2 climbs: 2, 3+ climbs: 1 (the
 * pre-climb blocks of the limit sessions bring the second finger dose), + light fingers on free days.
 */
export function trainingTarget(input: EngineInput, climbWeek: number): number {
  const t = input.profile.weeklyTraining
  if (t !== TRAINING_AUTO) return t
  const climbs = Math.max(input.profile.weeklyClimbing, climbWeek)
  // 3+ climbs: limit sessions carry the finger strength (pre-climb block), one home session for pulling.
  return climbs >= 3 ? 1 : climbs >= 2 ? 2 : 3
}

function daysSince(input: EngineInput, pred: (f: Focus | undefined, type: string, s: ActivitySession) => boolean): number {
  const last = input.sessions
    .filter((s) => !s.planned && new Date(s.date) <= input.now && pred(s.focus, s.type, s))
    .sort((a, b) => b.date.localeCompare(a.date))[0]
  return last ? hoursBetween(last.date, input.now) / 24 : Infinity
}

/** Calendar days between today and a moment `days` (fractional) ago. */
function calendarDaysAgo(input: EngineInput, days: number): number {
  const then = new Date(input.now.getTime() - days * DAY)
  const a = new Date(input.now.getFullYear(), input.now.getMonth(), input.now.getDate()).getTime()
  const b = new Date(then.getFullYear(), then.getMonth(), then.getDate()).getTime()
  return Math.round((a - b) / DAY)
}

const fmtDays = (d: number) =>
  d === Infinity ? 'jamais' : d < 1 ? 'aujourd’hui' : d < 2 ? 'hier' : `il y a ${Math.floor(d)} jours`

const fmtHours = (h: number) => (h <= 24 ? `${h} h` : `${Math.round(h / 24 * 10) / 10} j`)

/** Short human summary of the recovery state. */
export function recoverySummary(rec: RecoveryState[]): string {
  const busy = rec.filter((r) => r.status !== 'available' && r.structure !== 'systemic')
  if (!busy.length) return 'Tout est récupéré.'
  return busy
    .map((r) =>
      r.status === 'pain'
        ? `${STRUCTURE_SHORT[r.structure]} : douleur signalée`
        : `${STRUCTURE_SHORT[r.structure]} : dispo dans ~${fmtHours(r.hoursToAvailable)}`,
    )
    .join(' · ')
}

export interface RecommendOptions {
  /** The user said they cannot go to the gym today. */
  noClimbToday?: boolean
}

/** Usual climbing days from the profile, as virtual planned climbs for today and tomorrow. */
export function withClimbDays(input: EngineInput): EngineInput {
  const days = input.profile.climbDays ?? []
  if (!days.length) return input
  const extra = [0, 1]
    .map((d) => new Date(input.now.getTime() + d * DAY))
    .filter((d) => days.includes(d.getDay()))
    .map((d) => dayKey(d))
    .filter((k) => !input.planned.some((p) => p.date === k))
    .map((date) => ({ date }))
  return extra.length ? { ...input, planned: [...input.planned, ...extra] } : input
}

/** Weekly finger strength target (see fingerWeekTarget). */
export const weekFingerTarget = (input: EngineInput): number => fingerWeekTarget(input, deloadStatus(input).active)

/** Finger strength of the week not done yet: the pre-climb block is planned, not just offered. */
export const preClimbPlanned = (input: EngineInput): boolean => fingerWeekDone(input) < weekFingerTarget(input)

/** Strength sessions proper (the short pre-climb finger block does not count as one). */
const isPrep = (s: ActivitySession) => s.type === 'training' && !s.preClimb

export function recommend(rawInput: EngineInput, forcedFocus?: Focus, opts: RecommendOptions = {}): Recommendation & { recovery: RecoveryState[] } {
  const input = withClimbDays(rawInput)
  const recovery = computeRecovery(input)
  const rec = recoveryMap(recovery)
  const today = dayKey(input.now)
  const tomorrow = dayKey(new Date(input.now.getTime() + DAY))
  // Recovery as if today's pre-climb finger block had not happened (it belongs to the climbing session).
  const preClimbToday = input.sessions.some((s) => !s.planned && s.preClimb && dayKey(s.date) === today)
  const recClimb = preClimbToday
    ? recoveryMap(computeRecovery({ ...input, sessions: input.sessions.filter((s) => !(s.preClimb && dayKey(s.date) === today)) }))
    : rec
  // Light no-hang is judged without the incidental grip of today's other prep sessions (hanging knee
  // raises, wrist extensions: under 0.3 finger stress). A light no-hang offered on top of a session
  // stays available once that session is done.
  const stimuli = buildStimuli(input)
  const fingerStress = new Map<number, number>()
  for (const st of stimuli) if (st.sessionId != null) fingerStress.set(st.sessionId, Math.max(fingerStress.get(st.sessionId) ?? 0, st.stress.fingers ?? 0))
  const incidental = (st: (typeof stimuli)[number]) =>
    st.sessionId != null && dayKey(st.date) === today && (fingerStress.get(st.sessionId) ?? 0) < 0.3 && (st.stress.fingers || st.stress.forearms)
  const lightRecovery = stimuli.some(incidental)
    ? computeRecovery(input, stimuli.map((st) => (incidental(st) ? { ...st, stress: { ...st.stress, fingers: 0, forearms: 0 } } : st)))
    : recovery
  const recLight = recoveryMap(lightRecovery)
  const planFor = (f: Focus) => generatePlan(f, input, f === 'lightFingers' ? lightRecovery : recovery)
  const warnings: string[] = []

  const realisedToday = input.sessions.filter((s) => !s.planned && dayKey(s.date) === today)
  const climbedToday = realisedToday.some((s) => s.type === 'climbing')
  const trainedToday = realisedToday.some((s) => isPrep(s) && s.focus !== 'activeRecovery')
  // Any session done today, light finger work included (not counted in the weekly targets).
  const sessionToday = trainedToday || realisedToday.some((s) => s.type === 'fingersLight' || s.focus === 'lightFingers')
  const climbPlannedToday = input.planned.some((p) => p.date === today) && !climbedToday && !opts.noClimbToday
  const climbPlannedTomorrow = input.planned.some((p) => p.date === tomorrow)

  const week = input.sessions.filter(
    // Last 7 calendar days, today included (a session from the same weekday last week no longer counts).
    (s) => !s.planned && hoursBetween(s.date, input.now) >= 0 && calendarDaysAgo(input, hoursBetween(s.date, input.now) / 24) <= 6,
  )
  const trainingWeek = week.filter((s) => isPrep(s) && TRAINING_FOCUS.includes(s.focus as Focus)).length
  const climbWeek = week.filter((s) => s.type === 'climbing').length
  const lightWeek = week.filter((s) => s.focus === 'lightFingers' || s.type === 'fingersLight').length
  const hoursSinceLight = daysSince(input, (f, t) => f === 'lightFingers' || t === 'fingersLight') * 24
  // Active days among the 6 calendar days before today (any real session except mobility).
  // 5 or more: today is a rest day, so a week never has more than 6 active days (recovery days, docs/research.md).
  const activeOn = (d: number) => {
    const k = dayKey(new Date(input.now.getTime() - d * DAY))
    return input.sessions.some((s) => !s.planned && dayKey(s.date) === k && s.focus !== 'activeRecovery' && s.focus !== 'rest')
  }
  const activeDays = [1, 2, 3, 4, 5, 6].filter(activeOn).length
  const restDue = activeDays >= REST_DAY_AFTER_ACTIVE && activeOn(1) && !climbedToday && !realisedToday.some((s) => s.focus !== 'activeRecovery')
  // One more active day today would make tomorrow a forced rest day while climbs are still missing
  // this week: optional work (light no-hang, bonus) gives way so that the next climb is not lost.
  const protectClimb =
    activeDays >= REST_DAY_AFTER_ACTIVE - 1 && input.profile.weeklyClimbing > 0 && !climbPlannedToday && !climbedToday &&
    !realisedToday.some((s) => s.focus !== 'activeRecovery' && s.focus !== 'rest') &&
    week.filter((s) => s.type === 'climbing').length < input.profile.weeklyClimbing
  const restDueReason = `${activeDays} jours actifs sur les 6 derniers : jour de repos aujourd’hui`

  // ---- Safety warnings ----
  for (const r of recovery) {
    const zone = STRUCTURE_SHORT[r.structure].toLowerCase()
    if (r.pain?.redFlag) {
      warnings.push(`Signe d’alerte (${zone}) : zone bloquée. Consulte un médecin du sport ou un kiné spécialisé sous 48–72 h.`)
    } else if (r.pain) {
      warnings.push(
        r.pain.level <= 2
          ? `Douleur légère (${zone}, ${r.pain.level}/10) : travail léger seulement sur la zone, reste sous 3/10 et pas pire demain matin.`
          : `Douleur signalée (${zone}, ${r.pain.level}/10) : la zone n’est pas chargée.${r.pain.days >= 14 ? ' Douleur depuis 2 semaines : fais-la évaluer.' : ' Si elle persiste, consulte un professionnel de santé.'}`,
      )
    } else if (r.reprise) {
      const light = r.structure === 'fingers' ? 'travail léger des doigts seulement (tirage sur barre possible)' : 'travail léger seulement'
      warnings.push(`Reprise ${zone} — jour ${r.reprise.day}/${r.reprise.totalDays} : ${r.reprise.stage === 1 ? light : 'charges progressives'}.`)
    }
  }
  // Soft load warning (ACWR is disputed: warning only, never a hard gate).
  const load7 = week.reduce((t, s) => t + sessionLoad(s), 0)
  const load28 = input.sessions
    .filter((s) => !s.planned && hoursBetween(s.date, input.now) <= 28 * 24 && hoursBetween(s.date, input.now) >= 0)
    .reduce((t, s) => t + sessionLoad(s), 0)
  const firstDate = input.sessions.filter((s) => !s.planned).map((s) => s.date).sort()[0]
  const enoughHistory = firstDate && hoursBetween(firstDate, input.now) >= 21 * 24
  if (enoughHistory && load28 > 0 && load7 > (load28 / 4) * input.rules.acwrWarning) {
    warnings.push('Ta charge de la semaine est nettement au-dessus de ta moyenne des 4 dernières semaines. Évite d’en rajouter.')
  }

  const sys = rec.systemic
  const exhausted = sys.status === 'fatigued' || sys.status === 'unavailable'

  // ---- Candidates ----
  const c: Candidate[] = []
  const push = (focus: Focus, score: number, reasons: string[], blocked?: string) => c.push({ focus, score, reasons, blocked })

  // Climbing day
  // Red flag on a climbing zone, or finger pain >= 4/10: no climbing, even on a planned day.
  const climbZones: StructureId[] = ['fingers', 'forearms', 'elbowFlexors', 'shoulders']
  const flaggedZone = climbZones.find((k) => rec[k].pain?.redFlag)
  const climbBlocked = flaggedZone
    ? `signe d’alerte (${STRUCTURE_SHORT[flaggedZone].toLowerCase()}) : avis médical avant de grimper`
    : rec.fingers.status === 'pain' && (rec.fingers.pain?.level ?? 0) >= 4
      ? 'douleur aux doigts : pas d’escalade aujourd’hui'
      : undefined
  if (climbPlannedToday) {
    const r: string[] = ['Tu as prévu de grimper aujourd’hui : c’est l’activité prioritaire.']
    if (rec.fingers.status === 'pain') {
      r.push('Douleur aux doigts signalée : technique très facile seulement, arrête si ça tire.')
    } else if (rec.fingers.status !== 'available') {
      r.push(`Attention, tes doigts ne sont pas totalement récupérés (${recoverySummary([rec.fingers])}) : privilégie une séance plus technique ou volume modéré.`)
    }
    if (rec.pulling.status !== 'available') r.push('Le tirage est encore un peu fatigué : limite les mouvements très physiques.')
    push('climbing', 1000, r, climbBlocked)
  }

  // Climbing proposed by the coach (no day planned): weekly target not reached, last climb
  // at least 48 h ago, fingers and general fatigue recovered enough.
  const climbDays = input.profile.climbDays ?? []
  // A usual climbing day of the last 6 days without any climbing (e.g. "pas de salle"): the coach
  // may propose a make-up session, unless a climbing day is tomorrow.
  const missedClimbDay = [1, 2, 3, 4, 5, 6].some((d) => {
    const day = new Date(input.now.getTime() - d * DAY)
    return climbDays.includes(day.getDay()) && !week.some((s) => s.type === 'climbing' && dayKey(s.date) === dayKey(day))
  })
  const autoClimb =
    (input.profile.climbScheduling ?? 'auto') === 'auto' &&
    (!climbDays.length || (missedClimbDay && !climbPlannedTomorrow))
  const daysClimb = daysSince(input, (_f, t) => t === 'climbing')
  // Calendar days since the last climb (1 = yesterday): one full day between climbs, whatever the hour.
  const climbCalDays = daysClimb === Infinity ? Infinity : calendarDaysAgo(input, daysClimb)
  if (autoClimb && !climbPlannedToday && !climbedToday && !opts.noClimbToday && input.profile.weeklyClimbing > 0) {
    const climbDeficit = input.profile.weeklyClimbing - climbWeek
    const r: string[] = [
      `Grimpe aujourd’hui si tu peux aller à la salle : ${climbWeek}/${input.profile.weeklyClimbing} séance(s) cette semaine${daysClimb === Infinity ? '' : `, dernière ${fmtDays(daysClimb)}`}.`,
    ]
    let blocked: string | undefined
    if (climbBlocked) blocked = climbBlocked
    else if (climbDeficit <= 0) blocked = 'objectif de grimpe de la semaine atteint'
    else if (climbCalDays < 2) blocked = 'grimpe hier : un jour de récupération entre deux séances'
    else if (!['available', 'partial'].includes(recClimb.fingers.status)) blocked = 'doigts pas assez récupérés pour grimper'
    else if (exhausted) blocked = 'fatigue générale élevée'
    else if (sessionToday) blocked = 'séance de prépa déjà faite aujourd’hui'
    else if (daysSince(input, (f, _t, s) => (f === 'maxStrength' || f === 'power') && !s.preClimb) < 1.25) blocked = 'séance de force hier : tu grimperas mieux après un jour de récupération'
    // Grimper is the priority activity for bouldering performance (Saeterbakken 2024).
    // 3 days or more since the last climb: climbing goes ahead of strength work.
    // 3+ climbs a week: climbing is the main training, it goes ahead of strength work while climbs are missing.
    const score = 55 + (input.profile.weeklyClimbing >= 3 ? 40 : 0) + climbDeficit * 15 + Math.min(daysClimb === Infinity ? 7 : daysClimb, 7) * 5 + (daysClimb >= 3 ? 40 : 0)
    push('climbing', score, r, blocked)
  }

  // 3+ climbs a week chosen by the coach: no heavy session the day after a climb while climbs are
  // still missing, otherwise it pushes the next climb back by a day (no climb within 30 h of a heavy session).
  const climbSoon =
    autoClimb && input.profile.weeklyClimbing >= 3 && input.profile.weeklyClimbing - climbWeek > 0 && climbCalDays === 1 && !climbBlocked
  const pullUsable = ['pulling', 'elbowFlexors'].every((k) => rec[k as StructureId].status === 'available')
  const daysMax = daysSince(input, (f, _t, s) => f === 'maxStrength' && !s.preClimb)
  const daysPower = daysSince(input, (f) => f === 'power')
  const daysComp = daysSince(input, (f) => f === 'complementary')
  const deficit = trainingTarget(input, climbWeek) - trainingWeek
  // Weekly finger strength target (2, 1 in a deload week): finger work this calendar week.
  const fingerTarget = weekFingerTarget(input)
  const fingerDone = fingerWeekDone(input)
  const fingersReady = fingerMaxBlocker(input, rec) === null

  // Max strength
  {
    const r: string[] = []
    let s = input.profile.mainGoal === 'maxStrength' ? 60 : 40
    s += Math.max(0, deficit) * 12
    s += Math.min(daysMax === Infinity ? 7 : daysMax, 7) * 4
    // Weekly target reached: no more heavy sessions unless finger work is still missing.
    const fingersMissing = fingersReady && fingerDone < fingerTarget
    if (fingersMissing) {
      s += 20
      r.push(`Doigts en force : ${fingerDone}/${fingerTarget} séance(s) cette semaine.`)
    }
    let blocked: string | undefined
    if (deficit <= 0 && !fingersMissing) blocked = 'objectif de prépa de la semaine atteint'
    if (!pullUsable && fingerMaxBlocker(input, rec) !== null) {
      blocked = 'tirage et doigts pas encore récupérés'
    }
    // Never two heavy days in a row (pulling and fingers need ~48 h).
    if (daysSince(input, (f, _t, x) => (f === 'maxStrength' || f === 'power') && !x.preClimb) < 1.25) blocked = 'séance de force hier : récupère un jour'
    if (exhausted) blocked = 'fatigue générale élevée'
    if (climbedToday || sessionToday) blocked = 'tu as déjà fait une séance exigeante aujourd’hui'
    if (climbPlannedTomorrow) blocked = 'tu grimpes demain : une séance lourde aujourd’hui t’arriverait fatigué au mur'
    if (climbSoon) blocked = 'tu peux grimper demain : une séance lourde aujourd’hui repousserait ta grimpe'
    if (restDue) blocked = restDueReason
    r.unshift(
      input.profile.mainGoal === 'maxStrength'
        ? `Ta priorité est la force maximale ; dernière séance de force ${fmtDays(daysMax)}.`
        : `Dernière séance de force ${fmtDays(daysMax)}.`,
    )
    if (pullUsable && !blocked) r.push('Ton tirage est récupéré.')
    push('maxStrength', s, r, blocked)
  }

  // Power
  {
    const r: string[] = [`Dernière séance de puissance ${fmtDays(daysPower)}.`]
    let s = input.profile.mainGoal === 'power' ? 60 : input.profile.secondaryGoal === 'power' ? 40 : 20
    s += Math.max(0, deficit) * 12
    s += Math.min(daysPower === Infinity ? 10 : daysPower, 10) * 3
    // Strength first: about 1 power session for every 2 strength sessions.
    const lastPowerDate = input.sessions.filter((x) => !x.planned && x.focus === 'power').map((x) => x.date).sort().pop() ?? ''
    const maxSincePower = input.sessions.filter((x) => !x.planned && !x.preClimb && x.focus === 'maxStrength' && x.date > lastPowerDate).length
    if (maxSincePower >= 2) {
      s += 45
      r.push(`${maxSincePower} séances de force depuis la dernière séance de puissance : on alterne pour transformer la force en explosivité.`)
    } else if (daysMax > 7) s -= 25
    if (daysPower < daysMax) s -= 30
    // No finger strength at all yet this week and fingers ready: the strength session goes first.
    if (fingersReady && fingerTarget > 0 && fingerDone === 0) s -= 30
    let blocked: string | undefined
    if (deficit <= 0) blocked = 'objectif de prépa de la semaine atteint'
    if (!pullUsable || rec.shoulders.status !== 'available') blocked = 'tirage ou épaules pas assez frais pour de l’explosif'
    if ((['pulling', 'elbowFlexors', 'shoulders'] as StructureId[]).some((k) => rec[k].reprise)) blocked = 'reprise après douleur en cours : pas d’explosif'
    if (rec.fingers.reprise?.stage === 1) blocked = 'reprise doigts : pas d’explosif'
    if (returnFromBreak(input)) blocked = 'reprise après une coupure : la force d’abord'
    if (sys.status !== 'available') blocked = 'il faut être bien reposé pour la puissance'
    if (daysSince(input, (f, _t, x) => (f === 'maxStrength' || f === 'power') && !x.preClimb) < 1.25) blocked = 'séance de force hier : récupère un jour'
    if (climbedToday || sessionToday) blocked = 'déjà une séance exigeante aujourd’hui'
    if (climbPlannedTomorrow) blocked = 'tu grimpes demain'
    if (climbSoon) blocked = 'tu peux grimper demain'
    if (restDue) blocked = restDueReason
    if (effectiveMaxPullups(input) < 12) blocked = 'moins de 12 tractions strictes : la force de base d’abord'
    push('power', s, r, blocked)
  }

  // Complementary
  {
    const r: string[] = []
    let s = 30 + Math.min(daysComp === Infinity ? 7 : daysComp, 7) * 3
    // "General" goal (default for new users): balanced strengthening counts as much as max strength.
    if (input.profile.mainGoal === 'general') s += 15
    s += Math.max(0, deficit) * 8
    const fingersBusy = rec.fingers.status !== 'available' || rec.pulling.status !== 'available'
    if (fingersBusy) {
      s += 15
      r.push('Doigts ou tirage en récupération, mais gainage, épaules et poussée sont disponibles.')
    } else r.push('Renforcement des antagonistes et du gainage pour l’équilibre musculaire.')
    const free = (['core', 'push', 'shoulders'] as StructureId[]).filter((k) => ['available', 'partial'].includes(rec[k].status))
    let blocked: string | undefined
    if (free.length < 2) blocked = 'gainage/épaules/poussée encore fatigués'
    if (exhausted) blocked = 'fatigue générale élevée'
    if (trainedToday) blocked = 'déjà une séance de préparation aujourd’hui'
    if (restDue) blocked = restDueReason
    if (climbedToday) s -= 15
    // Weekly goal reached: complementary work stays possible but rest gets priority.
    if (deficit <= 0) s -= 20
    push('complementary', s, r, blocked)
  }

  // Light fingers
  {
    const r: string[] = ['Entretien des tendons, effort léger.']
    let s = 20 + Math.min(hoursSinceLight === Infinity ? 72 : hoursSinceLight, 72) / 6
    let blocked: string | undefined
    // Light work (30–40 %) the day after a hard climb helps the tendons (Gilmore 2024): only the
    // first hours after a hard session (fingers unavailable) block it.
    if (!['available', 'partial', 'fatigued'].includes(recLight.fingers.status)) blocked = 'doigts encore fatigués'
    if (recLight.fingers.status === 'pain') blocked = 'douleur aux doigts'
    if (hoursSinceLight < input.rules.minHoursBetweenLightFingers) blocked = `moins de ${input.rules.minHoursBetweenLightFingers} h depuis le dernier no-hang`
    if (lightWeek >= input.profile.lightFingersPerWeek) blocked = `déjà ${lightWeek} séances de no-hang cette semaine (limite ${input.profile.lightFingersPerWeek})`
    if (climbedToday || climbPlannedToday) blocked = 'jour de grimpe : les doigts ont déjà leur dose'
    if (restDue) blocked = restDueReason
    if (protectClimb) {
      s -= 30
      r.push('Garder aujourd’hui sans séance évite un jour de repos forcé demain : ta prochaine grimpe passe avant.')
    }
    push('lightFingers', s, r, blocked)
  }

  // Active recovery and rest
  {
    const r: string[] = []
    let s = 15
    if (exhausted) {
      s += 50
      r.push('Ta fatigue générale est élevée : on récupère.')
    }
    if (sessionToday || climbedToday) {
      s += 40
      r.push('Ta séance du jour est faite. Un peu de mobilité suffit.')
    }
    push('activeRecovery', s, r.length ? r : ['Mobilité douce pour aider la récupération.'])
  }
  {
    const r: string[] = []
    let s = 10
    if (deficit <= 0 && climbWeek >= input.profile.weeklyClimbing) {
      s += 45
      r.push(`Objectif de la semaine atteint (${trainingWeek} séance(s) de prépa, ${climbWeek} de grimpe) : le repos fait partie de la progression.`)
    }
    if (sys.status === 'unavailable') {
      s += 60
      r.push('Fatigue générale très élevée : repos complet.')
    }
    if (trainedToday && climbedToday) s += 50
    if (restDue) {
      s += 70
      r.unshift(`${activeDays} jours d’entraînement sur les 6 derniers : un jour de repos complet aide tendons et muscles à assimiler le travail.`)
    }
    push('rest', s, r.length ? r : ['Le repos est une recommandation à part entière.'])
  }

  // Selection: best non-blocked candidate (or the forced one).
  // Complementary work is never the main recommendation: it comes as a bonus (below) or on demand.
  const ranked = c.filter((x) => !x.blocked && x.focus !== 'complementary').sort((a, b) => b.score - a.score)
  let best = forcedFocus ? c.find((x) => x.focus === forcedFocus) : ranked[0]
  if (!best) best = { focus: forcedFocus ?? 'rest', score: 0, reasons: [] }
  if (forcedFocus && best.blocked) warnings.unshift(`Ce n’est pas le choix recommandé aujourd’hui : ${best.blocked}.`)

  // A "rest by default" day (weekly goal reached, no real fatigue) is a good slot for
  // short light finger work, which can be added on top of the rest of the training.
  const light = c.find((x) => x.focus === 'lightFingers')
  if (!forcedFocus && best.focus === 'rest' && !exhausted && !trainedToday && !climbedToday && light && !light.blocked && planFor('lightFingers').plan) {
    best = {
      ...light,
      reasons: [
        'Objectif de la semaine atteint, pas de fatigue particulière : 10 min de no-hang léger pour entretenir les tendons sans gêner la récupération.',
        'Le travail léger et fréquent des doigts s’ajoute au travail intense (Gilmore et al., 2024, étude observationnelle). Tu peux aussi simplement te reposer.',
      ],
    }
  }

  // Build plan and fall back if impossible.
  let planRes = planFor(best.focus)
  let explanation = [...best.reasons]
  if (!planRes.plan && !['rest', 'climbing'].includes(best.focus)) {
    explanation.push(planRes.reason ?? 'Séance impossible aujourd’hui.')
    if (!forcedFocus) {
      const next = ranked.find((x) => x.focus !== best!.focus && (x.focus === 'rest' || x.focus === 'climbing' || planFor(x.focus).plan))
      if (next) {
        best = next
        // The first choice's own reasons no longer apply: one line on why it was impossible.
        explanation = [planRes.reason ?? 'Séance impossible aujourd’hui.', ...next.reasons]
        planRes = planFor(next.focus)
      }
    }
  }

  // Context lines on recovery.
  const busy = recovery.filter((r) => r.status !== 'available' && r.status !== 'pain' && r.structure !== 'systemic')
  if (busy.length && best.focus !== 'climbing') {
    explanation.push(
      `En récupération : ${busy.map((r) => `${STRUCTURE_SHORT[r.structure].toLowerCase()} (~${fmtHours(r.hoursToAvailable)})`).join(', ')}.`,
    )
  }
  if (planRes.plan) explanation.push(...planRes.plan.notes)

  const alternatives = ranked
    .filter((x) => x.focus !== best!.focus)
    .slice(0, 3)
    .map((x) => ({ focus: x.focus, title: FOCUS_LABEL[x.focus], reason: x.reasons[0] ?? '' }))

  // Light finger work adds to the heavy work instead of replacing it (Gilmore 2024): offered on top
  // of a session that does not already load the fingers, whenever it is not blocked. 10 min at
  // effort 3-4/10: only a very high general fatigue cancels it (a finished session leaves some).
  const addOn =
    !forcedFocus && !protectClimb && light && !light.blocked && sys.status !== 'unavailable' && !(['lightFingers', 'maxStrength', 'power', 'climbing', 'rest'] as Focus[]).includes(best.focus)
      ? planFor('lightFingers').plan
      : undefined
  // Bonus complementary session (core, shoulders, push) on a light day: not after a strength
  // session, not on a climbing day, not with high fatigue or a climb tomorrow.
  const comp = c.find((x) => x.focus === 'complementary')
  const bonus =
    !forcedFocus && !protectClimb && comp && !comp.blocked && !exhausted && !climbPlannedTomorrow && !climbedToday && !(['maxStrength', 'power', 'climbing', 'complementary'] as Focus[]).includes(best.focus)
      ? planFor('complementary').plan
      : undefined
  const climb = best.focus === 'climbing' ? chooseClimbType(input, recovery) : undefined
  const option = climb?.type === 'limit' ? preClimbOption(rawInput) : undefined
  return {
    date: input.now.toISOString(),
    focus: best.focus,
    title: FOCUS_LABEL[best.focus],
    explanation,
    warnings,
    plan: planRes.plan,
    option,
    addOn,
    bonus,
    climb,
    alternatives,
    recovery,
  }
}

/**
 * Pre-climb finger block (3 max hangs after the climbing warm-up) offered on limit days.
 * Shared by Today and the guided climbing session. Undefined when already done today, when the
 * goal is not max strength, or when generatePreClimb refuses (readiness, pain,
 * return, deload, break, minors).
 */
export function preClimbOption(rawInput: EngineInput): WorkoutPlan | undefined {
  const input = withClimbDays(rawInput)
  const today = dayKey(input.now)
  if (input.sessions.some((s) => !s.planned && s.preClimb && dayKey(s.date) === today)) return undefined
  if (input.profile.mainGoal !== 'maxStrength') return undefined
  const option = generatePreClimb(input, computeRecovery(input))
  if (!option) return undefined
  // 3+ fixed climbing days leave no free day 44 h after a hard climb and not before the next one:
  // the pre-climb block is then the only finger strength dose of the week, say it clearly.
  const climbDays = input.profile.climbDays ?? []
  const fingerDone = fingerWeekDone(input)
  if (climbDays.length >= 3 && fingerDone === 0) {
    return {
      ...option,
      notes: ['Avec 3 jours de grimpe fixes, il n’y a pas de jour libre pour une séance de force doigts séparée : cette option est ta dose de force doigts de la semaine.', ...option.notes],
    }
  }
  return option
}

/** Calendar-week progress (Monday to now) against the weekly targets, for the Today gauge. */
export function weekProgress(input: EngineInput) {
  const inWeek = inCalendarWeek(input)
  const climb = input.sessions.filter((s) => inWeek(s) && s.type === 'climbing').length
  const prep = input.sessions.filter((s) => inWeek(s) && isPrep(s) && TRAINING_FOCUS.includes(s.focus as Focus)).length
  const fingers = fingerWeekDone(input)
  return {
    prep: { done: prep, target: trainingTarget(input, climb) },
    climb: { done: climb, target: input.profile.weeklyClimbing },
    fingers: { done: fingers, target: weekFingerTarget(input) },
  }
}

/** Blocked reasons per focus, used by the "choose another session" picker. */
export function focusAvailability(input: EngineInput): Record<Focus, string | undefined> {
  const out = {} as Record<Focus, string | undefined>
  for (const f of ['maxStrength', 'power', 'complementary', 'lightFingers', 'activeRecovery'] as Focus[]) {
    const r = recommend(input, f)
    out[f] = r.warnings.find((w) => w.startsWith('Ce n’est pas'))
  }
  return out
}
