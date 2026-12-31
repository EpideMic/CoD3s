import { describe, expect, it } from 'vitest';
import { createRng, hashString } from '../../src/core/rng';
import { decodeQr, encodeQr } from '../../src/core/qr';
import { generateCity, quantizeHeight } from '../../src/core/city';
import { buildHeightfieldMesh, buildCityMeshes, facadeLayout } from '../../src/core/mesh';
import { meshToStl, stlByteLength } from '../../src/core/stl';
import { DEFAULT_PARAMS, normalizeParams, printWarnings, snapNote } from '../../src/core/params';
import { buildWifi, needsExtraWifiLogin, parseWifi } from '../../src/core/wifi';
import { buildModel, fileStem } from '../../src/core/pipeline';
import { buildTiles, tileLayout, tileName } from '../../src/core/tiles';
import { createZip, crc32 } from '../../src/core/zip';
import { cityTo3mf } from '../../src/core/threemf';
import { findCityStyle, sampleProfile } from '../../src/core/cityStyles';
import {
  bounds,
  degenerateTriangles,
  nonManifoldEdges,
  overhangs,
  parseStl,
  rasterizeModules,
  readStoredZip,
  signedVolume,
  topViewDark,
  unmatchedEdges,
} from './helpers';

const URL = 'https://example.com/hello-skyline';

describe('rng', () => {
  it('is deterministic and in [0,1)', () => {
    const a = createRng('seed');
    const b = createRng('seed');
    for (let i = 0; i < 1000; i++) {
      const x = a();
      expect(x).toBe(b());
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
    }
    expect(createRng('other')()).not.toBe(createRng('seed')());
    expect(hashString('abc')).toBe(hashString('abc'));
  });
});

describe('params', () => {
  it('clamps invalid values', () => {
    const p = normalizeParams({ moduleSize: 999, quietZone: 3.6, minHeight: 5, maxHeight: 2, downtown: NaN });
    expect(p.moduleSize).toBe(60);
    expect(p.quietZone).toBe(4);
    expect(p.maxHeight).toBe(5.12); // 5 mm rounded up to the 0.16 mm layer grid, max follows min
    expect(snapNote(DEFAULT_PARAMS, normalizeParams(DEFAULT_PARAMS))).toBeNull(); // defaults lie on the grid
    expect(p.downtown).toBe(DEFAULT_PARAMS.downtown);
  });
  it('warns about slender towers and tiny modules', () => {
    expect(printWarnings(normalizeParams({ moduleSize: 3, maxHeight: 12 }))).toEqual([]);
    expect(printWarnings(normalizeParams({ moduleSize: 2, maxHeight: 20 }))[0]).toMatch(/10\.0×/);
    expect(printWarnings(normalizeParams({ moduleSize: 3, maxHeight: 12.2 }))[0]).toMatch(/4\.1×/);
    expect(printWarnings(normalizeParams({ moduleSize: 1.5, maxHeight: 4 })).join()).toMatch(/under 2 mm/);
  });
  it('snaps base and heights to the layer grid, never exceeding max', () => {
    const p = normalizeParams({ layerHeight: 0.28, baseThickness: 2, minHeight: 1, maxHeight: 9 });
    expect(p.baseThickness).toBeCloseTo(1.96, 6);
    expect(p.minHeight).toBeCloseTo(1.12, 6);
    expect(p.maxHeight).toBeCloseTo(8.96, 6);
    expect(snapNote({ layerHeight: 0.28, baseThickness: 2, minHeight: 1, maxHeight: 9 }, p)).toMatch(/whole 0\.28 mm layers/);
    expect(snapNote(DEFAULT_PARAMS, normalizeParams(DEFAULT_PARAMS))).toBeNull();
    const tiny = normalizeParams({ layerHeight: 0.6, minHeight: 0.2, maxHeight: 0.2 });
    expect(tiny.minHeight).toBe(0.6);
    expect(tiny.maxHeight).toBe(0.6);
    const city = generateCity(encodeQr('x'), normalizeParams({ layerHeight: 0.2, minHeight: 1.1, maxHeight: 1.1 }));
    for (let i = 0; i < city.heights.length; i++) if (city.light[i]) expect(city.heights[i]).toBeCloseTo(1.2, 6);
  });
});

