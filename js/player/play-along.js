export const STORAGE_KEY = 'kt:play-along';
export const DEFAULT_VOLUME = 100;
const MAX_TUNES = 200;
const isVolume = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100;
function readAll(storage) {
    try {
        const text = storage?.getItem(STORAGE_KEY);
        const data = text ? JSON.parse(text) : null;
        return data && data.v === 1 && data.tunes && typeof data.tunes === 'object' ? data.tunes : {};
    }
    catch {
        return {};
    }
}
export function loadPlayAlong(storage, slug) {
    const raw = readAll(storage)[slug];
    const volumes = {};
    for (const [id, v] of Object.entries(raw?.volumes ?? {}))
        if (isVolume(v))
            volumes[id] = v;
    return { part: Number.isInteger(raw?.part) ? raw.part : null, volumes };
}
export function savePlayAlong(storage, slug, settings) {
    const tunes = readAll(storage);
    const volumes = {};
    for (const [id, v] of Object.entries(settings.volumes ?? {})) {
        if (isVolume(v) && v !== DEFAULT_VOLUME)
            volumes[id] = v;
    }
    const part = Number.isInteger(settings.part) ? settings.part : null;
    delete tunes[slug];
    if (part !== null || Object.keys(volumes).length > 0)
        tunes[slug] = { part, volumes };
    const keys = Object.keys(tunes);
    for (const old of keys.slice(0, Math.max(0, keys.length - MAX_TUNES)))
        delete tunes[old];
    try {
        storage?.setItem(STORAGE_KEY, JSON.stringify({ v: 1, tunes }));
    }
    catch {
        // Private mode or blocked storage
    }
}
export function volumeOf(settings, partId) {
    const v = settings?.volumes?.[partId];
    return isVolume(v) ? v : DEFAULT_VOLUME;
}
export function gainOf(volume) {
    return Math.min(1, Math.max(0, Number(volume) / 100));
}
