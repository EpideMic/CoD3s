/** Small shared helpers. */

/** Round to 6 decimals, to keep sums of layer heights on exact values. */
export const round6 = (x: number) => Math.round(x * 1e6) / 1e6;

/** Smallest whole number of layers of height `layer` covering `x` (tolerant of float noise). */
export const ceilToLayer = (x: number, layer: number) => Math.ceil(x / layer - 1e-9) * layer;

/** Escape & < > " ' for XML text and attributes; also safe for HTML. */
export const escapeXml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
