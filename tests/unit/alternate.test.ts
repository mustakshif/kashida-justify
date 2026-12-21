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
const alternate = (deltaWidth: number, penalty: number, featureTag?: string): StretchOption => ({
  deltaWidth,
  penalty,
  quotaGroup: 'alternate',
  ...(featureTag ? { featureTag } : {}),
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

  it('allows up to 2 alternates per line by default in allocateLineOptions', () => {
    const words = Array.from({ length: 4 }, (_, i) => word(`w${i}`, [alternate(10, 1.8, 'jalt')]));
    const { selectedOptions, addedWidth, optionPenaltySum } = allocateLineOptions(words, 45);
    // Line end (3) first; 2nd skips adjacent (2) and picks (1)
    expect(alternateWords(selectedOptions)).toEqual([1, 3]);
    expect(addedWidth).toBe(20);
    // 2 * 1.8 + 0.8 = 4.4
    expect(optionPenaltySum).toBeCloseTo(4.4, 10);
  });

  it('defaults maxAlternatesPerLine to 2 in compact and 3 in expansive', () => {
    // 4 words on line 1 (with wide slack), 1 short word forced onto line 2 by forcedBreakAfter
    const words: PreparedWord[] = [
      word('w0', [alternate(10, 1.8, 'jalt')]),
      word('w1', [alternate(10, 1.8, 'jalt')]),
      word('w2', [alternate(10, 1.8, 'jalt')]),
      { ...word('w3', [alternate(10, 1.8, 'jalt')]), forcedBreakAfter: false },
      { ...word('end', []), baseWidth: 160 },
    ];
    const prepared = { words, spaceWidth: 5, styleSignature: 'mode-defaults' };
    const compact = layoutParagraph(prepared, 230, { stretchStyle: 'compact' });
    const expansive = layoutParagraph(prepared, 230, { stretchStyle: 'expansive' });
    expect(alternateWords(compact[0]!.selectedOptions)).toHaveLength(2);
    expect(alternateWords(expansive[0]!.selectedOptions)).toHaveLength(3);
  });

  it('escalates jalt gently and decorative alternates more steeply against Tatweel', () => {
    // Non-adjacent words isolate repeat escalation from ALT_ADJACENT_PENALTY.
    // 2nd jalt costs 1.8 + 0.8 = 2.6 < Tatweel 3.0 -> picks two jalt alternates
    const jaltWords = [
      word('a', [tatweel(10, 3.0), alternate(10, 1.8, 'jalt')]),
      word('mid', []),
      word('b', [tatweel(10, 3.0), alternate(10, 1.8, 'jalt')]),
    ];
    const jaltRes = allocateLineOptions(jaltWords, 25);
    expect(alternateWords(jaltRes.selectedOptions)).toEqual([0, 2]);

    // 3rd jalt costs 1.8 + 2.4 = 4.2 > Tatweel 3.5 -> picks two jalt alternates and one Tatweel
    const threeJaltWords = [
      word('a', [tatweel(10, 3.5), alternate(10, 1.8, 'jalt')]),
      word('m1', []),
      word('b', [tatweel(10, 3.5), alternate(10, 1.8, 'jalt')]),
      word('m2', []),
      word('c', [tatweel(10, 3.5), alternate(10, 1.8, 'jalt')]),
    ];
    const threeJaltRes = allocateLineOptions(threeJaltWords, 35);
    expect(alternateWords(threeJaltRes.selectedOptions)).toEqual([2, 4]);
    expect(threeJaltRes.selectedOptions[0]?.deltaWidth).toBe(10);
    expect(threeJaltRes.selectedOptions[0]?.quotaGroup).toBeUndefined();

    // 2nd cswh costs 1.8 + 2.2 = 4.0 > Tatweel 3.0 -> picks one cswh (line end) and one Tatweel
    const decoWords = [
      word('a', [tatweel(10, 3.0), alternate(10, 1.8, 'cswh')]),
      word('mid', []),
      word('b', [tatweel(10, 3.0), alternate(10, 1.8, 'cswh')]),
    ];
    const decoRes = allocateLineOptions(decoWords, 25);
    expect(alternateWords(decoRes.selectedOptions)).toEqual([2]);
    expect(decoRes.selectedOptions[0]?.deltaWidth).toBe(10);
    expect(decoRes.selectedOptions[0]?.quotaGroup).toBeUndefined();
  });

  it('computes order-independent repeat surcharge for mixed jalt/cswh and updates on trade-up', () => {
    // Two jalt (0.8) + two cswh (2.2) + three adjacent alt pairs (3 * 2.0) = 9.0 surcharge
    const orderA = [
      word('a', [alternate(10, 1.8, 'jalt')]),
      word('b', [alternate(10, 1.8, 'cswh')]),
      word('c', [alternate(10, 1.8, 'jalt')]),
      word('d', [alternate(10, 1.8, 'cswh')]),
    ];
    const orderB = [orderA[1]!, orderA[3]!, orderA[0]!, orderA[2]!];
    const resA = allocateLineOptions(orderA, 50, Infinity);
    const resB = allocateLineOptions(orderB, 50, Infinity);
    expect(resA.optionPenaltySum).toBeCloseTo(4 * 1.8 + 0.8 + 2.2 + 3 * 2.0, 10);
    expect(resB.optionPenaltySum).toBeCloseTo(resA.optionPenaltySum, 10);

    // Word a trades its cswh (delta 5, pen 0.5) for a wider Tatweel (delta 9, pen 0.6),
    // releasing both repeat and adjacent surcharges so word b's cswh is charged at base 1.8
    const tradeWords = [
      word('a', [alternate(5, 0.5, 'cswh'), tatweel(9, 0.6)]),
      word('b', [alternate(6, 1.8, 'cswh')]),
      word('c', []),
    ];
    const tradeRes = allocateLineOptions(tradeWords, 100);
    expect(tradeRes.selectedOptions[0]?.quotaGroup).toBeUndefined();
    expect(tradeRes.selectedOptions[0]?.deltaWidth).toBe(9);
    expect(alternateWords(tradeRes.selectedOptions)).toEqual([1]);
    expect(tradeRes.optionPenaltySum).toBeCloseTo(0.6 + 1.8, 10);
  });

  it('spaces alternates apart in compact mode instead of packing them at the line end', () => {
    const words = Array.from({ length: 4 }, (_, i) => word(`w${i}`, [alternate(10, 1.8, 'jalt')]));
    const { selectedOptions } = allocateLineOptions(words, 25, Infinity, 0);
    // Line end (3) goes first at half price; next pick skips adjacent (2) and chooses (1)
    expect(alternateWords(selectedOptions)).toEqual([1, 3]);
  });

  it('avoids piling 3+ alternates on a single line in compact mode when splitting is available', () => {
    const words: PreparedWord[] = Array.from({ length: 8 }, (_, i) => ({
      raw: `w${i}`,
      isArabic: true,
      baseWidth: 40,
      options: [alternate(12, 1.8, 'jalt')],
    }));
    // 2-line width where 4+4 fits cleanly without forcing 5+3
    const prepared = { words, spaceWidth: 5, styleSignature: 'anti-cluster' };
    const lines = layoutParagraph(prepared, 235, { stretchStyle: 'compact' });
    expect(lines.length).toBe(2);
    for (const line of lines) {
      expect(alternateWords(line.selectedOptions).length).toBeLessThanOrEqual(2);
    }
  });

  it('only reserves the final quota slot for the last word when maxAlternatesPerLine > 1', () => {
    const words = [
      word('a', [alternate(10, 0.5, 'jalt')]), // cheap interior word
      word('b', [alternate(10, 1.5, 'jalt')]), // interior word
      word('c', [alternate(10, 1.8, 'jalt')]), // last word
    ];
    // With quota 2 and slack for 2 alternates: slot 1 goes to cheap 'a', slot 2 is reserved for last 'c'
    const { selectedOptions } = allocateLineOptions(words, 22, 2);
    expect(alternateWords(selectedOptions)).toEqual([0, 2]);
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
      for (const m of [1, undefined] as const) {
        const lines = layoutParagraph(prepared, 230, {
          stretchStyle,
          ...(m !== undefined ? { maxAlternatesPerLine: m } : {}),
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

        for (let k = 1; k < usedEndAlt.length; k++) {
          expect(usedEndAlt[k - 1] && usedEndAlt[k]).toBe(false);
        }
        for (const l of justified) {
          const gaps = Math.max(0, l.words.length - 1);
          expect(l.stretchedLineWidth + gaps * Math.min(0, l.extraWordSpacing)).toBeLessThanOrEqual(
            230 - 0.5 + 1e-6
          );
        }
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
