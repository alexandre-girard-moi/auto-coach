// Lock-screen notification for the guided climb (Android): shows the rest end time and offers
// Raté / Réussi buttons. The service worker (public/climb-sw.js) renders it, handles the button
// taps (even while the page is asleep) and queues them in IndexedDB; the page applies the queue
// with the tap times when it runs again.

export interface LockLevel {
  id: string
  label: string
  /** Rest after a failed / sent-later attempt, and after a flash, on this level (s). */
  restSec: number
  restFlash: number
}

export interface LockState {
  bloc: { levelLabel: string; label?: string; attempts: number; restSec: number; restFlash: number } | null
  restEnd: number | null
  targets: LockLevel[]
  /** The rest that just ended (ring and vibrate once for it). */
  alertFor?: number
}

export type LockEvent = { kind: 'attempt'; sent: boolean; at: number } | { kind: 'new'; level: string; at: number }

const DB = 'auto-coach-lock'
const STORE = 'events'

function swReady(): Promise<ServiceWorkerRegistration> | null {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null
  return navigator.serviceWorker.ready
}

/** Asked once, from the tap that starts a guided climb. */
export function askNotifPermission() {
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission()
  } catch {
    /* unsupported */
  }
}

/** Shows (state) or removes (null) the lock-screen notification. */
export function postLockState(state: LockState | null) {
  if (state && (typeof Notification === 'undefined' || Notification.permission !== 'granted')) return
  void swReady()?.then((r) => r.active?.postMessage({ type: 'climb-lock', state }))
}

/** Called when the service worker recorded a tap. */
export function onLockEvent(fn: () => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {}
  const h = (e: MessageEvent) => {
    if (e.data?.type === 'climb-lock-event') fn()
  }
  navigator.serviceWorker.addEventListener('message', h)
  return () => navigator.serviceWorker.removeEventListener('message', h)
}

/** Reads and clears the taps queued by the service worker, oldest first. */
export function drainLockEvents(): Promise<LockEvent[]> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve([])
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { autoIncrement: true })
    req.onerror = () => resolve([])
    req.onsuccess = () => {
      const db = req.result
      try {
        const tx = db.transaction(STORE, 'readwrite')
        const store = tx.objectStore(STORE)
        const all = store.getAll()
        all.onsuccess = () => store.clear()
        tx.oncomplete = () => {
          db.close()
          resolve((all.result as LockEvent[]) ?? [])
        }
        tx.onerror = tx.onabort = () => {
          db.close()
          resolve([])
        }
      } catch {
        db.close()
        resolve([])
      }
    }
  })
}
