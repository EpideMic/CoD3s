/** Download files for a model: STL parts, the multi-colour 3MF and the tiles ZIP. */
import type { Model } from './pipeline';
import type { CityMeshes } from './mesh';
import { colourChange } from './params';
import { meshToStl } from './stl';
import { cityTo3mf } from './threemf';
import { buildTiles, type TileLayout } from './tiles';
import { createZip } from './zip';

export type StlKind = 'city' | 'base' | 'buildings';
const STL_KINDS: StlKind[] = ['city', 'base', 'buildings'];
const MESH_OF = { city: 'combined', base: 'base', buildings: 'buildings' } as const;

/** One STL part. The header deliberately omits the QR content (it may contain a Wi-Fi password). */
export function stlFor(meshes: CityMeshes, kind: StlKind, label = 'CoD3s QR skyline'): ArrayBuffer {
  return meshToStl(meshes[MESH_OF[kind]], `${label} ${kind}`);
}

/** ZIP of every tile's STL parts (and optionally 3MF) plus a layout.txt describing how they fit. */
export function tilesZip(model: Model, layout: TileLayout, stem: string, with3mf: boolean): Uint8Array<ArrayBuffer> {
  const tiles = buildTiles(model.city, model.params, layout);
  const n = layout.perAxis;
  const { layer, z } = colourChange(model.params);
  const lines = [
    `CoD3s QR skyline: ${n} x ${n} tiles, ${model.meshes.footprint.toFixed(1)} mm overall.`,
    'Row A is the top edge when the code is read from above; column 1 is the left edge.',
    `Colour change: layer ${layer} at Z = ${z} mm (layer height ${model.params.layerHeight} mm).`,
    '',
  ];
  for (let r = 0; r < n; r++) lines.push(tiles.slice(r * n, (r + 1) * n).map((t) => t.name.padEnd(4)).join(' '));
  lines.push('');
  const entries = [];
  for (const t of tiles) {
    lines.push(`${t.name}: ${t.meshes.footprint.toFixed(1)} x ${t.meshes.depth.toFixed(1)} mm`);
    const label = `CoD3s QR skyline tile ${t.name}`;
    for (const kind of STL_KINDS) {
      entries.push({ name: `${stem}-${t.name}-${kind}.stl`, data: new Uint8Array(stlFor(t.meshes, kind, label)) });
    }
    if (with3mf) entries.push({ name: `${stem}-${t.name}-multi.3mf`, data: cityTo3mf(t.meshes, label) });
  }
  entries.unshift({ name: 'layout.txt', data: new TextEncoder().encode(lines.join('\r\n') + '\r\n') });
  return createZip(entries);
}
