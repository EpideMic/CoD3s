import './style.css';
import { buildModel, fileStem, type Model } from './core/pipeline';
import {
  DEFAULT_ERROR_CORRECTION,
  DEFAULT_PARAMS,
  RANGES,
  normalizeParams,
  printWarnings,
  snapNote,
  type CityParams,
  type ErrorCorrection,
} from './core/params';
import { meshToStl, stlByteLength } from './core/stl';
import { buildTiles, tileLayout, type TileLayout } from './core/tiles';
import { createZip } from './core/zip';
import { cityTo3mf } from './core/threemf';
import { randomSeed } from './core/rng';
import { buildWifi, parseWifi, type WifiSecurity } from './core/wifi';
import { CITY_DATA_ATTRIBUTION, CITY_STYLES, findCityStyle } from './core/cityStyles';
import { Viewer } from './ui/viewer';
import { decodeQrFromBlob } from './ui/image';

type NumKey = keyof typeof RANGES;
type Mode = 'text' | 'wifi';
interface SliderDef {
  key: NumKey;
  label: string;
  unit?: string;
  hint?: string;
  format?: (v: number) => string;
}

const pct = (v: number) => `${Math.round(v * 100)} %`;
const CITY_SLIDERS: SliderDef[] = [
  { key: 'minHeight', label: 'Min building height', unit: 'mm' },
  { key: 'maxHeight', label: 'Max building height', unit: 'mm' },
  { key: 'downtown', label: 'Downtown effect', format: pct, hint: 'taller in the centre, lower at the edges' },
  { key: 'maxBlockSize', label: 'Max block size', unit: 'squares', hint: 'largest building footprint' },
  { key: 'mergeChance', label: 'Block merging', format: pct, hint: 'how often squares join into bigger buildings' },
  { key: 'skyscraperChance', label: 'Skyscrapers', format: pct, hint: 'share of near-max-height towers' },
  { key: 'setbackChance', label: 'Setback towers', format: pct, hint: 'taller tower on top of a wider building' },
];
const PRINT_SLIDERS: SliderDef[] = [
  { key: 'baseThickness', label: 'Base thickness (black)', unit: 'mm' },
  { key: 'layerHeight', label: 'Layer height', unit: 'mm', hint: 'all heights snap to this grid' },
  { key: 'quietZone', label: 'Blank border', unit: 'squares', hint: 'plain margin scanners need: at least 2, 4 is standard' },
];
const ECL_ORDER: ErrorCorrection[] = ['L', 'M', 'Q', 'H'];
const ECL_NAME: Record<ErrorCorrection, string> = { L: 'Low', M: 'Medium', Q: 'High', H: 'Maximum' };
const DOWNLOAD_IDS = ['dl-tiles', 'dl-city', 'dl-3mf', 'dl-base', 'dl-buildings'];
/** Fix search: seeds tried per height step, height factor per step, max attempts. */
const FIX_SEEDS = 4;
const FIX_STEP = 0.85;
const FIX_MAX_TRIES = 28;
/** "Keep my towers": layouts tried at the current max height. */
const FIX_KEEP_TOWERS_TRIES = 12;
/** Phone held this many footprints above the model for the perspective check. */
const PHONE_DISTANCE = 2;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
/** Experimental 3MF export: the Experimental section's checkbox. */
const exp3mfOn = () => $<HTMLInputElement>('exp-3mf').checked;
const exp3mfHidden = () => (exp3mfOn() ? '' : ' hidden');

const state = {
  mode: 'text' as Mode,
  text: 'https://epidemic.github.io/CoD3s/',
  ecl: DEFAULT_ERROR_CORRECTION as ErrorCorrection,
  params: { ...DEFAULT_PARAMS, seed: randomSeed() } as CityParams,
  /** Target model width (mm); the module size is derived from it. */
  width: 99,
  /** Largest printable edge (mm); larger models are split into tiles. */
  maxPrint: 250,
  model: undefined as Model | undefined,
  tiles: undefined as TileLayout | undefined,
};

let viewer: Viewer | undefined;
try {
  viewer = new Viewer($('viewport'));
  if (import.meta.env.DEV) Object.assign(window, { viewer }); // inspect in the dev console
  // In the stacked (phone) layout the preview sits above the controls: let the page scroll through it.
  const stacked = window.matchMedia('(max-width: 860px)');
  const v = viewer;
  v.setScrollFriendly(stacked.matches);
  stacked.addEventListener('change', (e) => v.setScrollFriendly(e.matches));
} catch (e) {
  console.error(e);
  $('webgl-error').hidden = false;
}

function setMessage(text: string, kind: 'info' | 'error' | 'ok' = 'info') {
  const el = $('message');
  el.textContent = text;
  el.dataset.kind = kind;
}

function buildSliders(container: HTMLElement, defs: SliderDef[]) {
  for (const d of defs) {
    const r = RANGES[d.key];
    // The label names the slider itself; the visible value is mirrored into aria-valuetext
    // instead of a live <output>, so screen readers read "Max building height, 8.96 mm"
    // without announcing every step while dragging.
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
    input.value = String(state.params[d.key]);
    if (d.hint) input.setAttribute('aria-describedby', `${id}-hint`);
    const out = wrap.querySelector('output')!;
    const show = () => {
      const v = Number(input.value);
      out.textContent = d.format ? d.format(v) : `${+v.toFixed(2)}${d.unit ? ' ' + d.unit : ''}`;
      input.setAttribute('aria-valuetext', out.textContent);
    };
    show();
    input.addEventListener('input', () => {
      show();
      state.params = { ...state.params, [d.key]: Number(input.value) };
      // Keep min ≤ max visibly in sync.
      if (d.key === 'minHeight' && state.params.maxHeight < state.params.minHeight) syncSlider('maxHeight', state.params.minHeight);
      if (d.key === 'maxHeight' && state.params.minHeight > state.params.maxHeight) syncSlider('minHeight', state.params.maxHeight);
      markStale();
      schedule();
    });
    wrap.appendChild(input);
    container.appendChild(wrap);
  }
}

