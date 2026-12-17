<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { Download, Globe, Headphones, MonitorDown, Moon, Play, Share, Square, Sun } from '@lucide/vue'
import BatchExport from '@/components/BatchExport.vue'
import FollowDialog from '@/components/FollowDialog.vue'
import FrequencyControl from '@/components/FrequencyControl.vue'
import SocialIcon from '@/components/SocialIcon.vue'
import Visualizer from '@/components/Visualizer.vue'
import { useInstallPrompt } from '@/composables/useInstallPrompt'
import { useMediaSession } from '@/composables/useMediaSession'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import {
  BinauralPlayer,
  NOISE_TYPES,
  bandFor,
  formatBytes,
  renderWav,
  wavBytes,
  wavFileName,
  type NoiseType,
  type ToneSettings,
  type Waveform,
} from '@/lib/binaural'
import { DURATIONS_MIN, NOISE_INFO, PRESETS as presets, matchPreset, type Preset } from '@/lib/presets'
import { AUTHOR, SOCIALS } from '@/lib/social'

const durationMin = ref(5)
const durationSec = computed(() => durationMin.value * 60)

const settings = reactive<ToneSettings>({
  left: 200,
  right: 210,
  volume: 0.5,
  waveform: 'sine',
  noise: { white: 0, pink: 0, brown: 0 },
  spatial: false,
})

function setNoise(type: NoiseType, v: number[] | undefined) {
  if (v?.[0] !== undefined) settings.noise[type] = v[0] / 100
}

const waveforms: { value: Waveform, label: string }[] = [
  { value: 'sine', label: 'Sine (recommended)' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'square', label: 'Square' },
  { value: 'sawtooth', label: 'Sawtooth' },
]

const beat = computed(() => Math.abs(settings.right - settings.left))
const beatLabel = computed(() => `${Number(beat.value.toFixed(2))} Hz`)
const band = computed(() => bandFor(beat.value))
const activePreset = computed(() => matchPreset(settings)?.name)

function applyPreset(p: Preset) {
  settings.left = p.carrier
  settings.right = p.carrier + p.beat
}

// --- Live playback ---------------------------------------------------------
const player = new BinauralPlayer(settings)
const playing = ref(false)

watch(settings, s => player.update(s), { deep: true })

async function play() {
  await player.start()
  playing.value = true
}

function pause() {
  player.stop()
  playing.value = false
}

function stepPreset(direction: 1 | -1) {
  const i = presets.findIndex(p => p.name === activePreset.value)
  const next = i === -1 ? (direction === 1 ? 0 : presets.length - 1) : (i + direction + presets.length) % presets.length
  applyPreset(presets[next]!)
}

// Lock screen / notification / media key controls.
const mediaSession = useMediaSession({
  playing,
  info: computed(() => ({
    title: `${activePreset.value ?? band.value.name} · ${beatLabel.value} binaural beat`,
    artist: `L ${settings.left} Hz · R ${settings.right} Hz`,
    album: 'Binaural Beat Generator',
  })),
  onPlay: play,
  onPause: pause,
  onNext: () => stepPreset(1),
  onPrevious: () => stepPreset(-1),
})

function togglePlay() {
  if (playing.value) {
    pause()
  }
  else {
    mediaSession.activate() // must run inside the click for iOS
    void play()
  }
}

onBeforeUnmount(() => player.dispose())

const volumeSlider = computed({
  get: () => [Math.round(settings.volume * 100)],
  set: (v: number[] | undefined) => {
    if (v?.[0] !== undefined) settings.volume = v[0] / 100
  },
})

// Pulse the visualizer at the beat rate (capped so it stays readable).
const pulseDuration = computed(() => `${1 / Math.min(Math.max(beat.value, 0.25), 12)}s`)

// --- WAV export ------------------------------------------------------------
const rendering = ref(false)
const progress = ref(0)
const exportError = ref('')
const download = ref<{ url: string, name: string, size: string } | null>(null)
const followOpen = ref(false)

async function generate() {
  rendering.value = true
  progress.value = 0
  exportError.value = ''
  if (download.value) URL.revokeObjectURL(download.value.url)
  download.value = null

  try {
    const duration = durationSec.value
    const blob = await renderWav(settings, {
      durationSec: duration,
      onProgress: (f) => { progress.value = Math.round(f * 100) },
    })
    download.value = {
      url: URL.createObjectURL(blob),
      name: wavFileName(settings, duration),
      size: formatBytes(blob.size),
    }
    followOpen.value = true
  }
  catch (err) {
    exportError.value = err instanceof Error ? err.message : String(err)
  }
  finally {
    rendering.value = false
  }
}

function triggerDownload() {
  if (!download.value) return
  const a = document.createElement('a')
  a.href = download.value.url
  a.download = download.value.name
  a.click()
}

// --- PWA install -----------------------------------------------------------
const { canPrompt, showIosHint, install } = useInstallPrompt()

// --- Theme -----------------------------------------------------------------
const dark = ref(true)
watch(dark, d => document.documentElement.classList.toggle('dark', d), { immediate: true })
</script>

