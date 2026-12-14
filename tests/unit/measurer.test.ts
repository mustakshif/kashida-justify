import { describe, expect, it, vi } from 'vitest';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import { prepareParagraph } from '../../src/measure/providers';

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
        else if (s === 'اا') map.set(s, 10);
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
    expect(spaceCall![0].sort()).toEqual([' ', 'ا ا', 'اا'].sort());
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
        else if (s === 'اا') map.set(s, 10);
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
        else if (s === 'اا') map.set(s, 10);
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
});
