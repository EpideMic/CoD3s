/** Content + parameters → QR matrix → city grid → meshes. */
import { encodeQr, type QrMatrix } from './qr';
import { generateCity, type CityGrid } from './city';
import { buildCityMeshes, type CityMeshes } from './mesh';
import { parseWifi } from './wifi';
import { normalizeParams, type CityParams, type ErrorCorrection } from './params';

export interface Model {
  text: string;
  params: CityParams;
  qr: QrMatrix;
  city: CityGrid;
  meshes: CityMeshes;
}

/**
 * Build the model. With `targetWidth` (mm) the module size is derived so the square footprint
 * equals that width (clamped to the module size range).
 */
export function buildModel(
  text: string,
  errorCorrection: ErrorCorrection,
  params: Partial<CityParams>,
  targetWidth?: number,
): Model {
  const qr = encodeQr(text, errorCorrection);
  let p = normalizeParams(params);
  if (targetWidth && Number.isFinite(targetWidth) && targetWidth > 0) {
    p = normalizeParams({ ...p, moduleSize: targetWidth / (qr.size + 2 * p.quietZone) });
  }
  const city = generateCity(qr, p);
  const meshes = buildCityMeshes(city, p);
  return { text, params: p, qr, city, meshes };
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
