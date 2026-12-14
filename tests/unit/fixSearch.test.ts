import { describe, expect, it } from 'vitest';
import { buildModel, type Model } from '../../src/core/pipeline';
import { DEFAULT_PARAMS, normalizeParams } from '../../src/core/params';
import { FIX_KEEP_TOWERS_TRIES, FIX_MAX_TRIES, FIX_SEEDS, searchFix, type ScanKind } from '../../src/core/fixSearch';
import { InputError } from '../../src/core/errors';
import { buildWifi } from '../../src/core/wifi';
import { tileLayout } from '../../src/core/tiles';
import { encodeQr } from '../../src/core/qr';

const URL = 'https://example.com/';
const params = { ...DEFAULT_PARAMS, maxHeight: 12, seed: 'start' };
const start = buildModel(URL, 'Q', params, 99);
let n = 0;
const newSeed = () => `s${++n}`;

describe('searchFix', () => {
  it('returns the first variant that passes both checks, at the current height first', async () => {
    const tried: Model[] = [];
    const res = await searchFix({
      start, params, width: 99, keepTowers: false, acceptWarn: false, newSeed,
      evaluate: (m) => (tried.push(m), tried.length === 3 ? 'ok' : 'warn'),
    });
    expect(res).toMatchObject({ fixed: true, tries: 3 });
    expect(res!.pick).toEqual({ maxHeight: start.params.maxHeight, seed: tried[2].params.seed });
    expect(tried.every((m) => m.qr.errorCorrection === start.qr.errorCorrection && m.text === URL)).toBe(true);
  });

  it('lowers the towers step by step after FIX_SEEDS layouts, never below the min height', async () => {
    const heights: number[] = [];
    const res = await searchFix({
      start, params, keepTowers: false, acceptWarn: false, newSeed,
      evaluate: () => 'fail',
      onTry: (_, max, h) => (expect(max).toBe(FIX_MAX_TRIES), heights.push(h)),
    });
    expect(res).toEqual({ pick: undefined, fixed: false, tries: heights.length });
    expect(heights[0]).toBe(start.params.maxHeight);
    expect(heights[FIX_SEEDS]).toBeLessThan(start.params.maxHeight);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(start.params.minHeight);
  });

  it('keeps the towers when asked', async () => {
    const heights = new Set<number>();
    const res = await searchFix({
      start, params, keepTowers: true, acceptWarn: false, newSeed,
      evaluate: () => 'warn',
      onTry: (_, __, h) => heights.add(h),
    });
    expect(res!.tries).toBe(FIX_KEEP_TOWERS_TRIES);
    expect([...heights]).toEqual([start.params.maxHeight]);
  });

  it('settles for a warn variant only when acceptWarn is set', async () => {
    const kinds: ScanKind[] = ['fail', 'warn'];
    const evaluate = () => kinds.shift() ?? 'fail';
    const res = await searchFix({ start, params, keepTowers: true, acceptWarn: true, newSeed, evaluate });
    expect(res).toMatchObject({ fixed: false });
    expect(res!.pick).toBeDefined();
    kinds.push('fail', 'warn');
    expect((await searchFix({ start, params, keepTowers: true, acceptWarn: false, newSeed, evaluate }))!.pick).toBeUndefined();
  });

  it('resolves to null once aborted, before its next try', async () => {
    const ctl = new AbortController();
    let evaluated = 0;
    const res = await searchFix({
      start, params, keepTowers: false, acceptWarn: false, newSeed, signal: ctl.signal,
      pause: async () => {
        if (evaluated === 2) ctl.abort('cancel');
      },
      evaluate: () => (evaluated++, 'warn'),
    });
    expect(res).toBeNull();
    expect(evaluated).toBe(2);
  });

  it('changes only max height and seed', async () => {
    const custom = normalizeParams({ ...params, downtown: 0.2, facades: true });
    const res = await searchFix({ start, params: custom, keepTowers: false, acceptWarn: false, newSeed, evaluate: () => 'ok' });
    expect(Object.keys(res!.pick!).sort()).toEqual(['maxHeight', 'seed']);
  });
});

describe('InputError', () => {
  const fieldOf = (f: () => unknown) => {
    try {
      f();
    } catch (e) {
      return e instanceof InputError ? e.field : 'not an InputError';
    }
    return 'no error';
  };

  it('names the input each user-facing error is about', () => {
    expect(fieldOf(() => buildWifi({ ssid: '', password: 'x', security: 'WPA', hidden: false }))).toBe('ssid');
    expect(fieldOf(() => buildWifi({ ssid: 'a', password: '', security: 'WPA', hidden: false }))).toBe('password');
    expect(fieldOf(() => tileLayout(30, 5, 4))).toBe('maxPrint');
    expect(fieldOf(() => encodeQr(''))).toBe('content');
    expect(fieldOf(() => encodeQr('x'.repeat(5000), 'H'))).toBe('content');
  });
});
