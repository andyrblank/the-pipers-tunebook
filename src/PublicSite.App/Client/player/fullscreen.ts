// Full screen stand button helper.

interface FullscreenDoc extends Document {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface FullscreenElem extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

export function fullscreenApi(doc: Document | null) {
  const fdoc = doc as FullscreenDoc | null;
  const root = fdoc?.documentElement as FullscreenElem | null;
  if (!fdoc || !root) return null;
  if (fdoc.fullscreenEnabled && typeof root.requestFullscreen === 'function') {
    return make('fullscreenchange', () => fdoc.fullscreenElement, () => root.requestFullscreen(), () => fdoc.exitFullscreen());
  }
  if (fdoc.webkitFullscreenEnabled && typeof root.webkitRequestFullscreen === 'function' && fdoc.webkitExitFullscreen) {
    return make('webkitfullscreenchange', () => fdoc.webkitFullscreenElement, () => root.webkitRequestFullscreen!(), () => fdoc.webkitExitFullscreen!());
  }
  return null;
}

function make(
  changeEvent: string,
  element: () => Element | null | undefined,
  enter: () => Promise<void> | void,
  exit: () => Promise<void> | void,
) {
  const active = () => Boolean(element());
  return {
    changeEvent,
    active,
    async toggle() {
      try {
        await (active() ? exit() : enter());
      } catch { /* refused */ }
    },
  };
}

export function bindFullscreenButton(button: HTMLButtonElement | null): () => void {
  if (!button) return () => {};
  const api = fullscreenApi(document);
  if (!api) {
    button.hidden = true;
    return () => {};
  }
  const sync = () => {
    const on = api.active();
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
  };
  const onClick = () => api.toggle();
  button.addEventListener('click', onClick);
  document.addEventListener(api.changeEvent, sync);
  sync();
  button.hidden = false;
  return () => {
    button.removeEventListener('click', onClick);
    document.removeEventListener(api.changeEvent, sync);
  };
}
