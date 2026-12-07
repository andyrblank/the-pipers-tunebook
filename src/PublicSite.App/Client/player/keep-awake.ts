export const STORAGE_KEY = 'kt:keep-awake';

export interface WakeLockLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

export interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: 'release', listener: () => void): void;
}

export function readSetting(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage?.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function writeSetting(storage: Pick<Storage, 'setItem'> | null, on: boolean): void {
  try {
    storage?.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch { /* ignore */ }
}

export function wantsLock({ switchOn, onPage, playing, visible }: { switchOn: boolean; onPage: boolean; playing: boolean; visible: boolean }): boolean {
  return !!visible && ((!!switchOn && !!onPage) || !!playing);
}

export class KeepAwake {
  wakeLock: WakeLockLike | null;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
  isVisible: () => boolean;
  switchOn: boolean;
  onPage = false;
  playing = new Set<string>();
  sentinel: WakeLockSentinelLike | null = null;
  requesting = false;
  retry: 'none' | 'armed' = 'none';

  constructor({
    wakeLock,
    storage,
    isVisible,
  }: {
    wakeLock?: WakeLockLike | null;
    storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
    isVisible?: () => boolean;
  } = {}) {
    this.wakeLock = wakeLock || null;
    this.storage = storage || null;
    this.isVisible = isVisible || (() => true);
    this.switchOn = readSetting(this.storage);
  }

  get supported(): boolean { return !!this.wakeLock; }
  get held(): boolean { return !!this.sentinel; }

  wanted(): boolean {
    return wantsLock({ switchOn: this.switchOn, onPage: this.onPage, playing: this.playing.size > 0, visible: this.isVisible() });
  }

  async setPage(on: boolean): Promise<void> { this.onPage = !!on; await this.sync(); }

  async setSwitch(on: boolean): Promise<void> {
    this.switchOn = !!on;
    writeSetting(this.storage, this.switchOn);
    await this.sync();
  }

  async audioStart(source: string): Promise<void> { this.playing.add(source); await this.sync(); }
  async audioStop(source: string): Promise<void> { this.playing.delete(source); await this.sync(); }
  async visibilityChanged(): Promise<void> { await this.sync(); }

  async gesture(): Promise<void> {
    if (this.retry !== 'armed') return;
    this.retry = 'none';
    if (this.wanted() && !this.sentinel && !this.requesting) await this.acquire(false);
  }

  async sync(): Promise<void> {
    if (!this.supported) return;
    if (!this.wanted()) {
      this.retry = 'none';
      await this.drop();
      return;
    }
    if (this.sentinel || this.requesting) return;
    await this.acquire(true);
  }

  async acquire(auto: boolean): Promise<void> {
    if (!this.wakeLock) return;
    this.requesting = true;
    try {
      const sentinel = await this.wakeLock.request('screen');
      if (!this.wanted()) {
        try { await sentinel.release(); } catch { /* ignore */ }
        return;
      }
      this.sentinel = sentinel;
      this.retry = 'none';
      sentinel.addEventListener('release', () => {
        if (this.sentinel === sentinel) this.sentinel = null;
      });
    } catch {
      if (auto) this.retry = 'armed';
    } finally {
      this.requesting = false;
    }
  }

  async drop(): Promise<void> {
    const sentinel = this.sentinel;
    this.sentinel = null;
    if (!sentinel) return;
    try { await sentinel.release(); } catch { /* ignore */ }
  }
}

let controller: KeepAwake | null = null;
let listenersBound = false;

function storageOrNull(): Storage | null {
  try { return window.localStorage; } catch { return null; }
}

export function bindKeepAwake(checkbox: HTMLInputElement | null, labelWrapper: HTMLElement | null): void {
  if (!controller) {
    const nav = typeof navigator !== 'undefined' && 'wakeLock' in navigator
      ? (navigator as unknown as { wakeLock: WakeLockLike }).wakeLock
      : null;
    controller = new KeepAwake({
      wakeLock: nav,
      storage: storageOrNull(),
      isVisible: () => document.visibilityState !== 'hidden',
    });
  }
  if (!listenersBound && typeof document !== 'undefined') {
    listenersBound = true;
    document.addEventListener('visibilitychange', () => controller?.visibilityChanged());
    document.addEventListener('pointerdown', () => controller?.gesture(), true);
    document.addEventListener('keydown', () => controller?.gesture(), true);
    document.addEventListener('kt:audio-start', (event) => controller?.audioStart((event as CustomEvent<{ source?: string }>).detail?.source ?? 'audio'));
    document.addEventListener('kt:audio-stop', (event) => controller?.audioStop((event as CustomEvent<{ source?: string }>).detail?.source ?? 'audio'));
  }

  if (checkbox && labelWrapper) {
    if (controller.supported) labelWrapper.hidden = false;
    checkbox.checked = controller.switchOn;
    checkbox.onchange = () => { controller?.setSwitch(checkbox.checked); };
  }
  controller.setPage(Boolean(checkbox));
}

export function unbindKeepAwake(): void {
  controller?.setPage(false);
}
