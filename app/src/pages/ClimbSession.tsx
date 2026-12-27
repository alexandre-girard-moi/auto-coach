import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { db } from '../db/db'
import { scaleById, type GradeLevel } from '../data/grades'
import type { BoulderOrigin, ClimbPlanType, PainReport, UserProfile } from '../domain/types'
import { chooseClimbType, climbGuide, defaultOrigin, ORIGIN_LABEL, originAdvice, restAfter, openProjects, PLAN_LABEL, PLAN_TO_SESSION_TYPE, summarizeBlocs } from '../engine/climbing'
import { deloadStatus } from '../engine/periodization'
import { dayKey } from '../engine/context'
import { computeRecovery } from '../engine/recovery'
import { useEngineInput } from '../hooks/useEngine'
import { applyAttempt, applyNewBloc, loadClimb, saveClimb, startClimb, type ActiveClimb } from '../lib/activeClimb'
import { askNotifPermission, drainLockEvents, onLockEvent, postLockState } from '../lib/lockscreen'
import { loadActive, saveActive, startWorkout } from '../lib/activeWorkout'
import { preClimbOption, preClimbPlanned } from '../engine/recommend'
import { loadPreClimbMode, PreClimbSheet, savePreClimbMode, type PreClimbMode } from '../components/PreClimbSheet'
import type { WorkoutPlan } from '../domain/types'
import { beep, keepAwake, onVisible, speak, unlockAudio, vibrate } from '../lib/audio'
import { fmtClock } from '../lib/format'
import { ChipPicker, PainPicker, range } from '../components/Form'
import { PainQuick } from '../components/PainQuick'
import { STRUCTURE_SHORT } from '../domain/structures'

/** Coloured chip for a level (colour circuits) or a plain chip (Font grades). */
export function LevelChip({ level, on, onClick, big }: { level: GradeLevel; on?: boolean; onClick?: () => void; big?: boolean }) {
  const light = ['#f4f4f4', '#f2d200'].includes(level.color)
  return (
    <button
      className={`chip ${on ? 'on' : ''}`}
      onClick={onClick}
      style={{
        background: level.color,
        color: light ? '#222' : '#fff',
        border: on ? '3px solid var(--accent, #e07a3f)' : '1px solid #ccc',
        fontWeight: 700,
        padding: big ? '12px 16px' : undefined,
      }}
    >
      {level.label}
    </button>
  )
}

export default function ClimbSession() {
  const input = useEngineInput()
  const [climb, setClimb] = useState<ActiveClimb | null>(() => loadClimb())
  const update = useCallback((fn: (c: ActiveClimb) => ActiveClimb | null) => {
    setClimb((c) => {
      if (!c) return c
      const n = fn(c)
      saveClimb(n)
      return n
    })
  }, [])

  if (!input) return null
  if (!climb) {
    return (
      <ClimbStart
        onStart={(t) => {
          unlockAudio()
          askNotifPermission()
          // Speaking inside the tap unlocks speech synthesis on iOS.
          if (input.profile.voice) speak('C’est parti, commence par l’échauffement', { priority: true })
          setClimb(startClimb(t, input.profile.gradeScale, deloadStatus({ ...input, now: new Date() }).active))
        }}
      />
    )
  }
  return <ClimbPlayer climb={climb} update={update} profile={input.profile} />
}

