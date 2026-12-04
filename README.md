# CoD3s · QR Skylines

Turn a QR code into a 3D-printable **city**. Dark squares become flat black streets, light
squares become white buildings of random height. From the side it looks like a skyline; from
straight above it scans like a normal QR code.

Everything runs in your browser. Nothing is uploaded.

Specification: [SPEC.md](SPEC.md)

## How to use it

1. **Choose what the QR should do**
   - *Link / text*: drop, choose or paste a picture of an existing QR, or type a link.
   - *Wi-Fi*: enter network name and password. Guests scan it and join without typing.
     Uploading an existing Wi-Fi QR fills these fields for you.
2. **Shape the city** with the sliders (each has a one-line explanation). 🎲 *New layout* gives
   a new random city with the same QR.
3. **Set the size.** Enter the **model width** you want in mm; the app works out the size
   of each QR square (shown below the field), or pick a preset. Enter your **printer bed size**: if
   the model is bigger, it is split into tiles (orange lines in the preview). Longer content
   needs more squares, so keep links short: the line under the content shows the code size
   live and suggests shortening once it gets dense.
4. **Check the Result area** (right column on wide screens, under the preview on mid-size
   screens, a bar at the bottom on phones; tap *Details* there). It shows one verdict, lists every
   issue (scan and print) under it
   and offers the actions that help:
   - **Scans ✓** (green): the model decodes from above, including for a simulated phone.
   - **Scans only from straight above ⚠** (yellow): a phone held close may struggle because
     tall towers hide streets. **🛠 Fix it** tries new layouts and, if needed, lower towers;
     **Keep my towers** only tries new layouts at the current height.
   - **Won't scan ✗** (red): do not print. Try **Fix it** or change the settings.
   - **📱 Test with your phone** shows the 3D city exactly from straight above, lit like the
     preview and fixed in place (no tilting or zooming): scan it off the screen with your real
     phone before printing.
5. **Download and print.** The app tells you the exact layer for the colour change.

### Printing

| Printer | Files | What to do |
|---------|-------|------------|
| One filament at a time (no AMS) | `…-city.stl` | Slice with the layer height you set in the app (first layer too). Add a colour change at the layer the app names (Bambu Studio / OrcaSlicer: right-click the layer slider → *Add color change*; PrusaSlicer: click *+* on the layer slider). Start black, load white when it pauses. |
| Automatic colour switching (AMS / MMU), *experimental*: turn on *3MF export* under **Experimental** | `…-multi.3mf` | Open it: base and buildings load as one object with two parts. In Bambu Studio (the only slicer it is tested in) they are already on filaments 1 and 2: load black into 1, white into 2. If Bambu Studio says *“invalid config, load geometry data only”*, click OK: it does that for 3MFs from other apps. |
| Automatic colour switching (AMS / MMU) | `…-base.stl` + `…-buildings.stl` | Import both together and answer *Yes* to “load as a single object with multiple parts”. Assign black to the base and white to the buildings. |
| Model bigger than the bed | `…-tiles.zip` | Holds the same four files per tile (`A1`, `A2`, …) and `layout.txt`. Row A is the top edge as the code is read, column 1 the left edge. Print each tile the same way, then glue them edge to edge on a flat board. |

Tips:
- Matte black and white PLA give the best contrast; scan in even light.
- Keep max building height at or below 4 × the QR square size (the default is 8.96 mm on
  3 mm modules). The app warns when you go over that.
- Defaults assume 0.16 mm layers. If you print with another layer height, set it first:
  all heights snap to it.
- Modules under 2 mm are hard to print with a 0.4 mm nozzle.

Good to know:
- The model always uses a *freshly generated* QR with the same content, so its pattern can
  differ from the image you uploaded.
- Wi-Fi passwords are never uploaded, shown in the result or put into file names. They are inside the QR code itself, so anyone who scans the print, or has the model file, can join the network.

## Development

```powershell
npm install
```
```powershell
npm run dev
```

| Script | Purpose |
|--------|---------|
| `npm run dev` | Dev server at http://localhost:5173 |
| `npm run build` | Type-check and build the static site into `dist/` |
| `npm run preview` | Serve `dist/` at http://localhost:4173 |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests (Playwright). Set `PW_CHANNEL=chrome` (or `msedge`) to use an installed browser, or run `npx playwright install chromium` once. `PW_BASE_URL=…` tests a running deployment. Stop any old `vite preview` on port 4173 first: it is reused locally. |

```
src/core/   pure, unit-tested logic: rng, params (incl. layer snapping), qr, wifi, city, mesh, tiles, zip, stl, pipeline
src/ui/     viewer.ts (three.js preview + scan checks), image.ts (upload decoding)
src/main.ts UI wiring
tests/      unit (Vitest) and e2e (Playwright) suites, fixtures
```

