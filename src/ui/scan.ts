/** The scan verdict card: top-down and simulated-phone checks for a model (SPEC F20). */
import type { Model } from '../core/pipeline';
import { printWarnings } from '../core/params';
import { parseWifi } from '../core/wifi';
import { escapeXml as escapeHtml } from '../core/util';
import type { Viewer } from './viewer';

export interface ScanResult {
  kind: 'ok' | 'warn' | 'fail' | 'pending';
  html: string;
}

/** Phone held this many footprints above the model for the perspective check. */
export const PHONE_DISTANCE = 2;

/** What screen readers hear for each verdict (the card itself is re-rendered on every change). */
export const SCAN_ANNOUNCEMENT: Record<Exclude<ScanResult['kind'], 'pending'>, string> = {
  ok: 'Scan check: scans from above and for a phone held close.',
  warn: 'Scan check: scans only from straight above. A phone held close may struggle. Fix it is available.',
  fail: "Scan check: won't scan. Do not print this. Fix it is available.",
};

const FIX_NOTE =
  '<p class="fix-note"><b>Fix it</b> tries new layouts first and lowers the towers only if that is not enough. ' +
  '<b>Keep my towers</b> only tries new layouts at the current height.</p>';
const FIX_BUTTONS =
  '<button type="button" class="fix" data-fix><span aria-hidden="true">🛠</span> Fix it</button>' +
  '<button type="button" class="secondary fix" data-fix-layouts>Keep my towers, new layouts only</button>';
const PHONE_TEST_BUTTON =
  '<button type="button" class="secondary fix" data-phone-test><span aria-hidden="true">📱</span> Test with your phone</button>';

/** Readable description of decoded content; Wi-Fi payloads are summarised without the password. */
function describe(text: string): string {
  const w = parseWifi(text);
  if (!w) return escapeHtml(text);
  return `Wi-Fi “${escapeHtml(w.ssid)}” (${w.security === 'nopass' ? 'open' : w.security}${w.hidden ? ', hidden' : ''})`;
}

/**
 * Render the checks as one verdict card: a headline (Scans ✓ / Scans only from straight above ⚠ /
 * Won't scan ✗), the issues behind it, including print warnings, and the actions that can help.
 */
export function evaluateScan(viewer: Viewer, model: Model): ScanResult {
  const { meshes, params, city, text } = model;
  try {
    const top = viewer.scanCheck(meshes.combined, params.baseThickness, meshes.footprint, city.size);
    const phone = viewer.scanCheck(meshes.combined, params.baseThickness, meshes.footprint, city.size, {
      height: meshes.height - params.baseThickness,
      distanceFactor: PHONE_DISTANCE,
    });
    const phoneCm = ((meshes.footprint * PHONE_DISTANCE) / 10).toFixed(0);
    const topOk = top?.text === text && top.upright;
    const phoneOk = phone?.text === text && phone.upright;
    const issues: string[] = [];
    let kind: ScanResult['kind'];
    let head: string;
    if (topOk) {
      kind = phoneOk ? 'ok' : 'warn';
      head = phoneOk ? 'Scans ✓' : 'Scans only from straight above ⚠';
      if (!phoneOk) {
        issues.push(
          `<li data-issue="phone">A phone held about ${phoneCm} cm above can't read it: tall towers hide streets in perspective. ` +
            `Scanning straight down from farther away should still work.</li>`,
        );
      }
    } else {
      kind = 'fail';
      head = "Won't scan ✗ · don't print this";
      issues.push(
        top && top.text === text
          ? '<li data-issue="top">From above the code reads mirrored or rotated.</li>'
          : top
            ? `<li data-issue="top">From above it decodes to “${describe(top.text)}” instead.</li>`
            : `<li data-issue="top">From above the code can't be decoded.</li>`,
      );
    }
    for (const w of printWarnings(params)) issues.push(`<li data-issue="print">${escapeHtml(w)}</li>`);
    const content = topOk
      ? `<div class="sub">Reads as <span id="scan-text">${describe(text)}</span>` +
        (phoneOk ? `, also for a phone held about ${phoneCm} cm above.` : ' from straight above.') +
        '</div>'
      : '';
    const fixable = kind !== 'ok';
    return {
      kind,
      html:
        `<div class="verdict">${head}</div>${content}` +
        (issues.length ? `<ul class="issues">${issues.join('')}</ul>` : '') +
        (fixable ? FIX_NOTE : '') +
        `<div class="scan-actions">${fixable ? FIX_BUTTONS : ''}${topOk ? PHONE_TEST_BUTTON : ''}</div>`,
    };
  } catch (e) {
    console.error(e);
    return { kind: 'pending', html: 'Scan check failed to run in this browser.' };
  }
}
