// The scheduling maths of the tune player, with no DOM and no AudioContext so it can be tested with node.
export interface TimelineEvent {
  id: string;
  p: string;
  b: number;
  d: number;
  g?: string[];
  tie?: boolean;
  m?: number;
}

export interface TimelineData {
  events: TimelineEvent[];
  totalBeats: number;
  bars?: number[];
}

export interface TimelineSource {
  sourceId: number;
  tempo: number;
  meter?: string;
  partOrder?: number;
  score?: boolean;
  timeline: TimelineData;
}

export interface CountInBeat { time: number; number: number; accent: boolean }
export interface LeadIn { wait: number; countIn: number; total: number; beats: CountInBeat[]; clicks: CountInBeat[] }

export interface LeadInOptions {
  wait?: number;
  bars?: number;
  clicks?: boolean;
  meter?: string;
  tempo?: number;
  tempoPercent?: number;
}

export interface ScheduleLoop { fromBar: number; toBar: number; sourceId?: number; repeat?: number }

export interface ScheduleOptions {
  tempoPercent?: number;
  graceSeconds?: number;
  lowAHz?: number;
  loop?: ScheduleLoop | null;
  leadIn?: LeadInOptions | null;
}

export interface ScheduledEvent {
  time: number;
  duration: number;
  voice: number;
  partOrder: number;
  sourceId: number;
  id: string;
  bar: number | null;
  tie: boolean;
  steps: { at: number; hz: number; note: string }[];
  elementIds: string[];
}

export interface BarSeekTarget {
  time: number;
  bar: number | null;
  index: number;
  activeEvents: (ScheduledEvent | null)[];
}

export interface Voice { id?: number; sources: TimelineSource[]; partOrder?: number }

export const LOW_A_HZ = 480;
export const GRACE_SECONDS = 0.045;
export const SET_GAP_BEATS = 1;
export const TEMPO_MIN = 50;
export const TEMPO_MAX = 130;

const RATIO = { LG: 8 / 9, LA: 1, B: 9 / 8, C: 5 / 4, D: 4 / 3, E: 3 / 2, F: 5 / 3, HG: 16 / 9, HA: 2 };

export function pitchHz(name: string, lowAHz = LOW_A_HZ): number | null {
  return Object.prototype.hasOwnProperty.call(RATIO, name) ? lowAHz * RATIO[name as keyof typeof RATIO] : null;
}

export function hasBars(timeline?: TimelineData | null): boolean {
  const events = timeline?.events ?? [];
  return events.length > 0 && events.every((e) => Number.isInteger(e.m));
}

export function barsOf(timeline?: TimelineData | null): number[] {
  if (!hasBars(timeline)) return [];
  return [...new Set(timeline!.events.map((e) => e.m!))];
}

function loopRun(events: TimelineEvent[], fromBar: number, toBar: number): TimelineEvent[] {
  const lo = Math.min(fromBar, toBar);
  const hi = Math.max(fromBar, toBar);
  const run: TimelineEvent[] = [];
  for (const e of events) {
    const m = e.m ?? -1;
    if (m >= lo && m <= hi) {
      if (run.length > 0 && m < (run[run.length - 1].m ?? -1)) break;
      run.push(e);
    } else if (run.length > 0) break;
  }
  return run;
}

/**
 * The pitch steps of one note. Its gracenotes come before the beat, taking their time from the end of the note before, so
 * the melody note lands on the beat in every part however it is embellished. They take graceSeconds each, but never more
 * than room (half the time since the note before) all together.
 */
function stepsFor(event: TimelineEvent, at: number, graceSeconds: number, lowAHz: number, room: number): { at: number; hz: number; note: string }[] {
  if (event.tie) return [];
  const graces: { g: string; hz: number }[] = [];
  for (const g of event.g ?? []) {
    const hz = pitchHz(g, lowAHz);
    if (hz !== null) graces.push({ g, hz });
  }
  const gap = graces.length > 0 ? Math.min(graceSeconds, room / graces.length) : 0;
  const steps: { at: number; hz: number; note: string }[] = [];
  let t = at - graces.length * gap;
  for (const { g, hz } of graces) {
    steps.push({ at: t, hz, note: g });
    t += gap;
  }
  const hz = pitchHz(event.p, lowAHz);
  if (hz !== null) steps.push({ at, hz, note: event.p });
  return steps;
}

