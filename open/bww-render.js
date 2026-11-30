/**
 * bww-render in the browser: the whole of "open a .bww and engrave it" that is not a site's own page work.
 *
 * The module is published next to `_framework/` (the .NET WebAssembly build of bww-render). It reads a file's bytes in
 * the page (nothing is uploaded), parses them with the .NET exports (notes, letters, MEI, timeline), engraves the MEI
 * with Verovio's WebAssembly toolkit, and prepares the SVG for inlining. A site keeps only its own DOM work.
 *
 * ```js
 * import { loadEngine, openBww } from './bww-render.js';
 * const engine = await loadEngine({ engineBase: './', verovioBase: './verovio/' });
 * const tune = await openBww(engine, new Uint8Array(await file.arrayBuffer()));
 * if (tune.ok) element.innerHTML = tune.desktopSvg + tune.phoneSvg;
 * ```
 *
 * ## Layouts
 * `openBww(engine, bytes, layouts)` takes `layouts`, an object of Verovio option sets by name:
 * `{ desktop, phone, print }`, each a plain object such as `{ pageWidth: 2100, scale: 46, ... }`.
 * - `desktop` and `phone` are used by `openBww` (the desktop sheet follows the file's own line breaks, the phone sheet
 *   is reflowed).
 * - `print` is used by `printPages` (A4 pages with a title header).
 * Leave `layouts` out and the module uses `engine.layouts`: the .NET side's own `MusicLayouts` (the `Layouts()` export),
 * which the sites can use without repeating layout definitions in JavaScript. A site may pass its own option sets;
 * a missing name falls back to the engine's.
 *
 * Nothing here touches `document` or `window` at load time, so the module imports cleanly in node (the tests do).
 *
 * @module bww-render
 */

const DANGEROUS = /<\s*(script|foreignObject|iframe|object|embed)\b|javascript:/i;
const EVENT_HANDLER = /<[^>]*\son[a-z]+\s*=/i;

/**
 * The tempo bounds of the sheet player: the twin of `PlayerTempo` in C#.
 * @constant {{min: number, max: number, fallback: number}}
 */
export const PLAYER_TEMPO = Object.freeze({ min: 20, max: 300, fallback: 80 });

/**
 * The tune player's tempo: the tune's own TuneTempo header when it is 20 to 300, else 80. The twin of
 * `PlayerTempo.For` in C#.
 * @param {number|null|undefined} fromTune The tempo the tune's header gives (quarter-note beats per minute), or null.
 * @returns {number} Beats per minute for the player.
 */
export function playerTempo(fromTune) {
  return typeof fromTune === 'number' && fromTune >= PLAYER_TEMPO.min && fromTune <= PLAYER_TEMPO.max
    ? fromTune
    : PLAYER_TEMPO.fallback;
}

// What .NET's WebUtility.HtmlEncode writes: & < > " ' and the Latin-1 characters 160 to 255 as numeric entities.
function htmlEncode(text) {
  return String(text).replace(/[&<>"' -ÿ]/g, (ch) => {
    switch (ch) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      case "'": return '&#39;';
      default: return `&#${ch.charCodeAt(0)};`;
    }
  });
}

/**
 * Prepares one page of Verovio's SVG for inlining in a web page: the JS twin of `WebSvg.Prepare` in C#, which gives
 * exactly the same text (tests/BwwRender.Tests/Fixtures/web-svg-cases.json is run against both).
 * Verovio's ids are prefixed so several tunes and both layouts can share a page, `<desc>` is dropped, the image is
 * named, and anything that is not plain engraved SVG (scripts, event handlers, foreignObject, ...) is refused.
 * @param {string} svg One page of Verovio's SVG.
 * @param {string} idPrefix Put in front of every id and every reference to one, e.g. `m1-` (desktop) or `m1p-` (phone).
 * @param {number} sourceId The music source's id, written to `data-music-source`.
 * @param {string} layout `"desktop"`, `"phone"` or `"print"`: a CSS class and `data-music-layout`.
 * @param {string|null} [label] The accessible name, e.g. "Tune, sheet music with letters"; null adds no role or name.
 * @returns {string|null} The SVG ready to inline, or null when the text is not plain engraved SVG.
 */
