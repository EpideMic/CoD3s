import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ceilToLayer, escapeXml, parseDecimal, round6 } from '../../src/core/util';

describe('escapeXml', () => {
  it('escapes all five markup characters', () => {
    expect(escapeXml(`<a href="x" title='y'>Tom & Jerry</a>`)).toBe(
      '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;Tom &amp; Jerry&lt;/a&gt;',
    );
  });

  it('escapes & first, so existing entities are not left half-escaped', () => {
    expect(escapeXml('&lt;')).toBe('&amp;lt;');
    expect(escapeXml('&&')).toBe('&amp;&amp;');
  });

  it('leaves plain and non-ASCII text untouched', () => {
    expect(escapeXml('Café “Luna” 東京 ✓')).toBe('Café “Luna” 東京 ✓');
    expect(escapeXml('')).toBe('');
  });

  it('is safe as an HTML escaper (scan card): no tag or attribute delimiter survives', () => {
    const evil = `"><img src=x onerror=alert(1)>'<script>`;
    const out = escapeXml(evil);
    expect(out).not.toMatch(/[<>"']/);
  });
});

describe('parseDecimal', () => {
  it('accepts a decimal point or comma, also while still typing', () => {
    for (const s of ['99.5', '99,5', ' 99,5 ', '99,50']) expect(parseDecimal(s), s).toBe(99.5);
    for (const s of ['99', '99,', '99.']) expect(parseDecimal(s), s).toBe(99);
    expect(parseDecimal(',5')).toBe(0.5);
  });

  it('rejects everything else instead of guessing', () => {
    for (const s of ['', ' ', ',', '-5', '1e3', '1.000,5', '99,5,1', '9 9', '100 mm', 'abc']) expect(parseDecimal(s), s).toBeNaN();
  });
});

describe('round6', () => {
  it('removes float noise from sums of layer heights', () => {
    expect(0.1 * 3).not.toBe(0.3);
    expect(round6(0.1 * 3)).toBe(0.3);
    expect(round6(0.16 * 7)).toBe(1.12);
    expect(round6(0.1 + 0.2)).toBe(0.3);
  });

  it('rounds to 6 decimals (half away from zero for positives) and keeps negatives', () => {
    expect(round6(1.0000004)).toBe(1);
    expect(round6(1.0000006)).toBe(1.000001);
    expect(round6(-2.5000001)).toBe(-2.5);
  });
});

describe('ceilToLayer', () => {
  it('rounds up to a whole number of layers', () => {
    expect(round6(ceilToLayer(1, 0.16))).toBe(1.12);
    expect(round6(ceilToLayer(0.01, 0.2))).toBe(0.2);
    expect(ceilToLayer(0, 0.2) === 0).toBe(true); // may be -0, which is harmless
  });

  it('does not add a layer for values already on the grid despite float noise', () => {
    expect(round6(ceilToLayer(0.16 * 7, 0.16))).toBe(1.12);
    expect(round6(ceilToLayer(0.1 + 0.2, 0.1))).toBe(0.3); // 0.30000000000000004 / 0.1 is just above 3
    expect(round6(ceilToLayer(1.92, 0.16))).toBe(1.92);
  });
});

describe('Content-Security-Policy', () => {
  const root = new URL('../../', import.meta.url);
  const directives = (policy: string) =>
    new Map(
      policy
        .split(';')
        .map((d) => d.trim().split(/\s+/))
        .filter((d) => d[0])
        .map(([name, ...values]) => [name, values.sort().join(' ')]),
    );

  it('index.html meta tag matches security-headers.conf, minus frame-ancestors (header-only)', () => {
    const html = readFileSync(new URL('index.html', root), 'utf8');
    const conf = readFileSync(new URL('security-headers.conf', root), 'utf8');
    const meta = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1];
    const header = conf.match(/Content-Security-Policy\s+"([^"]+)"/)?.[1];
    expect(meta).toBeDefined();
    expect(header).toBeDefined();
    const fromHeader = directives(header!);
    expect(fromHeader.get('frame-ancestors')).toBe("'none'");
    fromHeader.delete('frame-ancestors');
    expect(directives(meta!)).toEqual(fromHeader);
  });

  it('the meta tag comes before any script or stylesheet so it applies to them', () => {
    const html = readFileSync(new URL('index.html', root), 'utf8');
    const csp = html.indexOf('Content-Security-Policy');
    const firstResource = html.search(/<script|<link rel="stylesheet"/);
    expect(csp).toBeGreaterThan(-1);
    if (firstResource >= 0) expect(csp).toBeLessThan(firstResource);
  });
});
