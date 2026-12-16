import { downloadZip } from 'client-zip'

export type Waveform = 'sine' | 'triangle' | 'square' | 'sawtooth'
export type NoiseType = 'white' | 'pink' | 'brown'

export const NOISE_TYPES: NoiseType[] = ['white', 'pink', 'brown']

export interface ToneSettings {
  left: number
  right: number
  volume: number // master, 0..1
  waveform: Waveform
  noise: Record<NoiseType, number> // per-layer level, 0..1
  spatial: boolean // noise layers orbit the listener in 3D (HRTF)
}

export const MIN_FREQ = 20
export const MAX_FREQ = 1500
export const SAMPLE_RATE = 44100

export function clampFreq(value: number): number {
  if (!Number.isFinite(value)) return MIN_FREQ
  return Math.min(MAX_FREQ, Math.max(MIN_FREQ, value))
}

export function cloneSettings(s: ToneSettings): ToneSettings {
  return { left: s.left, right: s.right, volume: s.volume, waveform: s.waveform, noise: { ...s.noise }, spatial: s.spatial }
}

/** Size of a 16-bit stereo WAV at {@link SAMPLE_RATE}. */
export function wavBytes(durationSec: number): number {
  return 44 + Math.round(durationSec * SAMPLE_RATE) * 4
}