function syncSlider(key: NumKey, value: number) {
  const input = $<HTMLInputElement>(`p-${key}`);
  input.value = String(value);
  input.dispatchEvent(new Event('input'));
}

/** Let the buildings rise when the next model appears (first load, new layout, new upload). */
let animateNext = true;

/** Whether the user has typed into (or uploaded) the Wi-Fi fields; until then nothing is flagged. */
let wifiTouched = false;

let timer: number | undefined;
function schedule(delay = 120) {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => regenerate(false), delay);
}

/** Content from the active input mode; throws a user-facing message if incomplete. */
function currentContent(): string {
  if (state.mode === 'wifi') {
    return buildWifi({
      ssid: $<HTMLInputElement>('wifi-ssid').value,
      password: $<HTMLInputElement>('wifi-pass').value,
      security: $<HTMLSelectElement>('wifi-sec').value as WifiSecurity,
      hidden: $<HTMLInputElement>('wifi-hidden').checked,
    });
  }
  if (!state.text.trim()) throw new Error('Enter some content or upload a QR image.');
  return state.text;
}

/**
 * Mark the scan result and downloads as belonging to an outdated model, and say why:
 * either a rebuild is on its way or the input has to be fixed first.
 */
function markStale(reason: 'updating' | 'invalid' | 'incomplete' = 'updating') {
  const el = $('scan');
  el.classList.add('stale');
  el.dataset.state = 'stale';
  el.dataset.note = reason === 'updating' ? 'Updating preview…' : reason === 'invalid' ? 'Waiting for valid input' : 'Waiting for the Wi-Fi details';
  for (const id of DOWNLOAD_IDS) $<HTMLButtonElement>(id).disabled = true;
  const note = $('dl-note');
  note.hidden = false;
  note.textContent =
    reason === 'updating'
      ? 'Downloads unlock as soon as the preview is up to date.'
      : reason === 'invalid'
        ? 'Fix the highlighted input to unlock the downloads.'
        : 'Downloads unlock once the Wi-Fi details are filled in.';
  $('result').dataset.reason = reason;
  syncResult();
}

/**
 * The visible input(s) an error message is about, so they can be marked invalid. In Wi-Fi
 * mode a content error (e.g. "too big") is about the Wi-Fi fields, never the hidden textarea.
 */
function fieldsFor(message: string): HTMLElement[] {
  if (/network name/i.test(message)) return [$('wifi-ssid')];
  if (/Wi-Fi password/i.test(message)) return [$('wifi-pass')];
  if (/print size|printer bed/i.test(message)) return [$('max-print')];
  if (state.mode === 'wifi') {
    // Too much data: whichever of the two is long is the one to shorten.
    const ssid = $<HTMLInputElement>('wifi-ssid');
    const pass = $<HTMLInputElement>('wifi-pass');
    return pass.value.length >= ssid.value.length ? [pass] : [ssid];
  }
  return [$('text')];
}

function setInvalid(...fields: HTMLElement[]) {
  for (const el of document.querySelectorAll('[aria-invalid="true"]')) {
    el.removeAttribute('aria-invalid');
    el.setAttribute('aria-describedby', (el.getAttribute('aria-describedby') ?? '').replace(/\s*message\b/, '').trim());
  }
  for (const field of fields) {
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', `${field.getAttribute('aria-describedby') ?? ''} message`.trim());
  }
}

/**
 * Mirror the verdict onto the Result area: its state, and on phones the compact bar's one
 * primary action (Download when it scans, Fix it when it doesn't, Cancel while fixing).
 */
function syncResult() {
  const result = $('result');
  const scanState = $('scan').dataset.state ?? 'pending';
  result.dataset.state = fixing ? 'fixing' : scanState;
  const primary = $<HTMLButtonElement>('result-primary');
  const tiled = (state.tiles?.perAxis ?? 1) > 1;
  primary.hidden = false;
  primary.disabled = false;
  primary.dataset.action = '';
  if (fixing) {
    primary.textContent = fixProgress ? `Cancel (layout ${fixProgress})` : 'Cancel';
    primary.dataset.action = 'cancel';
  } else if (scanState === 'stale') {
    if (result.dataset.reason !== 'updating') primary.hidden = true;
    primary.textContent = 'Updating…';
    primary.disabled = true;
  } else if (scanState === 'warn' || scanState === 'fail') {
    primary.innerHTML = '<span aria-hidden="true">🛠</span> Fix it';
    primary.dataset.action = 'fix';
  } else if (scanState === 'ok' || (scanState === 'pending' && state.model)) {
    primary.innerHTML = $(tiled ? 'dl-tiles' : 'dl-city').innerHTML;
    primary.dataset.action = tiled ? 'tiles' : 'city';
  } else {
    primary.textContent = 'Checking…';
    primary.disabled = true;
  }
}

function setResultExpanded(open: boolean) {
  const result = $('result');
  const toggle = $('result-toggle');
  if (open) result.dataset.expanded = '';
  else delete result.dataset.expanded;
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? 'Hide details' : 'Details';
  if (open) $('scan').querySelector<HTMLElement>('.verdict')?.focus();
}