## Deployment

`npm run build` produces a static site in `dist/` with relative paths, so it can be hosted on
any web server or under a sub-path.

- **Docker** (non-root nginx on port 8080; the build also runs the tests):
  ```powershell
  docker build -t cod3s .
  ```
  ```powershell
  docker run --rm -p 8080:8080 cod3s
  ```
  `nginx.conf` + `security-headers.conf`: strict CSP (including `frame-ancestors 'none'`) on every
  response, immutable caching for hashed assets, `no-cache` for `index.html`.
- **GitHub Pages**: `.github/workflows/ci.yml` runs type-check, unit and e2e tests on every
  push/PR, and deploys from `main`. Only the deploy job gets Pages permissions, and deploys are
  never cancelled mid-flight. Enable it under *Settings → Pages → Source: GitHub Actions*.
- **Any static host**: upload `dist/`.

## Quality status (2026-12-04)

The project was reviewed by an architect, a QA engineer and two end-user personas (a maker
with a 3D printer and a café owner who wants a Wi-Fi QR). Fixes made in v1.1:
- **Layers:** base and heights snap to the layer grid; buildings never exceed max height.
- **Error correction:** the level drops automatically when content is too large (e.g. a
  big uploaded code).
- **Stale state:** results are marked stale and downloads disabled while input is invalid;
  old error messages are cleared on success.
- **Scan check:** now fails for mirrored, rotated or inverted models.
- **Wi-Fi:** new helper with correct escaping; passwords are kept out of file names, STL
  headers and the badge.
- **Printing guidance:** exact colour-change layer and slicer steps; module < 2 mm warning;
  safer default height (9 mm); hints on every control; border controls grouped.
- **Uploads:** white-on-transparent and cropped inverted codes now decode, and a newer
  upload can't be overwritten by an older one.
- **Viewer:** no per-rebuild material leak, lighter scan rendering, and no removed-shadow-type
  console warning.
- **Deployment:** nginx header inheritance, cache policy and a non-root container fixed;
  CI permissions and concurrency fixed; Playwright traces kept on failure.

v1.2 (2026-12-04, user feedback): default layer height 0.16 mm (base 1.92, heights
0.96–8.96 mm, all on the grid); size set by **model width** instead of module size;
**tiling** for models larger than the printer (ZIP download); **Fix it** for scan warnings.

Tests:
- Unit: **29/29**. Adds target-width sizing, tile layout, closed tiles whose volumes add
  up to the whole model, and the ZIP writer (CRC-32, archive structure). The ZIP was also
  opened with Windows' built-in extractor. Also covers watertightness, volumes, ray-cast top view decoding back to the
  content, a random-content/extreme-parameter property test, layer snapping, Wi-Fi escaping,
  and mirror detection.
- E2E: **12/12** in Chrome (adds tiling + ZIP download and Fix it). v1.1 runs were also
  stable over 2 repeats and against `dist/` served with the production headers.
- Performance: version 40 builds in about 0.1 s (core) and about 0.75 s including both scan
  renders in the browser.

## Deviations from the specification

v1.1 of the spec records the review-driven changes. Remaining differences from the original
v1.0:
1. The scan check lives in `ui/viewer.ts` instead of a separate `scancheck.ts`, because it
   shares the renderer.
2. **WebGL 2 is required** (N3 originally said WebGL 1/2); three.js r163+ no longer supports
   WebGL 1. Without WebGL the 3D preview and scan check are disabled, but STL export works.
3. On narrow screens the 3D view sits *above* the controls (N4 originally described the
   reverse).

## Open issues

1. **Not verified here:** the Docker image (no Docker daemon running on the build machine)
   and the GitHub workflow (no remote yet). The production headers were verified by serving
   `dist/` with the same CSP and running the e2e suite.
2. **Browser coverage:** tested in Chrome only. Firefox and Safari are untested.
3. **No physical print or real-phone scan yet.** Scannability is verified in simulation
   only.
4. **Not done from the user review:** a "target width (mm)" input (size is currently set
   via module size), a sticky 3D preview on phones, and keyboard control of the 3D view.
5. **Rebuild cost:** each rebuild runs on the main thread, including two scan renders.
   Dragging sliders on very large codes (v30+) can feel sluggish on slow devices. *Fix it*
   runs up to 28 such checks, so on large codes it can take several seconds.
6. **Tiles have no alignment features.** Tiles are cut straight between modules and must be
   glued edge to edge; there are no pins or dovetails, and gaps at the seams can make
   scanning harder. Tiles are always `k × k` (square printers assumed).
7. **Fix it is a bounded random search.** It can report that nothing was found (e.g. very
   small modules with tall towers); then increase the width or lower the height yourself.
