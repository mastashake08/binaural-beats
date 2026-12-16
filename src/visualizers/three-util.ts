import * as THREE from 'three'
import type { AudioFrame } from './frame'
import type { PaletteState } from './palette'

export interface SubScene {
  group: THREE.Group
  camera: [number, number, number]
  /** Where the camera looks (defaults to the origin). */
  target?: [number, number, number]
  /** Where the scene sits in an XR session, in metres from the floor at the user's start point. */
  xr: { position: [number, number, number], scale: number }
  /** Adjust for XR (e.g. hide the head — in VR you are the head). */
  setXR?: (on: boolean, ar: boolean) => void
  update: (f: AudioFrame) => void
  dispose: () => void
}

/** In XR the orbit centre (and audio origin) sits at standing head height. */
export const XR_HEAD_HEIGHT = 1.6

export const color = (p: PaletteState, t: number, out = new THREE.Color()) => {
  const [h, s, l] = p.hsl(t)
  return out.setHSL(h / 360, s / 100, l / 100)
}

/** Soft round sprite for glows. */
export function glowTexture(): THREE.Texture {
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32)
  grad.addColorStop(0, 'rgba(255,255,255,1)')
  grad.addColorStop(0.3, 'rgba(255,255,255,0.5)')
  grad.addColorStop(1, 'rgba(255,255,255,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 64, 64)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Disposes every geometry and material under a group (textures are shared and left alone). */
export function disposeGroup(group: THREE.Object3D) {
  group.traverse((o) => {
    const mesh = o as THREE.Mesh
    mesh.geometry?.dispose()
    const m = mesh.material
    if (Array.isArray(m)) m.forEach(x => x.dispose())
    else m?.dispose()
  })
}

/** Random stars on a distant shell, for scenes that need a sky. */
export function starfield(count = 1200, inner = 14, outer = 30): THREE.Points {
  const pos = new Float32Array(count * 3)
  const v = new THREE.Vector3()
  for (let i = 0; i < pos.length; i += 3) {
    v.randomDirection().multiplyScalar(inner + Math.random() * (outer - inner))
    pos[i] = v.x
    pos[i + 1] = v.y
    pos[i + 2] = v.z
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  return new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.06, color: 0xcfd6ff, transparent: true, opacity: 0.6 }))
}

/** Beat rate slowed to something the eye can follow (≤ 3 Hz). */
export const visibleBeat = (beat: number) => Math.min(Math.max(beat, 0.25), 3)
