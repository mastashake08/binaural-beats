import * as THREE from 'three'
import type { AudioFrame } from './frame'
import { color, disposeGroup, starfield, visibleBeat, type SubScene } from './three-util'

const additive = { blending: THREE.AdditiveBlending, depthWrite: false, transparent: true } as const

/** Mean band level over a range of `count` log bands, both ears. */
function bandAvg(f: AudioFrame, from: number, to: number, count: number) {
  if (!f.gain) return 0
  let sum = 0
  for (let i = from; i < to; i++) sum += Math.max(f.band(i, count, f.freqL), f.band(i, count, f.freqR))
  return sum / (to - from)
}

// ---------------------------------------------------------------------------

/**
 * One strand per ear. The right strand has one extra turn, so the two cross
 * at a handful of points; it also spins ahead by the beat, which makes those
 * crossing points slide along the helix at the beat rate. Rungs light up
 * where the strands meet.
 */
export function helixScene(glow: THREE.Texture): SubScene {
  const group = new THREE.Group()
  const N = 520
  const turns = 5
  const height = 6
  const strands = [0, 1].map((side) => {
    const pos = new Float32Array(N * 3)
    const col = new Float32Array(N * 3)
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, ...additive }))
    const dots = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.09, map: glow, vertexColors: true, ...additive }))
    group.add(line, dots)
    return { pos, col, geo, side }
  })

  const RUNGS = 48
  const rungPos = new Float32Array(RUNGS * 2 * 3)
  const rungCol = new Float32Array(RUNGS * 2 * 3)
  const rungGeo = new THREE.BufferGeometry()
  rungGeo.setAttribute('position', new THREE.BufferAttribute(rungPos, 3))
  rungGeo.setAttribute('color', new THREE.BufferAttribute(rungCol, 3))
  group.add(new THREE.LineSegments(rungGeo, new THREE.LineBasicMaterial({ vertexColors: true, ...additive })))
  group.add(starfield())

  const c = new THREE.Color()
  let phaseL = 0
  let phaseR = 0
  let last = 0
  const at = (side: number, u: number, f: AudioFrame) => {
    const data = side ? f.timeR : f.timeL
    const level = side ? f.levelR : f.levelL
    const wobble = data[Math.floor(u * 1023)]! * f.gain * 0.25
    const theta = u * (turns + side) * Math.PI * 2 + (side ? phaseR : phaseL)
    const r = 0.9 + level * 0.35 + wobble
    return [r * Math.cos(theta), (u - 0.5) * height, r * Math.sin(theta)] as const
  }

  return {
    group,
    camera: [0, 0.5, 7],
    xr: { position: [0, 1.4, -2], scale: 0.35 },
    update(f) {
      const dt = Math.min(0.1, f.now - (last || f.now))
      last = f.now
      phaseL += dt * 0.8
      phaseR += dt * (0.8 + Math.PI * visibleBeat(f.beat) * (f.playing ? 1 : 0.2))
      for (const s of strands) {
        for (let i = 0; i < N; i++) {
          const u = i / (N - 1)
          const [x, y, z] = at(s.side, u, f)
          s.pos.set([x, y, z], i * 3)
          color(f.palette, s.side ? 0.75 + u * 0.25 : u * 0.25, c).multiplyScalar(0.5 + (s.side ? f.levelR : f.levelL))
          s.col.set([c.r, c.g, c.b], i * 3)
        }
        s.geo.attributes.position!.needsUpdate = true
        s.geo.attributes.color!.needsUpdate = true
      }
      for (let k = 0; k < RUNGS; k++) {
        const u = (k + 0.5) / RUNGS
        const a = at(0, u, f)
        const b = at(1, u, f)
        rungPos.set([...a, ...b], k * 6)
        // Brightest where the strands are close (in phase).
        const near = 1 - Math.min(1, Math.hypot(a[0] - b[0], a[2] - b[2]) / 2)
        color(f.palette, 0.5, c).multiplyScalar(0.08 + near ** 2 * (0.6 + f.pulse))
        rungCol.set([c.r, c.g, c.b, c.r, c.g, c.b], k * 6)
      }
      rungGeo.attributes.position!.needsUpdate = true
      rungGeo.attributes.color!.needsUpdate = true
      group.rotation.y = f.now * 0.12
    },
    dispose: () => disposeGroup(group),
  }
}

// ---------------------------------------------------------------------------

