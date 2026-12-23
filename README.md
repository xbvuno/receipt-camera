<div align="center">
  <img src="./public/og-banner.png" alt="RECEIPT CAMERA — 1-bit monochrome thermal receipt camera and WebAssembly dithering PWA" width="100%" />

  <h1>RECEIPT CAMERA</h1>

  <p>
    Mobile-first 1-bit monochrome thermal receipt camera and WebAssembly dithering Progressive Web App.
  </p>

  <p>
    <a href="https://github.com/xbvuno/receipt-camera/actions/workflows/ci.yml">
      <img src="https://github.com/xbvuno/receipt-camera/actions/workflows/ci.yml/badge.svg" alt="CI" />
    </a>
    <a href="https://github.com/xbvuno/receipt-camera/actions/workflows/deploy.yml">
      <img src="https://github.com/xbvuno/receipt-camera/actions/workflows/deploy.yml/badge.svg" alt="Deploy to GitHub Pages" />
    </a>
  </p>

  <p>
    <strong><a href="https://xbvuno.github.io/receipt-camera/">Open Live App →</a></strong>
  </p>
</div>

---

## Features

- **1-Bit Thermal Paper Viewport** — Live monochrome viewfinder rendered on textured thermal receipt paper with instant shutter feedback.
- **9 WebAssembly Dithering Algorithms** — Powered by `ddot-wasm` inside a dedicated Web Worker: Only Palette (`DISABLED`), Floyd-Steinberg (`F-S`), Ordered Bayer, Atkinson, Jarvis-Judice-Ninke (`J-J-N`), Stucki, Burkes, Sierra, and Random with live per-frame animated noise.
- **Native Mobile Camera API Controls** — Direct `MediaDevices` camera controls for Mirror X/Y, Zoom, Focus (`AUTO` / `SINGLE` / `MANUAL`), EV, Exposure (`AUTO` / `SINGLE` / `MANUAL` ISO & Shutter), sensor ISP controls, preview FPS, torch, and camera flip, plus image import fallback.
- **Portrait-First Resize & Pixel Scale** — Portrait aspect-ratio center-cropping (`ORIGINAL`, `1:1`, `16:9`, `4:3`, `3:2`), 58 mm thermal printer default width (`384 px`, `16–2048 px`), and exact divisible pixel scaling (`1×–5×`).
- **Live Tone Adjustments** — Tactile dial controls for **Gamma**, **Blacks**, **Whites**, **Contrast**, and **Dithering** intensity.
- **Local IndexedDB Gallery & Export** — Persistent on-device photo roll with 1:1 swipe navigation, native Web Share API integration, and pure binary `#000000`/`#FFFFFF` PNG export.
- **Offline-First PWA** — Installable home-screen app with Workbox precaching so camera capture and dithering work completely offline with zero server uploads.

## Tech Stack

| Layer | Technology |
| --- | --- |
| UI Framework | [Svelte 5](https://svelte.dev/) |
| Build Tool | [Vite 8](https://vite.dev/) |
| Dithering Engine | [`ddot-wasm`](https://www.npmjs.com/package/ddot-wasm) (WebAssembly in Web Worker) |
| Offline / PWA | [Workbox](https://developer.chrome.com/docs/workbox/) (`workbox-build`) |
| Unit Testing | [Vitest](https://vitest.dev/) |
| Local Storage | IndexedDB & `localStorage` |

## Quick Start

```bash
# Install dependencies
npm install

# Start local dev server
npm run dev

# Run unit tests
npm test

# Build for root deployment (/)
npm run build

# Build for GitHub Pages (/receipt-camera/)
npm run build:pages

# Expose local dev server over HTTPS for mobile camera testing
npm run tunnel
```

## Architecture

```text
receipt-camera/
├── .github/workflows/
│   ├── ci.yml                  # Tests, dual builds, and post-build Pages verification
│   └── deploy.yml              # Automated GitHub Pages deployment
├── public/
│   ├── favicon.svg             # App icon & PWA assets
│   ├── icon-192.png / 512.png
│   ├── og-banner.png           # Open Graph social preview (1200×630)
│   ├── manifest.json           # Relative-path PWA manifest
│   ├── robots.txt              # Search crawler directives
│   ├── sitemap.xml             # XML sitemap with image metadata
│   └── 404.html                # GitHub Pages fallback redirect
├── src/
│   ├── assets/                 # Bundled Sono fonts, paper texture, shutter sound
│   ├── lib/
│   │   ├── components/         # Panels (Camera, Dither, Resize, Adjustments), Gallery, UI dials
│   │   ├── engine/             # DitherEngine worker coordinator & frame coalescing
│   │   ├── state/              # Svelte 5 reactive state, MediaSession, IndexedDB gallery
│   │   └── utils/              # Haptics, audio shutter, gradient dithering preview
│   ├── styles/                 # Design tokens and base styles
│   ├── workers/                # Dedicated WASM dithering Web Worker
│   ├── App.svelte
│   └── main.js
├── tests/                      # Vitest unit test suites (state, engine, gallery, utils, SEO)
├── index.html                  # SEO meta tags, Open Graph, Twitter Card & JSON-LD
├── vite.config.js
└── vitest.config.js
```

## Contributing

Contributions, bug reports, and improvements are welcome.

1. Fork the repository and create a new branch from `main`:
   ```bash
   git checkout -b feat/your-change
   ```
2. Install dependencies and make your changes:
   ```bash
   npm install
   ```
3. Verify that all unit tests and production builds pass before opening a pull request:
   ```bash
   npm test
   npm run build
   npm run build:pages
   ```
4. Open a pull request against `main` with a clear description of the change (and screenshots if modifying the UI). All pull requests are automatically validated by GitHub Actions CI.

For bugs or feature suggestions, please open an issue on [GitHub Issues](https://github.com/xbvuno/receipt-camera/issues).

## Credits & License

Created by **[Bruno Cerra (`xbvuno.dev`)](https://xbvuno.dev/)**.
Built on top of **[`dither-dot`](https://dither.xbvuno.dev/)**.

All processing runs locally in the browser; no camera frames or photos are ever transmitted to a server.
See the repository for licensing terms.
