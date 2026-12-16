import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { NOISE_TYPES, ORBITS, orbitPosition, type NoiseType } from '@/lib/binaural'
import type { AudioFrame } from './frame'
import type { Mode3D } from './modes3d'
import { auroraScene, galaxyScene, helixScene, latticeScene, poolScene, wormholeScene } from './scenes-extra'
import { XR_HEAD_HEIGHT, color, glowTexture, type SubScene } from './three-util'
import { XRControls, type XRControlHandler } from './xr-controls'

export { MODES_3D, type Mode3D } from './modes3d'
export type { XRControl } from './xr-controls'

/**
 * The listener's head in the middle, an ear glowing on each side, and the
 * noise layers as orbs on the same orbits the audio engine uses — so what
 * you see is where you hear them. Dragging the view turns your head.
 */
function spatialScene(glow: THREE.Texture): SubScene {
  const group = new THREE.Group()
  const disposables: { dispose: () => void }[] = []
  const track = <T extends { dispose: () => void }>(x: T) => (disposables.push(x), x)

  const headMat = track(new THREE.MeshBasicMaterial({ wireframe: true, transparent: true, opacity: 0.6 }))
  const head = new THREE.Mesh(track(new THREE.IcosahedronGeometry(0.5, 2)), headMat)
  group.add(head)

  // Nose so you can tell which way the head faces (-Z).
  const nose = new THREE.Mesh(track(new THREE.ConeGeometry(0.08, 0.25, 12)), headMat)
  nose.rotation.x = -Math.PI / 2
  nose.position.z = -0.55
  group.add(nose)

  const ears = [-1, 1].map((side) => {
    const mat = track(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false }))
    const sprite = new THREE.Sprite(mat)
    sprite.position.set(side * 0.62, 0, 0)
    group.add(sprite)
    return sprite
  })

  const ringGeo = track(new THREE.TorusGeometry(1, 0.012, 8, 96))
  const rings: { mesh: THREE.Mesh, born: number }[] = []
  let lastRing = -1

  const orbs = {} as Record<NoiseType, { core: THREE.Mesh, halo: THREE.Sprite, trail: THREE.Line, path: THREE.LineLoop }>
  for (const type of NOISE_TYPES) {
    const o = ORBITS[type]
    const core = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.12, 16, 12)),
      track(new THREE.MeshBasicMaterial({ transparent: true })),
    )
    const halo = new THREE.Sprite(track(new THREE.SpriteMaterial({ map: glow, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })))
    halo.scale.setScalar(0.9)

    const pathPts = Array.from({ length: 129 }, (_, i) => {
      const a = (i / 128) * Math.PI * 2
      return new THREE.Vector3(o.radius * Math.sin(a), o.height, -o.radius * Math.cos(a))
    })
    const path = new THREE.LineLoop(
      track(new THREE.BufferGeometry().setFromPoints(pathPts)),
      track(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.15 })),
    )
    const trailGeo = track(new THREE.BufferGeometry())
    trailGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(40 * 3), 3))
    const trail = new THREE.Line(trailGeo, track(new THREE.LineBasicMaterial({ transparent: true, opacity: 0.6 })))
    group.add(core, halo, path, trail)
    orbs[type] = { core, halo, trail, path }
  }

  // Starfield.
  const starPos = new Float32Array(1500 * 3)
  for (let i = 0; i < starPos.length; i += 3) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(12 + Math.random() * 18)
    starPos.set([v.x, v.y, v.z], i)
  }
  const starGeo = track(new THREE.BufferGeometry())
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3))
  const stars = new THREE.Points(starGeo, track(new THREE.PointsMaterial({ size: 0.06, transparent: true, opacity: 0.7 })))
  group.add(stars)

  const grid = new THREE.PolarGridHelper(4, 12, 6, 64)
  grid.position.y = -1.3
  ;(grid.material as THREE.Material).transparent = true
  ;(grid.material as THREE.Material).opacity = 0.18
  group.add(grid)
  disposables.push(grid.geometry, grid.material as THREE.Material)

  const tmp = new THREE.Color()
  return {
    group,
    camera: [0, 2.2, 6],
    xr: { position: [0, XR_HEAD_HEIGHT, 0], scale: 1 },
    setXR(on, ar) {
      for (const o of [head, nose, ...ears]) o.visible = !on
      stars.visible = !ar
    },
    update(f) {
      const p = f.palette
      color(p, 0.5, headMat.color)
      head.scale.setScalar(1 + f.pulse * 0.25)
      head.rotation.y = f.now * 0.1

      ears.forEach((ear, i) => {
        const level = i ? f.levelR : f.levelL
        color(p, i ? 1 : 0, (ear.material as THREE.SpriteMaterial).color)
        ear.scale.setScalar(0.3 + level * 1.4)
      })

      // A ring leaves the head on every beat.
      const rate = Math.min(Math.max(f.beat, 0.5), 3)
      const n = Math.floor(f.now * rate)
      if (f.playing && n !== lastRing) {
        lastRing = n
        const mesh = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending }))
        mesh.rotation.x = Math.PI / 2
        group.add(mesh)
        rings.push({ mesh, born: f.now })
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i]!
        const age = (f.now - r.born) / 2.5
        const mat = r.mesh.material as THREE.MeshBasicMaterial
        if (age >= 1) {
          group.remove(r.mesh)
          mat.dispose()
          rings.splice(i, 1)
          continue
        }
        r.mesh.scale.setScalar(0.6 + age * 4)
        color(p, age, mat.color)
        mat.opacity = (1 - age) * 0.7
      }

      NOISE_TYPES.forEach((type, i) => {
        const orb = orbs[type]
        const level = f.noise[type]
        const visible = level > 0 ? (f.spatial ? 1 : 0.3) : 0.08
        const t = 0.2 + i * 0.3
        const [x, y, z] = orbitPosition(type, f.elapsed)
        orb.core.position.set(x, y, z)
        orb.halo.position.set(x, y, z)
        const coreMat = orb.core.material as THREE.MeshBasicMaterial
        color(p, t, coreMat.color)
        coreMat.opacity = visible
        const haloMat = orb.halo.material as THREE.SpriteMaterial
        haloMat.color.copy(coreMat.color)
        haloMat.opacity = visible
        orb.halo.scale.setScalar(0.5 + level * 1.2 + f.pulse * 0.3)
        color(p, t, (orb.path.material as THREE.LineBasicMaterial).color)

        // Trail of recent positions.
        const arr = orb.trail.geometry.getAttribute('position') as THREE.BufferAttribute
        for (let k = 0; k < 40; k++) {
          const [tx, ty, tz] = orbitPosition(type, f.elapsed - k * 0.08 * Math.abs(ORBITS[type].period) / 30)
          arr.setXYZ(k, tx, ty, tz)
        }
        arr.needsUpdate = true
        const trailMat = orb.trail.material as THREE.LineBasicMaterial
        trailMat.color.copy(coreMat.color)
        trailMat.opacity = visible * 0.6
      })

      stars.rotation.y = f.now * 0.01
      color(p, 0.7, tmp)
      ;(stars.material as THREE.PointsMaterial).color.copy(tmp).lerp(new THREE.Color(1, 1, 1), 0.6)
    },
    dispose() {
      for (const r of rings) (r.mesh.material as THREE.Material).dispose()
      disposables.forEach(d => d.dispose())
    },
  }
}