export function prepareSvg(svg, idPrefix, sourceId, layout, label = null) {
  let text = String(svg).replace(/^﻿+/, '').trim();
  if (!/^<svg[\s>]/.test(text) || DANGEROUS.test(text) || EVENT_HANDLER.test(text)) return null;
  const ids = new Set([...text.matchAll(/(?<=\s)id="([^"]*)"/g)].map((m) => m[1]));
  text = text.replace(/<style\b[\s\S]*?<\/style>/gi, (block) =>
    block.replace(/#([A-Za-z_][\w-]*)/g, (m, id) => (ids.has(id) ? `#${idPrefix}${id}` : m)));
  text = text.replace(/(?<=\s)id="([^"]*)"/g, (m, id) => `id="${idPrefix}${id}"`);
  text = text.replace(/href="#([^"]*)"/g, (m, id) => `href="#${idPrefix}${id}"`);
  text = text.replace(/url\(#([^)"']*)\)/g, (m, id) => `url(#${idPrefix}${id})`);
  text = text.replace(/<desc\b[^>]*>[\s\S]*?<\/desc>/gi, '');
  const name = label == null ? '' : ` role="img" aria-label="${htmlEncode(label)}"`;
  return `<svg class="kt-music kt-music--${layout}" data-music-source="${sourceId}" data-music-layout="${layout}"${name}` + text.slice(4);
}

/**
 * The loaded engine: pass it to `openBww`, `engraveTune` and `printPages`.
 * @typedef {object} Engine
 * @property {{Open: function(Uint8Array, boolean, boolean): string, EngraverVersion?: function(): string, Layouts?: function(): string}} interop
 *   The .NET exports (`BwwRender.Browser.BwwInterop`).
 * @property {object} verovioModule Verovio's WebAssembly module instance.
 * @property {function(object): object} VerovioToolkit Verovio's toolkit class (`new VerovioToolkit(verovioModule)`).
 * @property {{desktop: object, phone: object, print: object}} layouts The .NET side's Verovio option sets.
 * @property {string|null} version The engraver's version (changes when the engraving does), for caching.
 */

const loading = new Map();

function folder(base, fallback) {
  const root = typeof document !== 'undefined' && document.baseURI ? document.baseURI : import.meta.url;
  const url = new URL(base ?? fallback, root).href;
  return url.endsWith('/') ? url : `${url}/`;
}

/**
 * Loads the engine once per page: the .NET WebAssembly runtime and Verovio's toolkit, in parallel (about 3 MB).
 * A second call with the same folders returns the same engine; a failed load is not remembered, so a retry works.
 * @param {object} options
 * @param {string} [options.engineBase] The folder that holds `_framework/` (a URL, relative to the page, with or without
 *   the trailing slash; the `_framework/` folder itself is accepted too). Default: the folder this module is in.
 * @param {string} options.verovioBase The folder that holds `verovio-module.mjs` and `verovio.mjs`
 *   (`native/out/verovio-js` in bww-render).
 * @returns {Promise<Engine>} The engine.
 */
export function loadEngine({ engineBase, verovioBase } = {}) {
  if (!verovioBase) return Promise.reject(new TypeError('loadEngine needs verovioBase, the folder holding verovio-module.mjs.'));
  const engine = folder(engineBase, new URL('./', import.meta.url).href).replace(/_framework\/$/, '');
  const verovio = folder(verovioBase);
  const key = `${engine}|${verovio}`;
  if (!loading.has(key)) {
    const started = loadFrom(engine, verovio);
    loading.set(key, started);
    started.catch(() => loading.delete(key));
  }
  return loading.get(key);
}

async function loadFrom(engine, verovio) {
  const [{ dotnet }, { default: createVerovioModule }, { VerovioToolkit }] = await Promise.all([
    import(`${engine}_framework/dotnet.js`),
    import(`${verovio}verovio-module.mjs`),
    import(`${verovio}verovio.mjs`),
  ]);
  const runtime = await dotnet.create();
  const exports = await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName);
  const interop = exports.BwwRender.Browser.BwwInterop;
  return {
    interop,
    verovioModule: await createVerovioModule(),
    VerovioToolkit,
    layouts: JSON.parse(interop.Layouts()),
    version: interop.EngraverVersion(),
  };
}

/**
 * Engraves MEI with Verovio and returns every page's raw SVG (not yet prepared; see `prepareSvg`).
 * @param {Engine} engine
 * @param {string} mei MEI text, as `openBww` returns it.
 * @param {object} options Verovio options, e.g. `engine.layouts.print`.
 * @returns {string[]} One SVG string per page.
 * @throws {Error} When Verovio cannot read the MEI.
 */
export function engraveTune(engine, mei, options) {
  const toolkit = new engine.VerovioToolkit(engine.verovioModule);
  try {
    toolkit.setOptions(options);
    if (!toolkit.loadData(mei)) throw new Error('Verovio could not read the music.');
    const pages = [];
    for (let n = 1; n <= toolkit.getPageCount(); n++) pages.push(toolkit.renderToSVG(n));
    return pages;
  } finally {
    toolkit.destroy?.();
  }
}

/**
 * The print pages of a tune, ready to inline: engraved with the print layout and prepared with ids `m90-`, `m91-`, ...
 * and an accessible name "Title, page N". Pages that are not plain SVG are left out.
 * @param {Engine} engine
 * @param {string} mei MEI text from `openBww`.
 * @param {string} title The tune's title.
 * @param {object} [layouts] As for `openBww`; only `print` is used.
 * @returns {string[]} Prepared SVG, one per page.
 */
export function printPages(engine, mei, title, layouts) {
  const options = layouts?.print ?? engine.layouts.print;
  return engraveTune(engine, mei, options)
    .map((page, i) => prepareSvg(page, `m9${i}-`, 1, 'print', `${title}, page ${i + 1}`))
    .filter((page) => page !== null);
}

/**
 * What `openBww` returns. When `ok` is false only `ok` and `note` are meant to be used (show the note).
 * @typedef {object} OpenedTune
 * @property {boolean} ok False when the file could not be read or engraved.
 * @property {string|null} note A message for the person: why `ok` is false, or a remark about the file's encoding.
 * @property {string} title The tune's title (the fallback title when the file has none).
 * @property {number} bars Number of bars.
 * @property {number} notes Number of notes.
 * @property {number} tempo The tempo for the player: the tune's TuneTempo when 20 to 300, else 80 (`playerTempo`).
 * @property {number|null} tuneTempo The tune's own TuneTempo header, or null.
 * @property {string[]} problems Parser diagnostics ("Line 3, column 4: ...") then bar checks ("Bar check: ..."), to list.
 * @property {string} mei The MEI with letters and the file's line breaks (for `engraveTune` and `printPages`).
 * @property {string} desktopSvg The desktop sheet's first page, prepared with ids `m1-`.
 * @property {string} phoneSvg The phone sheet's first page (reflowed), prepared with ids `m1p-`.
 * @property {object|null} timeline The playback timeline for the tune player.
 */

/**
 * Opens a .bww: parses it, engraves the desktop and phone sheets with letters, and prepares the SVG.
 * @param {Engine} engine From `loadEngine`.
 * @param {Uint8Array} bytes The file's bytes.
 * @param {{desktop?: object, phone?: object, print?: object}} [layouts] Verovio option sets by name (see the module
 *   notes); default `engine.layouts`.
 * @param {object} [options]
 * @param {string} [options.fallbackTitle] The title when the file has none (a site passes the file name without `.bww`).
 * @param {function(): (void|Promise<void>)} [options.beforeEngrave] Called after parsing and before the slow engraving,
 *   so the page can say "Engraving..." and let it paint (await a frame).
 * @returns {Promise<OpenedTune>}
 */
export async function openBww(engine, bytes, layouts, options = {}) {
  const fail = (note, title = '') => ({
    ok: false, note, title, bars: 0, notes: 0, tempo: PLAYER_TEMPO.fallback, tuneTempo: null,
    problems: [], mei: '', desktopSvg: '', phoneSvg: '', timeline: null,
  });
  const parsed = JSON.parse(engine.interop.Open(bytes, true, true));
  if (!parsed.ok) return fail(parsed.note || 'This file could not be read.');
  const reflowed = JSON.parse(engine.interop.Open(bytes, true, false));
  const problems = parsed.diagnostics.map((d) => `Line ${d.line}, column ${d.column}: ${d.message}`)
    .concat(parsed.barIssues.map((b) => `Bar check: ${b}`));
  const title = parsed.title || options.fallbackTitle || 'Untitled tune';
  const label = `${title}, sheet music with letters`;

  await options.beforeEngrave?.();
  let desktop, phone;
  try {
    desktop = engraveTune(engine, parsed.mei, layouts?.desktop ?? engine.layouts.desktop)[0];
    phone = engraveTune(engine, reflowed.mei, layouts?.phone ?? engine.layouts.phone)[0];
  } catch (error) {
    return fail(`This tune could not be engraved: ${error.message}`, title);
  }
  const desktopSvg = prepareSvg(desktop, 'm1-', 1, 'desktop', label);
  const phoneSvg = prepareSvg(phone, 'm1p-', 1, 'phone', label);
  if (desktopSvg === null || phoneSvg === null) return fail('The engraved music was not plain SVG, so it is not shown.', title);

  return {
    ok: true,
    note: parsed.note ?? null,
    title,
    bars: parsed.bars,
    notes: parsed.notes,
    tempo: playerTempo(parsed.tempo),
    tuneTempo: parsed.tempo ?? null,
    problems,
    mei: parsed.mei,
    desktopSvg,
    phoneSvg,
    timeline: parsed.timeline,
  };
}
