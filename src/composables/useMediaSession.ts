import { onBeforeUnmount, watch, type Ref } from 'vue'

export interface MediaInfo {
  title: string
  artist: string
  album: string
}

export interface MediaSessionOptions {
  playing: Readonly<Ref<boolean>>
  info: Readonly<Ref<MediaInfo>>
  onPlay: () => void | Promise<void>
  onPause: () => void
  onNext?: () => void
  onPrevious?: () => void
}

/**
 * Hooks the app into the OS media controls (lock screen, notification shade,
 * headset buttons, keyboard media keys, desktop media hub) via the Media
 * Session API.
 *
 * Browsers only surface those controls — and on iOS only keep audio running in
 * the background or with the silent switch on — while an HTML media element
 * is playing. Web Audio alone doesn't count, so while the tones play we also
 * loop an inaudible "keep-alive" track through an <audio> element.
 */
export function useMediaSession(opts: MediaSessionOptions) {
  const supported = typeof navigator !== 'undefined' && 'mediaSession' in navigator
  const keepAlive = new Audio()
  keepAlive.loop = true
  keepAlive.preload = 'auto'
  keepAlive.src = URL.createObjectURL(inaudibleWav(10))

  // Some browsers pause media on their own (headphones unplugged, a phone
  // call, another app taking audio focus). Mirror that in the app.
  let pausingOurselves = false
  keepAlive.addEventListener('pause', () => {
    if (!pausingOurselves && opts.playing.value) opts.onPause()
  })

  /** Call from the same user gesture that starts the Web Audio playback. */
  function activate() {
    // Safari 17+: route through the "playback" category so the ring/silent
    // switch doesn't mute the tones.
    const audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
    if (audioSession) audioSession.type = 'playback'
    keepAlive.play().catch(() => {
      // Autoplay refused; Web Audio still plays, just without OS controls.
    })
  }

  function deactivate() {
    pausingOurselves = true
    keepAlive.pause()
    pausingOurselves = false
  }

  if (supported) {
    const ms = navigator.mediaSession
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['play', () => { activate(); void opts.onPlay() }],
      ['pause', () => opts.onPause()],
      ['stop', () => opts.onPause()],
      ['nexttrack', opts.onNext ? () => opts.onNext!() : null],
      ['previoustrack', opts.onPrevious ? () => opts.onPrevious!() : null],
    ]
    for (const [action, handler] of handlers) {
      try {
        ms.setActionHandler(action, handler)
      }
      catch {
        // Action not supported by this browser.
      }
    }

    const artwork = ['192x192', '512x512'].map(size => ({
      src: new URL(`${import.meta.env.BASE_URL}pwa-${size}.png`, location.origin).href,
      sizes: size,
      type: 'image/png',
    }))

    watch(opts.info, (info) => {
      ms.metadata = new MediaMetadata({ ...info, artwork })
    }, { immediate: true })
  }

  watch(opts.playing, (playing) => {
    if (!playing) deactivate()
    if (supported) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
  })

  onBeforeUnmount(() => {
    deactivate()
    URL.revokeObjectURL(keepAlive.src)
    if (supported) navigator.mediaSession.metadata = null
  })

  return { activate }
}

/**
 * A mono WAV of ±1 LSB dither: inaudible (about -96 dBFS) but not digital
 * silence, which some browsers treat as "not really playing". Chrome only
 * shows media controls for tracks of at least 5 seconds.
 */
function inaudibleWav(seconds: number): Blob {
  const sampleRate = 8000
  const frames = seconds * sampleRate
  const buffer = new ArrayBuffer(44 + frames * 2)
  const view = new DataView(buffer)
  const str = (o: number, s: string) => [...s].forEach((ch, i) => view.setUint8(o + i, ch.charCodeAt(0)))
  str(0, 'RIFF')
  view.setUint32(4, 36 + frames * 2, true)
  str(8, 'WAVE')
  str(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  str(36, 'data')
  view.setUint32(40, frames * 2, true)
  const pcm = new Int16Array(buffer, 44)
  for (let i = 0; i < frames; i++) pcm[i] = Math.random() < 0.5 ? -1 : 1
  return new Blob([buffer], { type: 'audio/wav' })
}
