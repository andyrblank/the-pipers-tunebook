// Tune player: plays a part's music sources with a synthesised chanter and drones (Web Audio) and highlights the
// note being played in the inline SVG sheet. The scheduling maths is in tune-schedule.js; this file is the browser part.
//
// One audio source at a time: starting playback fires `kt:audio-start` on document with { detail: { source } },
// and the player stops when it hears that event from another source (the recording player does the same).

import { LOW_A_HZ, buildSchedule, barsOf, hasBars } from './tune-schedule.js';
import { loadBagpipeSamplesOrNull, sampleForFrequency, sampleNotesForSchedule } from './bagpipe-samples.js';
import { FollowState, isScrollKey, scrollDelta } from './follow.js';

const EDGE = 16; // px kept clear around the note, beyond the header and the bars
const CONTROL = 'button, input, select, textarea, a[href], summary, [role="slider"], [contenteditable]';

export const PLAYING_CLASS = 'kt-note-playing';
const PLAY_PATH = 'M7 4l13 8-13 8z';
const PAUSE_PATH = 'M6 4h4v16H6zM14 4h4v16h-4z';
const LOOP_REPEATS = 40;
const LEAD_IN = 0.15;
const activePlayers = new Set();

export function stopPlayersOnNavigation(players) {
  for (const player of players) player.stop('Stopped');
}

function stopActiveTunePlayers() {
  stopPlayersOnNavigation(activePlayers);
  for (const player of activePlayers) if (player.gone()) activePlayers.delete(player);
}

class TunePlayer {
  constructor(root) {
    this.root = root;
    this.id = 'tune-player-' + Math.random().toString(36).slice(2);
    this.sources = JSON.parse(root.dataset.sources || '[]');
    this.sampleUrls = JSON.parse(root.dataset.sampleUrls || '{}');
    this.timelines = null; // loaded lazily: [{ sourceId, tempo, timeline }]
    this.sampleBuffers = null;
    this.sampleLoading = null;
    this.cancelSamplePrefetch = null;
    this.ctx = null;
    this.run = null;       // the running playback, or null
    this.highlighted = [];

    this.button = root.querySelector('.m-play');
    this.status = root.querySelector('[data-tune-status]');
    this.tempo = root.querySelector('[data-tune-tempo]');
    this.bpmInput = root.querySelector('[data-tune-bpm]');
    this.baseBpm = this.sources[0]?.tempo ?? 80;
    this.bpm = this.baseBpm;
    this.bpmInput.value = this.tempo.value = String(this.bpm);
    this.drones = root.querySelector('[data-tune-drones]');
    this.loopBox = root.querySelector('[data-tune-loop]');
    this.loopFrom = root.querySelector('[data-tune-loop-from]');
    this.loopTo = root.querySelector('[data-tune-loop-to]');
    this.followButton = root.querySelector('[data-tune-follow]');
    this.moreButton = root.querySelector('[data-tune-more]');
    this.panel = root.querySelector('[data-tune-panel]');
    this.follow = new FollowState();

    // Touching, wheeling or typing in the player itself (the dock and its panel) is not scrolling the page.
    this.inPlayer = (event) => event.target instanceof Node && this.root.contains(event.target);
    this.onUserInput = (event) => { if (!this.inPlayer(event)) this.userScrolled(); };
    this.onKey = (event) => {
      if (this.inPlayer(event)) return;
      const target = event.target instanceof Element ? event.target : null;
      if (isScrollKey(event.key, !!target?.closest(CONTROL))) this.userScrolled();
    };
    this.onScroll = () => { if (this.follow.scrolled(window.scrollY)) this.updateFollowButton(); };
    this.followButton?.addEventListener('click', () => this.followAgain());
    this.moreButton?.addEventListener('click', () => this.togglePanel());
    this.onPanelKey = (event) => { if (event.key === 'Escape' && this.isPanelOpen()) { this.togglePanel(false); this.moreButton?.focus(); } };
    this.onPanelOutside = (event) => { if (this.isPanelOpen() && !this.root.contains(event.target)) this.togglePanel(false); };
    document.addEventListener('keydown', this.onPanelKey);
    document.addEventListener('click', this.onPanelOutside);

    this.button.addEventListener('click', () => (this.run ? this.stop('Stopped') : this.start()));
    this.tempo.addEventListener('input', () => {
      this.bpmInput.value = this.tempo.value;
      this.setBpm(this.tempo.valueAsNumber);
    });
    this.bpmInput.addEventListener('input', () => {
      const bpm = this.bpmInput.valueAsNumber;
      if (Number.isSafeInteger(bpm) && bpm > 0) this.setBpm(bpm);
    });
    this.bpmInput.addEventListener('blur', () => { this.bpmInput.value = String(this.bpm); });
    this.drones.addEventListener('change', () => this.applyDrones());
    this.loopFrom.addEventListener('change', () => this.loopChanged());
    this.loopTo.addEventListener('change', () => this.loopChanged());

    this.onOtherStart = (event) => {
      if (this.gone()) {
        document.removeEventListener('kt:audio-start', this.onOtherStart);
        document.removeEventListener('keydown', this.onPanelKey);
        document.removeEventListener('click', this.onPanelOutside);
        this.stop();
        return;
      }
      if (event.detail?.source !== this.id && this.run) this.stop('Stopped');
    };
    document.addEventListener('kt:audio-start', this.onOtherStart);

    activePlayers.add(this);
    this.scheduleSamplePrefetch();
    this.load().then(() => this.setupLoop()).catch(() => {});
  }

