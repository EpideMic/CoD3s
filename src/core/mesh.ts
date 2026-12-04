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

/** Width (mm) of the weld post added where two cells touch only along a vertical edge. */
export const WELD = 0.02;

type Pt = { x: number; y: number };

/**
 * A weld post. Where two diagonally opposite cells (A, D) rise above the other two at a grid
 * corner P, the solids touch only along one vertical edge (four faces on one edge:
 * non-manifold). A WELD × WELD post in the corner of the lower neighbour B, from `m` (top of
 * the two low cells) up to `M` (top of the lower of A and D), joins A and D into one solid.
 * Only the faces around the post are split, so the rest of the mesh stays as it was.
 */
interface Post {
  p: Pt;
  /** On the edge between B and its horizontal neighbour A (x = p.x). */
  p1: Pt;
  /** On the edge between B and its vertical neighbour D (y = p.y). */
  p2: Pt;
  /** Inner corner of the post. */
  pc: Pt;
  m: number;
  M: number;
  dx: number;
  dy: number;
  /** False when the post stands on B's top face (same height): then it has no bottom face. */
  hasBottom: boolean;
}

/** Where a wall edge is split by a post at one of its ends. */
interface EdgeSplit {
  i: number;
  j: number;
  at: Pt;
  m: number;
  M: number;
}

function addTo<K, V>(map: Map<K, V[]>, key: K, v: V) {
  const list = map.get(key);
  if (list) list.push(v);
  else map.set(key, [v]);
}

