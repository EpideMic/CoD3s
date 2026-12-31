# CoD3s · QR Skylines · Product feedback

Review of 28 December 2026, version at commit `5f73c07`. A prioritised list of fixes, changes
and possible features. **All bugs (B1–B11) were fixed and C1 and C2 were done by 31 December
2026**; nothing else is decided or implemented yet. Line numbers refer to the reviewed commit.

## How to read this

Six reviewers used the running app independently: three customers (**Maker** with a small
multi-colour printer, **Café** owner with only a phone, **Seller** of event pieces and gifts),
a product owner (**PO**), a **QA** engineer and a **Market** analyst.

**They were simulated by AI, not real people.** What they did in the app is real; what they
would want is informed opinion. No model was printed, no slicer or real phone was used, and only
Chromium was tested. "Several reviewers agree" is a hint, not proof of demand.

- **Value** and **Effort** are rough estimates: H / M / L and S / M / L.
- **Checked** in the bug table means the bug was reproduced a second time, separately from the
  reviewer who found it.

## Summary

The core is strong. Default models scan, exported files were correct in every combination
tested, and *Fix it* does its job. The scan check combined with the city look is the real
difference: the market review found no current tool that offers both.

The weak spots are around that core:

1. **"Scans ✓" can reassure when something is wrong**, such as a lost or impossible Wi-Fi
   password or a mistyped link.
2. **Everything stops at the download.** Print instructions stay behind in the browser, and a
   reload loses the design.
3. **The print doesn't say what it is for.** Guests see a city, not "Guest Wi-Fi".
4. **It is unclear whether a business may use the app.**

### Suggested order

| When | What |
|------|------|
| **Done** | Bugs B1–B11, C1 (content checks), C2 (usage rights) |
| **Now** | C3 (clear example and promise) |
| **Next** | F1 (print package), F2 (remember settings, with printer presets), C4 (heights that fit the size), C5 (file names) |
| **Later** | F3 (label), F4 (design link), F5 (save picture), then whatever real feedback asks for |

F3 is the most requested feature, but also one of the larger ones. A test print with a
hand-made label would be a cheap way to try the idea first.

## Bugs

| ID | Problem | How to see it | Likely cause | Severity | Effort | Checked |
|----|---------|---------------|--------------|----------|--------|---------|
| **B1** ✅ fixed | **An uploaded Wi-Fi code can lose its password.** The app still says "same content" and "Scans ✓", but the print won't join the network. | Upload a QR code containing `WIFI:T:WPA3;S:Home;P:secret123;;`. Security becomes "No password". | Unknown security types become `nopass` (`src/core/wifi.ts:51`) | High | S | Yes |
| **B2** ✅ fixed | **Fix it can run on an outdated model.** It then changes the tower height for content that is no longer there, and may report "Fixed ✓" beside a yellow verdict. | Max height 30, clear the content, click *Fix it*: still enabled, and it lowers the height. | `renderStale` locks only the downloads; `runFix` has no check for an outdated model | High | S | Yes. The contradictory verdict was seen by QA only |
| **B3** ✅ fixed | **Robustness stays lowered.** After a long text is shortened, the code keeps the weaker setting without saying so. | Paste about 1,900 characters (High drops to Medium), then enter a short link. | `src/main.ts:191` overwrites the chosen level with the one used | Medium | S | Yes |
| **B4** ✅ fixed | **Comma decimals are misread.** `99,5` becomes 995 mm and 5 × 5 tiles. | Type `99,5` as model width. Not tested in a German-language browser. | Native number field drops the comma | Medium | S | Yes |
| **B5** ✅ fixed | **A slow upload overwrites newer typing.** | Upload a very large QR image and type at once. | `inputChanged()` (`src/main.ts:100`) does not abort the upload, although its comment block says it does | Medium | S | Yes |
| **B6** ✅ fixed | **Losing the graphics context shows "Won't scan ✗".** The model is fine; only the check failed. | Force a WebGL context loss, then edit the content. How often this happens on real devices is unknown. | No context-loss handling in `src/ui/viewer.ts` | Medium | S | Yes |
| **B7** ✅ fixed | **Large models look dark grey** in *City view*, so the showpiece size looks worst. | Choose *Display · 400*. | Fixed fog distance (`src/ui/viewer.ts:82`) | Medium | S | Yes |
| **B8** ✅ fixed | **On phones, the first tap after typing can be lost.** | At 390 × 844, type content, then tap *3 · Print*. Seen in phone emulation; confirm on a real phone. | The bottom bar hides while typing and returns under the finger (`src/style.css:332`) | Medium | S | Yes |
| **B9** ✅ fixed | **The phone test makes no sense on a phone.** It asks you to point your phone at the screen you are holding. | Open *Test with your phone* on a phone. | Text assumes a desktop. Suggest "ask someone to scan your screen" | Medium | S | Two reviewers |
| **B10** ✅ fixed | **Windows and doors silently do nothing on small squares.** | Default link at 60 mm: no change. At 62 mm they appear. | Known limit (STATUS.md), but the app doesn't mention it | Low | S | Yes |
| **B11** ✅ fixed | **Small layout faults:** a long link is cut off in the result box; "Scans ✓" breaks across lines at 320 px. | A 47-character link at 1440 px; any content at 320 px. | `src/style.css:193`; narrow bottom bar | Low | S | One reviewer each |

