/** Content + parameters → QR matrix → city grid → meshes. */
import { encodeQr, type QrMatrix } from './qr';
import { generateCity, type CityGrid } from './city';
import { buildCityMeshes, type CityMeshes } from './mesh';
import { parseWifi } from './wifi';
import { findCityStyle } from './cityStyles';
import {
  ECL_NAME,
  ECL_ORDER,
  MAX_SLENDER_RATIO,
  normalizeParams,
  snapNote,
  type CityParams,
  type ErrorCorrection,
} from './params';

export interface Model {
  text: string;
  params: CityParams;
  qr: QrMatrix;
  city: CityGrid;
  meshes: CityMeshes;
  /** User-facing explanations of values the build adjusted (layer snapping, height cap, EC level). */
  notes: string[];
}

/**
 * Build the model. With `targetWidth` (mm) the module size is derived so the square footprint
 * equals that width (clamped to the module size range). Real-city styles keep their towers within
 * the slender-tower limit (SPEC F22) so they never show a print warning.
 */
export function buildModel(
  text: string,
  errorCorrection: ErrorCorrection,
  params: Partial<CityParams>,
  targetWidth?: number,
): Model {
  const qr = encodeQr(text, errorCorrection);
  const notes: string[] = [];
  let p = normalizeParams(params);
  if (targetWidth && Number.isFinite(targetWidth) && targetWidth > 0) {
    p = normalizeParams({ ...p, moduleSize: targetWidth / (qr.size + 2 * p.quietZone) });
  }
  const snapped = snapNote(params, p);
  if (snapped) notes.push(snapped);
  if (findCityStyle(p.cityStyle)) {
    const L = p.layerHeight;
    const cap = Math.floor((MAX_SLENDER_RATIO * p.moduleSize) / L + 1e-6) * L;
    if (p.maxHeight > cap + 1e-9) {
      p = normalizeParams({ ...p, minHeight: Math.min(p.minHeight, cap), maxHeight: cap });
      notes.push(`Towers kept at or below ${+p.maxHeight.toFixed(2)} mm (${MAX_SLENDER_RATIO}× the square size) so the city prints and scans well.`);
    }
  }
  const city = generateCity(qr, p);
  const meshes = buildCityMeshes(city, p);
  return { text, params: p, qr, city, meshes, notes };
}

/**
 * Build with the chosen EC level, falling back to lower levels if the content does not fit
 * (SPEC F4a). The level actually used is `model.qr.errorCorrection`.
 */
export function buildModelWithFallback(
  text: string,
  errorCorrection: ErrorCorrection,
  params: Partial<CityParams>,
  targetWidth?: number,
): Model {
  const levels = ECL_ORDER.slice(0, ECL_ORDER.indexOf(errorCorrection) + 1).reverse();
  let lastError: unknown;
  for (const ecl of levels) {
    try {
      const model = buildModel(text, ecl, params, targetWidth);
      if (ecl !== errorCorrection) model.notes.push(`Robustness lowered to ${ECL_NAME[ecl]} so the content fits.`);
      return model;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError;
}

/** Safe file name stem derived from the QR content. Never includes Wi-Fi passwords. */
export function fileStem(text: string): string {
  const wifi = parseWifi(text);
  const source = wifi ? `wifi ${wifi.ssid}` : text.replace(/^[a-z]+:\/\//i, '');
  const stem = source
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return stem || 'qr';
}
