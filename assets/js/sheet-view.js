// Sheet view switch without a reload. The server renders every version of the sheet (the ones the current view
// doesn't show are hidden) and a data-views map: view -> { show: [versions], note }. Without this script the
// segmented control is a set of links and each choice reloads the page with ?view=.
// The choice is saved in the kt-prefs cookie (view=, dim=) so the server renders it next time.
const COOKIE = 'kt-prefs';

export function parsePrefs(cookieValue) {
  const prefs = new Map();
  for (const pair of String(cookieValue || '').split('&')) {
    const i = pair.indexOf('=');
    if (i > 0) {
      try { prefs.set(decodeURIComponent(pair.slice(0, i)), decodeURIComponent(pair.slice(i + 1))); } catch { /* skip */ }
    }
  }
  return prefs;
}

export function serializePrefs(prefs) {
  return [...prefs].map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
}

/** Sets or (with null) removes one key, keeping the others. Returns the new cookie text. */
export function updatePref(cookieValue, key, value) {
  const prefs = parsePrefs(cookieValue);
  if (value === null) prefs.delete(key); else prefs.set(key, value);
  return serializePrefs(prefs);
}

/** The accessible name of a generated sheet: "...with letters", or "...without letters" in the No letters view. */
export function sheetLabel(label, plain) {
  const text = String(label || '').replace(/ with(out)? letters$/, '');
  return text + (plain ? ' without letters' : ' with letters');
}

function savePref(key, value) {
  try {
    const match = document.cookie.split('; ').find((c) => c.startsWith(COOKIE + '='));
    let current = '';
    if (match) current = decodeURIComponent(match.slice(COOKIE.length + 1));
    const secure = location.protocol === 'https:' ? '; secure' : '';
    document.cookie = `${COOKIE}=${encodeURIComponent(updatePref(current, key, value))}; path=/; max-age=31536000; samesite=lax${secure}`;
  } catch { /* cookies blocked: the view still switches for this visit */ }
}

function setup(viewer) {
  if (viewer.dataset.ready) return;
  viewer.dataset.ready = '1';
  let views = {};
  try { views = JSON.parse(viewer.dataset.views || '{}'); } catch { views = {}; }
  const sheet = viewer.querySelector('[data-sheet]');
  const note = viewer.querySelector('[data-sheet-note]');
  const switcher = viewer.querySelector('.m-seg');

  function apply(view, save) {
    const state = views[view];
    if (!state) return;
    viewer.dataset.view = view;
    sheet.querySelectorAll('.m-sheet__col').forEach((col) => {
      col.hidden = !state.show.includes(col.dataset.version);
    });
    // A view can add a class to the sheet (generated music hides its letters with m-sheet--plain).
    for (const other of Object.values(views)) if (other.cls) sheet.classList.remove(other.cls);
    if (state.cls) sheet.classList.add(state.cls);
    const plain = sheet.classList.contains('m-sheet--plain');
    sheet.querySelectorAll('svg.kt-music[aria-label]').forEach((svg) => {
      svg.setAttribute('aria-label', sheetLabel(svg.getAttribute('aria-label'), plain));
    });
    note.textContent = state.note || '';
    note.hidden = !state.note;
    switcher.querySelectorAll('a.m-seg__btn').forEach((a) => {
      if (viewOf(a) === view) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (save) {
      savePref('view', view);
      const url = new URL(location.href);
      url.searchParams.set('view', view);
      history.replaceState(history.state, '', url);
    }
  }

  function viewOf(a) {
    return new URL(a.href, location.href).searchParams.get('view');
  }

  switcher.addEventListener('click', (event) => {
    const link = event.target.closest('a.m-seg__btn');
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const view = viewOf(link);
    if (!view || !views[view]) return;
    event.preventDefault();
    apply(view, true);
  });

  const dim = viewer.querySelector('[data-dim-toggle]');
  if (dim) {
    dim.addEventListener('change', () => {
      sheet.classList.toggle('m-sheet--dim', dim.checked);
      savePref('dim', dim.checked ? '1' : null);
    });
  }
}

function init() {
  document.querySelectorAll('[data-sheet-viewer]').forEach(setup);
}

if (typeof document !== 'undefined') {
  init();
  if (window.Blazor && window.Blazor.addEventListener) window.Blazor.addEventListener('enhancedload', init);
  else document.addEventListener('enhancedload', init); // pages that add a viewer later (the site's Open page)
}
