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
function pickVoice() {
  if (typeof speechSynthesis === 'undefined') return
  frVoice = speechSynthesis.getVoices().find((v) => v.lang.toLowerCase().startsWith('fr'))
}
if (typeof speechSynthesis !== 'undefined') {
  pickVoice()
  speechSynthesis.onvoiceschanged = pickVoice
}

export function speak(text: string) {
  if (typeof speechSynthesis === 'undefined') return
  speechSynthesis.cancel()
  const u = new SpeechSynthesisUtterance(text)
  u.lang = 'fr-FR'
  if (frVoice) u.voice = frVoice
  u.rate = 1.05
  speechSynthesis.speak(u)
}

let lock: WakeLockSentinel | null = null
export async function keepAwake(on: boolean) {
  try {
    if (on && 'wakeLock' in navigator && !lock) {
      lock = await navigator.wakeLock.request('screen')
      lock.addEventListener('release', () => (lock = null))
    } else if (!on && lock) {
      await lock.release()
      lock = null
    }
  } catch {
    /* not supported */
  }
}

export function vibrate(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern)
  } catch {
    /* ignore */
  }
}
