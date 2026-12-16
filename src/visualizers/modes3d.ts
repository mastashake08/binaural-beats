// Kept free of three.js imports so the style picker can list 3D scenes
// without downloading the 3D chunk.

export type Mode3D =
  | 'spatial'
  | 'helix'
  | 'sphere'
  | 'galaxy'
  | 'lattice'
  | 'wormhole'
  | 'aurora'
  | 'pool'
  | 'terrain'

export const MODES_3D: { value: Mode3D, label: string }[] = [
  { value: 'spatial', label: 'Spatial field' },
  { value: 'helix', label: 'Binaural helix' },
  { value: 'sphere', label: 'Particle sphere' },
  { value: 'galaxy', label: 'Galaxy' },
  { value: 'lattice', label: 'Crystal lattice' },
  { value: 'wormhole', label: 'Wormhole' },
  { value: 'aurora', label: 'Aurora' },
  { value: 'pool', label: 'Interference pool' },
  { value: 'terrain', label: 'Spectrum terrain' },
]
