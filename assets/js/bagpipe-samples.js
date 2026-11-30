import { LOW_A_HZ } from './tune-schedule.js';

const RATIOS = Object.freeze({ LG: 8 / 9, LA: 1, B: 9 / 8, C: 5 / 4, D: 4 / 3, E: 3 / 2, F: 5 / 3, HG: 16 / 9, HA: 2 });

export const BAGPIPE_SAMPLES = Object.freeze({
  LG: Object.freeze({ file: 'Low-G.mp3', hz: LOW_A_HZ * RATIOS.LG }),
  LA: Object.freeze({ file: 'Low-A.mp3', hz: LOW_A_HZ * RATIOS.LA }),
  B: Object.freeze({ file: 'B.mp3', hz: LOW_A_HZ * RATIOS.B }),
  C: Object.freeze({ file: 'C.mp3', hz: LOW_A_HZ * RATIOS.C }),
  D: Object.freeze({ file: 'D.mp3', hz: LOW_A_HZ * RATIOS.D }),
  E: Object.freeze({ file: 'E.mp3', hz: LOW_A_HZ * RATIOS.E }),
  F: Object.freeze({ file: 'F.mp3', hz: LOW_A_HZ * RATIOS.F }),
  HG: Object.freeze({ file: 'High-G.mp3', hz: LOW_A_HZ * RATIOS.HG }),
  HA: Object.freeze({ file: 'High-A.mp3', hz: LOW_A_HZ * RATIOS.HA }),
});

/** Picks the nearest recorded chanter note and gives the playback-rate adjustment for the target pitch. */
export function sampleForFrequency(hz) {
  if (!Number.isFinite(hz) || hz <= 0) return null;
  let selected = null;
  for (const [note, sample] of Object.entries(BAGPIPE_SAMPLES)) {
    const distance = Math.abs(Math.log2(hz / sample.hz));
    if (!selected || distance < selected.distance) selected = { note, ...sample, distance };
  }
  return { note: selected.note, url: `/audio/bagpipe/${selected.file}`, rate: hz / selected.hz };
}

/** Each recorded tone runs until the following score step; ties naturally extend the preceding tone. */
export function sampleNotesForSchedule(schedule) {
  const steps = schedule.events.flatMap((event) => event.steps).sort((a, b) => a.at - b.at);
  return steps.map((step, index) => ({
    ...step,
    duration: Math.max(0, (steps[index + 1]?.at ?? schedule.duration) - step.at),
  }));
}

/** Fetches and decodes the nine public-domain chanter notes once for a player. */
export async function loadBagpipeSamples(audioContext, fetcher = fetch, urls = {}) {
  const entries = await Promise.all(Object.entries(BAGPIPE_SAMPLES).map(async ([note, sample]) => {
    const response = await fetcher(urls[note] || `/audio/bagpipe/${sample.file}`);
    if (!response.ok) throw new Error(`bagpipe sample ${note}: ${response.status}`);
    const buffer = await audioContext.decodeAudioData(await response.arrayBuffer());
    let squares = 0;
    let count = 0;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const values = buffer.getChannelData(channel);
      for (let i = 0; i < values.length; i++) { squares += values[i] * values[i]; count++; }
    }
    const rms = count ? Math.sqrt(squares / count) : 0;
    const gain = rms > 0.0001 ? Math.min(3, Math.max(0.25, 0.2 / rms)) : 1;
    return [note, { buffer, gain }];
  }));
  return Object.fromEntries(entries);
}

/** A missing sample keeps playback available through the oscillator path. */
export async function loadBagpipeSamplesOrNull(audioContext, fetcher = fetch, urls = {}) {
  try { return await loadBagpipeSamples(audioContext, fetcher, urls); } catch { return null; }
}
