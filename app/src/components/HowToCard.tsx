import { EXERCISE_BY_ID } from '../data/exercises'
import { HOWTO, videoUrl } from '../data/howto'

/** "Comment faire" content for an exercise. */
export function HowToCard({ exerciseId }: { exerciseId: string }) {
  const h = HOWTO[exerciseId]
  if (!h) return null
  return (
    <div className="howto">
      <p><b>Position :</b> {h.setup}</p>
      <ol>
        {h.steps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      {h.mistakes && <p className="small"><b>À éviter :</b> {h.mistakes.join(' · ')}</p>}
      {h.easier && <p className="small"><b>Plus facile :</b> {h.easier}</p>}
      {h.harder && <p className="small"><b>Plus dur :</b> {h.harder}</p>}
      {EXERCISE_BY_ID[exerciseId]?.levels && (
        <p className="small"><b>Niveaux :</b> {EXERCISE_BY_ID[exerciseId].levels!.map((l, i) => `${i + 1}. ${l}`).join(' → ')}</p>
      )}
      <a className="btn" href={videoUrl(h.video)} target="_blank" rel="noreferrer" style={{ width: '100%' }}>
        ▶ Voir une vidéo
      </a>
    </div>
  )
}
