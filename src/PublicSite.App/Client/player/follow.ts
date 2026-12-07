const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ', 'Spacebar']);
const TOLERANCE = 1;
export const DRAG_PX = 10;

export class FollowState {
  now: () => number;
  settleMs: number;
  maxMs: number;
  on = false;
  own: { start: number; lo: number; hi: number; to: number; arrived: boolean; until: number } | null = null;
  touch: { x: number; y: number; ignore: boolean } | null = null;

  constructor(now = () => Date.now(), { settleMs = 150, maxMs = 1500 } = {}) {
    this.now = now;
    this.settleMs = settleMs;
    this.maxMs = maxMs;
  }

  start(): void { this.on = true; }
  enable(): void { this.on = true; }
  stop(): void { this.on = false; this.own = null; this.touch = null; }
  toggle(): boolean { this.on = !this.on; return this.on; }

  touchStart(points: Array<{ x: number; y: number }>, inPlayer = false): void {
    const pinch = points.length > 1;
    this.touch = { x: points[0]?.x ?? 0, y: points[0]?.y ?? 0, ignore: inPlayer || pinch || (!!this.touch && this.touch.ignore) };
  }

  touchMove(points: Array<{ x: number; y: number }>): boolean {
    const t = this.touch;
    if (!t) return false;
    if (points.length > 1) t.ignore = true;
    if (t.ignore || points.length !== 1) return false;
    if (Math.hypot(points[0].x - t.x, points[0].y - t.y) <= DRAG_PX) return false;
    return this.userInput();
  }

  touchEnd(remaining: number): void { if (remaining === 0) this.touch = null; }

  ownScroll(fromY: number, toY: number): void {
    this.own = { start: this.now(), lo: Math.min(fromY, toY), hi: Math.max(fromY, toY), to: toY, arrived: false, until: 0 };
  }

  userInput(): boolean {
    const was = this.on;
    this.on = false;
    return was;
  }

  scrolled(y: number): boolean {
    const t = this.now();
    const own = this.own;
    if (own && t - own.start <= this.maxMs) {
      const cap = own.start + this.maxMs;
      if (own.arrived) {
        if (t <= own.until) { own.until = Math.min(t + this.settleMs, cap); return false; }
      } else if (y >= own.lo - TOLERANCE && y <= own.hi + TOLERANCE) {
        if (Math.abs(y - own.to) <= TOLERANCE) { own.arrived = true; own.until = Math.min(t + this.settleMs, cap); }
        return false;
      }
    }
    this.own = null;
    return this.userInput();
  }
}

export function isScrollKey(key: string, targetIsControl: boolean): boolean {
  return SCROLL_KEYS.has(key) && !targetIsControl;
}

export function scrollDelta(rect: { top: number; bottom: number }, band: { top: number; bottom: number }): number {
  if (rect.top >= band.top && rect.bottom <= band.bottom) return 0;
  const noteMid = (rect.top + rect.bottom) / 2;
  const bandMid = (band.top + band.bottom) / 2;
  return noteMid - bandMid;
}

export function followView(on: boolean, playing: boolean) {
  if (!playing) return { hidden: true, label: 'Following', pressed: true, primary: false, status: 'Ready' };
  return on
    ? { hidden: false, label: 'Following', pressed: true, primary: false, status: 'Playing' }
    : { hidden: false, label: 'Follow the music', pressed: false, primary: true, status: 'Playing · not following' };
}
