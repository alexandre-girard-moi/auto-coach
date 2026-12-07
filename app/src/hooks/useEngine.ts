import { useLiveQuery } from 'dexie-react-hooks'
import { useMemo } from 'react'
import { db, getProfile, getRules } from '../db/db'
import { EXERCISES } from '../data/exercises'
import type { EngineInput } from '../engine/context'

/** Live engine input from the database. Re-renders when data changes. */
export function useEngineInput(): EngineInput | undefined {
  const data = useLiveQuery(async () => {
    const [sessions, sets, wellness, planned, profile, rules] = await Promise.all([
      db.sessions.toArray(),
      db.sets.toArray(),
      db.wellness.toArray(),
      db.planned.toArray(),
      getProfile(),
      getRules(),
    ])
    return { sessions, sets, wellness, planned, profile, rules }
  })
  // Recompute "now" each time data changes; Today page also re-renders on focus.
  return useMemo(
    () => (data ? { ...data, now: new Date(), exercises: EXERCISES } : undefined),
    [data],
  )
}
