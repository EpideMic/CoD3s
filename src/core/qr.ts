/** QR decoding (jsQR) and encoding (qrcode) to a boolean module matrix. */
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import type { ErrorCorrection } from './params';
import { InputError } from './errors';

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
  /** True if the code is upright and not mirrored (top-left finder in the top-left quadrant, etc.). */
  upright: boolean;
}

/** Encode text into a QR module matrix. Throws if the content does not fit. */
export function encodeQr(text: string, errorCorrection: ErrorCorrection = 'Q'): QrMatrix {
  if (!text) throw new InputError('Nothing to encode: the content is empty.', 'content');
  let qr: ReturnType<typeof QRCode.create>;
  try {
    qr = QRCode.create(text, { errorCorrectionLevel: errorCorrection });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new InputError(`Cannot create QR code: ${msg}`, 'content');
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
  return { text: res.data, upright };
}

