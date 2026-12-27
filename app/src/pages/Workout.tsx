import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db, getProfile, saveProfile, saveSessionWithSets } from '../db/db'
import { HowToCard } from '../components/HowToCard'
import { PainPicker } from '../components/Form'
import { PainQuick } from '../components/PainQuick'
import { dropZoneSteps } from '../lib/painStop'
import { EXERCISE_BY_ID } from '../data/exercises'
import { STRUCTURE_SHORT } from '../domain/structures'
import type { Feel, PainReport, UserProfile, WorkoutStep } from '../domain/types'
import { loadActive, saveActive, type ActiveWorkout } from '../lib/activeWorkout'
import { loadClimb, resumeClimbAfterHangs } from '../lib/activeClimb'
import { beep, keepAwake, onVisible, speak, unlockAudio, vibrate } from '../lib/audio'
import { planSeconds, READY_SEC } from '../engine/generator'
import { describeStep, fmtClock, fmtKg, fmtWeight, fmtDumbbell } from '../lib/format'
import { achievableLoads, fmtPlates, plateCombo, snapToList } from '../engine/plates'
import { useLiveQuery } from 'dexie-react-hooks'
import { useEngineInput } from '../hooks/useEngine'
import { bestFingerLoad, pullE1RM, sessionGains } from '../engine/gains'
import { average7, weighIns } from '../lib/weight'

type TimedPhase = { phase: 'ready' | 'hang' | 'between'; rep: number; endAt: number }

/** Longer countdown the first time an exercise is met: time to read the how-to. */
const READY_NEW_SEC = 15
/** Timed finger exercises where the held time drives the progression. */
const FINGER_TIMED = ['max-nohang', 'repeater-nohang', 'finger-test']

