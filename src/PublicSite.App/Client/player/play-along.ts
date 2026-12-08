export const STORAGE_KEY = 'kt:play-along';
export const DEFAULT_VOLUME = 100;
/** A part played along starts at a third, so the part on screen's gracenotes are not drowned by the others. */
export const ALONG_VOLUME = 35;
const MAX_TUNES = 200;

export interface PlayAlongSettings {
  part: number | null;
  volumes: Record<string, number>;
}

const isVolume = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 100;

function readAll(storage: Pick<Storage, 'getItem'> | null): Record<string, PlayAlongSettings> {
  try {
    const text = storage?.getItem(STORAGE_KEY);
    const data = text ? JSON.parse(text) : null;
    return data && data.v === 1 && data.tunes && typeof data.tunes === 'object' ? data.tunes : {};
  } catch {
    return {};
  }
}

export function loadPlayAlong(storage: Pick<Storage, 'getItem'> | null, slug: string): PlayAlongSettings {
  const raw = readAll(storage)[slug];
  const volumes: Record<string, number> = {};
  for (const [id, v] of Object.entries(raw?.volumes ?? {})) if (isVolume(v)) volumes[id] = v;
  return { part: Number.isInteger(raw?.part) ? raw.part : null, volumes };
}

export function savePlayAlong(storage: Pick<Storage, 'getItem' | 'setItem'> | null, slug: string, settings: PlayAlongSettings): void {
  const tunes = readAll(storage);
  const volumes: Record<string, number> = {};
  for (const [id, v] of Object.entries(settings.volumes ?? {})) {
    if (isVolume(v)) volumes[id] = v; // 100 too: a part played along would otherwise come back at a third
  }
  const part = Number.isInteger(settings.part) ? settings.part : null;
  delete tunes[slug];
  if (part !== null || Object.keys(volumes).length > 0) tunes[slug] = { part, volumes };
  const keys = Object.keys(tunes);
  for (const old of keys.slice(0, Math.max(0, keys.length - MAX_TUNES))) delete tunes[old];
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify({ v: 1, tunes }));
  } catch {
    // Private mode or blocked storage
  }
}

/** A part's chosen volume, else 100 for the part on screen and 35 for a part played along. */
export function volumeOf(settings: PlayAlongSettings | null | undefined, partId: number | string, along = false): number {
  const v = settings?.volumes?.[partId];
  return isVolume(v) ? v : along ? ALONG_VOLUME : DEFAULT_VOLUME;
}

export function gainOf(volume: number): number {
  return Math.min(1, Math.max(0, Number(volume) / 100));
}
