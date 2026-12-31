/** UI wiring: input handlers update the state, rebuild the model and render. */
import './style.css';
import { buildModelWithFallback, fileStem, type Model } from './core/pipeline';
import {
  DEFAULT_ERROR_CORRECTION,
  DEFAULT_PARAMS,
  RANGES,
  normalizeParams,
  type CityParams,
  type ErrorCorrection,
} from './core/params';
import { tileLayout, type TileLayout } from './core/tiles';
import { cityTo3mf } from './core/threemf';
import { stlFor, tilesZip, type StlKind } from './core/export';
import { randomSeed } from './core/rng';
import { buildWifi, needsExtraWifiLogin, parseWifi, type WifiSecurity } from './core/wifi';
import { CITY_DATA_ATTRIBUTION, CITY_STYLES, findCityStyle } from './core/cityStyles';
import { InputError } from './core/errors';
import { parseDecimal } from './core/util';
import { searchFix } from './core/fixSearch';
import { Viewer } from './ui/viewer';
import { decodeQrFromBlob } from './ui/image';
import { PHONE_DISTANCE, checkScan } from './ui/scan';
import { saveFile } from './ui/download';
import { $ } from './ui/dom';
import { buildSliders, setSliderValue, type NumKey, type SliderDef } from './ui/sliders';
import { closePhoneTest, initPhoneTest, isPhoneTestOpen, openPhoneTest } from './ui/phoneTest';
import type { AppState, Mode, StaleReason } from './ui/state';
import {
  markInvalid,
  renderContentNotes,
  renderDownloads,
  renderExperimental,
  renderFixRunning,
  renderPrintHint,
  renderResult,
  renderScan,
  renderStale,
  renderStats,
  setResultExpanded,
  showMessage,
} from './ui/render';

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

const state: AppState = {
  mode: 'text',
  text: 'https://epidemic.github.io/CoD3s/',
  ecl: DEFAULT_ERROR_CORRECTION,
  params: { ...DEFAULT_PARAMS, seed: randomSeed() },
  width: 99,
  maxPrint: 250,
  expCityStyles: false,
  exp3mf: true,
  wifiTouched: false,
  sizeErrors: new Map(),
  webgl: true,
  graphicsLost: false,
  fix: { running: false, progress: '' },
  animateNext: true,
  autoFixPending: true,
};

let viewer: Viewer | undefined;
try {
  viewer = new Viewer($('viewport'));
  if (import.meta.env.DEV) Object.assign(window, { viewer, state }); // inspect in the dev console
  // In the stacked (phone) layout the preview sits above the controls: let the page scroll through it.
  const stacked = window.matchMedia('(max-width: 860px)');
  const v = viewer;
  v.setScrollFriendly(stacked.matches);
  stacked.addEventListener('change', (e) => v.setScrollFriendly(e.matches));
} catch (e) {
  console.error(e);
  state.webgl = false;
  $('webgl-error').hidden = false;
}

// --- input changes ----------------------------------------------------------

/** The running Fix it search (any input change aborts it) and image upload (new content aborts it). */
let fixRun: AbortController | undefined;
let imageRun: AbortController | undefined;

/**
 * Call on every change to what the model depends on: it stops a running Fix it (its result
 * would be for the old input) and lets a real-city style auto-fix the new model once.
 */
function inputChanged() {
  fixRun?.abort('input');
  state.autoFixPending = true;
}

/** Call when the user enters content: a picture still being read must not replace it. */
function contentEntered() {
  imageRun?.abort();
}

function markStale(reason: StaleReason = 'updating') {
  state.stale = reason;
  renderStale(state);
}

let timer: number | undefined;
function schedule(delay = 120) {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => regenerate(false), delay);
}

/** An input the user is typing into or dragging: rebuild after a pause. */
function edited(delay: number) {
  inputChanged();
  markStale();
  schedule(delay);
}

/** An input that changes in one step (select, button, checkbox): rebuild now. */
function changed() {
  inputChanged();
  regenerate(false);
}

// --- building the model -------------------------------------------------------

/** Content from the active input mode; throws an InputError if incomplete. */
function currentContent(): string {
  if (state.mode === 'wifi') {
    return buildWifi({
      ssid: $<HTMLInputElement>('wifi-ssid').value,
      password: $<HTMLInputElement>('wifi-pass').value,
      security: $<HTMLSelectElement>('wifi-sec').value as WifiSecurity,
      hidden: $<HTMLInputElement>('wifi-hidden').checked,
    });
  }
  if (!state.text.trim()) throw new InputError('Enter some content or upload a QR image.', 'content');
  return state.text.trim(); // spaces and line breaks around it are never meant
}