/** Rings fly toward you; speed follows the beat, size follows the spectrum. */
export function wormholeScene(): SubScene {
  const group = new THREE.Group()
  const RINGS = 42
  const SPACING = 1.4
  const LENGTH = RINGS * SPACING
  const ringGeo = new THREE.TorusGeometry(2, 0.035, 6, 72)
  const rings = Array.from({ length: RINGS }, (_, i) => {
    const mesh = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ ...additive }))
    mesh.position.z = -i * SPACING
    mesh.userData = { hue: Math.random(), band: i % 24, spin: (Math.random() - 0.5) * 0.6 }
    group.add(mesh)
    return mesh
  })

  const STREAKS = 900
  const sPos = new Float32Array(STREAKS * 3)
  const sGeo = new THREE.BufferGeometry()
  for (let i = 0; i < STREAKS; i++) {
    const a = Math.random() * Math.PI * 2
    const r = 2.2 + Math.random() * 1.5
    sPos.set([Math.cos(a) * r, Math.sin(a) * r, -Math.random() * LENGTH], i * 3)
  }
  sGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3))
  const streakMat = new THREE.PointsMaterial({ size: 0.05, ...additive })
  group.add(new THREE.Points(sGeo, streakMat))

  let last = 0
  let inXR = false
  const front = 4
  return {
    group,
    camera: [0, 0, 6],
    target: [0, 0, -10],
    xr: { position: [0, 1.6, -1.5], scale: 0.5 },
    // Moving surroundings can cause motion sickness in a headset: go slower there.
    setXR(on) {
      inXR = on
    },
    update(f) {
      const dt = Math.min(0.1, f.now - (last || f.now))
      last = f.now
      const speed = (f.playing ? 2 + visibleBeat(f.beat) * 1.5 + f.pulse * 3 : 0.6) * (inXR ? 0.35 : 1)
      for (const ring of rings) {
        ring.position.z += speed * dt
        if (ring.position.z > front) {
          ring.position.z -= LENGTH
          ring.userData.hue = Math.random()
        }
        const level = f.gain ? Math.max(f.band(ring.userData.band, 24, f.freqL), f.band(ring.userData.band, 24, f.freqR)) : 0
        ring.scale.setScalar(0.8 + level * 0.6)
        ring.rotation.z += ring.userData.spin * dt
        const mat = ring.material as THREE.MeshBasicMaterial
        color(f.palette, ring.userData.hue, mat.color)
        // Fade in from the far end and out as it passes you.
        const d = (front - ring.position.z) / LENGTH
        mat.opacity = Math.min(1, d * 6) * Math.min(1, (1 - d) * 3) * (0.35 + level)
      }
      for (let i = 0; i < STREAKS; i++) {
        let z = sPos[i * 3 + 2]! + speed * dt * 1.6
        if (z > front) z -= LENGTH
        sPos[i * 3 + 2] = z
      }
      sGeo.attributes.position!.needsUpdate = true
      color(f.palette, 0.5, streakMat.color)
    },
    dispose() {
      disposeGroup(group)
      ringGeo.dispose()
    },
  }
}

// ---------------------------------------------------------------------------

/** A spiral galaxy: inner stars orbit faster; arms brighten with the spectrum. */
export function galaxyScene(glow: THREE.Texture): SubScene {
  const group = new THREE.Group()
  const STARS = 9000
  const ARMS = 3
  const radius = new Float32Array(STARS)
  const angle = new Float32Array(STARS)
  const height = new Float32Array(STARS)
  const tint = new Float32Array(STARS)
  for (let i = 0; i < STARS; i++) {
    const r = Math.random() ** 1.6 * 4
    const arm = (i % ARMS) * ((Math.PI * 2) / ARMS)
    const scatter = (Math.random() - 0.5) * (0.4 + r * 0.25)
    radius[i] = r
    angle[i] = arm + r * 1.1 + scatter
    height[i] = (Math.random() - 0.5) * 0.25 * Math.exp(-r * 0.4)
    tint[i] = Math.random() * 0.15
  }
  const pos = new Float32Array(STARS * 3)
  const col = new Float32Array(STARS * 3)
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  group.add(new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.045, map: glow, vertexColors: true, ...additive })))

  const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, ...additive }))
  group.add(core, starfield(800))

  const BANDS = 32
  const levels = new Float32Array(BANDS)
  const c = new THREE.Color()
  let last = 0
  return {
    group,
    camera: [0, 3.5, 5.5],
    xr: { position: [0, 1.1, -2.4], scale: 0.4 },
    update(f) {
      const dt = Math.min(0.1, f.now - (last || f.now))
      last = f.now
      for (let b = 0; b < BANDS; b++) levels[b] = f.gain ? Math.max(f.band(b, BANDS, f.freqL), f.band(b, BANDS, f.freqR)) : 0
      const spin = 0.15 + f.pulse * 0.4
      for (let i = 0; i < STARS; i++) {
        const r = radius[i]!
        angle[i]! += (dt * spin) / (0.4 + r * 0.6) // differential rotation
        const a = angle[i]!
        // Bass near the core, treble at the rim.
        const level = levels[Math.min(BANDS - 1, Math.floor((r / 4) * BANDS))]!
        pos[i * 3] = Math.cos(a) * r
        pos[i * 3 + 1] = height[i]! * (1 + level * 2)
        pos[i * 3 + 2] = Math.sin(a) * r
        color(f.palette, (r / 4) * 0.9 + tint[i]!, c).multiplyScalar(0.25 + level * 1.1)
        col[i * 3] = c.r
        col[i * 3 + 1] = c.g
        col[i * 3 + 2] = c.b
      }
      geo.attributes.position!.needsUpdate = true
      geo.attributes.color!.needsUpdate = true
      core.scale.setScalar(1.2 + f.pulse * 1.8)
      color(f.palette, 0.05, (core.material as THREE.SpriteMaterial).color)
      group.rotation.x = Math.sin(f.now * 0.05) * 0.15
    },
    dispose: () => disposeGroup(group),
  }
}

