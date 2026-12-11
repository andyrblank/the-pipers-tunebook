// Full screen stand button helper.
export function fullscreenApi(doc) {
    const fdoc = doc;
    const root = fdoc?.documentElement;
    if (!fdoc || !root)
        return null;
    if (fdoc.fullscreenEnabled && typeof root.requestFullscreen === 'function') {
        return make('fullscreenchange', () => fdoc.fullscreenElement, () => root.requestFullscreen(), () => fdoc.exitFullscreen());
    }
    if (fdoc.webkitFullscreenEnabled && typeof root.webkitRequestFullscreen === 'function' && fdoc.webkitExitFullscreen) {
        return make('webkitfullscreenchange', () => fdoc.webkitFullscreenElement, () => root.webkitRequestFullscreen(), () => fdoc.webkitExitFullscreen());
    }
    return null;
}
function make(changeEvent, element, enter, exit) {
    const active = () => Boolean(element());
    return {
        changeEvent,
        active,
        async toggle() {
            try {
                await (active() ? exit() : enter());
            }
            catch { /* refused */ }
        },
    };
}
export function bindFullscreenButton(button) {
    if (!button)
        return () => { };
    const api = fullscreenApi(document);
    if (!api) {
        button.hidden = true;
        return () => { };
    }
    const sync = () => {
        const on = api.active();
        button.setAttribute('aria-pressed', on ? 'true' : 'false');
        button.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    };
    const onClick = () => api.toggle();
    button.addEventListener('click', onClick);
    document.addEventListener(api.changeEvent, sync);
    sync();
    button.hidden = false;
    return () => {
        button.removeEventListener('click', onClick);
        document.removeEventListener(api.changeEvent, sync);
    };
}
