import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOW_A_HZ,
  VoiceMismatchError,
  barsOf,
  buildSchedule,
  buildVoiceSchedule,
  eventsAtOffset,
  findBarSeekTarget,
  hasBars,
  pickupForOffset,
  pitchHz,
  type TimelineData,
} from '../../src/PublicSite.App/wwwroot/js/player/tune-schedule.js';
import {
  DEFAULT_SOUND_PACK_ID,
  SOUND_PACK_METADATA,
  resolveSoundPacks,
} from '../../src/PublicSite.App/wwwroot/js/player/sound-packs.js';
import {
  DEFAULT_PITCH_HZ,
  PITCH_MAX,
  PITCH_MIN,
  PITCH_PRESETS,
  STORAGE_KEY as SOUND_STORAGE_KEY,
  loadSoundSettings,
  normalise as normaliseSound,
  presetForPitch,
  saveSoundSettings,
} from '../../src/PublicSite.App/wwwroot/js/player/sound-settings.js';
import {
  initialPitchAtOffset,
  loadSoundPack,
  loadSoundPackOrNull,
  sampleForNote,
  sliceSampleSteps,
} from '../../src/PublicSite.App/wwwroot/js/player/bagpipe-samples.js';
import {
  PLAYHEAD_LINE_WIDTH,
  buildMeasureGlideSegment,
  hitTestMeasureRects,
  interpolatePlayheadX,
  playheadLineBox,
  playheadRect,
  transformBox,
} from '../../src/PublicSite.App/wwwroot/js/player/playhead.js';
import {
  DEFAULTS as LEAD_DEFAULTS,
  LeadInCountdown,
  loadLeadIn,
  normalise,
  saveLeadIn,
} from '../../src/PublicSite.App/wwwroot/js/player/lead-in.js';
import {
  DEFAULT_VOLUME,
  gainOf,
  loadPlayAlong,
  savePlayAlong,
  volumeOf,
} from '../../src/PublicSite.App/wwwroot/js/player/play-along.js';
import { FollowState, followView, isScrollKey, scrollDelta } from '../../src/PublicSite.App/wwwroot/js/player/follow.js';
import { AudioUnlock, ensureRunning, isAppleTouch } from '../../src/PublicSite.App/wwwroot/js/player/audio-session.js';
import { bindKeepAwake, readSetting, wantsLock } from '../../src/PublicSite.App/wwwroot/js/player/keep-awake.js';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
}

const sampleTimeline: TimelineData = {
  totalBeats: 4,
  events: [
    { id: 'n1', p: 'LA', b: 0, d: 1, m: 1 },
    { id: 'n2', p: 'B', b: 1, d: 1, m: 1, g: ['HG'] },
    { id: 'n3', p: 'C', b: 2, d: 1, m: 2 },
    { id: 'n4', p: 'D', b: 3, d: 1, m: 2, tie: true },
  ],
};

