/**
 * "Fix it" (SPEC F20a): search for a variant of a model that passes both scan checks, first
 * with new seeds at the current max height, then at progressively lower max heights.
 * The scan check itself is passed in, so this runs (and is tested) without a browser.
 */
import { buildModel, type Model } from './pipeline';
import { normalizeParams, type CityParams } from './params';
import { randomSeed } from './rng';

/** Outcome of the scan checks for one model: both pass, only the top-down one, or neither. */
export type ScanKind = 'ok' | 'warn' | 'fail';

/** Seeds tried per height step, height factor per step, max attempts. */
export const FIX_SEEDS = 4;
export const FIX_STEP = 0.85;
export const FIX_MAX_TRIES = 28;
/** "Keep my towers": layouts tried at the current max height. */
export const FIX_KEEP_TOWERS_TRIES = 12;

export interface FixOptions {
  /** The model to improve, as built from `params`. */
  start: Model;
  /** The user's parameters the start model was built from; only max height and seed change. */
  params: CityParams;
  /** Target model width (mm), as passed to buildModel. */
  width?: number;
  /** Only try new layouts, never lower the towers. */
  keepTowers: boolean;
  /** Settle for a "warn" variant if no variant passes both checks (when the start model fails). */
  acceptWarn: boolean;
  evaluate: (model: Model) => ScanKind;
  /** Stops the search before its next try; `searchFix` then resolves to null. */
  signal?: AbortSignal;
  /** Called before each try with its number (from 1), the try limit and the max height tried. */
  onTry?: (n: number, maxTries: number, maxHeight: number) => void;
  /** Awaited before each try, e.g. to let the browser paint and handle input. */
  pause?: () => Promise<void>;
  newSeed?: () => string;
}

export interface FixResult {
  /** Max height and seed of the variant found, if any. */
  pick?: Pick<CityParams, 'maxHeight' | 'seed'>;
  /** True if `pick` passes both checks, false if it is only an accepted "warn" variant. */
  fixed: boolean;
  tries: number;
}

/** Resolves to null if `signal` aborted the search. */
export async function searchFix(o: FixOptions): Promise<FixResult | null> {
  const { start, params, keepTowers } = o;
  const { minHeight, maxHeight } = start.params;
  // The robustness level the start model settled on (after any fallback) fits this content.
  const ecl = start.qr.errorCorrection;
  const maxTries = keepTowers ? FIX_KEEP_TOWERS_TRIES : FIX_MAX_TRIES;
  const perStep = keepTowers ? maxTries : FIX_SEEDS;
  const newSeed = o.newSeed ?? randomSeed;
  let tries = 0;
  let found: CityParams | undefined;
  let fallback: CityParams | undefined;
  let h = maxHeight;
  while (tries < maxTries && !found) {
    for (let k = 0; k < perStep && tries < maxTries && !found; k++, tries++) {
      await o.pause?.();
      if (o.signal?.aborted) return null;
      const candidate = normalizeParams({ ...params, maxHeight: h, seed: newSeed() });
      o.onTry?.(tries + 1, maxTries, candidate.maxHeight);
      const kind = o.evaluate(buildModel(start.text, ecl, candidate, o.width));
      if (kind === 'ok') found = candidate;
      else if (kind === 'warn') fallback ??= candidate;
    }
    if (keepTowers || h <= minHeight + 1e-9) break;
    h = Math.max(minHeight, h * FIX_STEP);
  }
  const pick = found ?? (o.acceptWarn ? fallback : undefined);
  return { pick: pick && { maxHeight: pick.maxHeight, seed: pick.seed }, fixed: !!found, tries };
}
