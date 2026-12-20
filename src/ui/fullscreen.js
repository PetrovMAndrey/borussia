/** Fullscreen and screen orientation are optional browser capabilities. */
export class FullscreenController {
  constructor(button, hint, onEnter) {
    this.button = button;
    this.hint = hint;
    this.onEnter = onEnter;
    this.mobile = matchMedia('(any-pointer: coarse)');
    this.portrait = matchMedia('(orientation: portrait)');
    this.mode = null;
    this.generation = 0;
    this.locked = false;
    this.transitionUntil = 0;
    this.busy = false;
    this.button.addEventListener('click', () => this.toggle());
    document.addEventListener('fullscreenchange', () => this.nativeChanged());
    document.addEventListener('webkitfullscreenchange', () => this.nativeChanged());
    this.portrait.addEventListener('change', () => this.update());
    this.mobile.addEventListener('change', () => this.update());
    window.addEventListener('keydown', event => {
      if (event.key === 'Escape' && this.mode === 'fallback') this.exit();
    });
    this.update();
  }

  get native() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  get active() { return this.mode !== null; }
  get transitioning() { return this.busy || performance.now() < this.transitionUntil; }
  get touchDevice() { return this.mobile.matches || navigator.maxTouchPoints > 0; }

  update() {
    document.body.classList.toggle('fullscreen-mode', this.active);
    document.body.classList.toggle('fullscreen-fallback', this.mode === 'fallback');
    this.button.setAttribute('aria-pressed', String(this.active));
    this.button.textContent = this.active ? 'Выйти' : 'Полный экран';
    this.button.setAttribute('aria-label', this.active ? 'Выйти из полноэкранного режима' : 'Полноэкранный режим');
    this.hint.hidden = !(this.active && this.touchDevice && this.portrait.matches);
  }

  async toggle() {
    if (this.active) return this.exit();
    if (this.busy) return;
    this.busy = true;
    this.transitionUntil = performance.now() + 1500;
    const generation = ++this.generation;
    this.onEnter();
    const root = document.documentElement;
    try {
      if (root.requestFullscreen) await root.requestFullscreen();
      else if (root.webkitRequestFullscreen) await root.webkitRequestFullscreen();
    } catch { /* Browser or OS may deny fullscreen. */ }
    if (generation !== this.generation) {
      this.busy = false;
      if (this.native) await this.exit();
      return;
    }
    this.mode = this.native ? 'native' : 'fallback';
    this.busy = false;
    this.transitionUntil = performance.now() + 1200;
    this.update();
    if (this.touchDevice) void this.tryLandscape(generation);
  }

  async tryLandscape(generation) {
    const orientation = window.screen.orientation;
    if (typeof orientation?.lock !== 'function') return;
    try {
      await orientation.lock('landscape');
      if (generation !== this.generation || !this.active) {
        // The user could exit before the browser completes orientation lock.
        if (!this.active) orientation.unlock?.();
        return;
      }
      this.locked = true;
      this.transitionUntil = performance.now() + 800;
      this.update();
    } catch { this.update(); }
  }

  unlock() {
    if (this.locked) {
      try { window.screen.orientation?.unlock?.(); } catch { /* Optional API. */ }
      this.locked = false;
    }
  }

  nativeChanged() {
    if (this.native) {
      if (this.busy || this.mode) {
        const promoted = this.mode === 'fallback';
        this.mode = 'native';
        this.update();
        // Older WebKit signals native entry after its request method returns.
        if (promoted && this.touchDevice && !this.locked) void this.tryLandscape(this.generation);
      }
    } else if (this.mode === 'native') {
      this.generation++;
      this.mode = null;
      this.unlock();
      this.transitionUntil = performance.now() + 1000;
      this.update();
    }
  }

  async exit() {
    if (!this.active && !this.busy && !this.native) return;
    this.generation++;
    this.transitionUntil = performance.now() + 1500;
    this.unlock();
    this.mode = null;
    this.update();
    if (this.native) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else await document.webkitExitFullscreen?.();
      } catch {
        if (this.native) this.mode = 'native';
      }
    }
    this.update();
  }
}
