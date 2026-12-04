/**
 * Minimal 3MF writer: one object made of a black base part and a white buildings part, so
 * multi-material slicers load it as one object with two parts. Colours use core-spec
 * basematerials; Metadata/model_settings.config additionally puts the parts on filaments
 * 1 and 2 in Bambu Studio and OrcaSlicer.
 */
import type { Mesh } from './mesh';
import { createZip } from './zip';

export interface ColouredPart {
  name: string;
  mesh: Mesh;
  /** sRGB hex colour, e.g. "#000000". */
  colour: string;
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>' +
  '</Types>\n';

const RELS =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>' +
  '</Relationships>\n';

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Indexed <mesh> element; vertices are shared by exact (rounded) position. */
function meshXml(mesh: Mesh): string {
  const p = mesh.positions;
  const index = new Map<string, number>();
  const vertices: string[] = [];
  const triangles: string[] = [];
  const ids = [0, 0, 0];
  for (let t = 0; t < mesh.triangleCount; t++) {
    for (let j = 0; j < 3; j++) {
      const k = t * 9 + j * 3;
      const x = +p[k].toFixed(4), y = +p[k + 1].toFixed(4), z = +p[k + 2].toFixed(4);
      const key = `x="${x}" y="${y}" z="${z}"`;
      let id = index.get(key);
      if (id === undefined) {
        id = vertices.length;
        index.set(key, id);
        vertices.push(`<vertex ${key}/>`);
      }
      ids[j] = id;
    }
    triangles.push(`<triangle v1="${ids[0]}" v2="${ids[1]}" v3="${ids[2]}"/>`);
  }
  return `<mesh><vertices>\n${vertices.join('\n')}\n</vertices><triangles>\n${triangles.join('\n')}\n</triangles></mesh>`;
}

export function modelXml(parts: ColouredPart[], title: string): string {
  // Ids: 1 = materials, 2..n+1 = parts, n+2 = the assembled object.
  const materials = parts.map((part) => `<base name="${escapeXml(part.name)}" displaycolor="${part.colour.toUpperCase()}FF"/>`).join('');
  const objects = parts.map(
    (part, i) => `<object id="${i + 2}" type="model" name="${escapeXml(part.name)}" pid="1" pindex="${i}">${meshXml(part.mesh)}</object>`,
  );
  const whole = parts.length + 2;
  const components = parts.map((_, i) => `<component objectid="${i + 2}"/>`).join('');
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n' +
    `<metadata name="Title">${escapeXml(title)}</metadata>\n` +
    '<metadata name="Application">CoD3s QR Skylines</metadata>\n' +
    `<resources>\n<basematerials id="1">${materials}</basematerials>\n` +
    objects.join('\n') +
    `\n<object id="${whole}" type="model" name="${escapeXml(title)}"><components>${components}</components></object>\n` +
    `</resources>\n<build><item objectid="${whole}"/></build>\n</model>\n`
  );
}

/**
 * Bambu Studio / OrcaSlicer per-part settings: part names and filament (1, 2, …) per part.
 * Read for 3MFs from other apps too; no printer or project settings are included.
 */
export function modelSettingsXml(parts: ColouredPart[], title: string): string {
  const whole = parts.length + 2;
  const partXml = parts.map(
    (part, i) =>
      `  <part id="${i + 2}" subtype="normal_part">\n` +
      `    <metadata key="name" value="${escapeXml(part.name)}"/>\n` +
      `    <metadata key="extruder" value="${i + 1}"/>\n` +
      '  </part>\n',
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<config>\n' +
    ` <object id="${whole}">\n  <metadata key="name" value="${escapeXml(title)}"/>\n  <metadata key="extruder" value="1"/>\n` +
    partXml.join('') +
    ' </object>\n</config>\n'
  );
}

/** A complete .3mf package (a ZIP) holding the parts as one coloured object. */
export function partsTo3mf(parts: ColouredPart[], title = 'CoD3s QR skyline'): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();
  return createZip([
    { name: '[Content_Types].xml', data: enc.encode(CONTENT_TYPES) },
    { name: '_rels/.rels', data: enc.encode(RELS) },
    { name: '3D/3dmodel.model', data: enc.encode(modelXml(parts, title)) },
    { name: 'Metadata/model_settings.config', data: enc.encode(modelSettingsXml(parts, title)) },
  ]);
}

/** The usual black base + white buildings split. */
export function cityTo3mf(meshes: { base: Mesh; buildings: Mesh }, title?: string): Uint8Array<ArrayBuffer> {
  return partsTo3mf(
    [
      { name: 'Base (black)', mesh: meshes.base, colour: '#000000' },
      { name: 'Buildings (white)', mesh: meshes.buildings, colour: '#FFFFFF' },
    ],
    title,
  );
}
