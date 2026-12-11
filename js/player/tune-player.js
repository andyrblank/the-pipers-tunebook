// Enhanced multi-voice bagpipe tune player for Blazor WASM SPA.
// Ported from Website's TunePlayer with SPA live voice-switching and inline timeline support.
import { LOW_A_HZ, buildVoiceSchedule, VoiceMismatchError, barsOf, hasBars, eventsAtOffset, findBarSeekTarget, pickupForOffset, } from './tune-schedule.js';
import { initialPitchAtOffset, loadSoundPackOrNull, sampleForFrequency, sampleForNote, sampleNotesForSchedule, samplesWithin, sliceSampleSteps, } from './bagpipe-samples.js';
import { DEFAULT_SOUND_PACK_ID, resolveSoundPacks, } from './sound-packs.js';
import { DEFAULT_PITCH_HZ, PITCH_MAX, PITCH_MIN, loadSoundSettings, presetForPitch, saveSoundSettings, } from './sound-settings.js';
import { AudioUnlock, ensureRunning } from './audio-session.js';
import { DRAG_PX, FollowState, followView, isScrollKey, scrollDelta } from './follow.js';
import { PLAYHEAD_LINE_WIDTH, buildMeasureGlideSegment, hitTestMeasureRects, interpolatePlayheadX, playheadLineBox, playheadRect, transformBox, } from './playhead.js';
import { LeadInCountdown, loadLeadIn, saveLeadIn } from './lead-in.js';
import { gainOf, loadPlayAlong, savePlayAlong, volumeOf } from './play-along.js';
import { bindKeepAwake, unbindKeepAwake } from './keep-awake.js';
import { bindFullscreenButton } from './fullscreen.js';
const EDGE = 16;
const CONTROL = 'button, input, select, textarea, a[href], summary, [role="slider"], [contenteditable]';
export const PLAYING_CLASS = 'kt-note-playing';
export const PLAYHEAD_CLASS = 'kt-playhead';
export const PLAYHEAD_LINE_CLASS = 'kt-playhead-line';
export const PLAYHEAD_LINE_PAUSED_CLASS = 'kt-playhead-line--paused';
export const MEASURE_HOVER_CLASS = 'kt-measure-hover';
export const SHEET_SEEKABLE_CLASS = 'm-sheet--seekable';
const SVG_NS = 'http://www.w3.org/2000/svg';
const PLAY_PATH = 'M7 4l13 8-13 8z';
const PAUSE_PATH = 'M6 4h4v16H6zM14 4h4v16h-4z';
const LOOP_REPEATS = 40;
const LEAD_IN = 0.15;
const BEAT_FLASH_MS = 160;
const CLICK_HZ = { accent: 1760, beat: 1175 };
const SAMPLE_WAIT_MS = 4000;
const instances = new WeakMap();
const activePlayers = new Set();
function safeStorage() {
    try {
        return window.localStorage;
    }
    catch {
        return null;
    }
}
function resolveUrl(path) {
    if (typeof document !== 'undefined' && document.baseURI) {
        return new URL(path, document.baseURI).href;
    }
    return path;
}
class TunePlayerController {
    root;
    id;
    listeners;
    unbindFullscreen = () => { };
    slug = '';
    partId = 0;
    partOrder = 0;
    sources = [];
    playAlong = [];
    alongIds = [];
    soundPacks = [];
    selectedSound = DEFAULT_SOUND_PACK_ID;
    pitchHz = DEFAULT_PITCH_HZ;
    voiceGains = [1];
    volumes = {};
    timelines = null;
    alongTimelines = new Map();
    loading = null;
    packBuffers = new Map();
    packLoading = new Map();
    sampleBuffers = null;
    cancelSamplePrefetch = null;
    ctx = null;
    audioUnlock = new AudioUnlock();
    pendingStart = null;
    run = null;
    paused = null;
    cue = null;
    glide = null;
    hoverRect = null;
    hoverMeasure = null;
    pointerDown = null;
    phoneQuery = null;
    onLayoutChange = () => { };
    highlighted = [];
    beatTimer = 0;
    baseBpm = 80;
    bpm = 80;
    button;
    stopButton;
    status;
    tempo;
    bpmInput;
    soundSelect;
    pitchPreset;
    pitchCustomField;
    pitchInput;
    soundCredit;
    drones;
    loopBox;
    loopFrom;
    loopTo;
    followButton;
    leadWait;
    leadBars;
    leadClicks;
    volumeBox;
    moreButton;
    chip;
    panel;
    opener = null;
    follow = new FollowState();
    inPlayer;
    onWheel;
    onTouchStart;
    onTouchMove;
    onTouchEnd;
    onKey;
    onScroll;
    constructor(root, config) {
        this.root = root;
        this.id = 'tune-player-' + Math.random().toString(36).slice(2);
        this.listeners = new AbortController();
        const listen = (target, type, handler) => target?.addEventListener(type, handler, { signal: this.listeners.signal });
        this.button = root.querySelector('.m-play');
        this.stopButton = root.querySelector('[data-tune-stop]');
        this.status = root.querySelector('[data-tune-status]');
        this.tempo = root.querySelector('[data-tune-tempo]');
        this.bpmInput = root.querySelector('[data-tune-bpm]');
        this.soundSelect = root.querySelector('[data-tune-sound]');
        this.pitchPreset = root.querySelector('[data-tune-pitch-preset]');
        this.pitchCustomField = root.querySelector('[data-tune-pitch-custom-field]');
        this.pitchInput = root.querySelector('[data-tune-pitch]');
        this.soundCredit = root.querySelector('[data-tune-sound-credit]');
        this.drones = root.querySelector('[data-tune-drones]');
        this.loopBox = root.querySelector('[data-tune-loop]');
        this.loopFrom = root.querySelector('[data-tune-loop-from]');
        this.loopTo = root.querySelector('[data-tune-loop-to]');
        this.followButton = root.querySelector('[data-tune-follow]');
        this.leadWait = root.querySelector('[data-tune-lead-wait]');
        this.leadBars = root.querySelector('[data-tune-lead-bars]');
        this.leadClicks = root.querySelector('[data-tune-lead-clicks]');
        this.volumeBox = root.querySelector('[data-tune-volumes]');
        this.moreButton = root.querySelector('[data-tune-more]');
        this.chip = root.querySelector('[data-tune-chip]');
        this.panel = root.querySelector('[data-tune-panel]');
        this.opener = this.moreButton;
        this.inPlayer = (event) => event.target instanceof Node && this.root.contains(event.target);
        this.onWheel = (event) => { if (!this.inPlayer(event))
            this.userScrolled(); };
        const points = (event) => [...event.touches].map((t) => ({ x: t.clientX, y: t.clientY }));
        this.onTouchStart = (event) => this.follow.touchStart(points(event), this.inPlayer(event));
        this.onTouchMove = (event) => { if (this.follow.touchMove(points(event)))
            this.updateFollowButton(); };
        this.onTouchEnd = (event) => this.follow.touchEnd(event.touches.length);
        this.onKey = (event) => {
            if (this.inPlayer(event))
                return;
            const target = event.target instanceof Element ? event.target : null;
            if (isScrollKey(event.key, !!target?.closest(CONTROL)))
                this.userScrolled();
        };
        this.onScroll = () => { if (this.follow.scrolled(window.scrollY))
            this.updateFollowButton(); };
        listen(this.soundSelect, 'change', () => { if (this.soundSelect)
            this.onSoundChanged(this.soundSelect.value); });
        listen(this.pitchPreset, 'change', () => { if (this.pitchPreset)
            this.onPitchPresetChanged(this.pitchPreset.value); });
        listen(this.pitchInput, 'input', () => {
            const hz = this.pitchInput?.valueAsNumber ?? NaN;
            if (Number.isSafeInteger(hz) && hz >= PITCH_MIN && hz <= PITCH_MAX)
                this.setPitchHz(hz);
        });
        listen(this.pitchInput, 'blur', () => { if (this.pitchInput)
            this.pitchInput.value = String(this.pitchHz); });
        this.applyLeadSettings(loadLeadIn(safeStorage()));
        const saveLead = () => saveLeadIn(safeStorage(), this.leadSettings());
        for (const control of [this.leadWait, this.leadBars, this.leadClicks])
            listen(control, 'change', saveLead);
        listen(this.followButton, 'click', () => this.followAgain());
        listen(this.moreButton, 'click', () => this.togglePanel(undefined, this.moreButton));
        listen(this.chip, 'click', () => this.togglePanel(undefined, this.chip));
        listen(document, 'keydown', (event) => {
            if (event.key === 'Escape' && this.isPanelOpen()) {
                this.togglePanel(false);
                this.opener?.focus();
            }
        });
        listen(document, 'click', (event) => {
            if (!this.isPanelOpen() || !(event.target instanceof Element))
                return;
            const target = event.target;
            if (target.closest('[data-tune-close]')) {
                this.togglePanel(false);
                this.opener?.focus();
                return;
            }
            if (this.panel?.contains(target) || this.moreButton?.contains(target) || this.chip?.contains(target))
                return;
            this.togglePanel(false);
            if (!target.closest(CONTROL))
                this.opener?.focus();
        });
        listen(this.button, 'click', () => {
            if (this.pendingStart || this.run?.leading)
                this.stop('Stopped');
            else if (this.run)
                this.pause();
            else if (this.paused)
                this.resume();
            else
                this.start();
        });
        listen(this.stopButton, 'click', () => this.stop('Stopped'));
        listen(this.tempo, 'input', () => {
            this.bpmInput.value = this.tempo.value;
            this.setBpm(this.tempo.valueAsNumber);
        });
        listen(this.bpmInput, 'input', () => {
            const bpm = this.bpmInput.valueAsNumber;
            if (Number.isSafeInteger(bpm) && bpm > 0)
                this.setBpm(bpm);
        });
        listen(this.bpmInput, 'blur', () => { this.bpmInput.value = String(this.bpm); });
        listen(this.drones, 'change', () => this.applyDrones());
        listen(this.loopFrom, 'change', () => this.loopChanged());
        listen(this.loopTo, 'change', () => this.loopChanged());
        document.addEventListener('kt:audio-start', (event) => {
            if (this.gone())
                this.dispose();
            else if (event.detail?.source !== this.id && (this.pendingStart || this.run)) {
                this.stop('Stopped');
            }
        }, { signal: this.listeners.signal });
        const keepBox = root.querySelector('[data-keep-awake-input]');
        const keepLabel = root.querySelector('[data-keep-awake]');
        bindKeepAwake(keepBox, keepLabel);
        this.unbindFullscreen = bindFullscreenButton(root.querySelector('[data-tune-fullscreen]'));
        activePlayers.add(this);
        this.applyConfig(config, true);
        this.bindSheetInteraction();
        this.scheduleSamplePrefetch();
    }
    applyConfig(config, initial = false) {
        const slugChanged = this.slug !== config.slug;
        const partChanged = this.partId !== config.partId;
        const alongChanged = this.alongIds.length !== config.alongIds.length ||
            this.alongIds.some((id, idx) => id !== config.alongIds[idx]);
        const sourcesChanged = slugChanged || partChanged ||
            JSON.stringify(this.sources.map((s) => [s.id, s.score, s.timelineUrl])) !==
                JSON.stringify(config.sources.map((s) => [s.id, s.score, s.timelineUrl]));
        if (!initial && (sourcesChanged || alongChanged) && (this.pendingStart || this.run || this.paused || this.cue)) {
            this.stop('Stopped');
        }
        this.slug = config.slug;
        this.partId = config.partId;
        this.partOrder = config.partOrder;
        this.sources = config.sources;
        this.playAlong = config.playAlong;
        this.alongIds = [...config.alongIds];
        const nextPacks = resolveSoundPacks(config.soundPacks, resolveUrl);
        if (initial || JSON.stringify(nextPacks) !== JSON.stringify(this.soundPacks)) {
            this.soundPacks = nextPacks;
            if (initial) {
                const packIds = this.soundPacks.map((p) => p.id);
                const defaultPackId = packIds.includes(DEFAULT_SOUND_PACK_ID) ? DEFAULT_SOUND_PACK_ID : packIds[0];
                const savedSound = loadSoundSettings(safeStorage(), packIds, defaultPackId);
                this.selectedSound = savedSound.sound;
                this.pitchHz = savedSound.pitchHz ?? DEFAULT_PITCH_HZ;
            }
            this.applySoundSettings();
        }
        if (slugChanged || initial) {
            this.baseBpm = this.sources[0]?.tempo ?? 80;
            this.bpm = this.baseBpm;
            this.bpmInput.value = this.tempo.value = String(this.bpm);
            this.updateChip();
            this.restorePlayAlong();
        }
        else {
            this.refreshPlayAlong();
        }
        if (sourcesChanged || initial) {
            this.timelines = null;
            this.loading = null;
            this.alongTimelines.clear();
            this.paused = null;
            this.cue = null;
            this.glide = null;
            this.clearMeasureHover();
            this.setButton('play');
            this.updateStopButton();
            this.setStatus('Ready');
            this.load().then(() => { if (!this.gone())
                this.setupLoop(); }).catch(() => { });
        }
        this.refreshSheetSeekable();
    }
    leadSettings() {
        return {
            v: 1,
            wait: Number(this.leadWait?.value ?? 0),
            bars: Number(this.leadBars?.value ?? 0),
            clicks: this.leadClicks ? this.leadClicks.checked : true,
        };
    }
    applyLeadSettings(settings) {
        if (this.leadWait)
            this.leadWait.value = String(settings.wait);
        if (this.leadBars)
            this.leadBars.value = String(settings.bars);
        if (this.leadClicks)
            this.leadClicks.checked = settings.clicks;
    }
    pulse(accent) {
        this.button.dataset.accent = accent ? 'true' : 'false';
        this.button.classList.add('kt-beat');
        window.clearTimeout(this.beatTimer);
        this.beatTimer = window.setTimeout(() => this.button.classList.remove('kt-beat'), BEAT_FLASH_MS);
    }
    endLeadIn() {
        window.clearTimeout(this.beatTimer);
        this.button.classList.remove('kt-beat');
        this.root.removeAttribute('data-leading');
    }
    setBpm(bpm) {
        this.tempo.value = String(bpm);
        if (this.bpm === bpm)
            return;
        const oldBpm = this.bpm;
        this.bpm = bpm;
        this.updateChip();
        if (this.run) {
            this.stop('Stopped. Press play to hear the new tempo');
        }
        else if (this.paused) {
            this.paused.offsetSeconds *= oldBpm / bpm;
            this.paused.bpm = bpm;
        }
        else if (this.cue) {
            this.cue.offsetSeconds *= oldBpm / bpm;
            this.cue.bpm = bpm;
        }
    }
    activePack() {
        return this.soundPacks.find((p) => p.id === this.selectedSound) ?? this.soundPacks[0];
    }
    applySoundSettings() {
        const pack = this.activePack();
        if (!pack)
            return;
        this.selectedSound = pack.id;
        if (this.soundSelect)
            this.soundSelect.value = pack.id;
        const preset = presetForPitch(this.pitchHz);
        if (this.pitchPreset)
            this.pitchPreset.value = preset;
        if (this.pitchCustomField)
            this.pitchCustomField.hidden = preset !== 'custom';
        if (this.pitchInput)
            this.pitchInput.value = String(this.pitchHz);
        if (this.soundCredit)
            this.soundCredit.innerHTML = pack.creditHtml;
        this.sampleBuffers = pack.kind === 'samples' ? (this.packBuffers.get(pack.id)?.chanter ?? null) : null;
    }
    persistSoundSettings() {
        const packIds = this.soundPacks.map((p) => p.id);
        const defaultPackId = packIds.includes(DEFAULT_SOUND_PACK_ID) ? DEFAULT_SOUND_PACK_ID : packIds[0];
        saveSoundSettings(safeStorage(), { sound: this.selectedSound, pitchHz: this.pitchHz }, packIds, defaultPackId);
    }
    onSoundChanged(soundId) {
        if (!this.soundPacks.some((p) => p.id === soundId) || this.selectedSound === soundId)
            return;
        this.selectedSound = soundId;
        this.applySoundSettings();
        this.persistSoundSettings();
        const pack = this.activePack();
        if (pack?.kind === 'samples' && !this.packBuffers.has(pack.id))
            this.scheduleSamplePrefetch();
        if (this.pendingStart || this.run)
            this.stop('Stopped. Press play to hear the new sound');
    }
    onPitchPresetChanged(value) {
        if (value === 'custom') {
            if (this.pitchCustomField)
                this.pitchCustomField.hidden = false;
            if (this.pitchInput) {
                this.pitchInput.value = String(this.pitchHz);
                this.pitchInput.focus();
            }
            return;
        }
        if (this.pitchCustomField)
            this.pitchCustomField.hidden = true;
        const hz = Number(value);
        if (Number.isSafeInteger(hz) && hz >= PITCH_MIN && hz <= PITCH_MAX) {
            if (this.pitchInput)
                this.pitchInput.value = String(hz);
            this.setPitchHz(hz);
        }
    }
    setPitchHz(hz) {
        if (this.pitchHz === hz)
            return;
        this.pitchHz = hz;
        this.persistSoundSettings();
        if (this.pendingStart || this.run)
            this.stop('Stopped. Press play to hear the new pitch');
    }
    scheduleSamplePrefetch() {
        const pack = this.activePack();
        if (!pack || pack.kind !== 'samples')
            return;
        const prefetch = () => {
            this.cancelSamplePrefetch = null;
            const current = this.activePack();
            if (this.gone() || !current || current.kind !== 'samples' || this.packBuffers.has(current.id) || this.packLoading.has(current.id))
                return;
            try {
                const AudioCtx = window.AudioContext || window.webkitAudioContext;
                this.ctx ||= new AudioCtx();
                this.loadPack(this.ctx, current);
            }
            catch {
                this.packLoading.delete(current.id);
            }
        };
        if (typeof window.requestIdleCallback === 'function') {
            const id = window.requestIdleCallback(prefetch, { timeout: 1500 });
            this.cancelSamplePrefetch = () => window.cancelIdleCallback(id);
        }
        else {
            const id = window.setTimeout(prefetch, 500);
            this.cancelSamplePrefetch = () => window.clearTimeout(id);
        }
    }
    loadPack(ctx, pack = this.activePack()) {
        if (!pack || pack.kind !== 'samples')
            return Promise.resolve(null);
        const cached = this.packBuffers.get(pack.id);
        if (cached)
            return Promise.resolve(cached);
        let pending = this.packLoading.get(pack.id);
        if (!pending) {
            pending = loadSoundPackOrNull(ctx, pack, fetch).then((loaded) => {
                if (this.ctx === ctx && loaded) {
                    this.packBuffers.set(pack.id, loaded);
                    if (this.selectedSound === pack.id)
                        this.sampleBuffers = loaded.chanter;
                }
                this.packLoading.delete(pack.id);
                return loaded;
            });
            this.packLoading.set(pack.id, pending);
        }
        return pending;
    }
    loadSamples(ctx) {
        return this.loadPack(ctx).then((loaded) => loaded?.chanter ?? null);
    }
    unlockAudio() {
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            this.ctx ||= new AudioCtx();
        }
        catch { /* start() retries */ }
        this.audioUnlock.tap(this.ctx);
    }
    gone() {
        return this.listeners.signal.aborted || !this.root.isConnected || !this.root.hasAttribute('data-tune-player');
    }
    dispose() {
        this.listeners.abort();
        this.unbindFullscreen();
        unbindKeepAwake();
        this.clearSheetSeekable();
        this.clearMeasureHover();
        activePlayers.delete(this);
        instances.delete(this.root);
        this.stop();
        this.closeContext();
    }
    closeContext() {
        const ctx = this.ctx;
        this.ctx = null;
        if (ctx && ctx.state !== 'closed')
            ctx.close().catch(() => { });
    }
    setStatus(text) {
        if (this.status)
            this.status.textContent = text;
    }
    isPanelOpen() {
        return this.panel?.dataset.open === 'true';
    }
    togglePanel(open = !this.isPanelOpen(), opener = null) {
        if (!this.panel)
            return;
        if (opener)
            this.opener = opener;
        this.panel.dataset.open = open ? 'true' : 'false';
        for (const btn of [this.moreButton, this.chip]) {
            btn?.setAttribute('aria-expanded', String(open && btn === this.opener));
        }
    }
    updateChip() {
        if (!this.chip)
            return;
        this.chip.textContent = `${this.bpm} BPM`;
        this.chip.setAttribute('aria-label', `Tempo ${this.bpm} BPM. Open player settings`);
    }
    updateFollowButton() {
        const view = followView(this.follow.on, !!this.run);
        if (this.followButton) {
            this.followButton.hidden = view.hidden;
            this.followButton.setAttribute('aria-label', view.label);
            this.followButton.setAttribute('title', view.label);
            this.followButton.removeAttribute('aria-pressed');
            this.followButton.classList.toggle('m-btn--primary', view.primary);
            this.followButton.classList.toggle('m-btn--secondary', !view.primary);
        }
        if (this.run && !this.run.leading)
            this.setStatus(view.status);
    }
    listenForUser(on) {
        const method = on ? 'addEventListener' : 'removeEventListener';
        const passive = { passive: true, capture: true };
        window[method]('touchstart', this.onTouchStart, passive);
        window[method]('touchmove', this.onTouchMove, passive);
        window[method]('touchend', this.onTouchEnd, passive);
        window[method]('touchcancel', this.onTouchEnd, passive);
        window[method]('wheel', this.onWheel, passive);
        window[method]('keydown', this.onKey, true);
        window[method]('scroll', this.onScroll, { passive: true });
    }
    userScrolled() {
        if (this.run && this.follow.userInput())
            this.updateFollowButton();
    }
    followAgain() {
        this.follow.enable();
        this.updateFollowButton();
        const note = this.highlighted.find(({ el }) => el.getClientRects().length > 0)?.el;
        if (note)
            this.keepInView(note.closest('g.system') || note);
    }
    setButton(mode) {
        const resolved = mode === true ? 'pause' : mode === false ? 'play' : mode;
        const label = resolved === 'pause' ? 'Pause' : resolved === 'resume' ? 'Resume' : 'Play';
        this.button.setAttribute('aria-label', label);
        const path = this.button.querySelector('path');
        if (path)
            path.setAttribute('d', resolved === 'pause' ? PAUSE_PATH : PLAY_PATH);
    }
    updateStopButton() {
        if (!this.stopButton)
            return;
        const active = !!(this.pendingStart || this.run || this.paused || this.cue);
        this.stopButton.hidden = !active;
        const label = !this.run && !this.paused && !!this.cue ? 'Reset to start' : 'Stop';
        this.stopButton.setAttribute('aria-label', label);
        this.stopButton.setAttribute('title', label);
    }
    restorePlayAlong() {
        const stored = this.slug ? loadPlayAlong(safeStorage(), this.slug) : { part: null, volumes: {} };
        this.volumes = { ...stored.volumes };
        this.refreshPlayAlong(stored);
    }
    savePlayAlongSettings() {
        if (this.slug) {
            savePlayAlong(safeStorage(), this.slug, {
                part: this.alongIds.length === 1 ? this.alongIds[0] : null,
                volumes: this.volumes,
            });
        }
    }
    refreshPlayAlong(stored = this.slug ? loadPlayAlong(safeStorage(), this.slug) : { part: null, volumes: {} }) {
        const inputs = [...this.root.querySelectorAll('[data-tune-volume]')];
        if (this.volumeBox)
            this.volumeBox.hidden = this.alongIds.length === 0;
        const selected = new Set([this.partId, ...this.alongIds]);
        const byId = new Map();
        for (const input of inputs) {
            const id = Number(input.dataset.tuneVolume);
            byId.set(id, input);
            const val = this.volumes[id] ?? volumeOf(stored, id);
            this.volumes[id] = val;
            input.value = String(val);
            const field = input.closest('[data-tune-volume-field]');
            if (field)
                field.hidden = !selected.has(id);
            input.oninput = () => {
                this.volumes[id] = Number(input.value);
                const voice = [this.partId, ...this.alongIds].indexOf(id);
                if (voice >= 0)
                    this.setVoiceGain(voice, gainOf(this.volumes[id]));
                this.savePlayAlongSettings();
            };
        }
        const level = (id) => gainOf(Number(byId.get(id)?.value ?? this.volumes[id] ?? 100));
        this.voiceGains = [this.partId, ...this.alongIds].map(level);
    }
    setVoiceGain(voice, level) {
        const value = Math.min(1, Math.max(0, Number(level)));
        this.voiceGains[voice] = value;
        const node = this.run?.voiceNodes?.[voice];
        if (node && this.ctx) {
            const now = this.ctx.currentTime;
            node.gain.cancelScheduledValues(now);
            if (value === 0)
                node.gain.setValueAtTime(0, now);
            else
                node.gain.setTargetAtTime(value, now, 0.02);
        }
    }
    async resolveSourceTimeline(s) {
        if (s.timelineData) {
            return {
                sourceId: s.id,
                tempo: s.tempo,
                meter: s.meter,
                partOrder: s.partOrder,
                score: s.score,
                timeline: s.timelineData,
            };
        }
        const response = await fetch(resolveUrl(s.timelineUrl));
        if (!response.ok)
            throw new Error(`timeline ${response.status}`);
        return {
            sourceId: s.id,
            tempo: s.tempo,
            meter: s.meter,
            partOrder: s.partOrder,
            score: s.score,
            timeline: await response.json(),
        };
    }
    async loadAlong(partId) {
        if (!this.alongTimelines.has(partId)) {
            const part = this.playAlong.find((p) => p.id === partId);
            if (!part)
                throw new Error(`part ${partId} not found`);
            const list = await Promise.all(part.sources.map((s) => this.resolveSourceTimeline(s)));
            this.alongTimelines.set(partId, list);
        }
        return this.alongTimelines.get(partId);
    }
    async load() {
        if (this.timelines)
            return this.timelines;
        if (!this.loading) {
            this.loading = Promise.all(this.sources.map((s) => this.resolveSourceTimeline(s)))
                .then((list) => { this.timelines = list; return list; })
                .catch((error) => { this.loading = null; throw error; });
        }
        return this.loading;
    }
    setupLoop() {
        if (!this.loopFrom || !this.loopTo || !this.loopBox)
            return;
        if (this.timelines?.length !== 1 || !hasBars(this.timelines[0].timeline)) {
            this.loopBox.hidden = true;
            return;
        }
        const bars = barsOf(this.timelines[0].timeline);
        this.loopFrom.replaceChildren(new Option('Off', ''), ...bars.map((b) => new Option(String(b), String(b))));
        this.loopTo.replaceChildren(...bars.map((b) => new Option(String(b), String(b))));
        this.loopTo.disabled = true;
        this.loopBox.hidden = false;
    }
    loopChanged() {
        if (!this.loopFrom || !this.loopTo)
            return;
        const on = this.loopFrom.value !== '';
        this.loopTo.disabled = !on;
        if (on && Number(this.loopTo.value) < Number(this.loopFrom.value))
            this.loopTo.value = this.loopFrom.value;
        if (on && !this.loopTo.value)
            this.loopTo.value = this.loopFrom.value;
        if (this.run || this.paused || this.cue)
            this.stop('Stopped. Press play to hear the loop');
    }
    currentLoop() {
        if (!this.loopBox || this.loopBox.hidden || !this.loopFrom || this.loopFrom.value === '')
            return null;
        return {
            fromBar: Number(this.loopFrom.value),
            toBar: Number(this.loopTo?.value || this.loopFrom.value),
            repeat: LOOP_REPEATS,
        };
    }
    applyDrones() {
        if (!this.run || !this.ctx)
            return;
        const now = this.ctx.currentTime;
        this.run.droneGain.gain.cancelScheduledValues(now);
        this.run.droneGain.gain.setTargetAtTime(this.drones.checked ? 1 : 0, now, 0.05);
    }
    async start() {
        const offset = this.cue?.offsetSeconds ?? 0;
        await this.startFrom(offset, { skipLeadIn: false, allowPickup: true });
    }
    async resume() {
        if (!this.paused)
            return;
        const target = this.paused;
        await this.startFrom(target.offsetSeconds, { skipLeadIn: true, allowPickup: false });
    }
    async startFrom(startOffset, options) {
        const request = Symbol();
        this.pendingStart = request;
        const isCurrent = () => this.pendingStart === request && !this.gone();
        this.setButton('pause');
        this.updateStopButton();
        this.setStatus('Loading');
        this.unlockAudio();
        let voices;
        try {
            const sources = await this.load();
            if (!isCurrent())
                return;
            const along = await Promise.all(this.alongIds.map((id) => this.loadAlong(id)));
            if (!isCurrent())
                return;
            voices = [{ sources, partOrder: this.partOrder }, ...along.map((voice) => ({ sources: voice }))];
        }
        catch {
            if (isCurrent())
                this.stop('Could not load the tune. Try again');
            return;
        }
        if (!isCurrent())
            return;
        try {
            const ctx = this.ctx;
            const running = ctx && await ensureRunning(ctx);
            if (!isCurrent())
                return;
            if (!running || !ctx) {
                this.stop('Could not start the sound. Press play again');
                return;
            }
            const pack = this.activePack();
            if (pack?.kind === 'samples' && !this.packBuffers.has(pack.id) && !this.sampleBuffers) {
                await samplesWithin(this.loadPack(ctx, pack), SAMPLE_WAIT_MS);
            }
            if (!isCurrent())
                return;
            const schedule = buildVoiceSchedule(voices, {
                tempoPercent: 100 * this.bpm / this.baseBpm,
                lowAHz: this.pitchHz,
                loop: this.currentLoop(),
                leadIn: options.skipLeadIn ? { wait: 0, bars: 0, clicks: false } : this.leadSettings(),
            });
            this.paused = null;
            this.cue = null;
            this.playSchedule(ctx, schedule, startOffset, { allowPickup: options.allowPickup, reuseSession: false });
            this.pendingStart = null;
            this.updateStopButton();
        }
        catch (error) {
            if (error instanceof VoiceMismatchError) {
                this.stop('These parts do not line up, so they cannot play together');
            }
            else {
                this.stop('Could not start the sound. Press play again');
                this.closeContext();
            }
        }
    }
    playSchedule(ctx, schedule, startOffset = 0, options = {}) {
        const allowPickup = options.allowPickup !== false;
        const reuseSession = options.reuseSession === true;
        const lead = schedule.lead;
        const clampedOffset = Math.min(schedule.duration, Math.max(0, startOffset));
        const pickup = pickupForOffset(schedule.events, clampedOffset, allowPickup);
        // Gracenotes come before their beat: the first note's gracenotes must not start before the audio clock does.
        const playStart = ctx.currentTime + LEAD_IN + Math.max(0, pickup - lead.total);
        const musicStart = playStart + lead.total;
        const t0 = musicStart - clampedOffset;
        const end = t0 + schedule.duration;
        const out = ctx.createGain();
        out.gain.setValueAtTime(0.0001, ctx.currentTime);
        out.gain.exponentialRampToValueAtTime(0.9, playStart + 0.08);
        out.gain.setValueAtTime(0.9, Math.max(playStart + 0.08, end));
        out.gain.exponentialRampToValueAtTime(0.0001, end + 0.25);
        out.connect(ctx.destination);
        const pack = this.activePack();
        const loadedPack = pack?.kind === 'samples' ? (this.packBuffers.get(pack.id) ?? null) : null;
        const chanterSamples = loadedPack?.chanter ?? (pack?.kind === 'samples' ? this.sampleBuffers : null);
        let synthFilter = null;
        const getSynthTarget = () => {
            if (!synthFilter) {
                synthFilter = ctx.createBiquadFilter();
                synthFilter.type = 'lowpass';
                synthFilter.frequency.value = 3200;
                synthFilter.Q.value = 0.7;
                synthFilter.connect(out);
            }
            return synthFilter;
        };
        const sampleVoices = [];
        const oscillators = [];
        const voiceNodes = [];
        for (let v = 0; v < schedule.voices; v++) {
            const voiceGain = ctx.createGain();
            voiceGain.gain.value = this.voiceGains[v] ?? 1;
            voiceNodes.push(voiceGain);
            const own = { events: schedule.events.filter((e) => e.voice === v), duration: schedule.duration };
            const before = sampleVoices.length;
            if (chanterSamples) {
                voiceGain.connect(out);
                const steps = sliceSampleSteps(sampleNotesForSchedule(own), clampedOffset, pickup);
                for (let i = 0; i < steps.length; i++) {
                    const step = steps[i];
                    const selected = (step.note ? sampleForNote(chanterSamples, step.note, step.hz) : null)
                        ?? sampleForFrequency(step.hz, chanterSamples);
                    const sample = selected && chanterSamples[selected.note];
                    if (!sample || !selected)
                        continue;
                    const at = t0 + step.at;
                    const hasNext = i + 1 < steps.length;
                    const crossfade = hasNext ? Math.min(0.006, step.duration * 0.25) : 0;
                    const until = at + step.duration + crossfade;
                    const voice = ctx.createBufferSource();
                    voice.buffer = sample.buffer;
                    voice.playbackRate.setValueAtTime(selected.rate, at);
                    if (selected.loopEnd > selected.loopStart) {
                        voice.loop = true;
                        voice.loopStart = selected.loopStart;
                        voice.loopEnd = selected.loopEnd;
                    }
                    const gain = ctx.createGain();
                    const endAt = Math.min(end + 0.01, Math.max(at + 0.012, until));
                    const fadeIn = Math.min(0.006, (endAt - at) * 0.4);
                    const fadeOut = Math.min(0.008, (endAt - at) * 0.4);
                    const level = 0.24 * sample.gain;
                    gain.gain.setValueAtTime(0.0001, at);
                    gain.gain.linearRampToValueAtTime(level, at + fadeIn);
                    gain.gain.setValueAtTime(level, Math.max(at + fadeIn, endAt - fadeOut));
                    gain.gain.linearRampToValueAtTime(0.0001, endAt);
                    voice.connect(gain).connect(voiceGain);
                    voice.start(at, selected.startOffset ?? 0);
                    voice.stop(endAt + 0.002);
                    sampleVoices.push(voice);
                }
            }
            if (sampleVoices.length === before) {
                voiceGain.connect(getSynthTarget());
                const chanter = ctx.createOscillator();
                chanter.type = 'sawtooth';
                const chanterGain = ctx.createGain();
                chanterGain.gain.value = 0.22;
                chanter.connect(chanterGain).connect(voiceGain);
                const startHz = initialPitchAtOffset(own.events, clampedOffset, this.pitchHz || LOW_A_HZ, pickup);
                chanter.frequency.setValueAtTime(startHz, ctx.currentTime);
                const cut = clampedOffset - pickup;
                for (const e of own.events) {
                    for (const step of e.steps) {
                        if (step.at >= cut - 1e-6)
                            chanter.frequency.setValueAtTime(step.hz, t0 + step.at);
                    }
                }
                oscillators.push(chanter);
            }
        }
        const droneGain = ctx.createGain();
        droneGain.gain.value = this.drones.checked ? 1 : 0;
        droneGain.connect(out);
        const activeLowA = this.pitchHz || LOW_A_HZ;
        if (loadedPack?.drones?.length) {
            for (const drone of loadedPack.drones) {
                const voice = ctx.createBufferSource();
                voice.buffer = drone.buffer;
                voice.playbackRate.value = activeLowA / drone.nativeHz;
                if (drone.loopEnd > drone.loopStart) {
                    voice.loop = true;
                    voice.loopStart = drone.loopStart;
                    voice.loopEnd = drone.loopEnd;
                }
                const g = ctx.createGain();
                g.gain.value = 0.20 * drone.gain;
                voice.connect(g).connect(droneGain);
                voice.start(ctx.currentTime, drone.startOffset ?? 0);
                voice.stop(end + 0.35);
                sampleVoices.push(voice);
            }
        }
        else {
            for (const [hz, level] of [[activeLowA / 2, 0.07], [activeLowA / 2 * 1.002, 0.06], [activeLowA / 4, 0.08]]) {
                const o = ctx.createOscillator();
                o.type = 'sawtooth';
                o.frequency.value = hz;
                const g = ctx.createGain();
                g.gain.value = level;
                const lp = ctx.createBiquadFilter();
                lp.type = 'lowpass';
                lp.frequency.value = 1400;
                o.connect(lp).connect(g).connect(droneGain);
                oscillators.push(o);
            }
        }
        oscillators.forEach((o) => { o.start(ctx.currentTime); o.stop(end + 0.35); });
        const clickBus = ctx.createGain();
        clickBus.connect(ctx.destination);
        const clickVoices = [];
        for (const click of lead.clicks) {
            const at = musicStart + click.time;
            const blip = ctx.createOscillator();
            blip.type = 'square';
            blip.frequency.value = click.accent ? CLICK_HZ.accent : CLICK_HZ.beat;
            const g = ctx.createGain();
            const level = click.accent ? 0.22 : 0.14;
            g.gain.setValueAtTime(0.0001, at);
            g.gain.linearRampToValueAtTime(level, at + 0.003);
            g.gain.exponentialRampToValueAtTime(0.0001, at + 0.05);
            blip.connect(g).connect(clickBus);
            blip.start(at);
            blip.stop(at + 0.06);
            clickVoices.push(blip);
        }
        const initial = clampedOffset > 0 ? eventsAtOffset(schedule, clampedOffset) : { index: -1, activeEvents: Array(schedule.voices).fill(null) };
        this.run = {
            schedule,
            shown: schedule.events,
            activeEvents: initial.activeEvents,
            t0,
            musicStart,
            startOffset: clampedOffset,
            end,
            playStart,
            index: initial.index,
            oscillators,
            sampleVoices,
            voiceNodes,
            droneGain,
            out,
            clickBus,
            clickVoices,
            raf: 0,
            leading: lead.total > 0,
            countdown: null,
        };
        if (lead.total > 0) {
            this.root.setAttribute('data-leading', '');
            this.run.countdown = new LeadInCountdown(lead, {
                onStatus: (text) => this.setStatus(text),
                onBeat: (beat) => this.pulse(beat.accent),
                onDone: () => { if (this.run)
                    this.run.leading = false; this.endLeadIn(); this.updateFollowButton(); },
            });
        }
        this.follow.start();
        this.listenForUser(true);
        this.setButton('pause');
        this.updateStopButton();
        this.updateFollowButton();
        this.setStatus('Playing');
        if (clampedOffset > 0) {
            this.highlight(this.run.activeEvents.filter((e) => e !== null), schedule, clampedOffset, false);
        }
        this.run.countdown?.update(0);
        if (!reuseSession)
            document.dispatchEvent(new CustomEvent('kt:audio-start', { detail: { source: this.id, slug: this.slug } }));
        this.tick();
    }
    tick() {
        const run = this.run;
        if (!run || !this.ctx)
            return;
        if (this.gone()) {
            this.dispose();
            return;
        }
        const now = this.ctx.currentTime;
        run.countdown?.update(Math.max(0, now - run.playStart));
        if (now > run.end + 0.1) {
            this.stop('Finished');
            return;
        }
        if (now >= run.musicStart) {
            const events = run.shown;
            let k = run.index;
            let changed = false;
            while (k + 1 < events.length && run.t0 + events[k + 1].time <= now) {
                k++;
                run.activeEvents[events[k].voice] = events[k];
                changed = true;
            }
            if (changed) {
                run.index = k;
                this.highlight(run.activeEvents.filter((e) => e !== null), run.schedule, now - run.t0, false);
            }
            if (this.glide) {
                const x = interpolatePlayheadX(now - run.t0, this.glide.startTime, this.glide.endTime, this.glide.startX, this.glide.endX);
                this.glide.lineEl.setAttribute('x', String(x - PLAYHEAD_LINE_WIDTH / 2));
            }
        }
        run.raf = requestAnimationFrame(() => this.tick());
    }
    highlight(events, schedule, elapsedSeconds = 0, paused = false) {
        this.clearHighlight();
        let visible = null;
        for (const event of events) {
            const partClass = `kt-part-${((event.partOrder ?? event.voice) % 4) + 1}`;
            for (const id of event.elementIds) {
                const el = document.getElementById(id);
                if (!el)
                    continue;
                el.classList.add(PLAYING_CLASS, partClass);
                this.highlighted.push({ el: el, partClass, voice: event.voice });
                if (!visible && el.getClientRects().length > 0)
                    visible = el.closest('g.system') || el;
            }
        }
        this.drawPlayheads(schedule ?? this.run?.schedule ?? this.paused?.schedule ?? this.cue?.schedule ?? null, elapsedSeconds, paused);
        if (visible && this.follow.on)
            this.keepInView(visible);
    }
    drawPlayheads(schedule = null, elapsedSeconds = 0, paused = false) {
        const staves = new Map();
        for (const item of this.highlighted) {
            const staff = item.el.closest('g.staff');
            if (!staff || staff.getClientRects().length === 0)
                continue;
            if (!staves.has(staff))
                staves.set(staff, []);
            staves.get(staff).push(item);
        }
        for (const [staff, notes] of staves) {
            try {
                const staffBox = staff.getBBox();
                const toStaff = staff.getCTM()?.inverse();
                const boxes = notes.map(({ el }) => {
                    const box = el.getBBox();
                    const ctm = el.getCTM();
                    return toStaff && ctm ? transformBox(box, toStaff.multiply(ctm)) : box;
                });
                const left = Math.min(...boxes.map((b) => b.x));
                const right = Math.max(...boxes.map((b) => b.x + b.width));
                const rect = playheadRect({ x: left, y: staffBox.y, width: right - left, height: staffBox.height }, staffBox);
                const band = document.createElementNS(SVG_NS, 'rect');
                band.setAttribute('class', `${PLAYHEAD_CLASS} ${notes[0].partClass ?? 'kt-part-1'}`);
                band.setAttribute('x', String(rect.x));
                band.setAttribute('y', String(rect.y));
                band.setAttribute('width', String(rect.width));
                band.setAttribute('height', String(rect.height));
                staff.insertBefore(band, staff.firstChild);
            }
            catch { /* hidden staff */ }
        }
        const primary = this.highlighted.find(({ el }) => el.getClientRects().length > 0);
        const measure = primary?.el.closest('g.measure');
        if (!measure)
            return;
        try {
            const toMeasure = measure.getCTM()?.inverse();
            if (!toMeasure)
                return;
            const measureStaves = [...measure.querySelectorAll('g.staff')].filter((s) => s.getClientRects().length > 0);
            if (measureStaves.length === 0)
                return;
            let topY = Infinity;
            let bottomY = -Infinity;
            for (const s of measureStaves) {
                const sCtm = s.getCTM();
                if (!sCtm)
                    continue;
                const box = transformBox(s.getBBox(), toMeasure.multiply(sCtm));
                topY = Math.min(topY, box.y);
                bottomY = Math.max(bottomY, box.y + box.height);
            }
            if (!Number.isFinite(topY) || !(bottomY > topY))
                return;
            let lineX = null;
            let glideSeg = null;
            if (schedule) {
                const measureNoteIds = new Set([...measure.querySelectorAll('g.note[id]')].map((n) => n.id));
                const measureVoices = new Set();
                for (const item of this.highlighted) {
                    if (measure.contains(item.el))
                        measureVoices.add(item.voice);
                }
                if (measureVoices.size === 0 && primary)
                    measureVoices.add(primary.voice);
                const voiceEvents = schedule.events.filter((e) => measureVoices.has(e.voice));
                let pivot = -1;
                let bestDiff = Infinity;
                for (let i = 0; i < voiceEvents.length; i++) {
                    const ev = voiceEvents[i];
                    if (!ev.elementIds.some((id) => measureNoteIds.has(id)))
                        continue;
                    const diff = ev.time <= elapsedSeconds + 1e-4 ? elapsedSeconds - ev.time : Math.abs(ev.time - elapsedSeconds) + 1e6;
                    if (diff < bestDiff) {
                        bestDiff = diff;
                        pivot = i;
                    }
                }
                if (pivot >= 0) {
                    let firstIdx = pivot;
                    while (firstIdx > 0 && voiceEvents[firstIdx - 1].elementIds.some((id) => measureNoteIds.has(id)))
                        firstIdx--;
                    let lastIdx = pivot;
                    while (lastIdx + 1 < voiceEvents.length && voiceEvents[lastIdx + 1].elementIds.some((id) => measureNoteIds.has(id)))
                        lastIdx++;
                    const passEvents = voiceEvents.slice(firstIdx, lastIdx + 1);
                    const nextMeasureTime = voiceEvents[lastIdx + 1]?.time ?? schedule.duration;
                    const anchors = [];
                    for (const ev of passEvents) {
                        const el = ev.elementIds
                            .map((id) => document.getElementById(id))
                            .find((node) => !!node && measure.contains(node) && node.getClientRects().length > 0);
                        if (!el)
                            continue;
                        const head = (el.querySelector('.notehead') ?? el);
                        const headCtm = head.getCTM();
                        if (!headCtm)
                            continue;
                        const headBox = transformBox(head.getBBox(), toMeasure.multiply(headCtm));
                        anchors.push({ time: ev.time, x: headBox.x + headBox.width / 2 });
                    }
                    const barLine = [...measure.children].reverse().find((c) => c.classList.contains('barLine'));
                    let measureRightX = measure.getBBox().x + measure.getBBox().width;
                    if (barLine) {
                        const bCtm = barLine.getCTM();
                        if (bCtm)
                            measureRightX = transformBox(barLine.getBBox(), toMeasure.multiply(bCtm)).x;
                    }
                    glideSeg = buildMeasureGlideSegment(anchors, elapsedSeconds, measureRightX, nextMeasureTime);
                    if (glideSeg) {
                        lineX = interpolatePlayheadX(elapsedSeconds, glideSeg.startTime, glideSeg.endTime, glideSeg.startX, glideSeg.endX);
                    }
                }
            }
            if (lineX === null && primary) {
                const head = (primary.el.querySelector('.notehead') ?? primary.el);
                const headCtm = head.getCTM();
                if (headCtm) {
                    const headBox = transformBox(head.getBBox(), toMeasure.multiply(headCtm));
                    lineX = headBox.x + headBox.width / 2;
                }
            }
            if (lineX === null)
                return;
            const box = playheadLineBox(lineX, topY, bottomY);
            const lineEl = document.createElementNS(SVG_NS, 'rect');
            lineEl.setAttribute('class', `${PLAYHEAD_LINE_CLASS}${paused ? ' ' + PLAYHEAD_LINE_PAUSED_CLASS : ''}`);
            lineEl.setAttribute('x', String(box.x));
            lineEl.setAttribute('y', String(box.y));
            lineEl.setAttribute('width', String(box.width));
            lineEl.setAttribute('height', String(box.height));
            lineEl.setAttribute('rx', String(PLAYHEAD_LINE_WIDTH / 2));
            lineEl.setAttribute('ry', String(PLAYHEAD_LINE_WIDTH / 2));
            measure.appendChild(lineEl);
            if (glideSeg)
                this.glide = { lineEl, ...glideSeg };
        }
        catch { /* hidden measure */ }
    }
    visibleBand() {
        let top = 0;
        const header = document.querySelector('.folio-header');
        if (header && ['sticky', 'fixed'].includes(getComputedStyle(header).position)) {
            top = Math.max(0, header.getBoundingClientRect().bottom);
        }
        let bottom = window.innerHeight;
        let popup = null;
        if (this.isPanelOpen() && this.panel) {
            const more = this.panel.querySelector('.m-settings__more');
            popup = ['fixed', 'absolute'].includes(getComputedStyle(this.panel).position) ? this.panel : more;
        }
        for (const el of [this.root, popup]) {
            if (!el || el.getClientRects().length === 0)
                continue;
            const rect = el.getBoundingClientRect();
            if (rect.top < bottom)
                bottom = rect.top;
        }
        return { top: top + EDGE, bottom: bottom - EDGE };
    }
    keepInView(el) {
        const delta = scrollDelta(el.getBoundingClientRect(), this.visibleBand());
        if (delta === 0)
            return;
        const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const touch = window.matchMedia('(pointer: coarse)').matches;
        const from = window.scrollY;
        const max = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        const to = Math.min(max, Math.max(0, from + delta));
        if (Math.abs(to - from) < 1)
            return;
        this.follow.ownScroll(from, to);
        window.scrollTo({ top: to, behavior: calm || touch ? 'auto' : 'smooth' });
    }
    clearHighlight() {
        this.highlighted.forEach(({ el, partClass }) => el.classList.remove(PLAYING_CLASS, partClass ?? 'kt-part-1'));
        this.highlighted = [];
        this.glide = null;
        document.querySelectorAll('.' + PLAYHEAD_CLASS).forEach((band) => band.remove());
        document.querySelectorAll('.' + PLAYHEAD_LINE_CLASS).forEach((line) => line.remove());
    }
    teardownRunAudio(run) {
        cancelAnimationFrame(run.raf);
        run.countdown?.cancel();
        if (!this.ctx)
            return;
        const now = this.ctx.currentTime;
        run.out.gain.cancelScheduledValues(now);
        run.out.gain.setTargetAtTime(0.0001, now, 0.025);
        run.clickBus.gain.cancelScheduledValues(now);
        run.clickBus.gain.setTargetAtTime(0, now, 0.01);
        run.clickVoices.forEach((o) => { try {
            o.stop(now + 0.05);
        }
        catch { /* stopped */ } });
        run.oscillators.forEach((o) => { try {
            o.stop(now + 0.12);
        }
        catch { /* stopped */ } });
        run.sampleVoices.forEach((o) => { try {
            o.stop(now + 0.12);
        }
        catch { /* stopped */ } });
    }
    pause() {
        const run = this.run;
        if (!run || !this.ctx)
            return;
        if (run.leading) {
            this.stop('Stopped');
            return;
        }
        const offsetSeconds = Math.min(run.schedule.duration, Math.max(0, this.ctx.currentTime - run.t0));
        const current = eventsAtOffset(run.schedule, offsetSeconds);
        const bar = current.activeEvents.find(Boolean)?.bar ?? null;
        this.paused = {
            offsetSeconds,
            bpm: this.bpm,
            bar,
            activeEvents: [...current.activeEvents],
            schedule: run.schedule,
        };
        this.run = null;
        document.dispatchEvent(new CustomEvent('kt:audio-stop', { detail: { source: this.id, slug: this.slug } }));
        this.teardownRunAudio(run);
        this.audioUnlock.release();
        this.endLeadIn();
        this.follow.stop();
        this.listenForUser(false);
        this.updateFollowButton();
        this.highlight(current.activeEvents.filter((e) => e !== null), run.schedule, offsetSeconds, true);
        this.setButton('resume');
        this.updateStopButton();
        this.setStatus(bar ? `Paused · bar ${bar}` : 'Paused');
    }
    stop(message = 'Ready') {
        this.pendingStart = null;
        this.cancelSamplePrefetch?.();
        this.cancelSamplePrefetch = null;
        const run = this.run;
        this.run = null;
        this.paused = null;
        this.cue = null;
        if (run) {
            document.dispatchEvent(new CustomEvent('kt:audio-stop', { detail: { source: this.id, slug: this.slug } }));
            this.teardownRunAudio(run);
        }
        this.audioUnlock.release();
        this.endLeadIn();
        this.clearHighlight();
        this.follow.stop();
        this.listenForUser(false);
        this.updateFollowButton();
        this.setButton('play');
        this.updateStopButton();
        this.setStatus(message);
    }
    ownSheetSvgs() {
        const ids = new Set(this.sources.map((s) => String(s.id)));
        return [...document.querySelectorAll('svg.kt-music')]
            .filter((svg) => svg.dataset.musicSource && ids.has(svg.dataset.musicSource));
    }
    refreshSheetSeekable() {
        for (const svg of this.ownSheetSvgs()) {
            svg.closest('.m-sheet')?.classList.add(SHEET_SEEKABLE_CLASS);
        }
    }
    clearSheetSeekable() {
        for (const svg of this.ownSheetSvgs()) {
            svg.closest('.m-sheet')?.classList.remove(SHEET_SEEKABLE_CLASS);
        }
    }
    resolveMeasureAt(svg, target, clientX, clientY) {
        const direct = target instanceof Element ? target.closest('g.measure') : null;
        if (direct && svg.contains(direct) && direct.getClientRects().length > 0)
            return direct;
        const measures = [...svg.querySelectorAll('g.measure')].filter((m) => m.getClientRects().length > 0);
        if (measures.length === 0)
            return null;
        const idx = hitTestMeasureRects(measures.map((m) => m.getBoundingClientRect()), clientX, clientY, 12);
        return idx >= 0 ? measures[idx] : null;
    }
    showMeasureHover(measure) {
        if (measure === this.hoverMeasure)
            return;
        this.clearMeasureHover();
        if (!measure)
            return;
        try {
            const m = measure;
            const toMeasure = m.getCTM()?.inverse();
            if (!toMeasure)
                return;
            const staves = [...m.querySelectorAll('g.staff')].filter((s) => s.getClientRects().length > 0);
            if (staves.length === 0)
                return;
            let left = Infinity;
            let top = Infinity;
            let right = -Infinity;
            let bottom = -Infinity;
            for (const s of staves) {
                const ctm = s.getCTM();
                if (!ctm)
                    continue;
                const b = transformBox(s.getBBox(), toMeasure.multiply(ctm));
                left = Math.min(left, b.x);
                top = Math.min(top, b.y);
                right = Math.max(right, b.x + b.width);
                bottom = Math.max(bottom, b.y + b.height);
            }
            if (!Number.isFinite(left) || !(right > left) || !(bottom > top))
                return;
            const rect = document.createElementNS(SVG_NS, 'rect');
            rect.setAttribute('class', MEASURE_HOVER_CLASS);
            rect.setAttribute('x', String(left));
            rect.setAttribute('y', String(top));
            rect.setAttribute('width', String(right - left));
            rect.setAttribute('height', String(bottom - top));
            m.insertBefore(rect, m.firstChild);
            this.hoverRect = rect;
            this.hoverMeasure = measure;
        }
        catch { /* ignore unmeasurable svg */ }
    }
    clearMeasureHover() {
        this.hoverRect?.remove();
        this.hoverRect = null;
        this.hoverMeasure = null;
    }
    redrawSavedPosition() {
        const saved = this.paused ?? this.cue;
        if (!saved)
            return;
        this.highlight(saved.activeEvents.filter((e) => e !== null), saved.schedule, saved.offsetSeconds, true);
    }
    bindSheetInteraction() {
        this.refreshSheetSeekable();
        const signal = this.listeners.signal;
        document.addEventListener('kt:content-added', () => this.refreshSheetSeekable(), { signal });
        document.addEventListener('pointerdown', (event) => {
            if (this.gone() || event.button !== 0 || this.isPanelOpen())
                return;
            if (this.pointerDown && event.pointerId !== this.pointerDown.id) {
                this.pointerDown.multi = true;
                return;
            }
            const svg = (event.target instanceof Element ? event.target.closest('svg.kt-music') : null);
            if (!svg || !this.ownSheetSvgs().includes(svg))
                return;
            this.pointerDown = { id: event.pointerId, x: event.clientX, y: event.clientY, svg, multi: false };
        }, { signal });
        document.addEventListener('pointercancel', (event) => {
            if (this.pointerDown?.id === event.pointerId)
                this.pointerDown = null;
        }, { signal });
        document.addEventListener('pointerup', (event) => {
            const down = this.pointerDown;
            if (!down || down.id !== event.pointerId)
                return;
            this.pointerDown = null;
            if (down.multi || Math.hypot(event.clientX - down.x, event.clientY - down.y) > DRAG_PX)
                return;
            const measure = this.resolveMeasureAt(down.svg, event.target, event.clientX, event.clientY);
            if (measure)
                void this.seekToMeasure(measure);
        }, { signal });
        document.addEventListener('pointermove', (event) => {
            if (this.gone() || event.pointerType !== 'mouse' || this.isPanelOpen()) {
                this.clearMeasureHover();
                return;
            }
            const svg = (event.target instanceof Element ? event.target.closest('svg.kt-music') : null);
            if (!svg || !this.ownSheetSvgs().includes(svg)) {
                this.clearMeasureHover();
                return;
            }
            this.showMeasureHover(this.resolveMeasureAt(svg, event.target, event.clientX, event.clientY));
        }, { signal });
        document.addEventListener('pointerleave', () => this.clearMeasureHover(), { signal });
        if (typeof window.matchMedia === 'function') {
            this.phoneQuery = window.matchMedia('(max-width: 600px)');
            this.onLayoutChange = () => { if (!this.gone())
                this.redrawSavedPosition(); };
            this.phoneQuery.addEventListener('change', this.onLayoutChange, { signal });
        }
    }
    async seekToMeasure(measureEl) {
        let noteIds = [...measureEl.querySelectorAll('g.note[id]')].map((el) => el.id);
        if (noteIds.length === 0) {
            let sibling = measureEl.nextElementSibling;
            while (sibling) {
                if (sibling.classList?.contains('measure')) {
                    noteIds = [...sibling.querySelectorAll('g.note[id]')].map((el) => el.id);
                    if (noteIds.length > 0)
                        break;
                }
                sibling = sibling.nextElementSibling;
            }
        }
        if (noteIds.length === 0)
            return;
        let voices;
        try {
            const sources = await this.load();
            if (this.gone())
                return;
            const along = await Promise.all(this.alongIds.map((id) => this.loadAlong(id)));
            if (this.gone())
                return;
            voices = [{ sources, partOrder: this.partOrder }, ...along.map((voice) => ({ sources: voice }))];
        }
        catch {
            return;
        }
        let schedule;
        try {
            schedule = buildVoiceSchedule(voices, {
                tempoPercent: 100 * this.bpm / this.baseBpm,
                lowAHz: this.pitchHz,
                loop: this.currentLoop(),
                leadIn: { wait: 0, bars: 0, clicks: false },
            });
        }
        catch {
            return;
        }
        const target = findBarSeekTarget(schedule, noteIds);
        if (!target) {
            const loop = this.currentLoop();
            if (loop)
                this.setStatus(`Outside loop (bars ${loop.fromBar}–${loop.toBar})`);
            return;
        }
        if (this.run && this.ctx) {
            const prevRun = this.run;
            this.run = null;
            this.teardownRunAudio(prevRun);
            if (prevRun.leading)
                this.endLeadIn();
            this.follow.enable();
            this.playSchedule(this.ctx, schedule, target.time, { allowPickup: true, reuseSession: true });
            return;
        }
        if (this.paused) {
            this.paused = {
                offsetSeconds: target.time,
                bpm: this.bpm,
                bar: target.bar,
                activeEvents: [...target.activeEvents],
                schedule,
            };
            this.highlight(target.activeEvents.filter((e) => e !== null), schedule, target.time, true);
            this.setButton('resume');
            this.updateStopButton();
            this.setStatus(target.bar ? `Paused · bar ${target.bar}` : 'Paused');
            return;
        }
        this.cue = {
            offsetSeconds: target.time,
            bpm: this.bpm,
            bar: target.bar,
            activeEvents: [...target.activeEvents],
            schedule,
        };
        this.highlight(target.activeEvents.filter((e) => e !== null), schedule, target.time, true);
        this.setButton('play');
        this.updateStopButton();
        this.setStatus(target.bar ? `Ready · bar ${target.bar}` : 'Ready');
    }
}
function parseConfig(configOrJson) {
    return typeof configOrJson === 'string' ? JSON.parse(configOrJson) : configOrJson;
}
export function mountPlayer(root, configOrJson) {
    if (!root)
        return;
    const config = parseConfig(configOrJson);
    const existing = instances.get(root);
    if (existing) {
        existing.applyConfig(config);
        return;
    }
    instances.set(root, new TunePlayerController(root, config));
}
export function updatePlayerConfig(root, configOrJson) {
    if (!root)
        return;
    const config = parseConfig(configOrJson);
    const existing = instances.get(root);
    if (existing)
        existing.applyConfig(config);
    else
        mountPlayer(root, config);
}
export function stopAllPlayers() {
    for (const player of activePlayers)
        player.stop('Stopped');
}
export function disposePlayer(root) {
    if (!root)
        return;
    instances.get(root)?.dispose();
}
