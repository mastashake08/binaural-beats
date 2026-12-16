<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { ListPlus, Package, Plus, Trash2, X } from '@lucide/vue'
import FollowDialog from '@/components/FollowDialog.vue'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import {
  NOISE_TYPES,
  bandFor,
  cloneSettings,
  formatBytes,
  wavBytes,
  renderBatchZip,
  type BatchItem,
  type ToneSettings,
} from '@/lib/binaural'
import { PRESETS, matchPreset } from '@/lib/presets'

const props = defineProps<{ settings: ToneSettings, durationSec: number }>()

const queue = ref<BatchItem[]>([])
let nextId = 1

function add(label: string, settings: ToneSettings) {
  queue.value.push({ id: nextId++, label, settings: cloneSettings(settings) })
}

function addCurrent() {
  add(matchPreset(props.settings)?.name ?? 'Custom', props.settings)
}

/** Every preset, keeping the current waveform, volume and noise layers. */
function addAllPresets() {
  for (const p of PRESETS) {
    add(p.name, { ...cloneSettings(props.settings), left: p.carrier, right: p.carrier + p.beat })
  }
}

function remove(id: number) {
  queue.value = queue.value.filter(i => i.id !== id)
}

function summary(s: ToneSettings) {
  const beat = Math.abs(s.right - s.left)
  const noise = NOISE_TYPES.filter(t => s.noise[t] > 0)
  return {
    freqs: `L ${s.left} Hz · R ${s.right} Hz`,
    beat: `${Number(beat.toFixed(2))} Hz ${bandFor(beat).name}`,
    extra: [
      s.waveform,
      ...noise.map(t => `${t} ${Math.round(s.noise[t] * 100)}%`),
      ...(s.spatial && noise.length ? ['spatial'] : []),
    ].join(' · '),
  }
}

const estimatedSize = computed(() => formatBytes(queue.value.length * wavBytes(props.durationSec)))
const minutes = computed(() => Number((props.durationSec / 60).toFixed(2)))

const rendering = ref(false)
const progress = ref(0)
const currentIndex = ref(0)
const error = ref('')
const result = ref<{ url: string, name: string, size: string } | null>(null)
const followOpen = ref(false)

function clearResult() {
  if (result.value) URL.revokeObjectURL(result.value.url)
  result.value = null
}

async function exportZip() {
  if (!queue.value.length) return
  rendering.value = true
  progress.value = 0
  error.value = ''
  clearResult()

  try {
    const count = queue.value.length
    const blob = await renderBatchZip(queue.value, {
      durationSec: props.durationSec,
      onItem: (i) => { currentIndex.value = i },
      onProgress: (f) => { progress.value = Math.round(f * 100) },
    })
    const date = new Date().toLocaleDateString('en-CA') // local YYYY-MM-DD
    result.value = {
      url: URL.createObjectURL(blob),
      name: `binaural-batch_${count}-tracks_${date}.zip`,
      size: formatBytes(blob.size),
    }
    followOpen.value = true
  }
  catch (err) {
    error.value = err instanceof Error ? err.message : String(err)
  }
  finally {
    rendering.value = false
  }
}

function save() {
  if (!result.value) return
  const a = document.createElement('a')
  a.href = result.value.url
  a.download = result.value.name
  a.click()
}

onBeforeUnmount(clearResult)
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>Batch export</CardTitle>
      <CardDescription>
        Queue several tracks and download them together as one ZIP of {{ minutes }}-minute WAVs.
      </CardDescription>
    </CardHeader>
    <CardContent class="space-y-4">
      <div class="flex flex-col gap-2 sm:flex-row">
        <Button variant="outline" class="sm:flex-1" :disabled="rendering" @click="addCurrent">
          <Plus class="size-4" />
          Add current settings
        </Button>
        <Button variant="outline" class="sm:flex-1" :disabled="rendering" @click="addAllPresets">
          <ListPlus class="size-4" />
          Add all 5 presets
        </Button>
      </div>

      <p v-if="!queue.length" class="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
        No tracks queued yet.
      </p>

      <ol v-else class="divide-y rounded-lg border">
        <li
          v-for="(item, i) in queue"
          :key="item.id"
          class="flex items-center gap-3 px-3 py-2.5"
          :class="{ 'bg-muted/50': rendering && i === currentIndex }"
        >
          <span class="w-5 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{{ i + 1 }}</span>
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2 text-sm">
              <span class="font-medium">{{ item.label }}</span>
              <Badge variant="secondary">{{ summary(item.settings).beat }}</Badge>
            </div>
            <p class="truncate text-xs text-muted-foreground">
              {{ summary(item.settings).freqs }} · {{ summary(item.settings).extra }}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            class="size-8 shrink-0"
            :disabled="rendering"
            :aria-label="`Remove track ${i + 1}`"
            @click="remove(item.id)"
          >
            <X class="size-4" />
          </Button>
        </li>
      </ol>

      <div v-if="rendering" class="space-y-2">
        <Progress :model-value="progress" />
        <p class="text-sm tabular-nums text-muted-foreground">
          Rendering track {{ currentIndex + 1 }} of {{ queue.length }}… {{ progress }}%
        </p>
      </div>
      <p v-if="error" class="text-sm text-destructive">
        Batch export failed: {{ error }}
      </p>
      <div v-if="result && !rendering" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
        <span class="truncate font-medium">{{ result.name }}</span>
        <div class="flex items-center gap-2">
          <Badge variant="outline">{{ result.size }}</Badge>
          <Button size="sm" variant="outline" @click="followOpen = true">
            Download again
          </Button>
        </div>
      </div>
    </CardContent>
    <CardFooter class="flex flex-col gap-2 sm:flex-row">
      <Button size="lg" class="w-full sm:flex-1" :disabled="rendering || !queue.length" @click="exportZip">
        <Package class="size-4" />
        <template v-if="rendering">
          Generating…
        </template>
        <template v-else-if="queue.length">
          Export {{ queue.length }} {{ queue.length === 1 ? 'track' : 'tracks' }} as ZIP (~{{ estimatedSize }})
        </template>
        <template v-else>
          Export as ZIP
        </template>
      </Button>
      <Button
        v-if="queue.length && !rendering"
        size="lg"
        variant="outline"
        class="w-full sm:w-auto"
        @click="queue = []"
      >
        <Trash2 class="size-4" />
        Clear
      </Button>
    </CardFooter>
    <FollowDialog v-model:open="followOpen" :file-name="result?.name" :size="result?.size" @download="save" />
  </Card>
</template>
