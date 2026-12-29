import { describe, expect, it, vi } from 'vitest';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import { prepareParagraph, prepareStyledTokens } from '../../src/measure/providers';

const dummyProfile: StyleProfile = {
  font: '16px Amiri',
  fontSize: '16px',
  fontFamily: 'Amiri',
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
  styleSignature: '16px Amiri|normal|normal|normal|normal',
  needsDomSandbox: false,
};

describe('prepareParagraph & monotonicity guard', () => {
  it('measures in one batch per channel, with the space probes in the DOM', () => {
    const measureBatch = vi.fn((strings: string[], _profile: StyleProfile) => {
      const map = new Map<string, number>();
      for (const s of strings) {
        if (s === 'ا ا') map.set(s, 14);
        else if (s === 'ا') map.set(s, 5);
        else map.set(s, s.length * 6);
      }
      return map;
    });
    const measurer: TextMeasurer = {
      measureBatch,
      measureSpaceWidth: () => 4,
    };

    const prepared = prepareParagraph(
      'تستخدم العربية الكشيدة تستخدم',
      dummyProfile,
      measurer
    );

    // Words on the Canvas fast path in one batch; the space probes in one DOM batch, since
    // Canvas shapes a space under the default script (wrong for fonts with per-script spaces)
    expect(measureBatch).toHaveBeenCalledTimes(2);
    const wordsCall = measureBatch.mock.calls.find((c) => !c[1].needsDomSandbox);
    const spaceCall = measureBatch.mock.calls.find((c) => c[1].needsDomSandbox);
    expect(wordsCall![0]).not.toContain('ا ا');
    expect(spaceCall![0].sort()).toEqual([' ', 'ا', 'ا ا'].sort());
    expect(prepared.spaceWidth).toBe(4);
    expect(prepared.words).toHaveLength(4);
    // Each Tatweel adds 6px; the default 1.25em limit at 16px (20px) keeps 6/12/18
    expect(prepared.words[0]!.options.map((o) => o.deltaWidth)).toEqual([6, 12, 18]);
  });

  it('discards all options when w1 <= w0 + 1.0 (e.g. broken swash/ligature)', () => {
    const measureBatch = vi.fn((strings: string[]) => {
      const map = new Map<string, number>();
      for (const s of strings) {
        if (s === 'ا ا') map.set(s, 14);
        else if (s === 'ا') map.set(s, 5);
        else if (s === 'العربية') map.set(s, 50);
        else if (s.includes('\u0640')) map.set(s, 46); // shrunk!
        else map.set(s, 30);
      }
      return map;
    });
    const measurer: TextMeasurer = {
      measureBatch,
      measureSpaceWidth: () => 4,
    };

    const prepared = prepareParagraph('العربية', dummyProfile, measurer);
    expect(prepared.words[0]!.options).toEqual([]);
  });

  it('truncates higher tatweel steps when w2 <= w1 + 0.5', () => {
    const measureBatch = vi.fn((strings: string[]) => {
      const map = new Map<string, number>();
      for (const s of strings) {
        if (s === 'ا ا') map.set(s, 14);
        else if (s === 'ا') map.set(s, 5);
        else {
          const tatweels = (s.match(/\u0640/g) ?? []).length;
          if (tatweels === 0) map.set(s, 40);
          else if (tatweels === 1) map.set(s, 46); // +6 > 1.0 -> keep
          else if (tatweels === 2) map.set(s, 46.2); // +0.2 <= 0.5 -> truncate
          else map.set(s, 55);
        }
      }
      return map;
    });
    const measurer: TextMeasurer = {
      measureBatch,
      measureSpaceWidth: () => 4,
    };

    const prepared = prepareParagraph('تستخدم', dummyProfile, measurer, {
      maxTatweelsPerWord: 3,
    });
    expect(prepared.words[0]!.options).toHaveLength(1);
    expect(prepared.words[0]!.options[0]!.deltaWidth).toBe(6);
  });

  it('marks non-Arabic tokens with isArabic: false and empty options', () => {
    const measureBatch = vi.fn((strings: string[]) => {
      const map = new Map<string, number>();
      for (const s of strings) {
        map.set(s, s.length * 6);
      }
      return map;
    });
    const measurer: TextMeasurer = {
      measureBatch,
      measureSpaceWidth: () => 4,
    };

    const prepared = prepareParagraph('hello 2026', dummyProfile, measurer);
    expect(prepared.words[0]!.isArabic).toBe(false);
    expect(prepared.words[0]!.options).toEqual([]);
    expect(prepared.words[1]!.isArabic).toBe(false);
    expect(prepared.words[1]!.options).toEqual([]);
  });

  it('ignores adjacent-Alef and lead+Alef pair kerning when deriving space widths', () => {
    const boldProfile: StyleProfile = {
      ...dummyProfile,
      fontWeight: '700',
      styleSignature: '16px Mirza|700',
    };
    const measurer: TextMeasurer = {
      measureBatch(strings: string[], profile: StyleProfile) {
        const isBold = profile.fontWeight === '700';
        const map = new Map<string, number>();
        for (const s of strings) {
          if (isBold) {
            if (s === 'ا') map.set(s, 3.5);
            else if (s === 'اا') map.set(s, 8.2); // +1.2px kerning
            else if (s === 'ا ا') map.set(s, 13.0); // real bold gap = 6.0
            else map.set(s, s.length * 6);
          } else {
            // Mirza 21px metrics: 'ا' = 3.23, 'اا' = 7.31 (+0.85 kern), 'ا ا' = 11.82 (gap = 5.36)
            if (s === 'ا') map.set(s, 3.23);
            else if (s === 'اا') map.set(s, 7.31);
            else if (s === 'ا ا') map.set(s, 11.82);
            else if (s === 's') map.set(s, 7.0);
            else if (s === 'sا') map.set(s, 11.1); // +0.87 kern
            else if (s === 's ا') map.set(s, 16.43); // real gap = 6.20
            else map.set(s, s.length * 6);
          }
        }
        return map;
      },
      measureSpaceWidth: () => 5.36,
    };

    const prepared = prepareStyledTokens(
      [
        { raw: 'قامتِ', profile: dummyProfile },
        { raw: 'Knuth–Plass', profile: dummyProfile },
        { raw: 'نص', profile: boldProfile, spaceProfile: boldProfile },
        { raw: 'عريض', profile: boldProfile },
      ],
      dummyProfile,
      measurer
    );

    expect(prepared.spaceWidth).toBeCloseTo(5.36, 2);
    expect(prepared.words[0]!.spaceAfter).toBeUndefined();
    expect(prepared.words[1]!.spaceAfter).toBeCloseTo(6.2, 2);
    expect(prepared.words[2]!.spaceAfter).toBeCloseTo(6.0, 2);
  });
});
