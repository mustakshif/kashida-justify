import { describe, expect, it } from 'vitest';
import { allocateLineOptions, layoutParagraph } from '../../src/layout/knuth-plass';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import {
  normalizeAlternateFeatures,
  isFeatureDisabled,
  prepareStyledTokens,
} from '../../src/measure/providers';
import type { PreparedWord, StretchOption } from '../../src/types';

const tatweel = (deltaWidth: number, penalty: number): StretchOption => ({
  deltaWidth,
  penalty,
  renderVisual: (w) => w,
});
const alternate = (deltaWidth: number, penalty: number): StretchOption => ({
  deltaWidth,
  penalty,
  quotaGroup: 'alternate',
  renderVisual: (w) => w,
});
const word = (raw: string, options: StretchOption[]): PreparedWord => ({
  raw,
  isArabic: true,
  baseWidth: 40,
  options: [...options].sort((a, b) => a.deltaWidth - b.deltaWidth),
});
const alternateWords = (sel: Array<StretchOption | null>) =>
  sel.flatMap((o, i) => (o?.quotaGroup === 'alternate' ? [i] : []));

describe('feature alternate allocation', () => {
  it('reserves the quota for the last word while its alternate option still fits', () => {
    const words = [
      word('a', [alternate(10, 0.3)]), // cheap, but not at the line end
      word('b', [tatweel(3, 1), alternate(10, 1.8)]), // last word
    ];
    const { selectedOptions } = allocateLineOptions(words, 12, 1);
    expect(alternateWords(selectedOptions)).toEqual([1]);
  });

  it('lets other words use the quota once the last word cannot take it', () => {
    const words = [
      word('a', [alternate(10, 1.8)]),
      word('b', [alternate(30, 1.8)]), // last word: too wide for this slack
    ];
    const { selectedOptions } = allocateLineOptions(words, 12, 1);
    expect(alternateWords(selectedOptions)).toEqual([0]);
  });

  it('frees the quota when a word trades its alternate for a wider Tatweel', () => {
    const words = [
      word('a', [alternate(5, 0.5), tatweel(9, 0.6)]),
      word('b', [alternate(6, 1.8)]),
      word('c', []), // last word has no alternate option
    ];
    const { selectedOptions } = allocateLineOptions(words, 100, 1);
    expect(selectedOptions[0]?.quotaGroup).toBeUndefined();
    expect(selectedOptions[0]?.deltaWidth).toBe(9);
    expect(alternateWords(selectedOptions)).toEqual([1]);
  });

  it('does not let a blocked alternate rung trap wider Tatweel options', () => {
    const words = [
      word('a', [alternate(5, 1.8), tatweel(9, 2.0)]),
      word('b', [alternate(6, 1.8)]), // last word takes the only alternate slot
    ];
    const { selectedOptions } = allocateLineOptions(words, 100, 1);
    expect(alternateWords(selectedOptions)).toEqual([1]);
    expect(selectedOptions[0]?.deltaWidth).toBe(9);
  });

  it('never exceeds maxAlternatesPerLine and keeps the soft-wrap margin', () => {
    const words = Array.from({ length: 6 }, (_, i) =>
      word(`w${i}`, [tatweel(4, 1), alternate(8, 1.8), tatweel(8.5, 3)])
    );
    for (const quota of [1, 2]) {
      const { selectedOptions, addedWidth } = allocateLineOptions(words, 40, quota);
      expect(alternateWords(selectedOptions).length).toBeLessThanOrEqual(quota);
      expect(addedWidth).toBeLessThanOrEqual(40 - 0.5);
    }
  });

  it('skips the last word and prefers interior words near the middle when forbidLastAlternate is set', () => {
    const words = [
      word('w0', [alternate(8, 1.8)]),
      word('w1', [alternate(8, 1.8)]),
      word('w2', [alternate(8, 1.8)]),
      word('w3', [alternate(8, 1.8)]),
      word('w4', [alternate(8, 1.8)]),
    ];
    // Interior words are 0..3; midpoint is 1.5, so w1 and w2 are closest to middle, and tie-break picks w2
    const { selectedOptions } = allocateLineOptions(words, 10, 1, 0, true);
    expect(alternateWords(selectedOptions)).toEqual([2]);
    expect(selectedOptions[4]?.quotaGroup).not.toBe('alternate');
  });
});

