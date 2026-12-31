/** The app's state: the single source of truth that the render functions read from. */
import type { Model } from '../core/pipeline';
import type { TileLayout } from '../core/tiles';
import type { InputError } from '../core/errors';
import type { CityParams, ErrorCorrection } from '../core/params';
import type { ScanVerdict } from './scan';

export type Mode = 'text' | 'wifi';

/** Why the shown model no longer matches the input: a rebuild is coming, or the input must be fixed first. */
export type StaleReason = 'updating' | 'invalid' | 'incomplete';

export interface AppState {
  mode: Mode;
  /** Content of the Link / text box (Wi-Fi details are read from their fields). */
  text: string;
  /** Robustness the user chose; a model whose content doesn't fit uses a lower one (`model.qr`). */
  ecl: ErrorCorrection;
  /** Parameters as the user set them; buildModel normalises them. */
  params: CityParams;
  /** Target model width (mm); the module size is derived from it. */
  width: number;
  /** Largest printable edge (mm); larger models are split into tiles. */
  maxPrint: number;
  /** Experimental features; windows and doors are `params.facades`. */
  expCityStyles: boolean;
  exp3mf: boolean;
  /** Whether the user has typed into (or uploaded) the Wi-Fi fields; until then nothing is flagged. */
  wifiTouched: boolean;
  /** Width / bed size fields whose typed value is out of range, in the order they went bad. */
  sizeErrors: Map<'width' | 'maxPrint', InputError>;
  /** False if the 3D preview (and with it the scan check) could not start. */
  webgl: boolean;
  /** True while the browser has taken the graphics context away; it usually comes back. */
  graphicsLost: boolean;

  /** The model shown, its tile layout and its scan verdict (null if the check could not run). */
  model?: Model;
  tiles?: TileLayout;
  verdict?: ScanVerdict | null;
  /** Set while `model` no longer matches the input. */
  stale?: StaleReason;
  /** Fix it search; `progress` is "n/N" while it runs, for the compact bar. */
  fix: { running: boolean; progress: string };
  /** Let the buildings rise when the next model appears (first load, new layout, new upload). */
  animateNext: boolean;
  /** Real-city styles run Fix it by themselves, at most once per input change. */
  autoFixPending: boolean;
}

/** What the Result area shows: the verdict, or why there is none (yet). */
export type ScanState = ScanVerdict['kind'] | 'pending' | 'stale';

export function scanState(s: AppState): ScanState {
  return s.stale ? 'stale' : (s.verdict?.kind ?? 'pending');
}

export function isTiled(s: AppState): boolean {
  return (s.tiles?.perAxis ?? 1) > 1;
}
