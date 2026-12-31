import { describe, expect, it } from 'vitest';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import { prepareStyledTokens, tatweelWidthPenalty } from '../../src/measure/providers';

const baseProfile: StyleProfile = {
  font: '16px Test',
  fontSize: '16px',
  fontFamily: 'Test',
  fontWeight: '400',
  fontStyle: 'normal',
  fontStretch: 'normal',
  fontFeatureSettings: 'normal',
  fontVariationSettings: 'normal',
  fontVariantLigatures: 'normal',
  fontVariantAlternates: 'normal',
  fontKerning: 'auto',
  fontOpticalSizing: 'auto',
  textRendering: 'auto',
  letterSpacing: 'normal',
  wordSpacing: '0px',
  textTransform: 'none',
  styleSignature: 'test',
  needsDomSandbox: false,
};

// Two fonts at 16px that differ only in how wide they draw U+0640
const narrow: StyleProfile = { ...baseProfile, fontFamily: 'Narrow', styleSignature: 'narrow' };
const wide: StyleProfile = { ...baseProfile, fontFamily: 'Wide', styleSignature: 'wide' };
const tatweelPx: Record<string, number> = { narrow: 1.6, wide: 4.8 }; // 0.1em and 0.3em

const measurer: TextMeasurer = {
  measureBatch(strings, p) {
    const tw = tatweelPx[p.styleSignature] ?? 3;
    return new Map(
      strings.map((s) => [s, 50 + (s.match(/ـ/g)?.length ?? 0) * tw])
    );
  },
  measureSpaceWidth: () => 4,
};

const prepare = (profile: StyleProfile, options = {}) =>
  prepareStyledTokens([{ raw: 'تستخدم', profile }], profile, measurer, options).words[0]!
    .options;

describe('width-based Kashida limit', () => {
  it('limits every font to the same elongation in em, whatever its Tatweel width', () => {
    const n = prepare(narrow);
    const w = prepare(wide);
    // 1.25em at 16px = 20px
    expect(n).toHaveLength(12); // 12 × 1.6px = 19.2px
    expect(w).toHaveLength(4); // 4 × 4.8px = 19.2px
    expect(Math.max(...n.map((o) => o.deltaWidth))).toBeCloseTo(19.2);
    expect(Math.max(...w.map((o) => o.deltaWidth))).toBeCloseTo(19.2);
  });

  it('charges the same penalty for the same added width', () => {
    const n = prepare(narrow);
    const w = prepare(wide);
    // 3 narrow Tatweels and 1 wide Tatweel both add 4.8px
    expect(n[2]!.deltaWidth).toBeCloseTo(w[0]!.deltaWidth);
    expect(n[2]!.penalty).toBeCloseTo(w[0]!.penalty);
  });

  it('honours maxKashidaWidth and the maxTatweelsPerWord hard ceiling', () => {
    expect(prepare(wide, { maxKashidaWidth: 0.5 })).toHaveLength(1); // 8px: one 4.8px Tatweel
    expect(prepare(narrow, { maxTatweelsPerWord: 5 })).toHaveLength(5);
    expect(prepare(narrow, { maxKashidaWidth: 0 })).toHaveLength(0);
  });

  it('generates enough Tatweels for a larger em limit in narrow and ultra-narrow Tatweels', () => {
    // 0.076em at 16px (Readex Pro / Cairo): reaches 2em = 32px in expansive mode
    tatweelPx.narrowest = 1.216;
    const narrowest: StyleProfile = { ...baseProfile, fontFamily: 'Narrowest', styleSignature: 'narrowest' };
    const expansive = prepare(narrowest, { stretchStyle: 'expansive' });
    expect(Math.max(...expansive.map((o) => o.deltaWidth))).toBeGreaterThan(31);
    expect(prepare(narrowest)).toHaveLength(16);

    // 0.0367em at 27px (Sakkal Majalla: 0.99px/tatweel): passes monotonicity and reaches 2em = 54px
    tatweelPx.majalla = 0.99;
    const majalla: StyleProfile = {
      ...baseProfile,
      font: '27px Sakkal Majalla',
      fontSize: '27px',
      fontFamily: 'Sakkal Majalla',
      styleSignature: 'majalla',
    };
    const majallaCompact = prepare(majalla);
    expect(majallaCompact.length).toBeGreaterThan(30);
    expect(Math.max(...majallaCompact.map((o) => o.deltaWidth))).toBeGreaterThan(33);
    const majallaExpansive = prepare(majalla, { stretchStyle: 'expansive' });
    expect(Math.max(...majallaExpansive.map((o) => o.deltaWidth))).toBeGreaterThan(53);
  });

  it('interpolates the count-based penalty ladder and keeps it convex', () => {
    // Whole units match the original count ladder (tier 1: 1, 3, 6 per step)
    expect(tatweelWidthPenalty(1, 1)).toBe(1);
    expect(tatweelWidthPenalty(1, 2)).toBe(4);
    expect(tatweelWidthPenalty(1, 3)).toBe(10);
    expect(tatweelWidthPenalty(1, 2.5)).toBe(7);
    expect(tatweelWidthPenalty(1, 0)).toBe(0);
    let prevStep = 0;
    for (let u = 0.5; u <= 8; u += 0.5) {
      const step = tatweelWidthPenalty(2, u) - tatweelWidthPenalty(2, u - 0.5);
      expect(step).toBeGreaterThanOrEqual(prevStep - 1e-9);
      prevStep = step;
    }
  });
});