export function formatBytes(bytes: number): string {
  return bytes >= 1024 ** 3
    ? `${(bytes / 1024 ** 3).toFixed(2)} GB`
    : `${(bytes / 1024 ** 2).toFixed(1)} MB`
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

/** A descriptive, filesystem-safe name such as `binaural_L200Hz_R210Hz_alpha_sine_pink-noise_5min.wav`. */
export function wavFileName(s: ToneSettings, durationSec: number): string {
  const fmt = (n: number) => String(Number(n.toFixed(2))).replace('.', '_')
  const band = bandFor(Math.abs(s.right - s.left)).name.toLowerCase()
  const noise = NOISE_TYPES.filter(t => s.noise[t] > 0).map(t => `${t}-noise`)
  const mins = fmt(durationSec / 60)
  const spatial = s.spatial && noise.length ? ['spatial'] : []
  return ['binaural', `L${fmt(s.left)}Hz`, `R${fmt(s.right)}Hz`, band, s.waveform, ...noise, ...spatial, `${mins}min`]
    .join('_') + '.wav'
}

// ---------------------------------------------------------------------------
// Noise
// ---------------------------------------------------------------------------

const NOISE_LOOP_SEC = 8
const NOISE_XFADE_SEC = 0.5
const NOISE_RMS = 0.15
const noiseCache = new Map<string, { buffer: AudioBuffer, peak: number }>()

/** One sample generator per noise colour; each call returns a new independent stream. */
function noiseGenerator(type: NoiseType): () => number {
  const white = () => Math.random() * 2 - 1
  if (type === 'white') return white
  if (type === 'pink') {
    // Paul Kellet's refined pink noise filter (-3 dB/octave).
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0
    return () => {
      const w = white()
      b0 = 0.99886 * b0 + w * 0.0555179
      b1 = 0.99332 * b1 + w * 0.0750759
      b2 = 0.969 * b2 + w * 0.153852
      b3 = 0.8665 * b3 + w * 0.3104856
      b4 = 0.55 * b4 + w * 0.5329522
      b5 = -0.7616 * b5 - w * 0.016898
      const out = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362
      b6 = w * 0.115926
      return out
    }
  }
  // Brown noise: leaky integration of white noise (-6 dB/octave).
  let last = 0
  return () => {
    last = (last + 0.02 * white()) / 1.02
    return last
  }
}

/**
 * Builds a stereo noise buffer that loops seamlessly. Each channel is generated
 * independently so the noise sounds wide and doesn't mask the binaural effect.
 * The loop seam is hidden with an equal-power crossfade, and every colour is
 * normalised to the same RMS so the level sliders feel comparable.
 */
function noiseLayer(type: NoiseType, sampleRate: number) {
  const key = `${type}@${sampleRate}`
  const cached = noiseCache.get(key)
  if (cached) return cached

  const length = Math.round(NOISE_LOOP_SEC * sampleRate)
  const fade = Math.round(NOISE_XFADE_SEC * sampleRate)
  const buffer = new AudioBuffer({ numberOfChannels: 2, length, sampleRate })
  let peak = 0

  for (let c = 0; c < 2; c++) {
    const next = noiseGenerator(type)
    for (let i = 0; i < sampleRate; i++) next() // let the filters settle
    const raw = new Float32Array(length + fade)
    for (let i = 0; i < raw.length; i++) raw[i] = next()

    // Blend the tail into the head so sample length-1 flows into sample 0.
    const out = raw.subarray(0, length)
    for (let i = 0; i < fade; i++) {
      const t = i / fade
      out[i] = raw[i]! * Math.sin((t * Math.PI) / 2) + raw[length + i]! * Math.cos((t * Math.PI) / 2)
    }

    let mean = 0
    for (let i = 0; i < length; i++) mean += out[i]!
    mean /= length
    let sumSq = 0
    for (let i = 0; i < length; i++) {
      out[i]! -= mean // remove DC offset (matters for brown noise)
      sumSq += out[i]! ** 2
    }
    const scale = NOISE_RMS / Math.sqrt(sumSq / length)
    for (let i = 0; i < length; i++) {
      out[i]! *= scale
      peak = Math.max(peak, Math.abs(out[i]!))
    }

    buffer.copyToChannel(out, c)
  }

  const layer = { buffer, peak }
  noiseCache.set(key, layer)
  return layer
}

export function noiseBuffer(type: NoiseType, sampleRate: number): AudioBuffer {
  return noiseLayer(type, sampleRate).buffer
}

// ---------------------------------------------------------------------------
// Audio graph
// ---------------------------------------------------------------------------

// Square and sawtooth waves are much louder than sine at the same gain.
function waveformGain(waveform: Waveform): number {
  return waveform === 'square' || waveform === 'sawtooth' ? 0.35 : 1
}

// ---------------------------------------------------------------------------
// Spatial noise
// ---------------------------------------------------------------------------

/**
 * Each noise layer orbits the listener's head. Units are metres-ish; the
 * listener sits at the origin facing -Z. A negative period orbits clockwise.
 * The tones are never spatialised: binaural beats need each ear to hear only
 * its own tone.
 */
export const ORBITS: Record<NoiseType, { radius: number, period: number, height: number, phase: number }> = {
  white: { radius: 2.2, period: 23, height: 0.6, phase: 0 },
  pink: { radius: 3, period: -37, height: 0, phase: (2 * Math.PI) / 3 },
  brown: { radius: 1.7, period: 53, height: -0.5, phase: (4 * Math.PI) / 3 },
}

/** Where a noise layer is `t` seconds after playback started. */
export function orbitPosition(type: NoiseType, t: number): [number, number, number] {
  const o = ORBITS[type]
  const a = (Math.sign(o.period) * 2 * Math.PI * t) / Math.abs(o.period) + o.phase
  return [o.radius * Math.sin(a), o.height, -o.radius * Math.cos(a)]
}

// HRTF folds a stereo bed into one point source; make up the lost level.
const SPATIAL_GAIN = 1.3

/**
 * Drives an AudioParam with r·sin(ωt + phase) from an oscillator, so the
 * motion runs on the audio thread (keeps going with the screen locked, and
 * renders identically offline). `t0` continues the phase for chunked renders.
 */
function lfo(ctx: BaseAudioContext, target: AudioParam, freq: number, phase: number, amp: number, t0: number) {
  const osc = new OscillatorNode(ctx, { frequency: freq })
  osc.setPeriodicWave(phasedWave(ctx, 'sine', phase + 2 * Math.PI * freq * t0))
  target.value = 0
  osc.connect(new GainNode(ctx, { gain: amp })).connect(target)
  return osc
}

function spatialPanner(ctx: BaseAudioContext, type: NoiseType, t0: number) {
  const o = ORBITS[type]
  const s = Math.sign(o.period)
  const freq = 1 / Math.abs(o.period)
  const panner = new PannerNode(ctx, {
    panningModel: 'HRTF',
    distanceModel: 'inverse',
    refDistance: 4, // no distance attenuation inside the orbits
    channelCount: 1,
    channelCountMode: 'explicit',
    positionY: o.height,
  })
  // x = r·sin(s·ωt + φ), z = -r·cos(s·ωt + φ), rewritten as positive-frequency sines.
  const lfos = [
    lfo(ctx, panner.positionX, freq, s > 0 ? o.phase : Math.PI - o.phase, o.radius, t0),
    lfo(ctx, panner.positionZ, freq, s * o.phase - Math.PI / 2, o.radius, t0),
  ]
  return { panner, lfos }
}

/**
 * Builds the graph shared by live playback and offline rendering:
 *
 *   left osc  ─┐
 *              ├─ merger (L/R) ─ toneGain ──────────────────┐
 *   right osc ─┘                                            ├─ master ─ destination
 *   noise ─ layer gain ─┬─ dry ─────────────────────────────┤
 *                       └─ HRTF panner (orbiting) ─ wet ────┘
 *
 * `spatialPaths` adds the panner branch; `s.spatial` picks dry or wet.
 */
function buildGraph(ctx: BaseAudioContext, s: ToneSettings, noiseTypes: NoiseType[], spatialPaths = s.spatial, t0 = 0) {
  const master = new GainNode(ctx, { gain: 0 })
  master.connect(ctx.destination)

  const left = new OscillatorNode(ctx, { type: s.waveform, frequency: s.left })
  const right = new OscillatorNode(ctx, { type: s.waveform, frequency: s.right })
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 })
  const toneGain = new GainNode(ctx, { gain: waveformGain(s.waveform) })
  left.connect(merger, 0, 0)
  right.connect(merger, 0, 1)
  merger.connect(toneGain).connect(master)

  const noise: Partial<Record<NoiseType, { source: AudioBufferSourceNode, gain: GainNode, dry: GainNode, wet?: GainNode }>> = {}
  const lfos: OscillatorNode[] = []
  for (const type of noiseTypes) {
    const source = new AudioBufferSourceNode(ctx, { buffer: noiseBuffer(type, ctx.sampleRate), loop: true })
    const gain = new GainNode(ctx, { gain: s.noise[type] })
    const dry = new GainNode(ctx, { gain: s.spatial ? 0 : 1 })
    source.connect(gain).connect(dry).connect(master)
    noise[type] = { source, gain, dry }
    if (spatialPaths) {
      const { panner, lfos: l } = spatialPanner(ctx, type, t0)
      const wet = new GainNode(ctx, { gain: s.spatial ? SPATIAL_GAIN : 0 })
      gain.connect(panner).connect(wet).connect(master)
      noise[type]!.wet = wet
      lfos.push(...l)
    }
  }

  const noiseSources = Object.values(noise).map(n => n.source)
  const sources = [left, right, ...noiseSources, ...lfos]
  return {
    left,
    right,
    toneGain,
    master,
    noise,
    /** `noiseOffset` resumes the noise loops mid-way (for chunked renders). */
    start: (t: number, noiseOffset = 0) => {
      for (const n of [left, right, ...lfos]) n.start(t)
      for (const n of noiseSources) n.start(t, noiseOffset % n.buffer!.duration)
    },
    stop: (t: number) => sources.forEach(n => n.stop(t)),
  }
}

