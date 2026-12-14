/** Split a large model into printable tiles along module boundaries (SPEC F23). */
import type { CityGrid } from './city';
import { buildCityMeshes, type CityMeshes, type GridRect } from './mesh';
import type { CityParams } from './params';
import { InputError } from './errors';

export interface TileLayout {
  /** Module indices where tiles start/end along one axis, from 0 to n (same for X and Y). */
  cuts: number[];
  /** Tiles per axis. */
  perAxis: number;
  /** Largest tile edge in mm. */
  maxEdge: number;
}

/**
 * Fewest equal-ish tiles per axis so that every tile edge is ≤ `maxPrint` mm.
 * Cuts fall between modules, so a module is never split. Throws if one module is larger
 * than the print area.
 */
export function tileLayout(n: number, moduleSize: number, maxPrint: number): TileLayout {
  const maxPer = Math.floor(maxPrint / moduleSize + 1e-9);
  if (maxPer < 1) throw new InputError(`One QR square (${moduleSize.toFixed(1)} mm) is larger than the printer bed size.`, 'maxPrint');
  const perAxis = Math.ceil(n / maxPer);
  const cuts = Array.from({ length: perAxis + 1 }, (_, i) => Math.round((i * n) / perAxis));
  let widest = 0;
  for (let i = 1; i < cuts.length; i++) widest = Math.max(widest, cuts[i] - cuts[i - 1]);
  return { cuts, perAxis, maxEdge: widest * moduleSize };
}

export interface Tile {
  /** Row letter (A = top edge when the code is read from above) + column number (1 = left). */
  name: string;
  rect: GridRect;
  meshes: CityMeshes;
}

export function tileName(row: number, col: number): string {
  let s = '';
  for (let r = row + 1; r > 0; r = Math.floor((r - 1) / 26)) s = String.fromCharCode(65 + ((r - 1) % 26)) + s;
  return `${s}${col + 1}`;
}

export function buildTiles(city: CityGrid, p: CityParams, layout: TileLayout): Tile[] {
  const { cuts } = layout;
  const tiles: Tile[] = [];
  for (let r = 0; r < cuts.length - 1; r++) {
    for (let c = 0; c < cuts.length - 1; c++) {
      const rect = { r0: cuts[r], r1: cuts[r + 1], c0: cuts[c], c1: cuts[c + 1] };
      tiles.push({ name: tileName(r, c), rect, meshes: buildCityMeshes(city, p, rect) });
    }
  }
  return tiles;
}
