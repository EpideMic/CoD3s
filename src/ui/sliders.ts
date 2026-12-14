/** Parameter sliders built from RANGES, with a visible value mirrored into aria-valuetext. */
import { RANGES } from '../core/params';
import { $ } from './dom';

export type NumKey = keyof typeof RANGES;

export interface SliderDef {
  key: NumKey;
  label: string;
  unit?: string;
  hint?: string;
  format?: (v: number) => string;
}

/** Refreshes each slider's visible value and aria-valuetext from its input. */
const display = new Map<NumKey, () => void>();

/**
 * Add one slider per definition to `container`, starting at `value(key)`. The label names the
 * slider itself; the visible value is mirrored into aria-valuetext instead of a live <output>,
 * so screen readers read "Max building height, 8.96 mm" without announcing every step while dragging.
 */
export function buildSliders(
  container: HTMLElement,
  defs: SliderDef[],
  value: (key: NumKey) => number,
  onInput: (key: NumKey, value: number) => void,
) {
  for (const d of defs) {
    const r = RANGES[d.key];
    const id = `p-${d.key}`;
    const wrap = document.createElement('div');
    wrap.className = 'slider';
    wrap.innerHTML =
      `<span class="slider-head"><label for="${id}">${d.label}</label><output aria-hidden="true"></output></span>` +
      (d.hint ? `<span class="slider-hint" id="${id}-hint">${d.hint}</span>` : '');
    const input = document.createElement('input');
    input.type = 'range';
    input.id = id;
    input.min = String(r.min);
    input.max = String(r.max);
    input.step = String(r.step);
    input.value = String(value(d.key));
    if (d.hint) input.setAttribute('aria-describedby', `${id}-hint`);
    const out = wrap.querySelector('output')!;
    const show = () => {
      const v = Number(input.value);
      out.textContent = d.format ? d.format(v) : `${+v.toFixed(2)}${d.unit ? ' ' + d.unit : ''}`;
      input.setAttribute('aria-valuetext', out.textContent);
    };
    display.set(d.key, show);
    show();
    input.addEventListener('input', () => {
      show();
      onInput(d.key, Number(input.value));
    });
    wrap.appendChild(input);
    container.appendChild(wrap);
  }
}

/** Move a slider and update its display, without firing its input handler. */
export function setSliderValue(key: NumKey, value: number) {
  $<HTMLInputElement>(`p-${key}`).value = String(value);
  display.get(key)?.();
}