/** The visible input(s) an error is about. Content errors in Wi-Fi mode are about the Wi-Fi fields. */
function fieldsFor(e: unknown): HTMLElement[] {
  const field = e instanceof InputError ? e.field : 'content';
  if (field === 'ssid') return [$('wifi-ssid')];
  if (field === 'password') return [$('wifi-pass')];
  if (field === 'maxPrint') return [$('max-print')];
  if (field === 'width') return [$('width')];
  if (state.mode === 'wifi') {
    // Too much data: whichever of the two is long is the one to shorten.
    const ssid = $<HTMLInputElement>('wifi-ssid');
    const pass = $<HTMLInputElement>('wifi-pass');
    return pass.value.length >= ssid.value.length ? [pass] : [ssid];
  }
  return [$('text')];
}

function showInputError(e: unknown) {
  showMessage(e instanceof Error ? e.message : String(e), 'error');
  markInvalid(...fieldsFor(e));
  markStale('invalid');
}

function regenerate(refit: boolean, okMessage = '') {
  window.clearTimeout(timer); // this rebuild covers a scheduled one, which could otherwise cut into Fix it
  const [sizeError] = state.sizeErrors.values();
  if (sizeError) return showInputError(sizeError);
  let model: Model;
  let tiles: TileLayout;
  try {
    model = buildModelWithFallback(currentContent(), state.ecl, state.params, state.width);
    tiles = tileLayout(model.city.size, model.params.moduleSize, state.maxPrint);
  } catch (e) {
    if (state.mode === 'wifi' && !state.wifiTouched) {
      // A fresh, empty Wi-Fi form is not a mistake yet: ask for the details, flag nothing.
      showMessage('Enter the network name and password to build the Wi-Fi code.');
      markInvalid();
      markStale('incomplete');
      return;
    }
    return showInputError(e);
  }
  markInvalid();
  state.model = model;
  state.tiles = tiles;
  state.stale = undefined;
  // Show the level that was used, but keep the user's choice in state.ecl: if the content did not
  // fit at that level, shorter content gets it back.
  $<HTMLSelectElement>('ecl').value = model.qr.errorCorrection;
  const { meshes, params } = model;
  const notes = [...model.notes];
  if (Math.abs(meshes.footprint - state.width) > 0.05) {
    notes.push(
      `Width set to ${meshes.footprint.toFixed(1)} mm: the ${meshes.footprint > state.width ? 'smallest' : 'largest'} possible for this code ` +
        `(${RANGES.moduleSize.min}–${RANGES.moduleSize.max} mm per square).`,
    );
  }
  renderContentNotes(state);
  renderDownloads(state);
  showMessage([okMessage, ...notes].filter(Boolean).join(' '), okMessage ? 'ok' : 'info');

  if (viewer) {
    viewer.setModel(meshes.combined, params.baseThickness, meshes.footprint, meshes.height, refit, state.animateNext);
    state.animateNext = false;
    if (tiles.perAxis > 1) {
      viewer.setTiles(
        tiles.cuts.map((c) => c * params.moduleSize),
        meshes.footprint,
        params.baseThickness + 0.01,
        meshes.height + meshes.footprint * 0.03,
      );
    }
    closePhoneTest();
    state.verdict = checkScan(viewer, model);
  } else {
    state.verdict = null;
  }
  renderScan(state);
  renderStats(state);
  renderPrintHint(state);

  // With a real-city style, find a layout that scans without the user having to press Fix it.
  if (state.autoFixPending && findCityStyle(params.cityStyle) && state.verdict && state.verdict.kind !== 'ok' && !state.fix.running) {
    state.autoFixPending = false;
    void runFix(false, $('scan').querySelector<HTMLButtonElement>('[data-fix]'));
  }
}

// --- Fix it -------------------------------------------------------------------

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/**
 * Run the Fix it search on the shown model and apply what it finds. `clicked` is the button
 * that started it; inside the verdict card it shows the progress.
 */
