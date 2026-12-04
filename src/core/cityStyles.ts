/**
 * Real-world city height maps baked by scripts/bake-cities.mjs.
 * Each map is stretched over the whole model (QR + border); north is the top edge.
 */
import baked from '../data/city-styles.json';

export interface CityStyle {
  id: string;
  name: string;
  sizeKm: number;
  grid: number;
  maxM: number;
  gamma: number;
  landmarks: { name: string; heightM: number; r: number; c: number }[];
  /** Row-major skyline profile 0..1 (see heightToProfile); 0 = water, parks or low-rise. */
  profile: Float32Array;
}

export const GENERIC_STYLE = 'generic';
export const CITY_DATA_ATTRIBUTION: string = baked.attribution;

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Real heights at or below this sit at the minimum model height (about 2-3 floors). */
const FLOOR_M = 8;
/** Real heights at or above this reach the maximum model height. Shared by all cities. */
const REFERENCE_M = 300;

/**
 * Real metres -> 0..1 on one log scale shared by every city. A log scale keeps 20 m and 40 m
 * blocks apart while 250 m towers still stand out, and the shared reference keeps cities
 * different: Paris stays an even mid-rise city, Manhattan gets two tall clusters.
 */
export function heightToProfile(m: number): number {
  if (m <= FLOOR_M) return 0;
  return Math.min(1, Math.log(m / FLOOR_M) / Math.log(REFERENCE_M / FLOOR_M));
}

export const CITY_STYLES: CityStyle[] = baked.styles.map((s) => ({
  id: s.id,
  name: s.name,
  sizeKm: s.sizeKm,
  grid: s.grid,
  maxM: s.maxM,
  gamma: s.gamma,
  landmarks: s.landmarks,
  profile: Float32Array.from(decode(s.data), (v) => heightToProfile(s.maxM * Math.pow(v / 255, 1 / s.gamma))),
}));

export function findCityStyle(id: string): CityStyle | undefined {
  return CITY_STYLES.find((s) => s.id === id);
}

/**
 * Highest profile value under a block footprint on a `size` x `size` model grid,
 * so a landmark cell is never missed by a block that covers it.
 */
export function sampleProfile(style: CityStyle, size: number, r0: number, c0: number, h: number, w: number): number {
  const g = style.grid;
  const gr0 = Math.floor((r0 / size) * g);
  const gr1 = Math.max(gr0, Math.ceil(((r0 + h) / size) * g) - 1);
  const gc0 = Math.floor((c0 / size) * g);
  const gc1 = Math.max(gc0, Math.ceil(((c0 + w) / size) * g) - 1);
  let best = 0;
  for (let r = gr0; r <= Math.min(g - 1, gr1); r++) {
    for (let c = gc0; c <= Math.min(g - 1, gc1); c++) best = Math.max(best, style.profile[r * g + c]);
  }
  return best;
}
