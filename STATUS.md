# CoD3s · QR Skylines · Project status

What is verified, deviations from [SPEC.md](SPEC.md) and known issues.
For what the app does and how to use it, see [README.md](README.md).

## Verified (2026-12-14)

- **Real print:** a printed model scans with a real phone.
- **Unit tests (Vitest): 76/76.** Watertight, 2-manifold meshes (also on random content,
  extreme parameters and every tile), volumes, ray-cast top view decoding back to the
  content, layer snapping, Wi-Fi escaping, mirror detection, width-based sizing, tile layout,
  the ZIP writer, the 3MF package, the city styles and the experimental windows and doors
  (closed meshes, no overhang flatter than 45°, unchanged top view, same openings in tiles),
  the Fix it search (with a stubbed scan check) and which field each input error names.
- **Browser tests (Playwright): 37/37** in Chrome against the production build, including
  uploads, downloads, tiling, Fix it, the phone test and all three Experimental toggles.
- **CI:** the GitHub workflow runs type-check, unit and browser tests on every push and pull
  request and deploys `main` to GitHub Pages; both work.
- **Production headers:** verified by serving `dist/` with the same CSP and running the
  browser tests against it.
- **3MF in Bambu Studio:** opened as a project, it loads as one object with two parts, base
  on filament 1 and buildings on filament 2, with no mesh errors.
- **Performance:** the default model has about 11,000 triangles. A version 40 code builds in
  about 0.2 s (core, about 400,000 triangles). In the browser, a version 35 code at 99 mm
  rebuilds in about 0.7–1.0 s including both scan renders (about 310,000 triangles, 15 MB STL).

## Deviations from the specification

1. **Real-world city styles** (Experimental) are not described in SPEC.md.
2. **Windows and doors** (Experimental) are not described in SPEC.md.

## Open issues

1. **Docker image not verified:** there is no Docker daemon on the development machine.
2. **Browser coverage:** the automated tests run in Chrome only. Firefox and Safari, which
   SPEC N3 lists, are untested.
3. **Large codes rebuild slowly.** Each rebuild runs on the main thread, including two scan
   renders, so large codes (version 30+) take close to a second per change. *Fix it* runs up
   to 28 such checks, so on large codes it can take a while.
4. **Tiles have no alignment features.** Tiles are cut straight between QR squares and must
   be glued edge to edge; there are no pins or dovetails, and gaps at the seams can make
   scanning harder. Tiles are always `k × k` (square printers assumed).
5. **Fix it is a bounded random search.** It can report that nothing was found (e.g. very
   small squares with tall towers); then increase the width or lower the height yourself.
6. **3MF tested in Bambu Studio only.** Bambu Studio warns that the file is not from Bambu
   Lab; it still loads correctly. The 3MF has no colours on purpose: Bambu Studio would match
   them to the project's filaments itself and ignore the file's filament per part.
7. **No printer presets for the bed size.** Users must know their bed's shorter edge.
   Presets are requested as a GitHub feature request.
8. **Windows and doors are not test-printed.** They are recesses about 0.3–0.6 mm deep with
   sloped tops (steeper than 45°), on whole layers. Whether they come out crisp with a 0.4 mm
   nozzle, and how they look in the phone scan of a real print, is still unverified. They
   raise the default model from about 11,000 to 56,000 triangles. QR squares under 1.5 mm
   (dense codes at small widths) get no windows: there is no room for them.
