import { computed, onBeforeUnmount, ref } from 'vue'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

/**
 * Tracks whether the app can be installed as a PWA.
 * Chromium browsers fire `beforeinstallprompt`; iOS Safari has no API, so
 * there we can only tell the user to use Share → Add to Home Screen.
 */
export function useInstallPrompt() {
  const deferred = ref<BeforeInstallPromptEvent | null>(null)
  const installed = ref(
    window.matchMedia('(display-mode: standalone)').matches
    || (navigator as Navigator & { standalone?: boolean }).standalone === true,
  )
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

  const canPrompt = computed(() => !installed.value && deferred.value !== null)
  const showIosHint = computed(() => !installed.value && isIos)

  const onPrompt = (e: Event) => {
    e.preventDefault()
    deferred.value = e as BeforeInstallPromptEvent
  }
  const onInstalled = () => {
    installed.value = true
    deferred.value = null
  }

  window.addEventListener('beforeinstallprompt', onPrompt)
  window.addEventListener('appinstalled', onInstalled)
  onBeforeUnmount(() => {
    window.removeEventListener('beforeinstallprompt', onPrompt)
    window.removeEventListener('appinstalled', onInstalled)
  })

  async function install() {
    const e = deferred.value
    if (!e) return
    await e.prompt()
    const { outcome } = await e.userChoice
    if (outcome === 'accepted') installed.value = true
    deferred.value = null
  }

  return { canPrompt, showIosHint, install }
}