export function buildHeightfieldMesh(hf: HeightField, floor: number, extraLevels: number[] = [], weld = WELD): Mesh {
  const { cols, rows, cell, z } = hf;
  const cellY = hf.cellY ?? cell;
  const out = new TriBuffer();
  const X = (i: number) => i * cell;
  const Y = (j: number) => (rows - j) * cellY;
  const cellZ = (r: number, c: number) =>
    r < 0 || c < 0 || r >= rows || c >= cols ? NaN : z[r * cols + c];
  const filled = (v: number) => !Number.isNaN(v) && v > floor;
  const lower = (v: number) => (filled(v) ? v : floor);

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
  const inRange = (lv: number[], lo: number, hi: number) => lv.filter((v) => v >= lo && v <= hi);
  const uniq = (lv: number[]) => [...new Set(lv)].sort((a, b) => a - b);

  // Weld posts, and the extra vertices they add to the faces around them.
  const posts: Post[] = [];
  const splits = new Map<string, EdgeSplit[]>();
  const topExtra = new Map<number, Pt[]>();
  const bottomExtra = new Map<number, Pt[]>();
  const notches = new Map<number, Post[]>();
  const edgeKey = (i1: number, j1: number, i2: number, j2: number) =>
    i1 < i2 || (i1 === i2 && j1 < j2) ? `${i1},${j1},${i2},${j2}` : `${i2},${j2},${i1},${j1}`;
  if (weld > 0) {
    const eff = (r: number, c: number) => (filled(cellZ(r, c)) ? cellZ(r, c) : -Infinity);
    for (let j = 1; j < rows; j++) {
      for (let i = 1; i < cols; i++) {
        const nw = eff(j - 1, i - 1), ne = eff(j - 1, i), sw = eff(j, i - 1), se = eff(j, i);
        let dx: number, dy: number;
        if (Math.min(nw, se) > Math.max(ne, sw)) [dx, dy] = ne <= sw ? [1, 1] : [-1, -1];
        else if (Math.min(ne, sw) > Math.max(nw, se)) [dx, dy] = nw <= se ? [-1, 1] : [1, -1];
        else continue;
        // B = the post's cell; A = its horizontal and D its vertical neighbour (both high); C = diagonal.
        const cb = dx > 0 ? i : i - 1, rb = dy > 0 ? j - 1 : j;
        const ca = dx > 0 ? i - 1 : i, rd = dy > 0 ? j : j - 1;
        const hB = cellZ(rb, cb), hA = cellZ(rb, ca), hD = cellZ(rd, cb), hC = cellZ(rd, ca);
        const m = Math.max(lower(hB), lower(hC));
        const M = Math.min(hA, hD);
        const px = X(i), py = Y(j);
        const post: Post = {
          p: { x: px, y: py },
          p1: { x: px, y: py + dy * weld },
          p2: { x: px + dx * weld, y: py },
          pc: { x: px + dx * weld, y: py + dy * weld },
          m,
          M,
          dx,
          dy,
          hasBottom: !(filled(hB) && hB === m),
        };
        posts.push(post);
        const b = rb * cols + cb, a = rb * cols + ca, d = rd * cols + cb;
        addTo(splits, edgeKey(i, j, i, j - dy), { i, j, at: post.p1, m, M });
        addTo(splits, edgeKey(i, j, i + dx, j), { i, j, at: post.p2, m, M });
        addTo(topExtra, a, post.p1);
        addTo(topExtra, d, post.p2);
        if (!filled(hB)) {
          addTo(bottomExtra, a, post.p1);
          addTo(bottomExtra, d, post.p2);
        } else if (post.hasBottom) {
          addTo(topExtra, b, post.p1);
          addTo(topExtra, b, post.p2);
        } else addTo(notches, b, post);
      }
    }
  }

  /** Vertical strip between two vertical lines, zipped along their level lists. */
  const strip = (px: number, py: number, P: number[], qx: number, qy: number, Q: number[], nx: number, ny: number) => {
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

  const wall = (pi: number, pj: number, qi: number, qj: number, lo: number, hi: number, nx: number, ny: number) => {
    const sp = splits.get(edgeKey(pi, pj, qi, qj)) ?? [];
    const sP = sp.find((s) => s.i === pi && s.j === pj);
    const sQ = sp.find((s) => s.i === qi && s.j === qj);
    const end = (gi: number, gj: number, s: EdgeSplit | undefined) =>
      s
        ? { x: s.at.x, y: s.at.y, lv: uniq([lo, s.m, s.M, hi]) }
        : { x: X(gi), y: Y(gj), lv: inRange(levelsAt(gi, gj), lo, hi) };
    const a = end(pi, pj, sP), b = end(qi, qj, sQ);
    strip(a.x, a.y, a.lv, b.x, b.y, b.lv, nx, ny);
    // Next to a post the wall only shows below and above it.
    const ends: [number, number, EdgeSplit | undefined][] = [[pi, pj, sP], [qi, qj, sQ]];
    for (const [gi, gj, s] of ends) {
      if (!s) continue;
      const lv = levelsAt(gi, gj);
      if (s.m > lo) strip(X(gi), Y(gj), inRange(lv, lo, s.m), s.at.x, s.at.y, [lo, s.m], nx, ny);
      if (hi > s.M) strip(X(gi), Y(gj), inRange(lv, s.M, hi), s.at.x, s.at.y, [s.M, hi], nx, ny);
    }
  };

  const onSeg = (p: Pt, a: Pt, b: Pt) =>
    a.y === b.y
      ? p.y === a.y && p.x > Math.min(a.x, b.x) && p.x < Math.max(a.x, b.x)
      : p.x === a.x && p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y);

  /** Horizontal face of cell (r, c) at `zf`, through any extra edge vertices and around notches. */
  const face = (r: number, c: number, zf: number, nz: number, extra: Pt[] | undefined, notch: Post[] | undefined) => {
    const x0 = X(c), x1 = X(c + 1), y0 = Y(r + 1), y1 = Y(r);
    if (!extra && !notch) {
      out.push([x0, y0, zf], [x1, y0, zf], [x1, y1, zf], 0, 0, nz);
      out.push([x0, y0, zf], [x1, y1, zf], [x0, y1, zf], 0, 0, nz);
      return;
    }
    const corners: Pt[] = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    const ring: Pt[] = [];
    for (let k = 0; k < 4; k++) {
      const K = corners[k], N = corners[(k + 1) % 4], Pv = corners[(k + 3) % 4];
      const n = notch?.find((p) => p.p.x === K.x && p.p.y === K.y);
      if (n) {
        const [inP, outP] = onSeg(n.p1, Pv, K) ? [n.p1, n.p2] : [n.p2, n.p1];
        ring.push(inP, n.pc, outP);
      } else ring.push(K);
      const dist = (p: Pt) => Math.abs(p.x - K.x) + Math.abs(p.y - K.y);
      const along = (extra ?? []).filter((p) => onSeg(p, K, N)).sort((p, q) => dist(p) - dist(q));
      for (const p of along) if (!ring.some((q) => q.x === p.x && q.y === p.y)) ring.push(p);
    }
    // The cell rectangle with tiny corner notches is star-shaped from its centre.
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    for (let k = 0; k < ring.length; k++) {
      const p = ring[k], q = ring[(k + 1) % ring.length];
      out.push([cx, cy, zf], [p.x, p.y, zf], [q.x, q.y, zf], 0, 0, nz);
    }
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const h = cellZ(r, c);
      if (!filled(h)) continue;
      const idx = r * cols + c;
      face(r, c, h, 1, topExtra.get(idx), notches.get(idx));
      face(r, c, floor, -1, bottomExtra.get(idx), undefined);
      // Walls towards lower neighbours.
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

  for (const t of posts) {
    const [a, b, c, d] = [t.p, t.p1, t.pc, t.p2];
    out.push([a.x, a.y, t.M], [b.x, b.y, t.M], [c.x, c.y, t.M], 0, 0, 1);
    out.push([a.x, a.y, t.M], [c.x, c.y, t.M], [d.x, d.y, t.M], 0, 0, 1);
    if (t.hasBottom) {
      out.push([a.x, a.y, t.m], [b.x, b.y, t.m], [c.x, c.y, t.m], 0, 0, -1);
      out.push([a.x, a.y, t.m], [c.x, c.y, t.m], [d.x, d.y, t.m], 0, 0, -1);
    }
    // The two inner sides, facing into B.
    strip(b.x, b.y, [t.m, t.M], c.x, c.y, [t.m, t.M], 0, t.dy);
    strip(d.x, d.y, [t.m, t.M], c.x, c.y, [t.m, t.M], t.dx, 0);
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
