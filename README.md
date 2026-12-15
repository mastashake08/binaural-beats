# Binaural Beat Generator

A Vue 3 + [shadcn-vue](https://www.shadcn-vue.com/) app that generates binaural beats with the Web Audio API.

**Live:** https://mastashake08.github.io/binaural-beats/

## Features

- Separate frequency controls for the left and right ear (20–1500 Hz)
- Presets for Delta, Theta, Alpha, Beta and Gamma bands, with the resulting beat frequency and band shown live
- Sine, triangle, square and sawtooth waveforms, plus volume control
- Real-time playback with smooth parameter changes (no clicks)
- Export a 5-minute stereo `.wav` (44.1 kHz, 16-bit PCM) rendered offline with `OfflineAudioContext`, with a 3-second fade in and out
- Light and dark mode
- Installable PWA ([vite-plugin-pwa](https://vite-pwa-org.netlify.app/)) that works fully offline, with an in-app Install button (Chrome, Edge, Android) and an Add to Home Screen hint on iOS

Use stereo headphones: binaural beats depend on each ear hearing a different tone.

## How it works

Two `OscillatorNode`s feed separate inputs of a `ChannelMergerNode`, so one tone goes only to the left channel and the other only to the right. The perceived beat equals the difference between the two frequencies. The same graph is used for live playback (`AudioContext`) and for export (`OfflineAudioContext`), and the rendered buffer is encoded to WAV in the browser. See [`src/lib/binaural.ts`](src/lib/binaural.ts).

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
