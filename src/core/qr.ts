/** QR decoding (jsQR) and encoding (qrcode) to a boolean module matrix. */
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import type { ErrorCorrection } from './params';

export interface QrMatrix {
  /** Modules per side (without quiet zone). */
  size: number;
  /** QR version 1–40. */
  version: number;
  errorCorrection: ErrorCorrection;
  /** Row-major, row 0 = top of the code; 1 = dark module. */
  dark: Uint8Array;
}

export interface DecodedQr {
  text: string;
  bytes: Uint8Array;
  /** True if the code is upright and not mirrored (top-left finder in the top-left quadrant, etc.). */
  upright: boolean;
}

/** Encode text into a QR module matrix. Throws if the content does not fit. */
export function encodeQr(text: string, errorCorrection: ErrorCorrection = 'Q'): QrMatrix {
  if (!text) throw new Error('Nothing to encode: the content is empty.');
  let qr: ReturnType<typeof QRCode.create>;
  try {
    qr = QRCode.create(text, { errorCorrectionLevel: errorCorrection });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(`Cannot create QR code: ${msg}`);
  }
  const size = qr.modules.size;
  const dark = new Uint8Array(size * size);
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) dark[r * size + c] = qr.modules.get(r, c) ? 1 : 0;
  }
  return { size, version: qr.version, errorCorrection, dark };
}

/**
 * Decode a QR code from RGBA pixels. By default tries normal and inverted images;
 * pass `invert: false` to accept dark-on-light only (used by the scan check).
 */
export function decodeQr(data: Uint8ClampedArray, width: number, height: number, invert = true): DecodedQr | null {
  const res = jsQR(data, width, height, { inversionAttempts: invert ? 'attemptBoth' : 'dontInvert' });
  if (!res || !res.data) return null;
  const { topLeftFinderPattern: tl, topRightFinderPattern: tr, bottomLeftFinderPattern: bl } = res.location;
  const upright = tl.x < width / 2 && tl.y < height / 2 && tr.x > width / 2 && tr.y < height / 2 && bl.x < width / 2 && bl.y > height / 2;
  return { text: res.data, bytes: Uint8Array.from(res.binaryData), upright };
}

/**
 * Render a module grid to RGBA pixels (used for tests and as reference image).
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
