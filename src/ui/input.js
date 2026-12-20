import { FIELD } from '../constants.js';

// The vertical control follows the same axis as the left goal in landscape.
const SIDE_RAIL = '(orientation: landscape) and (min-aspect-ratio: 8/5), (orientation: landscape) and (max-height: 540px)';

export function rangeValueAtPoint(rect, vertical, clientX, clientY, min, max) {
  const start = vertical ? rect.top : rect.left;
  const length = vertical ? rect.height : rect.width;
  const coordinate = vertical ? clientY : clientX;
  const fraction = Math.max(0, Math.min(1, (coordinate - start) / Math.max(1, length)));
  return Math.round(min + fraction * (max - min));
}

export class KeeperInput {
  constructor(canvas, range, renderer) {
    this.canvas = canvas;
    this.range = range;
    this.rangeContainer = range.closest('.keeper-range');
    this.track = this.rangeContainer.querySelector('.keeper-track');
    this.renderer = renderer;
    this.sideRail = matchMedia(SIDE_RAIL);
    this.enabled = false;
    this.keys = new Set();
    this.target = null;
    this.pointer = null;
    this.negative = new Set(['ArrowUp', 'ArrowLeft', 'KeyW', 'KeyA']);
    this.positive = new Set(['ArrowDown', 'ArrowRight', 'KeyS', 'KeyD']);
    const valid = code => this.negative.has(code) || this.positive.has(code);
    window.addEventListener('keydown', event => {
      if (!this.enabled || !valid(event.code)) return;
      event.preventDefault(); this.target = null; this.keys.add(event.code);
    });
    window.addEventListener('keyup', event => this.keys.delete(event.code));
    window.addEventListener('blur', () => this.clear());

    canvas.addEventListener('pointerdown', event => this.beginPointer(event, canvas));
    canvas.addEventListener('pointermove', event => {
      if (!this.enabled) return;
      const dragging = this.pointer?.element === canvas && this.pointer.id === event.pointerId;
      const hovering = !this.pointer && event.pointerType === 'mouse' && !this.keys.size;
      if (dragging || hovering) this.setPointer(event);
    });
    range.addEventListener('pointerdown', event => this.beginPointer(event, range));
    range.addEventListener('pointermove', event => {
      if (this.enabled && this.pointer?.element === range && this.pointer.id === event.pointerId) this.setRangePointer(event);
    });
    for (const element of [canvas, range]) {
      for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(name, event => {
        if (this.pointer?.element === element && event.pointerId === this.pointer.id) this.pointer = null;
      });
    }
    range.addEventListener('input', () => {
      if (!this.enabled) return;
      this.keys.clear();
      this.target = FIELD.cx + Number(range.value);
      this.setRangeValue(Number(range.value));
    });
    const updateOrientation = () => range.setAttribute('aria-orientation', this.sideRail.matches ? 'vertical' : 'horizontal');
    this.sideRail.addEventListener('change', updateOrientation);
    updateOrientation();
    this.setRangeValue(0);
  }

  beginPointer(event, element) {
    if (!this.enabled || this.pointer || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.preventDefault();
    this.pointer = { element, id: event.pointerId };
    element.setPointerCapture(event.pointerId);
    if (element === this.range) {
      if (event.pointerType === 'mouse') element.focus({ preventScroll: true });
      this.setRangePointer(event);
    } else this.setPointer(event);
  }

  setRangePointer(event) {
    // Explicit mapping avoids reversed native vertical sliders on different browsers.
    const value = rangeValueAtPoint(this.track.getBoundingClientRect(), this.sideRail.matches,
      event.clientX, event.clientY, Number(this.range.min), Number(this.range.max));
    this.keys.clear();
    this.target = FIELD.cx + value;
    this.setRangeValue(value);
  }

  setPointer(event) {
    this.keys.clear();
    this.target = this.renderer.crossGoalAt(event.clientX, event.clientY);
  }

  setRangeValue(value) {
    const min = Number(this.range.min), max = Number(this.range.max);
    const rounded = Math.round(Math.max(min, Math.min(max, value)));
    if (this.range.value !== String(rounded)) this.range.value = String(rounded);
    const percent = `${(rounded - min) / (max - min) * 100}%`;
    if (this.rangeContainer.style.getPropertyValue('--keeper-position') !== percent) this.rangeContainer.style.setProperty('--keeper-position', percent);
  }

  clear() {
    this.keys.clear(); this.target = null;
    if (this.pointer?.element.hasPointerCapture(this.pointer.id)) this.pointer.element.releasePointerCapture(this.pointer.id);
    this.pointer = null;
  }

  enable(value) {
    if (this.enabled !== value) this.clear();
    this.enabled = value;
    this.range.disabled = !value;
    this.rangeContainer.classList.toggle('disabled', !value);
    this.canvas.classList.toggle('manual', value);
  }

  sample() {
    if (!this.enabled) return {};
    const negative = [...this.keys].some(key => this.negative.has(key));
    const positive = [...this.keys].some(key => this.positive.has(key));
    return { keeperTarget: this.target, keeperAxis: Number(positive) - Number(negative) };
  }

  showPosition(keeper) {
    // While dragging the slider the thumb shows the requested position. All
    // other input paths and automatic recoveries display the actual goalkeeper.
    if (this.pointer?.element !== this.range && this.enabled) this.setRangeValue(keeper.x - FIELD.cx);
  }
}
