#!/usr/bin/env node
/**
 * Bakes real-world city height maps for the "city style" presets (prototype).
 *
 *   node scripts/bake-cities.mjs [--grid 32] [--only new-york,paris]
 *
 * Inputs
 *   scripts/cities.json           which cities: centre (lat/lon) and box size in km
 *   .cache/ghsl/<tile>/*.tif       GHSL GHS-BUILT-H ANBH E2018, 3 arc-second (~90 m) tiles in EPSG:4326.
 *                                  Average net building height in metres. CC BY 4.0, (c) European Union.
 *                                  The script prints the tile it needs and its download URL if missing.
 *   Wikidata (query.wikidata.org) towers/buildings >= 90 m with coordinates; CC0. Cached in .cache/wikidata/.
 *
 * Output
 *   src/data/city-styles.json      one entry per city: grid size, tallest height in metres, landmark list,
 *                                  and the grid as base64 bytes
 *                                  (row 0 = north; height = maxM * (byte / 255) ** (1 / gamma)).
 *   .cache/city-preview.html       heat maps for a quick visual check.
 */
import { fromFile } from 'geotiff';
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, '.cache');
const GHSL_DIR = join(CACHE, 'ghsl');
const WD_DIR = join(CACHE, 'wikidata');
const OUT = join(ROOT, 'src', 'data', 'city-styles.json');
const PREVIEW = join(CACHE, 'city-preview.html');

const TILE_BASE =
  'https://jeodpp.jrc.ec.europa.eu/ftp/jrc-opendata/GHSL/GHS_BUILT_H_GLOBE_R2023A/' +
  'GHS_BUILT_H_ANBH_E2018_GLOBE_R2023A_4326_3ss/V1-0/tiles/';
const TILE_NAME = (rc) => `GHS_BUILT_H_ANBH_E2018_GLOBE_R2023A_4326_3ss_V1_0_${rc}.zip`;
// Tiles are 10° x 10°, but the grid is shifted: R5_C11 spans lon -80.0079..-70.0079, lat 39.0996..49.0996.
const TILE_ORIGIN = { lon: -180.00791633, lat: 89.09958334 };

const POOL_PERCENTILE = 0.9; // per output cell: a high percentile keeps the skyline, ignores single noisy pixels
// A cell with this share of empty pixels counts as water or park, so rivers like the Rhine survive pooling.
// Per city: emptyShare, and emptyBelowM for places where GHSL smooths rivers (the Thames reads 7-9 m).
const EMPTY_CELL_SHARE = 0.4;
const EMPTY_PIXEL_M = 0.5;
const MIN_LANDMARK_M = 90; // low enough for Big Ben (Elizabeth Tower, 96 m)
const ENCODE_GAMMA = 0.5; // stored byte v means height = maxM * (v / 255) ** (1 / gamma)
const USER_AGENT = 'qr-skylines-city-bake/0.1 (prototype)';

function args() {
  const a = process.argv.slice(2);
  const get = (k) => {
    const i = a.indexOf(k);
    return i >= 0 ? a[i + 1] : undefined;
  };
  return { grid: Number(get('--grid') ?? 32), only: get('--only')?.split(',') };
}

function tileFor(lat, lon) {
  const r = Math.floor((TILE_ORIGIN.lat - lat) / 10) + 1;
  const c = Math.floor((lon - TILE_ORIGIN.lon) / 10) + 1;
  return `R${r}_C${c}`;
}

/** Geographic box around a centre, `sizeKm` on each side. */
function boxFor(city) {
  const half = city.sizeKm / 2;
  const dLat = half / 111.32;
  const dLon = half / (111.32 * Math.cos((city.lat * Math.PI) / 180));
  return { south: city.lat - dLat, north: city.lat + dLat, west: city.lon - dLon, east: city.lon + dLon };
}

const tiffCache = new Map();
async function openTile(rc) {
  if (tiffCache.has(rc)) return tiffCache.get(rc);
  const dir = join(GHSL_DIR, rc);
  const tif = existsSync(dir) ? (await readdir(dir)).find((f) => f.endsWith('.tif')) : undefined;
  if (!tif) {
    throw new Error(
      `Missing GHSL tile ${rc}. Download ${TILE_BASE}${TILE_NAME(rc)} and unzip it into .cache/ghsl/${rc}/`,
    );
  }
  const image = await (await fromFile(join(dir, tif))).getImage();
  tiffCache.set(rc, image);
  return image;
}

