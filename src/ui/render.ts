/**
 * State → DOM. These functions only read the app state and write to the page; they never read
 * state back from the page.
 */
import { checkContent } from '../core/contentCheck';
import { facadeLayout } from '../core/mesh';
import { ECL_NAME, colourChange, contentSizeHint } from '../core/params';
import { stlByteLength } from '../core/stl';
import { $ } from './dom';
import { SCAN_ANNOUNCEMENT, scanCard } from './scan';
import { isTiled, scanState, type AppState } from './state';

const DOWNLOAD_IDS = ['dl-tiles', 'dl-city', 'dl-3mf', 'dl-base', 'dl-buildings'];

export function showMessage(text: string, kind: 'info' | 'error' | 'ok' = 'info') {
  const el = $('message');
  el.textContent = text;
  el.dataset.kind = kind;
}

/** Mark exactly these fields invalid and point them at the message that explains why. */
export function markInvalid(...fields: HTMLElement[]) {
  for (const el of document.querySelectorAll('[aria-invalid="true"]')) {
    el.removeAttribute('aria-invalid');
    el.setAttribute('aria-describedby', (el.getAttribute('aria-describedby') ?? '').replace(/\s*message\b/, '').trim());
  }
  for (const field of fields) {
    field.setAttribute('aria-invalid', 'true');
    field.setAttribute('aria-describedby', `${field.getAttribute('aria-describedby') ?? ''} message`.trim());
  }
}

const STALE_NOTE = { updating: 'Updating preview…', invalid: 'Waiting for valid input', incomplete: 'Waiting for the Wi-Fi details' };
const STALE_DOWNLOAD_NOTE = {
  updating: 'Downloads unlock as soon as the preview is up to date.',
  invalid: 'Fix the highlighted input to unlock the downloads.',
  incomplete: 'Downloads unlock once the Wi-Fi details are filled in.',
};

/** Show the scan result and downloads as belonging to an outdated model, and why. */
export function renderStale(s: AppState) {
  if (!s.stale) return;
  const el = $('scan');
  el.classList.add('stale');
  el.dataset.state = 'stale';
  el.dataset.note = STALE_NOTE[s.stale];
  for (const id of DOWNLOAD_IDS) $<HTMLButtonElement>(id).disabled = true;
  // Fix it would work on the outdated model; the next renderScan brings the buttons back.
  for (const btn of el.querySelectorAll<HTMLButtonElement>('[data-fix], [data-fix-layouts]')) btn.disabled = true;
  const note = $('dl-note');
  note.hidden = false;
  note.textContent = STALE_DOWNLOAD_NOTE[s.stale];
  $('result').dataset.reason = s.stale;
  renderResult(s);
}

let lastAnnouncement = '';

/** The verdict card. Screen readers only hear when the verdict changes, not on every re-render. */
export function renderScan(s: AppState) {
  const v = s.verdict;
  const kind = v?.kind ?? 'pending';
  const el = $('scan');
  el.className = `scan ${kind}`;
  el.dataset.state = kind;
  const body =
    v && s.model
      ? scanCard(v, s.model)
      : s.graphicsLost
        ? 'Scan check paused: the browser stopped 3D graphics. It runs again as soon as they are back; if not, reload the page.'
        : s.webgl
          ? 'Scan check failed to run in this browser.'
          : 'Scan check unavailable (no WebGL).';
  el.innerHTML = `<div class="scan-body">${body}</div>`;
  el.querySelector('.verdict')?.setAttribute('tabindex', '-1');
  const msg = v ? SCAN_ANNOUNCEMENT[v.kind] : (el.textContent ?? '');
  if (msg !== lastAnnouncement) {
    lastAnnouncement = msg;
    $('scan-live').textContent = msg;
  }
  renderResult(s);
}

/**
 * While Fix it runs, the card keeps showing the verdict it started from, with its buttons
 * disabled and a Cancel button added. `renderScan` puts it back.
 */
export function renderFixRunning() {
  for (const btn of $('scan').querySelectorAll<HTMLButtonElement>('.scan-actions button')) btn.disabled = true;
  $('scan')
    .querySelector('.scan-actions')
    ?.insertAdjacentHTML('beforeend', '<button type="button" class="secondary fix" data-cancel>Cancel</button>');
}

/**
 * The Result area's state, and on phones the compact bar's one primary action (Download when
 * it scans, Fix it when it doesn't, Cancel while fixing).
 */
export function renderResult(s: AppState) {
  const result = $('result');
  const state = scanState(s);
  result.dataset.state = s.fix.running ? 'fixing' : state;
  const primary = $<HTMLButtonElement>('result-primary');
  const tiled = isTiled(s);
  primary.hidden = false;
  primary.disabled = false;
  primary.dataset.action = '';
  if (s.fix.running) {
    primary.textContent = s.fix.progress ? `Cancel (layout ${s.fix.progress})` : 'Cancel';
    primary.dataset.action = 'cancel';
  } else if (state === 'stale') {
    if (s.stale !== 'updating') primary.hidden = true;
    primary.textContent = 'Updating…';
    primary.disabled = true;
  } else if (state === 'warn' || state === 'fail') {
    primary.innerHTML = '<span aria-hidden="true">🛠</span> Fix it';
    primary.dataset.action = 'fix';
  } else if (state === 'ok' || (state === 'pending' && s.model)) {
    primary.innerHTML = $(tiled ? 'dl-tiles' : 'dl-city').innerHTML;
    primary.dataset.action = tiled ? 'tiles' : 'city';
  } else {
    primary.textContent = 'Checking…';
    primary.disabled = true;
  }
}

