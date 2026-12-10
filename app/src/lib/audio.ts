// Hands-free helpers: beeps, French voice, screen wake lock.

let ctx: AudioContext | null = null

/** Must be called from a user gesture once (e.g. "Start"). */
export function unlockAudio() {
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
  } catch {
    ctx = null
  }
}

export function beep(freq = 880, ms = 160, volume = 0.25) {
  if (!ctx) return
  const o = ctx.createOscillator()
  const g = ctx.createGain()
  o.frequency.value = freq
  g.gain.value = volume
  o.connect(g).connect(ctx.destination)
  const t = ctx.currentTime
  g.gain.setValueAtTime(volume, t)
  g.gain.exponentialRampToValueAtTime(0.001, t + ms / 1000)
  o.start(t)
  o.stop(t + ms / 1000 + 0.02)
}

let frVoice: SpeechSynthesisVoice | undefined
let queued = 0
function pickVoice() {
  if (typeof speechSynthesis === 'undefined') return
  frVoice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('fr'))
}
if (typeof speechSynthesis !== 'undefined') {
  pickVoice()
  speechSynthesis.onvoiceschanged = pickVoice
}

/**
 * Queued speech: messages play one after the other (the browser queues utterances).
 * Only priority messages (go / stop cues) cut what is being said. A backlog older than
 * a few messages is dropped so announcements never lag far behind the timer.
 */
export function speak(text: string, opts: { priority?: boolean } = {}) {
  if (typeof speechSynthesis === 'undefined') return
  if (opts.priority || queued >= 3) {
    speechSynthesis.cancel()
    queued = 0
  }
  // iOS sometimes leaves the synthesis paused after the page was hidden.
  if (speechSynthesis.paused) speechSynthesis.resume()
  const u = new SpeechSynthesisUtterance(text)
  queued++
  u.onend = u.onerror = () => {
    queued = Math.max(0, queued - 1)
  }
  u.lang = 'fr-FR'
  if (frVoice) u.voice = frVoice
  u.rate = 1.05
  speechSynthesis.speak(u)
}

let lock: WakeLockSentinel | null = null
/**
 * Screen wake lock. Returns false when it could not be obtained (unsupported, low battery…)
 * so the UI can ask the user to keep the screen on. The browser releases the lock when the
 * page is hidden: call again on visibilitychange.
 */
export async function keepAwake(on: boolean): Promise<boolean> {
  try {
    if (on) {
      if (lock) return true
      if (!('wakeLock' in navigator)) return false
      lock = await navigator.wakeLock.request('screen')
      lock.addEventListener('release', () => (lock = null))
      return true
    }
    if (lock) {
      await lock.release()
      lock = null
    }
    return true
  } catch {
    return false
  }
}

/** Re-acquires the wake lock and resumes audio when the page becomes visible again. */
export function onVisible(fn: () => void) {
  const h = () => {
    if (document.visibilityState === 'visible') fn()
  }
  document.addEventListener('visibilitychange', h)
  return () => document.removeEventListener('visibilitychange', h)
}

export function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    /* ignore */
  }
}
