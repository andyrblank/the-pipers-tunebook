import { SOUND_PACK_METADATA, type NoteName, type SampleSpec, type SoundPackDescriptor } from './sound-packs.js';
import { LOW_A_HZ, type ScheduledEvent } from './tune-schedule.js';

const RATIOS = Object.freeze({ LG: 8 / 9, LA: 1, B: 9 / 8, C: 5 / 4, D: 4 / 3, E: 3 / 2, F: 5 / 3, HG: 16 / 9, HA: 2 });

const CC0_DEFAULT = SOUND_PACK_METADATA['cc0-chanter'];

export const BAGPIPE_SAMPLES = Object.freeze(
  Object.fromEntries(
    Object.entries(CC0_DEFAULT.chanter!).map(([note, spec]) => [
      note,
      Object.freeze({
        file: spec.file.split('/').at(-1)!,
        url: spec.file,
        hz: spec.nativeHz,
        nominalHz: LOW_A_HZ * RATIOS[note as NoteName],
        loopStart: spec.loopStart,
        loopEnd: spec.loopEnd,
        startOffset: spec.startOffset,
        gain: spec.gain,
      }),
    ]),
  ),
);

export interface LoadedSample {
  buffer: AudioBuffer;
  gain: number;
  nativeHz: number;
  loopStart: number;
  loopEnd: number;
  startOffset: number;
}

export interface LoadedSoundPack {
  chanter: Record<string, LoadedSample>;
  drones: LoadedSample[];
}

export interface SelectedSample {
  note: string;
  url: string;
  rate: number;
  nativeHz: number;
  loopStart: number;
  loopEnd: number;
  startOffset: number;
  gain: number;
}

function noteSpecsOf(packOrChanter: SoundPackDescriptor | Record<string, SampleSpec | LoadedSample>): Record<string, SampleSpec | LoadedSample> {
  if ('chanter' in packOrChanter && packOrChanter.chanter) return packOrChanter.chanter as Record<string, SampleSpec>;
  return packOrChanter as Record<string, SampleSpec | LoadedSample>;
}

/** Picks the exact sample for `note` and computes `playbackRate = targetHz / nativeHz`. */
export function sampleForNote(
  packOrChanter: SoundPackDescriptor | Record<string, SampleSpec | LoadedSample>,
  note: string,
  targetHz: number,
): SelectedSample | null {
  if (!Number.isFinite(targetHz) || targetHz <= 0) return null;
  const specs = noteSpecsOf(packOrChanter);
  const spec = specs[note];
  if (!spec || !Number.isFinite(spec.nativeHz) || spec.nativeHz <= 0) return null;
  const rawFile = 'file' in spec ? spec.file : '';
  const url = 'url' in spec && spec.url ? spec.url : rawFile;
  return {
    note,
    url,
    rate: targetHz / spec.nativeHz,
    nativeHz: spec.nativeHz,
    loopStart: spec.loopStart ?? 0,
    loopEnd: spec.loopEnd ?? 0,
    startOffset: spec.startOffset ?? 0,
    gain: spec.gain ?? 1,
  };
}

/** Picks the nearest chanter sample by frequency and computes its playback-rate adjustment. */
export function sampleForFrequency(
  hz: number,
  packOrChanter: SoundPackDescriptor | Record<string, SampleSpec | LoadedSample> = CC0_DEFAULT,
): SelectedSample | null {
  if (!Number.isFinite(hz) || hz <= 0) return null;
  const specs = noteSpecsOf(packOrChanter);
  let bestNote: string | null = null;
  let bestDist = Infinity;
  for (const [note, spec] of Object.entries(specs)) {
    const distance = Math.abs(Math.log2(hz / spec.nativeHz));
    if (distance < bestDist) {
      bestDist = distance;
      bestNote = note;
    }
  }
  return bestNote ? sampleForNote(specs, bestNote, hz) : null;
}

/** Each recorded tone runs until the following score step; ties naturally extend the preceding tone. */
export function sampleNotesForSchedule(schedule: { events: Pick<ScheduledEvent, 'steps'>[]; duration: number }) {
  const steps = schedule.events.flatMap((event) => event.steps).sort((a, b) => a.at - b.at);
  return steps.map((step, index) => ({
    ...step,
    duration: Math.max(0, (steps[index + 1]?.at ?? schedule.duration) - step.at),
  }));
}