export function setResultExpanded(open: boolean) {
  const result = $('result');
  const toggle = $('result-toggle');
  if (open) result.dataset.expanded = '';
  else delete result.dataset.expanded;
  toggle.setAttribute('aria-expanded', String(open));
  toggle.textContent = open ? 'Hide details' : 'Details';
  if (open) $('scan').querySelector<HTMLElement>('.verdict')?.focus();
}

/** The download buttons that fit the model: whole-model files, or tiles when it is too big. */
export function renderDownloads(s: AppState) {
  const tiles = s.tiles;
  if (!tiles) return;
  const tiled = isTiled(s);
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
  $('size-hint').textContent = tiled
    ? `Too big for your printer: split into ${tiles.perAxis} × ${tiles.perAxis} tiles of up to ${tiles.maxEdge.toFixed(1)} mm (orange lines, tiles labelled A1, A2, …).`
    : 'Fits your printer in one piece.';
  for (const id of DOWNLOAD_IDS) $<HTMLButtonElement>(id).disabled = false;
  $('dl-note').hidden = true;
}

/** Below the content: how dense the code is, and anything in the content that looks like a mistake. */
export function renderContentNotes(s: AppState) {
  if (!s.model) return;
  const { text, qr } = s.model;
  const size = contentSizeHint(qr.version, text);
  $('content-size').textContent = size.text;
  $('content-size').dataset.level = size.level;
  const { warnings, withScheme, link } = checkContent(text);
  $('content-warnings').replaceChildren(
    ...warnings.map((w) => {
      const li = document.createElement('li');
      li.textContent = w;
      return li;
    }),
  );
  $('content-check').hidden = !warnings.length;
  $('add-scheme').hidden = !withScheme || s.mode !== 'text';
  const open = $<HTMLAnchorElement>('open-link');
  open.hidden = !link;
  if (link) open.href = link;
  else open.removeAttribute('href');
}

/** The key print facts and the technical details. */
export function renderStats(s: AppState) {
  if (!s.model || !s.tiles) return;
  const { meshes, params, qr, city } = s.model;
  const tiles = s.tiles;
  const tiled = isTiled(s);
  const { layer, z } = colourChange(params);
  // What a maker needs to decide and print; everything else stays under "Technical details".
  const keyStats: [string, string][] = [
    ['Footprint', `${meshes.footprint.toFixed(1)} × ${meshes.footprint.toFixed(1)} mm`],
    ['Height', `${meshes.height.toFixed(2)} mm`],
    ['Print pieces', tiled ? `${tiles.perAxis} × ${tiles.perAxis} tiles, ≤ ${tiles.maxEdge.toFixed(1)} mm each` : '1'],
    ['Colour change', `layer ${layer} (Z = ${z} mm)`],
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
    (s.verdict?.kind === 'fail' ? "<b>Not recommended: this model won't scan.</b> " : '') +
    (tiled
      ? 'The whole model in one file, for checking. Print the tiles from the ZIP above.'
      : 'Print in black, then swap to white at the colour change: see <i>How to print</i>.');
}

/** "How to print": slicer steps for the colour change. */
export function renderPrintHint(s: AppState) {
  if (!s.model) return;
  const { params } = s.model;
  const { layer, z } = colourChange(params);
  $('print-hint').innerHTML =
    `<b>One filament at a time (no AMS):</b> slice with layer height <b>${params.layerHeight} mm</b> (first layer too). ` +
    `Start in black and add a colour change at <b>layer ${layer}</b>, shown as <b>Z = ${z} mm</b> ` +
    `(the first layer above the ${params.baseThickness.toFixed(2)} mm base). ` +
    `Bambu Studio / OrcaSlicer: right-click the layer slider → <i>Add color change</i>. ` +
    `PrusaSlicer: click <i>+</i> on the layer slider. Load white when the printer pauses.<br>` +
    `<b>Automatic colour switching (AMS / MMU):</b> ` +
    `<span data-exp-3mf>open the <i>3MF</i>: base and buildings load as one object with two parts; ` +
    `in Bambu Studio they are already on filaments 1 and 2 (load black into 1, white into 2). ` +
    `Bambu Studio warns that the file is not from Bambu Lab: that is expected (click OK if asked). Alternatively, </span>` +
    `import the <i>base</i> and <i>buildings</i> STLs together, ` +
    `answer <i>Yes</i> to “load as a single object with multiple parts”, then assign black and white.` +
    (isTiled(s)
      ? `<br><b>Tiles:</b> the ZIP holds city/base/buildings STLs<span data-exp-3mf> and a multi-colour 3MF</span> per tile plus <i>layout.txt</i>. Row A is the top edge ` +
        `(as the code is read), column 1 the left edge. Print each tile, then glue them edge to edge on a flat surface.`
      : '');
  renderExperimental(s);
}

/** The Experimental section's toggles: what each one shows, and its disclaimer. */
export function renderExperimental(s: AppState) {
  $('city-style-field').hidden = !s.expCityStyles;
  $('exp-city-disclaimer').hidden = !s.expCityStyles;
  $('dl-3mf-field').hidden = !s.exp3mf;
  $('exp-3mf-disclaimer').hidden = !s.exp3mf;
  for (const el of document.querySelectorAll<HTMLElement>('[data-exp-3mf]')) el.hidden = !s.exp3mf;
  $('exp-facades-disclaimer').hidden = !s.params.facades;
  const p = s.model?.params;
  const tooSmall = !!p && s.params.facades && !facadeLayout(p.moduleSize, p.layerHeight);
  $('exp-facades-small').hidden = !tooSmall;
  if (tooSmall) {
    $('exp-facades-small').textContent =
      `None added: the QR squares are ${p.moduleSize.toFixed(2)} mm, too small for windows (about 1.5 mm is needed). Make the model wider or the content shorter.`;
  }
}
