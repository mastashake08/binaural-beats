import type { NoiseType, ToneSettings } from './binaural'

export interface Preset {
  name: string
  beat: number
  carrier: number
  hint: string
}

export const PRESETS: Preset[] = [
  { name: 'Delta', beat: 2, carrier: 100, hint: 'Sleep' },
  { name: 'Theta', beat: 6, carrier: 200, hint: 'Meditate' },
  { name: 'Alpha', beat: 10, carrier: 200, hint: 'Relax' },
  { name: 'Beta', beat: 18, carrier: 220, hint: 'Focus' },
  { name: 'Gamma', beat: 40, carrier: 300, hint: 'Peak' },
]

export function matchPreset(s: Pick<ToneSettings, 'left' | 'right'>): Preset | undefined {
  return PRESETS.find(p => p.carrier === s.left && p.carrier + p.beat === s.right)
}

export const NOISE_INFO: Record<NoiseType, { label: string, description: string }> = {
  white: { label: 'White noise', description: 'Bright, even hiss — masks speech and clatter' },
  pink: { label: 'Pink noise', description: 'Softer and balanced, like steady rain' },
  brown: { label: 'Brown noise', description: 'Deep rumble, like a waterfall or distant surf' },
}

/** Download lengths offered in the UI, in minutes. */
export const DURATIONS_MIN = [1, 5, 10, 15, 20, 30, 45, 60]
