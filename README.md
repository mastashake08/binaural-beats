# Binaural Beat Generator

A Vue 3 + [shadcn-vue](https://www.shadcn-vue.com/) app that generates binaural beats with the Web Audio API.

**Live:** https://mastashake08.github.io/binaural-beats/

## Features

- Separate frequency controls for the left and right ear (20–1500 Hz)
- Presets for Delta, Theta, Alpha, Beta and Gamma bands, with the resulting beat frequency and band shown live
- Sine, triangle, square and sawtooth waveforms, plus volume control
- **Noise layers:** white, pink and brown noise, each with its own level, in decorrelated stereo
- **Spatial noise (3D audio):** noise layers become HRTF sound sources orbiting your head; the binaural tones stay locked to each ear (spatialising them would cancel the beat). Orbits run on the audio thread, so they continue with the screen locked and are rendered into exports
- **Visualizer:** 9 2D styles (radial, kaleidoscope, tunnel, particles, interference, stereo field, waveforms, spectrum, spectrogram) and 9 lazily-loaded Three.js scenes (spatial field, binaural helix, particle sphere, galaxy, crystal lattice, wormhole, aurora, interference pool, spectrum terrain), with random color palettes, color drift and full screen. In the spatial field you can drag to turn your head and hear the sound field rotate
- **WAV export** from 1 to 60 minutes (44.1 kHz, 16-bit stereo) with a fade in and out
- **Batch export:** queue tracks (or all presets) and download one ZIP
- **WebXR (VR and AR):** Enter VR / Enter AR buttons appear when a headset is available (Quest Browser, Vision Pro Safari, PC VR in Chrome). Scenes are placed at room scale, and real head tracking drives the audio listener, so the spatial noise stays fixed in the room as you turn and move. Hand pinch toggles play/pause; making a fist with both hands for 1.5 s exits. With Quest Touch (or any xr-standard) controllers:
  - **Left stick:** walk where you're looking (click to recenter). **Hold it down for 1.5 s to exit VR.** Walking moves the audio listener too, so you can step up to the spatial noise sources.
  - **Right stick:** left/right snap-turns 30°, up/down sets the volume.
  - **Right trigger (tap):** play/pause · **Right grip:** new colors
  - **Hold a trigger + move that stick:** tune that ear. Left controller tunes the left ear, right controller the right ear. Up/down glides the frequency (the further you push, the faster, up to 25 Hz/s); a sideways flick nudges it by ±0.1 Hz. The headset shows the new frequency and the beat. Walking, turning and volume pause while the trigger is held.
  - **A / B:** next / previous 3D scene
  - **X / Y:** previous / next preset (changes the beat frequency)
  - **Left grip:** spatial noise on/off · **Left trigger (tap):** color drift on/off
  - **Right stick click:** hide/show the controls card on your left controller

  Each change shows a short label in front of you and gives a small haptic tick.

  AR mode shows the scene in your room via passthrough
- **Media controls:** play/pause and next/previous preset from the lock screen, notification shade, headset buttons and media keys ([Media Session API](https://developer.mozilla.org/docs/Web/API/Media_Session_API))
- Installable PWA that works fully offline
- Light and dark mode

Use stereo headphones: binaural beats depend on each ear hearing a different tone.

## How it works

Two `OscillatorNode`s feed separate inputs of a `ChannelMergerNode`, so one tone goes only to the left channel and the other only to the right. The perceived beat equals the difference between the two frequencies. The same graph is used for live playback (`AudioContext`) and for export (`OfflineAudioContext`). Exports render in 30-second chunks, carrying oscillator phase (via phase-shifted `PeriodicWave`s) and noise loop position across chunks so the joins are seamless and memory stays flat for long files. Batch exports stream each WAV straight into the ZIP. See [`src/lib/binaural.ts`](src/lib/binaural.ts).

## Author

Made by [Jyrone Parker](https://www.jyroneparker.com): [YouTube](https://youtube.com/c/jyroneparker) · [TikTok](https://www.tiktok.com/@jyroneparker) · [Instagram](https://instagram.com/mastashake08) · [X](https://x.com/mastashake08) · [GitHub](https://github.com/mastashake08)

## Development

```sh
npm install
npm run dev      # start the dev server
npm run build    # type-check and build to dist/
```

## Icons

PWA icons in `public/` are generated from `public/favicon.svg`. After changing the SVG, run:

```sh
npx pwa-assets-generator --override
```

## Deployment

Every push to `main` builds the app and deploys it to GitHub Pages via [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml).