**Also fixed:** an image dropped beside the drop area is now read, instead of the browser possibly
opening it and leaving the app. Tested with a simulated drop, not a real drag.

## Changes to what exists

| ID | Change | Why | Asked for by | Value | Effort |
|----|--------|-----|--------------|-------|--------|
| **C1** ✅ done | **Check the content, not just the scan.** Warn, without blocking, about WPA passwords outside 8–63 characters, network names over 32 bytes, links without `https://` or with typos (`htps://`), and stray spaces. Add *Open this link to check*. | Today `abc` as a WPA password and `htps://…` both get a green verdict. The mistake shows only after printing. | Maker, Café, QA, PO | H | S |
| **C2** ✅ done | **Say who may use the app and the models.** Put the README's "the models are yours, to print, give away or sell" into the app, and state whether a business may use the hosted app. **Decided:** businesses may use the app for their own models; models and prints may not be sold. | The app says only "Free for non-commercial use". A café making its own sign can't tell if it is allowed. | Café, Seller, Market | H | S |
| **C3** | **Make the first view clearer.** Label the prefilled link as an example, and say "It scans. It's free. Nothing leaves your device." Add a link-preview image and tags. | A first-time user can download a city that links to CoD3s itself. The privacy promise is hardly visible. | PO, Café, Market | H | S |
| **C4** | **Let heights suit the size.** Scale or suggest heights with the size presets, and offer to restore the height after *Fix it*. | At 400 mm the city is only 10.88 mm tall and looks flat. The other way round, 60 mm towers stay on a 100 mm coaster. A height lowered by *Fix it* also carries over to the next piece. | Maker, Seller | H | S–M |
| **C5** | **Unique file names.** Add the width, keep the end of long links, and offer an optional piece name. | `…/guests/table-1` and `…/table-2` download under the same name. | Seller, Maker | H | S |
| **C6** | **A real flat coaster,** or rename the preset "Small". | *Coaster* only sets the width; the towers are uneven, so a cup would probably wobble. | Maker, PO | M–H | S |
| **C7** | **Undo for *New layout* and *Fix it*.** | One click too many loses a layout you liked. | Maker | M | S |
| **C8** | **Simplify *2 · City*.** Start with *New layout*, max height and a few named looks; move the other sliders to *Advanced*. | Seven sliders come first. The Maker found several made no difference to scanning. | PO, Maker | M | S–M |
| **C9** | **Tidy up *Experimental*.** Make 3MF a normal download and move the city styles into *City*, described as "inspired by". Keep windows and doors there until test-printed. | 3MF is already on by default. The styles are hard to find, and also hard to recognise as their cities. | PO, Maker | M | S |
| **C10** | **One clear message in the result.** For example "Scans ✓ · 2 print warnings", with what the code says visible on phones without opening *Details*. | Green can sit beside "may hide streets", and phones hide the warnings altogether. | Maker, Café | M | S |
| **C11** | **Exact values for sliders,** by number field or in steps of one layer. | Small keyboard steps can change the number without changing the model. | QA | M | M |

## New features

