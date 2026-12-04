import type { Mesh } from '../../src/core/mesh';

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
