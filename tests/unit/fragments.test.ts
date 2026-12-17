import { describe, expect, it } from 'vitest';
import { distributeInsertions } from '../../src/text/fragments';
import { layoutParagraph } from '../../src/layout/knuth-plass';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';
import {
  mergeFeatureSettings,
  prepareParagraph,
  prepareStyledTokens,
} from '../../src/measure/providers';

function profile(sig: string): StyleProfile {
  return {
    font: `16px ${sig}`,
    fontSize: '16px',
    fontFamily: sig,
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
    styleSignature: sig,
    needsDomSandbox: false,
  };
}

/**
 * Width = 6px per visible char, 5px per tatweel, ZWJ is zero-width; bold adds 1px/char.
 * The space is 4px, 5px in bold.
 */
function makeMeasurer(): TextMeasurer & { calls: Array<[string, string[]]> } {
  const calls: Array<[string, string[]]> = [];
  return {
    calls,
    measureBatch(strings, p) {
      calls.push([p.styleSignature, strings]);
      const map = new Map<string, number>();
      for (const s of strings) {
        if (s === 'ا ا') map.set(s, p.styleSignature.startsWith('bold') ? 15 : 14);
        else if (s === 'اا') map.set(s, 10);
        else {
          const t = (s.match(/ـ/g) ?? []).length;
          const chars = s.replace(/[ـ‍]/g, '').length;
          map.set(s, chars * (p.styleSignature === 'bold' ? 7 : 6) + t * 5);
        }
      }
      return map;
    },
    measureSpaceWidth: () => 4,
  };
}

describe('distributeInsertions', () => {
  it('attaches inserted tatweels to the fragment owning the preceding letter', () => {
    expect(distributeInsertions(['ال', 'كتاب'], 'الكتـاب')).toEqual([
      'ال',
      'كتـاب',
    ]);
    expect(distributeInsertions(['تس', 'تخدم'], 'تسـتخدم')).toEqual([
      'تسـ',
      'تخدم',
    ]);
  });
});

describe('gap styles', () => {
  it('measures the space between two bold words in bold', () => {
    const m = makeMeasurer();
    const regular = profile('regular');
    const bold = profile('bold');
    const prepared = prepareStyledTokens(
      [
        { raw: 'نص', profile: bold, spaceProfile: bold },
        { raw: 'عريض', profile: bold },
        { raw: 'أم', profile: regular },
      ],
      regular,
      m
    );
    expect(prepared.spaceWidth).toBe(4);
    expect(prepared.words[0]!.spaceAfter).toBe(5);
    expect(prepared.words[1]!.spaceAfter).toBeUndefined();
  });
});

describe('multi-fragment words', () => {
  it('measures mixed-style fragments piecewise with ZWJ context', () => {
    const m = makeMeasurer();
    const regular = profile('regular');
    const bold = profile('bold');
    const prepared = prepareStyledTokens(
      [
        {
          raw: 'الكتاب',
          profile: bold,
          fragments: [
            { text: 'ال', profile: bold },
            { text: 'كتاب', profile: regular },
          ],
        },
      ],
      regular,
      m
    );
    // 2 bold chars * 7 + 4 regular chars * 6
    expect(prepared.words[0]!.baseWidth).toBe(38);
    const boldStrings = m.calls.find(([sig]) => sig === 'bold')![1];
    expect(boldStrings).toContain('ال‍');
    const regularStrings = m.calls.find(([sig]) => sig === 'regular')![1];
    expect(regularStrings).toContain('‍كتاب');
  });

  it('adds no ZWJ where the letters do not join across the boundary', () => {
    // قريش before a [36] footnote keeps its final form; و never joins the next letter
    const m = makeMeasurer();
    const regular = profile('regular');
    const bold = profile('bold');
    prepareStyledTokens(
      [
        {
          raw: 'قريش[36]',
          profile: regular,
          fragments: [
            { text: 'قريش', profile: regular },
            { text: '[36]', profile: bold },
          ],
        },
        {
          raw: 'وكتاب',
          profile: bold,
          fragments: [
            { text: 'و', profile: bold },
            { text: 'كتاب', profile: regular },
          ],
        },
      ],
      regular,
      m
    );
    const all = m.calls.flatMap(([, strings]) => strings);
    expect(all).toContain('قريش');
    expect(all).toContain('[36]');
    expect(all).toContain('و');
    expect(all).toContain('كتاب');
    expect(all.some((s) => s.includes('‍'))).toBe(false);
  });

  it('adds atomic fragment widths as fixed advances', () => {
    const m = makeMeasurer();
    const regular = profile('regular');
    const prepared = prepareStyledTokens(
      [
        {
          raw: 'كلمة￼',
          profile: regular,
          fragments: [
            { text: 'كلمة', profile: regular },
            { text: '￼', profile: regular, fixedWidth: 12.5 },
          ],
        },
      ],
      regular,
      m
    );
    expect(prepared.words[0]!.baseWidth).toBe(4 * 6 + 12.5);
  });

  it('keeps NBSP inside a word instead of splitting on it', () => {
    const prepared = prepareParagraph(
      'صفحة 12 من',
      profile('regular'),
      makeMeasurer()
    );
    expect(prepared.words.map((w) => w.raw)).toEqual(['صفحة 12', 'من']);
  });
});

describe('forced breaks', () => {
  it('ends a line at every forced break and never stretches that line', () => {
    const regular = profile('regular');
    const words = 'تستخدم العربية الكشيدة تستخدم العربية الكشيدة'.split(' ');
    const prepared = prepareStyledTokens(
      words.map((raw, i) => ({ raw, profile: regular, forcedBreakAfter: i === 1 })),
      regular,
      makeMeasurer()
    );
    const lines = layoutParagraph(prepared, 400);
    expect(lines[0]!.words.map((w) => w.raw)).toEqual(words.slice(0, 2));
    expect(lines[0]!.isLastLine).toBe(true);
    expect(lines[0]!.selectedOptions.every((o) => o === null)).toBe(true);
    expect(lines.flatMap((l) => l.words.map((w) => w.raw))).toEqual(words);
  });
});

describe('mergeFeatureSettings', () => {
  it('appends the alternate feature to existing settings', () => {
    expect(mergeFeatureSettings('normal', 'cswh')).toBe('"cswh" 1');
    expect(mergeFeatureSettings('"ss01"', 'cswh')).toBe('"ss01", "cswh" 1');
  });
});