| ID | Feature | Why | Asked for by | Value | Effort |
|----|---------|-----|--------------|-------|--------|
| **F1** | **Print package.** One ZIP with the model, a picture and a short note: size, colours, layer height, colour-change layer. Also as text to copy. Extends [issue #2](https://github.com/EpideMic/CoD3s/issues/2). | The app says to send the STL to whoever prints it, but the instructions stay in the browser. Only tiled models include a text file. | Café, Seller, PO, Market | H | S–M |
| **F2** | **Remember printer and settings** on the device: bed, layer height, width. Never Wi-Fi passwords. Combine with printer presets, [issue #4](https://github.com/EpideMic/CoD3s/issues/4). | A reload resets everything. | Maker, PO, QA, Café | H | S–M |
| **F3** | **Text or icon label** on a strip outside the QR code's blank border: "Guest Wi-Fi", "Menu", a name. | Nothing on the print says what scanning does. Labels are common in competing tools. | Café, Maker, PO, Market | H | M–L |
| **F4** | **Design link** that restores a design, with the settings after the `#` so they aren't sent to the server. Not for Wi-Fi, as it would contain the password. | Sharing for approval, reprinting, returning later. | Seller, PO, Maker | M–H | M |
| **F5** | **Save picture** of the city and the top view. | Approval, listings and sharing. The top view already exists in the phone test. | Seller, Café | M–H | S |
| **F6** | **Feedback link:** "Printed one? Tell me how it went", with settings to copy that never include the content. | There is currently no signal about what real users need, and tracking would break the privacy promise. | PO | H | S |
| **F7** | **Hanging hole, magnet recess or stand.** | Door and Wi-Fi signs need fixing somehow; competitors offer it. | Market | M | M |
| **F8** | **NFC tag pocket** with a named pause layer. | Tapping works where scanning doesn't. Already common on MakerWorld, so it is catching up. Needs a test print. | Market | M | M |
| **F9** | **Contact, phone and email forms** with short output and a suggested width. | Standard elsewhere. An ordinary contact card is dense: 1.36 mm squares at 99 mm. | Market, Seller | M | S–M |
| **F10** | **Choose other colours,** with a contrast check. | Brand and home colours; today everything assumes black and white. | Seller | M | M |
| **F11** | **German interface** and simpler wording. | The page stays English on a German phone, and terms like STL and AMS are unexplained. | Café | M | M |
| **F12** | **Aids for joining tiles,** perhaps a printable backing frame. Known open issue. | Gluing nine tiles by eye is off-putting. | Maker | M | M–L |
| **F13** | **Small batches:** one link per line, one ZIP. As a first step, show a hint when several links are pasted. | 30 table links mean 30 manual rounds; pasted together they become one dense code. | Seller | M | L (hint: S) |

## Market view

- **Competition:** printable QR generators are plentiful and mostly free. For example,
  [GenQRCode](https://genqrcode.com/generator/stl) offers about 15 content types, frame text and
  logos, and [PrintPal](https://printpal.io/tools/qr-code-generator) offers labels, a keyring
  hole and a stand. CoD3s should compete on looks and reliability, not on the number of options.
- **Best audience (opinion):** hobby printers making Wi-Fi signs, coasters and gifts. They own a
  printer and fit the licence. Businesses may use the app for their own signs,
  but selling prints is not allowed, so gift sellers are not an audience.
- **Best channel:** Printables Apps, which
  [launched in December 2026](https://3dprinting.com/news/printables-apps-launches-as-a-new-home-for-browser-based-3d-printing-tools/).
  It ranks apps by likes and opens. The app already has the ownership tag; the listing itself
  could not be checked. Add three or four sample models with **photos of real prints**.
- **Selling points to use:** no account, nothing uploaded, and the code itself never expires.
- **Don't claim to be first:** a
  [QR code city](https://blogs.sw.siemens.com/news/qrcode-city/) was printed in 2012.
- **Small housekeeping:** [DENSO WAVE](https://www.qrcode.com/en/faq.html) suggests a trademark
  line where "QR Code" is used. The app has none.
- **Not found:** reliable market sizes or download numbers for competing models.

## Where the reviewers disagreed

- **City styles:** the Maker found them among the most giftable features, and the PO would make
  them standard. The Café owner saw no use for more of them. Suggestion: promote the existing
  five, add no more.
- **Label effort:** estimates ranged from M to L. The PO notes that it breaks the square-grid
  assumption in the mesh, the tiles and the scan check.
- **Label timing:** customers want it soon; the PO would wait for real feedback first.

## Not worth building now

- **Dynamic codes with tracking, accounts or cloud storage:** need a server and break the
  "nothing leaves your device" promise.
- **More cities or more shape sliders:** little gain for the effort.
- **A logo inside the QR code:** costs scan reliability. A label does the job better.
- **Analytics:** the feedback link (F6) fits the privacy promise.

## Tests to add

Tests for B1–B11 and C1 were added with the fixes. Still missing:

- The app without any WebGL from the start
- Decoding the *downloaded* STL from above, end to end
- The existing browser tests in Firefox and WebKit (known open issue)
