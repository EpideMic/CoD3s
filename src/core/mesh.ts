/**
 * Watertight heightfield-solid mesher (SPEC §5.1).
 *
 * Every non-empty cell becomes a prism from `floor` to its height. Shared faces between
 * neighbouring prisms are omitted, walls between cells of different heights are emitted
 * once, and vertical wall edges are subdivided at every height present at that grid corner
 * so the result has no T-junctions: every directed edge is matched by its reverse.
 */
import type { CityGrid } from './city';
import type { CityParams } from './params';

export interface HeightField {
  cols: number;
  rows: number;
  /** Cell edge length along X (mm). */
  cell: number;
  /** Cell edge length along Y (mm); defaults to `cell`. */
  cellY?: number;
  /** Absolute top Z per cell, row-major, row 0 = +Y side. NaN = empty cell. */
  z: Float64Array;
}

export interface Mesh {
  /** Non-indexed triangle list, 9 floats per triangle. */
  positions: Float32Array;
  triangleCount: number;
}

class TriBuffer {
  private buf = new Float32Array(9 * 4096);
  count = 0;

  push(a: number[], b: number[], c: number[], nx: number, ny: number, nz: number) {
    // Orient the triangle so its geometric normal agrees with the desired outward normal.
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * nx + cy * ny + cz * nz < 0) [b, c] = [c, b];
    if ((this.count + 1) * 9 > this.buf.length) {
      const next = new Float32Array(this.buf.length * 2);
      next.set(this.buf);
      this.buf = next;
    }
    const o = this.count * 9;
    this.buf[o] = a[0]; this.buf[o + 1] = a[1]; this.buf[o + 2] = a[2];
    this.buf[o + 3] = b[0]; this.buf[o + 4] = b[1]; this.buf[o + 5] = b[2];
    this.buf[o + 6] = c[0]; this.buf[o + 7] = c[1]; this.buf[o + 8] = c[2];
    this.count++;
  }

  toMesh(): Mesh {
    return { positions: this.buf.slice(0, this.count * 9), triangleCount: this.count };
  }
}

export function buildHeightfieldMesh(hf: HeightField, floor: number, extraLevels: number[] = []): Mesh {
  const { cols, rows, cell, z } = hf;
  const cellY = hf.cellY ?? cell;
  const out = new TriBuffer();
  const X = (i: number) => i * cell;
  const Y = (j: number) => (rows - j) * cellY;
  const cellZ = (r: number, c: number) =>
    r < 0 || c < 0 || r >= rows || c >= cols ? NaN : z[r * cols + c];
  const filled = (v: number) => !Number.isNaN(v) && v > floor;

  // Sorted distinct heights per grid corner (i = column line, j = row line).
  const levelCache: (number[] | undefined)[] = new Array((cols + 1) * (rows + 1));
  const levelsAt = (i: number, j: number): number[] => {
    const k = j * (cols + 1) + i;
    let lv = levelCache[k];
    if (!lv) {
      const s = new Set<number>([floor]);
      for (const e of extraLevels) if (e > floor) s.add(e);
      for (const [r, c] of [[j - 1, i - 1], [j - 1, i], [j, i - 1], [j, i]]) {
        const v = cellZ(r, c);
        if (filled(v)) s.add(v);
      }
      lv = [...s].sort((a, b) => a - b);
      levelCache[k] = lv;
    }
    return lv;
  };

  const wall = (pi: number, pj: number, qi: number, qj: number, lo: number, hi: number, nx: number, ny: number) => {
    const P = levelsAt(pi, pj).filter((v) => v >= lo && v <= hi);
    const Q = levelsAt(qi, qj).filter((v) => v >= lo && v <= hi);
    const px = X(pi), py = Y(pj), qx = X(qi), qy = Y(qj);
    let a = 0;
    let b = 0;
    while (a < P.length - 1 || b < Q.length - 1) {
      if (b >= Q.length - 1 || (a < P.length - 1 && P[a + 1] <= Q[b + 1])) {
        out.push([px, py, P[a]], [qx, qy, Q[b]], [px, py, P[a + 1]], nx, ny, 0);
        a++;
      } else {
        out.push([px, py, P[a]], [qx, qy, Q[b]], [qx, qy, Q[b + 1]], nx, ny, 0);
        b++;
      }
    }
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const h = cellZ(r, c);
      if (!filled(h)) continue;
      const x0 = X(c), x1 = X(c + 1), y0 = Y(r + 1), y1 = Y(r);
      // Top and bottom.
      out.push([x0, y0, h], [x1, y0, h], [x1, y1, h], 0, 0, 1);
      out.push([x0, y0, h], [x1, y1, h], [x0, y1, h], 0, 0, 1);
      out.push([x0, y0, floor], [x1, y1, floor], [x1, y0, floor], 0, 0, -1);
      out.push([x0, y0, floor], [x0, y1, floor], [x1, y1, floor], 0, 0, -1);
      // Walls towards lower neighbours.
      const lower = (v: number) => (filled(v) ? v : floor);
      const n = lower(cellZ(r - 1, c));
      if (n < h) wall(c, r, c + 1, r, n, h, 0, 1);
      const s = lower(cellZ(r + 1, c));
      if (s < h) wall(c, r + 1, c + 1, r + 1, s, h, 0, -1);
      const w = lower(cellZ(r, c - 1));
      if (w < h) wall(c, r, c, r + 1, w, h, -1, 0);
      const e = lower(cellZ(r, c + 1));
      if (e < h) wall(c + 1, r, c + 1, r + 1, e, h, 1, 0);
    }
  }
  return out.toMesh();
}

/** Module rectangle [r0, r1) × [c0, c1) of the city grid; row 0 is the top (+Y) edge. */
export interface GridRect {
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export interface CityMeshes {
  /** Complete model, single body. */
  combined: Mesh;
  /** Black base plate, z ∈ [0, baseThickness]. */
  base: Mesh;
  /** White buildings above the base plate. */
  buildings: Mesh;
  /** Edge length along X in mm (the full model is square). */
  footprint: number;
  /** Edge length along Y in mm. */
  depth: number;
  /** Highest point in mm. */
  height: number;
}

/**
 * Meshes for the whole city or for one rectangular tile of it. A tile is placed at its own
 * origin; cut faces are closed because cells outside the rectangle count as empty.
 */
export function buildCityMeshes(city: CityGrid, p: CityParams, rect?: GridRect): CityMeshes {
  const n = city.size;
  const { r0, r1, c0, c1 } = rect ?? { r0: 0, r1: n, c0: 0, c1: n };
  const cols = c1 - c0;
  const rows = r1 - r0;
  const base = p.baseThickness;
  const zCombined = new Float64Array(cols * rows);
  const zBuildings = new Float64Array(cols * rows);
  let maxH = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const src = (r0 + r) * n + (c0 + c);
      const dst = r * cols + c;
      if (city.light[src]) {
        zCombined[dst] = base + city.heights[src];
        zBuildings[dst] = zCombined[dst];
        if (city.heights[src] > maxH) maxH = city.heights[src];
      } else {
        zCombined[dst] = base;
        zBuildings[dst] = NaN;
      }
    }
  }
  const m = p.moduleSize;
  return {
    combined: buildHeightfieldMesh({ cols, rows, cell: m, z: zCombined }, 0, [base]),
    base: buildHeightfieldMesh({ cols: 1, rows: 1, cell: cols * m, cellY: rows * m, z: Float64Array.of(base) }, 0),
    buildings: buildHeightfieldMesh({ cols, rows, cell: m, z: zBuildings }, base),
    footprint: cols * m,
    depth: rows * m,
    height: base + maxH,
  };
}
