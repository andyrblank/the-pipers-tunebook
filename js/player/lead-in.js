export const STORAGE_KEY = 'kt:lead-in';
export const WAIT_CHOICES = [0, 3, 5, 10];
export const BAR_CHOICES = [0, 1, 2];
export const DEFAULTS = Object.freeze({ v: 1, wait: 3, bars: 1, clicks: true });
const EPSILON = 1e-9;
export function normalise(raw) {
    if (!raw || typeof raw !== 'object' || raw.v !== 1)
        return { ...DEFAULTS };
    const r = raw;
    return {
        v: 1,
        wait: WAIT_CHOICES.includes(r.wait) ? r.wait : DEFAULTS.wait,
        bars: BAR_CHOICES.includes(r.bars) ? r.bars : DEFAULTS.bars,
        clicks: typeof r.clicks === 'boolean' ? r.clicks : DEFAULTS.clicks,
    };
}
export function loadLeadIn(storage) {
    try {
        const text = storage?.getItem(STORAGE_KEY);
        return normalise(text ? JSON.parse(text) : null);
    }
    catch {
        return { ...DEFAULTS };
    }
}
export function saveLeadIn(storage, settings) {
    try {
        storage?.setItem(STORAGE_KEY, JSON.stringify(normalise({ v: 1, ...settings })));
    }
    catch {
        // Private mode or blocked storage
    }
}
export class LeadInCountdown {
    lead;
    handlers;
    cancelled = false;
    finished = false;
    reached = 0;
    text = null;
    constructor(lead, handlers = {}) {
        this.lead = lead;
        this.handlers = handlers;
    }
    say(text) {
        if (text === this.text)
            return;
        this.text = text;
        this.handlers.onStatus?.(text);
    }
    update(elapsed) {
        if (this.cancelled || this.finished)
            return;
        const { wait, total, beats } = this.lead;
        if (elapsed >= total - EPSILON) {
            this.finished = true;
            this.handlers.onDone?.();
            return;
        }
        if (elapsed < wait - EPSILON) {
            this.say(`Starting in ${Math.ceil(wait - elapsed - EPSILON)}…`);
            return;
        }
        const now = elapsed - total;
        while (this.reached < beats.length && beats[this.reached].time <= now + EPSILON) {
            this.handlers.onBeat?.(beats[this.reached]);
            this.reached += 1;
        }
        if (this.reached > 0)
            this.say(beats.slice(0, this.reached).map((b) => b.number).join(' '));
    }
    cancel() {
        this.cancelled = true;
    }
}