/** Read the source pixels covering the box (single tile; boxes near tile edges are not handled yet). */
async function readBox(box, rc) {
  const image = await openTile(rc);
  const [x0, , , y1] = image.getBoundingBox(); // west, south, east, north
  const [rx, ry] = image.getResolution(); // ry < 0
  const px = (lon) => (lon - x0) / rx;
  const py = (lat) => (lat - y1) / ry;
  const left = Math.floor(px(box.west));
  const right = Math.ceil(px(box.east));
  const top = Math.floor(py(box.north));
  const bottom = Math.ceil(py(box.south));
  if (left < 0 || top < 0 || right > image.getWidth() || bottom > image.getHeight()) {
    throw new Error(`Box crosses the edge of tile ${rc}; multi-tile boxes are not supported yet.`);
  }
  const [data] = await image.readRasters({ window: [left, top, right, bottom] });
  return { data, w: right - left, h: bottom - top };
}

function pool(src, grid, emptyBelowM = EMPTY_PIXEL_M, emptyShare = EMPTY_CELL_SHARE) {
  const out = new Float64Array(grid * grid);
  for (let gr = 0; gr < grid; gr++) {
    for (let gc = 0; gc < grid; gc++) {
      const r0 = Math.floor((gr * src.h) / grid);
      const r1 = Math.max(r0 + 1, Math.floor(((gr + 1) * src.h) / grid));
      const c0 = Math.floor((gc * src.w) / grid);
      const c1 = Math.max(c0 + 1, Math.floor(((gc + 1) * src.w) / grid));
      const vals = [];
      for (let r = r0; r < r1; r++) {
        for (let c = c0; c < c1; c++) {
          const v = src.data[r * src.w + c];
          vals.push(Number.isFinite(v) && v > 0 ? v : 0);
        }
      }
      vals.sort((a, b) => a - b);
      const empty = vals.filter((v) => v < emptyBelowM).length / vals.length;
      out[gr * grid + gc] = empty >= emptyShare ? 0 : vals[Math.min(vals.length - 1, Math.floor(POOL_PERCENTILE * vals.length))];
    }
  }
  return out;
}

async function landmarks(city, box) {
  await mkdir(WD_DIR, { recursive: true });
  const file = join(WD_DIR, `${city.id}.json`);
  let rows;
  if (existsSync(file)) {
    rows = JSON.parse(await readFile(file, 'utf8'));
  } else {
    const q = `
SELECT ?item ?itemLabel ?coord (MAX(?h) AS ?height) (MAX(?f) AS ?floors) WHERE {
  SERVICE wikibase:box {
    ?item wdt:P625 ?coord .
    bd:serviceParam wikibase:cornerSouthWest "Point(${box.west} ${box.south})"^^geo:wktLiteral .
    bd:serviceParam wikibase:cornerNorthEast "Point(${box.east} ${box.north})"^^geo:wktLiteral .
  }
  ?item p:P2048/psn:P2048/wikibase:quantityAmount ?h .
  FILTER(?h >= ${MIN_LANDMARK_M} && ?h < 1000)
  VALUES ?cls { wd:Q41176 wd:Q12518 }
  ?item wdt:P31/wdt:P279* ?cls .
  FILTER NOT EXISTS { ?item wdt:P576 ?demolished }
  FILTER NOT EXISTS { ?item wdt:P5817 wd:Q12377751 }
  FILTER NOT EXISTS { ?item wdt:P31/wdt:P279* wd:Q1570262 }
  OPTIONAL { ?item wdt:P1101 ?f }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} GROUP BY ?item ?itemLabel ?coord`;
    const url = 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q);
    let res;
    for (let attempt = 0; attempt < 5; attempt++) {
      res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/sparql-results+json' } });
      if (res.status !== 429 && res.status < 500) break;
      const wait = Number(res.headers.get('retry-after')) || 10 * (attempt + 1);
      console.log(`  Wikidata busy (${res.status}), retrying in ${wait}s`);
      await new Promise((r) => setTimeout(r, wait * 1000));
    }
    if (!res.ok) throw new Error(`Wikidata query failed for ${city.id}: ${res.status}`);
    const json = await res.json();
    rows = json.results.bindings.map((b) => {
      const m = /Point\(([-\d.eE]+) ([-\d.eE]+)\)/.exec(b.coord.value);
      const floors = b.floors ? Number(b.floors.value) : undefined;
      return { name: b.itemLabel.value, heightM: Math.round(Number(b.height.value)), floors, lon: Number(m[1]), lat: Number(m[2]) };
    });
    // Drop obvious data errors: high-rises have roughly 3-8 m per floor, spires included.
    // Fewer than 10 floors = towers like the Eiffel Tower, where the ratio means nothing.
    rows = rows.filter((r) => !r.floors || r.floors < 10 || r.heightM / r.floors <= 9);
    // One entry per name (Wikidata can give several coordinates), tallest first.
    const byName = new Map();
    for (const r of rows) if (!byName.has(r.name) || byName.get(r.name).heightM < r.heightM) byName.set(r.name, r);
    rows = [...byName.values()].sort((a, b) => b.heightM - a.heightM);
    await writeFile(file, JSON.stringify(rows, null, 1));
  }
  return rows;
}

