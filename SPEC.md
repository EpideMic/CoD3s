# CoD3s · QR Skylines · Specification

Version 1.3 · 2026-12-14

This document describes what CoD3s does and the reasoning behind it. Changes since v1.0 are
marked with the version that introduced them:

- *v1.1*: changes from the architecture, QA and user reviews.
- *v1.2*: sizing by width, tiling and the Fix it search.
- *v1.3*: the Experimental features (real-world city styles, multi-colour 3MF, windows and
  doors) and the current module layout.

For verified behaviour and known issues, see [STATUS.md](STATUS.md).

## 1. Goal

A browser application that turns a QR code into a 3D-printable model that looks like a
city skyline. Dark QR modules become flat black "streets" on a base plate; light modules
become white "buildings" of random height. Viewed from an angle it reads as a city; viewed
from directly above it is a scannable QR code.

## 2. Users and use cases

| ID | Use case |
|----|----------|
| UC1 | Upload an image of a QR code (PNG, JPG, GIF, WebP, BMP, SVG) by file picker, drag-and-drop or clipboard paste. |
| UC2 | Alternatively type the text/URL to encode, or fill in a Wi-Fi form (SSID, password, security). |
| UC3 | Inspect the generated city in an interactive 3D view (orbit, zoom, pan, top view). |
| UC4 | Tune the look (heights, density, "downtown" effect, randomness seed) and printing parameters (module size, base thickness, layer height). |
| UC5 | Get confirmation that the model is scannable from above before printing. |
| UC6 | Download STL files for single-extruder (filament swap) or multi-material printing. |
| UC7 | *v1.2* Set the final model width and the printer's max print size; split larger models into tiles. |
| UC8 | *v1.3* Optionally base the skyline on a real city, add windows and doors, or download a ready-to-print multi-colour 3MF (Experimental). |

## 3. Functional requirements

### 3.1 QR input
- **F1** Decode the uploaded image client-side (no server). Both normal and inverted
  (light-on-dark) codes are accepted. Images are retried at several scales if decoding fails.
- **F2** On success, the decoded content is shown in an editable text field. On failure, a
  clear error message is shown and the previous model is kept.
- **F3** The model is generated from a *re-encoded* QR matrix of the decoded content (see §7,
  D1), with selectable error-correction level L / M / Q / H (default **Q**).
- **F4** Text input generates the QR directly. Empty input is rejected with a message.
  Content too large for a QR code is reported as an error.
- **F4a** *v1.1* If the content does not fit the selected EC level, the app falls back to
  the highest lower level that fits and says so. The chosen level returns as soon as the
  content fits it again.
- **F4b** *v1.1* Wi-Fi mode builds an escaped `WIFI:T:…;S:…;P:…;H:…;;` payload. Uploaded
  Wi-Fi codes fill the form; every WPA variant (WPA2, WPA3, SAE, …) becomes `WPA`, and codes
  that need more than a password (e.g. enterprise networks) are refused with a message. The UI
  and file names never show the password.
- **F4c** *v1.1* While input is invalid or a rebuild is pending, the scan badge is marked
  stale, and downloads and *Fix it* are disabled. Messages are cleared on the next successful build.
- **F4d** *Content check*: content that scans but is probably a mistake gets a hint below the
  field, and the verdict reads "Scans ✓ · check the content". It covers WPA passwords outside
  8–63 characters, network names over 32 bytes, spaces around either, links that are mistyped,
  incomplete or lack `https://` (with a button to add it), and invisible characters. Hints never
  block a download. Links can be opened from the app to check them. Spaces and line breaks
  around link / text content are removed.
- **F4e** Image files can be dropped anywhere on the page. New content typed while an image is
  still being read wins over the image.

### 3.2 City generation
- **F5** The grid consists of the QR modules plus a quiet zone (default 4 modules, range 2–8).
  Quiet-zone modules are light.
- **F6** Every dark module has height 0 above the base (flat, black).
- **F7** Every light module is part of a building with height in `[minHeight, maxHeight]`
  above the base. Its footprint covers the full module (no gaps), so the top-down
  silhouette equals the QR pattern exactly.
- **F8** *Blocks*: adjacent light modules are randomly merged into rectangular buildings of up
  to `maxBlockSize × maxBlockSize` modules sharing one height (probability `mergeChance`).
