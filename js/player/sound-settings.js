// Sound and pitch preferences for the tune player, persisted in localStorage `kt:sound`.
// No DOM and no AudioContext here so Node unit tests can test it directly.
export const STORAGE_KEY = 'kt:sound';
export const DEFAULT_PITCH_HZ = 480;
export const PITCH_MIN = 420;
export const PITCH_MAX = 500;
export const PITCH_PRESETS = Object.freeze([440, 466, 474, 480]);
export function clampPitch(raw) {
    const num = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN;
    if (!Number.isFinite(num))
        return DEFAULT_PITCH_HZ;
    return Math.min(PITCH_MAX, Math.max(PITCH_MIN, Math.round(num)));
}
export function normalise(raw, availablePackIds, defaultPackId) {
    const fallback = { v: 1, sound: defaultPackId, pitchHz: DEFAULT_PITCH_HZ };
    if (!raw || typeof raw !== 'object')
        return fallback;
    const obj = raw;
    if (obj.v !== 1)
        return fallback;
    const sound = typeof obj.sound === 'string' && availablePackIds.includes(obj.sound)
        ? obj.sound
        : defaultPackId;
    return {
        v: 1,
        sound,
        pitchHz: clampPitch(obj.pitchHz),
    };
}
export function loadSoundSettings(storage, availablePackIds, defaultPackId) {
    try {
        const text = storage?.getItem(STORAGE_KEY);
        return normalise(text ? JSON.parse(text) : null, availablePackIds, defaultPackId);
    }
    catch {
        return { v: 1, sound: defaultPackId, pitchHz: DEFAULT_PITCH_HZ };
    }
}
export function saveSoundSettings(storage, settings, availablePackIds, defaultPackId) {
    const clean = normalise({ v: 1, ...settings }, availablePackIds, defaultPackId);
    try {
        storage?.setItem(STORAGE_KEY, JSON.stringify(clean));
    }
    catch { /* private mode or blocked storage */ }
    return clean;
}
export function presetForPitch(pitchHz) {
    return PITCH_PRESETS.includes(pitchHz) ? String(pitchHz) : 'custom';
}