function stamp(heights, grid, box, marks) {
  const placed = [];
  for (const m of marks) {
    const r = Math.floor(((box.north - m.lat) / (box.north - box.south)) * grid);
    const c = Math.floor(((m.lon - box.west) / (box.east - box.west)) * grid);
    if (r < 0 || c < 0 || r >= grid || c >= grid) continue;
    const i = r * grid + c;
    if (m.heightM > heights[i]) heights[i] = m.heightM;
    placed.push({ name: m.name, heightM: m.heightM, r, c });
  }
  return placed;
}

function encode(heights) {
  let max = 0;
  for (const h of heights) max = Math.max(max, h);
  // Square-root scale: one record tower (Burj Khalifa, Eiffel Tower) would otherwise flatten the rest to 0-20.
  const bytes = Uint8Array.from(heights, (h) => (max > 0 ? Math.round(255 * Math.pow(h / max, ENCODE_GAMMA)) : 0));
  return { maxM: Math.round(max), gamma: ENCODE_GAMMA, data: Buffer.from(bytes).toString('base64') };
}

function previewHtml(styles) {
  const cards = styles
    .map((s) => {
      const bytes = Buffer.from(s.data, 'base64');
      const cells = [...bytes]
        .map((v, i) => {
          const r = Math.floor(i / s.grid);
          const c = i % s.grid;
          const t = v / 255;
          const fill = v === 0 ? '#1d3557' : `hsl(${40 - 40 * t} 90% ${88 - 50 * t}%)`;
          return `<rect x="${c}" y="${r}" width="1" height="1" fill="${fill}"/>`;
        })
        .join('');
      const dots = s.landmarks
        .slice(0, 5)
        .map((l) => `<circle cx="${l.c + 0.5}" cy="${l.r + 0.5}" r="0.45" fill="none" stroke="#000" stroke-width="0.15"/>`)
        .join('');
      const list = s.landmarks.slice(0, 5).map((l) => `<li>${l.name} · ${l.heightM} m</li>`).join('');
      return `<figure><figcaption><b>${s.name}</b> · ${s.sizeKm} km box · tallest ${s.maxM} m</figcaption>
<svg viewBox="0 0 ${s.grid} ${s.grid}" shape-rendering="crispEdges">${cells}${dots}</svg><ol>${list}</ol></figure>`;
    })
    .join('\n');
  return `<!doctype html><meta charset="utf-8"><title>City height maps</title>
<style>body{font:14px system-ui;margin:16px;background:#fafafa}main{display:flex;flex-wrap:wrap;gap:24px}
figure{margin:0;width:300px}svg{width:300px;height:300px;display:block;border:1px solid #ccc}ol{padding-left:18px;margin:6px 0}</style>
<h1>Baked city height maps</h1><p>North is up. Dark blue = no buildings (water, parks). Yellow → red = taller. Circles = top 5 Wikidata landmarks.
Data: GHSL GHS-BUILT-H R2023A (CC BY 4.0, © European Union), Wikidata (CC0).</p><main>${cards}</main>`;
}

async function main() {
  const { grid, only } = args();
  const allCities = JSON.parse(await readFile(join(ROOT, 'scripts', 'cities.json'), 'utf8'));
  const cities = allCities.filter((c) => !only || only.includes(c.id));
  const baked = new Map();
  for (const city of cities) {
    const box = boxFor(city);
    const rc = tileFor(city.lat, city.lon);
    const src = await readBox(box, rc);
    const heights = pool(src, grid, city.emptyBelowM, city.emptyShare);
    const marks = await landmarks(city, box);
    const placed = stamp(heights, grid, box, marks);
    const encoded = encode(heights);
    baked.set(city.id, { id: city.id, name: city.name, sizeKm: city.sizeKm, grid, ...encoded, landmarks: placed.slice(0, 10) });
    console.log(`${city.id.padEnd(10)} tile ${rc}  ${src.w}x${src.h} px -> ${grid}x${grid}  max ${encoded.maxM} m  landmarks ${placed.length}`);
  }
  // With --only, keep the other cities from the existing output instead of dropping them.
  const previous = only && existsSync(OUT) ? JSON.parse(await readFile(OUT, 'utf8')).styles : [];
  const kept = new Map(previous.map((s) => [s.id, s]));
  const styles = allCities.map((c) => baked.get(c.id) ?? kept.get(c.id)).filter(Boolean);
  const payload = {
    attribution:
      'Building heights: GHSL GHS-BUILT-H R2023A (European Commission JRC, CC BY 4.0), pooled and rescaled. Landmarks: Wikidata (CC0).',
    styles,
  };
  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, JSON.stringify(payload, null, 1) + '\n');
  await writeFile(PREVIEW, previewHtml(styles));
  console.log(`wrote ${OUT}\nwrote ${PREVIEW}`);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