describe('qr', () => {
  it('round-trips encode → raster → decode', () => {
    for (const ecl of ['L', 'M', 'Q', 'H'] as const) {
      const qr = encodeQr(URL, ecl);
      expect(qr.size).toBe(qr.version * 4 + 17);
      const img = rasterizeModules(qr.dark, qr.size, 6);
      expect(decodeQr(img.data, img.width, img.height)?.text).toBe(URL);
    }
  });
  it('decodes inverted codes', () => {
    const qr = encodeQr('inverted');
    const img = rasterizeModules(qr.dark, qr.size, 6);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255 - img.data[i];
    }
    expect(decodeQr(img.data, img.width, img.height)?.text).toBe('inverted');
  });
  it('reports mirrored codes as not upright and can refuse inverted ones', () => {
    const qr = encodeQr('orientation');
    const img = rasterizeModules(qr.dark, qr.size, 6);
    expect(decodeQr(img.data, img.width, img.height)?.upright).toBe(true);
    const m = new Uint8ClampedArray(img.data.length);
    for (let y = 0; y < img.height; y++)
      for (let x = 0; x < img.width; x++)
        m.set(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4), (y * img.width + (img.width - 1 - x)) * 4);
    expect(decodeQr(m, img.width, img.height)?.upright ?? false).toBe(false);
    for (let i = 0; i < img.data.length; i += 4) img.data[i] = img.data[i + 1] = img.data[i + 2] = 255 - img.data[i];
    expect(decodeQr(img.data, img.width, img.height, false)).toBeNull();
  });
  it('returns null for non-QR images', () => {
    const data = new Uint8ClampedArray(100 * 100 * 4).fill(200);
    expect(decodeQr(data, 100, 100)).toBeNull();
  });
  it('rejects empty and oversized content', () => {
    expect(() => encodeQr('')).toThrow(/empty/);
    expect(() => encodeQr('x'.repeat(5000), 'H')).toThrow(/Cannot create QR/);
  });
  it('handles unicode', () => {
    const qr = encodeQr('Grüße 🏙️');
    const img = rasterizeModules(qr.dark, qr.size, 6);
    expect(decodeQr(img.data, img.width, img.height)?.text).toBe('Grüße 🏙️');
  });
});

describe('city', () => {
  const qr = encodeQr(URL, 'Q');
  const p = normalizeParams({ seed: 'abc' });
  const city = generateCity(qr, p);

  it('has the right size and quiet zone', () => {
    expect(city.size).toBe(qr.size + 2 * p.quietZone);
    for (let c = 0; c < city.size; c++) {
      expect(city.light[c]).toBe(1);
      expect(city.light[(city.size - 1) * city.size + c]).toBe(1);
    }
  });

  it('keeps dark modules flat and light modules in range and quantised', () => {
    const lo = quantizeHeight(p.minHeight, p);
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        const i = (r + p.quietZone) * city.size + c + p.quietZone;
        if (qr.dark[r * qr.size + c]) {
          expect(city.light[i]).toBe(0);
          expect(city.heights[i]).toBe(0);
          expect(city.blockId[i]).toBe(-1);
        } else {
          expect(city.light[i]).toBe(1);
        }
      }
    }
    for (let i = 0; i < city.heights.length; i++) {
      if (!city.light[i]) continue;
      const h = city.heights[i];
      expect(h).toBeGreaterThanOrEqual(lo);
      expect(h).toBeLessThanOrEqual(p.maxHeight + 1e-9);
      expect(Math.abs(h / p.layerHeight - Math.round(h / p.layerHeight))).toBeLessThan(1e-6);
    }
  });

  it('forms rectangular blocks covering every light cell exactly once', () => {
    const seen = new Uint8Array(city.size * city.size);
    city.blocks.forEach((b, id) => {
      expect(b.w).toBeLessThanOrEqual(p.maxBlockSize);
      expect(b.h).toBeLessThanOrEqual(p.maxBlockSize);
      for (let r = b.r; r < b.r + b.h; r++) {
        for (let c = b.c; c < b.c + b.w; c++) {
          const i = r * city.size + c;
          expect(city.blockId[i]).toBe(id);
          expect(seen[i]).toBe(0);
          seen[i] = 1;
          const t = b.tower;
          const inTower = t && r >= t.r && r < t.r + t.h && c >= t.c && c < t.c + t.w;
          expect(city.heights[i]).toBe(inTower ? t!.height : b.height);
        }
      }
    });
    for (let i = 0; i < seen.length; i++) expect(seen[i]).toBe(city.light[i]);
    expect(city.blocks.some((b) => b.w * b.h > 1)).toBe(true);
    expect(city.blocks.some((b) => b.tower)).toBe(true);
  });

  it('is deterministic per seed and varies across seeds', () => {
    expect(generateCity(qr, p).heights).toEqual(city.heights);
    expect(generateCity(qr, { ...p, seed: 'xyz' }).heights).not.toEqual(city.heights);
  });

  it('makes downtown taller than the outskirts', () => {
    const big = encodeQr('x'.repeat(200), 'L');
    const c2 = generateCity(big, normalizeParams({ downtown: 1, skyscraperChance: 0, setbackChance: 0 }));
    const n = c2.size;
    let inner = 0, innerN = 0, outer = 0, outerN = 0;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const i = r * n + c;
        if (!c2.light[i]) continue;
        const d = Math.max(Math.abs(r - n / 2), Math.abs(c - n / 2)) / (n / 2);
        if (d < 0.3) { inner += c2.heights[i]; innerN++; }
        if (d > 0.8) { outer += c2.heights[i]; outerN++; }
      }
    }
    expect(inner / innerN).toBeGreaterThan(1.5 * (outer / outerN));
  });

  it('supports a flat quiet zone', () => {
    const pf = normalizeParams({ quietZoneStyle: 'flat', seed: 'f' });
    const cf = generateCity(qr, pf);
    const lo = quantizeHeight(pf.minHeight, pf);
    for (let r = 0; r < cf.size; r++) {
      for (let c = 0; c < cf.size; c++) {
        const quiet = r < pf.quietZone || c < pf.quietZone || r >= cf.size - pf.quietZone || c >= cf.size - pf.quietZone;
        if (quiet) expect(cf.heights[r * cf.size + c]).toBe(lo);
      }
    }
  });
});