test('tune-schedule builds multi-voice schedule, handles bars, and rejects mismatched beat counts', () => {
  assert.equal(LOW_A_HZ, 480);
  assert.equal(hasBars(sampleTimeline), true);
  assert.deepEqual(barsOf(sampleTimeline), [1, 2]);

  const single = buildSchedule([{ sourceId: 1, tempo: 60, meter: '4/4', timeline: sampleTimeline }]);
  assert.equal(single.voices, 1);
  assert.equal(single.events.length, 4);
  assert.deepEqual(single.events[0].elementIds, ['m1-n1', 'm1p-n1']);
  assert.equal(single.events[1].steps.length, 2); // grace note + melody note
  assert.equal(single.events[3].steps.length, 0); // tied note has no new onset

  const multi = buildVoiceSchedule([
    { sources: [{ sourceId: 1, tempo: 80, meter: '4/4', score: true, timeline: sampleTimeline }] },
    { sources: [{ sourceId: 2, tempo: 80, meter: '4/4', score: true, timeline: sampleTimeline }] },
  ]);
  assert.equal(multi.voices, 2);
  assert.equal(multi.events.length, 8);
  assert.deepEqual(multi.events[0].elementIds, ['k-s1n1', 'kp-s1n1', 'k-s1n1x1', 'kp-s1n1x1']);

  // A score with the repeats written out names each pass's copy of a note: n1x1, then n1x2.
  const repeated: TimelineData = {
    totalBeats: 2,
    events: [{ id: 'n1', p: 'LA', b: 0, d: 1, m: 1 }, { id: 'n1', p: 'LA', b: 1, d: 1, m: 1 }],
  };
  const passes = buildSchedule([{ sourceId: 3, tempo: 60, score: true, timeline: repeated }]);
  assert.deepEqual(passes.events.map((e) => e.elementIds.slice(2)), [['k-s3n1x1', 'kp-s3n1x1'], ['k-s3n1x2', 'kp-s3n1x2']]);

  assert.throws(
    () =>
      buildVoiceSchedule([
        { sources: [{ sourceId: 1, tempo: 80, timeline: sampleTimeline }] },
        { sources: [{ sourceId: 2, tempo: 80, timeline: { totalBeats: 8, events: [] } }] },
      ]),
    VoiceMismatchError,
  );
});

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const one = (events: TimelineData['events']): TimelineData => ({ totalBeats: events.at(-1)!.b + events.at(-1)!.d, events });

test('gracenotes take 45 ms each from the note before, so the melody note lands on the beat', () => {
  const r = buildSchedule([{ sourceId: 1, tempo: 60, timeline: one([
    { id: 'n0', p: 'LA', b: 0, d: 2, m: 1 }, { id: 'n1', p: 'D', b: 2, d: 1, m: 1, g: ['LG', 'D', 'C'] }]) }]);
  const steps = r.events[1].steps;
  near(steps[0].at, 1.865); near(steps[1].at, 1.91); near(steps[2].at, 1.955); near(steps[3].at, 2);
});

test('parts with different embellishments play their melody notes together', () => {
  const part = (id: number, p: string, g: string[]) => ({ sources: [{ sourceId: id, tempo: 60, timeline: one([
    { id: 'n0', p: 'LA', b: 0, d: 1, m: 1 }, { id: 'n1', p, b: 1, d: 1, m: 1, g }]) }] });
  const r = buildVoiceSchedule([part(1, 'D', ['HG', 'D', 'LG']), part(2, 'F', ['E']), part(3, 'HA', [])]);
  const lands = r.events.filter((e) => e.id === 'n1').map((e) => e.steps.at(-1)!.at);
  assert.equal(lands.length, 3);
  for (const at of lands) near(at, 1);
});

test('gracenotes take at most half of a short note before them', () => {
  const r = buildSchedule([{ sourceId: 1, tempo: 60, timeline: one([
    { id: 'n0', p: 'LA', b: 0, d: 0.1, m: 1 }, { id: 'n1', p: 'D', b: 0.1, d: 1, m: 1, g: ['LG', 'D', 'C'] }]) }]);
  near(r.events[1].steps[0].at, 0.05); near(r.events[1].steps[3].at, 0.1);
});

test("a first note's gracenotes come before beat 0 and the schedule says how long before", () => {
  const r = buildSchedule([{ sourceId: 1, tempo: 60, timeline: one([{ id: 'n1', p: 'D', b: 0, d: 1, m: 1, g: ['LG', 'D', 'C'] }]) }]);
  near(r.pickup, 0.135);
  near(r.events[0].steps[0].at, -0.135);
});

test('playhead geometry clamps band within staff and transforms bounding boxes', () => {
  const rect = playheadRect({ x: 50, y: 20, width: 10, height: 15 }, { x: 40, y: 10, width: 300, height: 80 }, 60);
  assert.deepEqual(rect, { x: 40, y: 10, width: 80, height: 80 });

  const transformed = transformBox({ x: 10, y: 20, width: 30, height: 40 }, { a: 2, b: 0, c: 0, d: 2, e: 5, f: -5 });
  assert.deepEqual(transformed, { x: 25, y: 35, width: 60, height: 80 });
});

