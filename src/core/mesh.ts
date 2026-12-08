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
import { ceilToLayer, round6 } from './util';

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
const WELD = 0.02;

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

/**
 * Experimental house façades: windows and doors recessed into the walls.
 *
 * Openings are cut *into* the taller cell, never out of it, so nothing changes in the top view
 * (the QR) and nothing hangs over a street. Each opening has a flat sill and a sloped lintel
 * (steeper than 45°) instead of a flat ceiling, so it prints without supports. All Z values sit
 * on the layer grid.
 */
export interface FacadeOptions {
  /** Street level (top of the base plate). Openings start above it. */
  ground: number;
  layerHeight: number;
  /** Top Z of a cell outside this grid (tile neighbours in the full city), NaN if none. */
  outsideZ?: (r: number, c: number) => number;
  /** Grid offset in the full city, so door placement is the same in tiles and the whole model. */
  origin?: { r: number; c: number };
}

/** Sizes of the façade openings for one cell size, or null when cells are too small for them. */
export interface FacadeLayout {
  /** Recess depth (mm). */
  depth: number;
  /** Drop of the sloped lintel over that depth (mm, whole layers, ≥ 1.2 × depth: steeper than 45°). */
  rise: number;
  /** Opening intervals along a wall, measured from its start (mm). */
  columns: [number, number][];
  /** Floor-to-floor height, sill height above each floor, opening height (mm, whole layers). */
  pitch: number;
  sill: number;
  opening: number;
  /** Solid wall left above the top opening (mm). */
  topMargin: number;
  layer: number;
}

export function facadeLayout(cell: number, layer: number): FacadeLayout | null {
  const L = layer;
  const layers = (mm: number, min = 1) => Math.max(min, Math.round(mm / L - 1e-9)) * L;
  const depth = Math.min(0.6, Math.max(0.3, 0.14 * cell));
  const count = Math.max(1, Math.floor(cell / 4));
  const seg = cell / count;
  const width = Math.min(2.4, Math.max(0.7, 0.36 * seg));
  // Keep the recesses of two walls meeting at a corner (and of opposite walls) apart.
  if ((seg - width) / 2 < depth + 0.1 || cell < 2 * depth + 0.6) return null;
  const columns: [number, number][] = [];
  for (let k = 0; k < count; k++) {
    const a = round6(k * seg + (seg - width) / 2);
    columns.push([a, round6(a + width)]);
  }
  const pitch = round6(layers(Math.max(1.4, 0.55 * cell), 4));
  const sill = round6(layers(0.25 * pitch));
  const rise = round6(ceilToLayer(1.2 * depth, L));
  // Back wall of the opening at least one layer tall above the sill.
  const opening = round6(Math.max(layers(0.55 * pitch, 2), rise + L));
  const topMargin = round6(Math.max(2 * L, ceilToLayer(0.3, L)));
  return { depth, rise, columns, pitch, sill, opening, topMargin, layer: L };
}

/** Openings [bottom, top] in one wall column, from the lower and upper edge of the wall. */
function openingsFor(f: FacadeLayout, ground: number, faceLo: number, hi: number, door: boolean): [number, number][] {
  const L = f.layer;
  const out: [number, number][] = [];
  let firstWindow = 0;
  if (door && faceLo <= ground + 1e-9) {
    const zb = round6(ground + L);
    const zt = round6(ground + f.sill + f.opening);
    if (zt <= hi - f.topMargin + 1e-9 && zt - zb >= f.rise + L - 1e-9) {
      out.push([zb, zt]);
      firstWindow = 1;
    }
  }
  for (let k = firstWindow; ; k++) {
    const zb = round6(ground + k * f.pitch + f.sill);
    const zt = round6(zb + f.opening);
    if (zt > hi - f.topMargin + 1e-9) break;
    if (zb >= faceLo + L - 1e-9) out.push([zb, zt]);
  }
  return out;
}