export interface StereoAnalysers {
  left: AnalyserNode
  right: AnalyserNode
}

/** Real-time binaural playback through the Web Audio API. */
export class BinauralPlayer {
  private ctx: AudioContext | null = null
  private graph: ReturnType<typeof buildGraph> | null = null
  private splitter: ChannelSplitterNode | null = null
  private stereoAnalysers: StereoAnalysers | null = null
  private settings: ToneSettings
  private startedAt = 0

  constructor(settings: ToneSettings) {
    this.settings = cloneSettings(settings)
  }

  /** Per-ear analysers for visualisation; null until playback has started once. */
  get analysers(): StereoAnalysers | null {
    return this.stereoAnalysers
  }

  get sampleRate(): number {
    return this.ctx?.sampleRate ?? SAMPLE_RATE
  }

  /** Seconds since playback started, on the audio clock (drives the orbits). */
  get elapsed(): number {
    return this.graph && this.ctx ? this.ctx.currentTime - this.startedAt : 0
  }

  /** Turn the listener's head (radians, 0 = facing -Z) so spatial noise moves around them. */
  setListenerYaw(yaw: number): void {
    this.setListenerPose([0, 0, 0], [Math.sin(yaw), 0, -Math.cos(yaw)], [0, 1, 0], 0.03)
  }