/** Filters and trims sample steps to start cleanly at `startOffset - pickup`. */
export function sliceSampleSteps<T extends { at: number; duration: number; hz: number; note: string }>(
  steps: readonly T[],
  startOffset: number,
  pickup = 0,
): T[] {
  const cut = startOffset - Math.max(0, pickup);
  const result: T[] = [];
  for (const step of steps) {
    const end = step.at + step.duration;
    if (end <= cut + 1e-6) continue;
    if (step.at < cut) result.push({ ...step, at: cut, duration: end - cut });
    else result.push(step);
  }
  return result;
}

/** Initial pitch in Hz at `startOffset - pickup` for the synthesized oscillator fallback. */
export function initialPitchAtOffset(
  events: readonly Pick<ScheduledEvent, 'steps'>[],
  startOffset: number,
  fallbackHz: number,
  pickup = 0,
): number {
  const steps = events.flatMap((e) => e.steps).sort((a, b) => a.at - b.at);
  if (steps.length === 0) return fallbackHz;
  const cut = startOffset - Math.max(0, pickup);
  let active: number | null = null;
  for (const step of steps) {
    if (step.at <= cut + 1e-6) active = step.hz;
    else break;
  }
  return active ?? steps[0].hz;
}

function computeRmsGain(buffer: AudioBuffer): number {
  let squares = 0;
  let count = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const values = buffer.getChannelData(channel);
    for (let i = 0; i < values.length; i++) {
      squares += values[i] * values[i];
      count++;
    }
  }
  const rms = count ? Math.sqrt(squares / count) : 0;
  return rms > 0.0001 ? Math.min(3, Math.max(0.25, 0.2 / rms)) : 1;
}

/** Fetches and decodes all unique audio files for a SoundPackDescriptor in parallel. */
export async function loadSoundPack(
  audioContext: Pick<AudioContext, 'decodeAudioData'>,
  pack: SoundPackDescriptor,
  fetcher: typeof fetch = fetch,
): Promise<LoadedSoundPack> {
  const chanterEntries = Object.entries(pack.chanter ?? {});
  const droneSpecs = pack.drones ?? [];
  const urls = new Set<string>();
  for (const [, spec] of chanterEntries) urls.add(spec.url || spec.file);
  for (const spec of droneSpecs) urls.add(spec.url || spec.file);

  const decodedByUrl = new Map<string, AudioBuffer>();
  await Promise.all([...urls].map(async (url) => {
    const response = await fetcher(url);
    if (!response.ok) throw new Error(`bagpipe sample ${pack.id} (${url}): ${response.status}`);
    const buffer = await audioContext.decodeAudioData(await response.arrayBuffer());
    decodedByUrl.set(url, buffer);
  }));

  const chanter: Record<string, LoadedSample> = {};
  for (const [note, spec] of chanterEntries) {
    const url = spec.url || spec.file;
    const buffer = decodedByUrl.get(url)!;
    chanter[note] = {
      buffer,
      gain: Number.isFinite(spec.gain) && spec.gain > 0 ? spec.gain : computeRmsGain(buffer),
      nativeHz: spec.nativeHz,
      loopStart: spec.loopStart,
      loopEnd: spec.loopEnd,
      startOffset: spec.startOffset,
    };
  }

  const drones: LoadedSample[] = droneSpecs.map((spec) => {
    const url = spec.url || spec.file;
    const buffer = decodedByUrl.get(url)!;
    return {
      buffer,
      gain: Number.isFinite(spec.gain) && spec.gain > 0 ? spec.gain : computeRmsGain(buffer),
      nativeHz: spec.nativeHz,
      loopStart: spec.loopStart,
      loopEnd: spec.loopEnd,
      startOffset: spec.startOffset,
    };
  });

  return { chanter, drones };
}

export async function loadSoundPackOrNull(
  audioContext: Pick<AudioContext, 'decodeAudioData'>,
  pack: SoundPackDescriptor,
  fetcher: typeof fetch = fetch,
): Promise<LoadedSoundPack | null> {
  try { return await loadSoundPack(audioContext, pack, fetcher); } catch { return null; }
}

/** Timeout guard so a slow download falls back cleanly to the oscillator synth without blocking Play. */
export async function samplesWithin<T>(loading: Promise<T> | T, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  try {
    return await Promise.race([Promise.resolve(loading).catch(() => null), late]);
  } finally {
    clearTimeout(timer);
  }
}
