// The tune list's search box: hides the rows that don't contain every word typed (title, type, composer).
const input = document.querySelector('[data-catalog-search]');
const rows = [...document.querySelectorAll('[data-catalog] [data-search]')];
const none = document.querySelector('[data-catalog-none]');

function filter() {
  const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
  let shown = 0;
  for (const row of rows) {
    const match = words.every((w) => row.dataset.search.includes(w));
    row.hidden = !match;
    if (match) shown++;
  }
  if (none) none.hidden = shown > 0 || rows.length === 0;
}

if (input) {
  input.addEventListener('input', filter);
  filter();
}
