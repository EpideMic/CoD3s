/** Model parameters: defaults, ranges and clamping (see SPEC §3.5). */
import { GENERIC_STYLE, findCityStyle } from './cityStyles';

export type QuietZoneStyle = 'city' | 'flat';
export type ErrorCorrection = 'L' | 'M' | 'Q' | 'H';

export interface CityParams {
  moduleSize: number;
  baseThickness: number;
  minHeight: number;
  maxHeight: number;
  layerHeight: number;
  quietZone: number;
  quietZoneStyle: QuietZoneStyle;
  maxBlockSize: number;
  mergeChance: number;
  downtown: number;
  skyscraperChance: number;
  setbackChance: number;
  /** 'generic' or the id of a real-city height map (cityStyles.ts). */
  cityStyle: string;
  /** Experimental: windows and doors recessed into the walls (mesh.ts, FacadeOptions). */
  facades: boolean;
  seed: string;
}

export const DEFAULT_PARAMS: CityParams = {
  moduleSize: 3,
  baseThickness: 1.92,
  minHeight: 0.96,
  maxHeight: 8.96,
  layerHeight: 0.16,
  quietZone: 4,
  quietZoneStyle: 'city',
  maxBlockSize: 3,
  mergeChance: 0.7,
  downtown: 0.6,
  skyscraperChance: 0.06,
  setbackChance: 0.35,
  cityStyle: GENERIC_STYLE,
  facades: false,
  seed: 'skyline',
};

export const DEFAULT_ERROR_CORRECTION: ErrorCorrection = 'Q';

type NumericKey = {
  [K in keyof CityParams]: CityParams[K] extends number ? K : never;
}[keyof CityParams];

export interface Range {
  min: number;
  max: number;
  step: number;
  integer?: boolean;
}

export const RANGES: Record<NumericKey, Range> = {
  moduleSize: { min: 1, max: 60, step: 0.1 },
  baseThickness: { min: 0.6, max: 10, step: 0.01 },
  minHeight: { min: 0.2, max: 20, step: 0.01 },
  maxHeight: { min: 0.2, max: 60, step: 0.01 },
  layerHeight: { min: 0.05, max: 0.6, step: 0.01 },
  quietZone: { min: 2, max: 8, step: 1, integer: true },
  maxBlockSize: { min: 1, max: 6, step: 1, integer: true },
  mergeChance: { min: 0, max: 1, step: 0.01 },
  downtown: { min: 0, max: 1, step: 0.01 },
  skyscraperChance: { min: 0, max: 0.5, step: 0.01 },
  setbackChance: { min: 0, max: 1, step: 0.01 },
};

function clampNum(v: unknown, r: Range, fallback: number): number {
  let n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) n = fallback;
  n = Math.min(r.max, Math.max(r.min, n));
  return r.integer ? Math.round(n) : n;
}

/** Return a fully valid parameter set; invalid values are clamped or defaulted. */
export function normalizeParams(input: Partial<CityParams>): CityParams {
  const p = { ...DEFAULT_PARAMS, ...input } as CityParams;
  const out = { ...p };
  for (const key of Object.keys(RANGES) as NumericKey[]) {
    out[key] = clampNum(p[key], RANGES[key], DEFAULT_PARAMS[key]);
  }
  // Snap Z values to the layer grid so the colour change and every roof fall on a layer boundary.
  const L = out.layerHeight;
  const snap = (v: number, f: (x: number) => number) => Math.round(f(Math.round((v / L) * 1e6) / 1e6) * L * 1e6) / 1e6;
  out.baseThickness = Math.max(L, snap(out.baseThickness, Math.round));
  out.minHeight = Math.max(L, snap(out.minHeight, Math.ceil));
  out.maxHeight = Math.max(out.minHeight, snap(out.maxHeight, Math.floor));
  out.quietZoneStyle = p.quietZoneStyle === 'flat' ? 'flat' : 'city';
  out.seed = String(p.seed ?? DEFAULT_PARAMS.seed);
  out.facades = p.facades === true;
  out.cityStyle = findCityStyle(String(p.cityStyle)) ? String(p.cityStyle) : GENERIC_STYLE;
  return out;
}

/** Print/scan warnings for a normalised parameter set (SPEC F22). */
export function printWarnings(p: CityParams): string[] {
  const out: string[] = [];
  const ratio = p.maxHeight / p.moduleSize;
  if (ratio > 4) {
    out.push(`Max height is ${(Math.ceil(ratio * 10) / 10).toFixed(1)}× the square size. Towers this slender may hide streets when scanned at an angle and can be fragile to print.`);
  }
  if (p.moduleSize < 2) {
    out.push(`QR squares under 2 mm are close to the limit of a 0.4 mm nozzle: streets and towers may print poorly and scan with low contrast.`);
  }
  return out;
}

/** Describe values that normalisation moved onto the layer grid, or null. */
export function snapNote(raw: Partial<CityParams>, p: CityParams): string | null {
  const moved = (k: 'baseThickness' | 'minHeight' | 'maxHeight') => raw[k] !== undefined && Math.abs(Number(raw[k]) - p[k]) > 1e-6;
  if (!moved('baseThickness') && !moved('minHeight') && !moved('maxHeight')) return null;
  return `Heights rounded to whole ${p.layerHeight} mm layers: base ${p.baseThickness} mm, buildings ${p.minHeight}–${p.maxHeight} mm.`;
}
