import * as THREE from 'three'

/** Something the player asked for with a controller. */
export type XRControl =
  | { type: 'togglePlay' }
  | { type: 'shuffle' }
  | { type: 'mode', step: 1 | -1 }
  | { type: 'preset', step: 1 | -1 }
  | { type: 'volume', delta: number }
  | { type: 'spatial' }
  | { type: 'drift' }
  | { type: 'frequency', ear: 'left' | 'right', delta: number }

/** Runs a control and returns a short line to show in the headset (or nothing). */
export type XRControlHandler = (control: XRControl) => string | undefined

// xr-standard gamepad layout (Quest Touch, Index, Vive, WMR…).
const TRIGGER = 0
const GRIP = 1
const STICK_CLICK = 3
const A_X = 4
const B_Y = 5

const DEADZONE = 0.2
const SNAP_THRESHOLD = 0.7
const SNAP_ANGLE = Math.PI / 6 // 30°
const WALK_SPEED = 1.6 // m/s
const VOLUME_RATE = 0.5 // full range in 2 s
const EXIT_HOLD = 1.5 // seconds to hold the left stick down to leave VR
const TUNE_RATE = 25 // Hz/s at full stick; scales with the square of the tilt
const TUNE_FINE_STEP = 0.1 // Hz per sideways flick while tuning
const TUNE_MIN_STEP = 0.01 // Hz; smaller changes are held until they add up

export const HELP_LINES: [string, string][] = [
  ['Left stick', 'Walk · click to recenter'],
  ['Hold left stick down', 'Exit VR'],
  ['Right stick', '← → turn · ↑ ↓ volume'],
  ['Right trigger (tap)', 'Play / pause'],
  ['Hold trigger + stick ↑ ↓', 'Tune that ear (left = L, right = R)'],
  ['Hold trigger + stick ← →', 'Fine tune ±0.1 Hz'],
  ['A / B', 'Next / previous scene'],
  ['X / Y', 'Previous / next preset'],
  ['Right grip', 'New colors'],
  ['Left grip', 'Spatial noise on/off'],
  ['Left trigger (tap)', 'Color drift on/off'],
  ['Right stick click', 'Hide / show this help'],
]

type Hand = 'left' | 'right'

/** A canvas-backed text plane. */
class TextPanel {
  readonly mesh: THREE.Mesh
  private canvas = document.createElement('canvas')
  private ctx: CanvasRenderingContext2D
  private texture: THREE.CanvasTexture
  private text = ''

  constructor(width: number, height: number, px: number) {
    this.canvas.width = Math.round(width * px)
    this.canvas.height = Math.round(height * px)
    this.ctx = this.canvas.getContext('2d')!
    this.texture = new THREE.CanvasTexture(this.canvas)
    this.texture.colorSpace = THREE.SRGBColorSpace
    const mat = new THREE.MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false })
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), mat)
    this.mesh.renderOrder = 1000
  }

  draw(key: string, paint: (g: CanvasRenderingContext2D, w: number, h: number) => void) {
    if (key === this.text) return
    this.text = key
    const { width: w, height: h } = this.canvas
    this.ctx.clearRect(0, 0, w, h)
    paint(this.ctx, w, h)
    this.texture.needsUpdate = true
  }

  set opacity(v: number) {
    (this.mesh.material as THREE.MeshBasicMaterial).opacity = v
  }

  dispose() {
    this.texture.dispose()
    this.mesh.geometry.dispose()
    ;(this.mesh.material as THREE.Material).dispose()
  }
}

function roundRect(g: CanvasRenderingContext2D, w: number, h: number, r: number) {
  g.fillStyle = 'rgba(10, 10, 14, 0.82)'
  g.strokeStyle = 'rgba(255, 255, 255, 0.25)'
  g.lineWidth = 3
  g.beginPath()
  g.roundRect(2, 2, w - 4, h - 4, r)
  g.fill()
  g.stroke()
}

/**
 * Controller input for an immersive session: thumbstick locomotion and snap
 * turning, buttons for playback, scenes, presets and colors, a floating
 * toast that confirms each change, and a help card on the left controller.
 *
 * Moving works by carrying the camera on a rig; the headset pose is applied
 * relative to it, so walking also moves the audio listener through the
 * spatial noise field.
 */
