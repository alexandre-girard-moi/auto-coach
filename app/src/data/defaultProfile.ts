import type { UserProfile } from '../domain/types'

/** Initial profile from the specification. Editable in Settings. */
export const DEFAULT_PROFILE: UserProfile = {
  id: 'me',
  climbingLevel: '6C+/7A',
  gradeScale: 'climbup',
  currentLevel: 'rouge',
  bodyweightKg: 70,
  maxPullups: 18,
  weightedPullupExperienceKg: 10,
  mainGoal: 'maxStrength',
  secondaryGoal: 'power',
  weeklyClimbing: 2,
  weeklyTraining: -1, // TRAINING_AUTO: the coach adapts to the context
  sessionMinMin: 10,
  sessionMaxMin: 30,
  equipment: ['pullupBar', 'penta', 'pentaHang', 'weights', 'band', 'gripRing', 'scale', 'floor'],
  disabledExercises: [],
  injuryHistory: '',
  lightFingersPerWeek: 4,
  voice: true,
  sounds: true,
}
