/** Binary STL writer/reader. */
import type { Mesh } from './mesh';

export function stlByteLength(triangleCount: number): number {
  return 84 + 50 * triangleCount;
}

export function meshToStl(mesh: Mesh, header = 'CoD3s QR skyline'): ArrayBuffer {
  const buf = new ArrayBuffer(stlByteLength(mesh.triangleCount));
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const h = new TextEncoder().encode(header.slice(0, 80));
  bytes.set(h, 0);
  view.setUint32(80, mesh.triangleCount, true);
  const p = mesh.positions;
  let o = 84;
  for (let t = 0; t < mesh.triangleCount; t++) {
    const k = t * 9;
    const ux = p[k + 3] - p[k], uy = p[k + 4] - p[k + 1], uz = p[k + 5] - p[k + 2];
    const vx = p[k + 6] - p[k], vy = p[k + 7] - p[k + 1], vz = p[k + 8] - p[k + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    view.setFloat32(o, nx, true);
    view.setFloat32(o + 4, ny, true);
    view.setFloat32(o + 8, nz, true);
    o += 12;
    for (let j = 0; j < 9; j++) {
      view.setFloat32(o, p[k + j], true);
      o += 4;
    }
    view.setUint16(o, 0, true);
    o += 2;
  }
  return buf;
}

/** Parse a binary STL back into a Mesh (used by tests). */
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