test('lead-in normalises settings, persists safely, and schedules countdown beats', () => {
  const storage = memoryStorage();
  assert.deepEqual(normalise({ v: 1, wait: 999, bars: 99, clicks: false }), { ...LEAD_DEFAULTS, clicks: false });
  saveLeadIn(storage, { wait: 5, bars: 2, clicks: false });
  assert.deepEqual(loadLeadIn(storage), { v: 1, wait: 5, bars: 2, clicks: false });

  const countdown = new LeadInCountdown({
    wait: 1,
    countIn: 2,
    total: 3,
    beats: [
      { time: -2, number: 1, accent: true },
      { time: -1, number: 2, accent: false },
    ],
    clicks: [],
  });
  assert.equal(countdown.finished, false);
  countdown.cancel();
  assert.equal(countdown.cancelled, true);
});

test('play-along clamps gains and persists non-default part volumes', () => {
  const storage = memoryStorage();
  assert.equal(volumeOf(null, 2), DEFAULT_VOLUME);
  assert.equal(gainOf(50), 0.5);
  assert.equal(gainOf(150), 1);

  savePlayAlong(storage, 'cork', { part: 2, volumes: { 1: 100, 2: 65 } });
  const loaded = loadPlayAlong(storage, 'cork');
  assert.equal(loaded.part, 2);
  assert.equal(volumeOf(loaded, 1), 100);
  assert.equal(volumeOf(loaded, 2), 65);
});

test('follow state ignores own programmatic scrolls and disables on user interaction', () => {
  let now = 1000;
  const state = new FollowState(() => now);
  state.start();
  state.ownScroll(0, 200);
  now = 1050;
  assert.equal(state.scrolled(120), false);
  assert.equal(state.on, true);

  now = 3000; // user scroll outside settle window
  assert.equal(state.scrolled(500), true);
  assert.equal(state.on, false);

  assert.equal(isScrollKey('PageDown', false), true);
  assert.equal(isScrollKey('PageDown', true), false);
  assert.equal(scrollDelta({ top: 100, bottom: 120 }, { top: 50, bottom: 250 }), 0);
  assert.deepEqual(followView(true, true), { hidden: true, label: 'Follow the music', primary: false, status: 'Playing' });
  assert.deepEqual(followView(false, true), { hidden: false, label: 'Follow the music', primary: true, status: 'Playing · not following' });
  assert.deepEqual(followView(true, false), { hidden: true, label: 'Follow the music', primary: false, status: 'Ready' });
});

test('sound-packs offers cc0-chanter (default), kcb-ghb, kcb-smallpipes, and synth without kcb-sfu', () => {
  assert.equal(DEFAULT_SOUND_PACK_ID, 'cc0-chanter');
  assert.deepEqual(Object.keys(SOUND_PACK_METADATA), ['cc0-chanter', 'kcb-ghb', 'kcb-smallpipes', 'synth']);
  assert.equal((SOUND_PACK_METADATA as Record<string, unknown>)['kcb-sfu'], undefined);

  for (const id of ['cc0-chanter', 'kcb-ghb', 'kcb-smallpipes'] as const) {
    const pack = SOUND_PACK_METADATA[id];
    assert.equal(pack.kind, 'samples');
    for (const note of ['LG', 'LA', 'B', 'C', 'D', 'E', 'F', 'HG', 'HA'] as const) {
      const spec = pack.chanter![note];
      assert.ok(spec);
      assert.ok(!spec.file.startsWith('/'), `${id} chanter asset path must stay relative for subpath hosting`);
      assert.ok(spec.loopEnd > spec.loopStart);
    }
  }
  assert.equal(SOUND_PACK_METADATA['cc0-chanter'].drones, undefined);
  for (const id of ['kcb-ghb', 'kcb-smallpipes'] as const) {
    const pack = SOUND_PACK_METADATA[id];
    assert.equal(pack.drones!.length, 1);
    assert.ok(!pack.drones![0].file.startsWith('/'), `${id} drone asset path must stay relative`);
    assert.ok(pack.creditHtml.includes('Kent Brodie'));
    assert.ok(pack.creditHtml.includes('https://celticnationspipeband.com/BMWSOUND/'));
    assert.ok(pack.creditHtml.includes('kent.brodie@gmail.com'));
  }

  const packs = resolveSoundPacks(undefined, (p) => `https://example.org/tunebook/${p}`);
  assert.deepEqual(packs.map((p) => p.id), ['cc0-chanter', 'kcb-ghb', 'kcb-smallpipes', 'synth']);
  assert.equal(packs[0].chanter!.LA.url, 'https://example.org/tunebook/audio/packs/cc0-chanter/Low-A.flac');
  assert.equal(packs[1].chanter!.D.url, 'https://example.org/tunebook/audio/packs/kcb-ghb/Chanter.flac');
  assert.equal(packs[1].drones![0].url, 'https://example.org/tunebook/audio/packs/kcb-ghb/Drones.flac');
});

