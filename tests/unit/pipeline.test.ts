import { describe, expect, it } from 'vitest';
import { buildModel, buildModelWithFallback } from '../../src/core/pipeline';
import { MAX_SLENDER_RATIO, colourChange, contentSizeHint, normalizeParams, printWarnings } from '../../src/core/params';
import { stlFor, tilesZip } from '../../src/core/export';
import { tileLayout } from '../../src/core/tiles';
import { readStoredZip } from './helpers';

const URL = 'https://example.com/';

describe('buildModel notes and real-city height cap', () => {
  it('caps real-city towers at the slender limit and says so, without a print warning', () => {
    const m = buildModel(URL, 'Q', { cityStyle: 'new-york', maxHeight: 40 }, 99);
    expect(m.params.maxHeight).toBeLessThanOrEqual(MAX_SLENDER_RATIO * m.params.moduleSize + 1e-9);
    expect(m.notes.some((n) => n.startsWith('Towers kept at or below'))).toBe(true);
    expect(printWarnings(m.params).some((w) => w.includes('slender'))).toBe(false);
  });

  it('leaves generic cities alone', () => {
    const m = buildModel(URL, 'Q', { maxHeight: 40 }, 99);
    expect(m.params.maxHeight).toBe(40);
    expect(m.notes.some((n) => n.startsWith('Towers kept'))).toBe(false);
  });

  it('reports layer snapping of raw input', () => {
    expect(buildModel(URL, 'Q', { maxHeight: 9 }).notes.some((n) => n.startsWith('Heights rounded'))).toBe(true);
    expect(buildModel(URL, 'Q', normalizeParams({ maxHeight: 9 })).notes).toEqual([]);
  });
});

describe('buildModelWithFallback', () => {
  it('keeps the chosen level when the content fits', () => {
    const m = buildModelWithFallback(URL, 'H', {});
    expect(m.qr.errorCorrection).toBe('H');
    expect(m.notes).toEqual([]);
  });

  it('lowers the level when the content only fits at a lower one, and notes it', () => {
    const text = 'x'.repeat(2500); // too long for H, fits at L
    const m = buildModelWithFallback(text, 'H', {});
    expect(m.qr.errorCorrection).not.toBe('H');
    expect(m.notes.some((n) => n.startsWith('Robustness lowered'))).toBe(true);
  });

  it('throws when nothing fits', () => {
    expect(() => buildModelWithFallback('x'.repeat(5000), 'H', {})).toThrow();
  });
});

describe('export helpers', () => {
  it('colourChange is the first layer above the base', () => {
    expect(colourChange(normalizeParams({ baseThickness: 1.92, layerHeight: 0.16 }))).toEqual({ layer: 13, z: '2.08' });
  });

  it('stlFor picks the matching mesh', () => {
    const m = buildModel(URL, 'M', {});
    expect(stlFor(m.meshes, 'city').byteLength).toBe(84 + 50 * m.meshes.combined.triangleCount);
    expect(stlFor(m.meshes, 'base').byteLength).toBe(84 + 50 * m.meshes.base.triangleCount);
    expect(stlFor(m.meshes, 'buildings').byteLength).toBe(84 + 50 * m.meshes.buildings.triangleCount);
  });

  it('tilesZip holds layout.txt and three STLs (plus optional 3MF) per tile', () => {
    const m = buildModel(URL, 'M', { seed: 'tiles' }, 400);
    const layout = tileLayout(m.city.size, m.params.moduleSize, 250);
    const tiles = layout.perAxis * layout.perAxis;
    const plain = readStoredZip(tilesZip(m, layout, 'stem', false));
    expect(plain.size).toBe(1 + 3 * tiles);
    const text = new TextDecoder().decode(plain.get('layout.txt'));
    const { layer, z } = colourChange(m.params);
    expect(text).toContain(`Colour change: layer ${layer} at Z = ${z} mm`);
    expect(plain.has('stem-A1-city.stl')).toBe(true);
    expect(readStoredZip(tilesZip(m, layout, 'stem', true)).has('stem-A1-multi.3mf')).toBe(true);
  });
});

describe('contentSizeHint', () => {
  it('grades by QR version and points at tracking parameters', () => {
    expect(contentSizeHint(2, URL).level).toBe('ok');
    expect(contentSizeHint(6, URL).level).toBe('info');
    const dense = contentSizeHint(10, `${URL}?utm_source=x`);
    expect(dense.level).toBe('warn');
    expect(dense.text).toContain('Tracking parameters');
  });
});