// ---------------------------------------------------------------------------

/** 1,331 crystals; ripples spread from the centre at the beat rate. */
export function latticeScene(): SubScene {
  const group = new THREE.Group()
  const SIDE = 11
  const COUNT = SIDE ** 3
  const STEP = 0.42
  const geo = new THREE.OctahedronGeometry(0.11)
  // Normal blending: with additive, crystals lined up behind each other stack
  // into white streaks along the diagonals.
  const mat = new THREE.MeshBasicMaterial({ wireframe: true })
  const mesh = new THREE.InstancedMesh(geo, mat, COUNT)
  group.add(mesh)

  const home: THREE.Vector3[] = []
  const dist = new Float32Array(COUNT)
  const half = ((SIDE - 1) * STEP) / 2
  let maxD = 0
  for (let x = 0; x < SIDE; x++) {
    for (let y = 0; y < SIDE; y++) {
      for (let z = 0; z < SIDE; z++) {
        const v = new THREE.Vector3(x * STEP - half, y * STEP - half, z * STEP - half)
        dist[home.length] = v.length()
        maxD = Math.max(maxD, v.length())
        home.push(v)
      }
    }
  }

  const BANDS = 16
  const m = new THREE.Matrix4()
  const q = new THREE.Quaternion()
  const e = new THREE.Euler()
  const s = new THREE.Vector3()
  const c = new THREE.Color()
  let wave = 0
  let last = 0
  return {
    group,
    camera: [4.5, 3.2, 5.5],
    xr: { position: [0, 1.4, -2.2], scale: 0.35 },
    update(f) {
      const dt = Math.min(0.1, f.now - (last || f.now))
      last = f.now
      wave += dt * Math.PI * 2 * visibleBeat(f.beat)
      for (let i = 0; i < COUNT; i++) {
        const d = dist[i]! / maxD
        const level = f.gain ? f.band(Math.floor(d * (BANDS - 1)), BANDS, i % 2 ? f.freqR : f.freqL) : 0
        const ripple = Math.max(0, Math.sin(d * 12 - wave))
        const scale = 0.2 + level * 0.8 + ripple * (0.2 + f.pulse * 0.5)
        e.set(f.now * 0.3 + d * 3, f.now * 0.2, 0)
        q.setFromEuler(e)
        s.setScalar(scale)
        m.compose(home[i]!, q, s)
        mesh.setMatrixAt(i, m)
        color(f.palette, d * 0.85 + ripple * 0.15, c).multiplyScalar(0.3 + level * 0.5 + ripple * 0.4)
        mesh.setColorAt(i, c)
      }
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
      group.rotation.y = f.now * 0.08
    },
    dispose: () => disposeGroup(group),
  }
}

// ---------------------------------------------------------------------------

