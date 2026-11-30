// Open a .bww: the file is read in this tab and handled by bww-render.js (published next to this page, in open/): bww-render
// compiled to WebAssembly (_framework/) parses it and Verovio's WebAssembly build (verovio/) engraves it. Nothing is
// uploaded. This script is only the page: the status text, the sheet viewer and player markup, and printing. The sheet
// viewer and the player are the same as on the tune pages (sheet-view.js and tune-player.js pick them up on the
// 'enhancedload' event).
const root = document.querySelector('[data-open-bww]'); // not [data-open]: the tune player's panel uses that
const fileInput = root.querySelector('[data-open-file]');
const statusEl = root.querySelector('[data-open-status]');
const problemsEl = root.querySelector('[data-open-problems]');
const resultEl = root.querySelector('[data-open-result]');
const layouts = JSON.parse(root.dataset.layouts || '{}');
let bww = null; // the module, once loaded
let engine = null;
let current = null;
let timelineUrl = null;

const status = (text) => { statusEl.textContent = text; };

async function loadEngine() {
  if (engine) return engine;
  status('Loading the music engine (about 3 MB, once)…');
  // The engine sits next to this page (open/), not next to this script (assets/js/); both bases resolve against the page.
  bww ??= await import(new URL('bww-render.js', document.baseURI).href);
  engine = await bww.loadEngine({ engineBase: './', verovioBase: './verovio/' });
  return engine;
}

function showProblems(list) {
  problemsEl.replaceChildren(...list.map((text) => Object.assign(document.createElement('li'), { textContent: text })));
  problemsEl.hidden = list.length === 0;
}

async function open(file) {
  showProblems([]);
  resultEl.hidden = true;
  let e;
  try {
    e = await loadEngine();
  } catch (error) {
    status(`The music engine could not load: ${error.message}`);
    return;
  }

  status(`Reading ${file.name}…`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const tune = await bww.openBww(e, bytes, layouts, {
    fallbackTitle: file.name.replace(/\.bww$/i, ''),
    beforeEngrave: async () => { status('Engraving…'); await new Promise(requestAnimationFrame); }, // let the status paint before the work
  });
  if (!tune.ok) { status(tune.note || 'This file could not be read.'); return; }
  showProblems(tune.problems);

  current = { mei: tune.mei, title: tune.title, print: null };
  resultEl.querySelector('[data-open-title]').textContent = tune.title;
  const sheet = document.querySelector('template[data-open-sheet-template]').content.cloneNode(true);
  const figure = Object.assign(document.createElement('figure'), { className: 'm-sheet__page' });
  figure.innerHTML = tune.desktopSvg + tune.phoneSvg;
  sheet.querySelector('.m-sheet__col').append(figure);
  resultEl.querySelector('[data-open-sheet]').replaceChildren(sheet);

  if (timelineUrl) URL.revokeObjectURL(timelineUrl);
  timelineUrl = URL.createObjectURL(new Blob([JSON.stringify(tune.timeline)], { type: 'application/json' }));
  const player = document.querySelector('template[data-open-player-template]').content.cloneNode(true);
  const dock = player.querySelector('[data-tune-player]');
  dock.dataset.sources = JSON.stringify([{ id: 1, title: tune.title, tempo: tune.tempo, timeline: timelineUrl }]);
  resultEl.querySelector('[data-open-player]').replaceChildren(player);

  resultEl.hidden = false;
  document.dispatchEvent(new Event('enhancedload')); // sheet-view.js and tune-player.js attach to the new markup
  status(`${tune.title}: ${tune.bars} bars, ${tune.notes} notes. Shown from your computer; nothing was uploaded.`);
}

function print() {
  if (!current || !engine) return;
  current.print ??= bww.printPages(engine, current.mei, current.title, layouts);
  const area = Object.assign(document.createElement('div'), { className: 'site-print' });
  area.innerHTML = current.print.map((p) => `<div class="site-print__page">${p}</div>`).join('') + document.querySelector('.site-key').outerHTML;
  document.body.append(area);
  document.body.classList.add('site-printing');
  const done = () => { area.remove(); document.body.classList.remove('site-printing'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
}

if (root.dataset.ready !== 'true') {
  fileInput.disabled = true;
} else {
  fileInput.addEventListener('change', () => { if (fileInput.files[0]) open(fileInput.files[0]); });
  root.querySelector('[data-open-print]').addEventListener('click', print);
}