  setBpm(bpm) {
    this.tempo.value = String(bpm); // The range control clamps its thumb to the nearest endpoint.
    if (this.bpm === bpm) return;
    this.bpm = bpm;
    if (this.run) this.stop('Stopped. Press play to hear the new tempo');
  }

  scheduleSamplePrefetch() {
    const prefetch = () => {
      this.cancelSamplePrefetch = null;
      if (this.gone() || this.sampleBuffers || this.sampleLoading) return;
      try {
        this.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
        this.sampleLoading = loadBagpipeSamplesOrNull(this.ctx, fetch, this.sampleUrls).then((buffers) => {
          this.sampleBuffers = buffers;
          this.sampleLoading = null;
          return buffers;
        });
      } catch {
        this.sampleLoading = null;
      }
    };

    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetch, { timeout: 1500 });
      this.cancelSamplePrefetch = () => window.cancelIdleCallback(id);
    } else {
      const id = window.setTimeout(prefetch, 500);
      this.cancelSamplePrefetch = () => window.clearTimeout(id);
    }
  }

  /**
   * Whether this player's page has gone. Enhanced navigation can keep the element and reuse it for the next page (going
   * from a tune to the Library, both under /tunes), so an element that lost its data-tune-player marker counts as gone.
   */
  gone() { return !this.root.isConnected || !this.root.hasAttribute('data-tune-player'); }

  setStatus(text) { if (this.status) this.status.textContent = text; }

  isPanelOpen() {
    return this.panel?.dataset.open === 'true';
  }

  togglePanel(open = !this.isPanelOpen()) {
    if (!this.panel) return;
    this.panel.dataset.open = open ? 'true' : 'false';
    this.moreButton?.setAttribute('aria-expanded', String(open));
  }

  /** "Follow the music" shows only while a tune is playing and follow is off. */
  updateFollowButton() {
    if (this.followButton) this.followButton.hidden = !(this.run && !this.follow.on);
  }

  /** Follow listens for the user's own scrolling only while the tune plays. */
  listenForUser(on) {
    const method = on ? 'addEventListener' : 'removeEventListener';
    const passive = { passive: true, capture: true };
    window[method]('touchstart', this.onUserInput, passive);
    window[method]('touchmove', this.onUserInput, passive);
    window[method]('wheel', this.onUserInput, passive);
    window[method]('keydown', this.onKey, true);
    window[method]('scroll', this.onScroll, { passive: true });
  }

  userScrolled() {
    if (this.run && this.follow.userInput()) this.updateFollowButton();
  }

  followAgain() {
    this.follow.enable();
    this.updateFollowButton();
    const el = this.highlighted.find((e) => e.getClientRects().length > 0);
    if (el) this.keepInView(el);
  }

  setButton(playing) {
    this.button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    const path = this.button.querySelector('path');
    if (path) path.setAttribute('d', playing ? PAUSE_PATH : PLAY_PATH);
  }

  async load() {
    if (this.timelines) return this.timelines;
    if (!this.loading) {
      this.loading = Promise.all(this.sources.map(async (s) => {
        const response = await fetch(s.timeline);
        if (!response.ok) throw new Error('timeline ' + response.status);
        return { sourceId: s.id, tempo: s.tempo, timeline: await response.json() };
      })).then((list) => { this.timelines = list; return list; })
        .catch((error) => { this.loading = null; throw error; });
    }
    return this.loading;
  }

  /** The bar loop is offered for a single tune whose timeline knows its bars. */
  setupLoop() {
    if (this.timelines?.length !== 1 || !hasBars(this.timelines[0].timeline)) return;
    const bars = barsOf(this.timelines[0].timeline);
    this.loopFrom.replaceChildren(new Option('Off', ''), ...bars.map((b) => new Option(String(b), String(b))));
    this.loopTo.replaceChildren(...bars.map((b) => new Option(String(b), String(b))));
    this.loopTo.disabled = true;
    this.loopBox.hidden = false;
  }

  loopChanged() {
    const on = this.loopFrom.value !== '';
    this.loopTo.disabled = !on;
    if (on && Number(this.loopTo.value) < Number(this.loopFrom.value)) this.loopTo.value = this.loopFrom.value;
    if (on && !this.loopTo.value) this.loopTo.value = this.loopFrom.value;
    if (this.run) this.stop('Stopped. Press play to hear the loop');
  }

  currentLoop() {
    if (this.loopBox.hidden || this.loopFrom.value === '') return null;
    return { fromBar: Number(this.loopFrom.value), toBar: Number(this.loopTo.value || this.loopFrom.value), repeat: LOOP_REPEATS };
  }

  applyDrones() {
    if (!this.run) return;
    const now = this.ctx.currentTime;
    this.run.droneGain.gain.cancelScheduledValues(now);
    this.run.droneGain.gain.setTargetAtTime(this.drones.checked ? 1 : 0, now, 0.05);
  }

  async start() {
    this.button.disabled = true;
    this.setStatus('Loading');
    let sources;
    try {
      sources = await this.load();
    } catch {
      this.button.disabled = false;
      this.setStatus('Could not load the tune. Try again');
      return;
    }
    this.button.disabled = false;

    this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    const ctx = this.ctx;
    if (!this.sampleBuffers) {
      this.sampleLoading ??= loadBagpipeSamplesOrNull(ctx, fetch, this.sampleUrls).then((buffers) => { this.sampleBuffers = buffers; return buffers; });
      await this.sampleLoading;
      this.sampleLoading = null;
    }

    const schedule = buildSchedule(sources, {
      tempoPercent: 100 * this.bpm / this.baseBpm,
      loop: this.currentLoop(),
    });

    const t0 = ctx.currentTime + LEAD_IN;
    const end = t0 + schedule.duration;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, ctx.currentTime);
    out.gain.exponentialRampToValueAtTime(0.9, t0 + 0.2);
    out.gain.setValueAtTime(0.9, end);
    out.gain.exponentialRampToValueAtTime(0.0001, end + 0.25);
    out.connect(ctx.destination);

    const chanterTone = ctx.createBiquadFilter();
    chanterTone.type = 'lowpass'; chanterTone.frequency.value = 3200; chanterTone.Q.value = 0.7;
    chanterTone.connect(out);
    const sampleVoices = [];
    const steps = sampleNotesForSchedule(schedule);
    if (this.sampleBuffers) {
      for (const step of steps) {
        const selected = sampleForFrequency(step.hz);
        const sample = selected && this.sampleBuffers[selected.note];
        if (!sample) continue;
        const at = t0 + step.at;
        const until = at + step.duration;
        const voice = ctx.createBufferSource();
        voice.buffer = sample.buffer;
        voice.playbackRate.setValueAtTime(selected.rate, at);
        const gain = ctx.createGain();
        const endAt = Math.max(at + 0.012, until);
        gain.gain.setValueAtTime(0.0001, at);
        const level = 0.16 * sample.gain;
        gain.gain.linearRampToValueAtTime(level, Math.min(at + 0.008, endAt - 0.004));
        gain.gain.setValueAtTime(level, Math.max(at + 0.008, endAt - 0.012));
        gain.gain.linearRampToValueAtTime(0.0001, endAt);
        voice.connect(gain).connect(chanterTone);
        voice.start(at);
        voice.stop(endAt + 0.002);
        sampleVoices.push(voice);
      }
    }
    const oscillators = [];
    if (sampleVoices.length === 0) {
      const chanter = ctx.createOscillator();
      chanter.type = 'sawtooth';
      const chanterGain = ctx.createGain();
      chanterGain.gain.value = 0.22;
      chanter.connect(chanterGain).connect(chanterTone);
      chanter.frequency.setValueAtTime(LOW_A_HZ, ctx.currentTime);
      for (const e of schedule.events) for (const step of e.steps) chanter.frequency.setValueAtTime(step.hz, t0 + step.at);
      oscillators.push(chanter);
    }

    // Two tenors an octave below Low A, slightly apart, and a bass two octaves below.
    const droneGain = ctx.createGain();
    droneGain.gain.value = this.drones.checked ? 1 : 0;
    droneGain.connect(out);
    for (const [hz, level] of [[LOW_A_HZ / 2, 0.07], [LOW_A_HZ / 2 * 1.002, 0.06], [LOW_A_HZ / 4, 0.08]]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth'; o.frequency.value = hz;
      const g = ctx.createGain(); g.gain.value = level;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
      o.connect(lp).connect(g).connect(droneGain);
      oscillators.push(o);
    }
    oscillators.forEach((o) => { o.start(ctx.currentTime); o.stop(end + 0.35); });

    this.run = { schedule, t0, end, index: -1, oscillators, sampleVoices, droneGain, out, raf: 0 };
    this.follow.start();
    this.listenForUser(true);
    this.updateFollowButton();
    this.setButton(true);
    this.setStatus('Playing');
    document.dispatchEvent(new CustomEvent('kt:audio-start', { detail: { source: this.id } }));
    this.tick();
  }

  tick() {
    const run = this.run;
    if (!run) return;
    if (this.gone()) { this.stop(); return; }
    const now = this.ctx.currentTime;
    if (now > run.end + 0.1) { this.stop('Finished'); return; }
    const events = run.schedule.events;
    let k = run.index;
    while (k + 1 < events.length && run.t0 + events[k + 1].time <= now) k++;
    if (k !== run.index && k >= 0) {
      run.index = k;
      this.highlight(events[k].elementIds);
    }
    run.raf = requestAnimationFrame(() => this.tick());
  }

  highlight(ids) {
    this.clearHighlight();
    let visible = null;
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.classList.add(PLAYING_CLASS);
      this.highlighted.push(el);
      if (!visible && el.getClientRects().length > 0) visible = el;
    }
    if (visible && this.follow.on) this.keepInView(visible);
  }

  /** The part of the window the note may use: clear of a sticky header (0 while it has slid away), the pinned player and the panel. */
  visibleBand() {
    let top = 0;
    const header = document.querySelector('.m-header');
    if (header && ['sticky', 'fixed'].includes(getComputedStyle(header).position)) top = Math.max(0, header.getBoundingClientRect().bottom);
    let bottom = window.innerHeight;
    const popup = this.isPanelOpen() && getComputedStyle(this.panel).position === 'absolute' ? this.panel : null;
    const covers = [this.root, popup];
    for (const el of covers) {
      if (!el || el.getClientRects().length === 0) continue;
      const rect = el.getBoundingClientRect();
      if (rect.top < bottom) bottom = rect.top;
    }
    return { top: top + EDGE, bottom: bottom - EDGE };
  }

  /** Scrolls only when the note has left the visible band. The scroll is marked as ours so it does not count as the user's. */
  keepInView(el) {
    const delta = scrollDelta(el.getBoundingClientRect(), this.visibleBand());
    if (delta === 0) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const touch = window.matchMedia('(pointer: coarse)').matches;
    // The target is clamped to the page, so a note near the end still "arrives" where the scroll can really stop.
    const from = window.scrollY;
    const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const to = Math.min(max, Math.max(0, from + delta));
    if (Math.abs(to - from) < 1) return;
    this.follow.ownScroll(from, to);
    window.scrollTo({ top: to, behavior: calm || touch ? 'auto' : 'smooth' });
  }

  clearHighlight() {
    this.highlighted.forEach((el) => el.classList.remove(PLAYING_CLASS));
    this.highlighted = [];
  }

  stop(message = 'Ready') {
    this.cancelSamplePrefetch?.();
    this.cancelSamplePrefetch = null;
    const run = this.run;
    this.run = null;
    if (run) {
      cancelAnimationFrame(run.raf);
      const now = this.ctx.currentTime;
      run.out.gain.cancelScheduledValues(now);
      run.out.gain.setTargetAtTime(0.0001, now, 0.03);
      run.oscillators.forEach((o) => { try { o.stop(now + 0.15); } catch { /* already stopped */ } });
      run.sampleVoices.forEach((o) => { try { o.stop(now + 0.15); } catch { /* already stopped */ } });
    }
    this.clearHighlight();
    this.follow.stop();
    this.listenForUser(false);
    this.updateFollowButton();
    this.setButton(false);
    this.setStatus(message);
    // A player whose page has gone (enhanced navigation) will never play again: give its audio context back.
    if (this.gone() && this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      ctx.close().catch(() => {});
    }
  }
}

function init() {
  document.querySelectorAll('[data-tune-player]').forEach((root) => {
    if (root.dataset.tunePlayerReady) return;
    root.dataset.tunePlayerReady = '1';
    new TunePlayer(root);
  });
}

if (typeof document !== 'undefined') {
  init();
  document.addEventListener('kt:navigation-start', stopActiveTunePlayers);
  const enhancedLoad = () => { stopActiveTunePlayers(); init(); };
  if (window.Blazor && window.Blazor.addEventListener) window.Blazor.addEventListener('enhancedload', enhancedLoad);
  else document.addEventListener('enhancedload', enhancedLoad);
  window.addEventListener('pagehide', stopActiveTunePlayers);
}