describe('mesh', () => {
  it('builds a closed box for a single cell', () => {
    const m = buildHeightfieldMesh({ cols: 1, rows: 1, cell: 10, z: Float64Array.of(5) }, 0);
    expect(m.triangleCount).toBe(12);
    expect(unmatchedEdges(m)).toBe(0);
    expect(signedVolume(m)).toBeCloseTo(500, 4);
  });

  it('is watertight on adversarial patterns (checkerboard, holes, mixed heights)', () => {
    const rng = createRng('adv');
    for (let trial = 0; trial < 30; trial++) {
      const cols = 1 + Math.floor(rng() * 8);
      const rows = 1 + Math.floor(rng() * 8);
      const z = new Float64Array(cols * rows);
      let expected = 0;
      for (let i = 0; i < z.length; i++) {
        const k = rng();
        z[i] = k < 0.25 ? NaN : k < 0.4 ? 1 : 1 + Math.floor(rng() * 5) * 0.5;
        if (!Number.isNaN(z[i])) expected += z[i] - 0 ;
      }
      const exact = buildHeightfieldMesh({ cols, rows, cell: 2, z }, 0, [1], 0);
      expect(unmatchedEdges(exact)).toBe(0);
      expect(signedVolume(exact)).toBeCloseTo(expected * 4, 3);
      // With weld posts, cells touching only at a corner become one solid: no edge has 4 faces.
      const m = buildHeightfieldMesh({ cols, rows, cell: 2, z }, 0, [1]);
      expect(unmatchedEdges(m)).toBe(0);
      expect(nonManifoldEdges(m)).toBe(0);
      expect(degenerateTriangles(m)).toBe(0);
      expect(signedVolume(m)).toBeCloseTo(expected * 4, 0);
    }
  });

  it('weld posts only add geometry around themselves (triangle budget)', () => {
    const rng = createRng('budget');
    const n = 33;
    const z = new Float64Array(n * n);
    for (let i = 0; i < z.length; i++) z[i] = rng() < 0.5 ? NaN : 1 + Math.floor(rng() * 8) * 0.5;
    const plain = buildHeightfieldMesh({ cols: n, rows: n, cell: 3, z }, 0, [], 0);
    const welded = buildHeightfieldMesh({ cols: n, rows: n, cell: 3, z }, 0);
    expect(nonManifoldEdges(plain)).toBeGreaterThan(0); // the pattern has corner-only contacts
    expect(nonManifoldEdges(welded)).toBe(0);
    expect(welded.triangleCount / plain.triangleCount).toBeLessThan(1.6);
  });

  it('city meshes are closed, sized and have expected volumes', () => {
    const p = normalizeParams({ seed: 'vol' });
    const qr = encodeQr(URL);
    const city = generateCity(qr, p);
    const m = buildCityMeshes(city, p);
    const s = p.moduleSize;
    const n = city.size;
    let buildingsVol = 0;
    for (let i = 0; i < n * n; i++) if (city.light[i]) buildingsVol += city.heights[i] * s * s;
    const baseVol = n * n * s * s * p.baseThickness;

    for (const mesh of [m.combined, m.base, m.buildings]) {
      expect(unmatchedEdges(mesh)).toBe(0);
      expect(nonManifoldEdges(mesh)).toBe(0);
      expect(degenerateTriangles(mesh)).toBe(0);
    }
    expect(signedVolume(m.base)).toBeCloseTo(baseVol, 0);
    expect(signedVolume(m.buildings) / buildingsVol).toBeCloseTo(1, 4);
    expect(signedVolume(m.combined) / (baseVol + buildingsVol)).toBeCloseTo(1, 4);

    const b = bounds(m.combined);
    expect(b.min).toEqual([0, 0, 0]);
    expect(b.max[0]).toBeCloseTo(n * s, 4);
    expect(b.max[1]).toBeCloseTo(n * s, 4);
    expect(b.max[2]).toBeCloseTo(m.height, 4);
    expect(bounds(m.buildings).min[2]).toBeCloseTo(p.baseThickness, 5);
  });

  it('is scannable from above (ray-cast the mesh, rebuild bitmap, decode)', () => {
    for (const [text, ecl, seed] of [[URL, 'Q', 'a'], ['HELLO CITY 123', 'L', 'b'], ['WIFI:S:Net;T:WPA;P:secret;;', 'H', 'c']] as const) {
      const model = buildModel(text, ecl, { seed });
      const { city, params, meshes } = model;
      const n = city.size;
      const dark = topViewDark(meshes.combined, n, params.moduleSize, params.baseThickness);
      const img = rasterizeModules(dark, n, 5, 2);
      expect(decodeQr(img.data, img.width, img.height)?.text).toBe(text);
    }
  });
});

