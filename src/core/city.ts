/** Turns a QR module matrix into a "city" height grid (SPEC §3.2). */
import type { QrMatrix } from './qr';
import type { CityParams } from './params';
import { createRng, randInt, shuffle, type Rng } from './rng';
import { findCityStyle, sampleProfile } from './cityStyles';

export interface Block {
  r: number;
  c: number;
  w: number;
  h: number;
  /** Height above base in mm. */
  height: number;
  /** Optional setback tower on a sub-rectangle. */
  tower?: { r: number; c: number; w: number; h: number; height: number };
}

export interface CityGrid {
  /** Cells per side, including quiet zone. */
  size: number;
  quietZone: number;
  /** Row-major, row 0 = top. 1 = light module (building). */
  light: Uint8Array;
  /** Building height above the base plate in mm; 0 for dark modules. */
  heights: Float64Array;
  /** Index into `blocks`, -1 for dark modules. */
  blockId: Int32Array;
  blocks: Block[];
}

const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Quantise a height to the layer grid inside [minHeight, maxHeight]. */
export function quantizeHeight(h: number, p: Pick<CityParams, 'minHeight' | 'maxHeight' | 'layerHeight'>): number {
  const step = p.layerHeight;
  const lo = round6(Math.ceil(round6(p.minHeight / step)) * step);
  const hi = Math.max(lo, round6(Math.floor(round6(p.maxHeight / step)) * step));
  const q = round6(Math.round(h / step) * step);
  return Math.min(hi, Math.max(lo, q));
}

export function generateCity(qr: QrMatrix, p: CityParams): CityGrid {
  const q = p.quietZone;
  const size = qr.size + 2 * q;
  const n = size * size;
  const rng = createRng(`${p.seed}|${qr.size}`);

  const light = new Uint8Array(n);
  const quiet = new Uint8Array(n);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const i = r * size + c;
      const qr_r = r - q;
      const qr_c = c - q;
      const inside = qr_r >= 0 && qr_c >= 0 && qr_r < qr.size && qr_c < qr.size;
      quiet[i] = inside ? 0 : 1;
      light[i] = inside ? (qr.dark[qr_r * qr.size + qr_c] ? 0 : 1) : 1;
    }
  }

  const blockId = new Int32Array(n).fill(-1);
  const blocks: Block[] = [];
  const separateQuiet = p.quietZoneStyle === 'flat';

  const free = (r: number, c: number, wantQuiet: number) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return false;
    const i = r * size + c;
    if (!light[i] || blockId[i] !== -1) return false;
    return !separateQuiet || quiet[i] === wantQuiet;
  };
  const rectFree = (r0: number, c0: number, w: number, h: number, wantQuiet: number) => {
    for (let r = r0; r < r0 + h; r++) for (let c = c0; c < c0 + w; c++) if (!free(r, c, wantQuiet)) return false;
    return true;
  };

  const order: number[] = [];
  for (let i = 0; i < n; i++) if (light[i]) order.push(i);
  shuffle(rng, order);

  for (const idx of order) {
    if (blockId[idx] !== -1) continue;
    const r = Math.floor(idx / size);
    const c = idx % size;
    const wq = quiet[idx];
    let w = 1;
    let h = 1;
    let r0 = r;
    let c0 = c;
    if (p.maxBlockSize > 1 && rng() < p.mergeChance) {
      const tw = randInt(rng, 1, p.maxBlockSize);
      const th = randInt(rng, 1, p.maxBlockSize);
      const ar = r - randInt(rng, 0, th - 1);
      const ac = c - randInt(rng, 0, tw - 1);
      if (rectFree(ar, ac, tw, th, wq)) {
        [r0, c0, w, h] = [ar, ac, tw, th];
      } else {
        // Greedy growth with (r, c) as top-left corner.
        w = 1;
        while (w < tw && free(r, c + w, wq)) w++;
        h = 1;
        while (h < th && rectFree(r + h, c, w, 1, wq)) h++;
      }
    }
    const id = blocks.length;
    const block: Block = { r: r0, c: c0, w, h, height: 0 };
    blocks.push(block);
    for (let rr = r0; rr < r0 + h; rr++) for (let cc = c0; cc < c0 + w; cc++) blockId[rr * size + cc] = id;
  }

  // Heights.
  const centre = (size - 1) / 2;
  const maxDist = Math.SQRT2 * centre || 1;
  const heights = new Float64Array(n);
  const style = findCityStyle(p.cityStyle);
  for (const b of blocks) {
    const isQuiet = quiet[b.r * size + b.c] === 1;
    if (separateQuiet && isQuiet) {
      b.height = quantizeHeight(p.minHeight, p);
    } else {
      const br = b.r + (b.h - 1) / 2;
      const bc = b.c + (b.w - 1) / 2;
      const d = Math.min(1, Math.hypot(br - centre, bc - centre) / maxDist);
      const raw = style
        ? styledHeight(rng, sampleProfile(style, size, b.r, b.c, b.h, b.w), p)
        : blockHeight(rng, d, p);
      b.height = quantizeHeight(raw, p);
      maybeSetback(rng, b, p);
    }
    for (let rr = b.r; rr < b.r + b.h; rr++) {
      for (let cc = b.c; cc < b.c + b.w; cc++) heights[rr * size + cc] = b.height;
    }
    if (b.tower) {
      const t = b.tower;
      for (let rr = t.r; rr < t.r + t.h; rr++) {
        for (let cc = t.c; cc < t.c + t.w; cc++) heights[rr * size + cc] = t.height;
      }
    }
  }

  return { size, quietZone: q, light, heights, blockId, blocks };
}

/**
 * Raw height from a real city's profile value t (0..1, see cityStyles.ts). Landmark cells
 * (t near 1) stay at full height; everything else gets some jitter so blocks do not look cloned.
 */
function styledHeight(rng: Rng, t: number, p: CityParams): number {
  const jitter = t > 0.95 ? 1 : 0.75 + 0.25 * rng();
  return p.minHeight + (p.maxHeight - p.minHeight) * t * jitter;
}

/** Raw (unquantised) height for a block at normalised distance d from the centre. */
function blockHeight(rng: Rng, d: number, p: CityParams): number {
  const span = p.maxHeight - p.minHeight;
  const centrality = 1 - d;
  if (rng() < p.skyscraperChance * (0.4 + 0.6 * centrality)) {
    return p.minHeight + span * (0.85 + 0.15 * rng());
  }
  const base = 0.08 + 0.92 * Math.pow(rng(), 1.6);
  const falloff = 1 - p.downtown * Math.pow(d, 1.1);
  return p.minHeight + span * base * falloff;
}

function maybeSetback(rng: Rng, b: Block, p: CityParams): void {
  if (b.w < 2 || b.h < 2 || rng() >= p.setbackChance) return;
  const tw = randInt(rng, 1, b.w - 1);
  const th = randInt(rng, 1, b.h - 1);
  const tr = b.r + randInt(rng, 0, b.h - th);
  const tc = b.c + randInt(rng, 0, b.w - tw);
  const height = quantizeHeight(b.height + (p.maxHeight - b.height) * (0.3 + 0.5 * rng()), p);
  if (height > b.height) b.tower = { r: tr, c: tc, w: tw, h: th, height };
}