function ClimbStart({ onStart }: { onStart: (t: ClimbPlanType) => void }) {
  const input = useEngineInput()
  const nav = useNavigate()
  const rec = useMemo(() => (input ? chooseClimbType({ ...input, now: new Date() }, computeRecovery({ ...input, now: new Date() })) : undefined), [input])
  const [type, setType] = useState<ClimbPlanType | undefined>()
  if (!input || !rec) return null
  const t = type ?? rec.type
  const g = climbGuide(t, { ...input, now: new Date() })
  return (
    <div className="stack">
      <h1>Séance de bloc</h1>
      <div className="card">
        <div className="badge">{t === rec.type ? 'Recommandé' : 'Ton choix'}</div>
        <h2 style={{ marginBottom: 4 }}>{g.title}</h2>
        {t === rec.type && rec.reasons.map((r, i) => <p key={i} className="small">{r}</p>)}
        <div className="chips" style={{ margin: '6px 0' }}>
          {g.targetLevels.map((l) => <LevelChip key={l.id} level={l} />)}
        </div>
        {g.cautions?.map((c, i) => <div key={i} className="warn small" style={{ marginBottom: 6 }}>{c}</div>)}
        <p className="small"><b>Échauffement :</b> {g.warmup.join(' ')}</p>
        <p className="small"><b>Séance :</b> {g.main.join(' ')}</p>
      </div>
      <button className="btn-primary btn-big" onClick={() => onStart(t)}>C’est parti</button>
      <ChipPicker label="Changer de type" options={['limit', 'mixed', 'volume', 'technique'] as ClimbPlanType[]} value={t} onChange={setType} render={(x) => PLAN_LABEL[x]} />
      <button className="btn-ghost" onClick={() => nav('/log/climb')}>Enregistrer une séance sans guidage</button>
    </div>
  )
}

