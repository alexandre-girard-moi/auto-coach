// Core domain types. Pure data: no React, no storage concerns.

/** Structures tracked independently by the recovery engine. */
export type StructureId =
  | 'fingers' // Doigts et poulies (tendons, poulies)
  | 'forearms' // Fléchisseurs des doigts et avant-bras (muscles)
  | 'elbowFlexors' // Biceps, brachial, fléchisseurs du coude
  | 'pulling' // Grand dorsal et muscles du tirage
  | 'shoulders' // Épaules et stabilisateurs scapulaires
  | 'push' // Pectoraux et triceps
  | 'core' // Tronc et gainage
  | 'systemic' // Fatigue générale / système nerveux

export type RecoveryStatus = 'available' | 'partial' | 'fatigued' | 'unavailable' | 'pain'

/** Intensity tier of a stimulus: drives recovery time. */
export type IntensityTier = 'max' | 'power' | 'moderate' | 'light'

export type ExerciseCategory =
  | 'maxStrength'
  | 'power'
  | 'lightFingers'
  | 'complementary'
  | 'recovery'

export type ExerciseTag =
  | 'force'
  | 'puissance'
  | 'doigts'
  | 'gainage'
  | 'antagonistes'
  | 'epaules'
  | 'recuperation'
  | 'tirage'
  | 'mobilite'

export type Equipment =
  | 'pullupBar'
  | 'penta'
  | 'pentaHang' // Penta suspendu à une corde : poignées utilisables pour les tractions
  | 'weights' // ceinture ou sac + disques
  | 'band' // élastique
  | 'gripRing'
  | 'scale' // balance (mesure assistance no-hang)
  | 'floor'

/** How a set is performed: counted reps, or a timed effort. */
export type SetMode = 'reps' | 'time'

export type Feel = 'easy' | 'ok' | 'hard'

export interface Exercise {
  id: string
  name: string
  category: ExerciseCategory
  tags: ExerciseTag[]
  description: string
  cues: string[] // indications techniques
  stopSignals: string[] // contre-indications et signaux d'arrêt
  prerequisites?: string
  equipment: Equipment[]
  /** Structure -> involvement 0..1 (1 = main target). */
  structures: Partial<Record<StructureId, number>>
  intensity: IntensityTier
  difficulty: 1 | 2 | 3 | 4 | 5
  mode: SetMode
  defaultSets: number
  /** reps (mode reps) or seconds (mode time) */
  targetMin: number
  targetMax: number
  /** Number of reps per set for timed repeated efforts (e.g. 6 hangs of 10 s). */
  repeats?: number
  /** Rest between repeats inside a set, seconds. */
  repeatRest?: number
  /** Per-set variants (e.g. finger configurations). Set i uses variants[i % length]. */
  variants?: { label: string; repeats?: number; warning?: string }[]
  /** Exercise to place only at the end of a session (e.g. hanging core uses grip). */
  finisherOnly?: boolean
  /** Warm-up exercise. */
  warmup?: boolean
  /** Can replace the pull-up bar by the hanging Penta handles (rope, less stable). */
  pentaHangOk?: boolean
  /** Difficulty levels (easiest first) used by feel-based progression. */
  levels?: string[]
  /** Level index for a first session. */
  startLevel?: number
  restSec: number // repos complet entre séries
  /** Minimum rest acceptable before repeating this exercise (quality first). */
  minRestSec: number
  rir?: number // répétitions en réserve visées
  /** Can be done during the rest of another exercise (low fatigue, no grip). */
  fillerOk: boolean
  /** Done with a short dumbbell: load in kg built from the bar and plate pairs. */
  dumbbell?: boolean
  /** Uses added load (kg) that the app tracks and progresses. */
  loadable?: boolean
  /** Variants per side (each side counted). */
  perSide?: boolean
  /** Estimated seconds for one set of work (for duration estimates). */
  workSec: number
  sources?: string[]
  /** Do not include automatically in generated sessions. */
  manualOnly?: boolean
}

export type ActivityType =
  | 'climbing'
  | 'training' // séance de préparation physique (exercices)
  | 'fingersLight' // no-hang léger (peut être loggé hors séance)
  | 'free' // activité libre
  | 'rest'

export type ClimbingSessionType = 'technique' | 'volume' | 'force' | 'puissance' | 'mixte'

