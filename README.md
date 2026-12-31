# CoD3s · QR Skylines

CoD3s turns a QR code into a 3D-printable **city**. Dark squares become flat black streets,
light squares become white buildings of varying height. From the side you see a skyline; from
straight above, your phone sees an ordinary QR code.

A QR code does not have to be a flat sticker. As a small skyline it makes a lovely coaster,
a sign for the front door, or a Wi-Fi code your guests will actually enjoy scanning.

Everything runs in your browser. Nothing you enter or upload ever leaves your device.

**Further reading:** [SPEC.md](SPEC.md) describes what the app does and why;
[STATUS.md](STATUS.md) lists what has been verified and what is still open.

## How it works

1. **Choose what the QR code should do.**
   - *Link / text*: drop, choose or paste a picture of an existing QR code, or type a link.
   - *Wi-Fi*: enter the network name and password, and guests can join without typing.
     Uploading an existing Wi-Fi QR code fills in these fields for you.

   A note below the content tells you how dense the code is and suggests shortening it once
   it gets crowded. Shorter content means fewer, larger squares, which print and scan better.
   It also points out likely mistakes, such as a link without `https://` or a Wi-Fi password
   that is too short.
2. **Shape the city** with the sliders. 🎲 *New layout* gives you a fresh random city for the
   same QR code.
3. **Set the size.** Enter the **model width** in mm, or pick a preset (coaster, sign,
   display); the app works out the size of each QR square. Enter the shorter edge of your
   **printer bed**: if the model is larger, it is split into tiles, shown as orange lines in
   the preview.
4. **Check the result.** The Result area (right column on wide screens, below the preview on
   mid-size screens, a bar at the bottom on phones; tap *Details* there) gives one verdict,
   lists any scan or print issues, and offers the actions that help:
   - **Scans ✓** (green): the model decodes from straight above and from a simulated phone
     held close.
   - **Scans only from straight above ⚠** (yellow): tall towers may hide streets from a phone
     held close. **🛠 Fix it** tries new layouts and, if needed, lower towers;
     **Keep my towers** only tries new layouts at the current height.
   - **Won't scan ✗** (red): please don't print this one. Try **Fix it** or adjust the
     settings.
   - **📱 Test with your phone** shows the city exactly from above, lit like the preview and
     fixed in place. Scan it off the screen with your own phone before you print.
5. **Download and print.** The app names the exact layer for the colour change.

### Experimental features

The last section of the left panel holds features that work but are not fully proven yet.
Each one shows a short note while it is on.

| Feature | Default | What it does |
|---------|---------|--------------|
| Real-world city styles | off | Takes building heights from a real skyline: New York, Chicago, London, Cologne or Paris. |
| 3MF export for multi-material printers | on | Adds a 3MF download with base and buildings already assigned to two filaments. |
| Windows and doors on the buildings | off | Cuts small windows and doors into the walls. They need no supports and leave the view from above (the QR code) unchanged. Not test-printed yet. |

### Printing

| Printer | Files | What to do |
|---------|-------|------------|
| One filament at a time (no AMS) | `…-city.stl` | Slice with the layer height you set in the app, first layer included. Add a colour change at the layer the app names (Bambu Studio / OrcaSlicer: right-click the layer slider → *Add color change*; PrusaSlicer: click *+* on the layer slider). Start with black and load white when the printer pauses. |
| Automatic colour switching (AMS / MMU), 3MF *(experimental)* | `…-multi.3mf` | Open it: base and buildings load as one object with two parts, already on filaments 1 and 2. Load black into 1 and white into 2. Tested in Bambu Studio only, which warns that the file is not from Bambu Lab; that is expected, just confirm. |
| Automatic colour switching (AMS / MMU), STL | `…-base.stl` + `…-buildings.stl` | Import both together and answer *Yes* to "load as a single object with multiple parts". Assign black to the base and white to the buildings. |
| Model larger than the bed | `…-tiles.zip` | Contains the city, base and buildings STLs for each tile (`A1`, `A2`, …; plus a 3MF when 3MF export is on) and a `layout.txt`. Row A is the top edge as the code is read, column 1 the left edge. Print each tile as above, then glue them edge to edge on a flat board. |