function ClimbPlayer({ climb, update, profile }: { climb: ActiveClimb; update: (fn: (c: ActiveClimb) => ActiveClimb | null) => void; profile: UserProfile }) {
  const input = useEngineInput()
  const nav = useNavigate()
  const [now, setNow] = useState(Date.now())
  const [label, setLabel] = useState('')
  const lastBeep = useRef(0)
  const scale = scaleById(climb.scale)
  const guide = useMemo(() => (input ? climbGuide(climb.type, { ...input, now: new Date(climb.startedAt) }) : undefined), [input, climb.type, climb.startedAt])
  const projects = useMemo(() => (input ? openProjects({ ...input, now: new Date() }) : []), [input])
  const say = useCallback((t: string, priority = false) => profile.voice && speak(t, { priority }), [profile.voice])
  const [wakeFail, setWakeFail] = useState(false)
  const [painOpen, setPainOpen] = useState(false)
  const [painMsg, setPainMsg] = useState<string | null>(null)
  // Pre-climb finger block offered at the end of the warm-up (limit sessions only).
  const [offer, setOffer] = useState<WorkoutPlan | null>(null)
  // Lock-screen notification: shown while the page is hidden, buttons queued by the service worker.
  const [hidden, setHidden] = useState(() => typeof document !== 'undefined' && document.visibilityState === 'hidden')
  const lockCtx = useRef<{ restFor: (level: string, flash: boolean) => number; originFor: (level: string) => BoulderOrigin; targets: { id: string; label: string }[] }>({
    restFor: () => 180,
    originFor: () => 'new',
    targets: [],
  })
  const alertNext = useRef<number | undefined>(undefined)
  useEffect(() => {
    const h = () => setHidden(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', h)
    return () => document.removeEventListener('visibilitychange', h)
  }, [])
  useEffect(() => {
    const drain = () =>
      void drainLockEvents().then((evs) => {
        if (!evs.length) return
        const { restFor, originFor } = lockCtx.current
        update((c) =>
          evs.reduce((acc, ev) => (ev.kind === 'attempt' ? applyAttempt(acc, ev.sent, ev.at, restFor) : applyNewBloc(acc, ev.level, undefined, originFor(ev.level))), c),
        )
      })
    drain()
    const offMsg = onLockEvent(drain)
    const offVis = onVisible(drain)
    return () => {
      offMsg()
      offVis()
    }
  }, [update])
  useEffect(() => {
    if (!hidden || climb.phase !== 'main') {
      postLockState(null)
      return
    }
    const cur = climb.current != null ? climb.blocs[climb.current] : undefined
    const lvl = cur ? scale.levels.find((l) => l.id === cur.level) : undefined
    const { restFor, targets } = lockCtx.current
    postLockState({
      bloc: cur ? { levelLabel: lvl?.label ?? cur.level, label: cur.label, attempts: cur.attempts, restSec: restFor(cur.level, false), restFlash: restFor(cur.level, true) } : null,
      restEnd: climb.restEnd,
      targets: targets.map((l) => ({ ...l, restSec: restFor(l.id, false), restFlash: restFor(l.id, true) })),
      alertFor: alertNext.current,
    })
    alertNext.current = undefined
  }, [hidden, climb, scale])
  useEffect(() => () => postLockState(null), [])

  // Screen wake lock for the whole session, re-acquired when coming back to the app.
  useEffect(() => {
    void keepAwake(true).then((ok) => setWakeFail(!ok))
    return () => void keepAwake(false)
  }, [])
  const sayWhere = useRef<() => void>(() => {})
  sayWhere.current = () => {
    if (climb.restEnd != null) {
      const left = Math.max(0, Math.round((climb.restEnd - Date.now()) / 1000))
      if (left > 0) say(`Repos, encore ${left} secondes`, true)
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
  const bip = useCallback((f = 880, ms = 160) => profile.sounds && beep(f, ms), [profile.sounds])

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(t)
  }, [])

  // Rest countdown: beeps on the last 3 s, then voice + vibration.
  useEffect(() => {
    if (climb.restEnd == null) return
    const left = Math.ceil((climb.restEnd - now) / 1000)
    if (left <= 3 && left > 0 && lastBeep.current !== left) {
      lastBeep.current = left
      bip(660, 120)
    }
    if (left <= 0) {
      lastBeep.current = 0
      bip(1046, 400)
      vibrate([200, 100, 200])
      alertNext.current = climb.restEnd
      say(climb.current != null ? 'C’est reparti, nouvel essai' : 'Repos terminé, choisis ton prochain bloc', true)
      update((c) => ({ ...c, restEnd: null }))
    }
  }, [now, climb.restEnd, climb.current, bip, say, update])

  // Mixed session: announce the switch to the volume part once.
  const switched = useRef(false)
  useEffect(() => {
    if (guide?.switchAfterMin == null || !climb.mainStartedAt || climb.phase !== 'main' || switched.current) return
    if ((now - new Date(climb.mainStartedAt).getTime()) / 60000 >= guide.switchAfterMin) {
      switched.current = true
      say(`${guide.switchAfterMin} minutes de blocs durs : passe au volume, blocs plus faciles, repos 1 minute 30`, true)
    }
  }, [now, guide, climb.mainStartedAt, climb.phase, say])

  if (!guide || !input) return null
  const elapsed = (now - new Date(climb.startedAt).getTime()) / 1000
  const mainElapsedMin = climb.mainStartedAt ? (now - new Date(climb.mainStartedAt).getTime()) / 60000 : 0
  const cur = climb.current != null ? climb.blocs[climb.current] : undefined
  const curLevel = cur ? scale.levels.find((l) => l.id === cur.level) : undefined
  const done = guide.targetBoulders ? climb.blocs.length >= guide.targetBoulders : false
  const timeUp = mainElapsedMin >= guide.mainMin
  // Mixed session: limit part first, then volume (shorter rests, easier targets).
  const volumePart = guide.switchAfterMin != null && guide.second != null && mainElapsedMin >= guide.switchAfterMin
  const hardPart = climb.type === 'limit' || (climb.type === 'mixed' && !volumePart)
  const restSec = volumePart ? guide.second!.restSec : guide.restSec
  const attemptsPerBoulder = volumePart ? guide.second!.attemptsPerBoulder : guide.attemptsPerBoulder
  const targetLevels = volumePart ? guide.second!.targetLevels : guide.targetLevels
  // Longer rest only on the hardest level of a volume session (near max). Mixed volume part and
  // technique keep their short rests.
  const topIdx = climb.type === 'volume' ? Math.max(...targetLevels.map((l) => scale.levels.indexOf(l))) : Infinity
  const restFor = (level: string, flash: boolean) => restAfter(restSec, hardPart, scale.levels.findIndex((l) => l.id === level), topIdx, flash)
  // Advised kind of boulder (new / already tried / already sent) for a level: preselected, changeable.
  const originFor = (level: string) => defaultOrigin(climb.type, hardPart, scale.levels.findIndex((l) => l.id === level), topIdx)
  lockCtx.current = { restFor, originFor, targets: targetLevels.map((l) => ({ id: l.id, label: l.label })) }

  const startRest = (sec: number) => {
    say(`Repos ${sec >= 120 ? `${Math.round(sec / 60)} minutes` : `${sec} secondes`}`)
    return Date.now() + sec * 1000
  }
  const newBloc = (level: string, lab?: string, origin?: BoulderOrigin) => {
    update((c) => applyNewBloc(c, level, lab, origin ?? originFor(level)))
    setLabel('')
  }
  const attempt = (sent: boolean) => {
    if (climb.current == null) return
    const flash = sent && climb.blocs[climb.current].attempts === 0
    if (sent) say('Bravo !')
    startRest(restFor(climb.blocs[climb.current].level, flash))
    const at = Date.now()
    update((c) => applyAttempt(c, sent, at, restFor))
  }

  const top = (
    <>
    <div className="player-top">
      <span className="muted small">{guide.title}</span>
      <span className="muted small">{fmtClock(elapsed)}</span>
      {climb.phase !== 'summary' && (
        <button className="btn-ghost" onClick={() => update((c) => ({ ...c, phase: 'summary', restEnd: null }))}>Terminer</button>
      )}
      {wakeFail && <div className="warn small" style={{ width: '100%', textAlign: 'center' }}>Garde l’écran allumé : la mise en veille automatique n’a pas pu être bloquée.</div>}
      {climb.phase !== 'summary' && !painOpen && (
        <button className="btn-ghost small" onClick={() => setPainOpen(true)}>J’ai mal</button>
      )}
    </div>
    {climb.phase !== 'summary' && painOpen && (
      <PainQuick
        onCancel={() => setPainOpen(false)}
        onDone={(pain) => {
          setPainOpen(false)
          const msg = `Douleur notée (${pain.map((p) => STRUCTURE_SHORT[p.structure].toLowerCase()).join(', ')}). Arrête les blocs : passe au retour au calme.`
          setPainMsg(msg)
          say(msg, true)
          update((c) => ({ ...c, restEnd: null }))
        }}
      />
    )}
    {painMsg && climb.phase !== 'summary' && (
      <div className="warn small">
        {painMsg}
        {climb.phase !== 'cooldown' && (
          <button className="btn-primary" style={{ marginTop: 6, width: '100%' }} onClick={() => { setPainMsg(null); update((c) => ({ ...c, phase: 'cooldown', restEnd: null, current: null })) }}>
            Aller au retour au calme
          </button>
        )}
      </div>
    )}
    </>
  )

  if (climb.phase === 'warmup') {
    return (
      <div className="player">
        {top}
        <div className="player-main">
          <div className="phase">Échauffement</div>
          <ol className="card">{guide.warmup.map((w, i) => <li key={i} style={{ marginBottom: 6 }}>{w}</li>)}</ol>
          <p className="muted small">L’échauffement prépare les tendons à la charge (les poulies se tendent progressivement) : ne le saute pas.</p>
          {offer ? (
            <div className="card accent">
              <b>{preClimbPlanned({ ...input, now: new Date() }) ? 'Prévu' : 'Option'} : 3 suspensions max maintenant (~{offer.estimatedMin} min)</b>
              <p className="small">
                {preClimbPlanned({ ...input, now: new Date() })
                  ? 'Ta force doigts de la semaine n’est pas faite : c’est le moment, doigts frais et échauffés, avant les essais durs.'
                  : 'Tes doigts sont frais et tu es échauffé : c’est le meilleur moment pour la force doigts, avant les essais durs.'}
                {' '}{offer.notes.filter((n) => !n.startsWith('À faire après')).join(' ')}
              </p>
              <p className="small muted">Ensuite tu reviens ici automatiquement : 10–15 min de transition sur blocs faciles, puis tes blocs max.</p>
              {(['guided', 'sheet'] as PreClimbMode[])
                .sort((a, b) => (a === loadPreClimbMode() ? -1 : b === loadPreClimbMode() ? 1 : 0))
                .map((m, i) => (
                  <button
                    key={m}
                    className={i === 0 ? 'btn-primary btn-big' : ''}
                    style={{ width: '100%', marginTop: i ? 6 : 0 }}
                    onClick={() => {
                      unlockAudio()
                      savePreClimbMode(m)
                      const at = new Date().toISOString()
                      if (m === 'sheet') {
                        update((c) => ({ ...c, phase: 'sheet', sheet: offer, hangsStartedAt: at, restEnd: null }))
                        setOffer(null)
                        return
                      }
                      startWorkout(offer)
                      update((c) => ({ ...c, phase: 'hangs', hangsStartedAt: at, restEnd: null }))
                      nav('/workout')
                    }}
                  >
                    {m === 'guided' ? 'Guidé (voix et bips)' : 'Fiche silencieuse (salle pleine)'}
                  </button>
                ))}
              <button style={{ width: '100%', marginTop: 6 }} onClick={() => { setOffer(null); update((c) => ({ ...c, phase: 'main', mainStartedAt: new Date().toISOString() })) }}>
                Pas aujourd’hui
              </button>
            </div>
          ) : (
            <button
              className="btn-primary btn-big"
              onClick={() => {
                unlockAudio()
                // Never offered when another workout is already running (it would be replaced).
                const opt = climb.type === 'limit' && !loadActive() ? preClimbOption({ ...input, now: new Date() }) : undefined
                if (opt) {
                  setOffer(opt)
                  say('Échauffement fini. Tu fais tes 3 suspensions maintenant ?', true)
                } else update((c) => ({ ...c, phase: 'main', mainStartedAt: new Date().toISOString() }))
              }}
            >
              Échauffement fini
            </button>
          )}
          <button className="btn-ghost" onClick={() => { saveClimb(null); nav('/') }}>Abandonner</button>
        </div>
      </div>
    )
  }

  if (climb.phase === 'sheet' && climb.sheet) {
    return (
      <div className="player">
        {top}
        <div className="player-main" style={{ textAlign: 'left' }}>
          <div className="phase">Suspensions avant de grimper · fiche</div>
          <PreClimbSheet
            plan={climb.sheet}
            startedAt={climb.hangsStartedAt ?? climb.startedAt}
            bodyweightKg={profile.bodyweightKg}
            onDone={() =>
              update((c) => ({
                ...c,
                phase: 'main',
                sheet: undefined,
                mainStartedAt: new Date().toISOString(),
                hangsMin: c.hangsStartedAt ? Math.round((Date.now() - new Date(c.hangsStartedAt).getTime()) / 60000) : undefined,
              }))
            }
          />
        </div>
      </div>
    )
  }

  if (climb.phase === 'hangs') {
    const hanging = loadActive()
    return (
      <div className="player">
        {top}
        <div className="player-main">
          <div className="phase">Suspensions avant de grimper</div>
          {hanging ? (
            <>
              <p className="small">Ta séance de suspensions est en cours. Une fois finie, tu reviens ici pour tes blocs.</p>
              <button className="btn-primary btn-big" onClick={() => nav('/workout')}>Reprendre les suspensions</button>
            </>
          ) : (
            <p className="small">Suspensions terminées.</p>
          )}
          <button
            className={hanging ? 'btn-ghost' : 'btn-primary btn-big'}
            onClick={() => {
              // Dropping the hangs discards the unsaved finger workout, so it cannot resurface later.
              if (hanging) saveActive(null)
              update((c) => ({ ...c, phase: 'main', mainStartedAt: new Date().toISOString(), hangsMin: c.hangsStartedAt ? Math.round((Date.now() - new Date(c.hangsStartedAt).getTime()) / 60000) : undefined }))
            }}
          >
            {hanging ? 'Laisser tomber les suspensions, aller aux blocs' : 'Aller aux blocs'}
          </button>
        </div>
      </div>
    )
  }

  if (climb.phase === 'cooldown') {
    return (
      <div className="player">
        {top}
        <div className="player-main">
          <div className="phase rest">Retour au calme</div>
          <ul className="card">{guide.cooldown.map((w, i) => <li key={i}>{w}</li>)}</ul>
          <button className="btn-primary btn-big" onClick={() => update((c) => ({ ...c, phase: 'summary' }))}>Séance finie</button>
        </div>
      </div>
    )
  }

  if (climb.phase === 'summary') return <ClimbSummary climb={climb} onBack={() => update((c) => ({ ...c, phase: 'main' }))} />

  // ---- main block ----
  const resting = climb.restEnd != null
  // "J'ai mal" pressed during the pre-climb hangs (recorded by the workout player).
  const hangPain = climb.hangsStartedAt
    ? input.wellness
        .filter((w) => w.date >= climb.hangsStartedAt! && (!climb.mainStartedAt || w.date <= climb.mainStartedAt))
        .flatMap((w) => w.pain)
        // Same threshold as the player: 1–2/10 lets light work go on, 3+/10 or a red flag stops it.
        .filter((p) => p.level >= 3 || (p.redFlags?.length ?? 0) > 0)
    : []
  return (
    <div className="player">
      {top}
      <div className="player-main">
        {hangPain.length > 0 && !painMsg && (
          <div className="warn small">
            Douleur notée pendant les suspensions ({[...new Set(hangPain.map((p) => STRUCTURE_SHORT[p.structure].toLowerCase()))].join(', ')}). Pas de blocs durs aujourd’hui : passe au retour au calme.
            <button className="btn-primary" style={{ marginTop: 6, width: '100%' }} onClick={() => update((c) => ({ ...c, phase: 'cooldown', restEnd: null, current: null }))}>
              Aller au retour au calme
            </button>
          </div>
        )}
        {volumePart && !timeUp && <div className="info">Partie volume : blocs plus faciles, repos 1 min 30.</div>}
        {(timeUp || done) && (
          <div className="info">
            {climb.type === 'limit' || climb.type === 'mixed' ? `${Math.round(mainElapsedMin)} min de blocs durs : un dernier essai puis retour au calme.` : 'Objectif atteint : passe au retour au calme quand tu veux.'}
          </div>
        )}
        {resting && (
          <>
            <div className="phase rest">Repos</div>
            <div className="big-timer">{fmtClock((climb.restEnd! - now) / 1000)}</div>
            <div className="row">
              <button className="grow" onClick={() => update((c) => ({ ...c, restEnd: (c.restEnd ?? Date.now()) + 30000 }))}>+30 s</button>
              <button className="grow" onClick={() => update((c) => ({ ...c, restEnd: null }))}>Prêt</button>
            </div>
            <p className="muted small">{guide.restTip}</p>
          </>
        )}

        {cur && curLevel ? (
          <div className="card" style={{ textAlign: 'center' }}>
            <div className="muted small">Bloc en cours</div>
            <div style={{ margin: '6px 0' }}><LevelChip level={curLevel} big />{cur.label && <b style={{ marginLeft: 8 }}>{cur.label}</b>}</div>
            <div>{cur.attempts} essai{cur.attempts > 1 ? 's' : ''}</div>
            <div className="chips" style={{ justifyContent: 'center', marginTop: 4 }}>
              {(['new', 'project', 'repeat'] as BoulderOrigin[]).map((o) => (
                <button
                  key={o}
                  className={`chip small ${(cur.origin ?? 'new') === o ? 'on' : ''}`}
                  onClick={() => update((c) => ({ ...c, blocs: c.blocs.map((b, i) => (i === c.current ? { ...b, origin: o } : b)) }))}
                >
                  {ORIGIN_LABEL[o]}
                </button>
              ))}
            </div>
            {cur.attempts >= attemptsPerBoulder && (
              <div className="warn small" style={{ marginTop: 6 }}>
                {cur.attempts} essais sans réussite : change de bloc{hardPart ? (cur.label ? ' (il reste dans tes projets)' : ' (donne-lui un nom pour le garder en projet)') : ''}.
              </div>
            )}
            <div className="row" style={{ marginTop: 10 }}>
              <button className="grow btn-big" onClick={() => attempt(false)}>Raté</button>
              <button className="grow btn-primary btn-big" onClick={() => attempt(true)}>Réussi !</button>
            </div>
            {hardPart && !cur.label && (
              <input
                style={{ marginTop: 8, width: '100%' }}
                placeholder="Nom / repère pour le garder en projet (optionnel)"
                onBlur={(e) => e.target.value && update((c) => ({ ...c, blocs: c.blocs.map((b, i) => (i === c.current ? { ...b, label: e.target.value } : b)) }))}
              />
            )}
            <button className="btn-ghost small" style={{ marginTop: 6 }} onClick={() => update((c) => ({ ...c, current: null }))}>Changer de bloc</button>
          </div>
        ) : (
          <div className="card">
            <div className="small"><b>Prochain bloc :</b> touche sa couleur{hardPart ? ' (cibles en premier)' : ''}</div>
            <div className="muted small">{originAdvice(climb.type, hardPart, targetLevels, scale.id === 'font')}</div>
            <div className="chips" style={{ marginTop: 6 }}>
              {targetLevels.map((l) => <LevelChip key={l.id} level={l} big onClick={() => newBloc(l.id, label)} />)}
            </div>
            <details style={{ marginTop: 6 }}>
              <summary className="small muted">Autre niveau</summary>
              <div className="chips">
                {scale.levels.filter((l) => !targetLevels.includes(l)).map((l) => <LevelChip key={l.id} level={l} onClick={() => newBloc(l.id, label)} />)}
              </div>
            </details>
            {hardPart && (
              <input style={{ marginTop: 8, width: '100%' }} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Nom / repère (optionnel, pour le suivre en projet)" />
            )}
            {projects.length > 0 && (
              <>
                <div className="small" style={{ marginTop: 8 }}><b>Tes projets</b></div>
                <div className="chips">
                  {projects.slice(0, 6).map((p) => (
                    <button key={p.label + p.level} className="chip" onClick={() => newBloc(p.level, p.label, 'project')}>
                      {p.label} · {scale.levels.find((l) => l.id === p.level)?.label} · {p.attempts} essais
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {guide.cautions?.map((c, i) => <div key={i} className="warn small">{c}</div>)}
        {guide.styleOfDay && <div className="muted small">Style du jour : <b>{guide.styleOfDay}</b></div>}
        <details>
          <summary className="small muted">Consignes de la séance</summary>
          <ul className="small">{guide.main.map((m, i) => <li key={i}>{m}</li>)}</ul>
        </details>
        <div className="muted small">
          {climb.blocs.length} bloc{climb.blocs.length > 1 ? 's' : ''} · {climb.blocs.filter((b) => b.sent).length} réussi{climb.blocs.filter((b) => b.sent).length > 1 ? 's' : ''} · {climb.blocs.reduce((t, b) => t + b.attempts, 0)} essais
        </div>
        <button onClick={() => update((c) => ({ ...c, phase: 'cooldown', restEnd: null, current: null }))}>Fin des blocs → retour au calme</button>
      </div>
    </div>
  )
}

function ClimbSummary({ climb, onBack }: { climb: ActiveClimb; onBack: () => void }) {
  const nav = useNavigate()
  const scale = scaleById(climb.scale)
  const stats = summarizeBlocs(climb.blocs, climb.scale)
  // The pre-climb hangs are saved as their own session: not counted twice in the climbing time.
  const elapsed = Math.max(1, Math.round((Date.now() - new Date(climb.startedAt).getTime()) / 60000) - (climb.hangsMin ?? 0))
  const [duration, setDuration] = useState(Math.min(elapsed, 240))
  const [rpe, setRpe] = useState(climb.type === 'limit' || climb.type === 'mixed' ? 8 : climb.type === 'volume' ? 6 : 4)
  const [fingerFeel, setFingerFeel] = useState(2)
  const [forearm, setForearm] = useState(climb.type === 'technique' ? 2 : 3)
  const [pain, setPain] = useState<PainReport[]>([])
  const [notes, setNotes] = useState('')
  const lbl = (id?: string) => scale.levels.find((l) => l.id === id)?.label ?? '–'

  const save = async () => {
    await db.sessions.add({
      // After pre-climb hangs, date the climb after them (the engine reads the hangs as preceding it).
      date: climb.hangsStartedAt && climb.mainStartedAt ? climb.mainStartedAt : climb.startedAt,
      type: 'climbing',
      focus: 'climbing',
      title: PLAN_LABEL[climb.type],
      durationMin: duration,
      rpe,
      fatigueAfter: Math.min(5, Math.max(1, Math.round(rpe / 2))),
      pain,
      notes: notes || undefined,
      deload: climb.deload || undefined,
      climbing: {
        sessionType: PLAN_TO_SESSION_TYPE[climb.type],
        plan: climb.type,
        scale: climb.scale,
        blocs: climb.blocs,
        gradeMax: stats.hardestSent ?? stats.hardestTried,
        attempts: stats.attempts,
        sends: stats.sends,
        fingerFeel,
        forearmFatigue: forearm,
        warmupIncluded: true,
      },
    })
    await db.planned.where('date').equals(dayKey(climb.startedAt)).delete()
    saveClimb(null)
    nav('/')
  }

  return (
    <div className="stack">
      <h1>Bilan de la séance</h1>
      <div className="card">
        <b>{PLAN_LABEL[climb.type]}</b> · {stats.sends} bloc{stats.sends > 1 ? 's' : ''} réussi{stats.sends > 1 ? 's' : ''} sur {climb.blocs.length} · {stats.attempts} essais
        <div className="small">Plus dur réussi : {lbl(stats.hardestSent)}</div>
        {stats.sends > 0 && (
          <div className="small">
            Réussis : {stats.newSends} nouveau{stats.newSends > 1 ? 'x' : ''} · {stats.projectSends} projet{stats.projectSends > 1 ? 's' : ''} · {stats.repeats} déjà réussi{stats.repeats > 1 ? 's' : ''} avant
          </div>
        )}
      </div>
      <button onClick={onBack}>← Revenir aux blocs</button>
      <label className="field">
        <span>Durée (min)</span>
        <input type="number" value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
      </label>
      <ChipPicker label="Intensité ressentie (RPE)" options={range(1, 10)} value={rpe} onChange={setRpe} />
      <ChipPicker
        label="Doigts (1 = top, 5 = douloureux)"
        options={range(1, 5)}
        value={fingerFeel}
        onChange={(v) => {
          setFingerFeel(v)
          // "Painful" fingers: open the pain report on the fingers.
          if (v === 5 && !pain.some((p) => p.structure === 'fingers')) setPain([...pain, { structure: 'fingers', level: 3 }])
        }}
      />
      <ChipPicker label="Avant-bras (1 = frais, 5 = cramés)" options={range(1, 5)} value={forearm} onChange={setForearm} />
      <PainPicker value={pain} onChange={setPain} />
      <label className="field">
        <span>Commentaire</span>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      <button className="btn-primary btn-big" onClick={save}>Enregistrer</button>
    </div>
  )
}