- **F9** *Downtown*: building heights fall off with distance from the model centre, controlled
  by `downtown` ∈ [0, 1].
- **F10** *Skyscrapers*: with probability `skyscraperChance` (scaled by centrality) a building
  gets a height near `maxHeight`.
- **F11** *Setbacks*: blocks of at least 2×2 modules may get a taller tower on a sub-rectangle
  (probability `setbackChance`).
- **F12** Quiet-zone style: `city` (buildings like the rest) or `flat` (uniform `minHeight`).
- **F13** Heights are quantised to multiples of `layerHeight`. *v1.1*: `baseThickness`,
  `minHeight` (rounded up) and `maxHeight` (rounded down) are also snapped to the layer grid,
  so every roof and the colour change lie on a layer boundary and no building exceeds
  `maxHeight`. Snapped values are reported in the UI.
- **F13a** *v1.3* **Real-world city styles** (Experimental, off by default): instead of the
  random height model (F9, F10), building heights follow a real city's height map, stretched
  over the whole model (QR plus border) with north at the top edge. Available: New York
  (Manhattan), Chicago (Loop), London, Cologne and Paris. Heights map onto one logarithmic
  scale shared by all cities (≤ 8 m → `minHeight`, ≥ 300 m → `maxHeight`), so cities keep
  their character; landmark cells stay at full height, other blocks get slight jitter. Maps
  are baked offline by `scripts/bake-cities.mjs` from GHSL GHS-BUILT-H R2023A and Wikidata
  landmarks into `src/data/city-styles.json`.
- **F14** Generation is deterministic for a given (content, parameters, seed). A "re-roll"
  button picks a new random seed.

### 3.3 Geometry and export
- **F15** Units are millimetres. The model's footprint is
  `(qrSize + 2·quietZone) · moduleSize` square. *v1.2*: the user sets the **model width**; the
  module size is derived as `width / (qrSize + 2·quietZone)` (clamped to 1–60 mm, with a note
  when clamped). The image top maps to +Y, so the code reads
  correctly from above (+Z looking down) without mirroring.
- **F16** Meshes are closed, consistently oriented (outward normals), have no T-junctions
  and contain only quads split into triangles. They are 2-manifold: where two cells touch only
  at a corner, a 0.02 mm weld post in the lower neighbour's corner joins them, so no edge is
  shared by four faces. Only the walls and faces touching a post get extra vertices, so the
  triangle count rises by about half on a typical code, not by a full grid refinement.
- **F16a** *v1.3* **Windows and doors** (Experimental, off by default): openings are recessed
  0.3–0.6 mm *into* the walls of the taller cell, never out of it, so the top view (the QR)
  is unchanged and nothing overhangs a street. Each opening has a flat sill and a sloped
  lintel steeper than 45°, so it prints without supports; all Z values lie on the layer grid.
  Doors are placed per wall by a position hash, so tiles match the whole model. Cells under
  about 1.5 mm get no openings, and the app says so.
- **F17** Downloads (three binary STLs and one 3MF):
  - `*-city.stl` — the complete model (single body).
  - `*-base.stl` — black part: plate from z = 0 to `baseThickness`.
  - `*-buildings.stl` — white part: everything above `baseThickness`.
  - `*-multi.3mf` — *v1.3: Experimental, on by default*: base and buildings as one object,
    already on filaments 1 and 2 (see D2).
  Base and buildings share the same coordinate system, so they import aligned as a
  multi-part object.
- **F17a** *v1.2* **Tiling:** if the width exceeds the **max print size**, the model is split
  along module boundaries into the fewest `k × k` tiles whose edges all fit
  (`k = ⌈n / ⌊maxPrint / moduleSize⌋⌉`, cuts at `round(i·n/k)`). Cut faces are closed. The
  preview draws the cuts; a ZIP download holds city/base/buildings STLs (plus the multi-colour 3MF when that experiment is on) per tile (named A1…,
  row A = top edge, column 1 = left edge) and `layout.txt`.
- **F18** The UI states the colour-change layer number and its Z (= `baseThickness` +
  `layerHeight`, the first layer above the base) for single-extruder printing, with
  slicer-specific steps. File names and STL headers never contain Wi-Fi passwords.

