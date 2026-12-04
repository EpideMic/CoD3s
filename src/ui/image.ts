/** Load an image file and try to decode a QR code from it at several scales. */
import { decodeQr, type DecodedQr } from '../core/qr';

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The file could not be read as an image.'));
    };
    img.src = url;
  });
}

export async function decodeQrFromBlob(blob: Blob): Promise<DecodedQr> {
  if (blob.type && !blob.type.startsWith('image/')) {
    throw new Error(`Unsupported file type "${blob.type}". Please upload an image of a QR code.`);
  }
  const img = await loadImage(blob);
  const w0 = img.naturalWidth || img.width || 512;
  const h0 = img.naturalHeight || img.height || 512;
  const longest = Math.max(w0, h0);
  const targets = [Math.min(longest, 1600), 800, 400, 1200].filter((v, i, a) => v <= Math.max(longest, 400) && a.indexOf(v) === i);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
  // White backing first; black backing rescues light-on-transparent and cropped inverted codes.
  const attempts = ['#fff', '#000'].flatMap((bg) => targets.map((t) => [bg, t] as const));
  for (const [bg, t] of attempts) {
    const scale = t / longest;
    const w = Math.max(1, Math.round(w0 * scale));
    const h = Math.max(1, Math.round(h0 * scale));
    // Pad by 10% so codes cropped without a quiet zone still decode.
    const pad = Math.round(Math.max(w, h) * 0.1);
    canvas.width = w + 2 * pad;
    canvas.height = h + 2 * pad;
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, pad, pad, w, h);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const res = decodeQr(data.data, data.width, data.height);
    if (res) return res;
  }
  throw new Error('No QR code found in this image. Try a sharper, well-lit, uncropped picture.');
}
