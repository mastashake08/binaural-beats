import type { PaletteState } from './palette'

/** Everything a visualizer needs for one animation frame. */
export interface AudioFrame {
  timeL: Float32Array<ArrayBuffer>
  timeR: Float32Array<ArrayBuffer>
  freqL: Uint8Array<ArrayBuffer>
  freqR: Uint8Array<ArrayBuffer>
  /** Auto-gain so quiet mixes still move the visuals (0 when silent). */
  gain: number
  /** RMS of the summed signal after auto-gain, 0..1 — swells and fades at the beat rate. */
  pulse: number
  /** Per-ear RMS after auto-gain, 0..1. */
  levelL: number
  levelR: number
  /** Peak level 0..1 of log-spaced band i of `count` for the given spectrum. */
  band: (i: number, count: number, data: Uint8Array) => number
  palette: PaletteState
  /** Wall-clock seconds, for idle animation. */
  now: number
  /** Seconds since playback started on the audio clock (0 when stopped). */
  elapsed: number
  playing: boolean
  left: number
  right: number
  beat: number
  spatial: boolean
  noise: Record<'white' | 'pink' | 'brown', number>
}
