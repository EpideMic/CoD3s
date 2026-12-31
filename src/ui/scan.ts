/** Scan checks for a model (SPEC F20): the verdict, and the verdict card that shows it. */
import type { Model } from '../core/pipeline';
import type { ScanKind } from '../core/fixSearch';
import type { DecodedQr } from '../core/qr';
import { printWarnings } from '../core/params';
import { checkContent } from '../core/contentCheck';
import { parseWifi } from '../core/wifi';
import { escapeXml as escapeHtml } from '../core/util';
import type { Viewer } from './viewer';

export interface ScanVerdict {
  kind: ScanKind;
  /** What the top-down check decoded, or null. */
  top: DecodedQr | null;
  /** True if the top-down check read the content, upright. */
  topOk: boolean;
  /** True if the simulated phone read the content, upright. */
  phoneOk: boolean;
}

/** Phone held this many footprints above the model for the perspective check. */
export const PHONE_DISTANCE = 2;

/** What screen readers hear for each verdict (the card itself is re-rendered on every change). */
export const SCAN_ANNOUNCEMENT: Record<ScanKind, string> = {
  ok: 'Scan check: scans from above and for a phone held close.',
  warn: 'Scan check: scans only from straight above. A phone held close may struggle. Fix it is available.',
  fail: "Scan check: won't scan. Do not print this. Fix it is available.",
};

/** Run the top-down and simulated-phone checks. Null if they cannot run in this browser. */
export function checkScan(viewer: Viewer, model: Model): ScanVerdict | null {
  const { meshes, params, city, text } = model;
  if (viewer.contextLost) return null; // the picture would be blank, which is not a failed scan
  try {
    const top = viewer.scanCheck(meshes.combined, params.baseThickness, meshes.footprint, city.size);
    const phone = viewer.scanCheck(meshes.combined, params.baseThickness, meshes.footprint, city.size, {
      height: meshes.height - params.baseThickness,
      distanceFactor: PHONE_DISTANCE,
    });
    const topOk = top?.text === text && top.upright;
    const phoneOk = phone?.text === text && phone.upright;
    return { kind: topOk ? (phoneOk ? 'ok' : 'warn') : 'fail', top, topOk, phoneOk };
  } catch (e) {
    console.error(e);
    return null;
  }
}

const FIX_NOTE =
  '<p class="fix-note"><b>Fix it</b> tries new layouts first and lowers the towers only if that is not enough. ' +
  '<b>Keep my towers</b> only tries new layouts at the current height.</p>';
const FIX_BUTTONS =
  '<button type="button" class="fix" data-fix><span aria-hidden="true">🛠</span> Fix it</button>' +
  '<button type="button" class="secondary fix" data-fix-layouts>Keep my towers, new layouts only</button>';
const PHONE_TEST_BUTTON =
  '<button type="button" class="secondary fix" data-phone-test><span aria-hidden="true">📱</span> Test with <span class="not-on-phone">your</span><span class="on-phone">another</span> phone</button>';

/** Readable description of decoded content; Wi-Fi payloads are summarised without the password. */
function describe(text: string): string {
  const w = parseWifi(text);
  if (!w) return escapeHtml(text);
  return `Wi-Fi “${escapeHtml(w.ssid)}” (${w.security === 'nopass' ? 'open' : w.security}${w.hidden ? ', hidden' : ''})`;
}

/**
 * The verdict card: a headline (Scans ✓ / Scans only from straight above ⚠ / Won't scan ✗),
 * the issues behind it, including print warnings, and the actions that can help.
 */
export function scanCard(v: ScanVerdict, model: Model): string {
  const { meshes, params, text } = model;
  const phoneCm = ((meshes.footprint * PHONE_DISTANCE) / 10).toFixed(0);
  const issues: string[] = [];
  const doubtful = checkContent(text).warnings.length > 0;
  let head: string;
  if (v.kind === 'ok') {
    head = doubtful ? 'Scans ✓ · check the content' : 'Scans ✓';
  } else if (v.kind === 'warn') {
    head = 'Scans only from straight above ⚠';
    issues.push(
      `<li data-issue="phone">A phone held about ${phoneCm} cm above can't read it: tall towers hide streets in perspective. ` +
        `Scanning straight down from farther away should still work.</li>`,
    );
  } else {
    head = "Won't scan ✗ · don't print this";
    const { top } = v;
    issues.push(
      top && top.text === text
        ? '<li data-issue="top">From above the code reads mirrored or rotated.</li>'
        : top
          ? `<li data-issue="top">From above it decodes to “${describe(top.text)}” instead.</li>`
          : `<li data-issue="top">From above the code can't be decoded.</li>`,
    );
  }
  if (doubtful) issues.push('<li data-issue="content">The content itself may have a mistake: see the note below your content.</li>');
  for (const w of printWarnings(params)) issues.push(`<li data-issue="print">${escapeHtml(w)}</li>`);
  const content = v.topOk
    ? `<div class="sub">Reads as <span id="scan-text">${describe(text)}</span>` +
      (v.phoneOk ? `, also for a phone held about ${phoneCm} cm above.` : ' from straight above.') +
      '</div>'
    : '';
  const fixable = v.kind !== 'ok';
  return (
    `<div class="verdict">${head}</div>${content}` +
    (issues.length ? `<ul class="issues">${issues.join('')}</ul>` : '') +
    (fixable ? FIX_NOTE : '') +
    `<div class="scan-actions">${fixable ? FIX_BUTTONS : ''}${v.topOk ? PHONE_TEST_BUTTON : ''}</div>`
  );
}
