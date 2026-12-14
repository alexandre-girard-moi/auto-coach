// Imported by the generated service worker (vite.config.ts, workbox.importScripts).
// Lock-screen notification of the guided climb: see src/lib/lockscreen.ts.
const TAG = 'climb'
const DB = 'auto-coach-lock'
const STORE = 'events'

function addEvent(ev) {
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { autoIncrement: true })
    req.onerror = () => resolve()
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).add(ev)
      tx.oncomplete = tx.onerror = tx.onabort = () => {
        db.close()
        resolve()
      }
    }
  })
}

function clock(t) {
  return new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function render(s, praise) {
  const resting = s.restEnd != null && s.restEnd > Date.now()
  const rest = resting ? `Repos jusqu’à ${clock(s.restEnd)}` : ''
  let title, body, actions
  if (s.bloc) {
    title = `${praise ? praise + ' ' : ''}${s.bloc.levelLabel}${s.bloc.label ? ' · ' + s.bloc.label : ''} · essai ${s.bloc.attempts + 1}`
    body = resting ? rest : 'À toi ! Puis Raté ou Réussi.'
    actions = [
      { action: 'fail', title: 'Raté' },
      { action: 'send', title: 'Réussi' },
    ]
  } else {
    title = praise || 'Prochain bloc'
    body = (resting ? rest + '. ' : '') + 'Choisis la couleur de ton prochain bloc.'
    actions = s.targets.slice(0, 2).map((l) => ({ action: 'new:' + l.id, title: 'Nouveau ' + l.label.toLowerCase() }))
  }
  const opts = { tag: TAG, body, actions, data: s, requireInteraction: true, renotify: !!s.alert, silent: !s.alert }
  if (s.alert) opts.vibrate = [200, 100, 200]
  if (s.restEnd != null) opts.timestamp = s.restEnd
  return self.registration.showNotification(title, opts)
}

async function closeAll() {
  const ns = await self.registration.getNotifications({ tag: TAG })
  ns.forEach((n) => n.close())
}

self.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'climb-lock') return
  e.waitUntil(e.data.state ? render(e.data.state) : closeAll())
})

self.addEventListener('notificationclick', (e) => {
  const n = e.notification
  if (n.tag !== TAG || !n.data) return
  const s = n.data
  if (!e.action) {
    n.close()
    e.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
        const c = cs[0]
        return c ? c.focus() : self.clients.openWindow('./#/climb')
      }),
    )
    return
  }
  const at = Date.now()
  let ev
  let next
  let praise
  if ((e.action === 'fail' || e.action === 'send') && s.bloc) {
    const sent = e.action === 'send'
    const flash = sent && s.bloc.attempts === 0
    ev = { kind: 'attempt', sent, at }
    next = {
      ...s,
      alert: false,
      bloc: sent ? null : { ...s.bloc, attempts: s.bloc.attempts + 1 },
      restEnd: flash && !s.hardPart ? null : at + s.restSec * 1000,
    }
    praise = sent ? 'Bravo !' : undefined
  } else if (e.action.startsWith('new:')) {
    const id = e.action.slice(4)
    const lvl = s.targets.find((l) => l.id === id)
    ev = { kind: 'new', level: id, at }
    next = { ...s, alert: false, bloc: { levelLabel: lvl ? lvl.label : id, attempts: 0 } }
  } else return
  e.waitUntil(
    addEvent(ev)
      .then(() => render(next, praise))
      .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .then((cs) => cs.forEach((c) => c.postMessage({ type: 'climb-lock-event' }))),
  )
})
