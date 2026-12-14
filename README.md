# CoD3s · QR Skylines

Turn a QR code into a 3D-printable **city**. Dark squares become flat black streets, light
squares become white buildings of random height. From the side it looks like a skyline; from
straight above it scans like a normal QR code.

Everything runs in your browser. Nothing is uploaded.

Specification: [SPEC.md](SPEC.md) · Project status, tests and known issues: [STATUS.md](STATUS.md)

## How to use it

1. **Choose what the QR should do**
   - *Link / text*: drop, choose or paste a picture of an existing QR, or type a link.
   - *Wi-Fi*: enter network name and password. Guests scan it and join without typing.
     Uploading an existing Wi-Fi QR fills these fields for you.
2. **Shape the city** with the sliders (each has a one-line explanation). 🎲 *New layout* gives
   a new random city with the same QR.
3. **Set the size.** Enter the **model width** you want in mm, or pick a preset; the app works
   out the size of each QR square (under *Technical details* in the Result). Enter the shorter
   edge of your **printer bed**: if the model is bigger, it is split into tiles (orange lines in
   the preview). Longer content needs more squares, so keep links short: the line under the
   content says live whether the code is small and suggests shortening once it gets dense.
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

**Experimental** (last section of the left panel): *real-world city styles* (off by default)
(heights from a real skyline) and *3MF export* for AMS / MMU printers (on by default). Each shows a short
warning while on.

### Printing

| Printer | Files | What to do |
|---------|-------|------------|
| One filament at a time (no AMS) | `…-city.stl` | Slice with the layer height you set in the app (first layer too). Add a colour change at the layer the app names (Bambu Studio / OrcaSlicer: right-click the layer slider → *Add color change*; PrusaSlicer: click *+* on the layer slider). Start black, load white when it pauses. |
| Automatic colour switching (AMS / MMU), *experimental*: *3MF export* under **Experimental** (on by default) | `…-multi.3mf` | Open it: base and buildings load as one object with two parts. In Bambu Studio (the only slicer it is tested in) they are already on filaments 1 and 2: load black into 1, white into 2. Bambu Studio warns that the file is not from Bambu Lab: that is expected for 3MFs from other apps (click OK if asked). |
| Automatic colour switching (AMS / MMU) | `…-base.stl` + `…-buildings.stl` | Import both together and answer *Yes* to “load as a single object with multiple parts”. Assign black to the base and white to the buildings. |
| Model bigger than the bed | `…-tiles.zip` | Holds the city, base and buildings STLs per tile (`A1`, `A2`, …; plus a 3MF when 3MF export is on) and `layout.txt`. Row A is the top edge as the code is read, column 1 the left edge. Print each tile the same way, then glue them edge to edge on a flat board. |

Tips:
- Matte black and white PLA give the best contrast; scan in even light.
- Keep max building height at or below 4 × the QR square size (the default max height is
  8.96 mm). The app warns when you go over that.
- Defaults assume 0.16 mm layers. If you print with another layer height, set it first:
  all heights snap to it.
- QR squares under 2 mm are hard to print with a 0.4 mm nozzle.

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
src/core/   pure, unit-tested logic: rng, params (incl. layer snapping), qr, wifi, city, cityStyles,
            mesh (incl. weld posts), tiles, zip, stl, threemf, pipeline, fixSearch (Fix it),
            errors (InputError: which field a message is about)
src/ui/     state.ts (AppState, the single source of truth), render.ts (state → DOM),
            scan.ts (scan verdict + card), viewer.ts (three.js preview + scan renders),
            sliders.ts, phoneTest.ts, image.ts (upload decoding), download.ts
src/data/   city-styles.json, baked by scripts/bake-cities.mjs (npm run bake:cities)
src/main.ts UI wiring: input handlers update the state, rebuild and render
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

## License & support

CoD3s is **free for non-commercial use** under the
[PolyForm Noncommercial License 1.0.0](LICENSE): personal, hobby, educational, research and
charitable use are all welcome. Using the code in a commercial product or service is not
allowed. If you would like to do that, please ask.

**Models you make with CoD3s are yours**, including to print, gift or sell.

Third-party parts keep their own licenses: three.js and qrcode (MIT), jsQR (Apache-2.0).
City height data: GHSL GHS-BUILT-H R2023A (© European Union, CC BY 4.0); landmarks: Wikidata (CC0).

CoD3s costs nothing and never will. If it was useful to you, you can support my work on
[Ko-fi](https://ko-fi.com/T0Q82BXFGL) ☕. Thank you!