<template>
  <div class="min-h-svh bg-background text-foreground">
    <div class="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10 sm:py-16">
      <header class="flex items-start justify-between gap-4">
        <div class="space-y-1">
          <h1 class="text-2xl font-semibold tracking-tight sm:text-3xl">
            Binaural Beat Generator
          </h1>
          <p class="text-sm text-muted-foreground">
            Set a tone for each ear. Your brain perceives the difference as a beat.
          </p>
        </div>
        <div class="flex items-center gap-2 pt-1">
          <Sun class="size-4 text-muted-foreground" />
          <Switch v-model="dark" aria-label="Dark mode" />
          <Moon class="size-4 text-muted-foreground" />
        </div>
      </header>

      <div class="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
        <Headphones class="size-4 shrink-0" />
        Use stereo headphones — binaural beats don't work through speakers.
      </div>

      <div
        v-if="canPrompt || showIosHint"
        class="flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between"
      >
        <div class="text-sm">
          <p class="font-medium">Install the app</p>
          <p v-if="canPrompt" class="text-muted-foreground">
            Works offline and opens in its own window.
          </p>
          <p v-else class="flex flex-wrap items-center gap-1 text-muted-foreground">
            Tap <Share class="inline size-4" /> Share, then “Add to Home Screen”.
          </p>
        </div>
        <Button v-if="canPrompt" size="sm" @click="install">
          <MonitorDown class="size-4" />
          Install
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Frequencies</CardTitle>
          <CardDescription>Start from a preset or dial in each ear yourself.</CardDescription>
        </CardHeader>
        <CardContent class="space-y-6">
          <div class="grid grid-cols-3 gap-2 sm:grid-cols-5">
            <Button
              v-for="p in presets"
              :key="p.name"
              :variant="activePreset === p.name ? 'default' : 'outline'"
              class="h-auto flex-col gap-0.5 py-2"
              @click="applyPreset(p)"
            >
              <span class="font-medium">{{ p.name }}</span>
              <span class="text-xs opacity-70">{{ p.hint }} · {{ p.beat }} Hz</span>
            </Button>
          </div>

          <Separator />

          <FrequencyControl id="left-freq" v-model="settings.left" label="Left ear" ear="L" />
          <FrequencyControl id="right-freq" v-model="settings.right" label="Right ear" ear="R" />

          <div class="flex items-center gap-4 rounded-lg border p-4">
            <div class="relative flex size-14 shrink-0 items-center justify-center">
              <span
                class="absolute inset-0 rounded-full bg-primary/20"
                :class="{ 'animate-beat': playing && beat > 0 }"
                :style="{ animationDuration: pulseDuration }"
              />
              <span class="size-4 rounded-full bg-primary" />
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <span class="text-2xl font-semibold tabular-nums">{{ beatLabel }}</span>
                <Badge variant="secondary">
                  {{ band.name }} · {{ band.range }}
                </Badge>
              </div>
              <p class="text-sm text-muted-foreground">
                {{ beat === 0 ? 'Both ears match — no beat.' : band.description }}
              </p>
              <p v-if="beat > 40" class="mt-1 text-xs text-muted-foreground">
                Differences above ~40 Hz are hard to perceive as a beat.
              </p>
            </div>
          </div>

          <div class="grid gap-6 sm:grid-cols-2">
            <div class="space-y-3">
              <Label for="waveform">Waveform</Label>
              <Select
                :model-value="settings.waveform"
                @update:model-value="(v) => settings.waveform = v as Waveform"
              >
                <SelectTrigger id="waveform" class="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-for="w in waveforms" :key="w.value" :value="w.value">
                    {{ w.label }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="space-y-3">
              <div class="flex items-center justify-between">
                <Label>Volume</Label>
                <span class="text-sm tabular-nums text-muted-foreground">{{ volumeSlider[0] }}%</span>
              </div>
              <Slider v-model="volumeSlider" :min="0" :max="100" :step="1" aria-label="Volume" class="py-3" />
            </div>
          </div>
        </CardContent>
        <CardFooter>
          <Button size="lg" class="w-full" @click="togglePlay">
            <component :is="playing ? Square : Play" class="size-4" />
            {{ playing ? 'Stop' : 'Play' }}
          </Button>
        </CardFooter>
      </Card>

      <Visualizer
        :player="player"
        :playing="playing"
        :settings="settings"
        @toggle-spatial="settings.spatial = !settings.spatial"
        @play="!playing && togglePlay()"
        @toggle-play="togglePlay"
        @volume="(v) => settings.volume = v"
        @frequency="(ear, v) => settings[ear] = v"
        @step-preset="stepPreset"
      />

      <Card>
        <CardHeader>
          <CardTitle>Noise layers</CardTitle>
          <CardDescription>
            Blend in background noise under the tones. Each layer plays in stereo and is included in exports.
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-6">
          <div v-for="type in NOISE_TYPES" :key="type" class="space-y-3">
            <div class="flex items-start justify-between gap-3">
              <div>
                <Label :for="`noise-${type}`">{{ NOISE_INFO[type].label }}</Label>
                <p class="text-xs text-muted-foreground">{{ NOISE_INFO[type].description }}</p>
              </div>
              <span class="text-sm tabular-nums text-muted-foreground">
                {{ settings.noise[type] ? `${Math.round(settings.noise[type] * 100)}%` : 'Off' }}
              </span>
            </div>
            <Slider
              :id="`noise-${type}`"
              :model-value="[Math.round(settings.noise[type] * 100)]"
              :min="0"
              :max="100"
              :step="1"
              :aria-label="NOISE_INFO[type].label"
              @update:model-value="(v) => setNoise(type, v)"
            />
          </div>

          <Separator />

          <div class="flex items-start justify-between gap-4">
            <div class="space-y-1">
              <Label for="spatial">Spatial noise (3D audio)</Label>
              <p class="text-xs text-muted-foreground">
                Each noise layer becomes a sound source circling your head. The binaural tones stay
                locked to each ear, since moving them would cancel the beat. Included in exports;
                switch the visualizer to 3D → Spatial field to see the layers and drag to turn your head.
              </p>
            </div>
            <Switch id="spatial" v-model="settings.spatial" />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Export</CardTitle>
          <CardDescription>
            Render the current settings, noise included, to a stereo WAV (44.1 kHz, 16-bit) with a gentle fade in and out.
          </CardDescription>
        </CardHeader>
        <CardContent class="space-y-4">
          <div class="space-y-2">
            <Label for="duration">Length</Label>
            <Select
              :model-value="String(durationMin)"
              :disabled="rendering"
              @update:model-value="(v) => durationMin = Number(v)"
            >
              <SelectTrigger id="duration" class="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="m in DURATIONS_MIN" :key="m" :value="String(m)">
                  {{ m }} {{ m === 1 ? 'minute' : 'minutes' }} · {{ formatBytes(wavBytes(m * 60)) }}
                </SelectItem>
              </SelectContent>
            </Select>
            <p class="text-xs text-muted-foreground">
              Also used for batch export.
              <template v-if="durationMin > 20">Long files are large and may be slow to save on phones.</template>
            </p>
          </div>
          <div v-if="rendering" class="space-y-2">
            <Progress :model-value="progress" />
            <p class="text-sm tabular-nums text-muted-foreground">
              Rendering… {{ progress }}%
            </p>
          </div>
          <p v-if="exportError" class="text-sm text-destructive">
            Export failed: {{ exportError }}
          </p>
          <div v-if="download" class="space-y-3 rounded-lg border p-4">
            <div class="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span class="truncate font-medium">{{ download.name }}</span>
              <Badge variant="outline">{{ download.size }}</Badge>
            </div>
            <audio :src="download.url" controls class="w-full" />
          </div>
        </CardContent>
        <CardFooter class="flex flex-col gap-2 sm:flex-row">
          <Button size="lg" class="w-full sm:flex-1" :disabled="rendering" @click="generate">
            <Download class="size-4" />
            {{ rendering ? 'Generating…' : `Generate ${durationMin}-min WAV` }}
          </Button>
          <Button v-if="download && !rendering" size="lg" variant="outline" class="w-full sm:w-auto" @click="followOpen = true">
            Download again
          </Button>
        </CardFooter>
      </Card>

      <FollowDialog
        v-model:open="followOpen"
        :file-name="download?.name"
        :size="download?.size"
        @download="triggerDownload"
      />

      <BatchExport :settings="settings" :duration-sec="durationSec" />

      <footer class="space-y-4 border-t pt-6 text-center">
        <div>
          <p class="text-sm font-medium">
            Made by
            <a :href="AUTHOR.url" rel="author" target="_blank" class="underline underline-offset-4 hover:text-primary">{{ AUTHOR.name }}</a>
          </p>
          <p class="text-xs text-muted-foreground">Follow for more free tools and builds.</p>
        </div>
        <nav aria-label="Social media" class="flex flex-wrap justify-center gap-1">
          <Button as-child variant="ghost" size="icon-lg">
            <a :href="AUTHOR.url" target="_blank" rel="noopener me" aria-label="Website" title="jyroneparker.com">
              <Globe class="size-5" />
            </a>
          </Button>
          <Button v-for="s in SOCIALS" :key="s.name" as-child variant="ghost" size="icon-lg">
            <a :href="s.url" target="_blank" rel="noopener me" :aria-label="s.name" :title="`${s.name} · ${s.handle}`">
              <SocialIcon :path="s.path!" class="size-5" />
            </a>
          </Button>
        </nav>
        <p class="text-xs text-muted-foreground">
          Built with Vue 3, shadcn-vue and the Web Audio API. Everything runs in your browser.
          <a href="https://github.com/mastashake08/binaural-beats" target="_blank" rel="noopener" class="underline underline-offset-4">Source</a>
        </p>
      </footer>
    </div>
  </div>
</template>
