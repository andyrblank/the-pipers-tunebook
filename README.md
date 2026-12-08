# The Piper's Tunebook

**Live site:** <https://andyrblank.github.io/the-pipers-tunebook/>

A Blazor WebAssembly single-page application for bagpipe tunes with **the name of each melody note written above it**,
a multi-part player that follows the music, stacked multi-piper scores, printable A4 PDFs, and local in-browser
`.bww` / `.bwwm` opening & combining. Everything opened in the browser stays on your device.

## Here There Be Dragons

This project was spun out of a sheet music organizer website built for a volunteer bagpipe band. The code was developed with the help of AI agents (Claude, GitHub Copilot, Codex, and Antigravity/Gemini) both to save time and as a learning experience in agent-assisted development. While the agents were guided with coding and test-driven development practices, there may still be bugs or rough edges.

It is released as open source in the hope that it will be useful to others and improved by the community—issues and pull requests are welcome. It is provided as-is with no warranty (see [LICENSE](LICENSE)), so use at your own risk.

## Features

- **Highland Folio (Modern Earl of St. Andrews)** theme with automatic & manual Day / Night paper toggle.
- **Per-note letter annotations** (`LG`–`HA`, `DT`, `DS`, `birl`) and animated playhead with a sound picker
  (**Recorded chanter (CC0)** default, **Highland bagpipe (KCB)**, **Smallpipes (Walsh)**, and **Synthesized (original)** Web Audio) and adjustable Low A pitch (`420–500 Hz`).
- **Multi-part BWWM workflows (`/open`)**:
  1. **Combine multiple `.bww` files**: select two or more `.bww` files (or click **+ Add part (.bww)** from a single opened tune), name and reorder parts, inspect live compatibility (beat/tempo/meter checks & whether parts can stack on one score), open directly into the Practice view for synchronized playback & stacked sheet music, and download as a single `.bwwm` file.
  2. **Open a `.bwwm` file directly**: load a multi-part `.bwwm` bundle in the browser with part switching, play-along voices, stacked scores, A4 printing, and single-part `.bww` export.
- **C# first, TypeScript second**: parsing, MEI generation, BWWM read/write, and compatibility checks run directly in C#
  (`BwwRender` inside `PublicSite.App`); TypeScript (`src/PublicSite.App/Client/`) handles browser-only Web Audio,
  Verovio WASM JS interop, local preferences, and print helpers.

## Tunes & Disclaimer

All bagpipe tunes on this site are provided free of charge in good faith for pipers to learn and play. Every effort
has been made to avoid copyright issues with the music shared here; the site footer displays a good-faith disclaimer and
contact link (`--contact` during build).

- `tunes/`: curated library tunes (including **Boys from the County Cork**, a two-part setting demonstrating `.bwwm`
  combining, play-along, and stacked scores).
- `samples/`: four CC0 sample tunes written as reference fixtures.

## Building it

Prerequisites: **.NET 10 SDK** and **Node 24+** (for compiling the `Client/*.ts` modules via `tsc`). Native Verovio and
Verovio JS come from the sibling `bww-render` repository (override with `BwwRenderRoot`, including trailing slash):

```bash
bash ../bww-render/native/build-verovio.sh          # native Verovio into ../bww-render/native/out (once)
bash ../bww-render/native/fetch-verovio-js.sh       # Verovio WASM package into ../bww-render/native/out/verovio-js

npm install
dotnet publish src/PublicSite.App/PublicSite.App.csproj -c Release
dotnet run --project src/SiteBuilder/SiteBuilder.csproj -- build \
  --tunes tunes --tunes samples \
  --app src/PublicSite.App/bin/Release/net10.0/publish/wwwroot \
  --verovio-js ../bww-render/native/out/verovio-js \
  --out site

dotnet run --project src/SiteBuilder/SiteBuilder.csproj -- serve site   # http://127.0.0.1:5080/
```

Optional build flags:

- `--base-href /subpath/` — rewrite `<base href="...">` and `404.html` redirect base for subpath hosting (such as GitHub Pages project sites; defaults to `/`).
- `--contact <email-or-url>` — contact link shown in the footer disclaimer (defaults to GitHub issues).
- `--verovio-data` / `--verovio-library` — override native Verovio auto-discovery.

`serve [folder] [port]` serves the built SPA on `127.0.0.1` with fallback routing to `index.html`, MIME types for `.wasm`, `.mjs`, `.flac`, `.bww`, and `.bwwm`, and refuses port `5060` (blocked by browsers).

## Testing

```bash
npm test                   # builds TypeScript client modules and runs Node tests in tests/js/
dotnet test PublicSite.slnx
```

Set `BWW_VEROVIO_NATIVE=../bww-render/native/out` so `RealEngravingTests` runs against native Verovio as well.

## Licences

Code in this repository is MIT-licensed ([LICENSE](LICENSE)). Third-party components (Verovio LGPL-3.0, Leipzig font OFL-1.1, Archivo & Atkinson Hyperlegible OFL-1.1, Freesound bagpipe samples CC0 1.0, and Highland bagpipe / Walsh smallpipes samples by **Kent Brodie** — [Celtic Nations Pipe Band](https://celticnationspipeband.com/BMWSOUND/), <kent.brodie@gmail.com>, used with permission): see [NOTICE](NOTICE).