### 3.4 Preview and verification
- **F19** three.js viewport: black base, white buildings, directional light with shadows,
  orbit controls, buttons for perspective and top view, auto-fit camera.
- **F20** *Scan check*: after every generation the actual mesh is rendered off-screen in
  top-down orthographic projection with unlit colours and decoded with the same decoder as
  F1. The UI shows one verdict: "Scans ✓", "Scans only from straight above ⚠" or
  "Won't scan ✗", with the decoded text.
  *v1.1*: decoding is dark-on-light only and must find the code upright, so a mirrored,
  rotated or colour-inverted model fails. A second render with a perspective camera
  (2 × footprint above) simulates a phone and gives a "warn" state when only that fails.
- **F20a** *v1.2* **Fix it:** on "warn" or "fail" a button searches for a passing variant:
  4 new seeds at the current max height, then the max height × 0.85 per step down to the
  min height, at most 28 tries. It applies the first variant that passes both checks (from a
  failure, a top-view-only pass is accepted) and reports the new seed and height. Any user
  change aborts the search. *v1.3*: **Keep my towers** tries up to 12 new seeds at the
  current max height only. The search lives in `core/fixSearch.ts` with the scan check passed
  in, so it is unit-tested without a browser.
- **F20b** *v1.3* **Phone test:** a dialog shows the lit model exactly from above, fixed in
  place, so the user can scan it off the screen with a real phone before printing. On a phone it
  asks for a second phone.
- **F20c** If the browser takes the graphics context away, the scan check is paused, not failed,
  and runs again when the context returns.
- **F21** Stats panel: QR version, module count, footprint and height in mm, triangle count,
  STL size, filament-change height.
- **F22** Warning when `maxHeight / moduleSize > 4` (tall, narrow towers can occlude streets
  when scanning at an angle and are fragile), and *v1.1* when `moduleSize < 2 mm`.

### 3.5 Parameters (defaults and ranges)

| Parameter | Default | Range |
|-----------|---------|-------|
| model width (mm) *v1.2* | 99 | 10 – 3000 |
| max print size (mm) *v1.2* | 250 | 20 – 1000 |
| moduleSize (mm) | derived from width (*v1.2*, was 3) | 1 – 60 |
| baseThickness (mm) | 1.92 (*v1.2*, was 2) | 0.6 – 10 |
| minHeight (mm) | 0.96 (*v1.2*, was 1) | 0.2 – 20 |
| maxHeight (mm) | 8.96 (*v1.2*; v1.1: 9, v1.0: 12) | minHeight – 60 |
| layerHeight (mm) | 0.16 (*v1.2*, was 0.2) | 0.05 – 0.6 |
| quietZone (modules) | 4 | 2 – 8 |
| quietZoneStyle | city | city, flat |
| maxBlockSize (modules) | 3 | 1 – 6 |
| mergeChance | 0.7 | 0 – 1 |
| downtown | 0.6 | 0 – 1 |
| skyscraperChance | 0.06 | 0 – 0.5 |
| setbackChance | 0.35 | 0 – 1 |
| errorCorrection | Q | L, M, Q, H |
| seed | random | any string |
| cityStyle *v1.3* | generic (random city) | generic, new-york, chicago, london, cologne, paris |
| facades *v1.3* | off | on, off |

Slider values are clamped into range. Model width and max print size accept a decimal point or
comma; values out of range are flagged, not clamped.

## 4. Non-functional requirements
- **N1** Fully client-side static web app; no backend, no data leaves the browser.
- **N2** Generation + mesh for a version-10 code (57+8 modules) < 300 ms on a mid-range laptop;
  version 40 (177 modules) < 3 s.
- **N3** Works in current Chrome, Edge, Firefox, Safari. *v1.1*: requires WebGL 2 (three.js ≥ r163 dropped WebGL 1). Without it, STL export still works.
- **N4** Responsive layout: on narrow screens the viewport stacks above the controls.
- **N5** Deployable as static files (any web server / GitHub Pages) or as a Docker image (nginx).

## 5. Architecture