  /**
   * Full head pose (position in metres relative to the orbit centre, plus
   * forward/up unit vectors) — used for WebXR head tracking.
   */
  setListenerPose(
    position: [number, number, number],
    forward: [number, number, number],
    up: [number, number, number],
    smoothing = 0.01,
  ): void {
    const l = this.ctx?.listener
    if (!l) return
    if (l.positionX) {
      const now = this.ctx!.currentTime
      const params: [AudioParam, number][] = [
        [l.positionX, position[0]], [l.positionY, position[1]], [l.positionZ, position[2]],
        [l.forwardX, forward[0]], [l.forwardY, forward[1]], [l.forwardZ, forward[2]],
        [l.upX, up[0]], [l.upY, up[1]], [l.upZ, up[2]],
      ]
      for (const [param, value] of params) param.setTargetAtTime(value, now, smoothing)
    }
    else {
      l.setPosition(...position)
      l.setOrientation(...forward, ...up)
    }
  }

  async start(): Promise<void> {
    this.ctx ??= new AudioContext()
    // 'interrupted' is Safari's state after a phone call or another app took audio.
    if (this.ctx.state !== 'running') await this.ctx.resume()
    if (this.graph) return

    if (!this.splitter) {
      this.splitter = new ChannelSplitterNode(this.ctx, { numberOfOutputs: 2 })
      const make = () => new AnalyserNode(this.ctx!, { fftSize: 4096, smoothingTimeConstant: 0.8 })
      this.stereoAnalysers = { left: make(), right: make() }
      this.splitter.connect(this.stereoAnalysers.left, 0)
      this.splitter.connect(this.stereoAnalysers.right, 1)
    }

    // Create every noise layer up front (silent if 0) so sliders work while playing.
    // Spatial branches too, so the toggle can crossfade while playing.
    const graph = buildGraph(this.ctx, this.settings, NOISE_TYPES, true)
    graph.master.connect(this.splitter)
    const now = this.ctx.currentTime
    graph.start(now)
    this.startedAt = now
    graph.master.gain.setTargetAtTime(this.settings.volume, now, 0.05) // fade in, no click
    this.graph = graph
  }

  stop(): void {
    if (!this.graph || !this.ctx) return
    const { master, left, stop } = this.graph
    const now = this.ctx.currentTime
    master.gain.cancelScheduledValues(now)
    master.gain.setTargetAtTime(0, now, 0.05)
    stop(now + 0.3)
    left.onended = () => master.disconnect()
    this.graph = null
  }

  update(settings: ToneSettings): void {
    this.settings = cloneSettings(settings)
    if (!this.graph || !this.ctx) return
    const now = this.ctx.currentTime
    const s = this.settings
    const { left, right, toneGain, master, noise } = this.graph
    left.frequency.setTargetAtTime(s.left, now, 0.02)
    right.frequency.setTargetAtTime(s.right, now, 0.02)
    if (left.type !== s.waveform) {
      left.type = s.waveform
      right.type = s.waveform
    }
    toneGain.gain.setTargetAtTime(waveformGain(s.waveform), now, 0.02)
    master.gain.setTargetAtTime(s.volume, now, 0.02)
    for (const type of NOISE_TYPES) {
      const n = noise[type]
      if (!n) continue
      n.gain.gain.setTargetAtTime(s.noise[type], now, 0.05)
      n.dry.gain.setTargetAtTime(s.spatial ? 0 : 1, now, 0.15)
      n.wet?.gain.setTargetAtTime(s.spatial ? SPATIAL_GAIN : 0, now, 0.15)
    }
  }