/** Build with the chosen EC level, falling back to lower levels if the content does not fit. */
function buildWithFallback(text: string, notes: string[], params: CityParams = state.params): Model {
  const levels = ECL_ORDER.slice(0, ECL_ORDER.indexOf(state.ecl) + 1).reverse();
  let lastError: unknown;
  for (const ecl of levels) {
    try {
      const model = capForCityStyle(buildModel(text, ecl, params, state.width), text, ecl, notes);
      if (ecl !== state.ecl) {
        notes.push(`Robustness lowered to ${ECL_NAME[ecl]} so the content fits.`);
        state.ecl = ecl;
        $<HTMLSelectElement>('ecl').value = ecl;
      }
      return model;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

/** Real-city styles stay within the slender-tower limit (SPEC F22) so they never show a print warning. */
const CITY_STYLE_MAX_RATIO = 4;

function capForCityStyle(model: Model, text: string, ecl: ErrorCorrection, notes: string[]): Model {
  const p = model.params;
  if (!findCityStyle(p.cityStyle)) return model;
  const L = p.layerHeight;
  const cap = Math.floor((CITY_STYLE_MAX_RATIO * p.moduleSize) / L + 1e-6) * L;
  if (p.maxHeight <= cap + 1e-9) return model;
  const capped = buildModel(text, ecl, normalizeParams({ ...p, maxHeight: Math.max(p.minHeight, cap) }), state.width);
  notes.push(`Towers kept at or below ${+capped.params.maxHeight.toFixed(2)} mm (${CITY_STYLE_MAX_RATIO}× the square size) so the city prints and scans well.`);
  return capped;
}

/** Last model a real-city style auto-fixed, so a fix that only improves things does not loop. */
let lastAutoFixKey = '';

/** Size fields whose typed value is out of range, with the message to show for them. */
const badSize = new Map<HTMLInputElement, string>();

function regenerate(refit: boolean, okMessage = '') {
  const notes: string[] = [];
  let model: Model;
  let tiles: TileLayout;
  const [bad] = badSize;
  if (bad) {
    setMessage(bad[1], 'error');
    setInvalid(bad[0]);
    markStale('invalid');
    return;
  }
  try {
    model = buildWithFallback(currentContent(), notes);
    tiles = tileLayout(model.city.size, model.params.moduleSize, state.maxPrint);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (state.mode === 'wifi' && !wifiTouched) {
      // A fresh, empty Wi-Fi form is not a mistake yet: ask for the details, flag nothing.
      setMessage('Enter the network name and password to build the Wi-Fi code.');
      setInvalid();
      markStale('incomplete');
      return;
    }
    setMessage(msg, 'error');
    setInvalid(...fieldsFor(msg));
    markStale('invalid');
    return;
  }
  setInvalid();
  state.model = model;
  state.tiles = tiles;
  const { meshes, params, qr, city } = model;
  // A city-style height cap is explained by its own note, not as layer snapping.
  const note = snapNote(findCityStyle(params.cityStyle) ? { ...state.params, maxHeight: params.maxHeight } : state.params, params);
  if (note) notes.push(note);
  if (Math.abs(meshes.footprint - state.width) > 0.05) {
    notes.push(
      `Width set to ${meshes.footprint.toFixed(1)} mm: the ${meshes.footprint > state.width ? 'smallest' : 'largest'} possible for this code ` +
        `(${RANGES.moduleSize.min}–${RANGES.moduleSize.max} mm per square).`,
    );
  }
  const sizeHint = contentSizeHint(qr.version, model.text);
  $('content-size').textContent = sizeHint.text;
  $('content-size').dataset.level = sizeHint.level;
  const tiled = tiles.perAxis > 1;
  $('dl-tiles').hidden = !tiled;
  $('dl-tiles-hint').hidden = !tiled;
  // The whole-model colour files don't fit the bed when tiled; each tile in the ZIP has its own.
  $('dl-multi').hidden = tiled;
  $('dl-single-caption').hidden = tiled;
  $('dl-friend').innerHTML = tiled
    ? 'Not printing yourself? Send the tiles ZIP to whoever prints it.'
    : 'Not printing yourself? Send the <i>STL · complete model</i> to whoever prints it.';
  $('dl-tiles').innerHTML = `<span aria-hidden="true">⬇</span> ${tiles.perAxis * tiles.perAxis} tiles (${tiles.perAxis} × ${tiles.perAxis}) · ZIP`;
  $('dl-city').classList.toggle('secondary', tiled);
  $('size-hint').textContent =
    (tiled
      ? `Too big for your printer: split into ${tiles.perAxis} × ${tiles.perAxis} tiles of up to ${tiles.maxEdge.toFixed(1)} mm (orange lines, tiles labelled A1, A2, …).`
      : 'Fits your printer in one piece.');
  setMessage([okMessage, ...notes].filter(Boolean).join(' '), okMessage ? 'ok' : 'info');
  for (const id of DOWNLOAD_IDS) $<HTMLButtonElement>(id).disabled = false;
  $('dl-note').hidden = true;

  if (viewer) {
    viewer.setModel(meshes.combined, params.baseThickness, meshes.footprint, meshes.height, refit, animateNext);
    animateNext = false;
    if (tiled) {
      viewer.setTiles(
        tiles.cuts.map((c) => c * params.moduleSize),
        meshes.footprint,
        params.baseThickness + 0.01,
        meshes.height + meshes.footprint * 0.03,
      );
    }
    closePhoneTest();
    const result = evaluate(model);
    setScan(result);
    // With a real-city style, find a layout that scans without the user having to press Fix it.
    const key = JSON.stringify([model.text, state.width, state.ecl, state.params]);
    const fixBtn = $('scan').querySelector<HTMLButtonElement>('[data-fix]');
    if (findCityStyle(params.cityStyle) && result.kind !== 'ok' && fixBtn && !fixing && key !== lastAutoFixKey) {
      lastAutoFixKey = key;
      void autoFix(false, fixBtn);
    }
  } else {
    setScan({ kind: 'pending', html: 'Scan check unavailable (no WebGL).' });
  }

  const layer = Math.round(params.baseThickness / params.layerHeight) + 1;
  const zTop = (params.baseThickness + params.layerHeight).toFixed(2);
  // What a maker needs to decide and print; everything else stays under "Technical details".
  const keyStats: [string, string][] = [
    ['Footprint', `${meshes.footprint.toFixed(1)} × ${meshes.footprint.toFixed(1)} mm`],
    ['Height', `${meshes.height.toFixed(2)} mm`],
    ['Print pieces', tiled ? `${tiles.perAxis} × ${tiles.perAxis} tiles, ≤ ${tiles.maxEdge.toFixed(1)} mm each` : '1'],
    ['Colour change', `layer ${layer} (Z = ${zTop} mm)`],
  ];
  const moreStats: [string, string][] = [
    ['QR code', `version ${qr.version} · ${ECL_NAME[qr.errorCorrection]} robustness`],
    ['Squares', `${qr.size} + 2×${params.quietZone} border = ${city.size} per side`],
    ['Square size', `${params.moduleSize.toFixed(2)} mm`],
    ['Buildings', `${city.blocks.length}`],
    ['Triangles', meshes.combined.triangleCount.toLocaleString('en-US')],
    ['STL size', `${(stlByteLength(meshes.combined.triangleCount) / 1048576).toFixed(2)} MB`],
  ];
  const list = (rows: [string, string][]) => rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  $('stats-key').innerHTML = list(keyStats);
  $('stats-more').innerHTML = list(moreStats);
  $('dl-city-hint').innerHTML =
    ($('scan').dataset.state === 'fail' ? "<b>Not recommended: this model won't scan.</b> " : '') +
    (tiled
      ? 'The whole model in one file, for checking. Print the tiles from the ZIP above.'
      : 'Print in black, then swap to white at the colour change: see <i>How to print</i>.');
  syncResult();
  $('print-hint').innerHTML =
    `<b>One filament at a time (no AMS):</b> slice with layer height <b>${params.layerHeight} mm</b> (first layer too). ` +
    `Start in black and add a colour change at <b>layer ${layer}</b>, shown as <b>Z = ${zTop} mm</b> ` +
    `(the first layer above the ${params.baseThickness.toFixed(2)} mm base). ` +
    `Bambu Studio / OrcaSlicer: right-click the layer slider → <i>Add color change</i>. ` +
    `PrusaSlicer: click <i>+</i> on the layer slider. Load white when the printer pauses.<br>` +
    `<b>Automatic colour switching (AMS / MMU):</b> ` +
    `<span data-exp-3mf${exp3mfHidden()}>open the <i>3MF</i>: base and buildings load as one object with two parts; ` +
    `in Bambu Studio they are already on filaments 1 and 2 (load black into 1, white into 2). ` +
    `Bambu Studio warns that the file is not from Bambu Lab: that is expected (click OK if asked). Alternatively, </span>` +
    `import the <i>base</i> and <i>buildings</i> STLs together, ` +
    `answer <i>Yes</i> to “load as a single object with multiple parts”, then assign black and white.` +
    (tiled
      ? `<br><b>Tiles:</b> the ZIP holds city/base/buildings STLs<span data-exp-3mf${exp3mfHidden()}> and a multi-colour 3MF</span> per tile plus <i>layout.txt</i>. Row A is the top edge ` +
        `(as the code is read), column 1 the left edge. Print each tile, then glue them edge to edge on a flat surface.`
      : '');
}

/** QR versions up to this one are small and scan easily; above DENSE_VERSION we warn. */
const EASY_VERSION = 4;
const DENSE_VERSION = 7;

/**
 * Live feedback under the content: how big the code got and, once it gets dense, why and
 * how to shorten it. Longer content means more, smaller squares, which scan less reliably
 * and leave less room between towers.
 */
function contentSizeHint(version: number, text: string): { level: 'ok' | 'info' | 'warn'; text: string } {
  if (version <= EASY_VERSION) return { level: 'ok', text: 'Small and easy to scan.' };
  const isUrl = /^https?:\/\//i.test(text);
  const tracking = isUrl && /[?&](utm_|fbclid|gclid)/i.test(text) ? ' Tracking parameters (utm_…) add a lot of length.' : '';
  const shorter = isUrl
    ? 'A shorter link, for example a short redirect on your own domain, needs fewer, bigger squares and scans more reliably.'
    : parseWifi(text)
      ? 'A shorter network name or password makes the code smaller.'
      : 'Shorter text needs fewer, bigger squares and scans more reliably.';
  return version <= DENSE_VERSION
    ? { level: 'info', text: `Getting dense.${tracking} ${shorter}` }
    : { level: 'warn', text: `Dense code: small squares, and tall towers hide more streets.${tracking} ${shorter}` };
}

interface ScanResult {
  kind: 'ok' | 'warn' | 'fail' | 'pending';
  html: string;
}

function setScan({ kind, html }: ScanResult) {
  const el = $('scan');
  el.className = `scan ${kind}`;
  el.dataset.state = kind;
  el.innerHTML = `<div class="scan-body">${html}</div>`;
  el.querySelector('.verdict')?.setAttribute('tabindex', '-1');
  announceScan(kind, el.textContent ?? '');
  syncResult();
}

const SCAN_ANNOUNCEMENT: Record<Exclude<ScanResult['kind'], 'pending'>, string> = {
  ok: 'Scan check: scans from above and for a phone held close.',
  warn: 'Scan check: scans only from straight above. A phone held close may struggle. Fix it is available.',
  fail: "Scan check: won't scan. Do not print this. Fix it is available.",
};
let lastAnnouncement = '';
/** The visible card is re-rendered on every change; screen readers only hear when the verdict changes. */
function announceScan(kind: ScanResult['kind'], text: string) {
  const msg = kind === 'pending' ? text : SCAN_ANNOUNCEMENT[kind];
  if (msg === lastAnnouncement) return;
  lastAnnouncement = msg;
  $('scan-live').textContent = msg;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Readable description of decoded content; Wi-Fi payloads are summarised without the password. */
function describe(text: string): string {
  const w = parseWifi(text);
  if (!w) return escapeHtml(text);
  return `Wi-Fi “${escapeHtml(w.ssid)}” (${w.security === 'nopass' ? 'open' : w.security}${w.hidden ? ', hidden' : ''})`;
}

const FIX_NOTE =
  '<p class="fix-note"><b>Fix it</b> tries new layouts first and lowers the towers only if that is not enough. ' +
  '<b>Keep my towers</b> only tries new layouts at the current height.</p>';
const FIX_BUTTONS =
  '<button type="button" class="fix" data-fix><span aria-hidden="true">🛠</span> Fix it</button>' +
  '<button type="button" class="secondary fix" data-fix-layouts>Keep my towers, new layouts only</button>';
const PHONE_TEST_BUTTON =
  '<button type="button" class="secondary fix" data-phone-test><span aria-hidden="true">📱</span> Test with your phone</button>';

/**
 * Render the top-down and simulated-phone checks for a model (SPEC F20) as one verdict card:
 * a headline (Scans ✓ / Scans only from straight above ⚠ / Won't scan ✗), the issues behind
 * it, including print warnings, and the actions that can help.
 */
function evaluate(model: Model): ScanResult {
  const { meshes, params, city, text } = model;
  try {
    const top = viewer!.scanCheck(meshes.combined, params.baseThickness, meshes.footprint, city.size);
    const phone = viewer!.scanCheck(meshes.combined, params.baseThickness, meshes.footprint, city.size, {
      height: meshes.height - params.baseThickness,
      distanceFactor: PHONE_DISTANCE,
    });
    const phoneCm = ((meshes.footprint * PHONE_DISTANCE) / 10).toFixed(0);
    const topOk = top?.text === text && top.upright;
    const phoneOk = phone?.text === text && phone.upright;
    const issues: string[] = [];
    let kind: ScanResult['kind'];
    let head: string;
    if (topOk) {
      kind = phoneOk ? 'ok' : 'warn';
      head = phoneOk ? 'Scans ✓' : 'Scans only from straight above ⚠';
      if (!phoneOk) {
        issues.push(
          `<li data-issue="phone">A phone held about ${phoneCm} cm above can't read it: tall towers hide streets in perspective. ` +
            `Scanning straight down from farther away should still work.</li>`,
        );
      }
    } else {
      kind = 'fail';
      head = "Won't scan ✗ · don't print this";
      issues.push(
        top && top.text === text
          ? '<li data-issue="top">From above the code reads mirrored or rotated.</li>'
          : top
            ? `<li data-issue="top">From above it decodes to “${describe(top.text)}” instead.</li>`
            : `<li data-issue="top">From above the code can't be decoded.</li>`,
      );
    }
    for (const w of printWarnings(params)) issues.push(`<li data-issue="print">${escapeHtml(w)}</li>`);
    const content = topOk
      ? `<div class="sub">Reads as <span id="scan-text">${describe(text)}</span>` +
        (phoneOk ? `, also for a phone held about ${phoneCm} cm above.` : ' from straight above.') +
        '</div>'
      : '';
    const fixable = kind !== 'ok';
    return {
      kind,
      html:
        `<div class="verdict">${head}</div>${content}` +
        (issues.length ? `<ul class="issues">${issues.join('')}</ul>` : '') +
        (fixable ? FIX_NOTE : '') +
        `<div class="scan-actions">${fixable ? FIX_BUTTONS : ''}${topOk ? PHONE_TEST_BUTTON : ''}</div>`,
    };
  } catch (e) {
    console.error(e);
    return { kind: 'pending', html: 'Scan check failed to run in this browser.' };
  }
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Search for a variant that passes both scan checks (SPEC F20a): first new seeds at the
 * current max height, then progressively lower max heights. Stops if the user changes input.
 */
let fixing = false;
let fixCancelled = false;
/** "n/N" while Fix it searches, for the compact bar. */
let fixProgress = '';

async function autoFix(keepTowers: boolean, clicked: HTMLButtonElement) {
  if (fixing) return;
  fixing = true;
  fixCancelled = false;
  syncResult();
  try {
    await searchFix(keepTowers, clicked);
  } finally {
    fixing = false;
    fixProgress = '';
    syncResult();
  }
}

async function searchFix(keepTowers: boolean, clicked: HTMLButtonElement) {
  const start = state.model;
  if (!start || !viewer) return;
  const startParams = state.params;
  const startText = state.text;
  const startWidth = state.width;
  const startedFailing = $('scan').dataset.state === 'fail';
  const { minHeight, maxHeight } = start.params;
  let content: string;
  try {
    content = currentContent();
  } catch {
    return;
  }
  for (const btn of $('scan').querySelectorAll<HTMLButtonElement>('.scan-actions button')) btn.disabled = true;
  $('scan').querySelector('.scan-actions')?.insertAdjacentHTML('beforeend', '<button type="button" class="secondary fix" data-cancel>Cancel</button>');
  const maxTries = keepTowers ? FIX_KEEP_TOWERS_TRIES : FIX_MAX_TRIES;
  const progress = (n: number, height: number) => {
    const label = `Trying layout ${n}/${maxTries} · towers ≤ ${+height.toFixed(2)} mm…`;
    const inCard = clicked.closest('#scan') ? clicked : $('scan').querySelector<HTMLButtonElement>('[data-fix]');
    if (inCard) inCard.textContent = label;
    fixProgress = `${n}/${maxTries}`;
    syncResult();
  };
  let tries = 0;
  let found: CityParams | undefined;
  let fallback: CityParams | undefined; // a "warn" variant when starting from a failure
  let h = maxHeight;
  const perStep = keepTowers ? maxTries : FIX_SEEDS;
  while (tries < maxTries && !found) {
    for (let k = 0; k < perStep && tries < maxTries && !found; k++, tries++) {
      await nextFrame();
      if (state.params !== startParams || state.text !== startText || state.width !== startWidth) return;
      if (fixCancelled) {
        setScan(evaluate(start));
        setMessage('Fix it cancelled. Nothing was changed.');
        return;
      }
      const candidate = normalizeParams({ ...startParams, maxHeight: h, seed: randomSeed() });
      progress(tries + 1, candidate.maxHeight);
      const r = evaluate(buildWithFallback(content, [], candidate));
      if (r.kind === 'ok') found = candidate;
      else if (r.kind === 'warn') fallback ??= candidate;
    }
    if (keepTowers || h <= minHeight + 1e-9) break;
    h = Math.max(minHeight, h * FIX_STEP);
  }
  const pick = found ?? (startedFailing ? fallback : undefined);
  if (!pick) {
    setScan(evaluate(start));
    setMessage(
      keepTowers
        ? `No layout at this tower height scans for the simulated phone in ${tries} tries. Use Fix it to also lower the towers, or make the model wider.`
        : `No fully scannable variant found in ${tries} tries. Try a larger model width, fewer skyscrapers or a lower max height.`,
      'error',
    );
    return;
  }
  state.params = { ...startParams, maxHeight: pick.maxHeight, seed: pick.seed };
  $<HTMLInputElement>('seed').value = pick.seed;
  const maxEl = $<HTMLInputElement>('p-maxHeight');
  maxEl.value = String(pick.maxHeight);
  const maxText = `${+pick.maxHeight.toFixed(2)} mm`;
  maxEl.parentElement!.querySelector('output')!.textContent = maxText;
  maxEl.setAttribute('aria-valuetext', maxText);
  const lowered = pick.maxHeight < maxHeight - 1e-9;
  regenerate(
    false,
    `${found ? 'Fixed ✓' : 'Improved:'} new layout (code ${pick.seed})` +
      (lowered ? `, max height lowered from ${maxHeight} to ${pick.maxHeight} mm.` : '.'),
  );
}

let phoneTestOpener: HTMLElement | undefined;

/** Show the 3D city as a still picture from exactly above, so a real phone can scan it off the screen. */
function openPhoneTest(opener: HTMLElement) {
  const m = state.model;
  // A still picture of the real 3D model from straight above: upright, no tilt, and
  // nothing to drag, so the phone sees exactly what it would see over the print.
  if (!m || !viewer || !viewer.drawTopView($<HTMLCanvasElement>('phone-canvas'), PHONE_DISTANCE)) return;
  phoneTestOpener = opener;
  $('phone-test').hidden = false;
  setBehindDialogInert(true);
  $('phone-test-close').focus();
}

function closePhoneTest() {
  const el = $('phone-test');
  if (el.hidden) return;
  el.hidden = true;
  setBehindDialogInert(false);
  if (phoneTestOpener?.isConnected) phoneTestOpener.focus();
  phoneTestOpener = undefined;
}

/** The phone test is modal: everything behind it is taken out of focus and the a11y tree. */
function setBehindDialogInert(on: boolean) {
  for (const el of document.querySelectorAll<HTMLElement>('.panel, #result, .stage > :not(#phone-test)')) el.inert = on;
}

/** Keep Tab / Shift+Tab inside the open phone test dialog. */
function trapDialogFocus(e: KeyboardEvent) {
  const dialog = $('phone-test');
  if (e.key !== 'Tab' || dialog.hidden) return;
  const items = [...dialog.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : i === items.length - 1 ? 0 : i + 1;
  e.preventDefault();
  items[next].focus();
}
document.addEventListener('keydown', trapDialogFocus);

function save(data: BlobPart, type: string, name: string) {
  const blob = new Blob([data], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  setMessage(`Saved ${name} (${(blob.size / 1048576).toFixed(2)} MB)`, 'ok');
}

function download(kind: 'city' | 'base' | 'buildings') {
  const m = state.model;
  if (!m) return;
  const mesh = kind === 'city' ? m.meshes.combined : kind === 'base' ? m.meshes.base : m.meshes.buildings;
  // The header deliberately omits the QR content (it may contain a Wi-Fi password).
  save(meshToStl(mesh, `CoD3s QR skyline ${kind}`), 'model/stl', `${fileStem(m.text)}-${kind}.stl`);
}

function download3mf() {
  const m = state.model;
  if (!m) return;
  save(cityTo3mf(m.meshes), 'model/3mf', `${fileStem(m.text)}-multi.3mf`);
}

function downloadTiles() {
  const m = state.model;
  const layout = state.tiles;
  if (!m || !layout) return;
  const stem = fileStem(m.text);
  const tiles = buildTiles(m.city, m.params, layout);
  const n = layout.perAxis;
  const lines = [
    `CoD3s QR skyline: ${n} x ${n} tiles, ${m.meshes.footprint.toFixed(1)} mm overall.`,
    'Row A is the top edge when the code is read from above; column 1 is the left edge.',
    `Colour change: layer ${Math.round(m.params.baseThickness / m.params.layerHeight) + 1} ` +
      `at Z = ${(m.params.baseThickness + m.params.layerHeight).toFixed(2)} mm (layer height ${m.params.layerHeight} mm).`,
    '',
  ];
  for (let r = 0; r < n; r++) lines.push(tiles.slice(r * n, (r + 1) * n).map((t) => t.name.padEnd(4)).join(' '));
  lines.push('');
  const entries = [];
  for (const t of tiles) {
    lines.push(`${t.name}: ${t.meshes.footprint.toFixed(1)} x ${t.meshes.depth.toFixed(1)} mm`);
    for (const kind of ['city', 'base', 'buildings'] as const) {
      const mesh = kind === 'city' ? t.meshes.combined : kind === 'base' ? t.meshes.base : t.meshes.buildings;
      entries.push({ name: `${stem}-${t.name}-${kind}.stl`, data: new Uint8Array(meshToStl(mesh, `CoD3s QR skyline tile ${t.name} ${kind}`)) });
    }
    if (exp3mfOn()) entries.push({ name: `${stem}-${t.name}-multi.3mf`, data: cityTo3mf(t.meshes, `CoD3s QR skyline tile ${t.name}`) });
  }
  entries.unshift({ name: 'layout.txt', data: new TextEncoder().encode(lines.join('\r\n') + '\r\n') });
  save(createZip(entries), 'application/zip', `${stem}-tiles.zip`);
}

function setMode(mode: Mode) {
  state.mode = mode;
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) r.checked = r.value === mode;
  $('text-field').hidden = mode !== 'text';
  $('wifi-fields').hidden = mode !== 'wifi';
}

let imageRequest = 0;
async function handleImage(blob: Blob) {
  const id = ++imageRequest;
  setMessage('Reading QR code…');
  try {
    const res = await decodeQrFromBlob(blob);
    if (id !== imageRequest) return; // superseded by a newer upload
    const wifi = parseWifi(res.text);
    if (wifi) {
      $<HTMLInputElement>('wifi-ssid').value = wifi.ssid;
      $<HTMLInputElement>('wifi-pass').value = wifi.password;
      $<HTMLSelectElement>('wifi-sec').value = wifi.security;
      $<HTMLInputElement>('wifi-hidden').checked = wifi.hidden;
      wifiTouched = true;
    }
    setMode(wifi ? 'wifi' : 'text');
    // A Wi-Fi payload goes only into the Wi-Fi fields (password masked); copying it into the
    // Link / text box would show the password in plain text after a tab switch.
    if (!wifi) {
      state.text = res.text;
      $<HTMLTextAreaElement>('text').value = res.text;
    }
    animateNext = true;
    regenerate(true, 'QR code decoded ✓ The model uses a freshly generated code with the same content.');
  } catch (e) {
    if (id === imageRequest) setMessage(e instanceof Error ? e.message : String(e), 'error');
  }
}

// --- wiring ---------------------------------------------------------------
buildSliders($('city-controls'), CITY_SLIDERS);
buildSliders($('print-controls'), PRINT_SLIDERS);

const textEl = $<HTMLTextAreaElement>('text');
textEl.value = state.text;
textEl.addEventListener('input', () => {
  state.text = textEl.value;
  markStale();
  schedule(350);
});
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  r.addEventListener('change', () => {
    setMode(r.value as Mode);
    regenerate(false);
  });
}
for (const id of ['wifi-ssid', 'wifi-pass', 'wifi-sec', 'wifi-hidden']) {
  $(id).addEventListener(id === 'wifi-ssid' || id === 'wifi-pass' ? 'input' : 'change', () => {
    wifiTouched = true;
    markStale();
    schedule(350);
  });
}

const passEl = $<HTMLInputElement>('wifi-pass');
const passToggle = $<HTMLButtonElement>('wifi-pass-toggle');
passToggle.addEventListener('click', () => {
  const show = passEl.type === 'password';
  passEl.type = show ? 'text' : 'password';
  passToggle.textContent = show ? 'Hide' : 'Show';
});

const eclEl = $<HTMLSelectElement>('ecl');
eclEl.value = state.ecl;
eclEl.addEventListener('change', () => {
  state.ecl = eclEl.value as ErrorCorrection;
  regenerate(false);
});

const qzEl = $<HTMLSelectElement>('quietZoneStyle');
qzEl.value = state.params.quietZoneStyle;
qzEl.addEventListener('change', () => {
  state.params = { ...state.params, quietZoneStyle: normalizeParams({ quietZoneStyle: qzEl.value as CityParams['quietZoneStyle'] }).quietZoneStyle };
  regenerate(false);
});

const styleEl = $<HTMLSelectElement>('cityStyle');
for (const s of CITY_STYLES) styleEl.add(new Option(s.name, s.id));
styleEl.value = state.params.cityStyle;
function showStyleNote() {
  const s = findCityStyle(state.params.cityStyle);
  const note = $('city-style-note');
  note.hidden = !s;
  if (s) {
    const top = s.landmarks.slice(0, 3).map((l) => `${l.name} (${l.heightM} m)`).join(', ');
    note.textContent = `${s.sizeKm} × ${s.sizeKm} km, north at the top as the code is read. Tallest: ${top}. ` +
      `Downtown effect and Skyscrapers are not used. ${CITY_DATA_ATTRIBUTION}`;
  }
  for (const k of ['downtown', 'skyscraperChance'] as const) $<HTMLInputElement>(`p-${k}`).disabled = !!s;
}
showStyleNote();

// Experimental: real-world city styles are off by default and come with a disclaimer.
const expCityEl = $<HTMLInputElement>('exp-city-styles');
function applyExperimentalCities() {
  const on = expCityEl.checked;
  $('city-style-field').hidden = !on;
  $('exp-city-disclaimer').hidden = !on;
  if (!on && findCityStyle(state.params.cityStyle)) {
    styleEl.value = 'generic';
    state.params = { ...state.params, cityStyle: 'generic' };
    showStyleNote();
    regenerate(false);
  }
}
expCityEl.checked = false;
applyExperimentalCities();
expCityEl.addEventListener('change', applyExperimentalCities);

// Experimental: the multi-colour 3MF download is on by default and comes with a disclaimer.
function applyExperimental3mf() {
  const on = exp3mfOn();
  $('dl-3mf-field').hidden = !on;
  $('exp-3mf-disclaimer').hidden = !on;
  for (const el of document.querySelectorAll<HTMLElement>('[data-exp-3mf]')) el.hidden = !on;
}
$<HTMLInputElement>('exp-3mf').checked = true;
applyExperimental3mf();
$('exp-3mf').addEventListener('change', applyExperimental3mf);

// Experimental: windows and doors cut into the walls; off by default, with a disclaimer.
const expFacadesEl = $<HTMLInputElement>('exp-facades');
function applyExperimentalFacades(rebuild: boolean) {
  const on = expFacadesEl.checked;
  $('exp-facades-disclaimer').hidden = !on;
  if (state.params.facades === on) return;
  state.params = { ...state.params, facades: on };
  if (rebuild) regenerate(false);
}
expFacadesEl.checked = false;
applyExperimentalFacades(false);
expFacadesEl.addEventListener('change', () => applyExperimentalFacades(true));

styleEl.addEventListener('change', () => {
  animateNext = true;
  state.params = { ...state.params, cityStyle: normalizeParams({ cityStyle: styleEl.value }).cityStyle };
  showStyleNote();
  regenerate(false);
});

const seedEl = $<HTMLInputElement>('seed');
seedEl.value = state.params.seed;
seedEl.addEventListener('input', () => {
  state.params = { ...state.params, seed: seedEl.value };
  markStale();
  schedule(250);
});
$('reroll').addEventListener('click', () => {
  animateNext = true;
  seedEl.value = randomSeed();
  state.params = { ...state.params, seed: seedEl.value };
  regenerate(false);
});

const fileEl = $<HTMLInputElement>('file');
fileEl.addEventListener('change', () => {
  const f = fileEl.files?.[0];
  if (f) void handleImage(f);
  fileEl.value = '';
});
const drop = $('dropzone');
drop.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileEl.click();
  }
});
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  const f = e.dataTransfer?.files?.[0];
  if (f) void handleImage(f);
});
document.addEventListener('paste', (e) => {
  const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'));
  const f = item?.getAsFile();
  if (f) {
    e.preventDefault();
    void handleImage(f);
  }
});