describe('property: random content and extreme parameters', () => {
  it('always yields closed meshes whose top view decodes to the content', () => {
    const rng = createRng('property');
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rng() * xs.length)];
    for (let trial = 0; trial < 12; trial++) {
      const len = 1 + Math.floor(rng() * 120);
      const text = Array.from({ length: len }, () => String.fromCharCode(32 + Math.floor(rng() * 95))).join('');
      const params = {
        seed: `t${trial}`,
        moduleSize: pick([1, 2.5, 10]),
        baseThickness: pick([0.6, 2, 10]),
        minHeight: pick([0.2, 1, 5]),
        maxHeight: pick([0.2, 12, 60]),
        layerHeight: pick([0.05, 0.2, 0.6]),
        quietZone: pick([2, 4, 8]),
        quietZoneStyle: pick(['city', 'flat'] as const),
        maxBlockSize: pick([1, 3, 6]),
        mergeChance: rng(),
        downtown: rng(),
        skyscraperChance: rng() * 0.5,
        setbackChance: rng(),
      };
      const model = buildModel(text, pick(['L', 'M', 'Q', 'H'] as const), params);
      const { city, meshes } = model;
      const p = model.params;
      expect(unmatchedEdges(meshes.combined)).toBe(0);
      expect(unmatchedEdges(meshes.buildings)).toBe(0);
      expect(nonManifoldEdges(meshes.combined)).toBe(0);
      expect(nonManifoldEdges(meshes.buildings)).toBe(0);
      for (let i = 0; i < city.heights.length; i++) expect(city.heights[i]).toBeLessThanOrEqual(p.maxHeight + 1e-9);
      const n = city.size;
      const dark = topViewDark(meshes.combined, n, p.moduleSize, p.baseThickness);
      const img = rasterizeModules(dark, n, 4, 0);
      expect(decodeQr(img.data, img.width, img.height)?.text, JSON.stringify({ text, params })).toBe(text);
    }
  });
});

