export interface Palette {
  hues: number[]
  sat: number
  light: number
}

export function randomPalette(): Palette {
  const base = Math.random() * 360
  const spread = 40 + Math.random() * 100 // analogous → near-triadic
  return {
    hues: [base, base + spread, base + spread * 2 + Math.random() * 40],
    sat: 70 + Math.random() * 25,
    light: 55 + Math.random() * 12,
  }
}

/** A palette plus a slowly drifting hue offset, sampled anywhere along t∈[0,1]. */
export class PaletteState {
  palette: Palette = randomPalette()
  offset = 0

  shuffle() {
    this.palette = randomPalette()
  }

  drift(degrees: number) {
    this.offset = (this.offset + degrees) % 360
  }

  /** Hue (degrees), saturation and lightness (percent) at t. */
  hsl(t: number): [number, number, number] {
    const { hues, sat, light } = this.palette
    const x = Math.min(0.9999, Math.max(0, t)) * (hues.length - 1)
    const i = Math.floor(x)
    const hue = hues[i]! + (hues[i + 1]! - hues[i]!) * (x - i) + this.offset
    return [((hue % 360) + 360) % 360, sat, light]
  }

  css(t: number, alpha = 1): string {
    const [h, s, l] = this.hsl(t)
    return `hsl(${h} ${s}% ${l}% / ${alpha})`
  }

  /** 256-entry RGB lookup table (dark → palette → bright) for per-pixel effects. */
  lut(): Uint8ClampedArray {
    const out = new Uint8ClampedArray(256 * 3)
    for (let i = 0; i < 256; i++) {
      const v = i / 255
      const [h, s, l] = this.hsl(v)
      const [r, g, b] = hslToRgb(h, s / 100, (l / 100) * Math.min(1, v * 1.6) + Math.max(0, v - 0.85) * 1.2)
      out[i * 3] = r
      out[i * 3 + 1] = g
      out[i * 3 + 2] = b
    }
    return out
  }
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  l = Math.min(1, l)
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1))
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)]
}
