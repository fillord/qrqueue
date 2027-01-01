import type { TvActiveCall } from '../api/types'

export const studioModes = { both: 'ҚАЗ + РУС', kk: 'ҚАЗ', ru: 'РУС' }
export type StudioMode = keyof typeof studioModes
const modeKey = 'queue.tvStudioLanguage'
export function studioMode(): StudioMode {
  try {
    const value = localStorage.getItem(modeKey)
    if (value === 'ru' || value === 'kk') return value
  } catch { /* Restricted storage */ }
  return 'both'
}
export function saveStudioMode(mode: StudioMode) {
  try { localStorage.setItem(modeKey, mode) } catch { /* Session only */ }
}

type Call = Pick<TvActiveCall, 'display_number' | 'cabinet_label'>
function digits(group: string): string[] {
  if (group.length > 3) return [...group]
  const result = [...group.match(/^0*/)![0]]
  let n = Number(group)
  if (n >= 100) { result.push(String(n - n % 100)); n %= 100 }
  if (n >= 20) { result.push(String(n - n % 10)); n %= 10 }
  if (n) result.push(String(n))
  return result
}

export function studioClips(call: Call, mode: StudioMode): string[] | null {
  const ticket = call.display_number.trim().toUpperCase()
  if (!/^[A-Z0-9]+(?:[- ]+[A-Z0-9]+)*$/.test(ticket)) return null
  const number = ticket.match(/[A-Z]|[0-9]+/g)!.flatMap(s => /[A-Z]/.test(s) ? [s] : digits(s))
  const label = call.cabinet_label?.trim()
  const room = label?.match(/(?:^|[\s№#])(\d+)$/)?.[1]
  if (label && !room) return null
  const destination = /окно|терезе|window/i.test(label ?? '') ? 'window' : 'room'
  const sequence = ['chime']
  for (const lang of mode === 'both' ? ['kk', 'ru'] : [mode]) {
    const words = ['ticket', ...number]
    if (room) words.push(...(lang === 'kk' ? [...digits(room), destination] : [destination, ...digits(room)]))
    sequence.push(...words.map(word => lang + '/' + word))
  }
  return sequence
}

// Decode each clip once per screen. Schedule whole announcements on a single audio clock.
export class StudioVoice {
  private context?: AudioContext
  private cache = new Map<string, Promise<AudioBuffer>>()
  private tail = Promise.resolve()
  private closed = false
  private interrupt?: () => void

  unlock() {
    if (this.closed || !window.AudioContext) return
    try {
      this.context ??= new AudioContext()
      if (this.context.state === 'suspended') void this.context.resume().catch(() => {})
    } catch { /* A TV without Web Audio can still use speech synthesis. */ }
  }

  private load(ctx: AudioContext, key: string) {
    let audio = this.cache.get(key)
    if (!audio) {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 8000)
      audio = fetch('/audio/voice/' + key + '.mp3', { signal: controller.signal })
        .then(async response => {
          if (!response.ok) throw new Error('Missing clip')
          return ctx.decodeAudioData(await response.arrayBuffer())
        }).catch(error => { this.cache.delete(key); throw error })
        .finally(() => clearTimeout(timeout))
      this.cache.set(key, audio)
    }
    return audio
  }

  private async play(keys: string[]) {
    const ctx = this.context
    if (!ctx) throw new Error('No Web Audio')
    const buffers = await Promise.all(keys.map(key => this.load(ctx, key)))
    if (this.closed) return
    if (ctx.state !== 'running') throw new Error('Playback blocked')
    await new Promise<void>(resolve => {
      this.interrupt = resolve
      let at = ctx.currentTime + 0.04
      buffers.forEach((buffer, i) => {
        if (keys[i] === 'ru/ticket' && i > 1) at += 0.42
        if (keys[i] === 'ru/room' || keys[i] === 'ru/window') at += 0.18
        const node = ctx.createBufferSource()
        node.buffer = buffer
        node.connect(ctx.destination)
        if (i === buffers.length - 1) node.onended = () => resolve()
        node.start(at)
        at += buffer.duration
      })
    })
  }

  enqueue(call: Call, mode: StudioMode, fallback: (done: () => void) => void) {
    this.unlock()
    const keys = studioClips(call, mode)
    this.tail = this.tail.then(async () => {
      if (this.closed) return
      if (keys) {
        try { await this.play(keys); return } catch { /* Use the existing system voice. */ }
      }
      if (this.closed) return
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
        await this.play(['chime'])
        return
      }
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => { window.speechSynthesis.cancel(); resolve() }, 20000)
        const done = () => { clearTimeout(timer); resolve() }
        this.interrupt = () => { window.speechSynthesis.cancel(); done() }
        try { fallback(done) } catch { done() }
      })
    }).catch(() => { /* Neither audio output is available. Keep the visual call. */ })
    return this.tail
  }

  close() {
    this.closed = true
    this.interrupt?.()
    this.cache.clear()
    void this.context?.close().catch(() => {})
  }
}
