import { useEffect, useRef, useState } from 'react'
import { EXERCISE_BY_ID } from '../data/exercises'
import { saveSessionWithSets } from '../db/db'
import type { Feel, WorkoutPlan, WorkoutStep } from '../domain/types'
import { keepAwake, vibrate } from '../lib/audio'
import { fmtClock } from '../lib/format'

type Work = Extract<WorkoutStep, { kind: 'work' }>

/** How the pre-climb finger block is run: guided player (voice, beeps) or silent sheet. */
export type PreClimbMode = 'guided' | 'sheet'
const MODE_KEY = 'auto-coach.preclimb-mode'
export function loadPreClimbMode(): PreClimbMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'sheet' ? 'sheet' : 'guided'
  } catch {
    return 'guided'
  }
}
export function savePreClimbMode(m: PreClimbMode) {
  try {
    localStorage.setItem(MODE_KEY, m)
  } catch {
    /* storage unavailable */
  }
}

/** Plain-text steps of the block, read once and remembered (crowded gym, no sound). */
export function sheetLines(plan: WorkoutPlan): string[] {
  const out: string[] = []
  const steps = plan.steps
  const main = steps.filter((s): s is Work => s.kind === 'work' && s.setNumber > 0)
  steps.forEach((s, i) => {
    if (s.kind !== 'work' || s.setNumber !== 0) return
    const rest = steps[i + 1]?.kind === 'rest' ? (steps[i + 1] as { sec: number }).sec : 0
    out.push(`${s.note ?? 'Échauffement'} : ${s.target} s${rest ? `, puis ${fmtRest(rest)} de repos` : ''}.`)
  })
  if (main.length) {
    const firstIdx = steps.indexOf(main[0])
    const rest = steps.slice(firstIdx + 1).find((s) => s.kind === 'rest') as { sec: number } | undefined
    out.push(
      `${main.length} × ${main[0].target} s sur ${main[0].levelLabel ?? 'la réglette indiquée'}, effort 8/10 (tu tiendrais ~3 s de plus)${rest ? `, ${fmtRest(rest.sec)} de repos loin de la planche` : ''}.`,
    )
  }
  return out
}

const fmtRest = (sec: number) => (sec >= 60 && sec % 60 === 0 ? `${sec / 60} min` : `${sec} s`)

/**
 * Silent pre-climb finger block: the steps on one card, an optional vibrating rest timer, then a
 * 10-second log (edge, hangs done, feel) so that the next edge size is adjusted.
 */
export function PreClimbSheet({ plan, startedAt, bodyweightKg, onDone }: { plan: WorkoutPlan; startedAt: string; bodyweightKg: number; onDone: () => void }) {
  const ex = EXERCISE_BY_ID['gym-hang']
  const main = plan.steps.filter((s): s is Work => s.kind === 'work' && s.setNumber > 0)
  const rests = [...new Set(plan.steps.filter((s) => s.kind === 'rest').map((s) => (s as { sec: number }).sec))].sort((a, b) => a - b)
  const [level, setLevel] = useState(main[0]?.level ?? ex?.startLevel ?? 2)
  const [done, setDone] = useState(main.length)
  const [feel, setFeel] = useState<Feel>('ok')
  const [restEnd, setRestEnd] = useState<number | null>(null)
  const [now, setNow] = useState(Date.now())
  const fired = useRef(false)

  useEffect(() => {
    if (restEnd == null) return
    void keepAwake(true)
    fired.current = false
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [restEnd])
  useEffect(() => {
    if (restEnd != null && now >= restEnd && !fired.current) {
      fired.current = true
      vibrate([300, 150, 300, 150, 300])
      setRestEnd(null)
    }
  }, [now, restEnd])

  const save = async () => {
    if (done > 0) {
      await saveSessionWithSets(
        {
          date: startedAt,
          type: 'training',
          focus: 'maxStrength',
          title: plan.title,
          durationMin: Math.max(1, Math.round((Date.now() - new Date(startedAt).getTime()) / 60000)),
          rpe: feel === 'hard' ? 8 : feel === 'easy' ? 6 : 7,
          pain: [],
          preClimb: true,
          bodyweightKg,
        },
        Array.from({ length: done }, (_, i) => ({
          exerciseId: 'gym-hang',
          setNumber: i + 1,
          durationSec: main[0]?.target ?? 10,
          level,
          feel,
          plannedSets: main.length,
        })),
      )
    }
    onDone()
  }

  const left = restEnd != null ? Math.max(0, Math.ceil((restEnd - now) / 1000)) : 0
  return (
    <div className="stack">
      <div className="card">
        <b>Les étapes (mémorise-les)</b>
        <ol className="small" style={{ marginTop: 6 }}>
          {sheetLines(plan).map((l, i) => <li key={i} style={{ marginBottom: 4 }}>{l}</li>)}
        </ol>
        <p className="muted small">Mise en charge douce, pieds au sol entre les suspensions. Douleur à un doigt : arrête.</p>
      </div>
      <div className="card">
        <b>Minuteur de repos silencieux</b>
        <p className="muted small">Le téléphone vibre à la fin. Garde l’écran allumé.</p>
        {restEnd != null ? (
          <>
            <div style={{ fontSize: 40, textAlign: 'center' }}>{fmtClock(left)}</div>
            <button style={{ width: '100%' }} onClick={() => setRestEnd(null)}>Arrêter</button>
          </>
        ) : (
          <div className="chips">
            {rests.map((s) => (
              <button key={s} className="chip" onClick={() => { setNow(Date.now()); setRestEnd(Date.now() + s * 1000) }}>Repos {fmtRest(s)}</button>
            ))}
          </div>
        )}
      </div>
      <div className="card">
        <b>Une fois fini</b>
        <div className="muted small" style={{ marginTop: 6 }}>Réglette utilisée</div>
        <div className="chips">
          {(ex?.levels ?? []).map((l, i) => (
            <button key={l} className={`chip ${level === i ? 'on' : ''}`} onClick={() => setLevel(i)}>{l.replace('Réglette ', '')}</button>
          ))}
        </div>
        <div className="muted small" style={{ marginTop: 6 }}>Suspensions faites</div>
        <div className="chips">
          {Array.from({ length: main.length + 1 }, (_, n) => (
            <button key={n} className={`chip ${done === n ? 'on' : ''}`} onClick={() => setDone(n)}>{n}</button>
          ))}
        </div>
        <div className="muted small" style={{ marginTop: 6 }}>C’était</div>
        <div className="chips">
          {(['easy', 'ok', 'hard'] as Feel[]).map((f) => (
            <button key={f} className={`chip ${feel === f ? 'on' : ''}`} onClick={() => setFeel(f)}>{{ easy: 'Facile', ok: 'OK', hard: 'Dur' }[f]}</button>
          ))}
        </div>
        <p className="muted small">Facile : réglette plus petite la prochaine fois. Dur : plus grosse.</p>
        <button className="btn-primary btn-big" style={{ width: '100%', marginTop: 8 }} onClick={() => void save()}>
          {done > 0 ? 'C’est fait, aller aux blocs' : 'Pas fait, aller aux blocs'}
        </button>
      </div>
    </div>
  )
}
