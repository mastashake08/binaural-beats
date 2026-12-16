import type { AudioFrame } from './frame'

export type Mode2D =
  | 'radial'
  | 'kaleidoscope'
  | 'tunnel'
  | 'particles'
  | 'interference'
  | 'lissajous'
  | 'wave'
  | 'bars'
  | 'spectrogram'

export const MODES_2D: { value: Mode2D, label: string }[] = [
  { value: 'radial', label: 'Radial' },
  { value: 'kaleidoscope', label: 'Kaleidoscope' },
  { value: 'tunnel', label: 'Tunnel' },
  { value: 'particles', label: 'Particles' },
  { value: 'interference', label: 'Interference' },
  { value: 'lissajous', label: 'Stereo field' },
  { value: 'wave', label: 'Waveforms' },
  { value: 'bars', label: 'Spectrum' },
  { value: 'spectrogram', label: 'Spectrogram' },
]

interface Ctx {
  g: CanvasRenderingContext2D
  w: number
  h: number
  dpr: number
  f: AudioFrame
}

/** How strongly the previous frame fades (lower = longer trails); null = full repaint. */
const TRAIL: Record<Mode2D, number | null> = {
  radial: 0.32,
  kaleidoscope: 0.18,
  tunnel: 0.35,
  particles: 0.22,
  interference: null,
  lissajous: 0.14,
  wave: 0.32,
  bars: 0.32,
  spectrogram: null,
}

export function draw2d(mode: Mode2D, g: CanvasRenderingContext2D, w: number, h: number, dpr: number, f: AudioFrame) {
  const trail = TRAIL[mode]
  g.globalCompositeOperation = 'source-over'
  if (trail !== null) {
    g.fillStyle = `rgba(8, 8, 10, ${trail})`
    g.fillRect(0, 0, w, h)
  }
  // Per-pixel modes keep animating while stopped; the rest need audio.
  if (!f.gain && mode !== 'interference' && mode !== 'spectrogram') return

  g.globalCompositeOperation = trail === null ? 'source-over' : 'lighter'
  g.lineCap = 'round'
  g.lineJoin = 'round'
  DRAW[mode]({ g, w, h, dpr, f })
  g.shadowBlur = 0
}

