// Progressive enhancement for the theme menu. Without JS the form posts to /prefs/theme and the server
// sets the kt-prefs cookie. With JS we write the same cookie, switch data-theme at once and skip the reload.
// One delegated listener on document, so it keeps working after Blazor enhanced navigation swaps the page.
const COOKIE = 'kt-prefs';
const THEMES = ['light', 'dark', 'auto'];

function readPrefs() {
  const prefs = new Map();
  const match = document.cookie.split('; ').find((c) => c.startsWith(COOKIE + '='));
  if (!match) return prefs;
  let value = match.slice(COOKIE.length + 1);
  try { value = decodeURIComponent(value); } catch { return prefs; }
  for (const pair of value.split('&')) {
    const i = pair.indexOf('=');
    if (i > 0) {
      try { prefs.set(decodeURIComponent(pair.slice(0, i)), decodeURIComponent(pair.slice(i + 1))); } catch { /* skip */ }
    }
  }
  return prefs;
}

function saveTheme(theme) {
  const prefs = readPrefs();
  prefs.set('theme', theme);
  const value = [...prefs].map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
  const secure = location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${COOKIE}=${encodeURIComponent(value)}; path=/; max-age=31536000; samesite=lax${secure}`;
}

function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'auto') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', theme);
  document.querySelectorAll('[data-theme-form] button[name="theme"]').forEach((b) => {
    b.setAttribute('aria-pressed', b.value === theme ? 'true' : 'false');
  });
}

document.addEventListener('submit', (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-theme-form')) return;
  const theme = event.submitter && event.submitter.value;
  if (!THEMES.includes(theme)) return; // let the normal post happen
  event.preventDefault();
  saveTheme(theme);
  applyTheme(theme);
  const menu = form.closest('details');
  if (menu) menu.removeAttribute('open');
});
