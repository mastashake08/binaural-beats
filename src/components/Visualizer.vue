<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { Maximize, Minimize, Shuffle } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import type { BinauralPlayer } from '@/lib/binaural'

const props = defineProps<{ player: BinauralPlayer, playing: boolean }>()

type Mode = 'radial' | 'lissajous' | 'wave' | 'bars'
const modes: { value: Mode, label: string }[] = [
  { value: 'radial', label: 'Radial' },
  { value: 'lissajous', label: 'Stereo field' },
  { value: 'wave', label: 'Waveforms' },
  { value: 'bars', label: 'Spectrum' },
]
const mode = ref<Mode>('radial')
const drift = ref(true)

// --- Random palettes -------------------------------------------------------
interface Palette { hues: number[], sat: number, light: number }

function randomPalette(): Palette {
  const base = Math.random() * 360
  const spread = 40 + Math.random() * 100 // analogous → near-triadic
  return {
    hues: [base, base + spread, base + spread * 2 + Math.random() * 40],
    sat: 70 + Math.random() * 25,
    light: 55 + Math.random() * 12,
  }
}

const palette = ref<Palette>(randomPalette())
let hueOffset = 0

function shuffle() {
  palette.value = randomPalette()
}

/** Color at position t∈[0,1] along the palette, interpolating hue. */
function color(t: number, alpha = 1): string {
  const { hues, sat, light } = palette.value
  const x = Math.min(0.9999, Math.max(0, t)) * (hues.length - 1)
  const i = Math.floor(x)
  const hue = hues[i]! + (hues[i + 1]! - hues[i]!) * (x - i) + hueOffset
  return `hsl(${hue % 360} ${sat}% ${light}% / ${alpha})`
}

// --- Canvas ----------------------------------------------------------------
const container = ref<HTMLDivElement>()
const canvas = ref<HTMLCanvasElement>()
const fullscreen = ref(false)
const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled

let raf = 0
let resizeObserver: ResizeObserver | undefined
const timeL = new Float32Array(4096)
const timeR = new Float32Array(4096)
const freqL = new Uint8Array(2048)
const freqR = new Uint8Array(2048)

function frame() {
  raf = requestAnimationFrame(frame)
  const el = canvas.value
  const g = el?.getContext('2d')
  if (!el || !g) return
  const w = el.width
  const h = el.height
  const dpr = window.devicePixelRatio || 1

  if (drift.value) hueOffset = (hueOffset + 0.15) % 360

  // Fade the previous frame for motion trails.
  g.globalCompositeOperation = 'source-over'
  g.fillStyle = `rgba(8, 8, 10, ${mode.value === 'lissajous' ? 0.14 : 0.32})`
  g.fillRect(0, 0, w, h)

  const a = props.player.analysers
  if (!a) return
  a.left.getFloatTimeDomainData(timeL)
  a.right.getFloatTimeDomainData(timeR)
  a.left.getByteFrequencyData(freqL)
  a.right.getByteFrequencyData(freqR)

  // Auto-gain so quiet mixes are still visible.
  let peak = 0
  for (let i = 0; i < timeL.length; i++) peak = Math.max(peak, Math.abs(timeL[i]!), Math.abs(timeR[i]!))
  const gain = peak > 0.002 ? 0.9 / peak : 0
  if (!gain) return

  g.globalCompositeOperation = 'lighter'
  g.lineCap = 'round'
  g.lineJoin = 'round'

  if (mode.value === 'wave') drawWave(g, w, h, dpr, gain)
  else if (mode.value === 'lissajous') drawLissajous(g, w, h, dpr, gain)
  else if (mode.value === 'bars') drawBars(g, w, h)
  else drawRadial(g, w, h, dpr, gain)
}

function drawWave(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, gain: number) {
  const n = 1536
  for (const [data, t, offset] of [[timeL, 0, -0.18], [timeR, 1, 0.18]] as const) {
    g.beginPath()
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * w
      const y = h * (0.5 + offset) - data[i]! * gain * h * 0.2
      if (i) g.lineTo(x, y)
      else g.moveTo(x, y)
    }
    g.strokeStyle = color(t)
    g.lineWidth = 2.5 * dpr
    g.shadowColor = color(t, 0.8)
    g.shadowBlur = 12 * dpr
    g.stroke()
  }
  g.shadowBlur = 0
}

/** Goniometer: L vs R. A binaural pair traces an ellipse that rotates at the beat rate. */
function drawLissajous(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, gain: number) {
  const r = Math.min(w, h) * 0.42
  const cx = w / 2
  const cy = h / 2
  const n = 2048
  const step = 4
  for (let i = step; i < n; i += step) {
    const x0 = cx + ((timeR[i - step]! - timeL[i - step]!) / Math.SQRT2) * gain * r
    const y0 = cy - ((timeR[i - step]! + timeL[i - step]!) / Math.SQRT2) * gain * r
    const x1 = cx + ((timeR[i]! - timeL[i]!) / Math.SQRT2) * gain * r
    const y1 = cy - ((timeR[i]! + timeL[i]!) / Math.SQRT2) * gain * r
    g.beginPath()
    g.moveTo(x0, y0)
    g.lineTo(x1, y1)
    g.strokeStyle = color(i / n, 0.7)
    g.lineWidth = 2 * dpr
    g.stroke()
  }
}

/** Log-spaced bin index for a frequency in Hz. */
function bin(freq: number): number {
  const a = props.player.analysers!.left
  return Math.min(a.frequencyBinCount - 1, Math.round((freq / (props.player.sampleRate / 2)) * a.frequencyBinCount))
}

