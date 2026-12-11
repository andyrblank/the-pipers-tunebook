// Lazy Verovio WebAssembly interop for engraving locally opened .bww / .bwwm / stacked scores in the browser.
let loading = null;
function verovioBaseUrl() {
    const root = typeof document !== 'undefined' && document.baseURI ? document.baseURI : import.meta.url;
    return new URL('verovio/', root).href;
}
async function getEngine() {
    if (!loading) {
        const base = verovioBaseUrl();
        loading = Promise.all([
            import(`${base}verovio-module.mjs`),
            import(`${base}verovio.mjs`),
        ]).then(async ([mod, toolkit]) => ({
            verovioModule: await mod.default(),
            VerovioToolkit: toolkit.VerovioToolkit,
        })).catch((err) => {
            loading = null;
            throw err;
        });
    }
    return loading;
}
export async function isAvailable() {
    try {
        const resp = await fetch(`${verovioBaseUrl()}verovio.mjs`, { method: 'GET', cache: 'force-cache' });
        return resp.ok;
    }
    catch {
        return false;
    }
}
export async function engraveMei(mei, optionsJson) {
    const engine = await getEngine();
    const options = JSON.parse(optionsJson);
    const toolkit = new engine.VerovioToolkit(engine.verovioModule);
    try {
        toolkit.setOptions(options);
        if (!toolkit.loadData(mei))
            throw new Error('Verovio could not read the music.');
        const pages = [];
        for (let n = 1; n <= toolkit.getPageCount(); n++) {
            pages.push(toolkit.renderToSVG(n));
        }
        return pages;
    }
    finally {
        toolkit.destroy?.();
    }
}
