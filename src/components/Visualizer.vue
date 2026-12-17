<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Box, Glasses, Maximize, Minimize, ScanEye, Shuffle, Square } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { bandFor, clampFreq, type BinauralPlayer, type ToneSettings } from '@/lib/binaural'
import { matchPreset } from '@/lib/presets'
import { MODES_2D, draw2d, invalidatePalette2d, type Mode2D } from '@/visualizers/draw2d'
import type { AudioFrame } from '@/visualizers/frame'
import { PaletteState } from '@/visualizers/palette'
import { MODES_3D, type Mode3D } from '@/visualizers/modes3d'
import type { Scene3D, XRControl, XRMode } from '@/visualizers/scene3d'

const props = defineProps<{ player: BinauralPlayer, playing: boolean, settings: ToneSettings }>()
const emit = defineEmits<{ toggleSpatial: [], play: [], togglePlay: [], volume: [value: number], stepPreset: [direction: 1 | -1], frequency: [ear: 'left' | 'right', value: number] }>()


const dimension = ref<'2d' | '3d'>('2d')
const mode2d = ref<Mode2D>('radial')
const mode3d = ref<Mode3D>('spatial')
const drift = ref(true)
const modes = computed(() => (dimension.value === '2d' ? MODES_2D : MODES_3D))
const mode = computed(() => (dimension.value === '2d' ? mode2d.value : mode3d.value))
const modeLabel = computed(() => modes.value.find(m => m.value === mode.value)?.label)

function setMode(v: unknown) {
  if (dimension.value === '2d') mode2d.value = v as Mode2D
  else mode3d.value = v as Mode3D
}

const palette = new PaletteState()
function shuffle() {
  palette.shuffle()
  invalidatePalette2d()
}

// --- Canvases --------------------------------------------------------------
const container = ref<HTMLDivElement>()
const canvas2d = ref<HTMLCanvasElement>()
const canvas3d = ref<HTMLCanvasElement>()
const scene = shallowRef<Scene3D | null>(null)
const loading3d = ref(false)
const error3d = ref('')
const fullscreen = ref(false)
const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled

// --- WebXR -----------------------------------------------------------------
const xrSupport = ref({ vr: false, ar: false })
const xrSession = ref<XRMode | null>(null)
const xrError = ref('')

/** Applies a headset controller action and returns what to show in the headset. */
function handleControl(c: XRControl): string | undefined {
  const s = props.settings
  switch (c.type) {
    case 'togglePlay': {
      const was = props.playing
      emit('togglePlay')
      return was ? 'Paused' : 'Playing'
    }
    case 'shuffle':
      shuffle()
      return 'New colors'
    case 'mode': {
      const i = MODES_3D.findIndex(m => m.value === mode3d.value)
      const next = MODES_3D[(i + c.step + MODES_3D.length) % MODES_3D.length]!
      mode3d.value = next.value
      return next.label
    }
    case 'preset': {
      emit('stepPreset', c.step)
      const beat = Math.abs(s.right - s.left)
      const name = matchPreset(s)?.name ?? bandFor(beat).name
      return `${name} · ${Number(beat.toFixed(2))} Hz beat`
    }
    case 'volume': {
      const v = Math.min(1, Math.max(0, s.volume + c.delta))
      emit('volume', v)
      return `Volume ${Math.round(v * 100)}%`
    }
    case 'spatial':
      emit('toggleSpatial')
      return `Spatial noise ${s.spatial ? 'on' : 'off'}`
    case 'drift':
      drift.value = !drift.value
      return `Color drift ${drift.value ? 'on' : 'off'}`
    case 'frequency': {
      const v = clampFreq(Math.round((s[c.ear] + c.delta) * 100) / 100)
      emit('frequency', c.ear, v)
      const other = c.ear === 'left' ? s.right : s.left
      const beat = Math.abs(v - other)
      return `${c.ear === 'left' ? 'L' : 'R'} ${v.toFixed(2)} Hz · ${beat.toFixed(2)} Hz beat`
    }
  }
}

let sceneLoad: Promise<Scene3D | null> | null = null

/** Loads Three.js on first use; concurrent callers share the same load. */
function ensureScene(): Promise<Scene3D | null> {
  sceneLoad ??= loadScene()
  return sceneLoad
}

async function loadScene(): Promise<Scene3D | null> {
  if (!canvas3d.value) return null
  loading3d.value = true
  try {
    const { Scene3D } = await import('@/visualizers/scene3d')
    scene.value = new Scene3D(canvas3d.value, {
      onYaw: yaw => props.player.setListenerYaw(yaw),
      onPose: (pos, fwd, up) => props.player.setListenerPose(pos, fwd, up),
      onSessionChange: (mode) => {
        xrSession.value = mode
        if (!mode && dimension.value !== '3d') scene.value?.stop()
      },
      onSelect: () => emit('togglePlay'),
      onSqueeze: shuffle,
      onControl: handleControl,
    })
    scene.value.setMode(mode3d.value)
    if (dimension.value === '3d') scene.value.start(tick)
    resize()
    return scene.value
  }
  catch (err) {
    error3d.value = err instanceof Error ? err.message : String(err)
    dimension.value = '2d'
    sceneLoad = null
    return null
  }
  finally {
    loading3d.value = false
  }
}

