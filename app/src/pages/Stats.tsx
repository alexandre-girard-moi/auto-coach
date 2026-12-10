import { useMemo } from 'react'
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { sessionLoad } from '../engine/load'
import { levelIndex, scaleById } from '../data/grades'
import { effectiveLevel } from '../engine/climbing'
import { estimateAdded1RM, exerciseHistory } from '../engine/progression'
import { useEngineInput } from '../hooks/useEngine'
import { KIND_COLOR, KIND_LABEL, sessionKind, type Kind } from '../lib/format'

const WEEKS = 12
const KINDS: Kind[] = ['climbing', 'maxStrength', 'power', 'complementary', 'lightFingers', 'activeRecovery', 'free']

function weekStart(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate())
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}

const axis = { fontSize: 11, fill: 'var(--muted)' }
const tooltip = { contentStyle: { background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8 } }

export default function Stats() {
  const input = useEngineInput()

  const data = useMemo(() => {
    if (!input) return null
    const now = new Date()
    const first = weekStart(new Date(now.getTime() - (WEEKS - 1) * 7 * 86400000))
    const weeks = Array.from({ length: WEEKS }, (_, i) => {
      const s = new Date(first.getTime() + i * 7 * 86400000)
      return { start: s, label: s.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }), load: 0, fingers: 0, ...Object.fromEntries(KINDS.map((k) => [k, 0])) } as Record<string, number | string | Date> & { start: Date; load: number; fingers: number }
    })
    for (const s of input.sessions.filter((x) => !x.planned)) {
      const w = weeks.find((x) => new Date(s.date) >= x.start && new Date(s.date) < new Date(x.start.getTime() + 7 * 86400000))
      if (!w) continue
      const k = sessionKind(s)
      w[k] = (w[k] as number) + 1
      w.load += sessionLoad(s)
      if (k === 'climbing' || k === 'lightFingers' || s.focus === 'maxStrength') w.fingers += 1
    }
    const bw = input.profile.bodyweightKg
    const pull = exerciseHistory(input, 'weighted-pullup').reverse().map((h) => ({
      date: new Date(h.date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }),
      e1rm: Math.round(Math.max(...h.sets.map((s) => estimateAdded1RM(bw, s.loadKg ?? 0, s.reps ?? 0, s.rir ?? 1))) * 10) / 10,
      lest: Math.max(...h.sets.map((s) => s.loadKg ?? 0)),
      volume: h.sets.reduce((t, s) => t + (s.reps ?? 0) * (bw + (s.loadKg ?? 0)), 0),
    }))
    const NOHANG_LABEL: Record<string, string> = { 'finger-test': 'Test', 'max-nohang': 'Max', 'repeater-nohang': 'Répét.', 'light-nohang': 'Léger' }
    const nohang = Object.keys(NOHANG_LABEL).flatMap((id) =>
      exerciseHistory(input, id).flatMap((h) => h.sets.filter((s) => s.loadKg != null).map((s) => ({ date: h.date, variant: `${NOHANG_LABEL[id]} · ${s.variant ?? '?'}`, load: s.loadKg! }))),
    )
    const nohangVariants = [...new Set(nohang.map((n) => n.variant))]
    const nohangByDate = new Map<string, Record<string, number | string>>()
    for (const n of nohang.sort((a, b) => a.date.localeCompare(b.date))) {
      const k = new Date(n.date).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })
      const row = nohangByDate.get(k) ?? { date: k }
      row[n.variant] = Math.max(Number(row[n.variant] ?? 0), n.load)
      nohangByDate.set(k, row)
    }
    // Boulders sent per week and level (guided sessions, gym scale).
    const scale = scaleById(input.profile.gradeScale)
    const sentLevels = new Set<string>()
    let hardestIdx = -1
    for (const s of input.sessions.filter((x) => !x.planned && x.type === 'climbing' && (x.climbing?.scale ?? 'font') === scale.id)) {
      const w = weeks.find((x) => new Date(s.date) >= x.start && new Date(s.date) < new Date(x.start.getTime() + 7 * 86400000))
      for (const b of s.climbing?.blocs ?? []) {
        if (!b.sent) continue
        hardestIdx = Math.max(hardestIdx, levelIndex(scale, b.level))
        if (!w) continue
        sentLevels.add(b.level)
        w['lv_' + b.level] = ((w['lv_' + b.level] as number) ?? 0) + 1
      }
    }
    const climbLevels = scale.levels.filter((l) => sentLevels.has(l.id))
    const level = effectiveLevel({ ...input, now })
    const total = input.sessions.filter((s) => !s.planned).length
    const last4 = weeks.slice(-4)
    const avgPerWeek = last4.reduce((t, w) => t + KINDS.reduce((a, k) => a + (w[k] as number), 0), 0) / 4
    const activeWeeks = weeks.filter((w) => KINDS.some((k) => (w[k] as number) > 0)).length
    return { climbLevels, level, hardest: hardestIdx >= 0 ? scale.levels[hardestIdx] : undefined, weeks, pull, nohangRows: [...nohangByDate.values()], nohangVariants, total, avgPerWeek, activeWeeks }
  }, [input])

  if (!data) return <p className="muted">Chargement…</p>
  const palette = ['var(--c-max)', 'var(--c-comp)', 'var(--c-light)', 'var(--c-power)', 'var(--c-climb)', 'var(--c-recov)']

  return (
    <div className="stack">
      <h1>Progression</h1>
      <div className="row">
        <div className="card grow"><div className="muted small">Séances au total</div><b style={{ fontSize: '1.4rem' }}>{data.total}</b></div>
        <div className="card grow"><div className="muted small">Moy. / semaine (4 sem.)</div><b style={{ fontSize: '1.4rem' }}>{data.avgPerWeek.toFixed(1)}</b></div>
        <div className="card grow"><div className="muted small">Semaines actives</div><b style={{ fontSize: '1.4rem' }}>{data.activeWeeks}/{WEEKS}</b></div>
      </div>

      <div className="card">
        <h2>Bloc</h2>
        <p className="small">
          Niveau actuel : <b>{data.level.label}</b>{data.level.font !== data.level.label ? ` (≈ ${data.level.font})` : ''}
          {data.hardest && <> · plus dur réussi : <b>{data.hardest.label}</b></>}
        </p>
        {data.climbLevels.length === 0 ? (
          <p className="muted small">Fais une séance de bloc guidée : tes blocs réussis apparaîtront ici, par couleur.</p>
        ) : (
          <div style={{ height: 200 }}>
            <ResponsiveContainer>
              <BarChart data={data.weeks} margin={{ top: 8, right: 8, left: -28, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                <XAxis dataKey="label" tick={axis} />
                <YAxis allowDecimals={false} tick={axis} />
                <Tooltip {...tooltip} />
                {data.climbLevels.map((l) => (
                  <Bar key={l.id} dataKey={'lv_' + l.id} name={l.label} stackId="c" fill={l.color} stroke="#999" strokeWidth={0.5} />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
        <p className="muted small">Blocs réussis par semaine et par couleur.</p>
      </div>

      <div className="card">
        <h2>Tractions lestées</h2>
        {data.pull.length < 2 ? (
          <p className="muted">Le graphique apparaît après 2 séances.</p>
        ) : (
          <div className="chart-wrap">
            <ResponsiveContainer>
              <LineChart data={data.pull} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tick={axis} />
                <YAxis tick={axis} unit=" kg" width={60} />
                <Tooltip {...tooltip} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line name="Lest 1RM estimé" dataKey="e1rm" stroke="var(--c-max)" strokeWidth={2} dot={{ r: 3 }} />
                <Line name="Lest utilisé" dataKey="lest" stroke="var(--c-comp)" strokeWidth={2} dot={{ r: 3 }} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="card">
        <h2>No-hang (charge mesurée)</h2>
        {data.nohangRows.length === 0 ? (
          <p className="muted">Mets une balance sous tes pieds et saisis sa lecture pendant le no-hang : la charge réelle sera suivie ici, à configuration identique.</p>
        ) : (
          <div className="chart-wrap">
            <ResponsiveContainer>
              <LineChart data={data.nohangRows} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tick={axis} />
                <YAxis tick={axis} unit=" kg" width={60} />
                <Tooltip {...tooltip} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                {data.nohangVariants.map((v, i) => (
                  <Line key={v} dataKey={v} stroke={palette[i % palette.length]} strokeWidth={2} dot={{ r: 3 }} connectNulls />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="card">
        <h2>Séances par semaine</h2>
        <div className="chart-wrap">
          <ResponsiveContainer>
            <BarChart data={data.weeks} margin={{ top: 8, right: 8, left: -28, bottom: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="label" tick={axis} />
              <YAxis tick={axis} allowDecimals={false} />
              <Tooltip {...tooltip} />
              {KINDS.map((k) => (
                <Bar key={k} dataKey={k} name={KIND_LABEL[k]} stackId="a" fill={KIND_COLOR[k]} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card">
        <h2>Charge hebdo (RPE × minutes)</h2>
        <p className="muted small">Indicateur de tendance, pas un objectif à atteindre.</p>
        <div className="chart-wrap">
          <ResponsiveContainer>
            <BarChart data={data.weeks} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="label" tick={axis} />
              <YAxis tick={axis} />
              <Tooltip {...tooltip} />
              <Bar dataKey="load" name="Charge" fill="var(--accent)" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="card">
        <h2>Fréquence des sollicitations doigts</h2>
        <div className="chart-wrap" style={{ height: 160 }}>
          <ResponsiveContainer>
            <BarChart data={data.weeks} margin={{ top: 8, right: 8, left: -28, bottom: 0 }}>
              <CartesianGrid stroke="var(--border)" vertical={false} />
              <XAxis dataKey="label" tick={axis} />
              <YAxis tick={axis} allowDecimals={false} />
              <Tooltip {...tooltip} />
              <Bar dataKey="fingers" name="Séances doigts (bloc + no-hang + force)" fill="var(--c-light)" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}