```
src/
  core/            pure, framework-free, unit-tested
    rng.ts         seeded PRNG (mulberry32 + string hash)
    qr.ts          decode (jsQR) + encode (qrcode) → boolean module matrix
    wifi.ts        Wi-Fi payload build/parse (escaping)
    contentCheck.ts  hints for content that is probably a mistake
    params.ts      defaults, ranges, clamping, layer snapping, warnings, size hints
    city.ts        matrix + params → height grid (blocks, downtown, setbacks)
    cityStyles.ts  real-world height maps (v1.3)
    mesh.ts        height grid → watertight triangle mesh, weld posts, windows and doors
    tiles.ts       tile layout + per-tile meshes (v1.2)
    stl.ts         triangle mesh → binary STL
    threemf.ts     base + buildings → two-part 3MF package
    zip.ts         stored ZIP writer + CRC-32 (v1.2)
    export.ts      model → download files (STLs, 3MF, tiles ZIP)
    pipeline.ts    content + params → QR → city → meshes, incl. EC fallback
    fixSearch.ts   Fix it search with a pluggable scan check
    errors.ts      InputError: which input field a message is about
    util.ts        small shared helpers (rounding, layer maths)
  data/
    city-styles.json  baked by scripts/bake-cities.mjs
  ui/
    state.ts       AppState, the single source of truth
    render.ts      state → DOM (never reads state back from the page)
    scan.ts        scan verdict + verdict card
    viewer.ts      three.js scene, camera, controls, scan renders
    sliders.ts     parameter sliders built from RANGES
    phoneTest.ts   the "Test with your phone" dialog
    image.ts       File/Blob → ImageData at multiple scales
    download.ts    hand bytes to the browser as a file
    dom.ts         element lookup
  main.ts          wiring: input handlers update the state, rebuild and render
```

### 5.1 Mesh algorithm (heightfield solid)
Input: grid of cells with height `h` (absolute Z) or *empty*; a floor Z; optional extra
split levels. For every non-empty cell emit a top quad at `h` and a bottom quad at the floor.
For each of its 4 edges, if the neighbour is lower (empty/outside = floor), emit a wall from
the neighbour's height to `h`, facing the neighbour. To avoid T-junctions, each wall's two
vertical edges are subdivided at every distinct height occurring at that grid corner
(heights of the ≤ 4 touching cells, the floor, and the extra levels), then triangulated as a
zipper strip. The colour boundary `baseThickness` is passed as an extra level so the preview
can colour per triangle exactly.

## 6. Testing strategy
- Unit (Vitest): PRNG determinism; QR encode/decode round-trip; city invariants (dark = 0,
  light within range, quantised, deterministic, blocks rectangular with equal heights);
  mesh closedness (every directed edge has its reverse), signed volume equals Σ cell volumes,
  bounding box; STL byte layout; **end-to-end scan test in Node**: ray-cast the generated
  mesh from above at every module centre, rebuild a bitmap, decode with jsQR and compare to
  the input content.
  *v1.3*: also tile layout, ZIP and 3MF structure, city styles, windows and doors (closed
  meshes, no overhang flatter than 45°, unchanged top view, identical openings in tiles), the
  Fix it search with a stubbed scan check, and input error fields.
- E2E (Playwright): load app, upload a QR PNG, wait for the "Scans ✓" verdict, verify
  decoded text, download the STLs and validate their headers / triangle counts; text-input
  path; error path for a non-QR image. *v1.3*: also Wi-Fi, tiling, Fix it, the phone test and
  every Experimental toggle.

## 7. Design decisions
- **D1** The uploaded image is *decoded and re-encoded* rather than its pixel grid sampled.
  This yields a perfectly clean matrix regardless of photo quality, lets the user choose the
  error-correction level, and is far more robust. Consequence: the module pattern may differ
  from the uploaded image (same content, possibly different version/mask).
- **D2** STL stays the main format (single-body + split STLs), keeping the output universally
  importable. A core-spec 3MF is added for multi-material printers only: one object with a
  base part and a buildings part, plus `Metadata/model_settings.config` so Bambu Studio
  (tested) puts the parts on filaments 1 and 2 (no printer or project settings are included).
  The parts carry no `basematerials` colours: Bambu Studio 2.09+ matches such colours to the
  project's filaments itself and drops the per-part filaments, putting both parts on filament 1. It deliberately carries no
  slicer-specific colour-change data: that would only work in some slicers and could fail
  silently (an all-black print), so single-extruder users keep the STL and the named layer.