/** Checked without loading Three.js, so the 3D chunk stays lazy. */
async function detectXR() {
  const xr = navigator.xr
  if (!xr) return
  const check = (m: XRMode) => xr.isSessionSupported(m).catch(() => false)
  const [vr, ar] = await Promise.all([check('immersive-vr'), check('immersive-ar')])
  xrSupport.value = { vr, ar }
}

async function enterXR(mode: XRMode) {
  xrError.value = ''
  // In a headset the page's Play button is out of reach, so start the audio
  // now (this click is the user gesture browsers require).
  if (!props.playing) emit('play')
  dimension.value = '3d'
  try {
    const s = await ensureScene()
    await s?.enterXR(mode)
  }
  catch (err) {
    xrError.value = err instanceof Error ? err.message : String(err)
  }
}

watch(dimension, async (d) => {
  if (d === '3d') {
    const s = await ensureScene()
    s?.start(tick)
  }
  else {
    scene.value?.stop()
    props.player.setListenerYaw(0)
  }
})
watch(mode3d, m => scene.value?.setMode(m))

// --- Analysis --------------------------------------------------------------
const timeL = new Float32Array(4096)
const timeR = new Float32Array(4096)
const freqL = new Uint8Array(2048)
const freqR = new Uint8Array(2048)

function bin(freq: number, bins: number): number {
  return Math.min(bins - 1, Math.round((freq / (props.player.sampleRate / 2)) * bins))
}

/** Peak of log-spaced band i (of `count`) between 20 Hz and 16 kHz. */
function band(i: number, count: number, data: Uint8Array): number {
  const bins = data.length
  const lo = bin(20 * (16000 / 20) ** (i / count), bins)
  const hi = Math.max(lo, bin(20 * (16000 / 20) ** ((i + 1) / count), bins))
  let max = 0
  for (let b = lo; b <= hi; b++) max = Math.max(max, data[b]!)
  return max / 255
}

const rms = (a: Float32Array, b?: Float32Array, n = 1024) => {
  let sum = 0
  for (let i = 0; i < n; i++) sum += (b ? (a[i]! + b[i]!) / 2 : a[i]!) ** 2
  return Math.sqrt(sum / n)
}

function readFrame(): AudioFrame {
  const a = props.player.analysers
  if (a && props.playing) {
    a.left.getFloatTimeDomainData(timeL)
    a.right.getFloatTimeDomainData(timeR)
    a.left.getByteFrequencyData(freqL)
    a.right.getByteFrequencyData(freqR)
  }
  else {
    timeL.fill(0)
    timeR.fill(0)
    freqL.fill(0)
    freqR.fill(0)
  }
  let peak = 0
  for (let i = 0; i < timeL.length; i++) peak = Math.max(peak, Math.abs(timeL[i]!), Math.abs(timeR[i]!))
  const gain = peak > 0.002 ? 0.9 / peak : 0
  const s = props.settings
  return {
    timeL,
    timeR,
    freqL,
    freqR,
    gain,
    pulse: Math.min(1, rms(timeL, timeR) * gain * 1.4),
    levelL: Math.min(1, rms(timeL) * gain * 1.4),
    levelR: Math.min(1, rms(timeR) * gain * 1.4),
    band,
    palette,
    now: performance.now() / 1000,
    elapsed: props.player.elapsed,
    playing: props.playing,
    left: s.left,
    right: s.right,
    beat: Math.abs(s.right - s.left),
    spatial: s.spatial,
    noise: s.noise,
  }
}

// --- Render loop -----------------------------------------------------------
let raf = 0
let resizeObserver: ResizeObserver | undefined

/** One frame of audio data (and palette drift) — shared by the 2D and 3D loops. */
function tick(): AudioFrame {
  if (drift.value) palette.drift(0.15)
  return readFrame()
}

function frame() {
  raf = requestAnimationFrame(frame)
  if (dimension.value === '3d') return // Scene3D runs its own (XR-capable) loop
  const f = tick()
  const el = canvas2d.value
  const g = el?.getContext('2d')
  if (el && g) draw2d(mode2d.value, g, el.width, el.height, window.devicePixelRatio || 1, f)
}

function resize() {
  const dpr = window.devicePixelRatio || 1
  const c2 = canvas2d.value
  if (c2 && c2.clientWidth) {
    c2.width = Math.round(c2.clientWidth * dpr)
    c2.height = Math.round(c2.clientHeight * dpr)
  }
  const c3 = canvas3d.value
  if (c3 && scene.value) scene.value.resize(c3.clientWidth, c3.clientHeight)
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
  if (canvas2d.value) resizeObserver.observe(canvas2d.value)
  if (canvas3d.value) resizeObserver.observe(canvas3d.value)
  document.addEventListener('fullscreenchange', onFullscreenChange)
  raf = requestAnimationFrame(frame)
  void detectXR()
})