describe('real-city cap edge cases', () => {
  it('derives the cap from the width-derived square size and keeps it on the layer grid', () => {
    const narrow = buildModel(URL, 'Q', { cityStyle: 'new-york', maxHeight: 40 }, 99);
    const L = narrow.params.layerHeight;
    expect(Math.abs(narrow.params.maxHeight / L - Math.round(narrow.params.maxHeight / L))).toBeLessThan(1e-6);
    // The cap is the highest whole layer at or below 4× the square size, not something lower.
    expect(narrow.params.maxHeight + L).toBeGreaterThan(MAX_SLENDER_RATIO * narrow.params.moduleSize);
    // The note names the value actually used.
    expect(narrow.notes.join(' ')).toContain(`${+narrow.params.maxHeight.toFixed(2)} mm`);
    // A wide model has big squares: 40 mm is within 4× the square size and stays untouched.
    const wide = buildModel(URL, 'Q', { cityStyle: 'new-york', maxHeight: 40 }, 400);
    expect(wide.params.maxHeight).toBe(40);
    expect(wide.notes.some((n) => n.startsWith('Towers kept'))).toBe(false);
  });

  it('also lowers a min height above the cap, so the note is true and no slender warning shows', () => {
    const m = buildModel(URL, 'Q', { cityStyle: 'new-york', minHeight: 20, maxHeight: 20 }, 99);
    const cap = MAX_SLENDER_RATIO * m.params.moduleSize;
    expect(m.params.maxHeight).toBeLessThanOrEqual(cap + 1e-9);
    expect(m.params.minHeight).toBeLessThanOrEqual(m.params.maxHeight);
    expect(m.notes.join(' ')).toContain(`Towers kept at or below ${+m.params.maxHeight.toFixed(2)} mm`);
    expect(printWarnings(m.params).some((w) => w.includes('slender'))).toBe(false);
  });

  it('adds no cap note when the towers are already within the limit', () => {
    const m = buildModel(URL, 'Q', { cityStyle: 'new-york', maxHeight: 4.8 }, 99);
    expect(m.params.maxHeight).toBe(4.8);
    expect(m.notes).toEqual([]);
  });
});

describe('buildModelWithFallback level choice', () => {
  it('steps down only as far as needed: the most robust level that fits', () => {
    const m = buildModelWithFallback('x'.repeat(2000), 'H', {}); // fits M (2331 B), not Q (1663 B)
    expect(m.qr.errorCorrection).toBe('M');
    expect(m.notes).toEqual(['Robustness lowered to Medium so the content fits.']);
  });

  it('never raises the level above the chosen one', () => {
    expect(buildModelWithFallback(URL, 'L', {}).qr.errorCorrection).toBe('L');
    expect(buildModelWithFallback('x'.repeat(2500), 'M', {}).qr.errorCorrection).toBe('L');
    expect(() => buildModelWithFallback('x'.repeat(3000), 'L', {})).toThrow(); // nothing below L to fall back to
  });

  it('keeps the build notes of the level it fell back to', () => {
    const m = buildModelWithFallback('x'.repeat(2000), 'H', { maxHeight: 9 });
    expect(m.notes[0]).toMatch(/^Heights rounded/);
    expect(m.notes.at(-1)).toMatch(/^Robustness lowered/);
  });
});

describe('contentSizeHint branches', () => {
  it('switches level exactly after versions 4 and 7', () => {
    expect(contentSizeHint(4, URL).level).toBe('ok');
    expect(contentSizeHint(5, URL).level).toBe('info');
    expect(contentSizeHint(7, URL).level).toBe('info');
    expect(contentSizeHint(8, URL).level).toBe('warn');
  });

  it('tailors the advice to links, Wi-Fi and plain text', () => {
    expect(contentSizeHint(6, URL).text).toContain('shorter link');
    expect(contentSizeHint(6, URL).text).not.toContain('Tracking');
    expect(contentSizeHint(6, 'WIFI:T:WPA;S:Cafe;P:secret;;').text).toContain('network name or password');
    expect(contentSizeHint(6, 'just some notes').text).toContain('Shorter text');
    // Tracking parameters are only called out for links.
    expect(contentSizeHint(6, `${URL}?fbclid=abc`).text).toContain('Tracking parameters');
    expect(contentSizeHint(6, 'not a link ?utm_source=x').text).not.toContain('Tracking');
  });
});

describe('export privacy and layout', () => {
  it('STL headers never contain the QR content (Wi-Fi passwords)', () => {
    const m = buildModel('WIFI:T:WPA;S:Cafe;P:TopSecret42;;', 'M', {});
    for (const kind of ['city', 'base', 'buildings'] as const) {
      const header = new TextDecoder().decode(new Uint8Array(stlFor(m.meshes, kind), 0, 80));
      expect(header).toContain(`CoD3s QR skyline ${kind}`);
      expect(header).not.toContain('TopSecret42');
      expect(header).not.toContain('Cafe');
    }
  });

  it('layout.txt has one CRLF-separated grid row per tile row and a size line per tile', () => {
    const m = buildModel(URL, 'M', { seed: 'tiles' }, 400);
    const layout = tileLayout(m.city.size, m.params.moduleSize, 250);
    const text = new TextDecoder().decode(readStoredZip(tilesZip(m, layout, 'stem', false)).get('layout.txt'));
    expect(text.endsWith('\r\n')).toBe(true);
    expect(text.replace(/\r\n/g, '')).not.toContain('\n');
    const lines = text.split('\r\n').map((l) => l.trimEnd());
    expect(lines[0]).toBe(`CoD3s QR skyline: 2 x 2 tiles, ${m.meshes.footprint.toFixed(1)} mm overall.`);
    expect(lines).toContain('A1   A2');
    expect(lines).toContain('B1   B2');
    expect(lines.filter((l) => /^[A-B][12]: \d+\.\d x \d+\.\d mm$/.test(l))).toHaveLength(4);
  });
});