  async dispose(): Promise<void> {
    this.stop()
    await this.ctx?.close()
    this.ctx = null
  }
}

// ---------------------------------------------------------------------------
// Offline rendering + WAV encoding
// ---------------------------------------------------------------------------

const RENDER_CHUNK_SEC = 30

export interface RenderOptions {
  durationSec: number
  fadeSec?: number
  onProgress?: (fraction: number) => void
}

/**
 * The built-in oscillator shapes as a PeriodicWave starting at `phase` radians.
 * Uses the Fourier series from the Web Audio spec, and is normalised the same
 * way, so it sounds identical to `OscillatorNode.type`. Shifting harmonic n by
 * n·phase shifts the whole waveform, which lets each render chunk pick up
 * exactly where the previous one left off.
 */
function phasedWave(ctx: BaseAudioContext, waveform: Waveform, phase: number): PeriodicWave {
  const n = waveform === 'sine' ? 2 : 512
  const real = new Float32Array(n)
  const imag = new Float32Array(n)
  for (let k = 1; k < n; k++) {
    let b = 0
    if (waveform === 'sine') b = 1
    else if (waveform === 'square') b = k % 2 ? 4 / (k * Math.PI) : 0
    else if (waveform === 'sawtooth') b = (k % 2 ? 2 : -2) / (k * Math.PI)
    else b = (8 * Math.sin((k * Math.PI) / 2)) / (Math.PI * k) ** 2
    real[k] = b * Math.sin(k * phase)
    imag[k] = b * Math.cos(k * phase)
  }
  return new PeriodicWave(ctx, { real, imag })
}

function wavHeader(frames: number, sampleRate: number, channels: number): ArrayBuffer {
  const blockAlign = channels * 2
  const dataSize = frames * blockAlign
  const view = new DataView(new ArrayBuffer(44))
  const str = (o: number, s: string) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)))
  str(0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  view.setUint32(16, 16, true) // PCM fmt chunk size
  view.setUint16(20, 1, true) // PCM format
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * blockAlign, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true)
  str(36, 'data')
  view.setUint32(40, dataSize, true)
  return view.buffer
}

function toPcm16(buffer: AudioBuffer): Int16Array<ArrayBuffer> {
  const channels = buffer.numberOfChannels
  const data = Array.from({ length: channels }, (_, c) => buffer.getChannelData(c))
  const pcm = new Int16Array(buffer.length * channels)
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < channels; c++) {
      const s = Math.max(-1, Math.min(1, data[c]![i]!))
      pcm[i * channels + c] = s < 0 ? s * 0x8000 : s * 0x7fff
    }
  }
  return pcm
}

/**
 * Renders the mix (much faster than real time) as 16-bit PCM stereo WAV bytes:
 * the header, then one chunk per 30 seconds of audio. Rendering in chunks keeps
 * memory flat no matter the length; oscillator phase and noise position carry
 * across chunk boundaries so the joins are seamless. Total size is
 * {@link wavBytes}.
 */