/** Guided bouldering session type chosen by the coach. */
/** 'mixed': limit attempts first, then volume (second hard session of the week). */
export type ClimbPlanType = 'limit' | 'mixed' | 'volume' | 'technique'

/** One boulder tried during a guided session. */
/** New boulder, boulder already tried but not sent (project), or boulder already sent before. */
export type BoulderOrigin = 'new' | 'project' | 'repeat'

export interface BoulderLog {
  level: string // level id in the profile's grade scale (colour or Font grade)
  label?: string // optional name / landmark, used to follow projects
  attempts: number
  sent: boolean
  /** Unknown for boulders logged before this field existed. */
  origin?: BoulderOrigin
}

export interface ClimbingDetails {
  sessionType: ClimbingSessionType
  plan?: ClimbPlanType
  scale?: string
  blocs?: BoulderLog[]
  gradeMax?: string // ex. 7A
  attempts?: number // nb approx d'essais
  sends?: number // blocs réussis
  fingerFeel: number // 1 (très bien) .. 5 (douloureux)
  forearmFatigue: number // 1..5
  warmupIncluded: boolean
}

export interface PainReport {
  structure: StructureId
  level: number // 0..10
  note?: string
  /** Red-flag symptoms (see components/Form RED_FLAGS): zone blocked until a medical opinion. */
  redFlags?: string[]
}

/** Open pain episode of a structure (engine/pain.ts). */
export interface ActivePain extends PainReport {
  date: string // latest report
  onset: string // first report of the episode ("still there" never moves it)
  peak: number
  redFlag: boolean
  days: number // since onset
}

export type PainCheckAnswer = 'none' | 'mild' | 'pain'

/** Graded return after a resolved pain episode. */
export interface Reprise {
  day: number
  totalDays: number
  stage: 1 | 2 // 1: light work only, 2: progressive loading
  resolvedAt: string
  peak: number
  lastCheck?: PainCheckAnswer
  /** Date of a loading session not yet followed by a morning check. */
  pendingCheck?: string
}

export interface ActivitySession {
  id?: number
  date: string // ISO datetime of start
  type: ActivityType
  title?: string
  durationMin: number
  rpe: number // 1..10
  fatigueBefore?: number // 1..5
  fatigueAfter?: number // 1..5
  pain: PainReport[]
  notes?: string
  climbing?: ClimbingDetails
  /** For free activities: estimated structure involvement. */
  freeStructures?: Partial<Record<StructureId, number>>
  freeIntensity?: IntensityTier
  /** Focus chosen by the generator, if any. */
  focus?: Focus
  planned?: boolean // séance prévue (non réalisée)
  /** Short finger block done right before climbing (not a strength session of its own). */
  preClimb?: boolean
  /** Bodyweight weighed at the start of the session (finger loads = bodyweight − scale reading). */
  bodyweightKg?: number
  /** Session done during a deload week. */
  deload?: boolean
}

export interface ExerciseSet {
  id?: number
  sessionId: number
  exerciseId: string
  setNumber: number
  reps?: number
  durationSec?: number
  loadKg?: number // lest ajouté (tractions) ou charge estimée doigts
  assistKg?: number // no-hang : lecture balance sous les pieds
  /** No-hang: weight on the belt, standing on the scale (load = bodyweight + pack − reading). */
  packKg?: number
  rir?: number
  rpe?: number
  restSec?: number
  variant?: string // ex. configuration doigts "4 doigts", trou "20mm"
  skipped?: boolean
  /** Exercise difficulty level index (see Exercise.levels). */
  level?: number
  /** Declared feel at the end of the session. */
  feel?: Feel
  /** Number of sets planned for this exercise in the session (completeness check). */
  plannedSets?: number
}

/** Declared state outside sessions (fatigue inhabituelle, douleur, sommeil). */
export interface WellnessEntry {
  id?: number
  date: string
  fatigue?: number // 1..5 (5 = très fatigué)
  pain: PainReport[]
  painResolved?: StructureId[]
  /** User confirmed a medical opinion for these zones (lifts a red flag block). */
  medicalClearance?: StructureId[]
  /** Next-morning check during a return to training. */
  painCheck?: { structure: StructureId; answer: PainCheckAnswer }
  /** Morning weigh-in (kg). */
  weightKg?: number
  note?: string
}

