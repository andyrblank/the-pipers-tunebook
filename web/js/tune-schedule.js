// The scheduling maths of the tune player, with no DOM and no AudioContext so it can be tested with node.
// Input: one entry per music source of a part, { sourceId, tempo, timeline } where timeline is the parsed
// timeline.json ({ events: [{ id, p, b, d, g, tie, m? }], totalBeats, bars }); b and d are quarter-note beats.
// Output: when each note starts, which pitch steps to sound, which SVG elements to highlight, and the total length.

export const LOW_A_HZ = 480;
export const GRACE_SECONDS = 0.045;
export const SET_GAP_BEATS = 1;
export const TEMPO_MIN = 50;
export const TEMPO_MAX = 130;

const RATIO = { LG: 8 / 9, LA: 1, B: 9 / 8, C: 5 / 4, D: 4 / 3, E: 3 / 2, F: 5 / 3, HG: 16 / 9, HA: 2 };

/** Frequency of a pipe note name, or null for a name that is not on the chanter. */
export function pitchHz(name) {
  return Object.prototype.hasOwnProperty.call(RATIO, name) ? LOW_A_HZ * RATIO[name] : null;
}

/** True when every event knows its bar (timeline.json files written before the bar field have none). */
export function hasBars(timeline) {
  const events = timeline?.events ?? [];
  return events.length > 0 && events.every((e) => Number.isInteger(e.m));
}

/** Each bar number once, in the order it is first played. */
export function barsOf(timeline) {
  if (!hasBars(timeline)) return [];
  return [...new Set(timeline.events.map((e) => e.m))];
}

/** The first run of consecutive events whose bar is inside the range. */
function loopRun(events, fromBar, toBar) {
  const lo = Math.min(fromBar, toBar);
  const hi = Math.max(fromBar, toBar);
  const run = [];
  for (const e of events) {
    if (e.m >= lo && e.m <= hi) {
      // A bar number going backwards is a repeat jump: the first pass is over.
      if (run.length > 0 && e.m < run[run.length - 1].m) break;
      run.push(e);
    } else if (run.length > 0) break;
  }
  return run;
}

function stepsFor(event, at, graceSeconds) {
  if (event.tie) return [];
  const steps = [];
  let t = at;
  for (const g of event.g ?? []) {
    const hz = pitchHz(g);
    if (hz === null) continue;
    steps.push({ at: t, hz });
    t += graceSeconds;
  }
  const hz = pitchHz(event.p);
  if (hz !== null) steps.push({ at: t, hz });
  return steps;
}

/**
 * @param sources one { sourceId, tempo, timeline } per music source, in playing order
 * @param options { tempoPercent = 100, graceSeconds = 0.045, loop = null | { fromBar, toBar, sourceId?, repeat? } }
 * @returns { events: [{ time, sourceId, id, bar, tie, steps: [{at, hz}], elementIds: [desktop, phone] }],
 *            duration, loopApplied }
 */
export function buildSchedule(sources, options = {}) {
  const percent = (options.tempoPercent ?? 100) / 100;
  const grace = options.graceSeconds ?? GRACE_SECONDS;
  const events = [];
  let loopApplied = false;

  const place = (source, list, startBeat, offset, spb) => {
    for (const e of list) {
      const time = offset + (e.b - startBeat) * spb;
      events.push({
        time,
        sourceId: source.sourceId,
        id: e.id,
        bar: Number.isInteger(e.m) ? e.m : null,
        tie: !!e.tie,
        steps: stepsFor(e, time, grace),
        elementIds: [`m${source.sourceId}-${e.id}`, `m${source.sourceId}p-${e.id}`],
      });
    }
  };

  const loop = options.loop ?? null;
  if (loop) {
    const source = sources.find((s) => s.sourceId === loop.sourceId) ?? sources[0];
    const run = source && hasBars(source.timeline) ? loopRun(source.timeline.events, loop.fromBar, loop.toBar) : [];
    if (run.length > 0) {
      loopApplied = true;
      const spb = 60 / (source.tempo * percent);
      const startBeat = run[0].b;
      const last = run[run.length - 1];
      const passSeconds = (last.b + last.d - startBeat) * spb;
      const repeat = Math.max(1, Math.floor(loop.repeat ?? 1));
      for (let pass = 0; pass < repeat; pass++) place(source, run, startBeat, pass * passSeconds, spb);
      return { events, duration: passSeconds * repeat, loopApplied };
    }
  }

  let clock = 0;
  sources.forEach((source, index) => {
    const spb = 60 / (source.tempo * percent);
    place(source, source.timeline.events, 0, clock, spb);
    clock += source.timeline.totalBeats * spb;
    if (index < sources.length - 1) clock += SET_GAP_BEATS * spb;
  });
  return { events, duration: clock, loopApplied };
}