export function countInFor(meter?: string): { count: number; interval: number } {
  const match = /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(meter ?? '');
  const top = match ? Number(match[1]) : 4;
  const bottom = match ? Number(match[2]) : 4;
  if (top < 1 || bottom < 1) return { count: 4, interval: 1 };
  if (bottom >= 8 && top >= 6 && top % 3 === 0) return { count: top / 3, interval: 12 / bottom };
  return { count: top, interval: 4 / bottom };
}

export function buildLeadIn(options: LeadInOptions = {}): LeadIn {
  const wait = Math.max(0, Number(options.wait) || 0);
  const bars = Math.max(0, Math.floor(Number(options.bars) || 0));
  const { count, interval } = countInFor(options.meter);
  const tempo = Number(options.tempo) > 0 ? Number(options.tempo) : 80;
  const spb = 60 / (tempo * (options.tempoPercent ?? 100) / 100);
  const gap = interval * spb;
  const n = bars * count;
  const countIn = n * gap;
  const beats: CountInBeat[] = [];
  for (let i = 0; i < n; i++) beats.push({ time: -(n - i) * gap, number: (i % count) + 1, accent: i % count === 0 });
  return { wait, countIn, total: wait + countIn, beats, clicks: options.clicks === false ? [] : beats };
}

export class VoiceMismatchError extends Error {}

/** How long before beat 0 the first gracenotes start, in seconds (0 when nothing does). */
function pickupOf(events: { steps: { at: number }[] }[]): number {
  let earliest = 0;
  for (const e of events) for (const step of e.steps) earliest = Math.min(earliest, step.at);
  return -earliest;
}

const BEAT_EPSILON = 0.001;

/** How many times each note has been played up to and including each event, over the source's whole timeline. */
const passCache = new WeakMap<TimelineEvent[], Map<TimelineEvent, number>>();
function passOf(events: TimelineEvent[], event: TimelineEvent): number {
  let passes = passCache.get(events);
  if (!passes) {
    passes = new Map();
    const seen = new Map<string, number>();
    for (const e of events) {
      const pass = (seen.get(e.id) ?? 0) + 1;
      seen.set(e.id, pass);
      passes.set(e, pass);
    }
    passCache.set(events, passes);
  }
  return passes.get(event) ?? 1;
}

/**
 * A note's desktop and phone ids in a stacked score. A score with the repeats written out has a copy of the note for
 * each pass (n12x1, n12x2), so the ids of the copy played on this pass come too; only one of the two pairs exists.
 */
function scoreIds(source: TimelineSource, e: TimelineEvent): string[] {
  const id = `s${source.sourceId}${e.id}`;
  const copy = `${id}x${passOf(source.timeline.events, e)}`;
  return [`k-${id}`, `kp-${id}`, `k-${copy}`, `kp-${copy}`];
}


function checkVoices(voices: Voice[]): void {
  if (voices.length === 0) throw new VoiceMismatchError('There is nothing to play');
  const first = voices[0].sources;
  voices.forEach((voice, v) => {
    if (voice.sources.length !== first.length) {
      throw new VoiceMismatchError(`Voice ${v + 1} has ${voice.sources.length} sources, voice 1 has ${first.length}`);
    }
    voice.sources.forEach((source, i) => {
      const a = first[i].timeline.totalBeats;
      const b = source.timeline.totalBeats;
      if (Math.abs(a - b) > BEAT_EPSILON) throw new VoiceMismatchError(`Voice ${v + 1} is ${b} beats long in source ${i + 1}, voice 1 is ${a}`);
    });
  });
}