/** Deterministic 0..1 per wall, independent of tiling. */
function wallHash(r: number, c: number, side: number): number {
  let h = (r * 73856093) ^ (c * 19349663) ^ (side * 83492791);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Share of street-level walls (middle column) that get a door instead of a window. */
const DOOR_CHANCE = 0.3;

function addTo<K, V>(map: Map<K, V[]>, key: K, v: V) {
  const list = map.get(key);
  if (list) list.push(v);
  else map.set(key, [v]);
}

export function buildHeightfieldMesh(
  hf: HeightField,
  floor: number,
  extraLevels: number[] = [],
  weld = WELD,
  facade?: FacadeOptions,
): Mesh {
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

  /** Quad p0-p1-p2-p3 as two triangles (p0, p1, p2) and (p0, p2, p3). */
  const quad = (p: number[][], nx: number, ny: number, nz: number) => {
    out.push(p[0], p[1], p[2], nx, ny, nz);
    out.push(p[0], p[2], p[3], nx, ny, nz);
  };

  const wall = (pi: number, pj: number, qi: number, qj: number, lo: number, hi: number, nx: number, ny: number, list?: FacadeCol[]) => {
    const sp = splits.get(edgeKey(pi, pj, qi, qj)) ?? [];
    const sP = sp.find((s) => s.i === pi && s.j === pj);
    const sQ = sp.find((s) => s.i === qi && s.j === qj);
    const end = (gi: number, gj: number, s: EdgeSplit | undefined) =>
      s
        ? { x: s.at.x, y: s.at.y, lv: uniq([lo, s.m, s.M, hi]) }
        : { x: X(gi), y: Y(gj), lv: inRange(levelsAt(gi, gj), lo, hi) };
    const a = end(pi, pj, sP), b = end(qi, qj, sQ);
    if (list) facadeBands(list, a, b, lo, hi, nx, ny);
    else strip(a.x, a.y, a.lv, b.x, b.y, b.lv, nx, ny);
    // Next to a post the wall only shows below and above it.
    const ends: [number, number, EdgeSplit | undefined][] = [[pi, pj, sP], [qi, qj, sQ]];
    for (const [gi, gj, s] of ends) {
      if (!s) continue;
      const lv = levelsAt(gi, gj);
      if (s.m > lo) strip(X(gi), Y(gj), inRange(lv, lo, s.m), s.at.x, s.at.y, [lo, s.m], nx, ny);
      if (hi > s.M) strip(X(gi), Y(gj), inRange(lv, s.M, hi), s.at.x, s.at.y, [s.M, hi], nx, ny);
    }
  };

  // Façades: plan every wall's openings first, because they add vertices to the top edge of
  // the wall (this cell's top face) and to its bottom edge (the lower neighbour's top face, or
  // this cell's bottom face), and those faces may be emitted before the wall.
  type FacadeCol = { a: Pt; b: Pt; ops: [number, number][]; lv: number[] };
  const plans = new Map<number, FacadeCol[]>();
  const fl = facade && cellY === cell ? facadeLayout(cell, facade.layerHeight) : null;
  // Per side (N, S, W, E): neighbour offset, wall start/end grid points relative to (c, r), outward normal.
  const SIDES = [
    { dr: -1, dc: 0, p: [0, 0], q: [1, 0], n: [0, 1] },
    { dr: 1, dc: 0, p: [0, 1], q: [1, 1], n: [0, -1] },
    { dr: 0, dc: -1, p: [0, 0], q: [0, 1], n: [-1, 0] },
    { dr: 0, dc: 1, p: [1, 0], q: [1, 1], n: [1, 0] },
  ] as const;
  type SideWall = { side: number; nr: number; nc: number; nz: number; lo: number; pi: number; pj: number; qi: number; qj: number; nx: number; ny: number };
  /** Calls `fn` for each side of cell (r, c) (top at `h`) whose neighbour is lower, i.e. that needs a wall. */
  const sideWalls = (r: number, c: number, h: number, fn: (w: SideWall) => void) => {
    SIDES.forEach((s, side) => {
      const nr = r + s.dr, nc = c + s.dc;
      const nz = cellZ(nr, nc);
      const lo = lower(nz);
      if (lo >= h) return;
      fn({ side, nr, nc, nz, lo, pi: c + s.p[0], pj: r + s.p[1], qi: c + s.q[0], qj: r + s.q[1], nx: s.n[0], ny: s.n[1] });
    });
  };
  if (facade && fl) {
    const ground = facade.ground;
    const doorCol = Math.floor(fl.columns.length / 2);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const h = cellZ(r, c);
        if (!filled(h)) continue;
        const idx = r * cols + c;
        sideWalls(r, c, h, ({ side, nr, nc, nz, lo, pi, pj, qi, qj }) => {
          const inside = nr >= 0 && nc >= 0 && nr < rows && nc < cols;
          let faceLo = Math.max(lo, ground);
          if (!inside) {
            const oz = facade.outsideZ?.(nr, nc) ?? NaN;
            if (!Number.isNaN(oz)) faceLo = Math.max(faceLo, oz);
          }
          if (faceLo >= h) return;
          const door = wallHash(r + (facade.origin?.r ?? 0), c + (facade.origin?.c ?? 0), side) < DOOR_CHANCE;
          const ux = Math.sign(qi - pi), uy = -Math.sign(qj - pj);
          const pos = (t: number): Pt => ({ x: X(pi) + ux * t, y: Y(pj) + uy * t });
          const list: FacadeCol[] = [];
          fl.columns.forEach(([ta, tb], k) => {
            const ops = openingsFor(fl, ground, faceLo, h, door && k === doorCol);
            if (ops.length) list.push({ a: pos(ta), b: pos(tb), ops, lv: uniq([lo, h, ...ops.flat()]) });
          });
          if (!list.length) return;
          plans.set(idx * 4 + side, list);
          const below = inside && filled(nz) ? topExtra : bottomExtra;
          const belowIdx = inside && filled(nz) ? nr * cols + nc : idx;
          for (const col of list) {
            addTo(topExtra, idx, col.a);
            addTo(topExtra, idx, col.b);
            addTo(below, belowIdx, col.a);
            addTo(below, belowIdx, col.b);
          }
        });
      }
    }
  }

  type Line = { x: number; y: number; lv: number[] };
  /** The part of a wall between two vertical lines, with recessed openings in its columns. */
  const facadeBands = (list: FacadeCol[], start: Line, end: Line, lo: number, hi: number, nx: number, ny: number) => {
    const d = fl!.depth, rise = fl!.rise;
    let prev = start;
    for (const { a, b, ops, lv } of list) {
      strip(prev.x, prev.y, prev.lv, a.x, a.y, lv, nx, ny);
      const ux = Math.sign(b.x - a.x), uy = Math.sign(b.y - a.y);
      const a2 = { x: a.x - nx * d, y: a.y - ny * d };
      const b2 = { x: b.x - nx * d, y: b.y - ny * d };
      let z0 = lo;
      for (const [zb, zt] of ops) {
        strip(a.x, a.y, [z0, zb], b.x, b.y, [z0, zb], nx, ny);
        z0 = zt;
        const zl = round6(zt - rise); // sloped lintel: no flat ceiling to bridge
        quad([[a.x, a.y, zb], [b.x, b.y, zb], [b2.x, b2.y, zb], [a2.x, a2.y, zb]], 0, 0, 1);
        quad([[a.x, a.y, zt], [b.x, b.y, zt], [b2.x, b2.y, zl], [a2.x, a2.y, zl]], nx, ny, -1);
        quad([[a.x, a.y, zb], [a.x, a.y, zt], [a2.x, a2.y, zl], [a2.x, a2.y, zb]], ux, uy, 0);
        quad([[b.x, b.y, zb], [b.x, b.y, zt], [b2.x, b2.y, zl], [b2.x, b2.y, zb]], -ux, -uy, 0);
        quad([[a2.x, a2.y, zb], [b2.x, b2.y, zb], [b2.x, b2.y, zl], [a2.x, a2.y, zl]], nx, ny, 0);
      }
      strip(a.x, a.y, [z0, hi], b.x, b.y, [z0, hi], nx, ny);
      prev = { x: b.x, y: b.y, lv };
    }
    strip(prev.x, prev.y, prev.lv, end.x, end.y, end.lv, nx, ny);
  };

  const onSeg = (p: Pt, a: Pt, b: Pt) =>
    a.y === b.y
      ? p.y === a.y && p.x > Math.min(a.x, b.x) && p.x < Math.max(a.x, b.x)
      : p.x === a.x && p.y > Math.min(a.y, b.y) && p.y < Math.max(a.y, b.y);

  /** Horizontal face of cell (r, c) at `zf`, through any extra edge vertices and around notches. */
  const face = (r: number, c: number, zf: number, nz: number, extra: Pt[] | undefined, notch: Post[] | undefined) => {
    const x0 = X(c), x1 = X(c + 1), y0 = Y(r + 1), y1 = Y(r);
    if (!extra && !notch) {
      quad([[x0, y0, zf], [x1, y0, zf], [x1, y1, zf], [x0, y1, zf]], 0, 0, nz);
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
      sideWalls(r, c, h, ({ side, lo, pi, pj, qi, qj, nx, ny }) =>
        wall(pi, pj, qi, qj, lo, h, nx, ny, plans.get(idx * 4 + side)),
      );
    }
  }

  for (const t of posts) {
    const [a, b, c, d] = [t.p, t.p1, t.pc, t.p2];
    const cap = (zc: number, nz: number) => quad([[a.x, a.y, zc], [b.x, b.y, zc], [c.x, c.y, zc], [d.x, d.y, zc]], 0, 0, nz);
    cap(t.M, 1);
    if (t.hasBottom) cap(t.m, -1);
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
  // Façade openings depend on the true neighbour across a tile cut, so tiles get the same
  // windows as the whole model and none in the glued seam.
  const facade: FacadeOptions | undefined = p.facades
    ? {
        ground: base,
        layerHeight: p.layerHeight,
        origin: { r: r0, c: c0 },
        outsideZ: (r, c) => {
          const gr = r0 + r, gc = c0 + c;
          if (gr < 0 || gc < 0 || gr >= n || gc >= n) return NaN;
          const i = gr * n + gc;
          return city.light[i] ? base + city.heights[i] : base;
        },
      }
    : undefined;
  return {
    combined: buildHeightfieldMesh({ cols, rows, cell: m, z: zCombined }, 0, [base], WELD, facade),
    base: buildHeightfieldMesh({ cols: 1, rows: 1, cell: cols * m, cellY: rows * m, z: Float64Array.of(base) }, 0),
    buildings: buildHeightfieldMesh({ cols, rows, cell: m, z: zBuildings }, base, [], WELD, facade),
    footprint: cols * m,
    depth: rows * m,
    height: base + maxH,
  };
}