test('sound-settings clamps pitch, resolves presets, and persists under kt:sound', () => {
  const storage = memoryStorage();
  const packs = ['cc0-chanter', 'kcb-ghb', 'kcb-smallpipes', 'synth'];
  assert.equal(SOUND_STORAGE_KEY, 'kt:sound');
  assert.equal(DEFAULT_PITCH_HZ, 480);
  assert.equal(PITCH_MIN, 420);
  assert.equal(PITCH_MAX, 500);
  assert.deepEqual(PITCH_PRESETS, [440, 466, 474, 480]);

  assert.deepEqual(normaliseSound({ v: 1, sound: 'unknown-pack', pitchHz: 466 }, packs, 'cc0-chanter'), { v: 1, sound: 'cc0-chanter', pitchHz: 466 });
  assert.deepEqual(normaliseSound({ v: 1, sound: 'kcb-ghb', pitchHz: 999 }, packs, 'cc0-chanter'), { v: 1, sound: 'kcb-ghb', pitchHz: 500 });
  assert.equal(presetForPitch(474), '474');
  assert.equal(presetForPitch(472), 'custom');

  saveSoundSettings(storage, { sound: 'kcb-smallpipes', pitchHz: 440 }, packs, 'cc0-chanter');
  assert.deepEqual(loadSoundSettings(storage, packs, 'cc0-chanter'), { v: 1, sound: 'kcb-smallpipes', pitchHz: 440 });
});

test('tune-schedule scales note frequencies with lowAHz and tags note names', () => {
  assert.equal(pitchHz('LA', 440), 440);
  const scaled = buildSchedule([{ sourceId: 1, tempo: 60, timeline: sampleTimeline }], { lowAHz: 440 });
  assert.equal(scaled.events[0].steps[0].note, 'LA');
  assert.equal(scaled.events[0].steps[0].hz, 440);
  assert.equal(scaled.events[1].steps[0].note, 'HG');
  assert.ok(Math.abs(scaled.events[1].steps[0].hz - 440 * 16 / 9) < 1e-9);
});

test('bagpipe-samples computes playbackRate from nativeHz and deduplicates shared KCB pack files', async () => {
  const packs = resolveSoundPacks();
  const cc0 = packs[0];
  const kcb = packs[1];
  const selected = sampleForNote(cc0, 'LA', 440)!;
  assert.ok(Math.abs(selected.rate - 440 / 489.489) < 1e-9);
  assert.ok(selected.loopEnd > selected.loopStart);

  const fetched: string[] = [];
  const loaded = await loadSoundPack(
    { decodeAudioData: async (bytes) => ({ marker: bytes, numberOfChannels: 1, getChannelData: () => new Float32Array([0.2]) }) as unknown as AudioBuffer },
    kcb,
    async (url) => {
      fetched.push(String(url));
      return { ok: true, arrayBuffer: async () => new TextEncoder().encode(String(url)).buffer } as Response;
    },
  );
  // 9 notes share 1 Chanter.flac + 1 Drones.flac = 2 fetches total
  assert.equal(fetched.length, 2);
  assert.equal(loaded.drones.length, 1);
  assert.ok(loaded.chanter.LA);

  const failed = await loadSoundPackOrNull(
    { decodeAudioData: async () => { throw new Error('bad'); } },
    cc0,
    async () => ({ ok: false, status: 404 }) as Response,
  );
  assert.equal(failed, null);
});