export class XRControls {
  private camera: THREE.Camera
  private rig: THREE.Group
  private scene: THREE.Scene
  private onControl: XRControlHandler
  private onExit: () => void
  /** When the left stick press that may end the session began. */
  private exitHeldSince: number | null = null
  private controllers: { ray: THREE.Group, grip: THREE.Group, hand: Hand | null, isHand: boolean }[] = []
  private pressed = new Map<string, boolean>()
  private snapReady = { left: true, right: true }
  /** Per-hand trigger state for tap vs. hold-to-tune. */
  private tune = {
    left: { held: false, used: false, fineReady: true, pending: 0 },
    right: { held: false, used: false, fineReady: true, pending: 0 },
  }
  private toast = new TextPanel(0.6, 0.12, 800)
  private toastUntil = 0
  private help = new TextPanel(0.22, 0.25, 1400)
  private helpVisible = true
  private disposables: { dispose: () => void }[] = []
  private head = new THREE.Vector3()
  private headQuat = new THREE.Quaternion()
  private v = new THREE.Vector3()
  private v2 = new THREE.Vector3()

  constructor(renderer: THREE.WebGLRenderer, camera: THREE.Camera, scene: THREE.Scene, rig: THREE.Group, onControl: XRControlHandler, onExit: () => void) {
    this.camera = camera
    this.scene = scene
    this.rig = rig
    this.onControl = onControl
    this.onExit = onExit

    const rayGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -0.4)])
    const rayMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 })
    const tipGeo = new THREE.SphereGeometry(0.018, 16, 12)
    const tipMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.8 })
    this.disposables.push(rayGeo, rayMat, tipGeo, tipMat)

    for (let i = 0; i < 2; i++) {
      const ray = renderer.xr.getController(i)
      const grip = renderer.xr.getControllerGrip(i)
      ray.add(new THREE.Line(rayGeo, rayMat))
      grip.add(new THREE.Mesh(tipGeo, tipMat))
      rig.add(ray, grip)
      const entry = { ray, grip, hand: null as Hand | null, isHand: false }
      ray.addEventListener('connected', (e) => {
        const src = (e as unknown as { data: XRInputSource }).data
        entry.hand = src.handedness === 'left' || src.handedness === 'right' ? src.handedness : null
        entry.isHand = !!src.hand
        ray.visible = !entry.isHand
        if (entry.hand === 'left') grip.add(this.help.mesh)
      })
      ray.addEventListener('disconnected', () => {
        if (entry.hand === 'left') grip.remove(this.help.mesh)
        entry.hand = null
      })
      this.controllers.push(entry)
    }

    // Help card floats just above the left controller, tilted toward the face.
    this.help.mesh.position.set(0, 0.08, -0.06)
    this.help.mesh.rotation.x = -Math.PI / 4
    this.drawHelp()

    this.toast.mesh.visible = false
    scene.add(this.toast.mesh)
  }

  /** Put the player back where the session started. */
  recenter() {
    this.rig.position.set(0, 0, 0)
    this.rig.rotation.set(0, 0, 0)
  }

  /** Show a short message in front of the player for a moment. */
  show(text: string, now = performance.now() / 1000) {
    this.toast.draw(text, (g, w, h) => {
      roundRect(g, w, h, h / 2)
      g.fillStyle = '#fff'
      g.font = `600 ${Math.round(h * 0.42)}px system-ui, sans-serif`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillText(text, w / 2, h / 2 + 2, w - 40)
    })
    this.toastUntil = now + 1.6
    this.toast.mesh.visible = true
  }

  private drawHelp() {
    this.help.draw('help', (g, w, h) => {
      roundRect(g, w, h, 24)
      const pad = 22
      const lh = (h - pad * 2 - 40) / HELP_LINES.length
      g.textBaseline = 'middle'
      g.fillStyle = '#fff'
      g.font = `700 ${Math.round(lh * 0.6)}px system-ui, sans-serif`
      g.fillText('Controls', pad, pad + 18)
      HELP_LINES.forEach(([k, v], i) => {
        const y = pad + 40 + lh * (i + 0.5)
        g.font = `600 ${Math.round(lh * 0.42)}px system-ui, sans-serif`
        g.fillStyle = 'rgba(255,255,255,0.95)'
        g.fillText(k, pad, y, w * 0.4 - pad)
        g.font = `400 ${Math.round(lh * 0.42)}px system-ui, sans-serif`
        g.fillStyle = 'rgba(255,255,255,0.75)'
        g.fillText(v, w * 0.42, y, w * 0.58 - pad)
      })
    })
  }

  /** True once per press of `button` on `hand`. */
  private edge(hand: Hand, button: number, gp: Gamepad): boolean {
    const key = `${hand}:${button}`
    const down = gp.buttons[button]?.pressed ?? false
    const was = this.pressed.get(key) ?? false
    this.pressed.set(key, down)
    return down && !was
  }

  private act(control: XRControl, gp?: Gamepad) {
    const text = this.onControl(control)
    if (text) this.show(text)
    if (gp) buzz(gp)
  }

  /** Call once per rendered frame while a session is running. */
  update(session: XRSession, dt: number, now: number) {
    this.camera.getWorldPosition(this.head)
    this.camera.getWorldQuaternion(this.headQuat)

    for (const src of session.inputSources) {
      const gp = src.gamepad
      if (!gp || src.hand) continue // hands use select/squeeze events instead
      if (src.handedness !== 'left' && src.handedness !== 'right') continue
      const hand = src.handedness
      const sx = deadzone(gp.axes[2] ?? gp.axes[0] ?? 0)
      const sy = deadzone(gp.axes[3] ?? gp.axes[1] ?? 0)

      // Holding a trigger turns that hand's stick into a tuner for its ear.
      if (this.tuneEar(hand, gp, sx, sy, dt)) {
        if (hand === 'left') this.holdToExit(gp, now)
        continue
      }

      if (hand === 'left') {
        if (sx || sy) this.walk(sx, sy, dt)
        if (this.edge(hand, STICK_CLICK, gp)) {
          this.recenter()
          this.show('Recentered · keep holding to exit VR', now)
          buzz(gp)
          this.exitHeldSince = now
        }
        this.holdToExit(gp, now)
        if (this.edge(hand, A_X, gp)) this.act({ type: 'preset', step: -1 }, gp)
        if (this.edge(hand, B_Y, gp)) this.act({ type: 'preset', step: 1 }, gp)
        if (this.edge(hand, GRIP, gp)) this.act({ type: 'spatial' }, gp)
      }
      else {
        // Right stick: dominant axis decides — sideways turns, up/down sets volume.
        if (Math.abs(sx) > Math.abs(sy)) {
          if (Math.abs(sx) > SNAP_THRESHOLD && this.snapReady.right) {
            this.snapReady.right = false
            this.turn(sx > 0 ? -SNAP_ANGLE : SNAP_ANGLE)
          }
        }
        else if (sy) {
          this.act({ type: 'volume', delta: -sy * VOLUME_RATE * dt })
        }
        if (Math.abs(sx) < DEADZONE) this.snapReady.right = true

        if (this.edge(hand, GRIP, gp)) this.act({ type: 'shuffle' }, gp)
        if (this.edge(hand, A_X, gp)) this.act({ type: 'mode', step: 1 }, gp)
        if (this.edge(hand, B_Y, gp)) this.act({ type: 'mode', step: -1 }, gp)
        if (this.edge(hand, STICK_CLICK, gp)) {
          this.helpVisible = !this.helpVisible
          this.help.mesh.visible = this.helpVisible
          buzz(gp)
        }
      }
    }

    this.placeToast(now)
  }

  /**
   * Trigger handling for one hand. While the trigger is held, the stick tunes
   * that hand's ear: up/down glides the frequency (faster the further you
   * push), a sideways flick nudges it by 0.1 Hz. Letting go of the trigger
   * without touching the stick counts as a tap and runs the trigger's usual
   * action. Returns true while the trigger is held, so the stick does
   * nothing else meanwhile.
   */
  private tuneEar(hand: Hand, gp: Gamepad, sx: number, sy: number, dt: number): boolean {
    const t = this.tune[hand]
    const down = gp.buttons[TRIGGER]?.pressed ?? false

    if (!down) {
      if (t.held && !t.used) this.act(hand === 'left' ? { type: 'drift' } : { type: 'togglePlay' }, gp)
      t.held = false
      t.used = false
      t.pending = 0
      t.fineReady = true
      return false
    }

    if (!t.held) {
      t.held = true
      t.used = false
      t.pending = 0
      // A stick already pushed sideways must return before the first flick counts.
      t.fineReady = Math.abs(sx) < DEADZONE
    }

    let delta = 0
    if (Math.abs(sy) >= Math.abs(sx) && sy) {
      t.pending += -Math.sign(sy) * sy * sy * TUNE_RATE * dt
      if (Math.abs(t.pending) >= TUNE_MIN_STEP) {
        delta = Math.trunc(t.pending / TUNE_MIN_STEP) * TUNE_MIN_STEP
        t.pending -= delta
      }
      t.used = true
    }
    else if (Math.abs(sx) > SNAP_THRESHOLD && t.fineReady) {
      t.fineReady = false
      delta = sx > 0 ? TUNE_FINE_STEP : -TUNE_FINE_STEP
      t.used = true
      buzz(gp, 0.3, 15)
    }
    if (Math.abs(sx) < DEADZONE) t.fineReady = true

    if (delta) this.act({ type: 'frequency', ear: hand, delta })
    return true
  }

  /** Holding the left stick down counts down, then ends the session. */
  private holdToExit(gp: Gamepad, now: number) {
    if (this.exitHeldSince === null) return
    if (!gp.buttons[STICK_CLICK]?.pressed) {
      this.exitHeldSince = null
      return
    }
    const held = now - this.exitHeldSince
    if (held >= EXIT_HOLD) {
      this.exitHeldSince = null
      buzz(gp, 1, 120)
      this.show('Exiting VR…', now)
      this.onExit()
    }
    else if (held > 0.3) {
      this.show(`Exiting VR in ${Math.ceil(EXIT_HOLD - held)}…`, now)
    }
  }

  /** Head-relative walking on the floor plane. */
  private walk(x: number, y: number, dt: number) {
    const fwd = this.v.set(0, 0, -1).applyQuaternion(this.headQuat)
    fwd.y = 0
    if (fwd.lengthSq() < 1e-6) return
    fwd.normalize()
    const right = this.v2.set(-fwd.z, 0, fwd.x)
    const step = WALK_SPEED * dt
    this.rig.position.addScaledVector(fwd, -y * step).addScaledVector(right, x * step)
  }

  /** Rotate the rig about the player's head so they turn in place. */
  private turn(angle: number) {
    const pivot = this.v.set(this.head.x, 0, this.head.z)
    this.rig.position.sub(pivot).applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle).add(pivot)
    this.rig.rotation.y += angle
  }

  /** Keep the toast in front of the face, slightly below eye level. */
  private placeToast(now: number) {
    const mesh = this.toast.mesh
    if (!mesh.visible) return
    const remaining = this.toastUntil - now
    if (remaining <= 0) {
      mesh.visible = false
      return
    }
    this.toast.opacity = Math.min(1, remaining / 0.3)
    const fwd = this.v.set(0, 0, -1).applyQuaternion(this.headQuat)
    fwd.y = 0
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1)
    fwd.normalize()
    mesh.position.copy(this.head).addScaledVector(fwd, 1.1)
    mesh.position.y -= 0.25
    mesh.lookAt(this.head.x, mesh.position.y, this.head.z)
  }

  /** Called when a session ends. */
  reset() {
    this.recenter()
    this.pressed.clear()
    for (const t of Object.values(this.tune)) Object.assign(t, { held: false, used: false, fineReady: true, pending: 0 })
    this.exitHeldSince = null
    this.toast.mesh.visible = false
  }

  dispose() {
    this.scene.remove(this.toast.mesh)
    for (const c of this.controllers) this.rig.remove(c.ray, c.grip)
    this.toast.dispose()
    this.help.dispose()
    this.disposables.forEach(d => d.dispose())
  }
}

function deadzone(v: number) {
  return Math.abs(v) < DEADZONE ? 0 : v
}

/** A short haptic tick, where the controller supports it. */
function buzz(gp: Gamepad, intensity = 0.4, ms = 25) {
  const actuator = (gp as Gamepad & { hapticActuators?: { pulse?: (v: number, ms: number) => Promise<boolean> }[] }).hapticActuators?.[0]
  actuator?.pulse?.(intensity, ms)?.catch(() => {})
}