async function runFix(keepTowers: boolean, clicked: HTMLElement | null) {
  const start = state.model;
  const v = viewer;
  if (state.fix.running || state.stale || !start || !v || v.contextLost) return;
  const run = (fixRun = new AbortController());
  const startParams = state.params;
  const label = clicked?.closest('#scan') ? clicked : $('scan').querySelector<HTMLButtonElement>('[data-fix]');
  state.fix = { running: true, progress: '' };
  renderFixRunning();
  renderResult(state);
  try {
    const res = await searchFix({
      start,
      params: startParams,
      width: state.width,
      keepTowers,
      acceptWarn: state.verdict?.kind === 'fail',
      evaluate: (m) => checkScan(v, m)?.kind ?? 'fail',
      signal: run.signal,
      pause: nextFrame,
      onTry: (n, maxTries, height) => {
        if (label) label.textContent = `Trying layout ${n}/${maxTries} · towers ≤ ${+height.toFixed(2)} mm…`;
        state.fix.progress = `${n}/${maxTries}`;
        renderResult(state);
      },
    });
    if (!res) {
      // Changed input rebuilds by itself; a cancel puts the card back as it was.
      if (run.signal.reason === 'cancel') {
        renderScan(state);
        showMessage('Fix it cancelled. Nothing was changed.');
      }
      return;
    }
    const { pick, fixed, tries } = res;
    if (!pick) {
      renderScan(state);
      showMessage(
        keepTowers
          ? `No layout at this tower height scans for the simulated phone in ${tries} tries. Use Fix it to also lower the towers, or make the model wider.`
          : `No fully scannable variant found in ${tries} tries. Try a larger model width, fewer skyscrapers or a lower max height.`,
        'error',
      );
      return;
    }
    const before = start.params.maxHeight;
    state.params = { ...startParams, ...pick };
    $<HTMLInputElement>('seed').value = pick.seed;
    setSliderValue('maxHeight', pick.maxHeight);
    const lowered = pick.maxHeight < before - 1e-9;
    regenerate(
      false,
      `${fixed ? 'Fixed ✓' : 'Improved:'} new layout (code ${pick.seed})` +
        (lowered ? `, max height lowered from ${before} to ${pick.maxHeight} mm.` : '.'),
    );
  } finally {
    if (fixRun === run) fixRun = undefined;
    state.fix = { running: false, progress: '' };
    renderResult(state);
  }
}

// --- downloads and uploads ------------------------------------------------------

function save(data: BlobPart, type: string, name: string) {
  const size = saveFile(data, type, name);
  showMessage(`Saved ${name} (${(size / 1048576).toFixed(2)} MB)`, 'ok');
}

function download(kind: StlKind) {
  const m = state.model;
  if (m) save(stlFor(m.meshes, kind), 'model/stl', `${fileStem(m.text)}-${kind}.stl`);
}

function download3mf() {
  const m = state.model;
  if (m) save(cityTo3mf(m.meshes), 'model/3mf', `${fileStem(m.text)}-multi.3mf`);
}

function downloadTiles() {
  const m = state.model;
  if (!m || !state.tiles) return;
  const stem = fileStem(m.text);
  save(tilesZip(m, state.tiles, stem, state.exp3mf), 'application/zip', `${stem}-tiles.zip`);
}

function setMode(mode: Mode) {
  state.mode = mode;
  for (const r of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) r.checked = r.value === mode;
  $('text-field').hidden = mode !== 'text';
  $('wifi-fields').hidden = mode !== 'wifi';
}

async function handleImage(blob: Blob) {
  imageRun?.abort();
  const run = (imageRun = new AbortController());
  showMessage('Reading QR code…');
  try {
    const res = await decodeQrFromBlob(blob);
    if (run.signal.aborted) return; // superseded by a newer upload
    if (needsExtraWifiLogin(res.text)) {
      throw new Error("This Wi-Fi code needs more than a password (for example a user name), which CoD3s can't rebuild yet. Nothing was changed.");
    }
    const wifi = parseWifi(res.text);
    if (wifi) {
      $<HTMLInputElement>('wifi-ssid').value = wifi.ssid;
      $<HTMLInputElement>('wifi-pass').value = wifi.password;
      $<HTMLSelectElement>('wifi-sec').value = wifi.security;
      $<HTMLInputElement>('wifi-hidden').checked = wifi.hidden;
      state.wifiTouched = true;
    }
    setMode(wifi ? 'wifi' : 'text');
    // A Wi-Fi payload goes only into the Wi-Fi fields (password masked); copying it into the
    // Link / text box would show the password in plain text after a tab switch.
    if (!wifi) {
      state.text = res.text;
      $<HTMLTextAreaElement>('text').value = res.text;
    }
    state.animateNext = true;
    inputChanged();
    regenerate(true, 'QR code decoded ✓ The model uses a freshly generated code with the same content.');
  } catch (e) {
    if (!run.signal.aborted) showMessage(e instanceof Error ? e.message : String(e), 'error');
  }
}

