import Dexie, { type EntityTable } from 'dexie'
import type {
  ActivitySession,
  ExerciseSet,
  PlannedClimb,
  UserProfile,
  WellnessEntry,
} from '../domain/types'
import { DEFAULT_PROFILE } from '../data/defaultProfile'
import { DEFAULT_RULES, type Rules } from '../data/rules'

export interface SettingsRow {
  id: 'rules'
  rules: Rules
}

class CoachDB extends Dexie {
  sessions!: EntityTable<ActivitySession, 'id'>
  sets!: EntityTable<ExerciseSet, 'id'>
  wellness!: EntityTable<WellnessEntry, 'id'>
  planned!: EntityTable<PlannedClimb, 'id'>
  profile!: EntityTable<UserProfile, 'id'>
  settings!: EntityTable<SettingsRow, 'id'>

  constructor() {
    super('auto-coach')
    this.version(1).stores({
      sessions: '++id, date, type',
      sets: '++id, sessionId, exerciseId',
      wellness: '++id, date',
      planned: '++id, &date',
      profile: 'id',
      settings: 'id',
    })
  }
}

export const db = new CoachDB()

export async function getProfile(): Promise<UserProfile> {
  const p = await db.profile.get('me')
  return p ? { ...DEFAULT_PROFILE, ...p } : DEFAULT_PROFILE
}

export async function saveProfile(p: UserProfile) {
  await db.profile.put(p)
}

export async function getRules(): Promise<Rules> {
  const r = await db.settings.get('rules')
  return r ? mergeRules(DEFAULT_RULES, r.rules) : DEFAULT_RULES
}

export async function saveRules(rules: Rules) {
  await db.settings.put({ id: 'rules', rules })
}

function mergeRules(base: Rules, over: Partial<Rules>): Rules {
  return {
    ...base,
    ...over,
    recoveryHours: { ...base.recoveryHours, ...over.recoveryHours },
    thresholds: { ...base.thresholds, ...over.thresholds },
  }
}

export async function saveSessionWithSets(session: ActivitySession, sets: Omit<ExerciseSet, 'sessionId'>[]) {
  return db.transaction('rw', db.sessions, db.sets, async () => {
    const id = (await db.sessions.put(session)) as number
    await db.sets.where('sessionId').equals(id).delete()
    await db.sets.bulkAdd(sets.map((s) => ({ ...s, sessionId: id })))
    return id
  })
}

export async function deleteSession(id: number) {
  await db.transaction('rw', db.sessions, db.sets, async () => {
    await db.sets.where('sessionId').equals(id).delete()
    await db.sessions.delete(id)
  })
}

export async function exportAll() {
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    sessions: await db.sessions.toArray(),
    sets: await db.sets.toArray(),
    wellness: await db.wellness.toArray(),
    planned: await db.planned.toArray(),
    profile: await db.profile.toArray(),
    settings: await db.settings.toArray(),
  }
}

export async function importAll(data: Awaited<ReturnType<typeof exportAll>>) {
  await db.transaction('rw', [db.sessions, db.sets, db.wellness, db.planned, db.profile, db.settings], async () => {
    await Promise.all([
      db.sessions.clear(),
      db.sets.clear(),
      db.wellness.clear(),
      db.planned.clear(),
      db.profile.clear(),
      db.settings.clear(),
    ])
    await db.sessions.bulkAdd(data.sessions)
    await db.sets.bulkAdd(data.sets)
    await db.wellness.bulkAdd(data.wellness)
    await db.planned.bulkAdd(data.planned)
    await db.profile.bulkAdd(data.profile)
    await db.settings.bulkAdd(data.settings)
  })
}