**Tips for a good print**
- Matte black and white PLA give the best contrast. Scan in even light.
- Keep the max building height at or below 4 × the QR square size; the app warns you when
  you go over.
- The defaults assume 0.16 mm layers. If you print with a different layer height, set it
  first under *Advanced*: all heights snap to it.
- QR squares under 2 mm are hard to print cleanly with a 0.4 mm nozzle.

**Good to know**
- The model is built from a *freshly generated* QR code with the same content, so its
  pattern can differ from the image you uploaded. It still scans to the same thing.
- Wi-Fi passwords are never uploaded, shown in the result or used in file names. They are,
  however, inside the QR code itself: anyone who scans the print or has the model file can
  join the network.

## Development

Requires Node.js 22.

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
| `npm run typecheck` | Type-check only |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | Browser tests (Playwright). Set `PW_CHANNEL=chrome` (or `msedge`) to use an installed browser, or run `npx playwright install chromium` once. `PW_BASE_URL=…` tests a running deployment. Locally, an existing `vite preview` on port 4173 is reused, so stop any stale one first. |
| `npm run bake:cities` | Rebuild `src/data/city-styles.json` from the source height data |

### Project layout

```
src/core/   Pure, framework-free, unit-tested logic: QR encode/decode, Wi-Fi payloads,
            parameters and layer snapping, city generation and city styles, meshing
            (weld posts, windows and doors), tiling, STL / 3MF / ZIP writers, export,
            the build pipeline and the Fix it search
src/ui/     state.ts (the single app state), render.ts (state → DOM), scan.ts (scan
            verdict), viewer.ts (three.js preview and scan renders), sliders, phone test,
            image decoding and downloads
src/data/   city-styles.json, baked by scripts/bake-cities.mjs
src/main.ts Wiring: input handlers update the state, rebuild the model and render
tests/      Unit (Vitest) and browser (Playwright) suites with fixtures
```

[SPEC.md §5](SPEC.md#5-architecture) has the file-by-file overview.

## Deployment

`npm run build` produces a static site in `dist/` with relative paths, so it can be hosted on
any web server, including under a sub-path.

- **GitHub Pages:** `.github/workflows/ci.yml` builds and runs the unit and browser tests on
  every push and pull request, and deploys `main`. Only the deploy job has Pages
  permissions, and a running deploy is never cancelled. Enable it under
  *Settings → Pages → Source: GitHub Actions*.
- **Docker:** a non-root nginx image on port 8080; the image build also runs the unit tests.
  ```powershell
  docker build -t cod3s .
  ```
  ```powershell
  docker run --rm -p 8080:8080 cod3s
  ```
  `nginx.conf` and `security-headers.conf` send a strict Content Security Policy (including
  `frame-ancestors 'none'`) on every response, cache hashed assets as immutable, and serve
  `index.html` with `no-cache`.
- **Any static host:** upload the contents of `dist/`.

## License

**Using the app and your models.** Everyone may use CoD3s for free to make models for their own
use or to give away. That includes businesses: a café, for example, may make and display its own
Wi-Fi sign, and may pay a print service to print it. **Please don't sell the models**, neither as
files nor as prints.

**Using the code.** The source code is licensed for non-commercial use under the
[PolyForm Noncommercial License 1.0.0](LICENSE). Using it in a commercial product or service is
not permitted. The permission for businesses above is granted in addition to that license and
covers only making models with the app.

If you would like to do more than this, please get in touch.

Third-party components keep their own licenses: three.js and qrcode (MIT), jsQR (Apache-2.0).
City height data: GHSL GHS-BUILT-H R2023A (© European Union, CC BY 4.0); landmarks: Wikidata
(CC0).

## Support

CoD3s is free and will stay that way. If it brought a smile to your desk or your front door,
you can support my work on [Ko-fi](https://ko-fi.com/T0Q82BXFGL) ☕. Feedback and feature
ideas are just as welcome as GitHub issues. Thank you!
