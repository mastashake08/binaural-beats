<script setup lang="ts">
import { computed } from 'vue'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Slider } from '@/components/ui/slider'
import { MAX_FREQ, MIN_FREQ, clampFreq } from '@/lib/binaural'

const props = defineProps<{ id: string, label: string, ear: 'L' | 'R' }>()
const model = defineModel<number>({ required: true })

const sliderValue = computed({
  get: () => [model.value],
  set: (v: number[] | undefined) => {
    if (v?.[0] !== undefined) model.value = v[0]
  },
})

function onInput(value: string | number) {
  const n = Number(value)
  if (value !== '' && Number.isFinite(n)) model.value = clampFreq(Math.round(n * 100) / 100)
}
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-3">
      <Label :for="props.id" class="flex items-center gap-2">
        <span
          class="inline-flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
        >{{ props.ear }}</span>
        {{ props.label }}
      </Label>
      <div class="flex items-center gap-1.5">
        <Input
          :id="props.id"
          type="number"
          inputmode="decimal"
          class="h-8 w-24 text-right tabular-nums"
          :min="MIN_FREQ"
          :max="MAX_FREQ"
          step="0.1"
          :model-value="model"
          @update:model-value="onInput"
        />
        <span class="text-sm text-muted-foreground">Hz</span>
      </div>
    </div>
    <Slider
      v-model="sliderValue"
      :min="MIN_FREQ"
      :max="MAX_FREQ"
      :step="0.5"
      :aria-label="`${props.label} frequency`"
    />
  </div>
</template>