const DRAW: Record<Mode2D, (c: Ctx) => void> = {
  wave({ g, w, h, dpr, f }) {
    const n = 1536
    for (const [data, t, offset] of [[f.timeL, 0, -0.18], [f.timeR, 1, 0.18]] as const) {
      g.beginPath()
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * w
        const y = h * (0.5 + offset) - data[i]! * f.gain * h * 0.2
        if (i) g.lineTo(x, y)
        else g.moveTo(x, y)
      }
      g.strokeStyle = f.palette.css(t)
      g.lineWidth = 2.5 * dpr
      g.shadowColor = f.palette.css(t, 0.8)
      g.shadowBlur = 12 * dpr
      g.stroke()
    }
  },

  /** Goniometer: L vs R. A binaural pair traces an ellipse that rotates at the beat rate. */
  lissajous({ g, w, h, dpr, f }) {
    const r = Math.min(w, h) * 0.42
    const cx = w / 2
    const cy = h / 2
    const n = 2048
    const step = 4
    const pt = (i: number) => [
      cx + ((f.timeR[i]! - f.timeL[i]!) / Math.SQRT2) * f.gain * r,
      cy - ((f.timeR[i]! + f.timeL[i]!) / Math.SQRT2) * f.gain * r,
    ] as const
    for (let i = step; i < n; i += step) {
      const [x0, y0] = pt(i - step)
      const [x1, y1] = pt(i)
      g.beginPath()
      g.moveTo(x0, y0)
      g.lineTo(x1, y1)
      g.strokeStyle = f.palette.css(i / n, 0.7)
      g.lineWidth = 2 * dpr
      g.stroke()
    }
  },

  bars({ g, w, h, f }) {
    const count = 72
    const gap = w / count
    const bw = gap * 0.7
    for (let i = 0; i < count; i++) {
      const v = Math.max(f.band(i, count, f.freqL), f.band(i, count, f.freqR))
      const bh = Math.max(2, v ** 1.6 * h * 0.9)
      const x = i * gap + (gap - bw) / 2
      const grad = g.createLinearGradient(0, h, 0, h - bh)
      grad.addColorStop(0, f.palette.css(i / count, 0.9))
      grad.addColorStop(1, f.palette.css(i / count + 0.2, 0.9))
      g.fillStyle = grad
      g.beginPath()
      g.roundRect(x, h - bh, bw, bh, [bw / 2, bw / 2, 0, 0])
      g.fill()
    }
  },

  radial({ g, w, h, dpr, f }) {
    const cx = w / 2
    const cy = h / 2
    const min = Math.min(w, h)
    const base = min * (0.14 + f.pulse * 0.08)

    const core = g.createRadialGradient(cx, cy, 0, cx, cy, base * 1.6)
    core.addColorStop(0, f.palette.css(0, 0.9))
    core.addColorStop(0.6, f.palette.css(0.5, 0.35))
    core.addColorStop(1, f.palette.css(1, 0))
    g.fillStyle = core
    g.beginPath()
    g.arc(cx, cy, base * 1.6, 0, Math.PI * 2)
    g.fill()

    // Spokes: left ear on the left half, right ear on the right half.
    const spokes = 96
    for (let i = 0; i < spokes; i++) {
      const half = i < spokes / 2
      const k = half ? i : spokes - 1 - i
      const v = f.band(k, spokes / 2, half ? f.freqL : f.freqR)
      const angle = Math.PI / 2 + (i / spokes) * Math.PI * 2
      const len = min * 0.04 + v ** 1.5 * min * 0.26
      g.beginPath()
      g.moveTo(cx + Math.cos(angle) * base, cy + Math.sin(angle) * base)
      g.lineTo(cx + Math.cos(angle) * (base + len), cy + Math.sin(angle) * (base + len))
      g.strokeStyle = f.palette.css(k / (spokes / 2), 0.85)
      g.lineWidth = 3 * dpr
      g.stroke()
    }
  },

  /** Mirrored waveform petals with 8-fold symmetry, slowly rotating. */
  kaleidoscope({ g, w, h, dpr, f }) {
    const cx = w / 2
    const cy = h / 2
    const R = Math.min(w, h) * 0.46
    const segments = 8
    const n = 256
    const spin = f.now * 0.15
    for (let s = 0; s < segments; s++) {
      for (const mirror of [1, -1]) {
        for (const [data, t] of [[f.timeL, 0.15], [f.timeR, 0.85]] as const) {
          g.beginPath()
          for (let i = 0; i < n; i++) {
            const u = i / (n - 1)
            const r = R * (0.12 + u * 0.88) * (1 + data[i * 4]! * f.gain * 0.25)
            const a = spin + (s * 2 * Math.PI) / segments + mirror * (u * Math.PI) / segments * (0.6 + 0.4 * data[i * 4]! * f.gain)
            const x = cx + Math.cos(a) * r
            const y = cy + Math.sin(a) * r
            if (i) g.lineTo(x, y)
            else g.moveTo(x, y)
          }
          g.strokeStyle = f.palette.css((t + s / segments) % 1, 0.55)
          g.lineWidth = 1.6 * dpr
          g.stroke()
        }
      }
    }
    // Centre jewel pulses with the beat.
    const jewel = g.createRadialGradient(cx, cy, 0, cx, cy, R * (0.1 + f.pulse * 0.12))
    jewel.addColorStop(0, f.palette.css(0.5, 0.9))
    jewel.addColorStop(1, f.palette.css(0.5, 0))
    g.fillStyle = jewel
    g.beginPath()
    g.arc(cx, cy, R * 0.25, 0, Math.PI * 2)
    g.fill()
  },

  /** Rings spawn at the beat rate and fly outward. */
  tunnel({ g, w, h, dpr, f }) {
    const rate = Math.min(Math.max(f.beat, 0.5), 8)
    const born = Math.floor(f.now * rate)
    if (born !== tunnel.last) {
      tunnel.last = born
      tunnel.rings.push({ t: f.now, hue: Math.random(), sides: 3 + Math.floor(Math.random() * 4) })
    }
    tunnel.rings = tunnel.rings.filter(r => f.now - r.t < 2.4)
    const cx = w / 2
    const cy = h / 2
    const max = Math.hypot(w, h) / 2
    for (const ring of tunnel.rings) {
      const age = (f.now - ring.t) / 2.4
      const r = max * age ** 1.6
      const rot = ring.t + age * 1.5
      g.beginPath()
      for (let k = 0; k <= ring.sides; k++) {
        const a = rot + (k / ring.sides) * Math.PI * 2
        const x = cx + Math.cos(a) * r
        const y = cy + Math.sin(a) * r
        if (k) g.lineTo(x, y)
        else g.moveTo(x, y)
      }
      g.strokeStyle = f.palette.css(ring.hue, Math.min(1, age * 4) * (1 - age))
      g.lineWidth = (1 + age * 10 * (0.4 + f.pulse)) * dpr
      g.stroke()
    }
  },

  /** Bass blasts particles out of the centre; the beat swells the emission. */
  particles({ g, w, h, dpr, f }) {
    const bass = Math.max(f.band(2, 32, f.freqL), f.band(2, 32, f.freqR))
    const spawn = Math.round(2 + f.pulse * 10 + bass * 6)
    const cx = w / 2
    const cy = h / 2
    for (let i = 0; i < spawn && particles.list.length < 900; i++) {
      const a = Math.random() * Math.PI * 2
      const speed = (0.5 + Math.random() * 2 + bass * 4) * dpr
      particles.list.push({
        x: cx,
        y: cy,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        life: 1,
        t: Math.random(),
        size: (1 + Math.random() * 2.5) * dpr,
      })
    }
    particles.list = particles.list.filter(p => p.life > 0 && p.x > -20 && p.x < w + 20 && p.y > -20 && p.y < h + 20)
    for (const p of particles.list) {
      p.x += p.vx * (1 + f.pulse)
      p.y += p.vy * (1 + f.pulse)
      p.vx *= 1.01
      p.vy *= 1.01
      p.life -= 0.008
      g.fillStyle = f.palette.css(p.t, p.life)
      g.beginPath()
      g.arc(p.x, p.y, p.size * (1 + f.pulse), 0, Math.PI * 2)
      g.fill()
    }
  },

  /**
   * Two wave sources — left ear and right ear — whose ripples interfere.
   * Their frequencies differ by the beat, so the fringe pattern drifts at
   * exactly the beat rate, a picture of what your brain is "hearing".
   */
  interference({ g, w, h, f }) {
    const W = 192
    const H = Math.max(1, Math.round((W * h) / w))
    if (!interference.img || interference.img.width !== W || interference.img.height !== H) {
      interference.canvas = new OffscreenCanvas(W, H)
      interference.img = new ImageData(W, H)
    }
    if (Math.floor(f.now * 2) !== interference.lutAt) {
      interference.lut = f.palette.lut()
      interference.lutAt = Math.floor(f.now * 2)
    }
    const lut = interference.lut!
    const data = interference.img.data
    const t = f.now
    const k = 0.22 // spatial frequency of the ripples
    const wL = 2 * Math.PI * 1.0 // visual carrier, slowed down to be seeable…
    const wR = 2 * Math.PI * (1.0 + Math.min(f.beat, 40)) // …offset by the real beat
    const sx = [W * 0.3, W * 0.7]
    const amp = f.playing ? 0.6 + f.pulse * 0.4 : 0.35
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const d1 = Math.hypot(x - sx[0]!, y - H / 2)
        const d2 = Math.hypot(x - sx[1]!, y - H / 2)
        const v = (Math.cos(k * d1 - wL * t) + Math.cos(k * d2 - wR * t)) / 4 + 0.5
        const idx = Math.max(0, Math.min(255, Math.round(v * v * amp * 255)))
        const o = (y * W + x) * 4
        data[o] = lut[idx * 3]!
        data[o + 1] = lut[idx * 3 + 1]!
        data[o + 2] = lut[idx * 3 + 2]!
        data[o + 3] = 255
      }
    }
    const ctx = interference.canvas!.getContext('2d')!
    ctx.putImageData(interference.img, 0, 0)
    g.imageSmoothingEnabled = true
    g.drawImage(interference.canvas!, 0, 0, w, h)
  },

  /** Scrolling waterfall of the spectrum over time. */
  spectrogram({ g, w, h, f }) {
    const rows = 160
    const W = 320
    if (!spectrogram.canvas) {
      spectrogram.canvas = new OffscreenCanvas(W, rows)
      spectrogram.column = new ImageData(1, rows)
      const c = spectrogram.canvas.getContext('2d')!
      c.fillStyle = '#08080a'
      c.fillRect(0, 0, W, rows)
    }
    if (Math.floor(f.now * 2) !== spectrogram.lutAt) {
      spectrogram.lut = f.palette.lut()
      spectrogram.lutAt = Math.floor(f.now * 2)
    }
    const c = spectrogram.canvas.getContext('2d')!
    c.drawImage(spectrogram.canvas, -1, 0)
    const col = spectrogram.column!.data
    const lut = spectrogram.lut!
    for (let r = 0; r < rows; r++) {
      const i = rows - 1 - r // low frequencies at the bottom
      const v = f.gain ? Math.max(f.band(i, rows, f.freqL), f.band(i, rows, f.freqR)) : 0
      const idx = Math.round(v * 255)
      col[r * 4] = lut[idx * 3]!
      col[r * 4 + 1] = lut[idx * 3 + 1]!
      col[r * 4 + 2] = lut[idx * 3 + 2]!
      col[r * 4 + 3] = 255
    }
    c.putImageData(spectrogram.column!, W - 1, 0)
    g.imageSmoothingEnabled = true
    g.drawImage(spectrogram.canvas, 0, 0, w, h)
  },
}

// Per-mode state that persists between frames.
const tunnel = { last: -1, rings: [] as { t: number, hue: number, sides: number }[] }
const particles = { list: [] as { x: number, y: number, vx: number, vy: number, life: number, t: number, size: number }[] }
const interference: { canvas?: OffscreenCanvas, img?: ImageData, lut?: Uint8ClampedArray, lutAt: number } = { lutAt: -1 }
const spectrogram: { canvas?: OffscreenCanvas, column?: ImageData, lut?: Uint8ClampedArray, lutAt: number } = { lutAt: -1 }

/** Recolour cached lookup tables right away (after a shuffle). */
export function invalidatePalette2d() {
  interference.lutAt = -1
  spectrogram.lutAt = -1
}
