import { describe, expect, it } from 'vitest';
import { checkContent } from '../../src/core/contentCheck';
import { buildWifi } from '../../src/core/wifi';

const warnings = (text: string) => checkContent(text).warnings;
const wifi = (ssid: string, password: string) => warnings(buildWifi({ ssid, password, security: 'WPA', hidden: false }));

describe('checkContent: links and text', () => {
  it('has nothing to say about good content', () => {
    for (const s of [
      'https://epidemic.github.io/CoD3s/',
      'http://192.168.178.1:8080/menu',
      'https://www.münchen.de/übersicht?a=b,c',
      'http://localhost:5173',
      'http://[::1]/',
      'HTTPS://EXAMPLE.COM',
      'Hello, welcome to the café!',
      'Table 4',
      'mailto:alex@example.com',
      'alex@example.com',
      'tel:+4912345',
      'BEGIN:VCARD\nVERSION:3.0\nN:Miller;Alex\nEND:VCARD',
      'http is a protocol',
      '👩‍🍳 Kitchen',
    ]) {
      expect(warnings(s), s).toEqual([]);
    }
  });

  it('spots a mistyped start of a link', () => {
    for (const s of ['htps://g.page/abc', 'htttps://a.de', 'hptts://a.de', 'http//a.de', 'https:/a.de', 'https:a.de', 'https;//a.de', 'https:///a.de']) {
      expect(warnings(s)[0], s).toMatch(/looks mistyped/);
    }
  });

  it('offers https:// for a bare domain', () => {
    for (const s of ['mysite.com', 'www.cafe-sonne.de', 'münchen.de/menü', 'example.com:8080/a']) {
      expect(checkContent(s).withScheme, s).toBe(`https://${s}`);
      expect(warnings(s)[0], s).toMatch(/add https/);
    }
  });

  it('spots commas, spaces and incomplete hosts', () => {
    expect(warnings('cafe-sonne,de')[0]).toMatch(/comma/);
    expect(warnings('www.cafe,de/menu')[0]).toMatch(/comma/);
    expect(warnings('https://cafe,de')[0]).toMatch(/complete website name/);
    expect(warnings('https://www.cafe,de')[0]).toMatch(/complete website name/);
    expect(warnings('https://cafe')[0]).toMatch(/complete website name/);
    expect(warnings('https://cafe.de/my menu')[0]).toMatch(/space or line break/);
    expect(warnings('https://a b.de')[0]).toMatch(/space or line break/);
    expect(warnings('https://cafe.de/a\u200Bb').join()).toMatch(/invisible character/);
  });

  it('only ever offers http(s) links to open', () => {
    expect(checkContent('https://example.com/a').link).toBe('https://example.com/a');
    for (const s of ['javascript:alert(1)', 'data:text/html,x', 'file:///c:/x', 'mysite.com', 'text']) {
      expect(checkContent(s).link, s).toBeUndefined();
    }
  });
});

describe('checkContent: Wi-Fi', () => {
  it('checks the WPA password length', () => {
    expect(wifi('Home', '1234567')[0]).toMatch(/at least 8 characters, this one has 7/);
    expect(wifi('Home', '12345678')).toEqual([]);
    expect(wifi('Home', 'x'.repeat(63))).toEqual([]);
    expect(wifi('Home', 'x'.repeat(64))[0]).toMatch(/at most 63/);
    expect(wifi('Home', 'a1'.repeat(32))).toEqual([]); // a raw 64-digit hex key
    expect(warnings('WIFI:T:nopass;S:Open;;')).toEqual([]);
    expect(warnings('WIFI:T:WEP;S:Old;P:12345;;')).toEqual([]);
  });

  it('checks the network name', () => {
    expect(wifi('n'.repeat(32), 'espresso')).toEqual([]);
    expect(wifi('n'.repeat(33), 'espresso')[0]).toMatch(/too long/);
    expect(wifi('ü'.repeat(17), 'espresso')[0]).toMatch(/too long/); // 34 bytes
    expect(wifi('Home ', 'espresso')[0]).toMatch(/space/);
    expect(wifi('Home', ' espresso')[0]).toMatch(/space/);
  });

  it('never repeats the password', () => {
    expect(wifi(' x ', 'geheim ').join()).not.toContain('geheim');
  });
});
