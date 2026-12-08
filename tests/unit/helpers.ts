import type { Mesh } from '../../src/core/mesh';
import { stlByteLength } from '../../src/core/stl';

const key = (p: Float32Array, i: number) => `${p[i]},${p[i + 1]},${p[i + 2]}`;

/** Number of directed edges that have no matching reverse edge (0 ⇔ closed & consistently oriented). */
export function unmatchedEdges(mesh: Mesh): number {
  const counts = new Map<string, number>();
  const p = mesh.positions;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const v = [key(p, t * 9), key(p, t * 9 + 3), key(p, t * 9 + 6)];
    for (let e = 0; e < 3; e++) {
      const a = v[e];
      const b = v[(e + 1) % 3];
      const fwd = `${a}|${b}`;
      const rev = `${b}|${a}`;
      const rc = counts.get(rev) ?? 0;
      if (rc > 0) counts.set(rev, rc - 1);
      else counts.set(fwd, (counts.get(fwd) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const c of counts.values()) open += c;
  return open;
}

export function signedVolume(mesh: Mesh): number {
  const p = mesh.positions;
  let v = 0;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const k = t * 9;
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = [p[k], p[k + 1], p[k + 2], p[k + 3], p[k + 4], p[k + 5], p[k + 6], p[k + 7], p[k + 8]];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

export function degenerateTriangles(mesh: Mesh): number {
  const p = mesh.positions;
  let n = 0;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const k = t * 9;
    const ux = p[k + 3] - p[k], uy = p[k + 4] - p[k + 1], uz = p[k + 5] - p[k + 2];
    const vx = p[k + 6] - p[k], vy = p[k + 7] - p[k + 1], vz = p[k + 8] - p[k + 2];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 1e-9) n++;
  }
  return n;
}

export function bounds(mesh: Mesh) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      if (p[i + a] < min[a]) min[a] = p[i + a];
      if (p[i + a] > max[a]) max[a] = p[i + a];
    }
  }
  return { min, max };
}

/** Highest upward-facing surface Z of the mesh at (x, y), or -Infinity. */
export function topZAt(mesh: Mesh, x: number, y: number): number {
  const p = mesh.positions;
  let best = -Infinity;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const k = t * 9;
    const ax = p[k], ay = p[k + 1], bx = p[k + 3], by = p[k + 4], cx = p[k + 6], cy = p[k + 7];
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (d <= 0) continue; // vertical or downward-facing in XY projection
    const l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / d;
    const l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-9 || l2 < -1e-9 || l3 < -1e-9) continue;
    const z = l1 * p[k + 2] + l2 * p[k + 5] + l3 * p[k + 8];
    if (z > best) best = z;
  }
  return best;
}

/** Read a stored (uncompressed) ZIP, as written by createZip, into name → bytes. */
export function readStoredZip(zip: Uint8Array): Map<string, Uint8Array> {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  const eocd = zip.length - 22;
  if (dv.getUint32(eocd, true) !== 0x06054b50) throw new Error('no ZIP end record');
  const files = new Map<string, Uint8Array>();
  let p = dv.getUint32(eocd + 16, true);
  for (let i = 0; i < dv.getUint16(eocd + 10, true); i++) {
    const nameLen = dv.getUint16(p + 28, true);
    const size = dv.getUint32(p + 24, true);
    const local = dv.getUint32(p + 42, true);
    const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
    files.set(new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen)), zip.subarray(start, start + size));
    p += 46 + nameLen;
  }
  return files;
}

/** Edges (by position) not shared by exactly two triangles, as slicers count them. */
export function nonManifoldEdges(mesh: Mesh): number {
  const counts = new Map<string, number>();
  const p = mesh.positions;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const v = [key(p, t * 9), key(p, t * 9 + 3), key(p, t * 9 + 6)];
    for (let e = 0; e < 3; e++) {
      const a = v[e], b = v[(e + 1) % 3];
      const k = a < b ? `${a}|${b}` : `${b}|${a}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  }
  let n = 0;
  for (const c of counts.values()) if (c !== 2) n++;
  return n;
}

/**
 * Downward-facing triangles flatter than `maxAngle`° from vertical whose lowest point is above
 * `bedZ`: overhangs a slicer would want to support. Specks under `minArea` mm² (the 0.02 mm
 * weld posts) are ignored: no slicer can print or support them.
 */
export function overhangs(mesh: Mesh, bedZ: number, maxAngle = 45, minArea = 0.01): number {
  const p = mesh.positions;
  const limit = -Math.sin((maxAngle * Math.PI) / 180) - 1e-6;
  let n = 0;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const k = t * 9;
    const ux = p[k + 3] - p[k], uy = p[k + 4] - p[k + 1], uz = p[k + 5] - p[k + 2];
    const vx = p[k + 6] - p[k], vy = p[k + 7] - p[k + 1], vz = p[k + 8] - p[k + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len / 2 < minArea || nz / len >= limit) continue;
    if (Math.min(p[k + 2], p[k + 5], p[k + 8]) > bedZ + 1e-4) n++;
  }
  return n;
}

/** Parse a binary STL back into a Mesh. */
export function parseStl(buf: ArrayBuffer): Mesh {
  const view = new DataView(buf);
  const count = view.getUint32(80, true);
  if (buf.byteLength !== stlByteLength(count)) {
    throw new Error(`STL size mismatch: ${buf.byteLength} bytes for ${count} triangles`);
  }
  const positions = new Float32Array(count * 9);
  let o = 84;
  for (let t = 0; t < count; t++) {
    o += 12;
    for (let j = 0; j < 9; j++) {
      positions[t * 9 + j] = view.getFloat32(o, true);
      o += 4;
    }
    o += 2;
  }
  return { positions, triangleCount: count };
}

/**
 * Render a module grid to RGBA pixels.
 * `dark` is row-major with `size` columns; `quiet` adds light border modules.
 */
export function rasterizeModules(
  dark: Uint8Array,
  size: number,
  pxPerModule: number,
  quiet = 4,
): { data: Uint8ClampedArray; width: number; height: number } {
  const total = size + 2 * quiet;
  const width = total * pxPerModule;
  const data = new Uint8ClampedArray(width * width * 4).fill(255);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!dark[r * size + c]) continue;
      for (let y = 0; y < pxPerModule; y++) {
        const py = (r + quiet) * pxPerModule + y;
        for (let x = 0; x < pxPerModule; x++) {
          const i = (py * width + (c + quiet) * pxPerModule + x) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
      }
    }
  }
  return { data, width, height: width };
}

/**
 * Top view of an n × n module grid: ray-cast `mesh` from above slightly off each module's
 * centre (avoiding the quad diagonal) and mark modules at or below `baseZ` dark. Row 0 = +Y.
 * `onCell` sees every sampled top Z.
 */
export function topViewDark(
  mesh: Mesh,
  n: number,
  moduleSize: number,
  baseZ: number,
  onCell?: (r: number, c: number, z: number) => void,
): Uint8Array {
  const dark = new Uint8Array(n * n);
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      const z = topZAt(mesh, (c + 0.37) * moduleSize, (n - r - 0.61) * moduleSize);
      onCell?.(r, c, z);
      dark[r * n + c] = z > baseZ + 1e-3 ? 0 : 1;
    }
  }
  return dark;
}
