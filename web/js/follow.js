// Whether the tune player keeps the playing note in view ("follow"). Pure logic, no DOM: tune-player.js feeds it events.
//
// Follow is on when Play is pressed. Anything the user does to scroll turns it off (userInput, or a scroll event the
// player did not cause). A scroll the player causes itself (ownScroll(fromY, toY)) is recognised by position, not by
// timing alone: while scrollY lies between the start and the target the events are ours, however long a frame stalls.
// Once the target is reached, events are still ours for settleMs. The whole window never lasts longer than maxMs,
// so it cannot hide a real scrollbar drag for long.

const SCROLL_KEYS = new Set(['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown', ' ', 'Spacebar']);
const TOLERANCE = 1; // px

export class FollowState {
  constructor(now = () => Date.now(), { settleMs = 150, maxMs = 1500 } = {}) {
    this.now = now;
    this.settleMs = settleMs;
    this.maxMs = maxMs;
    this.on = false;
    this.own = null; // { start, lo, hi, to, arrived, until } while our own scroll is under way
  }

  /** Play was pressed. */
  start() { this.on = true; }
  /** The "Follow the music" button. */
  enable() { this.on = true; }
  /** Playback ended. */
  stop() { this.on = false; this.own = null; }

  /** The player is about to scroll the page itself, from scrollY fromY to toY. */
  ownScroll(fromY, toY) {
    this.own = { start: this.now(), lo: Math.min(fromY, toY), hi: Math.max(fromY, toY), to: toY, arrived: false, until: 0 };
  }

  /** The user touched, wheeled or pressed a scroll key. Returns true when follow was on and is now off. */
  userInput() {
    const was = this.on;
    this.on = false;
    return was;
  }

  /** A scroll event at scrollY y. Returns true when it was the user's and turned follow off. */
  scrolled(y) {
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

/** Space, page and arrow keys scroll the page, unless the focus is in a form control (button, field, slider, select). */
export function isScrollKey(key, targetIsControl) {
  return SCROLL_KEYS.has(key) && !targetIsControl;
}

/**
 * How far to scroll (positive = down) to bring a note into the visible band, or 0 when it is already inside it.
 * rect is the note's getBoundingClientRect; band is { top, bottom } in viewport pixels, clear of the header and the bars.
 */
export function scrollDelta(rect, band) {
  if (rect.top >= band.top && rect.bottom <= band.bottom) return 0;
  const noteMid = (rect.top + rect.bottom) / 2;
  const bandMid = (band.top + band.bottom) / 2;
  return noteMid - bandMid;
}