async function* wavChunks(settings: ToneSettings, opts: RenderOptions): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  const s = cloneSettings(settings)
  const sr = SAMPLE_RATE
  const duration = opts.durationSec
  const fade = Math.min(opts.fadeSec ?? 3, duration / 4)
  const totalFrames = Math.round(duration * sr)
  const chunkFrames = RENDER_CHUNK_SEC * sr
  const noiseTypes = NOISE_TYPES.filter(t => s.noise[t] > 0)
  const report = opts.onProgress ?? (() => {})

  // Worst-case peak of the mix before the master gain. If tones plus noise
  // could clip, turn the whole file down just enough (never up).
  // HRTF filtering can raise peaks a little, so allow extra headroom when spatial.
  const noiseHeadroom = s.spatial ? SPATIAL_GAIN * 1.5 : 1
  const bound = waveformGain(s.waveform)
    + noiseTypes.reduce((sum, t) => sum + s.noise[t] * noiseLayer(t, sr).peak, 0) * noiseHeadroom
  const level = Math.min(s.volume, 0.98 / bound)
  const envelope = (t: number) =>
    level * Math.min(1, t / fade, (duration - t) / fade)

  yield new Uint8Array(wavHeader(totalFrames, sr, 2))

  for (let start = 0; start < totalFrames; start += chunkFrames) {
    const frames = Math.min(chunkFrames, totalFrames - start)
    const t0 = start / sr
    const t1 = (start + frames) / sr
    const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: frames, sampleRate: sr })
    const graph = buildGraph(ctx, s, noiseTypes, s.spatial, t0)

    graph.left.setPeriodicWave(phasedWave(ctx, s.waveform, 2 * Math.PI * ((s.left * t0) % 1)))
    graph.right.setPeriodicWave(phasedWave(ctx, s.waveform, 2 * Math.PI * ((s.right * t0) % 1)))
    graph.start(0, t0)

    // Fade in/out envelope, expressed in this chunk's local time.
    const g = graph.master.gain
    g.setValueAtTime(envelope(t0), 0)
    for (const bp of [fade, duration - fade]) {
      if (bp > t0 && bp < t1) g.linearRampToValueAtTime(envelope(bp), bp - t0)
    }
    g.linearRampToValueAtTime(envelope(t1), t1 - t0)

    const pcm = toPcm16(await ctx.startRendering())
    report((start + frames) / totalFrames)
    yield new Uint8Array(pcm.buffer)
  }
}

/** Renders a complete WAV file. */
export async function renderWav(settings: ToneSettings, opts: RenderOptions): Promise<Blob> {
  const parts: Uint8Array<ArrayBuffer>[] = []
  for await (const chunk of wavChunks(settings, opts)) parts.push(chunk)
  return assertReadable(new Blob(parts, { type: 'audio/wav' }))
}

/**
 * Browsers spill large Blobs to disk and silently cap how much they will
 * store (it shrinks when the disk is nearly full). Reading the last bytes
 * surfaces that failure here instead of as a broken download.
 */
async function assertReadable(blob: Blob): Promise<Blob> {
  try {
    await blob.slice(Math.max(0, blob.size - 4)).arrayBuffer()
    return blob
  }
  catch {
    throw new Error(
      `Your browser couldn't store a ${formatBytes(blob.size)} file. Free up some disk space or choose a shorter length.`,
    )
  }
}

// ---------------------------------------------------------------------------
// Batch export
// ---------------------------------------------------------------------------

export interface BatchItem {
  id: number
  label: string
  settings: ToneSettings
}

/**
 * Bundles the items into a single ZIP (stored, not compressed: WAV barely
 * compresses and deflate would just add time). Each WAV is rendered lazily and
 * streamed straight into the ZIP, so only the finished ZIP is ever held in full.
 */
export async function renderBatchZip(
  items: BatchItem[],
  opts: RenderOptions & { onItem?: (index: number) => void },
): Promise<Blob> {
  const used = new Map<string, number>()
  const size = wavBytes(opts.durationSec)

  async function* entries() {
    for (const [i, item] of items.entries()) {
      opts.onItem?.(i)
      let name = wavFileName(item.settings, opts.durationSec)
      const n = (used.get(name) ?? 0) + 1
      used.set(name, n)
      if (n > 1) name = name.replace(/\.wav$/, `_${n}.wav`)

      yield {
        name,
        size,
        lastModified: new Date(),
        input: wavChunks(item.settings, {
          ...opts,
          onProgress: f => opts.onProgress?.((i + f) / items.length),
        }),
      }
    }
  }

  // Collect the stream ourselves rather than calling Response.blob(): Chrome
  // backs large response blobs with disk and fails outright when disk is low.
  const chunks: Uint8Array<ArrayBuffer>[] = []
  try {
    const reader = downloadZip(entries()).body!.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value as Uint8Array<ArrayBuffer>)
    }
  }
  catch {
    throw new Error(
      `Your browser couldn't store a ${formatBytes(items.length * size)} ZIP. Free up some disk space, or export fewer or shorter tracks.`,
    )
  }
  return assertReadable(new Blob(chunks, { type: 'application/zip' }))
}
