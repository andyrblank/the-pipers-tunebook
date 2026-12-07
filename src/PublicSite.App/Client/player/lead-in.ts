import type { CountInBeat, LeadIn } from './tune-schedule.js';

export const STORAGE_KEY = 'kt:lead-in';
export const WAIT_CHOICES = [0, 3, 5, 10] as const;
export const BAR_CHOICES = [0, 1, 2] as const;
export const DEFAULTS = Object.freeze({ v: 1 as const, wait: 3, bars: 1, clicks: true });
const EPSILON = 1e-9;

export interface LeadInSettings {
  v: 1;
  wait: number;
  bars: number;
  clicks: boolean;
}

export function normalise(raw: unknown): LeadInSettings {
  if (!raw || typeof raw !== 'object' || (raw as { v?: number }).v !== 1) return { ...DEFAULTS };
  const r = raw as Partial<LeadInSettings>;
  return {
    v: 1,
    wait: WAIT_CHOICES.includes(r.wait as 0 | 3 | 5 | 10) ? r.wait! : DEFAULTS.wait,
    bars: BAR_CHOICES.includes(r.bars as 0 | 1 | 2) ? r.bars! : DEFAULTS.bars,
    clicks: typeof r.clicks === 'boolean' ? r.clicks : DEFAULTS.clicks,
  };
}

export function loadLeadIn(storage: Pick<Storage, 'getItem'> | null): LeadInSettings {
  try {
    const text = storage?.getItem(STORAGE_KEY);
    return normalise(text ? JSON.parse(text) : null);
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveLeadIn(storage: Pick<Storage, 'setItem'> | null, settings: Partial<LeadInSettings>): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(normalise({ v: 1, ...settings })));
  } catch {
    // Private mode or blocked storage
  }
}

export interface LeadInHandlers {
  onStatus?: (text: string) => void;
  onBeat?: (beat: CountInBeat) => void;
  onDone?: () => void;
}

export class LeadInCountdown {
  lead: LeadIn;
  handlers: LeadInHandlers;
  cancelled = false;
  finished = false;
  reached = 0;
  text: string | null = null;

  constructor(lead: LeadIn, handlers: LeadInHandlers = {}) {
    this.lead = lead;
    this.handlers = handlers;
  }

  say(text: string): void {
    if (text === this.text) return;
    this.text = text;
    this.handlers.onStatus?.(text);
  }

  update(elapsed: number): void {
    if (this.cancelled || this.finished) return;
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
    if (this.reached > 0) this.say(beats.slice(0, this.reached).map((b) => b.number).join(' '));
  }

  cancel(): void {
    this.cancelled = true;
  }
}