/** A sphere of points; each latitude reacts to a frequency band. */
function sphereScene(): SubScene {
  const group = new THREE.Group()
  const base = new THREE.SphereGeometry(1.6, 160, 80)
  const basePos = base.getAttribute('position') as THREE.BufferAttribute
  const count = basePos.count
  const pos = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const lat = new Float32Array(count)
  // 0 top → 1 bottom (clamped: float error can put |y| a hair over the radius → NaN).
  for (let i = 0; i < count; i++) lat[i] = Math.acos(Math.max(-1, Math.min(1, basePos.getY(i) / 1.6))) / Math.PI
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  const mat = new THREE.PointsMaterial({ size: 0.028, vertexColors: true, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
  const points = new THREE.Points(geo, mat)
  group.add(points)

  const bands = 64
  const levels = new Float32Array(bands)
  const c = new THREE.Color()
  return {
    group,
    camera: [0, 0.5, 5],
    xr: { position: [0, 1.4, -2.2], scale: 0.55 },
    update(f) {
      for (let b = 0; b < bands; b++) {
        // Left ear drives the northern hemisphere, right ear the southern.
        const north = b < bands / 2
        const k = north ? bands / 2 - 1 - b : b - bands / 2
        levels[b] = f.gain ? f.band(k, bands / 2, north ? f.freqL : f.freqR) : 0
      }
      for (let i = 0; i < count; i++) {
        const b = Math.min(bands - 1, Math.floor(lat[i]! * bands))
        const lon = Math.atan2(basePos.getZ(i), basePos.getX(i))
        const ripple = Math.sin(lon * 6 + f.now * 2 + lat[i]! * 10) * 0.04
        const d = 1 + levels[b]! ** 1.5 * 0.45 + ripple + f.pulse * 0.08
        pos[i * 3] = basePos.getX(i) * d
        pos[i * 3 + 1] = basePos.getY(i) * d
        pos[i * 3 + 2] = basePos.getZ(i) * d
        color(f.palette, (lat[i]! + levels[b]! * 0.3) % 1, c).multiplyScalar(0.35 + levels[b]! * 0.9)
        col[i * 3] = c.r
        col[i * 3 + 1] = c.g
        col[i * 3 + 2] = c.b
      }
      geo.attributes.position!.needsUpdate = true
      geo.attributes.color!.needsUpdate = true
      points.rotation.y = f.now * 0.15
      points.rotation.z = Math.sin(f.now * 0.1) * 0.2
    },
    dispose() {
      base.dispose()
      geo.dispose()
      mat.dispose()
    },
  }
}

/** Spectrum history as a glowing wireframe landscape rolling toward you. */
function terrainScene(): SubScene {
  const group = new THREE.Group()
  const cols = 64
  const rows = 64
  const geo = new THREE.PlaneGeometry(10, 10, cols - 1, rows - 1)
  geo.rotateX(-Math.PI / 2)
  const pos = geo.getAttribute('position') as THREE.BufferAttribute
  const col = new Float32Array(pos.count * 3)
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  const mat = new THREE.MeshBasicMaterial({ wireframe: true, vertexColors: true, transparent: true, opacity: 0.9 })
  const mesh = new THREE.Mesh(geo, mat)
  mesh.position.y = -1
  group.add(mesh)
  const history = Array.from({ length: rows }, () => new Float32Array(cols))
  const c = new THREE.Color()
  let lastPush = 0
  return {
    group,
    camera: [0, 3.2, 6.5],
    xr: { position: [0, 0.5, -3.5], scale: 0.4 },
    update(f) {
      if (f.now - lastPush > 1 / 30) {
        lastPush = f.now
        const row = history.pop()!
        for (let i = 0; i < cols; i++) {
          // Mirror so bass sits in the middle of the valley.
          const k = Math.abs(i - cols / 2) * 2
          row[i] = f.gain ? Math.max(f.band(k, cols, f.freqL), f.band(k, cols, f.freqR)) : 0
        }
        history.unshift(row)
      }
      for (let r = 0; r < rows; r++) {
        for (let i = 0; i < cols; i++) {
          const idx = r * cols + i
          const v = history[rows - 1 - r]![i]!
          pos.setY(idx, v ** 1.4 * 3)
          color(f.palette, v * 0.8 + (r / rows) * 0.2, c).multiplyScalar(0.25 + v)
          col[idx * 3] = c.r
          col[idx * 3 + 1] = c.g
          col[idx * 3 + 2] = c.b
        }
      }
      pos.needsUpdate = true
      geo.attributes.color!.needsUpdate = true
    },
    dispose() {
      geo.dispose()
      mat.dispose()
    },
  }
}

export type XRMode = 'immersive-vr' | 'immersive-ar'

export interface Scene3DCallbacks {
  /** Head pose relative to the orbit centre, for the audio listener. */
  onPose: (position: [number, number, number], forward: [number, number, number], up: [number, number, number]) => void
  /** Desktop drag: listener yaw in radians. */
  onYaw: (yaw: number) => void
  onSessionChange: (mode: XRMode | null) => void
  /** Hand-tracking pinch. */
  onSelect: () => void
  /** Hand-tracking grab. */
  onSqueeze: () => void
  /** Controller buttons and thumbsticks; returns a line to show in the headset. */
  onControl: XRControlHandler
}

export class Scene3D {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private world = new THREE.Group()
  /** Carries the camera and controllers; thumbstick walking and turning move it. */
  private rig = new THREE.Group()
  private xrControls: XRControls
  private lastFrame = 0
  /** Hands currently making a fist (squeeze), for the two-handed exit gesture. */
  private handsSqueezing = new Set<XRInputSource>()
  private bothHandsSince: number | null = null
  private camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.05, 100)
  private controls: OrbitControls
  private glow = glowTexture()
  private current: SubScene | null = null
  private cb: Scene3DCallbacks
  private provider: (() => AudioFrame) | null = null
  private session: XRSession | null = null
  private sessionMode: XRMode | null = null
  mode: Mode3D | null = null

  constructor(canvas: HTMLCanvasElement, callbacks: Scene3DCallbacks) {
    this.cb = callbacks
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    this.renderer.setClearColor(0x08080a, 1)
    this.renderer.xr.enabled = true
    this.renderer.xr.setReferenceSpaceType('local-floor')
    this.scene.add(this.world)
    this.rig.add(this.camera)
    this.scene.add(this.rig)
    this.xrControls = new XRControls(this.renderer, this.camera, this.scene, this.rig, c => this.cb.onControl(c), () => void this.exitXR())
    this.controls = new OrbitControls(this.camera, canvas)
    this.controls.enableDamping = true
    this.controls.enablePan = false
    this.controls.minDistance = 2
    this.controls.maxDistance = 14
    this.controls.addEventListener('change', () => this.emitYaw())
  }

  /**
   * Runs the render loop. Uses the renderer's animation loop rather than
   * window.requestAnimationFrame because browsers pause the latter during an
   * immersive XR session.
   */
  start(provider: () => AudioFrame) {
    this.provider = provider
    this.renderer.setAnimationLoop(() => this.frame())
  }

  stop() {
    if (this.session) return // keep rendering into the headset
    this.renderer.setAnimationLoop(null)
  }

  setMode(mode: Mode3D) {
    if (mode === this.mode) return
    if (this.current) {
      this.world.remove(this.current.group)
      this.current.dispose()
    }
    this.mode = mode
    const factories: Record<Mode3D, () => SubScene> = {
      spatial: () => spatialScene(this.glow),
      helix: () => helixScene(this.glow),
      sphere: sphereScene,
      galaxy: () => galaxyScene(this.glow),
      lattice: latticeScene,
      wormhole: wormholeScene,
      aurora: auroraScene,
      pool: () => poolScene(this.glow),
      terrain: terrainScene,
    }
    this.current = factories[mode]()
    this.world.add(this.current.group)
    this.camera.position.set(...this.current.camera)
    this.controls.target.set(...(this.current.target ?? [0, 0, 0]))
    this.controls.autoRotate = !['spatial', 'wormhole', 'aurora'].includes(mode)
    this.controls.autoRotateSpeed = 0.6
    this.controls.update()
    this.applyLayout()
    this.emitYaw()
  }

  /** Must be called from a user gesture (button click). */
  async enterXR(mode: XRMode) {
    if (this.session) return
    const session = await navigator.xr!.requestSession(mode, {
      optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking'],
    })
    // Three.js drives this camera from the headset pose during the session;
    // remember the desktop view so leaving XR puts it back.
    const desktopCamera = this.camera.position.clone()
    await this.renderer.xr.setSession(session)
    this.session = session
    this.sessionMode = mode
    // Controllers are read every frame in XRControls; these events only
    // handle hand tracking, which has no buttons.
    session.addEventListener('select', (e) => {
      if (e.inputSource.hand) this.cb.onSelect()
    })
    session.addEventListener('squeeze', (e) => {
      if (e.inputSource.hand && this.bothHandsSince === null) this.cb.onSqueeze()
    })
    // Both hands in a fist for a moment leaves the session (hands have no buttons).
    session.addEventListener('squeezestart', (e) => {
      if (!e.inputSource.hand) return
      this.handsSqueezing.add(e.inputSource)
      if (this.handsSqueezing.size >= 2) this.bothHandsSince = performance.now() / 1000
    })
    session.addEventListener('squeezeend', (e) => {
      this.handsSqueezing.delete(e.inputSource)
      // Keep bothHandsSince until the squeeze event above has been skipped.
      if (this.handsSqueezing.size === 0) setTimeout(() => { this.bothHandsSince = null })
    })
    session.addEventListener('end', () => {
      this.xrControls.reset()
      this.handsSqueezing.clear()
      this.bothHandsSince = null
      this.session = null
      this.sessionMode = null
      this.camera.position.copy(desktopCamera)
      this.controls.update()
      this.applyLayout()
      this.cb.onSessionChange(null)
      this.emitYaw() // hand the listener back to the desktop view
    })
    this.applyLayout()
    this.cb.onSessionChange(mode)
    this.xrControls.show('Right stick click: show/hide controls')
  }

  async exitXR() {
    await this.session?.end()
  }

  private checkHandExit(now: number) {
    if (this.bothHandsSince === null || this.handsSqueezing.size < 2) return
    const held = now - this.bothHandsSince
    if (held >= 1.5) {
      this.handsSqueezing.clear()
      this.xrControls.show('Exiting VR…', now)
      void this.exitXR()
    }
    else if (held > 0.3) {
      this.xrControls.show(`Exiting VR in ${Math.ceil(1.5 - held)}…`, now)
    }
  }

  /** Room-scale placement inside XR; the original layout on a screen. */
  private applyLayout() {
    const inXR = this.session !== null
    const ar = this.sessionMode === 'immersive-ar'
    this.controls.enabled = !inXR
    // Transparent background in AR so passthrough shows.
    this.renderer.setClearAlpha(ar ? 0 : 1)
    if (inXR && this.current) {
      this.world.position.set(...this.current.xr.position)
      this.world.scale.setScalar(this.current.xr.scale)
    }
    else {
      this.world.position.set(0, 0, 0)
      this.world.scale.setScalar(1)
    }
    this.current?.setXR?.(inXR, ar)
  }

  /** Only the spatial scene steers the listener; elsewhere face forward. */
  private emitYaw() {
    if (this.session) return
    if (this.mode !== 'spatial') return this.cb.onYaw(0)
    const forward = new THREE.Vector3().subVectors(this.controls.target, this.camera.position)
    this.cb.onYaw(Math.atan2(forward.x, -forward.z))
  }

  private headPos = new THREE.Vector3()
  private headQuat = new THREE.Quaternion()
  private fwd = new THREE.Vector3()
  private up = new THREE.Vector3()

  /** Real head tracking: the audio listener follows the headset. */
  private trackHead() {
    // The user camera holds the headset pose (set by three.js each frame)
    // under the rig, so its world pose includes walking and turning.
    const cam = this.camera
    cam.getWorldPosition(this.headPos)
    cam.getWorldQuaternion(this.headQuat)
    const p = this.headPos.sub(new THREE.Vector3(0, XR_HEAD_HEIGHT, 0))
    this.fwd.set(0, 0, -1).applyQuaternion(this.headQuat)
    this.up.set(0, 1, 0).applyQuaternion(this.headQuat)
    this.cb.onPose([p.x, p.y, p.z], [this.fwd.x, this.fwd.y, this.fwd.z], [this.up.x, this.up.y, this.up.z])
  }

  resize(width: number, height: number) {
    if (!width || !height || this.renderer.xr.isPresenting) return
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  private frame() {
    if (!this.provider) return
    const f = this.provider()
    const dt = Math.min(0.1, this.lastFrame ? f.now - this.lastFrame : 0)
    this.lastFrame = f.now
    this.current?.update(f)
    if (this.renderer.xr.isPresenting && this.session) {
      this.xrControls.update(this.session, dt, f.now)
      this.checkHandExit(f.now)
      this.trackHead()
    }
    else this.controls.update()
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    void this.session?.end()
    this.renderer.setAnimationLoop(null)
    this.cb.onYaw(0)
    this.current?.dispose()
    this.xrControls.dispose()
    this.glow.dispose()
    this.controls.dispose()
    this.renderer.dispose()
  }
}
