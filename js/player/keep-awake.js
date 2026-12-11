export const STORAGE_KEY = 'kt:keep-awake';
export function readSetting(storage) {
    try {
        return storage?.getItem(STORAGE_KEY) !== 'off';
    }
    catch {
        return true;
    }
}
function writeSetting(storage, on) {
    try {
        storage?.setItem(STORAGE_KEY, on ? 'on' : 'off');
    }
    catch { /* ignore */ }
}
export function wantsLock({ switchOn, onPage, playing, visible }) {
    return !!visible && ((!!switchOn && !!onPage) || !!playing);
}
export class KeepAwake {
    wakeLock;
    storage;
    isVisible;
    switchOn;
    onPage = false;
    playing = new Set();
    sentinel = null;
    requesting = false;
    retry = 'none';
    constructor({ wakeLock, storage, isVisible, } = {}) {
        this.wakeLock = wakeLock || null;
        this.storage = storage || null;
        this.isVisible = isVisible || (() => true);
        this.switchOn = readSetting(this.storage);
    }
    get supported() { return !!this.wakeLock; }
    get held() { return !!this.sentinel; }
    wanted() {
        return wantsLock({ switchOn: this.switchOn, onPage: this.onPage, playing: this.playing.size > 0, visible: this.isVisible() });
    }
    async setPage(on) { this.onPage = !!on; await this.sync(); }
    async setSwitch(on) {
        this.switchOn = !!on;
        writeSetting(this.storage, this.switchOn);
        await this.sync();
    }
    async audioStart(source) { this.playing.add(source); await this.sync(); }
    async audioStop(source) { this.playing.delete(source); await this.sync(); }
    async visibilityChanged() { await this.sync(); }
    async gesture() {
        if (this.retry !== 'armed')
            return;
        this.retry = 'none';
        if (this.wanted() && !this.sentinel && !this.requesting)
            await this.acquire(false);
    }
    async sync() {
        if (!this.supported)
            return;
        if (!this.wanted()) {
            this.retry = 'none';
            await this.drop();
            return;
        }
        if (this.sentinel || this.requesting)
            return;
        await this.acquire(true);
    }
    async acquire(auto) {
        if (!this.wakeLock)
            return;
        this.requesting = true;
        try {
            const sentinel = await this.wakeLock.request('screen');
            if (!this.wanted()) {
                try {
                    await sentinel.release();
                }
                catch { /* ignore */ }
                return;
            }
            this.sentinel = sentinel;
            this.retry = 'none';
            sentinel.addEventListener('release', () => {
                if (this.sentinel === sentinel)
                    this.sentinel = null;
            });
        }
        catch {
            if (auto)
                this.retry = 'armed';
        }
        finally {
            this.requesting = false;
        }
    }
    async drop() {
        const sentinel = this.sentinel;
        this.sentinel = null;
        if (!sentinel)
            return;
        try {
            await sentinel.release();
        }
        catch { /* ignore */ }
    }
}
let controller = null;
let listenersBound = false;
function storageOrNull() {
    try {
        return window.localStorage;
    }
    catch {
        return null;
    }
}
export function bindKeepAwake(checkbox, labelWrapper) {
    if (!controller) {
        const nav = typeof navigator !== 'undefined' && 'wakeLock' in navigator
            ? navigator.wakeLock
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
        document.addEventListener('kt:audio-start', (event) => controller?.audioStart(event.detail?.source ?? 'audio'));
        document.addEventListener('kt:audio-stop', (event) => controller?.audioStop(event.detail?.source ?? 'audio'));
    }
    if (checkbox && labelWrapper) {
        if (controller.supported)
            labelWrapper.hidden = false;
        checkbox.checked = controller.switchOn;
        checkbox.onchange = () => { controller?.setSwitch(checkbox.checked); };
    }
    controller.setPage(Boolean(checkbox));
}
export function unbindKeepAwake() {
    controller?.setPage(false);
}
