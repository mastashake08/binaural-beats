<script setup lang="ts">
import { Download, ExternalLink } from '@lucide/vue'
import SocialIcon from '@/components/SocialIcon.vue'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { AUTHOR, SOCIALS } from '@/lib/social'

defineProps<{ fileName?: string, size?: string }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ download: [] }>()

// Every choice downloads: following just also opens the profile in a new tab.
function choose() {
  emit('download')
  open.value = false
}
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent class="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>Follow to download</DialogTitle>
        <DialogDescription>
          Your track is ready. If you like this free tool, follow {{ AUTHOR.name }}. Your download starts as soon as you pick an option.
        </DialogDescription>
      </DialogHeader>

      <div v-if="fileName" class="truncate rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
        {{ fileName }}<template v-if="size"> · {{ size }}</template>
      </div>

      <div class="grid gap-2">
        <a
          v-for="s in SOCIALS"
          :key="s.name"
          :href="s.url"
          target="_blank"
          rel="noopener me"
          class="group flex items-center gap-3 rounded-lg border px-3 py-2.5 text-sm transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          @click="choose"
        >
          <span
            class="flex size-8 shrink-0 items-center justify-center rounded-md text-white ring-1 ring-white/15"
            :style="{ backgroundColor: s.color }"
          >
            <SocialIcon :path="s.path!" class="size-4" />
          </span>
          <span class="flex-1">
            <span class="font-medium">Follow on {{ s.name }}</span>
            <span class="block text-xs text-muted-foreground">{{ s.handle }}</span>
          </span>
          <ExternalLink class="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
        </a>
      </div>

      <DialogFooter>
        <Button variant="ghost" class="w-full" @click="choose">
          <Download class="size-4" />
          Download without following
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>