describe('stl', () => {
  it('writes and parses binary STL', () => {
    const model = buildModel(URL, 'M', {});
    const buf = meshToStl(model.meshes.combined);
    expect(buf.byteLength).toBe(stlByteLength(model.meshes.combined.triangleCount));
    const parsed = parseStl(buf);
    expect(parsed.triangleCount).toBe(model.meshes.combined.triangleCount);
    expect(parsed.positions).toEqual(model.meshes.combined.positions);
    const view = new DataView(buf);
    // Normal of first triangle (a top face) points up.
    expect(view.getFloat32(84 + 8, true)).toBeCloseTo(1, 5);
  });
});

describe('3mf', () => {
  it('holds base and buildings as one watertight object', () => {
    const model = buildModel(URL, 'M', {});
    const files = readStoredZip(cityTo3mf(model.meshes));
    expect([...files.keys()].sort()).toEqual(['3D/3dmodel.model', 'Metadata/model_settings.config', '[Content_Types].xml', '_rels/.rels']);
    const settings = new TextDecoder().decode(files.get('Metadata/model_settings.config'));
    expect(settings).toMatch(/<object id="4">/);
    expect(settings).toMatch(/<part id="2" subtype="normal_part">\s*<metadata key="name" value="Base \(black\)"\/>\s*<metadata key="extruder" value="1"\/>/);
    expect(settings).toMatch(/<part id="3" subtype="normal_part">\s*<metadata key="name" value="Buildings \(white\)"\/>\s*<metadata key="extruder" value="2"\/>/);
    expect(new TextDecoder().decode(files.get('_rels/.rels'))).toContain('Target="/3D/3dmodel.model"');
    const xml = new TextDecoder().decode(files.get('3D/3dmodel.model'));
    expect(xml).toContain('unit="millimeter"');
    // No core-spec colours: Bambu Studio would map them itself and drop the part filaments.
    expect(xml).not.toContain('basematerials');
    expect(xml).not.toContain('pindex');
    expect(xml).toMatch(/<build><item objectid="4"\/><\/build>/);
    expect(xml).toContain('<components><component objectid="2"/><component objectid="3"/></components>');

    const objects = [...xml.matchAll(/<object id="(\d+)"[^>]*><mesh>([\s\S]*?)<\/object>/g)];
    const expected = [model.meshes.base, model.meshes.buildings];
    expect(objects.map((o) => o[1])).toEqual(['2', '3']);
    objects.forEach((o, i) => {
      const verts = [...o[2].matchAll(/<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"\/>/g)].map((v) => [+v[1], +v[2], +v[3]]);
      const tris = [...o[2].matchAll(/<triangle v1="(\d+)" v2="(\d+)" v3="(\d+)"\/>/g)].map((t) => [+t[1], +t[2], +t[3]]);
      expect(tris.length).toBe(expected[i].triangleCount);
      // Rebuild a triangle soup from the indexed mesh: it must still be closed and keep its volume.
      const positions = new Float32Array(tris.flatMap((t) => t.flatMap((v) => verts[v])));
      const mesh = { positions, triangleCount: tris.length };
      expect(unmatchedEdges(mesh)).toBe(0);
      expect(degenerateTriangles(mesh)).toBe(0);
      expect(signedVolume(mesh) / signedVolume(expected[i])).toBeCloseTo(1, 4);
    });
  });
});

describe('wifi', () => {
  it('builds escaped payloads that round-trip', () => {
    const w = { ssid: 'Café; Luna', password: 'es;pr:es\\so,"24"', security: 'WPA' as const, hidden: true };
    const s = buildWifi(w);
    expect(s).toBe(String.raw`WIFI:T:WPA;S:Café\; Luna;P:es\;pr\:es\\so\,\"24\";H:true;;`);
    expect(parseWifi(s)).toEqual(w);
    expect(buildWifi({ ssid: 'Open', password: 'x', security: 'nopass', hidden: false })).toBe('WIFI:T:nopass;S:Open;;');
    expect(() => buildWifi({ ssid: '', password: 'x', security: 'WPA', hidden: false })).toThrow(/SSID/);
    expect(() => buildWifi({ ssid: 'a', password: '', security: 'WPA', hidden: false })).toThrow(/password/);
    expect(parseWifi('https://example.com')).toBeNull();
  });

  it('keeps the password whatever the security type is called', () => {
    for (const t of ['T:WPA;', 'T:WPA2;', 'T:wpa3;', 'T:SAE;', 'T:WPA/WPA2;', 'T:WPA2/WPA3;', 'T:something;', 'T:;', '']) {
      const w = parseWifi(`WIFI:${t}S:Home;P:secret123;;`)!;
      expect(w, t).toEqual({ ssid: 'Home', password: 'secret123', security: 'WPA', hidden: false });
      expect(buildWifi(w), t).toBe('WIFI:T:WPA;S:Home;P:secret123;;');
    }
    expect(parseWifi('WIFI:T:WEP;S:Old;P:12345;;')!.security).toBe('WEP');
    expect(parseWifi('WIFI:T:nopass;S:Open;;')!.security).toBe('nopass');
    expect(parseWifi('WIFI:S:Open;;')!.security).toBe('nopass');
    // Protected but without a password: stays WPA, so the form asks for it.
    expect(parseWifi('WIFI:T:WPA3;S:Home;;')!.security).toBe('WPA');
  });

  it('recognises codes that need more than a password', () => {
    expect(needsExtraWifiLogin('WIFI:T:WPA2-EAP;S:Corp;P:pw;;')).toBe(true);
    expect(needsExtraWifiLogin('WIFI:T:WPA;S:Corp;E:PEAP;I:alex;PH2:MSCHAPV2;P:pw;;')).toBe(true);
    expect(needsExtraWifiLogin('WIFI:T:WPA3;S:Home;P:secret123;H:true;;')).toBe(false);
    expect(needsExtraWifiLogin('https://example.com')).toBe(false);
  });
});

describe('pipeline', () => {
  it('derives file stems without leaking Wi-Fi passwords', () => {
    expect(fileStem('https://Example.com/a?b=c')).toBe('example-com-a-b-c');
    expect(fileStem('🏙️')).toBe('qr');
    expect(fileStem('Ünïcödé 😀')).toBe('unicode');
    expect(fileStem('日本語')).toBe('日本語');
    expect(fileStem('a'.repeat(39) + ' b')).toBe('a'.repeat(39));
    expect(fileStem('WIFI:T:WPA;S:Cafe Luna;P:secret123;;')).toBe('wifi-cafe-luna');
  });

  it('handles version 40 within the time budget', () => {
    const t0 = performance.now();
    const model = buildModel('x'.repeat(2900), 'L', {});
    const dt = performance.now() - t0;
    expect(model.qr.version).toBe(40);
    expect(unmatchedEdges(model.meshes.combined)).toBe(0);
    expect(dt).toBeLessThan(3000);
  });
});

describe('sizing and tiles', () => {
  it('derives the module size from a target width', () => {
    const m = buildModel(URL, 'Q', { quietZone: 4 }, 180);
    expect(m.meshes.footprint).toBeCloseTo(180, 6);
    expect(m.params.moduleSize).toBeCloseTo(180 / m.city.size, 9);
    // Clamped to the module range when the width is impossible.
    expect(buildModel(URL, 'Q', {}, 5).params.moduleSize).toBe(1);
  });

  it('splits into the fewest tiles that fit, cutting between modules', () => {
    expect(tileLayout(33, 3, 250).perAxis).toBe(1);
    const t = tileLayout(41, 10, 250); // 410 mm on a 250 mm bed
    expect(t.perAxis).toBe(2);
    expect(t.cuts).toEqual([0, 21, 41]);
    expect(t.maxEdge).toBe(210);
    const tight = tileLayout(100, 2.5, 100); // exactly 40 modules per tile
    expect(tight.perAxis).toBe(3);
    expect(tight.maxEdge).toBeLessThanOrEqual(100);
    expect(() => tileLayout(10, 60, 50)).toThrow(/larger than the printer bed size/);
    expect(tileName(0, 0)).toBe('A1');
    expect(tileName(27, 2)).toBe('AB3');
  });

  it('tiles are closed and their volumes add up to the whole model', () => {
    const m = buildModel(URL, 'M', { seed: 'tiles' }, 400);
    const layout = tileLayout(m.city.size, m.params.moduleSize, 150);
    expect(layout.perAxis).toBe(3);
    const tiles = buildTiles(m.city, m.params, layout);
    expect(tiles.map((t) => t.name)).toEqual(['A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'C1', 'C2', 'C3']);
    let vol = 0;
    for (const t of tiles) {
      for (const mesh of [t.meshes.combined, t.meshes.base, t.meshes.buildings]) {
        expect(unmatchedEdges(mesh)).toBe(0);
        expect(nonManifoldEdges(mesh)).toBe(0);
      }
      expect(t.meshes.footprint).toBeLessThanOrEqual(150);
      expect(t.meshes.depth).toBeLessThanOrEqual(150);
      expect(signedVolume(t.meshes.base) + signedVolume(t.meshes.buildings)).toBeCloseTo(signedVolume(t.meshes.combined), 0);
      vol += signedVolume(t.meshes.combined);
    }
    expect(vol / signedVolume(m.meshes.combined)).toBeCloseTo(1, 6);
  });
});

describe('façades (experimental)', () => {
  const closed = (mesh: Parameters<typeof unmatchedEdges>[0]) => {
    expect(unmatchedEdges(mesh)).toBe(0);
    expect(nonManifoldEdges(mesh)).toBe(0);
    expect(degenerateTriangles(mesh)).toBe(0);
  };

  it('are off by default and leave the plain model untouched', () => {
    expect(DEFAULT_PARAMS.facades).toBe(false);
    expect(normalizeParams({ facades: 'yes' as unknown as boolean }).facades).toBe(false);
    const a = buildModel(URL, 'Q', { seed: 'f' });
    const b = buildModel(URL, 'Q', { seed: 'f', facades: false });
    expect(b.meshes.combined.positions).toEqual(a.meshes.combined.positions);
  });

  it('cut recessed openings: closed meshes, less volume, no support needed', () => {
    for (const [moduleSize, layerHeight, maxHeight] of [[3, 0.16, 12], [2, 0.2, 8], [6, 0.12, 20], [9, 0.28, 30]]) {
      const p = { seed: 'facade', moduleSize, layerHeight, maxHeight };
      const plain = buildModel(URL, 'Q', p).meshes;
      const m = buildModel(URL, 'Q', { ...p, facades: true }).meshes;
      for (const mesh of [m.combined, m.base, m.buildings]) closed(mesh);
      expect(m.combined.triangleCount).toBeGreaterThan(plain.combined.triangleCount);
      expect(signedVolume(m.combined)).toBeLessThan(signedVolume(plain.combined));
      // Openings are only cut out of the buildings: the base plate is identical.
      expect(signedVolume(m.base)).toBeCloseTo(signedVolume(plain.base), 6);
      expect(signedVolume(m.base) + signedVolume(m.buildings)).toBeCloseTo(signedVolume(m.combined), 2);
      // Only the bottom faces touch nothing above them; every other downward face is ≥ 45°.
      expect(overhangs(plain.combined, 0)).toBe(0);
      expect(overhangs(m.combined, 0)).toBe(0);
      expect(overhangs(m.buildings, buildModel(URL, 'Q', p).params.baseThickness)).toBe(0);
      // Same footprint and height: nothing sticks out over a street.
      expect(bounds(m.combined)).toEqual(bounds(plain.combined));
    }
  });

  it('keep every opening on whole layers and inside the walls', () => {
    const f = facadeLayout(3, 0.16)!;
    for (const v of [f.pitch, f.sill, f.opening, f.topMargin]) expect(Math.abs(v / 0.16 - Math.round(v / 0.16))).toBeLessThan(1e-6);
    for (const v of [f.rise]) expect(Math.abs(v / 0.16 - Math.round(v / 0.16))).toBeLessThan(1e-6);
    expect(f.rise).toBeGreaterThan(f.depth); // lintel steeper than 45°
    expect(f.opening).toBeGreaterThanOrEqual(f.rise + 0.16 - 1e-9);
    for (const [a, b] of f.columns) {
      expect(a).toBeGreaterThan(f.depth);
      expect(3 - b).toBeGreaterThan(f.depth);
    }
    expect(facadeLayout(1, 0.16)).toBeNull();
  });

  it('do not change the top view: the QR still decodes from above', () => {
    for (const [text, ecl, seed] of [[URL, 'Q', 'a'], ['WIFI:S:Net;T:WPA;P:secret;;', 'H', 'c']] as const) {
      const { city, params, meshes } = buildModel(text, ecl, { seed, facades: true, maxHeight: 14 });
      const n = city.size;
      const dark = topViewDark(meshes.combined, n, params.moduleSize, params.baseThickness, (r, c, z) => {
        const want = city.light[r * n + c] ? params.baseThickness + city.heights[r * n + c] : params.baseThickness;
        expect(z).toBeCloseTo(want, 4);
      });
      const img = rasterizeModules(dark, n, 5, 2);
      expect(decodeQr(img.data, img.width, img.height)?.text).toBe(text);
    }
  });

  it('give tiles the same openings as the whole model, none in the seams', () => {
    const m = buildModel(URL, 'M', { seed: 'tiles', facades: true, maxHeight: 14 }, 400);
    const layout = tileLayout(m.city.size, m.params.moduleSize, 150);
    let vol = 0;
    for (const t of buildTiles(m.city, m.params, layout)) {
      for (const mesh of [t.meshes.combined, t.meshes.base, t.meshes.buildings]) closed(mesh);
      vol += signedVolume(t.meshes.combined);
    }
    expect(vol / signedVolume(m.meshes.combined)).toBeCloseTo(1, 6);
  });

  it('stay watertight on adversarial patterns', () => {
    const rng = createRng('facade-adv');
    for (let trial = 0; trial < 30; trial++) {
      const cols = 1 + Math.floor(rng() * 8);
      const rows = 1 + Math.floor(rng() * 8);
      const z = new Float64Array(cols * rows);
      for (let i = 0; i < z.length; i++) {
        const k = rng();
        z[i] = k < 0.25 ? NaN : k < 0.4 ? 1 : 1 + Math.floor(rng() * 40) * 0.2;
      }
      const opts = { ground: 1, layerHeight: 0.2, outsideZ: () => (rng() < 0.5 ? NaN : 2) };
      const m = buildHeightfieldMesh({ cols, rows, cell: 3, z }, 0, [1], undefined, opts);
      closed(m);
      expect(overhangs(m, 0)).toBe(0);
    }
  });
});

describe('zip', () => {
  it('computes CRC-32 and writes a readable stored archive', () => {
    const enc = new TextEncoder();
    expect(crc32(enc.encode('123456789'))).toBe(0xcbf43926);
    const files = [
      { name: 'a.txt', data: enc.encode('hello') },
      { name: 'dir/b.stl', data: new Uint8Array([1, 2, 3, 4]) },
    ];
    const zip = createZip(files);
    const dv = new DataView(zip.buffer);
    const eocd = zip.length - 22;
    expect(dv.getUint32(eocd, true)).toBe(0x06054b50);
    expect(dv.getUint16(eocd + 10, true)).toBe(2);
    // Walk the central directory and read each file back via its local header.
    let p = dv.getUint32(eocd + 16, true);
    for (const f of files) {
      expect(dv.getUint32(p, true)).toBe(0x02014b50);
      const nameLen = dv.getUint16(p + 28, true);
      expect(new TextDecoder().decode(zip.subarray(p + 46, p + 46 + nameLen))).toBe(f.name);
      const local = dv.getUint32(p + 42, true);
      expect(dv.getUint32(local, true)).toBe(0x04034b50);
      const start = local + 30 + dv.getUint16(local + 26, true);
      expect([...zip.subarray(start, start + f.data.length)]).toEqual([...f.data]);
      expect(dv.getUint32(p + 16, true)).toBe(crc32(f.data));
      p += 46 + nameLen;
    }
  });
});

describe('city styles', () => {
  it('rejects unknown styles and keeps a known one', () => {
    expect(normalizeParams({ cityStyle: 'atlantis' }).cityStyle).toBe('generic');
    expect(normalizeParams({ cityStyle: 'new-york' }).cityStyle).toBe('new-york');
  });

  it('follows the real height map: Manhattan rivers stay low, landmarks reach max height', () => {
    const qr = encodeQr(URL);
    const p = normalizeParams({ cityStyle: 'new-york' });
    const city = generateCity(qr, p);
    expect(city.heights).not.toEqual(generateCity(qr, normalizeParams({})).heights);
    const lightHeights = [...city.heights].filter((_, i) => city.light[i]);
    expect(Math.max(...lightHeights)).toBe(p.maxHeight);
    // Squares over water (profile 0) are much lower than squares over the tall districts.
    const style = findCityStyle('new-york')!;
    const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
    const water: number[] = [];
    const towers: number[] = [];
    for (let r = 0; r < city.size; r++) {
      for (let c = 0; c < city.size; c++) {
        const i = r * city.size + c;
        if (!city.light[i]) continue;
        const t = sampleProfile(style, city.size, r, c, 1, 1);
        if (t === 0) water.push(city.heights[i]);
        if (t > 0.6) towers.push(city.heights[i]);
      }
    }
    expect(water.length).toBeGreaterThan(0);
    expect(towers.length).toBeGreaterThan(0);
    expect(mean(water)).toBeLessThan(0.6 * mean(towers));
  });
});
