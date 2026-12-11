// Small browser-API helpers for Blazor WASM (localStorage prefs, theme attribute, file download, printing).
export function getPref(key) {
    try {
        return window.localStorage.getItem(key);
    }
    catch {
        return null;
    }
}
export function setPref(key, value) {
    try {
        if (value === null)
            window.localStorage.removeItem(key);
        else
            window.localStorage.setItem(key, value);
    }
    catch {
        // Private browsing or blocked storage: keep session state in memory.
    }
}
export function applyTheme(theme) {
    const root = document.documentElement;
    if (theme === 'dark' || theme === 'light') {
        root.setAttribute('data-theme', theme);
    }
    else {
        root.removeAttribute('data-theme');
    }
}
export function effectiveDark() {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark')
        return true;
    if (attr === 'light')
        return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}
export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function printSvgPages(pagesHtml, keyLine) {
    const area = document.createElement('div');
    area.className = 'site-print';
    area.innerHTML = pagesHtml.map((p) => `<div class="site-print__page">${p}</div>`).join('') +
        `<p class="site-key">${keyLine}</p>`;
    document.body.appendChild(area);
    document.body.classList.add('site-printing');
    const cleanup = () => {
        area.remove();
        document.body.classList.remove('site-printing');
        window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
}