export default function Workout() {
  const nav = useNavigate()
  const profile = useLiveQuery(getProfile)
  // Exercises already done at least once: the how-to opens automatically for new ones.
  // Also the last scale reading per finger exercise and grip, to prefill the reading.
  const history = useLiveQuery(async () => {
    const sets = await db.sets.toArray()
    const lastReading: Record<string, number> = {}
    // Weight on the belt: the last one used, or about 10 kg after a reading at 0 without it.
    let lastPack: number | undefined
    for (const s of sets) {
      if (s.assistKg == null) continue
      lastReading[`${s.exerciseId}|${s.variant ?? ''}`] = s.assistKg
      lastPack = s.packKg ?? (s.assistKg <= 0.5 ? -1 : undefined)
    }
    if (lastPack === -1) {
      const p = await getProfile()
      const loads = p.equipment.includes('weights') ? achievableLoads(p.plates ?? []).filter((x) => x > 0) : []
      lastPack = loads.length ? snapToList(10, loads) : undefined
    }
    // Weight for the loads: 7-day mean of the morning weigh-ins (daily weight varies by about 1 kg),
    // else the latest session weigh-in.
    const mean7 = average7(weighIns(await db.wellness.toArray()), new Date())
    const lastSession = (await db.sessions.toArray()).filter((s) => s.bodyweightKg != null).sort((a, b) => b.date.localeCompare(a.date))[0]
    return {
      known: new Set(sets.map((s) => s.exerciseId)),
      lastReading,
      lastPack,
      mean7,
      lastWeight: lastSession?.bodyweightKg,
    }
  })
  const known = history?.known
  const [aw, setAw] = useState<ActiveWorkout | null>(() => loadActive())
  const [started, setStarted] = useState(false)
  const [finishing, setFinishing] = useState(false)

  const update = useCallback((fn: (w: ActiveWorkout) => ActiveWorkout) => {
    setAw((prev) => {
      if (!prev) return prev
      const next = fn(prev)
      saveActive(next)
      return next
    })
  }, [])

  if (!aw) {
    return (
      <div className="stack">
        <h1>Pas de séance en cours</h1>
        <button className="btn-primary btn-big" onClick={() => nav(resumeClimbAfterHangs() ? '/climb' : '/')}>Retour</button>
      </div>
    )
  }
  if (!profile || !known) return null

  const steps = aw.plan.steps
  const done = aw.idx >= steps.length
  if (done || finishing) return <Summary aw={aw} profile={profile} onSaved={() => nav(resumeClimbAfterHangs() ? '/climb' : '/')} onBack={() => setFinishing(false)} />

  // Weigh-in before finger work measured with the scale.
  const fingerScale = profile.equipment.includes('scale') && steps.some((s) => s.kind === 'work' && EXERCISE_BY_ID[s.exerciseId]?.loadable && s.mode === 'time')
  const bw = aw.bodyweightKg ?? history!.mean7 ?? history!.lastWeight ?? profile.bodyweightKg
  const setBw = (v: number) => update((w) => ({ ...w, bodyweightKg: Math.round(v * 10) / 10 }))
  const pack = aw.packKg ?? history!.lastPack ?? 0
  const setPack = (v: number) => update((w) => ({ ...w, packKg: Math.max(0, Math.round(v * 10) / 10) }))

  if (!started) {
    return (
      <div className="player">
        <h1>{aw.plan.title}</h1>
        <p className="muted">~{aw.plan.estimatedMin} min · {steps.filter((s) => s.kind === 'work').length} séries</p>
        <ul className="reasons">
          {aw.plan.notes.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
        {fingerScale && (
          <div className="card">
            <div className="small">
              <b>Poids du jour</b> :{' '}
              {history!.mean7 != null
                ? 'moyenne de tes pesées du matin sur 7 jours, rien à faire (ajuste si besoin).'
                : 'monte sur la balance, bras relâchés. Les charges doigts de la séance en dépendent.'}
            </div>
            <div className="stepper">
              <button onClick={() => setBw(bw - 0.5)}>−</button>
              <div className="val">{fmtWeight(bw)}</div>
              <button onClick={() => setBw(bw + 0.5)}>+</button>
            </div>
            {aw.bodyweightKg == null && <button className="btn-ghost small" style={{ width: '100%' }} onClick={() => setBw(bw)}>✓ C’est mon poids</button>}
            {/* With morning weigh-ins the profile already follows their 7-day mean: no override from one reading. */}
            {history!.mean7 == null && Math.abs(bw - profile.bodyweightKg) > 1 && (
              <button className="btn-ghost small" style={{ width: '100%' }} onClick={() => void saveProfile({ ...profile, bodyweightKg: Math.round(bw * 10) / 10 })}>
                Mettre à jour ton profil ({fmtWeight(profile.bodyweightKg)} → {fmtWeight(bw)}) ?
              </button>
            )}
          </div>
        )}
        {fingerScale && profile.equipment.includes('weights') && <PackControl pack={pack} setPack={setPack} plates={profile.plates} />}
        <div className="info">
          Mode mains libres : le minuteur enchaîne tout seul, une voix annonce chaque exercice. Pour les séries en
          répétitions, appuie juste sur « Série faite ». Pose ton téléphone, monte le son.
        </div>
        <div className="player-main" />
        <button
          className="btn-primary btn-big"
          onClick={() => {
            unlockAudio()
            // Speaking inside the tap unlocks speech synthesis on iOS.
            if (profile.voice) speak(aw.idx > 0 ? 'On reprend' : 'C’est parti', { priority: true })
            if (fingerScale && aw.bodyweightKg == null) setBw(bw)
            setStarted(true)
          }}
        >
          {aw.idx > 0 ? 'Reprendre' : 'C’est parti'}
        </button>
        <button className="btn-ghost" onClick={() => { saveActive(null); nav(resumeClimbAfterHangs() ? '/climb' : '/') }}>
          {loadClimb()?.phase === 'hangs' ? 'Passer les suspensions, aller aux blocs' : 'Abandonner la séance'}
        </button>
      </div>
    )
  }

  return <Player aw={aw} profile={profile} known={known} lastReading={history!.lastReading} lastPack={history!.lastPack} update={update} onFinish={() => setFinishing(true)} />
}

/** Main strength set in reps whose reps-in-reserve drive the load progression. */
function isRirSet(l: { exerciseId: string; setNumber: number; skipped?: boolean }) {
  const e = EXERCISE_BY_ID[l.exerciseId]
  return !l.skipped && l.setNumber > 0 && e?.rir != null && e.mode === 'reps' && (e.category === 'maxStrength' || e.category === 'power')
}

function effectiveStep(aw: ActiveWorkout, i: number): WorkoutStep {
  const s = aw.plan.steps[i]
  if (s?.kind === 'work' && s.setNumber > 0 && aw.loadOverride[s.exerciseId] != null) {
    return { ...s, loadKg: aw.loadOverride[s.exerciseId] }
  }
  return s
}

function nextWork(aw: ActiveWorkout, from: number) {
  for (let i = from; i < aw.plan.steps.length; i++) if (aw.plan.steps[i].kind === 'work') return i
  return -1
}

/** Weighted backpack worn on the scale, for finger pulls above the bodyweight. */
function PackControl({ pack, setPack, plates }: { pack: number; setPack: (v: number) => void; plates?: number[] }) {
  // Steps through what the plates can build; ±1 kg without a plate list.
  const loads = plates?.length ? achievableLoads(plates) : undefined
  const down = loads ? [...loads].reverse().find((x) => x < pack - 1e-9) ?? 0 : pack - 1
  const up = loads ? loads.find((x) => x > pack + 1e-9) ?? pack : pack + 1
  const combo = plateCombo(pack, plates)
  return (
    <div className="card">
      <div className="small">
        <b>Ceinture lestée</b> : seulement si la balance tombe à 0 (tu soulèves tout ton poids). Accroche les disques à ta ceinture, debout sur la balance. Charge doigts = poids + disques − lecture.
      </div>
      <div className="stepper">
        <button onClick={() => setPack(down)}>−</button>
        <div className="val">{pack ? `${fmtWeight(pack)}${combo && combo.length > 1 ? ` (${fmtPlates(combo)})` : ''}` : 'rien'}</div>
        <button onClick={() => setPack(up)}>+</button>
      </div>
    </div>
  )
}

function Player({
  aw,
  profile,
  known,
  lastReading,
  lastPack,
  update,
  onFinish,
}: {
  aw: ActiveWorkout
  profile: UserProfile
  known: Set<string>
  lastReading: Record<string, number>
  lastPack?: number
  update: (fn: (w: ActiveWorkout) => ActiveWorkout) => void
  onFinish: () => void
}) {
  const step = effectiveStep(aw, aw.idx)
  // Bodyweight of the day when weighed, else the profile's.
  const bw = aw.bodyweightKg ?? profile.bodyweightKg
  const pack = aw.packKg ?? lastPack ?? 0
  const setPack = (v: number) => update((w) => ({ ...w, packKg: Math.max(0, Math.round(v * 10) / 10) }))
  // Everything standing on the scale: the finger load is this minus the reading.
  const scaleBw = bw + pack
  // Records announced when they happen (best before this session).
  const engineInput = useEngineInput()
  const bestPull = useMemo(() => (engineInput ? Math.max(-Infinity, ...engineInput.sets.filter((s) => s.exerciseId === 'weighted-pullup' && !s.skipped).map((s) => pullE1RM(bw, [s]))) : -Infinity), [engineInput, bw])
  const recordSaid = useRef(new Set<string>())
  const sayRecord = useCallback((key: string, text: string) => {
    if (recordSaid.current.has(key)) return
    recordSaid.current.add(key)
    if (profile.voice) speak(text, { priority: true })
  }, [profile.voice])
  const [now, setNow] = useState(Date.now())
  const [restEnd, setRestEnd] = useState<number | null>(null)
  const [timed, setTimed] = useState<TimedPhase | null>(null)
  const [fillerEnd, setFillerEnd] = useState<number | null>(null)
  const [paused, setPaused] = useState<number | null>(null) // remaining ms when paused
  const [reps, setReps] = useState(0)
  const [assist, setAssist] = useState<string>('')
  // RIR chosen on the "Série faite" screen (no preselection).
  const [pendingRir, setPendingRir] = useState<number | null>(null)
  const announced = useRef<string>('')
  // Threshold announcements already made for the current step ("10 s left"…), so a throttled
  // timer that skips a tick never misses or repeats them.
  const cued = useRef<{ idx: number; ten?: boolean }>({ idx: -1 })
  const [showHow, setShowHow] = useState(false)
  const [restHow, setRestHow] = useState(false)
  const [wakeFail, setWakeFail] = useState(false)
  // Last skipped rest or set, can be undone for 5 s.
  const [undo, setUndo] = useState<{ prev: ActiveWorkout; until: number } | null>(null)
  const [painOpen, setPainOpen] = useState(false)
  const [painMsg, setPainMsg] = useState<string | null>(null)
  // Warm-up sets (setNumber 0) use known moves: never treated as new.
  const isNew = useCallback(
    (id: string, setNumber = 1) => setNumber > 0 && !known.has(id) && !aw.logs.some((l) => l.exerciseId === id),
    [known, aw.logs],
  )
  const voice = profile.voice
  const sounds = profile.sounds
  const say = useCallback((t: string, priority = false) => voice && speak(t, { priority }), [voice])
  const bip = useCallback((f = 880, ms = 160) => sounds && beep(f, ms), [sounds])

  const total = aw.plan.steps.length
  const ex = step.kind === 'work' ? EXERCISE_BY_ID[step.exerciseId] : undefined

  // --- enter a step ---
  useEffect(() => {
    // Step count in the key: steps removed after a pain report re-enter the current step.
    const key = `${aw.idx}:${aw.plan.steps.length}`
    if (announced.current === key) return
    announced.current = key
    setPaused(null)
    // Resume a persisted countdown (reload, tab killed by the phone, undo).
    const resume = aw.timer?.idx === aw.idx ? aw.timer : undefined
    if (step.kind === 'rest') {
      // A set ended early (J'ai lâché, skip, validate) leaves its countdown behind: clear it.
      setTimed(null)
      setFillerEnd(null)
      setRestEnd(resume?.restEnd ?? Date.now() + step.sec * 1000)
      const ni = nextWork(aw, aw.idx + 1)
      const upcoming = ni >= 0 ? aw.plan.steps[ni] : null
      setShowHow(false)
      setRestHow(upcoming?.kind === 'work' && isNew(upcoming.exerciseId, upcoming.setNumber))
      const n = ni >= 0 ? describeStep(effectiveStep(aw, ni), scaleBw, profile.plates, profile.dumbbellBarKg) : null
      const nStep = ni >= 0 ? aw.plan.steps[ni] : null
      const isFiller = nStep?.kind === 'work' && nStep.filler
      say(
        step.sec <= 20 && n
          ? `Ensuite : ${n.speech}`
          : `Repos ${Math.round(step.sec / 60) >= 1 ? `${Math.round((step.sec / 60) * 2) / 2} minute${step.sec >= 120 ? 's' : ''}` : `${step.sec} secondes`}.${isFiller && n ? ` Pendant ce temps : ${n.title}.` : ''}${!isFiller && n && nStep?.kind === 'work' && nStep.loadKg != null ? ` Ensuite : ${n.speech}.` : ''}`,
      )
    } else {
      setRestEnd(null)
      setRestHow(false)
      const fresh = isNew(step.exerciseId, step.setNumber)
      // The how-to opens for a new exercise but never pauses: the longer countdown and
      // two spoken cues give time to set up hands-free.
      setShowHow(fresh)
      setReps(step.target)
      setAssist('')
      setPendingRir(null)
      const d = describeStep(step, scaleBw, profile.plates, profile.dumbbellBarKg)
      const cues = fresh ? EXERCISE_BY_ID[step.exerciseId]?.cues.slice(0, 2) ?? [] : []
      say([fresh ? 'Nouvel exercice : ' + d.speech : d.speech, ...cues].join('. '))
      const ready = fresh ? READY_NEW_SEC : READY_SEC
      if (step.mode === 'time') setTimed(resume?.timed ?? { phase: 'ready', rep: 1, endAt: Date.now() + ready * 1000 })
      else setTimed(null)
      // Fillers in reps run on a fixed time box so the session keeps flowing hands-free.
      const box = (EXERCISE_BY_ID[step.exerciseId]?.workSec ?? 30) + 5 + (fresh ? READY_NEW_SEC : 0)
      setFillerEnd(step.filler && step.mode === 'reps' ? resume?.fillerEnd ?? Date.now() + box * 1000 : null)
    }
  }, [aw, step, say, bw, isNew])

  // Persist the running countdown so a reload resumes it.
  useEffect(() => {
    if (paused != null) return
    const t = aw.timer
    if (t && t.idx === aw.idx && t.restEnd === restEnd && t.fillerEnd === fillerEnd && t.timed === timed) return
    update((w) => (w.idx === aw.idx ? { ...w, timer: { idx: w.idx, restEnd, fillerEnd, timed } } : w))
  }, [restEnd, fillerEnd, timed, paused, aw.idx, aw.timer, update])

  // Screen wake lock (with a visible fallback) for the whole session.
  useEffect(() => {
    void keepAwake(true).then((ok) => setWakeFail(!ok))
    return () => void keepAwake(false)
  }, [])

  // Back from another app / screen lock: re-acquire the wake lock, resume audio and say where we are.
  const sayWhere = useRef<() => void>(() => {})
  sayWhere.current = () => {
    if (step.kind === 'rest') {
      const left = Math.max(0, Math.round(((restEnd ?? Date.now()) - Date.now()) / 1000))
      const ni = nextWork(aw, aw.idx + 1)
      say(`Repos, encore ${left} secondes.${ni >= 0 ? ` Ensuite : ${describeStep(effectiveStep(aw, ni), scaleBw, profile.plates, profile.dumbbellBarKg).title}.` : ''}`, true)
    } else {
      say(describeStep(step, scaleBw, profile.plates, profile.dumbbellBarKg).speech, true)
    }
  }
  useEffect(
    () =>
      onVisible(() => {
        void keepAwake(true).then((ok) => setWakeFail(!ok))
        unlockAudio()
        setNow(Date.now())
        sayWhere.current()
      }),
    [],
  )

  // --- clock ---
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 200)
    return () => clearInterval(t)
  }, [])

  const advance = useCallback(
    (log?: ActiveWorkout['logs'][number]) => {
      update((w) => {
        const logs = log ? [...w.logs, log] : w.logs
        return { ...w, logs, idx: w.idx + 1 }
      })
    },
    [update],
  )

  const workLog = useCallback(
    (extra: Partial<ActiveWorkout['logs'][number]> = {}) => {
      if (step.kind !== 'work') return undefined
      const assistKg = assist !== '' ? Number(assist.replace(',', '.')) : undefined
      const ex = EXERCISE_BY_ID[step.exerciseId]
      const onScale = !!ex?.loadable && ex.mode === 'time'
      const packKg = onScale && pack > 0 ? pack : undefined
      const fingerLoad = assistKg != null && !Number.isNaN(assistKg) ? Math.round((bw + (packKg ?? 0) - assistKg) * 10) / 10 : undefined
      return {
        exerciseId: step.exerciseId,
        setNumber: step.setNumber,
        reps: step.mode === 'reps' ? reps : step.repeats,
        durationSec: step.mode === 'time' ? step.target : undefined,
        loadKg: step.exerciseId === 'weighted-pullup' || EXERCISE_BY_ID[step.exerciseId]?.dumbbell ? step.loadKg : fingerLoad ?? undefined,
        assistKg,
        packKg,
        variant: step.variant,
        level: step.level,
        plannedSets: step.setNumber > 0 ? step.totalSets : undefined,
        rir: pendingRir ?? undefined,
        ...extra,
      }
    },
    [step, reps, assist, bw, pack, pendingRir],
  )

  // --- rest countdown ---
  useEffect(() => {
    if (step.kind !== 'rest' || restEnd == null || paused != null) return
    const left = (restEnd - now) / 1000
    const ni = nextWork(aw, aw.idx + 1)
    if (cued.current.idx !== aw.idx) cued.current = { idx: aw.idx }
    if (left <= 10 && left > 3 && !cued.current.ten && step.sec > 25 && ni >= 0) {
      cued.current.ten = true
      say(`Dans 10 secondes : ${describeStep(effectiveStep(aw, ni), scaleBw, profile.plates, profile.dumbbellBarKg).speech}`)
    }
    if (left <= 3 && left > 0 && Math.abs(left - Math.round(left)) < 0.11) bip(660, 120)
    if (left <= 0) {
      bip(1046, 350)
      vibrate(300)
      advance()
    }
  }, [now, restEnd, step, paused, aw, advance, bip, say, bw])

  // --- filler time box ---
  useEffect(() => {
    if (fillerEnd == null || paused != null || step.kind !== 'work') return
    if (now >= fillerEnd) {
      setFillerEnd(null)
      bip(1046, 250)
      advance(workLog())
    }
  }, [now, fillerEnd, paused, step, advance, workLog, bip])

  // --- timed work state machine ---
  useEffect(() => {
    if (step.kind !== 'work' || step.mode !== 'time' || !timed || paused != null) return
    const left = (timed.endAt - now) / 1000
    const reps = step.repeats ?? 1
    if (left <= 3 && left > 0 && Math.abs(left - Math.round(left)) < 0.11 && timed.phase !== 'hang') bip(660, 120)
    if (left > 0) return
    if (timed.phase === 'ready' || timed.phase === 'between') {
      bip(1046, 300)
      vibrate(200)
      if (timed.phase === 'ready' && voice) speak('Go', { priority: true })
      setTimed({ phase: 'hang', rep: timed.rep, endAt: Date.now() + step.target * 1000 })
    } else if (timed.phase === 'hang') {
      bip(523, 400)
      vibrate([100, 80, 100])
      if (timed.rep < reps) {
        setTimed({ phase: 'between', rep: timed.rep + 1, endAt: Date.now() + (step.repeatRest ?? 10) * 1000 })
      } else {
        setTimed(null)
        if (voice) speak('Terminé', { priority: true })
        advance(workLog())
      }
    }
  }, [now, timed, step, paused, bip, voice, advance, workLog])

  // What was really held when the user lets go before the end of a timed finger set.
  const heldNow = (): Partial<ActiveWorkout['logs'][number]> => {
    if (step.kind !== 'work' || !timed) return { durationSec: 0, reps: 0 }
    const leftSec = Math.max(0, (pausedLeft ?? (timed.endAt - Date.now()) / 1000))
    const repeats = step.repeats ?? 1
    if (repeats > 1) {
      // Repeaters: count the reps fully completed.
      // timed.rep is the rep in progress (or the next one during the short rest).
      return { reps: Math.max(0, timed.rep - 1), durationSec: step.target }
    }
    if (timed.phase !== 'hang') return { durationSec: 0 }
    return { durationSec: Math.round(Math.max(0, step.target - leftSec)) }
  }

  const closeHow = () => setShowHow(false)

  /** Skip a rest or a set, keeping a 5 s window to undo it. */
  const skip = (log?: ActiveWorkout['logs'][number]) => {
    setUndo({ prev: aw, until: Date.now() + 5000 })
    advance(log)
  }
  const undoSkip = () => {
    if (!undo) return
    announced.current = ''
    const prev = undo.prev
    // A work step restarts from a fresh 'ready' countdown: its saved one may have run out meanwhile.
    update(() => ({ ...prev, timer: prev.plan.steps[prev.idx]?.kind === 'work' ? undefined : prev.timer }))
    setUndo(null)
  }

  const togglePause = () => {
    // Only the countdown of the current step kind is paused.
    const isRest = step.kind === 'rest'
    if (paused != null) {
      if (isRest) {
        if (restEnd != null) setRestEnd(Date.now() + paused)
      } else {
        if (timed) setTimed({ ...timed, endAt: Date.now() + paused })
        if (fillerEnd != null) setFillerEnd(Date.now() + paused)
      }
      setPaused(null)
    } else {
      const end = isRest ? restEnd : timed?.endAt ?? fillerEnd
      if (end) setPaused(end - Date.now())
    }
  }

  // RIR for the last main loadable/reps set, asked during the following rest.
  // (the latest main set among the last logs: a filler may have been done since).
  const rirIdx = (() => {
    for (let i = aw.logs.length - 1; i >= Math.max(0, aw.logs.length - 3); i--) {
      const l = aw.logs[i]
      if (isRirSet(l)) return i
    }
    return -1
  })()
  const lastLog = rirIdx >= 0 ? aw.logs[rirIdx] : undefined
  const askRir = step.kind === 'rest' && !!lastLog
  const setRir = (rir: number) =>
    update((w) => {
      const logs = [...w.logs]
      logs[rirIdx] = { ...logs[rirIdx], rir }
      return { ...w, logs }
    })

  // Scale reading for the last timed finger set, entered during the following rest
  // (hard to type while pulling). Also reachable after a filler.
  const scaleIdx = (() => {
    for (let i = aw.logs.length - 1; i >= Math.max(0, aw.logs.length - 2); i--) {
      const l = aw.logs[i]
      const e = EXERCISE_BY_ID[l.exerciseId]
      if (e?.loadable && e.mode === 'time' && l.setNumber > 0 && !l.skipped) return i
    }
    return -1
  })()
  const askScale = step.kind === 'rest' && scaleIdx >= 0
  const [scaleEdit, setScaleEdit] = useState<{ i: number; t: string } | null>(null)
  const scaleLog = scaleIdx >= 0 ? aw.logs[scaleIdx] : undefined
  const setScale = (v: string) => {
    const kg = v === '' ? undefined : Number(v.replace(',', '.'))
    const ok = kg != null && !Number.isNaN(kg)
    update((w) => {
      const logs = [...w.logs]
      logs[scaleIdx] = {
        ...logs[scaleIdx],
        assistKg: ok ? kg : undefined,
        loadKg: ok ? Math.round((bw + (logs[scaleIdx].packKg ?? 0) - kg) * 10) / 10 : undefined,
      }
      return { ...w, logs }
    })
    const l = aw.logs[scaleIdx]
    if (ok && l && engineInput) {
      const load = Math.round((bw + (l.packKg ?? 0) - kg) * 10) / 10
      const best = bestFingerLoad(engineInput, l.exerciseId, l.variant)
      if (best > 0 && load > best) sayRecord(`f|${l.exerciseId}|${l.variant ?? ''}`, `Record doigts : ${String(load).replace('.', ',')} kilos`)
    }
  }
  // Prefilled reading: previous set of this grip in the session, else the target reading,
  // else the last stored reading. Nothing is recorded until the user confirms or adjusts it.
  const scaleGuess = (() => {
    if (!scaleLog) return undefined
    const v = scaleLog.variant ?? ''
    const same = (l: { exerciseId: string; variant?: string }) => l.exerciseId === scaleLog.exerciseId && (l.variant ?? '') === v
    const prev = aw.logs.slice(0, scaleIdx).reverse().find((l) => same(l) && l.assistKg != null)
    if (prev) return prev.assistKg!
    const planned = aw.plan.steps.find((s) => s.kind === 'work' && same(s) && s.setNumber === scaleLog.setNumber)
    if (planned?.kind === 'work' && planned.loadKg != null) return Math.max(0, Math.round((bw + (scaleLog.packKg ?? 0) - planned.loadKg) * 2) / 2)
    return lastReading[`${scaleLog.exerciseId}|${v}`] ?? Math.round(bw / 2)
  })()
  const setScaleNum = (kg: number) => {
    setScaleEdit(null)
    setScale(String(Math.max(0, Math.round(kg * 10) / 10)))
  }

  const changeLoad = (delta: number) => {
    if (step.kind !== 'work') return
    const cur = step.loadKg ?? 0
    const nl = Math.max(0, Math.round((cur + delta) * 100) / 100)
    update((w) => {
      const steps = [...w.plan.steps]
      const s = steps[w.idx]
      if (s.kind === 'work') steps[w.idx] = { ...s, loadKg: nl }
      return { ...w, plan: { ...w.plan, steps }, loadOverride: s.kind === 'work' && s.setNumber > 0 ? { ...w.loadOverride, [s.exerciseId]: nl } : w.loadOverride }
    })
  }

  const remainingSec = planSeconds(aw.plan.steps.slice(aw.idx), EXERCISE_BY_ID)
  const ni = nextWork(aw, aw.idx + (step.kind === 'rest' ? 1 : 1))
  const nextDesc = ni >= 0 ? describeStep(effectiveStep(aw, ni), scaleBw, profile.plates, profile.dumbbellBarKg) : null
  const nextIsFiller = ni >= 0 && aw.plan.steps[ni].kind === 'work' && (aw.plan.steps[ni] as { filler?: boolean }).filler

  // "J'ai mal": the zone is recorded, remaining steps loading it are removed.
  const onPain = (pain: PainReport[]) => {
    setPainOpen(false)
    // Up to 2/10 without red flag, light work on the zone stays possible: only 3/10+ or a red flag stops it.
    const zones = pain.filter((p) => p.level >= 3 || (p.redFlags?.length ?? 0) > 0).map((p) => p.structure)
    const light = pain.filter((p) => !zones.includes(p.structure)).map((p) => STRUCTURE_SHORT[p.structure].toLowerCase())
    const steps = aw.plan.steps
    const rest = dropZoneSteps(steps, aw.idx, zones)
    const removed = steps.slice(aw.idx).filter((s) => s.kind === 'work').length - rest.filter((s) => s.kind === 'work').length
    const names = zones.map((z) => STRUCTURE_SHORT[z].toLowerCase()).join(', ')
    const msg = [
      zones.length ? (removed ? `Noté. ${removed} série${removed > 1 ? 's' : ''} sur ${names} retirée${removed > 1 ? 's' : ''}.` : `Noté. Rien d’autre ne charge ${names} dans cette séance.`) : 'Noté.',
      light.length ? `Douleur légère (${light.join(', ')}) : on continue, arrête si ça monte au-dessus de 2/10.` : '',
    ].filter(Boolean).join(' ')
    setPainMsg(msg)
    say(msg, true)
    update((w) => {
      const next = [...w.plan.steps.slice(0, w.idx), ...rest]
      // Current step replaced: its saved countdown no longer applies.
      const same = JSON.stringify(next[w.idx]) === JSON.stringify(w.plan.steps[w.idx])
      return { ...w, plan: { ...w.plan, steps: next }, timer: same ? w.timer : undefined }
    })
  }

  const d = step.kind === 'work' ? describeStep(step, scaleBw, profile.plates, profile.dumbbellBarKg) : null
  const pausedLeft = paused != null ? paused / 1000 : null

  return (
    <div className="player">
      <div className="player-top">
        <button className="btn-ghost" onClick={onFinish}>Terminer</button>
        <span className="muted small">~{Math.ceil(remainingSec / 60)} min restantes</span>
        <button className="btn-ghost" onClick={togglePause} disabled={!restEnd && !timed && fillerEnd == null}>
          {paused != null ? '▶' : '❚❚'}
        </button>
      </div>
      <div className="progress"><div style={{ width: `${(aw.idx / total) * 100}%` }} /></div>
      {wakeFail && <div className="warn small" style={{ textAlign: 'center' }}>Garde l’écran allumé : la mise en veille automatique n’a pas pu être bloquée.</div>}
      {undo && now < undo.until && (
        <button className="btn-ghost" onClick={undoSkip}>↶ Annuler</button>
      )}
      {painOpen ? (
        <PainQuick onDone={onPain} onCancel={() => setPainOpen(false)} />
      ) : (
        <button className="btn-ghost small" onClick={() => setPainOpen(true)}>J’ai mal</button>
      )}
      {painMsg && <div className="warn small">{painMsg}</div>}

      {step.kind === 'rest' ? (
        <div className="player-main">
          <div className="phase rest">Repos</div>
          <div className="big-timer">{fmtClock(pausedLeft ?? ((restEnd ?? now) - now) / 1000)}</div>
          {askScale && scaleLog && (
            <div className="card">
              <div className="small muted">
                {scaleLog.exerciseId === 'finger-test' ? 'Lecture la plus basse de la balance pendant le test' : 'Lecture de la balance pendant la série'}
                {scaleLog.variant ? ` · ${scaleLog.variant}` : ''}
              </div>
              <div className="stepper">
                <button onClick={() => setScaleNum((scaleLog.assistKg ?? scaleGuess ?? 0) - 1)}>−1</button>
                <button onClick={() => setScaleNum((scaleLog.assistKg ?? scaleGuess ?? 0) - 0.5)}>−½</button>
                <div className="val" style={{ opacity: scaleLog.assistKg == null ? 0.5 : 1 }}>{fmtWeight(scaleLog.assistKg ?? scaleGuess ?? 0)}</div>
                <button onClick={() => setScaleNum((scaleLog.assistKg ?? scaleGuess ?? 0) + 0.5)}>+½</button>
                <button onClick={() => setScaleNum((scaleLog.assistKg ?? scaleGuess ?? 0) + 1)}>+1</button>
              </div>
              {scaleLog.assistKg == null && scaleGuess != null && (
                <button className="btn-primary" style={{ width: '100%' }} onClick={() => setScaleNum(scaleGuess)}>✓ C’est ma lecture</button>
              )}
              <label className="field">
                <span className="small muted">ou tape-la</span>
                <input
                  inputMode="decimal"
                  placeholder="ex. 42"
                  value={scaleEdit?.i === scaleIdx ? scaleEdit.t : scaleLog.assistKg != null ? String(scaleLog.assistKg) : ''}
                  onChange={(e) => {
                    setScaleEdit({ i: scaleIdx, t: e.target.value })
                    setScale(e.target.value)
                  }}
                />
              </label>
              {scaleLog.loadKg != null && <div className="small">= {String(scaleLog.loadKg).replace('.', ',')} kg tirés avec les doigts</div>}
              {scaleLog.assistKg != null && scaleLog.assistKg <= 0.5 && (
                <div className="warn small">
                  Balance à 0 : tu soulèves tout ton poids, ta vraie charge est plus haute. {profile.equipment.includes('weights') ? 'Accroche des disques à ta ceinture pour les séries suivantes et indique leur poids :' : 'Avec du lest à la ceinture, l’app pourrait la mesurer (coche « Lest » dans Réglages).'}
                </div>
              )}
              {scaleLog.assistKg != null && scaleLog.assistKg <= 0.5 && profile.equipment.includes('weights') && <PackControl pack={pack} setPack={setPack} plates={profile.plates} />}
            </div>
          )}
          {nextDesc && (
            <div className="card" style={{ textAlign: 'center' }}>
              <div className="muted small">{nextIsFiller ? 'Pendant ce repos' : 'Ensuite'}</div>
              <div style={{ fontWeight: 700, fontSize: '1.15rem' }}>{nextDesc.title}</div>
              <div>{nextDesc.target}</div>
              {ni >= 0 && aw.plan.steps[ni].kind === 'work' && (
                <>
                  <button className="btn-ghost small" onClick={() => setRestHow((v) => !v)}>{restHow ? 'Masquer' : '? Comment faire'}</button>
                  {restHow && <div style={{ textAlign: 'left' }}><HowToCard exerciseId={(aw.plan.steps[ni] as { exerciseId: string }).exerciseId} /></div>}
                </>
              )}
            </div>
          )}
          {askRir && (
            <div className="card">
              <div className="small muted">Combien de reps tu avais encore en réserve ?</div>
              <div className="chips" style={{ marginTop: 6 }}>
                {[0, 1, 2, 3, 4].map((r) => (
                  <button key={r} className={`chip ${lastLog!.rir === r ? 'on' : ''}`} onClick={() => setRir(r)}>
                    {r === 4 ? '4+' : r}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="row">
            <button className="grow" onClick={() => setRestEnd((e) => (e ?? Date.now()) + 30000)}>+30 s</button>
            <button className="grow" onClick={() => skip()}>Passer le repos</button>
          </div>
        </div>
      ) : (
        <div className="player-main">
          {step.filler && <div className="phase rest">Pendant le repos</div>}
          {step.setNumber === 0 && <div className="phase">Échauffement</div>}
          <div className="player-ex">{d!.title}</div>
          {showHow ? (
            <div className="card">
              {isNew(step.exerciseId, step.setNumber) && <div className="badge" style={{ marginBottom: 6 }}>Nouvel exercice</div>}
              <HowToCard exerciseId={step.exerciseId} />
              <button className="btn-ghost" style={{ width: '100%', marginTop: 8 }} onClick={closeHow}>Masquer</button>
            </div>
          ) : (
            <button className="btn-ghost small" onClick={() => setShowHow(true)}>? Comment faire</button>
          )}
          <div className="muted" style={{ textAlign: 'center' }}>
            {step.setNumber > 0 && `Série ${step.setNumber}/${step.totalSets}`}
            {ex?.perSide && ' · par côté'}
          </div>
          {step.levelLabel && <div className="badge" style={{ alignSelf: 'center' }}>Version : {step.levelLabel}</div>}
          {step.note && <div className="warn" style={{ textAlign: 'center' }}>{step.note}</div>}
          {profile.pentaGrip && FINGER_TIMED.includes(step.exerciseId) && step.setNumber > 0 && (
            <div className="muted small" style={{ textAlign: 'center' }}>Prise : {profile.pentaGrip}</div>
          )}

          {step.mode === 'time' ? (
            <>
              <div className="player-target">
                {step.variant && <b>{step.variant} · </b>}
                {step.repeats && step.repeats > 1 ? `${step.repeats} × ${step.target} s` : `${step.target} s`}
              </div>
              {timed && (
                <>
                  <div className={`phase ${timed.phase === 'hang' ? 'work' : 'rest'}`}>
                    {timed.phase === 'ready' ? 'Prépare-toi' : timed.phase === 'hang' ? 'Tiens !' : 'Relâche'}
                    {(step.repeats ?? 1) > 1 && ` · ${timed.rep}/${step.repeats}`}
                  </div>
                  <div className="big-timer">{fmtClock(pausedLeft ?? (timed.endAt - now) / 1000)}</div>
                </>
              )}
              {ex?.loadable && (
                <label className="field">
                  <span>
                    Balance sous les pieds (kg) – optionnel{step.loadKg != null && `, cible ≈ ${Math.max(0, Math.round((scaleBw - step.loadKg) * 10) / 10)} kg`}
                  </span>
                  <input inputMode="decimal" value={assist} onChange={(e) => setAssist(e.target.value)} placeholder="ex. 42" />
                </label>
              )}
              {ex && FINGER_TIMED.includes(ex.id) && step.setNumber > 0 ? (
                <button onClick={() => advance(workLog(heldNow()))}>J’ai lâché</button>
              ) : (
                <button onClick={() => advance(workLog())}>Valider maintenant</button>
              )}
            </>
          ) : (
            <>
              <div className="player-target">Objectif : {step.target} reps{ex?.perSide ? ' par côté' : ''}{ex?.rir != null && !step.filler ? ` · garder ${ex.rir} en réserve` : ''}</div>
              {ex?.dumbbell && step.loadKg != null && <div className="player-target">Haltère : {fmtDumbbell(step.loadKg, profile.dumbbellBarKg, profile.plates)}</div>}
              {step.loadKg != null && step.exerciseId === 'weighted-pullup' && (
                <div className="stepper">
                  <button onClick={() => changeLoad(-1.25)}>−</button>
                  <div className="val">{fmtKg(step.loadKg) || '0 kg'}</div>
                  <button onClick={() => changeLoad(1.25)}>+</button>
                </div>
              )}
              <div className="muted small" style={{ textAlign: 'center' }}>Reps réalisées</div>
              <div className="stepper">
                <button onClick={() => setReps((r) => Math.max(0, r - 1))}>−</button>
                <div className="val">{reps}</div>
                <button onClick={() => setReps((r) => r + 1)}>+</button>
              </div>
              {!step.filler && isRirSet(step) && (
                <>
                  <div className="muted small" style={{ textAlign: 'center' }}>En réserve (reps que tu aurais encore pu faire)</div>
                  <div className="chips" style={{ justifyContent: 'center' }}>
                    {[0, 1, 2, 3, 4].map((r) => (
                      <button key={r} className={`chip ${pendingRir === r ? 'on' : ''}`} onClick={() => setPendingRir(r)}>
                        {r === 4 ? '4+' : r}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {fillerEnd != null && (
                <div className="big-timer" style={{ fontSize: '3rem' }}>{fmtClock(pausedLeft ?? (fillerEnd - now) / 1000)}</div>
              )}
              <button
                className="btn-primary btn-big"
                onClick={() => {
                  bip(880)
                  setFillerEnd(null)
                  if (step.exerciseId === 'weighted-pullup' && !step.filler && bestPull > -Infinity && pullE1RM(bw, [{ loadKg: step.loadKg, reps, rir: pendingRir ?? 1 }]) > bestPull) {
                    sayRecord('pull', 'Record de force en traction !')
                  }
                  advance(workLog())
                }}
              >
                {fillerEnd != null ? 'Fait ✓' : 'Série faite ✓'}
              </button>
            </>
          )}
          {ex && ex.cues.length > 0 && (
            <ul className="reasons small muted">
              {ex.cues.slice(0, 3).map((c, i) => <li key={i}>{c}</li>)}
            </ul>
          )}
          <button className="btn-ghost" onClick={() => skip(workLog({ skipped: true }))}>Sauter cette série</button>
        </div>
      )}
    </div>
  )
}

function Summary({ aw, profile, onSaved, onBack }: { aw: ActiveWorkout; profile: UserProfile; onSaved: () => void; onBack: () => void }) {
  const bw = aw.bodyweightKg ?? profile.bodyweightKg
  // Penta grip asked once, at the first measured finger session: recalled at every test and max hang.
  const fingerDone = aw.logs.some((l) => !l.skipped && l.setNumber > 0 && FINGER_TIMED.includes(l.exerciseId))
  const [grip, setGrip] = useState('')
  const elapsed = Math.max(1, Math.round((Date.now() - new Date(aw.startedAt).getTime()) / 60000))
  const [duration, setDuration] = useState(Math.min(elapsed, 180))
  const [rpe, setRpe] = useState(aw.plan.focus === 'lightFingers' || aw.plan.focus === 'activeRecovery' ? 3 : 7)
  const [pain, setPain] = useState<PainReport[]>([])
  const [notes, setNotes] = useState('')
  const [fatigue, setFatigue] = useState(3)
  // Feel per exercise (default ok): drives bodyweight progression and levels.
  const doneExercises = [...new Set(aw.logs.filter((l) => !l.skipped && l.setNumber > 0 && !EXERCISE_BY_ID[l.exerciseId]?.warmup).map((l) => l.exerciseId))]
  const [feels, setFeels] = useState<Record<string, Feel>>({})
  const unfinished = aw.idx < aw.plan.steps.length
  const doneSets = aw.logs.filter((l) => !l.skipped && l.setNumber > 0).length
  // Finger test sets still missing their scale reading (typically the last one).
  const missingTest = aw.logs.map((l, i) => ({ l, i })).filter(({ l }) => l.exerciseId === 'finger-test' && l.setNumber > 0 && !l.skipped && l.loadKg == null)
  const [testScale, setTestScale] = useState<Record<number, string>>({})

  // Last main set in reps without reps-in-reserve: asked here (the load only goes up with it).
  const lastRirIdx = (() => {
    for (let i = aw.logs.length - 1; i >= 0; i--) if (isRirSet(aw.logs[i])) return aw.logs[i].rir == null ? i : -1
    return -1
  })()
  const [lastRir, setLastRir] = useState<number | null>(null)
  const finalLogs = () =>
    aw.logs.map((l, i) => {
      const v = testScale[i] != null && testScale[i] !== '' ? Number(testScale[i].replace(',', '.')) : NaN
      const withScale = Number.isNaN(v) ? l : { ...l, assistKg: v, loadKg: Math.round((bw + (l.packKg ?? 0) - v) * 10) / 10 }
      return i === lastRirIdx && lastRir != null ? { ...withScale, rir: lastRir } : withScale
    })
  // "Today's gains", from the data entered in this session only.
  const input = useEngineInput()
  const gains = input ? sessionGains({ ...input, now: new Date() }, finalLogs(), bw) : []

  const save = async () => {
    await saveSessionWithSets(
      {
        date: aw.startedAt,
        type: aw.plan.focus === 'lightFingers' ? 'fingersLight' : 'training',
        focus: aw.plan.focus,
        title: aw.plan.title,
        durationMin: duration,
        rpe,
        fatigueAfter: fatigue,
        pain,
        notes: notes || undefined,
        preClimb: aw.plan.kind === 'preClimb' || undefined,
        bodyweightKg: aw.bodyweightKg,
        deload: aw.plan.deload || undefined,
      },
      // warm-up sets (setNumber 0) are not stored: they would distort progression
      finalLogs()
        .filter((l) => l.setNumber > 0)
        .map((l) => ({ ...l, feel: feels[l.exerciseId] ?? 'ok' })),
    )
    // A scale reading entered: the scale is part of the equipment. Grip remembered.
    const read = aw.logs.some((l) => l.assistKg != null) || Object.values(testScale).some((v) => v !== '')
    const g = grip.trim()
    if ((read && !profile.equipment.includes('scale')) || (g && !profile.pentaGrip)) {
      await saveProfile({
        ...profile,
        equipment: read && !profile.equipment.includes('scale') ? [...profile.equipment, 'scale'] : profile.equipment,
        pentaGrip: profile.pentaGrip ?? (g || undefined),
      })
    }
    saveActive(null)
    onSaved()
  }

  return (
    <div className="stack">
      <h1>Bilan de séance</h1>
      <p className="muted">{aw.plan.title} · {doneSets} séries réalisées{unfinished ? ' (séance terminée avant la fin)' : ''}</p>
      {gains.length > 0 && (
        <div className="card accent">
          <div className="muted small">Gains du jour</div>
          {gains.map((g, i) => <div key={i}><b>{g}</b></div>)}
        </div>
      )}
      {unfinished && <button onClick={onBack}>← Revenir à la séance</button>}
      {lastRirIdx >= 0 && (
        <div className="card">
          <div className="small">Dernière série de {EXERCISE_BY_ID[aw.logs[lastRirIdx].exerciseId]?.name.toLowerCase()} : combien de reps en réserve ?</div>
          <div className="chips" style={{ marginTop: 6 }}>
            {[0, 1, 2, 3, 4].map((r) => (
              <button key={r} className={`chip ${lastRir === r ? 'on' : ''}`} onClick={() => setLastRir(r)}>{r === 4 ? '4+' : r}</button>
            ))}
          </div>
          <div className="muted small">Sans cette info, la charge ne monte pas.</div>
        </div>
      )}
      {missingTest.length > 0 && (
        <div className="card">
          <div className="muted small">Test de force : lecture la plus basse de la balance (kg)</div>
          {missingTest.map(({ l, i }) => (
            <label key={i} className="field" style={{ marginTop: 6 }}>
              <span className="small">Essai {l.setNumber}{l.variant ? ` · ${l.variant}` : ''}</span>
              <input inputMode="decimal" placeholder="ex. 42" value={testScale[i] ?? ''} onChange={(e) => setTestScale((x) => ({ ...x, [i]: e.target.value }))} />
            </label>
          ))}
        </div>
      )}
      {fingerDone && !profile.pentaGrip && (
        <label className="field">
          <span>Ta prise sur le Penta (l’app te la rappellera à chaque séance)</span>
          <input value={grip} onChange={(e) => setGrip(e.target.value)} placeholder="ex. réglette 20 mm, trou du milieu" />
        </label>
      )}
      {doneExercises.length > 0 && (
        <div className="card">
          <div className="muted small" style={{ marginBottom: 6 }}>Comment c’était ? (optionnel, j’adapte la prochaine séance)</div>
          {doneExercises.map((id) => (
            <div key={id} style={{ marginTop: 8 }}>
              <div className="small"><b>{EXERCISE_BY_ID[id]?.name}</b></div>
              <div className="chips">
                {([['easy', 'Trop facile'], ['ok', 'Bien'], ['hard', 'Trop dur']] as [Feel, string][]).map(([f, label]) => (
                  <button key={f} className={`chip ${(feels[id] ?? 'ok') === f ? 'on' : ''}`} onClick={() => setFeels((x) => ({ ...x, [id]: f }))}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      <label className="field">
        <span>Durée (min)</span>
        <input type="number" value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
      </label>
      <div className="field">
        <span className="muted small">Effort global ressenti (RPE 1–10)</span>
        <div className="chips">
          {Array.from({ length: 10 }, (_, i) => i + 1).map((v) => (
            <button key={v} className={`chip ${rpe === v ? 'on' : ''}`} onClick={() => setRpe(v)}>{v}</button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="muted small">Fatigue après (1 = frais, 5 = vidé)</span>
        <div className="chips">
          {[1, 2, 3, 4, 5].map((v) => (
            <button key={v} className={`chip ${fatigue === v ? 'on' : ''}`} onClick={() => setFatigue(v)}>{v}</button>
          ))}
        </div>
      </div>
      <PainPicker value={pain} onChange={setPain} title="Une douleur ? (laisse vide si non)" />
      <label className="field">
        <span>Commentaire</span>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <button className="btn-primary btn-big" onClick={save}>Enregistrer</button>
      <button className="btn-ghost" onClick={() => { if (confirm('Supprimer cette séance sans l’enregistrer ?')) { saveActive(null); onSaved() } }}>
        Ne pas enregistrer
      </button>
    </div>
  )
}