test('audio-session detects iPad/iPhone touch and resolves ensureRunning cleanly', async () => {
  assert.equal(isAppleTouch({ userAgent: 'Mozilla/5.0 (iPhone)', maxTouchPoints: 5 }), true);
  assert.equal(isAppleTouch({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 }), true);
  assert.equal(isAppleTouch({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', maxTouchPoints: 0 }), false);

  let state: AudioContextState = 'suspended';
  const resumed = await ensureRunning({
    get state() { return state; },
    async resume() { state = 'running'; },
  }, 50);
  assert.equal(resumed, true);

  const session = { type: 'ambient' };
  const unlock = new AudioUnlock({ nav: { audioSession: session } as Navigator & { audioSession?: { type: string } } });
  unlock.tap(null);
  assert.equal(session.type, 'playback');
  unlock.release();
  assert.equal(session.type, 'ambient');
});

test('keep-awake handles settings and missing WakeLock API without throwing', () => {
  const storage = memoryStorage();
  assert.equal(readSetting(storage), true);
  assert.equal(wantsLock({ switchOn: true, onPage: true, playing: false, visible: true }), true);
  assert.equal(wantsLock({ switchOn: false, onPage: true, playing: false, visible: true }), false);
  assert.doesNotThrow(() => bindKeepAwake(null, null));
});

test('schedule slicing, bar-seek resolution, sample slicing, and vertical playhead geometry', () => {
  const schedule = buildSchedule([{
    sourceId: 5,
    tempo: 60,
    timeline: {
      totalBeats: 4,
      events: [
        { id: 'n1', p: 'LA', b: 0, d: 2, m: 1 },
        { id: 'n2', p: 'D', b: 2, d: 2, m: 2, g: ['LG', 'C'] },
      ],
    },
  }]);
  assert.equal(schedule.events[0].duration, 2);
  const target = findBarSeekTarget(schedule, ['m5-n2']);
  assert.ok(target);
  assert.equal(target.time, 2);
  assert.equal(target.bar, 2);
  assert.equal(eventsAtOffset(schedule, 1.5).activeEvents[0]?.id, 'n1');
  assert.ok(Math.abs(pickupForOffset(schedule.events, 2, true) - 0.09) < 1e-9);
  assert.equal(pickupForOffset(schedule.events, 2, false), 0);

  const sliced = sliceSampleSteps([
    { at: 0, hz: 480, note: 'LA', duration: 1.91 },
    { at: 1.91, hz: 426, note: 'LG', duration: 0.045 },
    { at: 1.955, hz: 600, note: 'C', duration: 0.045 },
    { at: 2, hz: 640, note: 'D', duration: 2 },
  ], 1.25, 0);
  assert.equal(sliced.length, 4);
  assert.ok(Math.abs(sliced[0].duration - 0.66) < 1e-9);
  assert.equal(initialPitchAtOffset(schedule.events, 1.25, 480), 480);

  const box = playheadLineBox(100, 20, 140);
  assert.deepEqual(box, { x: 100 - PLAYHEAD_LINE_WIDTH / 2, y: 20, width: PLAYHEAD_LINE_WIDTH, height: 120 });
  assert.equal(interpolatePlayheadX(1.5, 1, 2, 100, 200), 150);
  const seg = buildMeasureGlideSegment([{ time: 0, x: 50 }, { time: 1, x: 150 }], 1, 250, 2);
  assert.deepEqual(seg, { startTime: 1, endTime: 2, startX: 150, endX: 250 });
  assert.equal(hitTestMeasureRects([{ left: 10, right: 100, top: 50, bottom: 90 }], 50, 42, 12), 0);
});
