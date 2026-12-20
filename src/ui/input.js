import { FIELD } from '../constants.js';

export class KeeperInput {
  constructor(canvas, range, renderer) {
    this.canvas = canvas;
    this.range = range;
    this.renderer = renderer;
    this.enabled = false;
    this.keys = new Set();
    this.target = null;
    this.pointer = null;
    this.negative = new Set(['ArrowUp', 'ArrowLeft', 'KeyW', 'KeyA']);
    this.positive = new Set(['ArrowDown', 'ArrowRight', 'KeyS', 'KeyD']);
    const valid = code => this.negative.has(code) || this.positive.has(code);
    window.addEventListener('keydown', event => {
      if (!this.enabled || !valid(event.code) || event.target === range) return;
      event.preventDefault(); this.target = null; this.keys.add(event.code);
    });
    window.addEventListener('keyup', event => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.clear());
    canvas.addEventListener('pointerdown', event => {
      if (!this.enabled || this.pointer !== null || (event.pointerType === 'mouse' && event.button !== 0)) return;
      event.preventDefault(); this.pointer = event.pointerId; canvas.setPointerCapture(event.pointerId); this.setPointer(event);
    });
    canvas.addEventListener('pointermove', event => {
      if (this.enabled && (event.pointerId === this.pointer || (this.pointer === null && event.pointerType === 'mouse' && !this.keys.size))) this.setPointer(event);
    });
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, event => {
      if (event.pointerId === this.pointer) this.pointer = null;
    });
    range.addEventListener('input', () => {
      if (!this.enabled) return;
      this.keys.clear(); this.target = FIELD.cx + Number(range.value);
    });
  }

  setPointer(event) {
    this.keys.clear(); this.target = this.renderer.crossGoalAt(event.clientX, event.clientY);
    this.range.value = String(Math.round(this.target - FIELD.cx));
  }

  clear() {
    this.keys.clear(); this.target = null; this.pointer = null;
  }

  enable(value) {
    if (this.enabled !== value) this.clear();
    this.enabled = value;
    this.canvas.classList.toggle('manual', value);
  }

  sample() {
    if (!this.enabled) return {};
    const negative = [...this.keys].some(key => this.negative.has(key));
    const positive = [...this.keys].some(key => this.positive.has(key));
    return { keeperTarget: this.target, keeperAxis: Number(positive) - Number(negative) };
  }

  showPosition(keeper) {
    if (this.target === null && this.enabled) this.range.value = String(Math.round(keeper.x - FIELD.cx));
  }
}
