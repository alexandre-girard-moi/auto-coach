import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { db, saveProfile } from '../db/db'
import { EXERCISE_BY_ID } from '../data/exercises'
import { STRUCTURES, STATUS_LABEL, STRUCTURE_SHORT } from '../domain/structures'
import type { Focus, RecoveryState } from '../domain/types'
import { dayKey } from '../engine/context'
import { FOCUS_LABEL } from '../engine/generator'
import { focusAvailability, preClimbPlanned, recommend, weekProgress, withClimbDays } from '../engine/recommend'
import { useEngineInput } from '../hooks/useEngine'
import { loadActive, startWorkout } from '../lib/activeWorkout'
import { loadClimb } from '../lib/activeClimb'
import { levelDownSuggestion, levelUpSuggestion, LEVEL_UP_SENDS, PLAN_LABEL } from '../engine/climbing'
import { fmtDate } from '../lib/format'
import { MedicalAlert } from '../components/Form'
import { WeightCard } from '../components/WeightCard'
import { ONGOING_PAIN_DAYS } from '../engine/pain'
import type { PainCheckAnswer } from '../domain/types'

const NO_CLIMB_KEY = 'auto-coach.no-climb'
/** Level change proposal dismissed ("pas encore"): level id + date, asked again 14 days later. */
const LEVEL_DISMISS_KEY = 'auto-coach.level-dismiss'
const PICKABLE: Focus[] = ['maxStrength', 'power', 'complementary', 'lightFingers', 'activeRecovery']

