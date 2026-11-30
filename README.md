# The Piper's Tunebook

**Live site:** <https://the-pipers-tunebook.andy-r-blank.workers.dev>

A free website of bagpipe tunes with **the name of each melody note written above it**, for pipers who play by ear
or don't read the staff well. Every tune has a player that follows the music, and PDFs to print. There is also an
**Open a .bww** page: choose a Bagpipe Music Writer file on your computer and see it with the letters and hear it
played. The file never leaves your computer; everything runs in the browser.

## Host your own tunebook

You're welcome to download or fork this project and make a tunebook for yourself or your pipe band. Add the tunes
you play to `tunes/`, using the folders in `samples/` as examples. Follow the [build instructions](#building-it),
then upload the generated `site/` folder to any static host, such as GitHub Pages or Cloudflare Pages.

I use public-domain melodies as examples and include only settings I have the right to share.
For your own edition, you can choose music you've written or have permission to publish. The builder currently
accepts CC0 and CC BY 4.0 settings and asks for the melody's public-domain basis. If your collection uses other
permissions, adapt the builder's checks and the rights notices on your pages to match.

## The tunes

Contributions to this public collection are welcome by pull request. Please choose a public-domain melody in a
setting you can share. Each tune's `tune.json` says why the
melody is in the public domain, who wrote the setting (the `.bww`) and its licence: `CC0-1.0` or `CC-BY-4.0`. The
build refuses a tune without them. See [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/tune-rights.md](docs/tune-rights.md).

- `tunes/`: the site's tunes, one folder per tune (`tune.json` and its `.bww` files).
- `samples/`: four sample tunes (CC0, written as test tunes for bww-render), used to build the site until `tunes/`
  has real ones. Their pages say so.

## Building it

The music is engraved by [bww-render](https://github.com/andyrblank/bww-render) (MIT) with [Verovio](https://www.verovio.org/) (LGPL-3.0): native
Verovio in a worker process of bww-render, so a Verovio crash or hang can't take the builder with it. Check out
bww-render next to this repository (set `BwwRenderRoot` to another folder, with a trailing slash, to build against a
different checkout), then from here:

```
bash ../bww-render/native/build-verovio.sh          # native Verovio into ../bww-render/native/out (needs CMake and a C++17 compiler; once)
bash ../bww-render/native/fetch-verovio-js.sh       # Verovio's WebAssembly build for the Open page, into native/out/verovio-js
dotnet publish ../bww-render/src/BwwRender.Browser -c Release      # the Open page's WebAssembly engine and bww-render.js
dotnet run --project src/SiteBuilder -- --tunes tunes --tunes samples --out site \
  --browser ../bww-render/src/BwwRender.Browser/bin/Release/net10.0/publish/wwwroot \
  --verovio-js ../bww-render/native/out/verovio-js
dotnet run --project src/SiteBuilder -- serve site              # then open http://127.0.0.1:5080/
```

Verovio is found from `--verovio-data` and `--verovio-library`, else `BWW_VEROVIO_DATA` and `BWW_VEROVIO_LIBRARY`, else
the `native/out` folder `BWW_VEROVIO_NATIVE` names, else `native/out` in the bww-render the builder was built against. The
worker program (`BwwRender.Verovio.Worker.dll`) is built with the builder and sits next to it. Without `--browser` and
`--verovio-js` the Open page is built without its engine (it says so, and the file chooser is disabled).

`serve [folder] [port]` is a small static server for a look at the built site (defaults: `site`, port 5080; it listens on
127.0.0.1 only). It sends `.mjs` and `.wasm` with the types browsers need, and refuses port 5060, which browsers block.

Tests: `dotnet test PublicSite.slnx` (set `BWW_VEROVIO_NATIVE` to run the real-engraving test; it is skipped without Verovio).
To check that a change leaves the pages as they were, build the samples before and after into two folders and run the tests with
`SITE_SNAPSHOT_A` and `SITE_SNAPSHOT_B` set to them: the compare ignores Verovio's random ids and PDF dates.

## Licences

The code is MIT ([LICENSE](LICENSE)). Each tune keeps its own licence (in its `tune.json` and on its page). Third-party
parts: see [NOTICE](NOTICE).