function band(i: number, count: number, data: Uint8Array): number {
  const lo = 20 * (16000 / 20) ** (i / count)
  const hi = 20 * (16000 / 20) ** ((i + 1) / count)
  let max = 0
  for (let b = bin(lo); b <= Math.max(bin(lo), bin(hi)); b++) max = Math.max(max, data[b]!)
  return max / 255
}

function drawBars(g: CanvasRenderingContext2D, w: number, h: number) {
  const count = 72
  const gap = w / count
  const bw = gap * 0.7
  for (let i = 0; i < count; i++) {
    const v = Math.max(band(i, count, freqL), band(i, count, freqR))
    const bh = Math.max(2, v ** 1.6 * h * 0.9)
    const x = i * gap + (gap - bw) / 2
    const grad = g.createLinearGradient(0, h, 0, h - bh)
    grad.addColorStop(0, color(i / count, 0.9))
    grad.addColorStop(1, color(i / count + 0.2, 0.9))
    g.fillStyle = grad
    g.beginPath()
    g.roundRect(x, h - bh, bw, bh, [bw / 2, bw / 2, 0, 0])
    g.fill()
  }
}

function drawRadial(g: CanvasRenderingContext2D, w: number, h: number, dpr: number, gain: number) {
  const cx = w / 2
  const cy = h / 2
  const min = Math.min(w, h)

  // The beat makes the summed signal swell and fade; use it to pulse the core.
  let sum = 0
  for (let i = 0; i < 1024; i++) sum += ((timeL[i]! + timeR[i]!) / 2) ** 2
  const pulse = Math.min(1, Math.sqrt(sum / 1024) * gain * 1.4)
  const base = min * (0.14 + pulse * 0.08)

  const core = g.createRadialGradient(cx, cy, 0, cx, cy, base * 1.6)
  core.addColorStop(0, color(0, 0.9))
  core.addColorStop(0.6, color(0.5, 0.35))
  core.addColorStop(1, color(1, 0))
  g.fillStyle = core
  g.beginPath()
  g.arc(cx, cy, base * 1.6, 0, Math.PI * 2)
  g.fill()

  // Spokes: left ear on the left half, right ear on the right half.
  const spokes = 96
  for (let i = 0; i < spokes; i++) {
    const half = i < spokes / 2
    const k = half ? i : spokes - 1 - i
    const v = band(k, spokes / 2, half ? freqL : freqR)
    const angle = Math.PI / 2 + (i / spokes) * Math.PI * 2
    const len = min * 0.04 + v ** 1.5 * min * 0.26
    g.beginPath()
    g.moveTo(cx + Math.cos(angle) * base, cy + Math.sin(angle) * base)
    g.lineTo(cx + Math.cos(angle) * (base + len), cy + Math.sin(angle) * (base + len))
    g.strokeStyle = color(k / (spokes / 2), 0.85)
    g.lineWidth = 3 * dpr
    g.stroke()
  }
}

function resize() {
  const el = canvas.value
  if (!el) return
  const dpr = window.devicePixelRatio || 1
  el.width = Math.round(el.clientWidth * dpr)
  el.height = Math.round(el.clientHeight * dpr)
}

async function toggleFullscreen() {
  if (document.fullscreenElement) await document.exitFullscreen()
  else await container.value?.requestFullscreen()
}

const onFullscreenChange = () => {
  fullscreen.value = document.fullscreenElement === container.value
}

onMounted(() => {
  resizeObserver = new ResizeObserver(resize)
  if (canvas.value) resizeObserver.observe(canvas.value)
  document.addEventListener('fullscreenchange', onFullscreenChange)
  raf = requestAnimationFrame(frame)
})

onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  resizeObserver?.disconnect()
  document.removeEventListener('fullscreenchange', onFullscreenChange)
})
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>Visualizer</CardTitle>
      <CardDescription>Random colors every shuffle. Tap the canvas for a new palette.</CardDescription>
    </CardHeader>
    <CardContent class="space-y-4">
      <div class="flex flex-wrap items-end gap-3">
        <div class="min-w-40 flex-1 space-y-2">
          <Label for="viz-mode">Style</Label>
          <Select :model-value="mode" @update:model-value="(v) => mode = v as Mode">
            <SelectTrigger id="viz-mode" class="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem v-for="m in modes" :key="m.value" :value="m.value">
                {{ m.label }}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div class="flex h-8 items-center gap-2">
          <Switch id="viz-drift" v-model="drift" />
          <Label for="viz-drift">Color drift</Label>
        </div>
        <Button variant="outline" @click="shuffle">
          <Shuffle class="size-4" />
          Shuffle colors
        </Button>
      </div>

      <div
        ref="container"
        class="relative overflow-hidden rounded-lg border bg-[#08080a]"
        :class="fullscreen ? 'flex items-center justify-center rounded-none border-0' : ''"
      >
        <canvas
          ref="canvas"
          class="block w-full cursor-pointer"
          :class="fullscreen ? 'h-svh' : 'aspect-video'"
          role="img"
          :aria-label="`${modes.find(m => m.value === mode)?.label} audio visualization`"
          @click="shuffle"
        />
        <p
          v-if="!playing"
          class="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-white/60"
        >
          Press Play to start the visualizer
        </p>
        <div class="absolute top-2 right-2 flex gap-1">
          <Button
            v-if="fullscreen"
            size="icon"
            variant="secondary"
            aria-label="Shuffle colors"
            @click="shuffle"
          >
            <Shuffle class="size-4" />
          </Button>
          <Button
            v-if="canFullscreen"
            size="icon"
            variant="secondary"
            :aria-label="fullscreen ? 'Exit full screen' : 'Full screen'"
            @click="toggleFullscreen"
          >
            <component :is="fullscreen ? Minimize : Maximize" class="size-4" />
          </Button>
        </div>
      </div>
    </CardContent>
  </Card>
</template>
