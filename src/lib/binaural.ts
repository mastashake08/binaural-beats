export type Waveform = 'sine' | 'triangle' | 'square' | 'sawtooth'

export interface ToneSettings {
  left: number
  right: number
  volume: number // 0..1
  waveform: Waveform
}

export const MIN_FREQ = 20
export const MAX_FREQ = 1500

export function clampFreq(value: number): number {
  if (!Number.isFinite(value)) return MIN_FREQ
  return Math.min(MAX_FREQ, Math.max(MIN_FREQ, value))
}

export interface Band {
  name: string
  range: string
  description: string
}

export function bandFor(beat: number): Band {
  if (beat < 4) return { name: 'Delta', range: '0.5–4 Hz', description: 'Deep sleep, restoration' }
  if (beat < 8) return { name: 'Theta', range: '4–8 Hz', description: 'Meditation, creativity' }
  if (beat < 13) return { name: 'Alpha', range: '8–13 Hz', description: 'Relaxed focus, calm' }
  if (beat < 30) return { name: 'Beta', range: '13–30 Hz', description: 'Alertness, active thinking' }
  return { name: 'Gamma', range: '30+ Hz', description: 'High-level processing' }
}

/**
 * Builds the stereo graph shared by live playback and offline rendering:
 * left oscillator -> merger input 0 (left), right oscillator -> merger input 1 (right),
 * merger -> master gain -> destination.
 */
function buildGraph(ctx: BaseAudioContext, s: ToneSettings) {
  const left = new OscillatorNode(ctx, { type: s.waveform, frequency: s.left })
  const right = new OscillatorNode(ctx, { type: s.waveform, frequency: s.right })
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
  const gain = new GainNode(ctx, { gain: 0 })

  left.connect(merger, 0, 0)
  right.connect(merger, 0, 1)
  merger.connect(gain).connect(ctx.destination)

  return { left, right, gain }
}

// Square and sawtooth waves are much louder than sine at the same gain.
function waveformGain(waveform: Waveform): number {
  return waveform === 'square' || waveform === 'sawtooth' ? 0.35 : 1
}

/** Real-time binaural playback through the Web Audio API. */
export class BinauralPlayer {
  private ctx: AudioContext | null = null
  private nodes: ReturnType<typeof buildGraph> | null = null
  private settings: ToneSettings

  constructor(settings: ToneSettings) {
    this.settings = { ...settings }
  }

  get playing(): boolean {
    return this.nodes !== null
  }

  async start(): Promise<void> {
    if (this.nodes) return
    this.ctx ??= new AudioContext()
    if (this.ctx.state === 'suspended') await this.ctx.resume()

    const nodes = buildGraph(this.ctx, this.settings)
    const now = this.ctx.currentTime
    nodes.left.start(now)
    nodes.right.start(now)
    // Short fade in to avoid a click.
    nodes.gain.gain.setTargetAtTime(this.targetGain(), now, 0.05)
    this.nodes = nodes
  }

  stop(): void {
    if (!this.nodes || !this.ctx) return
    const { left, right, gain } = this.nodes
    const now = this.ctx.currentTime
    gain.gain.cancelScheduledValues(now)
    gain.gain.setTargetAtTime(0, now, 0.05)
    left.stop(now + 0.3)
    right.stop(now + 0.3)
    left.onended = () => gain.disconnect()
    this.nodes = null
  }

  update(settings: Partial<ToneSettings>): void {
    this.settings = { ...this.settings, ...settings }
    if (!this.nodes || !this.ctx) return
    const now = this.ctx.currentTime
    const { left, right, gain } = this.nodes
    left.frequency.setTargetAtTime(this.settings.left, now, 0.02)
    right.frequency.setTargetAtTime(this.settings.right, now, 0.02)
    if (left.type !== this.settings.waveform) {
      left.type = this.settings.waveform
      right.type = this.settings.waveform
    }
    gain.gain.setTargetAtTime(this.targetGain(), now, 0.02)
  }

  async dispose(): Promise<void> {
    this.stop()
    await this.ctx?.close()
    this.ctx = null
  }

  private targetGain(): number {
    return this.settings.volume * waveformGain(this.settings.waveform)
  }
}

export interface RenderOptions extends ToneSettings {
  durationSec: number
  sampleRate?: number
  fadeSec?: number
  onProgress?: (fraction: number) => void
}

/**
 * Renders the binaural tone offline (faster than real time) and encodes it as a
 * 16-bit PCM stereo WAV file.
 */
export async function renderWav(opts: RenderOptions): Promise<Blob> {
  const sampleRate = opts.sampleRate ?? 44100
  const fade = opts.fadeSec ?? 3
  const length = Math.round(opts.durationSec * sampleRate)
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length, sampleRate })

  const { left, right, gain } = buildGraph(ctx, opts)
  const peak = opts.volume * waveformGain(opts.waveform)
  gain.gain.setValueAtTime(0, 0)
  gain.gain.linearRampToValueAtTime(peak, fade)
  gain.gain.setValueAtTime(peak, opts.durationSec - fade)
  gain.gain.linearRampToValueAtTime(0, opts.durationSec)
  left.start(0)
  right.start(0)

  // Rendering is ~80% of the work; use suspend points to report progress.
  const report = opts.onProgress ?? (() => {})
  const step = 10
  for (let t = step; t < opts.durationSec; t += step) {
    try {
      ctx.suspend(t).then(() => {
        report((t / opts.durationSec) * 0.8)
        ctx.resume()
      })
    } catch {
      break // suspend() unsupported; render without progress updates
    }
  }

  const buffer = await ctx.startRendering()
  report(0.8)
  const blob = await encodeWav(buffer, (f) => report(0.8 + f * 0.2))
  report(1)
  return blob
}

async function encodeWav(buffer: AudioBuffer, onProgress: (f: number) => void): Promise<Blob> {
  const channels = buffer.numberOfChannels
  const frames = buffer.length
  const bytesPerSample = 2
  const blockAlign = channels * bytesPerSample
  const dataSize = frames * blockAlign
  const out = new ArrayBuffer(44 + dataSize)
  const view = new DataView(out)

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i))
  }

  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, channels, true)
  view.setUint32(24, buffer.sampleRate, true)
  view.setUint32(28, buffer.sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, bytesPerSample * 8, true)
  writeStr(36, 'data')
  view.setUint32(40, dataSize, true)

  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c))
  const pcm = new Int16Array(out, 44)
  const chunk = buffer.sampleRate * 10
  for (let start = 0; start < frames; start += chunk) {
    const end = Math.min(frames, start + chunk)
    for (let i = start; i < end; i++) {
      for (let c = 0; c < channels; c++) {
        const s = Math.max(-1, Math.min(1, data[c]![i]!))
        pcm[i * channels + c] = s < 0 ? s * 0x8000 : s * 0x7fff
      }
    }
    onProgress(end / frames)
    await new Promise((r) => setTimeout(r)) // keep the UI responsive
  }

  return new Blob([out], { type: 'audio/wav' })
}