onBeforeUnmount(() => {
  cancelAnimationFrame(raf)
  resizeObserver?.disconnect()
  document.removeEventListener('fullscreenchange', onFullscreenChange)
  scene.value?.dispose()
})
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>Visualizer</CardTitle>
      <CardDescription>
        Nine 2D styles and nine 3D scenes, in random colors.
        <template v-if="dimension === '3d'">Drag to look around, scroll or pinch to zoom.</template>
        <template v-else>Tap the canvas for a new palette.</template>
      </CardDescription>
    </CardHeader>
    <CardContent class="space-y-4">
      <div class="flex flex-wrap items-end gap-3">
        <div class="inline-flex rounded-lg border p-0.5" role="radiogroup" aria-label="Dimension">
          <Button
            v-for="d in (['2d', '3d'] as const)"
            :key="d"
            size="sm"
            :variant="dimension === d ? 'default' : 'ghost'"
            role="radio"
            :aria-checked="dimension === d"
            @click="dimension = d"
          >
            <component :is="d === '2d' ? Square : Box" class="size-3.5" />
            {{ d.toUpperCase() }}
          </Button>
        </div>
        <div class="min-w-40 flex-1 space-y-2">
          <Label for="viz-mode">Style</Label>
          <Select :model-value="mode" @update:model-value="setMode">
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
        v-if="xrSupport.vr || xrSupport.ar"
        class="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/40 p-2"
      >
        <template v-if="!xrSession">
          <Button v-if="xrSupport.vr" size="sm" @click="enterXR('immersive-vr')">
            <Glasses class="size-4" />
            Enter VR
          </Button>
          <Button v-if="xrSupport.ar" size="sm" variant="outline" @click="enterXR('immersive-ar')">
            <ScanEye class="size-4" />
            Enter AR
          </Button>
          <span class="text-xs text-muted-foreground">
            Head tracking steers the spatial noise. Left stick walks, right stick turns and sets volume,
            A/B change scene, X/Y change preset, right trigger plays/pauses. Hold the left stick down to exit.
            A help card rides on your left controller. Hand tracking: pinch to play/pause, two fists to exit.
          </span>
        </template>
        <template v-else>
          <span class="text-sm">In {{ xrSession === 'immersive-ar' ? 'AR' : 'VR' }}: hold the left thumbstick down (or make a fist with both hands) to leave.</span>
          <Button size="sm" variant="outline" @click="scene?.exitXR()">
            Exit
          </Button>
        </template>
      </div>
      <p v-if="xrError" class="text-sm text-destructive">
        Couldn't start the XR session: {{ xrError }}
      </p>

      <p v-if="error3d" class="text-sm text-destructive">
        3D isn't available on this device: {{ error3d }}
      </p>

      <div
        ref="container"
        class="relative overflow-hidden rounded-lg border bg-[#08080a]"
        :class="fullscreen ? 'flex items-center justify-center rounded-none border-0' : ''"
      >
        <canvas
          v-show="dimension === '2d'"
          ref="canvas2d"
          class="block w-full cursor-pointer"
          :class="fullscreen ? 'h-svh' : 'aspect-video'"
          role="img"
          :aria-label="`${modeLabel} audio visualization`"
          @click="shuffle"
        />
        <canvas
          v-show="dimension === '3d'"
          ref="canvas3d"
          class="block w-full cursor-grab touch-none active:cursor-grabbing"
          :class="fullscreen ? 'h-svh' : 'aspect-video'"
          role="img"
          :aria-label="`${modeLabel} 3D audio visualization`"
        />

        <p
          v-if="loading3d"
          class="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-white/60"
        >
          Loading 3D…
        </p>
        <p
          v-else-if="!playing"
          class="pointer-events-none absolute inset-x-0 bottom-3 text-center text-sm text-white/60"
        >
          Press Play to start the visualizer
        </p>

        <div
          v-if="dimension === '3d' && mode3d === 'spatial'"
          class="absolute bottom-3 left-3 flex max-w-[70%] items-center gap-2 rounded-md bg-black/50 px-2.5 py-1.5 text-xs text-white/80 backdrop-blur"
          :class="{ 'bottom-10': !playing }"
        >
          <Switch
            id="viz-spatial"
            size="sm"
            :model-value="settings.spatial"
            @update:model-value="emit('toggleSpatial')"
          />
          <label for="viz-spatial">
            Spatial noise
            <span v-if="!Object.values(settings.noise).some(v => v > 0)" class="text-white/50">· turn up a noise layer to hear it</span>
          </label>
        </div>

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