export function buildVoiceSchedule(voices: Voice[], options: ScheduleOptions = {}) {
  checkVoices(voices);
  const percent = (options.tempoPercent ?? 100) / 100;
  const grace = options.graceSeconds ?? GRACE_SECONDS;
  const lowAHz = Number.isFinite(options.lowAHz) && options.lowAHz! > 0 ? options.lowAHz! : LOW_A_HZ;
  const events: ScheduledEvent[] = [];
  let loopApplied = false;
  const lead = voices[0].sources;
  const leadFor = (source: TimelineSource) => buildLeadIn({ ...(options.leadIn ?? {}), meter: source.meter, tempo: source.tempo, tempoPercent: options.tempoPercent ?? 100 });

  const place = (voice: number, source: TimelineSource, list: TimelineEvent[], startBeat: number, offset: number, spb: number, fallbackOrder?: number) => {
    let previous = Number.NEGATIVE_INFINITY;
    for (const e of list) {
      const time = offset + (e.b - startBeat) * spb;
      const room = (time - previous) / 2;
      previous = time;
      const elementIds = source.score
        ? scoreIds(source, e)
        : [`m${source.sourceId}-${e.id}`, `m${source.sourceId}p-${e.id}`];
      events.push({
        time,
        duration: e.d * spb,
        voice,
        partOrder: Number.isInteger(source.partOrder) ? source.partOrder! : Number.isInteger(fallbackOrder) ? fallbackOrder! : voice,
        sourceId: source.sourceId,
        id: e.id,
        bar: Number.isInteger(e.m) ? e.m! : null,
        tie: !!e.tie,
        steps: stepsFor(e, time, grace, lowAHz, room),
        elementIds,
      });
    }
  };

  const loop = options.loop ?? null;
  if (loop) {
    const index = Math.max(0, lead.findIndex((s) => s.sourceId === loop.sourceId));
    const source = lead[index];
    const run = source && hasBars(source.timeline) ? loopRun(source.timeline.events, loop.fromBar, loop.toBar) : [];
    if (run.length > 0) {
      loopApplied = true;
      const spb = 60 / (source.tempo * percent);
      const startBeat = run[0].b;
      const last = run[run.length - 1];
      const endBeat = last.b + last.d;
      const passSeconds = (endBeat - startBeat) * spb;
      const repeat = Math.max(1, Math.floor(loop.repeat ?? 1));
      voices.forEach((voice, v) => {
        const mine = voice.sources[index];
        const list = v === 0 ? run : mine.timeline.events.filter((e) => e.b >= startBeat - BEAT_EPSILON && e.b < endBeat - BEAT_EPSILON);
        for (let pass = 0; pass < repeat; pass++) place(v, mine, list, startBeat, pass * passSeconds, spb, voice.partOrder);
      });
      events.sort((x, y) => x.time - y.time);
      return { events, duration: passSeconds * repeat, loopApplied, voices: voices.length, lead: leadFor(source), pickup: pickupOf(events) };
    }
  }

  let clock = 0;
  lead.forEach((source, index) => {
    const spb = 60 / (source.tempo * percent);
    voices.forEach((voice, v) => place(v, voice.sources[index], voice.sources[index].timeline.events, 0, clock, spb, voice.partOrder));
    clock += source.timeline.totalBeats * spb;
    if (index < lead.length - 1) clock += SET_GAP_BEATS * spb;
  });
  events.sort((x, y) => x.time - y.time);
  return { events, duration: clock, loopApplied, voices: voices.length, lead: leadFor(lead[0]), pickup: pickupOf(events) };
}

export function buildSchedule(sources: TimelineSource[], options: ScheduleOptions = {}) {
  return buildVoiceSchedule([{ sources }], options);
}

/** Active event per voice and last started event index at `offsetSeconds`. */
export function eventsAtOffset(
  schedule: { events: ScheduledEvent[]; voices: number },
  offsetSeconds: number,
): { index: number; activeEvents: (ScheduledEvent | null)[] } {
  const activeEvents: (ScheduledEvent | null)[] = Array(schedule.voices).fill(null);
  let index = -1;
  for (let i = 0; i < schedule.events.length; i++) {
    const ev = schedule.events[i];
    if (ev.time <= offsetSeconds + 1e-6) {
      index = i;
      activeEvents[ev.voice] = ev;
    } else {
      break;
    }
  }
  return { index, activeEvents };
}

/** First occurrence in the schedule matching any SVG note ID from a clicked measure, or null if outside (e.g. loop). */
export function findBarSeekTarget(
  schedule: { events: ScheduledEvent[]; voices: number },
  measureNoteIds: Iterable<string>,
): BarSeekTarget | null {
  const idSet = new Set(measureNoteIds);
  if (idSet.size === 0) return null;
  const firstMatch = schedule.events.find((e) => e.elementIds.some((id) => idSet.has(id)));
  if (!firstMatch) return null;
  const { index, activeEvents } = eventsAtOffset(schedule, firstMatch.time);
  return { time: firstMatch.time, bar: firstMatch.bar, index, activeEvents };
}

/** Pre-beat gracenote lead time when starting on a bar boundary, or 0 when resuming mid-note. */
export function pickupForOffset(
  events: readonly ScheduledEvent[],
  startOffset: number,
  allowPickup: boolean,
): number {
  if (!allowPickup) return 0;
  let earliest = startOffset;
  for (const e of events) {
    if (Math.abs(e.time - startOffset) <= 1e-4) {
      for (const step of e.steps) earliest = Math.min(earliest, step.at);
    }
  }
  return Math.max(0, startOffset - earliest);
}
