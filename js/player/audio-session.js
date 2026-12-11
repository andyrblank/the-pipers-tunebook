export const SILENT_AUDIO_URL = 'audio/silence.mp3';
export const RESUME_WAIT_MS = 1500;
export function resolveSilentAudioUrl() {
    if (typeof document !== 'undefined' && document.baseURI) {
        return new URL(SILENT_AUDIO_URL, document.baseURI).href;
    }
    return SILENT_AUDIO_URL;
}
export function isAppleTouch(nav) {
    const ua = nav?.userAgent ?? '';
    if (/iP(hone|od|ad)/.test(ua))
        return true;
    return /Macintosh/.test(ua) && (nav?.maxTouchPoints ?? 0) > 1;
}
export class AudioUnlock {
    nav;
    makeAudio;
    url;
    silent = null;
    sessionWas = null;
    constructor({ nav = typeof globalThis.navigator !== 'undefined' ? globalThis.navigator : undefined, makeAudio = () => new Audio(), url = resolveSilentAudioUrl(), } = {}) {
        this.nav = nav;
        this.makeAudio = makeAudio;
        this.url = url;
    }
    tap(ctx) {
        const session = this.nav?.audioSession;
        if (session) {
            try {
                if (this.sessionWas === null)
                    this.sessionWas = session.type;
                session.type = 'playback';
            }
            catch { /* keep default */ }
        }
        else if (isAppleTouch(this.nav)) {
            this.playSilence();
        }
        if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') {
            try {
                ctx.resume().catch(() => { });
            }
            catch { /* ensureRunning retries */ }
        }
    }
    playSilence() {
        try {
            if (!this.silent) {
                const audio = this.makeAudio();
                audio.src = this.url;
                audio.loop = true;
                audio.playsInline = true;
                audio.preload = 'auto';
                audio.disableRemotePlayback = true;
                audio.setAttribute?.('playsinline', '');
                audio.setAttribute?.('x-webkit-airplay', 'deny');
                this.silent = audio;
            }
            this.silent.play()?.catch?.(() => { });
        }
        catch { /* no silent element */ }
    }
    release() {
        try {
            this.silent?.pause();
        }
        catch { /* already stopped */ }
        const session = this.nav?.audioSession;
        if (session && this.sessionWas !== null) {
            try {
                session.type = this.sessionWas;
            }
            catch { /* ignore */ }
            this.sessionWas = null;
        }
    }
}
export async function ensureRunning(ctx, ms = RESUME_WAIT_MS) {
    if (ctx.state === 'running')
        return true;
    if (ctx.state === 'closed')
        return false;
    let timer;
    const wait = new Promise((resolve) => { timer = setTimeout(resolve, ms); });
    try {
        await Promise.race([Promise.resolve().then(() => ctx.resume()).catch(() => { }), wait]);
    }
    finally {
        clearTimeout(timer);
    }
    return ctx.state === 'running';
}
