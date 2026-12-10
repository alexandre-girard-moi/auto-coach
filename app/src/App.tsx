import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { db } from './db/db'
import Welcome from './pages/Welcome'
import Today from './pages/Today'
import Workout from './pages/Workout'
import ClimbSession from './pages/ClimbSession'
import LogClimb from './pages/LogClimb'
import LogFree from './pages/LogFree'
import Wellness from './pages/Wellness'
import History from './pages/History'
import SessionEdit from './pages/SessionEdit'
import { ExerciseDetail, ExerciseList } from './pages/Exercises'
import Stats from './pages/Stats'
import Settings from './pages/Settings'

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={d} />
  </svg>
)

const TABS = [
  { to: '/', label: 'Aujourd’hui', d: 'M3 11l9-8 9 8v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z' },
  { to: '/history', label: 'Historique', d: 'M3 5h18v16H3zM3 10h18M8 3v4M16 3v4' },
  { to: '/stats', label: 'Progrès', d: 'M4 20V10M10 20V4M16 20v-7M22 20H2' },
  { to: '/exercises', label: 'Exercices', d: 'M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12' },
  { to: '/settings', label: 'Réglages', d: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7 7 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z' },
]

export default function App() {
  const loc = useLocation()
  const inWorkout = loc.pathname === '/workout' || loc.pathname === '/welcome' || loc.pathname === '/climb'
  const nav = useNavigate()
  const [onboarded, setOnboarded] = useState(false)
  // Sub-pages get a back button: an installed PWA has no browser back button (iOS).
  const isSubPage = !inWorkout && !TABS.some((t) => t.to === loc.pathname)
  const goBack = () => ((window.history.state?.idx ?? 0) > 0 ? nav(-1) : nav('/'))
  const hasProfile = useLiveQuery(() => db.profile.count().then((n) => n > 0))
  if (hasProfile === undefined) return null
  if (!hasProfile && !onboarded && loc.pathname !== '/welcome') return <Navigate to="/welcome" replace />
  return (
    <>
      {isSubPage && (
        <button className="btn-ghost back" onClick={goBack}>
          ‹ Retour
        </button>
      )}
      <Routes>
        <Route path="/" element={<Today />} />
        <Route path="/welcome" element={<Welcome onDone={() => setOnboarded(true)} />} />
        <Route path="/workout" element={<Workout />} />
        <Route path="/climb" element={<ClimbSession />} />
        <Route path="/log/climb" element={<LogClimb />} />
        <Route path="/log/climb/:id" element={<LogClimb />} />
        <Route path="/log/free" element={<LogFree />} />
        <Route path="/log/free/:id" element={<LogFree />} />
        <Route path="/wellness" element={<Wellness />} />
        <Route path="/history" element={<History />} />
        <Route path="/session/:id" element={<SessionEdit />} />
        <Route path="/exercises" element={<ExerciseList />} />
        <Route path="/exercises/:id" element={<ExerciseDetail />} />
        <Route path="/stats" element={<Stats />} />
        <Route path="/settings" element={<Settings />} />
      </Routes>
      {!inWorkout && (
        <nav className="nav">
          {TABS.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.to === '/'}>
              {icon(t.d)}
              {t.label}
            </NavLink>
          ))}
        </nav>
      )}
    </>
  )
}