export interface PlannedClimb {
  id?: number
  date: string // YYYY-MM-DD
}

export type Focus =
  | 'climbing'
  | 'maxStrength'
  | 'power'
  | 'complementary'
  | 'lightFingers'
  | 'activeRecovery'
  | 'rest'

export interface UserProfile {
  id: 'me'
  name?: string
  climbingLevel: string
  /** Grade scale of the gym (see data/grades.ts) and current level in it. */
  gradeScale: string
  currentLevel: string
  /** When currentLevel was last set (validated level-up, manual change): sends before it do not count. */
  levelSetAt?: string
  /** 'auto': the coach proposes climbing days; 'manual': only days the user plans. */
  climbScheduling?: 'auto' | 'manual'
  /** Usual climbing days (Date.getDay(): 0 = Sunday). Empty: the coach proposes days. */
  climbDays?: number[]
  bodyweightKg: number
  /** Daily weigh-in card on Today (default on). */
  weightTracking?: boolean
  maxPullups: number
  weightedPullupExperienceKg: number
  /** Plates owned for weighted pull-ups (kg each). Loads snap to what they can build. */
  plates?: number[]
  /** Empty short dumbbell bar (kg). Plates go on it in pairs. */
  dumbbellBarKg?: number
  mainGoal: 'maxStrength' | 'power' | 'general'
  secondaryGoal: 'power' | 'maxStrength' | 'general'
  weeklyClimbing: number
  /** Strength sessions per week; TRAINING_AUTO (-1) lets the coach decide from the context. */
  weeklyTraining: number
  sessionMinMin: number
  sessionMaxMin: number
  equipment: Equipment[]
  disabledExercises: string[]
  injuryHistory: string
  /** Allow app to propose light finger work (no-hang) and how often per week at most. */
  lightFingersPerWeek: number
  voice: boolean
  sounds: boolean
  /** Grip used on the Penta for finger tests and max hangs (same hold every time). */
  pentaGrip?: string
  /** Under 18: no maximal finger work, no finger test, no added load. */
  under18?: boolean
  /** "Not medical advice" notice accepted (date). */
  disclaimerAcceptedAt?: string
}

export interface RecoveryState {
  structure: StructureId
  residual: number // 0..1+ fatigue résiduelle
  status: RecoveryStatus
  hoursToAvailable: number
  lastActivity?: { date: string; label: string }
  pain?: ActivePain
  /** Status from fatigue only, ignoring pain. */
  baseStatus: RecoveryStatus
  reprise?: Reprise
  /** Latest resolution of a pain episode on this structure. */
  resolvedAt?: string
}

export interface Recommendation {
  date: string
  focus: Focus
  title: string
  explanation: string[]
  warnings: string[]
  plan?: WorkoutPlan
  /** Optional extra plan (e.g. finger block before climbing). */
  option?: WorkoutPlan
  /** Short light finger work that can be done on top of today's session. */
  addOn?: WorkoutPlan
  /** Optional complementary session (core, shoulders, push) on a light day. */
  bonus?: WorkoutPlan
  /** Bouldering session type when climbing is recommended. */
  climb?: { type: ClimbPlanType; reasons: string[] }
  alternatives: { focus: Focus; title: string; reason: string }[]
}

/** A single step in the hands-free workout player. */
export type WorkoutStep =
  | {
      kind: 'work'
      exerciseId: string
      setNumber: number
      totalSets: number
      mode: SetMode
      target: number // reps or seconds
      repeats?: number
      repeatRest?: number
      loadKg?: number
      variant?: string
      note?: string
      filler?: boolean
      level?: number
      levelLabel?: string
    }
  | {
      kind: 'rest'
      sec: number
      nextLabel: string
    }

export interface WorkoutBlock {
  /** Main exercise and optional filler done during its rest. */
  main: string
  filler?: string
  sets: number
}

export interface WorkoutPlan {
  focus: Focus
  /** 'preClimb': finger block before a climbing session. */
  kind?: 'preClimb'
  /** Generated during a deload week. */
  deload?: boolean
  title: string
  blocks: WorkoutBlock[]
  steps: WorkoutStep[]
  estimatedMin: number
  notes: string[]
}