$('dl-city').addEventListener('click', () => download('city'));
$('dl-tiles').addEventListener('click', downloadTiles);
$('scan').addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  if (target.closest('[data-phone-test]')) openPhoneTest(target.closest('button')!);
  else if (target.closest('[data-cancel]')) fixCancelled = true;
  else if (target.closest('[data-fix-layouts]')) void autoFix(true, target.closest('button')!);
  else if (target.closest('[data-fix]')) void autoFix(false, target.closest('button')!);
});
for (const [id, key, label] of [
  ['width', 'width', 'Model width'],
  ['max-print', 'maxPrint', 'Printer bed size'],
] as const) {
  const el = $<HTMLInputElement>(id);
  el.value = String(state[key]);
  el.addEventListener('input', () => {
    if (!el.value) return; // still typing
    const v = Number(el.value);
    const min = Number(el.min);
    const max = Number(el.max);
    if (!Number.isFinite(v) || v < min || v > max) {
      // Don't silently keep building with the old value while the field shows another one.
      badSize.set(el, `${label} must be between ${min} and ${max} mm.`);
      markStale();
      schedule(300);
      return;
    }
    badSize.delete(el);
    state[key] = v;
    syncPresets();
    markStale();
    schedule(300);
  });
}
const presets = [...document.querySelectorAll<HTMLButtonElement>('[data-width]')];
function syncPresets() {
  for (const b of presets) b.setAttribute('aria-pressed', String(Number(b.dataset.width) === state.width));
}
for (const b of presets) {
  b.addEventListener('click', () => {
    state.width = Number(b.dataset.width);
    badSize.delete($<HTMLInputElement>('width'));
    $<HTMLInputElement>('width').value = String(state.width);
    syncPresets();
    regenerate(false);
  });
}
syncPresets();
$('dl-3mf').addEventListener('click', download3mf);
$('dl-base').addEventListener('click', () => download('base'));
$('dl-buildings').addEventListener('click', () => download('buildings'));
$('view-perspective').addEventListener('click', () => viewer?.view('perspective'));
$('view-top').addEventListener('click', () => viewer?.view('top'));
$('phone-test-close').addEventListener('click', closePhoneTest);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('phone-test').hidden) closePhoneTest();
  else if ($('result').dataset.expanded !== undefined) {
    setResultExpanded(false);
    $('result-toggle').focus();
  }
});
$('result-toggle').addEventListener('click', () => setResultExpanded($('result').dataset.expanded === undefined));
$('result-primary').addEventListener('click', () => {
  const primary = $<HTMLButtonElement>('result-primary');
  const action = primary.dataset.action;
  if (action === 'cancel') fixCancelled = true;
  else if (action === 'fix') void autoFix(false, primary);
  else if (action === 'tiles') $('dl-tiles').click();
  else if (action === 'city') $('dl-city').click();
});
if (viewer) {
  viewer.onViewChange = (kind) => {
    $('view-perspective').setAttribute('aria-pressed', String(kind === 'perspective'));
    $('view-top').setAttribute('aria-pressed', String(kind === 'top'));
  };
}

regenerate(true);