/** Curtains of light overhead, each driven by part of the spectrum. */
export function auroraScene(): SubScene {
  const group = new THREE.Group()
  const CURTAINS = 4
  const SEG = 160
  const curtains = Array.from({ length: CURTAINS }, (_, k) => {
    const geo = new THREE.PlaneGeometry(18, 3.2, SEG, 8)
    const pos = geo.getAttribute('position') as THREE.BufferAttribute
    const base = Float32Array.from(pos.array as Float32Array)
    const col = new Float32Array(pos.count * 3)
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, ...additive }))
    mesh.position.set(0, 3.4 + k * 0.6, -1.5 - k * 1.8)
    group.add(mesh)
    return { geo, pos, base, col, k }
  })
  group.add(starfield(1500, 12, 25))

  const c = new THREE.Color()
  return {
    group,
    camera: [0, -1.5, 5],
    target: [0, 3.6, -3],
    xr: { position: [0, -0.4, -0.5], scale: 0.7 },
    update(f) {
      for (const cu of curtains) {
        const level = bandAvg(f, cu.k * 8, cu.k * 8 + 8, 32)
        const data = cu.k % 2 ? f.timeR : f.timeL
        for (let i = 0; i < cu.pos.count; i++) {
          const x = cu.base[i * 3]!
          const y = cu.base[i * 3 + 1]!
          const u = (x + 9) / 18
          const v = (y + 1.6) / 3.2 // 0 bottom → 1 top
          const flow = Math.sin(x * 0.45 + f.now * (0.5 + cu.k * 0.15) + cu.k)
            + Math.sin(x * 1.3 - f.now * 0.8) * 0.35
          const shimmer = data[Math.floor(u * 2047)]! * f.gain * 0.35
          cu.pos.setZ(i, flow * (1 + level * 1.5) + shimmer)
          cu.pos.setY(i, y + Math.sin(x * 0.7 + f.now * 0.6) * 0.25 * v)
          // Bright lower edge fading to nothing at the top, like real aurora.
          const bright = (1 - v) ** 1.8 * (0.07 + level * 0.45 + f.pulse * 0.12)
          color(f.palette, (u * 0.6 + cu.k * 0.12 + v * 0.2) % 1, c).multiplyScalar(bright)
          cu.col[i * 3] = c.r
          cu.col[i * 3 + 1] = c.g
          cu.col[i * 3 + 2] = c.b
        }
        cu.pos.needsUpdate = true
        cu.geo.attributes.color!.needsUpdate = true
      }
    },
    dispose: () => disposeGroup(group),
  }
}

// ---------------------------------------------------------------------------

/**
 * The 3D twin of the 2D interference view: a pool with one wave source per
 * ear. Their frequencies differ by the beat, so the interference pattern
 * drifts at exactly the beat rate.
 */
export function poolScene(glow: THREE.Texture): SubScene {
  const group = new THREE.Group()
  const RES = 120
  const SIZE = 8
  const geo = new THREE.PlaneGeometry(SIZE, SIZE, RES, RES)
  geo.rotateX(-Math.PI / 2)
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const col = new Float32Array(pos.count * 3)
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  const sources = [new THREE.Vector2(-1.6, 0), new THREE.Vector2(1.6, 0)]
  const d1 = new Float32Array(pos.count)
  const d2 = new Float32Array(pos.count)
  const edge = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const z = pos.getZ(i)
    d1[i] = Math.hypot(x - sources[0]!.x, z - sources[0]!.y)
    d2[i] = Math.hypot(x - sources[1]!.x, z - sources[1]!.y)
    edge[i] = Math.max(0, 1 - Math.hypot(x, z) / (SIZE / 2)) // fade towards the rim
  }
  const surface = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, wireframe: true, ...additive }))
  group.add(surface)

  const beacons = sources.map((s) => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, ...additive }))
    sprite.position.set(s.x, 0.4, s.y)
    group.add(sprite)
    return sprite
  })

  const c = new THREE.Color()
  const k = 3.2
  return {
    group,
    camera: [0, 4, 5.5],
    xr: { position: [0, 0.75, -2.2], scale: 0.3 },
    update(f) {
      const t = f.now
      const wL = Math.PI * 2 * 0.6
      const wR = Math.PI * 2 * (0.6 + Math.min(f.beat, 40))
      const aL = f.playing ? 0.12 + f.levelL * 0.18 : 0.06
      const aR = f.playing ? 0.12 + f.levelR * 0.18 : 0.06
      for (let i = 0; i < pos.count; i++) {
        const h = (aL * Math.cos(k * d1[i]! - wL * t) / (1 + d1[i]! * 0.3)
          + aR * Math.cos(k * d2[i]! - wR * t) / (1 + d2[i]! * 0.3)) * edge[i]!
        pos.setY(i, h)
        color(f.palette, 0.5 + h * 2, c).multiplyScalar((0.15 + Math.abs(h) * 4) * edge[i]!)
        col[i * 3] = c.r
        col[i * 3 + 1] = c.g
        col[i * 3 + 2] = c.b
      }
      pos.needsUpdate = true
      geo.attributes.color!.needsUpdate = true
      beacons.forEach((b, i) => {
        color(f.palette, i ? 1 : 0, (b.material as THREE.SpriteMaterial).color)
        b.scale.setScalar(0.5 + (i ? f.levelR : f.levelL) * 1.2)
      })
      group.rotation.y = Math.sin(f.now * 0.07) * 0.3
    },
    dispose: () => disposeGroup(group),
  }
}