// --- wiring ---------------------------------------------------------------------

function setParam<K extends keyof CityParams>(key: K, value: CityParams[K]) {
  state.params = { ...state.params, [key]: value };
}

buildSliders($('city-controls'), CITY_SLIDERS, (k) => state.params[k], onSlider);
buildSliders($('print-controls'), PRINT_SLIDERS, (k) => state.params[k], onSlider);
function onSlider(key: NumKey, value: number) {
  setParam(key, value);
  // Keep min ≤ max visibly in sync.
  if (key === 'minHeight' && state.params.maxHeight < value) moveSlider('maxHeight', value);
  if (key === 'maxHeight' && state.params.minHeight > value) moveSlider('minHeight', value);
  edited(120);
}
function moveSlider(key: NumKey, value: number) {
  setParam(key, value);
  setSliderValue(key, value);
}

const textEl = $<HTMLTextAreaElement>('text');
textEl.value = state.text;
textEl.addEventListener('input', () => {
  state.text = textEl.value;
  contentEntered();
  edited(350);
});
$('add-scheme').addEventListener('click', () => {
  state.text = textEl.value = `https://${state.text.trim()}`;
  contentEntered();
  changed();
  textEl.focus();
});
for (const r of document.querySelectorAll<HTMLInputElement>('input[name="mode"]')) {
  r.addEventListener('change', () => {
    setMode(r.value as Mode);
    contentEntered();
    changed();
  });
}
for (const id of ['wifi-ssid', 'wifi-pass', 'wifi-sec', 'wifi-hidden']) {
  $(id).addEventListener(id === 'wifi-ssid' || id === 'wifi-pass' ? 'input' : 'change', () => {
    state.wifiTouched = true;
    contentEntered();
    edited(350);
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
  changed();
});

const qzEl = $<HTMLSelectElement>('quietZoneStyle');
qzEl.value = state.params.quietZoneStyle;
qzEl.addEventListener('change', () => {
  setParam('quietZoneStyle', normalizeParams({ quietZoneStyle: qzEl.value as CityParams['quietZoneStyle'] }).quietZoneStyle);
  changed();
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
styleEl.addEventListener('change', () => {
  state.animateNext = true;
  setParam('cityStyle', normalizeParams({ cityStyle: styleEl.value }).cityStyle);
  showStyleNote();
  changed();
});

// Experimental features, each with a disclaimer while on: real-world city styles (off by
// default), the multi-colour 3MF download (on) and windows and doors (off).
const expCityEl = $<HTMLInputElement>('exp-city-styles');
const exp3mfEl = $<HTMLInputElement>('exp-3mf');
const expFacadesEl = $<HTMLInputElement>('exp-facades');
expCityEl.checked = state.expCityStyles;
exp3mfEl.checked = state.exp3mf;
expFacadesEl.checked = state.params.facades;
renderExperimental(state);
expCityEl.addEventListener('change', () => {
  state.expCityStyles = expCityEl.checked;
  renderExperimental(state);
  if (!state.expCityStyles && findCityStyle(state.params.cityStyle)) {
    styleEl.value = 'generic';
    setParam('cityStyle', 'generic');
    showStyleNote();
    changed();
  }
});
exp3mfEl.addEventListener('change', () => {
  state.exp3mf = exp3mfEl.checked;
  renderExperimental(state);
});
expFacadesEl.addEventListener('change', () => {
  setParam('facades', expFacadesEl.checked);
  renderExperimental(state);
  changed();
});

const seedEl = $<HTMLInputElement>('seed');
seedEl.value = state.params.seed;
seedEl.addEventListener('input', () => {
  setParam('seed', seedEl.value);
  edited(250);
});
$('reroll').addEventListener('click', () => {
  state.animateNext = true;
  seedEl.value = randomSeed();
  setParam('seed', seedEl.value);
  changed();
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
// Files may be dropped anywhere: missing the box would make the browser open the image and leave
// the app. Dragged text still drops into the text fields as usual.
const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
document.addEventListener('dragover', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  drop.classList.add('over');
});
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) drop.classList.remove('over'); // left the window
});
document.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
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

// Text fields, not type="number": those silently drop a decimal comma in many browsers (99,5 → 995).
for (const [id, key, label, min, max] of [
  ['width', 'width', 'Model width', 10, 3000],
  ['max-print', 'maxPrint', 'Printer bed size', 20, 1000],
] as const) {
  const el = $<HTMLInputElement>(id);
  el.value = String(state[key]);
  el.addEventListener('input', () => {
    const v = parseDecimal(el.value);
    if (!el.value.trim()) {
      // Probably still typing: flag it only after a pause, but never keep building with the old value.
      state.sizeErrors.set(key, new InputError(`Enter the ${label.toLowerCase()} (${min}–${max} mm).`, key));
      edited(1500);
      return;
    }
    if (!Number.isFinite(v) || v < min || v > max) {
      // Don't silently keep building with the old value while the field shows another one.
      state.sizeErrors.set(key, new InputError(`${label} must be between ${min} and ${max} mm.`, key));
      edited(300);
      return;
    }
    state.sizeErrors.delete(key);
    state[key] = v;
    syncPresets();
    edited(300);
  });
  // Up / Down step by 1 mm, as in a number field.
  el.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    const v = parseDecimal(el.value);
    if (!step || Number.isNaN(v)) return;
    e.preventDefault();
    el.value = String(+Math.min(max, Math.max(min, v + step)).toFixed(2));
    el.dispatchEvent(new Event('input'));
  });
}
const presets = [...document.querySelectorAll<HTMLButtonElement>('[data-width]')];
function syncPresets() {
  for (const b of presets) b.setAttribute('aria-pressed', String(Number(b.dataset.width) === state.width));
}
for (const b of presets) {
  b.addEventListener('click', () => {
    state.width = Number(b.dataset.width);
    state.sizeErrors.delete('width');
    $<HTMLInputElement>('width').value = String(state.width);
    syncPresets();
    changed();
  });
}
syncPresets();

