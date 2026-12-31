# CoD3s · QR Skylines · Project status

An honest snapshot of where CoD3s stands: what has been verified, how the app relates to
[SPEC.md](SPEC.md), and what is still open. For what the app does and how to use it, see
[README.md](README.md).

## Verified (2026-12-31)

- **Real print:** a printed model scans with a real phone.
- **Unit tests (Vitest): 88/88.** Watertight, 2-manifold meshes (including random content,
  extreme parameters and every tile), volumes, a ray-cast top view that decodes back to the
  content, layer snapping, Wi-Fi escaping, mirror detection, width-based sizing, tile layout,
  the ZIP writer, the 3MF package, the city styles, windows and doors (closed meshes, no
  overhang flatter than 45°, unchanged top view, identical openings in tiles), the Fix it
  search (with a stubbed scan check) and which field each input error points to.
- **Browser tests (Playwright): 53/53** in Chromium against the production build, covering
  uploads, downloads, tiling, Fix it, the phone test, accessibility checks and all three
  Experimental toggles.
- **CI:** the GitHub workflow builds and runs the unit and browser tests on every push and
  pull request, and deploys `main` to GitHub Pages. Both work.
- **Production headers:** verified by serving `dist/` with the same Content Security Policy
  and running the browser tests against it.
- **3MF in Bambu Studio:** opened as a project, it loads as one object with two parts, base
  on filament 1 and buildings on filament 2, with no mesh errors.
- **Performance:** the default model has about 11,000 triangles. A version 40 code builds in
  about 0.2 s (core only, about 400,000 triangles). In the browser, a version 35 code at
  99 mm rebuilds in about 0.7–1.0 s including both scan renders (about 310,000 triangles,
  15 MB STL).

## Alignment with the specification

The app matches [SPEC.md](SPEC.md) v1.3. The Experimental features (real-world city styles,
multi-colour 3MF, windows and doors), previously listed here as deviations, are now part of
the specification.

## Open issues

1. **Docker image not verified.** The development machine has no Docker daemon, so the image
   has not been built or run yet.
2. **Browser coverage.** The automated tests run in Chrome only. Firefox and Safari, which
   SPEC N3 lists as supported, are untested.
3. **Large codes rebuild slowly.** Every rebuild runs on the main thread, including two scan
   renders, so large codes (version 30+) take close to a second per change. *Fix it* runs up
   to 28 such checks, so on large codes it can take a while.
4. **Tiles have no alignment features.** Tiles are cut straight between QR squares and glued
   edge to edge; there are no pins or dovetails, and gaps at the seams can make scanning
   harder. Tiles are always `k × k`, which assumes a square printer bed.
5. **Fix it is a bounded random search.** It can report that nothing was found, for example
   with very small squares and tall towers. In that case, increase the width or lower the
   max height manually.
6. **3MF tested in Bambu Studio only.** Bambu Studio warns that the file is not from Bambu
   Lab but loads it correctly. The 3MF deliberately carries no colours: Bambu Studio would
   match them to the project's filaments itself and ignore the per-part filament assignment.
7. **No printer presets for the bed size.** Users need to know their bed's shorter edge.
   Presets are tracked as a GitHub feature request.
8. **Windows and doors are not test-printed.** They are recesses of about 0.3–0.6 mm with
   sloped tops (steeper than 45°), on whole layers. Whether they come out crisp with a
   0.4 mm nozzle, and how they look in a phone scan of a real print, is still unverified.
   They raise the default model from about 11,000 to 56,000 triangles. QR squares under
   1.5 mm (dense codes at small widths) get no openings, as there is no room for them; the app
   says so.