export default function Today() {
  const input = useEngineInput()
  const nav = useNavigate()
  const [forced, setForced] = useState<Focus | undefined>()
  const [tick, setTick] = useState(0)

  // Recompute when the app comes back to the foreground (time has passed).
  useEffect(() => {
    const f = () => document.visibilityState === 'visible' && setTick((t) => t + 1)
    document.addEventListener('visibilitychange', f)
    return () => document.removeEventListener('visibilitychange', f)
  }, [])

  // Level change proposals (never applied without the user's tap).
  const [levelMsg, setLevelMsg] = useState<string | undefined>()
  const [dismissed, setDismissed] = useState<{ id: string; at: string } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(LEVEL_DISMISS_KEY) ?? 'null')
    } catch {
      return null
    }
  })
  // "No gym today": remembered for the day only.
  const [noClimb, setNoClimb] = useState<string | null>(() => localStorage.getItem(NO_CLIMB_KEY))
  const setNoClimbToday = (on: boolean) => {
    const v = on ? dayKey(new Date()) : null
    if (v) localStorage.setItem(NO_CLIMB_KEY, v)
    else localStorage.removeItem(NO_CLIMB_KEY)
    setNoClimb(v)
  }

  const rec = useMemo(() => (input ? recommend({ ...input, now: new Date() }, forced, { noClimbToday: noClimb === dayKey(new Date()) }) : undefined), [input, forced, tick, noClimb])
  // Greyed choices in "another session" (reason in the tooltip).
  const avail = useMemo(() => (input ? focusAvailability({ ...input, now: new Date() }) : undefined), [input, tick])
  const active = loadActive()
  const activeClimb = loadClimb()

  if (!input || !rec) return <p className="muted">Chargement…</p>

  const today = dayKey(new Date())
  const tomorrow = dayKey(new Date(Date.now() + 86400000))
  // Usual climbing days (Settings) count as planned.
  const planned = withClimbDays({ ...input, now: new Date() }).planned
  const plannedToday = planned.some((p) => p.date === today) && noClimb !== today
  const plannedTomorrow = planned.some((p) => p.date === tomorrow)
  const climbDays = input.profile.climbDays ?? []
  const usualToday = climbDays.includes(new Date().getDay())
  const usualTomorrow = climbDays.includes(new Date(Date.now() + 86400000).getDay())
  const togglePlan = async (date: string, on: boolean) => {
    if (on) {
      if (date === today) setNoClimbToday(false)
      await db.planned.put({ date })
    } else {
      await db.planned.where('date').equals(date).delete()
      // A usual climbing day (Settings) stays planned after the delete: skip it for today only.
      if (date === today && usualToday) setNoClimbToday(true)
    }
  }

  const nowIn = { ...input, now: new Date() }
  const isDismissed = (id: string) => dismissed?.id === id && Date.now() - new Date(dismissed.at).getTime() < 14 * 86400000
  const up = levelUpSuggestion(nowIn)
  const down = up ? undefined : levelDownSuggestion(nowIn)
  const proposal = up && !isDismissed(up.id) ? { level: up, dir: 'up' as const } : down && !isDismissed(down.id) ? { level: down, dir: 'down' as const } : undefined
  const lvlName = (l: { label: string }) => (input.profile.gradeScale === 'font' ? l.label : l.label.toLowerCase())
  const setLevel = async (id: string, font: string, label: string, dir: 'up' | 'down') => {
    await saveProfile({ ...input.profile, currentLevel: id, climbingLevel: font, levelSetAt: new Date().toISOString() })
    setLevelMsg(dir === 'up' ? `Niveau validé : ${label}. Tes séances limite visent maintenant plus haut.` : `Cibles ajustées sur ${label}. On remontera quand les réussites reviendront.`)
  }
  const dismissLevel = (id: string) => {
    const v = { id, at: new Date().toISOString() }
    localStorage.setItem(LEVEL_DISMISS_KEY, JSON.stringify(v))
    setDismissed(v)
  }

  const pains = rec.recovery.filter((r) => r.pain)
  const reprises = rec.recovery.filter((r) => r.reprise)

  const begin = () => {
    if (!rec.plan) return
    startWorkout(rec.plan)
    nav('/workout')
  }

  const workCount = rec.plan?.steps.filter((s) => s.kind === 'work' && !s.filler).length ?? 0

  return (
    <div className="stack">
      <div>
        <div className="muted small" style={{ textTransform: 'capitalize' }}>{fmtDate(new Date())}</div>
        <h1>Aujourd’hui</h1>
      </div>

      {active && (
        <div className="card accent row spread">
          <span>
            Séance en cours : <b>{active.plan.title}</b>
            {activeClimb?.phase === 'hangs' && <span className="small muted"> (puis retour à ta séance de bloc)</span>}
          </span>
          <Link className="btn btn-primary" to="/workout">Reprendre</Link>
        </div>
      )}

      {levelMsg && <div className="card accent">{levelMsg}</div>}
      {!levelMsg && proposal && (
        <div className="card accent">
          {proposal.dir === 'up' ? (
            <p>🎉 Tu as réussi au moins {LEVEL_UP_SENDS} blocs au-dessus de ton niveau, sur 3 séances. Valider le passage en <b>{lvlName(proposal.level)}</b> ?</p>
          ) : (
            <p>Tes 3 dernières séances dures n’ont donné aucune réussite à ton niveau. On baisse les cibles d’un cran (<b>{lvlName(proposal.level)}</b>) ? Tu remonteras dès que ça passe.</p>
          )}
          <div className="row">
            <button className="btn-primary grow" onClick={() => setLevel(proposal.level.id, proposal.level.font, lvlName(proposal.level), proposal.dir)}>
              {proposal.dir === 'up' ? 'Valider' : 'Oui, baisser'}
            </button>
            <button className="grow" onClick={() => dismissLevel(proposal.level.id)}>{proposal.dir === 'up' ? 'Pas encore' : 'Non, je garde'}</button>
          </div>
        </div>
      )}

      {/* While the pre-climb hangs run, the workout banner above already leads back to the climb. */}
      {activeClimb && !(activeClimb.phase === 'hangs' && active) && (
        <div className="card accent row spread">
          <span>Séance de bloc en cours</span>
          <Link className="btn btn-primary" to="/climb">Reprendre</Link>
        </div>
      )}

      {reprises.map((r) => (
        <RepriseCard key={r.structure} state={r} />
      ))}

      {pains.map((p) => (
        <PainCheck key={p.structure} state={p} />
      ))}

      {!input.profile.disclaimerAcceptedAt && (
        <div className="card">
          <b>Ceci n’est pas un avis médical.</b>
          <p className="small">Les séances suivent des règles d’entraînement et des études publiées. En cas de douleur, de blessure ou de doute sur ta santé, demande l’avis d’un médecin ou d’un kiné.</p>
          <button onClick={() => void saveProfile({ ...input.profile, disclaimerAcceptedAt: new Date().toISOString() })}>J’ai compris</button>
        </div>
      )}

      <WeightCard profile={input.profile} wellness={input.wellness} />

      <div className="card accent">
        <div className="row spread">
          <span className="badge">{forced ? 'Ton choix' : 'Recommandé'}</span>
          {noClimb === dayKey(new Date()) && !forced && (
            <button className="chip" onClick={() => setNoClimbToday(false)}>↺ Je peux grimper finalement</button>
          )}
        </div>
        <h2 style={{ fontSize: '1.4rem', margin: '8px 0 4px' }}>
          Aujourd’hui : {rec.focus === 'climbing' && rec.climb ? PLAN_LABEL[rec.climb.type] : rec.title}
          {rec.plan ? `, ${rec.plan.estimatedMin} min` : ''}
        </h2>
        {rec.warnings.map((w, i) => (
          <div key={i} className="warn" style={{ marginTop: 8 }}>{w}</div>
        ))}
        {rec.explanation[0] && <p className="small" style={{ margin: '6px 0' }}>{rec.explanation[0]}</p>}
        {rec.focus === 'climbing' && rec.climb?.reasons[0] && <p className="small" style={{ margin: '6px 0' }}>{rec.climb.reasons[0]}</p>}
        {rec.plan && (
          <button className="btn btn-primary btn-big" style={{ marginTop: 8 }} onClick={begin}>
            Commencer ({workCount} séries, ~{rec.plan.estimatedMin} min)
          </button>
        )}
        {rec.focus === 'climbing' && rec.climb && (
          <>
            <Link className="btn btn-primary btn-big" style={{ marginTop: 8 }} to="/climb">
              {activeClimb ? 'Reprendre la séance de bloc' : 'Commencer la séance guidée'}
            </Link>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="grow" onClick={() => setNoClimbToday(true)}>Pas de salle aujourd’hui</button>
              <Link className="btn btn-ghost grow" to="/log/climb">Enregistrer sans guidage</Link>
            </div>
          </>
        )}
        <details style={{ marginTop: 10 }}>
          <summary className="small muted">Détails</summary>
          <ul className="reasons">
            {(rec.focus === 'climbing' && rec.climb ? [...rec.climb.reasons.slice(1), ...rec.explanation.slice(1)] : rec.explanation.slice(1)).map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        {rec.plan && (
          <>
            <h3>Au programme</h3>
            <ul className="plain small">
              {rec.plan.blocks
                .filter((b) => !EXERCISE_BY_ID[b.main]?.warmup)
                .map((b, i) => (
                  <li key={i}>
                    <Link to={`/exercises/${b.main}`}><b>{EXERCISE_BY_ID[b.main]?.name}</b></Link> · {b.sets} série{b.sets > 1 ? 's' : ''}
                    {b.filler && (
                      <div className="muted">
                        Pendant le repos :{' '}
                        {b.filler.split(',').map((f, j) => (
                          <span key={f}>{j > 0 && ', '}<Link to={`/exercises/${f}`}>{EXERCISE_BY_ID[f]?.name}</Link></span>
                        ))}
                      </div>
                    )}
                  </li>
                ))}
            </ul>
          </>
        )}
        </details>
        {/* Offered inside the guided session (after the warm-up) once a climb is running. */}
        {rec.option && !activeClimb && !active && (
          <div className="info" style={{ marginTop: 12 }}>
            <b>{preClimbPlanned({ ...input, now: new Date() }) ? 'Prévu' : 'Option'} : {rec.option.title} (~{rec.option.estimatedMin} min)</b>
            <p className="small">
              {preClimbPlanned({ ...input, now: new Date() }) && 'Ta force doigts de la semaine n’est pas faite : ce bloc la remplace sans jour en plus. '}
              Tes doigts sont frais. Tu peux faire 3 suspensions intenses au fingerboard de la salle au début de ta séance : jours durs vraiment durs, jours faciles vraiment faciles.
              {' '}{rec.option.notes.join(' ')}
            </p>
            <p className="small">Avec la séance guidée, elle te sera proposée à la fin de l’échauffement, en mode guidé (voix) ou fiche silencieuse (salle pleine).</p>
            <button style={{ width: '100%' }} onClick={() => { startWorkout(rec.option!); nav('/workout') }}>
              La faire maintenant (sans séance guidée)
            </button>
          </div>
        )}
        {rec.addOn && !active && (
          <div className="info" style={{ marginTop: 12 }}>
            <b>+ {rec.addOn.title} possible (~{rec.addOn.estimatedMin} min)</b>
            <p className="small">
              En plus de ta séance, avant ou après : effort léger (4/10 max), sans fatigue pour demain. Le travail léger et fréquent des doigts s’ajoute au travail lourd (Gilmore 2024).
            </p>
            <button style={{ width: '100%' }} onClick={() => { startWorkout(rec.addOn!); nav('/workout') }}>
              Le faire maintenant
            </button>
          </div>
        )}
        {rec.bonus && !active && (
          <div className="info" style={{ marginTop: 12 }}>
            <b>+ Bonus : {rec.bonus.title} (~{rec.bonus.estimatedMin} min)</b>
            <p className="small">
              Facultatif : gainage, épaules, poussée. Peu d’effet sur ton niveau en bloc, mais utile pour prévenir les blessures (épaules, coudes) et pour les abdos.
            </p>
            <button style={{ width: '100%' }} onClick={() => { startWorkout(rec.bonus!); nav('/workout') }}>
              Le faire
            </button>
          </div>
        )}
        {rec.focus === 'rest' &&<p className="muted">Rien à faire : profite. Ton corps progresse pendant le repos.</p>}
      </div>

      <WeekGauge progress={weekProgress({ ...input, now: new Date() })} />

      {input.sessions.some((s) => !s.planned) && (
        <details className="card">
          <summary><b>État de récupération</b></summary>
          <RecoveryGrid states={rec.recovery} />
        </details>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Grimpe prévue</h3>
        <div className="chips">
          <button className={`chip ${plannedToday ? 'on' : ''}`} onClick={() => togglePlan(today, !plannedToday)}>
            Je grimpe aujourd’hui
          </button>
          <button className={`chip ${plannedTomorrow ? 'on' : ''}`} disabled={usualTomorrow} onClick={() => togglePlan(tomorrow, !plannedTomorrow)}>
            Je grimpe demain
          </button>
        </div>
        {usualTomorrow && <p className="muted small">Demain est un de tes jours de grimpe habituels (modifiable dans Réglages). Le jour même, « Pas de salle aujourd’hui » le saute.</p>}
        <p className="muted small">Une séance prévue n’est pas comptée comme réalisée : enregistre-la après.</p>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Choisir une autre séance</h3>
        <div className="chips">
          {forced && (
            <button className="chip" onClick={() => setForced(undefined)}>↺ Recommandation</button>
          )}
          {PICKABLE.map((f) => (
            <button key={f} className={`chip ${forced === f ? 'on' : ''}`} style={avail?.[f] ? { opacity: 0.5 } : undefined} title={avail?.[f]} onClick={() => setForced(f)}>
              {FOCUS_LABEL[f]}
            </button>
          ))}
        </div>
      </div>

      <div className="row wrap">
        <Link className="btn grow" to="/climb">🧗 Séance de bloc</Link>
        <Link className="btn grow" to="/log/free">➕ Activité libre</Link>
      </div>
      <div className="row wrap">
        <Link className="btn grow" to="/wellness?pain=1">Signaler une douleur</Link>
        <Link className="btn grow" to="/wellness">Mon état de fatigue</Link>
      </div>
      <p className="muted small">
        Les recommandations sont des estimations basées sur des règles d’entraînement, pas un avis médical.
      </p>
    </div>
  )
}

/** "Prépa ●●○ · Grimpe ●○ · Doigts ●○" for the calendar week. */
function WeekGauge({ progress }: { progress: ReturnType<typeof weekProgress> }) {
  const dots = ({ done, target }: { done: number; target: number }) => '●'.repeat(done) + '○'.repeat(Math.max(0, target - done))
  const items = [
    ['Prépa', progress.prep],
    ['Grimpe', progress.climb],
    ['Doigts', progress.fingers],
  ] as const
  return (
    <div className="card row spread small" aria-label="Semaine en cours">
      {items.filter(([, p]) => p.target > 0 || p.done > 0).map(([label, p]) => (
        <span key={label}>
          {label} <b style={{ letterSpacing: 2 }}>{dots(p)}</b>
        </span>
      ))}
    </div>
  )
}

function RecoveryGrid({ states }: { states: RecoveryState[] }) {
  const map = Object.fromEntries(states.map((s) => [s.structure, s]))
  return (
    <div style={{ marginTop: 8 }}>
      <div className="status-grid">
        {STRUCTURES.map(({ id }) => {
          const s = map[id]
          return (
            <div key={id} className={`status-cell st-${s.status}`} title={STATUS_LABEL[s.status]}>
              <b>{STRUCTURE_SHORT[id]}</b>
              {s.status === 'available' ? '✓' : s.status === 'pain' ? 'Douleur' : `${s.hoursToAvailable} h`}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function PainCheck({ state }: { state: RecoveryState }) {
  const p = state.pain!
  const zone = STRUCTURE_SHORT[state.structure]
  const now = () => new Date().toISOString()
  const resolve = () => db.wellness.add({ date: now(), pain: [], painResolved: [state.structure] })
  // Same episode: the onset date is kept by the engine (engine/pain.ts).
  const still = () => db.wellness.add({ date: now(), pain: [{ structure: state.structure, level: p.level }] })
  const cleared = () => db.wellness.add({ date: now(), pain: [], medicalClearance: [state.structure] })
  const since = p.days === 0 ? 'aujourd’hui' : `depuis ${p.days} j`
  if (p.redFlag) {
    return (
      <MedicalAlert zones={[zone.toLowerCase()]}>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="grow" onClick={cleared}>Avis médical obtenu</button>
        </div>
        {/* No "Plus de douleur" here: a red flag needs a medical opinion first, even once the pain is gone. */}
        <p className="small" style={{ marginTop: 6 }}>Même si la douleur est passée : un claquement ou un gonflement peut cacher une lésion. Après l’avis médical, tu pourras indiquer la fin de la douleur.</p>
      </MedicalAlert>
    )
  }
  return (
    <div className="warn">
      <b>{zone}</b> : douleur {p.level}/10 {since}. Toujours là ?
      {p.days >= ONGOING_PAIN_DAYS && <div style={{ marginTop: 4 }}><b>Douleur depuis 2 semaines : fais-la évaluer</b> par un médecin du sport ou un kiné.</div>}
      <div className="row" style={{ marginTop: 8 }}>
        <button className="grow" onClick={resolve}>Plus de douleur</button>
        <button className="grow" onClick={still}>Toujours là</button>
      </div>
    </div>
  )
}

/** Return-to-training banner, with the next-morning check after a loading session. */
function RepriseCard({ state }: { state: RecoveryState }) {
  const r = state.reprise!
  const zone = STRUCTURE_SHORT[state.structure]
  const answer = (a: PainCheckAnswer) =>
    db.wellness.add({
      date: new Date().toISOString(),
      // "Pain" reopens the episode.
      pain: a === 'pain' ? [{ structure: state.structure, level: 3 }] : [],
      painCheck: { structure: state.structure, answer: a },
    })
  return (
    <div className="card">
      <b>Reprise {zone.toLowerCase()} — jour {r.day}/{r.totalDays}</b>
      <div className="muted small" style={{ marginTop: 4 }}>
        {r.stage === 1 ? 'Travail léger seulement, aucune douleur pendant ni le lendemain.' : 'Charges progressives : le coach repart de 80 % et remonte si tout va bien.'}
      </div>
      {r.pendingCheck && (
        <div style={{ marginTop: 8 }}>
          {zone} ce matin ?
          <div className="row" style={{ marginTop: 6 }}>
            <button className="grow" onClick={() => answer('none')}>Rien</button>
            <button className="grow" onClick={() => answer('mild')}>Gêne légère</button>
            <button className="grow" onClick={() => answer('pain')}>Douleur</button>
          </div>
        </div>
      )}
    </div>
  )
}