$('dl-city').addEventListener('click', () => download('city'));
$('dl-tiles').addEventListener('click', downloadTiles);
$('dl-3mf').addEventListener('click', download3mf);
$('dl-base').addEventListener('click', () => download('base'));
$('dl-buildings').addEventListener('click', () => download('buildings'));

initPhoneTest();
$('scan').addEventListener('click', (e) => {
  const target = e.target as HTMLElement;
  const button = target.closest('button');
  if (!button) return;
  if (button.matches('[data-phone-test]')) {
    const v = viewer;
    if (state.model && v) openPhoneTest(button, (canvas) => v.drawTopView(canvas, PHONE_DISTANCE));
  } else if (button.matches('[data-cancel]')) fixRun?.abort('cancel');
  else if (button.matches('[data-fix-layouts]')) void runFix(true, button);
  else if (button.matches('[data-fix]')) void runFix(false, button);
});

$('view-perspective').addEventListener('click', () => viewer?.view('perspective'));
$('view-top').addEventListener('click', () => viewer?.view('top'));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (isPhoneTestOpen()) closePhoneTest();
  else if ($('result').dataset.expanded !== undefined) {
    setResultExpanded(false);
    $('result-toggle').focus();
  }
});
$('result-toggle').addEventListener('click', () => setResultExpanded($('result').dataset.expanded === undefined));
$('result-primary').addEventListener('click', () => {
  const action = $('result-primary').dataset.action;
  if (action === 'cancel') fixRun?.abort('cancel');
  else if (action === 'fix') void runFix(false, $('result-primary'));
  else if (action === 'tiles') downloadTiles();
  else if (action === 'city') download('city');
});
// See .app.typing in style.css.
const panelEl = document.querySelector<HTMLElement>('.panel')!;
const typingIn = (el: Element | null) => !!el && panelEl.contains(el) && el.matches('input, textarea');
panelEl.addEventListener('focusin', () => {
  if (typingIn(document.activeElement)) panelEl.parentElement!.classList.add('typing');
});
panelEl.addEventListener('focusout', () => {
  window.setTimeout(() => {
    if (!typingIn(document.activeElement)) panelEl.parentElement!.classList.remove('typing');
  }, 300);
});

if (viewer) {
  viewer.onContextChange = (lost) => {
    state.graphicsLost = lost;
    $('webgl-error').hidden = !lost;
    if (lost) fixRun?.abort('cancel');
    // Back again: anything checked (or not) in the meantime gets a real verdict.
    else if (!state.stale && !state.fix.running) regenerate(false);
  };
  viewer.onViewChange = (kind) => {
    $('view-perspective').setAttribute('aria-pressed', String(kind === 'perspective'));
    $('view-top').setAttribute('aria-pressed', String(kind === 'top'));
  };
}

regenerate(true);
