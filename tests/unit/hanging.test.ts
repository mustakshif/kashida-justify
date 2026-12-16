import { describe, expect, it } from 'vitest';
import { layoutParagraph } from '../../src/layout/knuth-plass';
import type { PreparedParagraph, PreparedWord } from '../../src/types';
import { edgeDirection, hangableRuns } from '../../src/text/punctuation';
import { prepareStyledTokens } from '../../src/measure/providers';
import type { StyleProfile, TextMeasurer } from '../../src/measure/measurer';

describe('hangable punctuation', () => {
  it('finds line-edge stops, commas and quotes', () => {
    expect(hangableRuns('مساحتها،')).toEqual({ lead: '', trail: '،' });
    expect(hangableRuns('«الكشيدة')).toEqual({ lead: '«', trail: '' });
  });

  it('hangs only the outermost of two marks at an edge', () => {
    expect(hangableRuns('عمارة.»')).toEqual({ lead: '', trail: '»' });
    expect(hangableRuns('العين»،')).toEqual({ lead: '', trail: '،' });
    expect(hangableRuns('«(الكشيدة')).toEqual({ lead: '«', trail: '' });
    expect(hangableRuns('(2025).')).toEqual({ lead: '(', trail: '.' });
  });

  it('leaves wide marks, punctuation-only tokens and Latin edges alone', () => {
    expect(hangableRuns('لماذا؟')).toEqual({ lead: '', trail: '' });
    expect(hangableRuns('«')).toEqual({ lead: '', trail: '' });
    expect(hangableRuns('...')).toEqual({ lead: '', trail: '' });
    expect(hangableRuns('Inc.')).toEqual({ lead: '', trail: '' });
    expect(hangableRuns('(Google')).toEqual({ lead: '', trail: '' });
  });
});

describe('punctuation against a Latin letter', () => {
  it('hangs when the text beyond it is RTL, so bidi leaves it at the line edge', () => {
    expect(hangableRuns('HarfBuzz،', { rtlAfter: true })).toEqual({ lead: '', trail: '،' });
    expect(hangableRuns('(1.25em).', { rtlAfter: true })).toEqual({ lead: '(', trail: '.' });
    expect(hangableRuns('(Google', { rtlBefore: true })).toEqual({ lead: '(', trail: '' });
  });

  it('stays inside when LTR text lies on both sides of it', () => {
    expect(hangableRuns('HarfBuzz،', { rtlAfter: false })).toEqual({ lead: '', trail: '' });
    expect(hangableRuns('(Google', { rtlBefore: false })).toEqual({ lead: '', trail: '' });
  });

  it('reads digits as RTL and skips punctuation when looking beyond a word', () => {
    expect(edgeDirection('«الكشيدة', false)).toBe('rtl');
    expect(edgeDirection('(2025).', true)).toBe('rtl');
    expect(edgeDirection('«OpenType»', false)).toBe('ltr');
    expect(edgeDirection('...', false)).toBeNull();
  });

  it('takes the context from the neighbouring words, never across a forced break', () => {
    const profile = { font: '16px serif', fontSize: '16px', styleSignature: 'u', needsDomSandbox: false } as StyleProfile;
    const measurer: TextMeasurer = {
      measureBatch: (strings) => new Map(strings.map((t) => [t, t.length * 6])),
      measureSpaceWidth: () => 4,
    };
    const prep = (raws: string[], breakAfter = -1) =>
      prepareStyledTokens(
        raws.map((raw, i) => ({ raw, profile, forcedBreakAfter: i === breakAfter })),
        profile,
        measurer
      ).words.map((w) => w.hangEnd ?? 0);
    expect(prep(['محرك', 'HarfBuzz،', 'ومع'])[1]).toBeGreaterThan(0);
    expect(prep(['محرك', 'HarfBuzz،', 'OpenType'])[1]).toBe(0);
    expect(prep(['محرك', 'HarfBuzz،', 'ومع'], 1)[1]).toBe(0);
  });
});

describe('hanging punctuation in the solver', () => {
  const word = (w: number, hangStart?: number, hangEnd?: number): PreparedWord => ({
    raw: 'كلمة',
    isArabic: true,
    baseWidth: w,
    options: [],
    ...(hangStart ? { hangStart } : {}),
    ...(hangEnd ? { hangEnd } : {}),
  });
  // Four 50px words with 5px spaces: 215px. A 212px measure fits them only when the
  // last one's 4px comma hangs.
  const prepared: PreparedParagraph = {
    words: [word(50), word(50), word(50), word(50, 0, 4), word(50), word(50)],
    spaceWidth: 5,
    styleSignature: 't',
  };

  it('keeps a word on the line when only its punctuation passes the edge', () => {
    // Spaces kept at their natural width: no tightening helps the fourth word fit
    const lines = layoutParagraph(prepared, 212, { minSpaceRatio: 1 });
    expect(lines[0]!.words.length).toBe(4);
    expect(lines[0]!.hangEnd).toBe(4);
    expect(lines[0]!.stretchedLineWidth).toBeLessThanOrEqual(212 - 0.5);
  });

  it('hangs only as far as the room allows, and not at all when turned off', () => {
    const natural = { minSpaceRatio: 1 };
    expect(layoutParagraph(prepared, 212, natural, { start: 0, end: 2 })[0]!.words.length).toBe(3);
    expect(layoutParagraph(prepared, 212, { ...natural, hangingPunctuation: false })[0]!.words.length).toBe(3);
  });
});