describe('line-end alternate staggering across consecutive lines', () => {
  it('never places alternates at the end of two consecutive justified lines when alternatives exist', () => {
    const words: PreparedWord[] = Array.from({ length: 28 }, (_, i) =>
      word(`w${i}`, [
        tatweel(4, 1.0),
        tatweel(8, 3.0),
        tatweel(12, 6.0),
        alternate(10, 1.8),
      ])
    );
    const prepared = { words, spaceWidth: 5, styleSignature: 'stagger' };

    for (const stretchStyle of ['compact', 'expansive'] as const) {
      const lines = layoutParagraph(prepared, 230, {
        stretchStyle,
        maxAlternatesPerLine: 1,
      });
      const justified = lines.filter((l) => !l.isLastLine);
      expect(justified.length).toBeGreaterThanOrEqual(4);

      const usedEndAlt = justified.map(
        (l) => l.selectedOptions[l.selectedOptions.length - 1]?.quotaGroup === 'alternate'
      );
      const anyAltUsed = justified.some((l) =>
        l.selectedOptions.some((o) => o?.quotaGroup === 'alternate')
      );
      expect(anyAltUsed).toBe(true);

      for (let m = 1; m < usedEndAlt.length; m++) {
        expect(usedEndAlt[m - 1] && usedEndAlt[m]).toBe(false);
      }
      for (const l of justified) {
        const gaps = Math.max(0, l.words.length - 1);
        expect(l.stretchedLineWidth + gaps * Math.min(0, l.extraWordSpacing)).toBeLessThanOrEqual(
          230 - 0.5 + 1e-6
        );
      }
    }
  });

  it('still prefers the line-end alternate on a single justified line', () => {
    const words: PreparedWord[] = Array.from({ length: 7 }, (_, i) =>
      word(`w${i}`, [tatweel(4, 1.0), alternate(10, 1.8)])
    );
    const prepared = { words, spaceWidth: 5, styleSignature: 'single-line' };
    const lines = layoutParagraph(prepared, 240, {
      stretchStyle: 'compact',
      maxAlternatesPerLine: 1,
    });
    expect(lines.length).toBe(2);
    const first = lines[0]!;
    expect(first.selectedOptions[first.selectedOptions.length - 1]?.quotaGroup).toBe('alternate');
  });

  it('falls back to consecutive line-end alternates when refusing them would leave severe slack', () => {
    // Only every 4th word has an alternate (and no tatweels at all), landing at each line end
    const words: PreparedWord[] = Array.from({ length: 14 }, (_, i) =>
      word(`w${i}`, i % 4 === 3 ? [alternate(28, 1.8)] : [])
    );
    const prepared = { words, spaceWidth: 5, styleSignature: 'degenerate' };
    const lines = layoutParagraph(prepared, 205, {
      stretchStyle: 'compact',
      maxAlternatesPerLine: 1,
    });
    const justified = lines.filter((l) => !l.isLastLine);
    expect(justified.length).toBeGreaterThanOrEqual(2);
    const endAltCount = justified.filter(
      (l) => l.selectedOptions[l.selectedOptions.length - 1]?.quotaGroup === 'alternate'
    ).length;
    expect(endAltCount).toBeGreaterThanOrEqual(2);
  });
});

describe('feature alternate priority list', () => {
  const profile: StyleProfile = {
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

  // Base width 50 for every word. Per tag, the variant width depends on the word:
  //   بين  — jalt +6 (wins: first in priority), swsh +9
  //   كتاب — jalt +1 (below the 1.5px gate), swsh +8 (wins)
  //   يمشي — jalt -3 (back-hooking swash: narrower), swsh +0.5 -> no option at all
  //   مكتب — jalt +5 from a medial Kaf alternate: no word-final restriction any more
  const variant: Record<string, Record<string, number>> = {
    بين: { jalt: 56, swsh: 59 },
    كتاب: { jalt: 51, swsh: 58 },
    يمشي: { jalt: 47, swsh: 50.5 },
    مكتب: { jalt: 55 },
    قلم: { jalt: 54 },
  };
  const measurer: TextMeasurer = {
    measureBatch(strings, p) {
      const tag = /"(\w{4})" 1$/.exec(p.fontFeatureSettings)?.[1];
      return new Map(
        strings.map((s) => [s, tag ? (variant[s]?.[tag] ?? 50) : s.includes('ـ') ? 0 : 50])
      );
    },
    measureSpaceWidth: () => 4,
  };

  const prepare = (alternateFeatures: string | string[], p: StyleProfile = profile) =>
    prepareStyledTokens(
      Object.keys(variant).map((raw) => ({ raw, profile: p })),
      profile,
      measurer,
      { alternateFeatures, maxTatweelsPerWord: 0 }
    );
  const pickAll = (words: { options: StretchOption[] }[]) =>
    words.map((w) => w.options.map((o) => `${o.featureTag}:${o.deltaWidth}`));

  it('takes the first tag that widens each word by more than 1.5px', () => {
    const words = prepare(['jalt', 'cswh', 'swsh']).words;
    const pick = (i: number) =>
      words[i]!.options.map((o) => `${o.featureTag}:${o.deltaWidth}`);
    expect(pick(0)).toEqual(['jalt:6']);
    expect(pick(1)).toEqual(['swsh:8']);
    expect(pick(2)).toEqual([]);
    expect(pick(3)).toEqual(['jalt:5']);
    expect(pick(4)).toEqual(['jalt:4']);
  });

  it('never tries a tag the author explicitly turned off', () => {
    const off: StyleProfile = {
      ...profile,
      fontFeatureSettings: '"jalt" 0',
      styleSignature: 'jalt-off',
      needsDomSandbox: true,
    };
    expect(pickAll(prepare(['jalt', 'swsh'], off).words)).toEqual([
      ['swsh:9'],
      ['swsh:8'],
      [],
      [],
      [],
    ]);
  });

  it('accepts a single tag and normalizes lists', () => {
    expect(prepare('swsh').words.map((w) => w.options.length)).toEqual([1, 1, 0, 0, 0]);
    expect(normalizeAlternateFeatures([' jalt', 'jalt', '', 'swsh'])).toEqual(['jalt', 'swsh']);
    expect(normalizeAlternateFeatures(undefined)).toEqual([]);
    expect(isFeatureDisabled('"jalt" 0, "ss01"', 'jalt')).toBe(true);
    expect(isFeatureDisabled('"jalt" off', 'jalt')).toBe(true);
    expect(isFeatureDisabled('"jalt" 1, "swsh" 0', 'jalt')).toBe(false);
    expect(isFeatureDisabled('"jalt" 0.5', 'jalt')).toBe(false);
  });
});
