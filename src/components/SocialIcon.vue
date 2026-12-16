<script setup lang="ts">
defineProps<{ path: string, label?: string }>()
</script>

<template>
  <svg
    viewBox="0 0 24 24"
    fill="currentColor"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="label ? undefined : 'true'"
  >
    <path :d="path" />
  </svg>
</template>
