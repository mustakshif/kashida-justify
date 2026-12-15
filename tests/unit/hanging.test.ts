import { describe, expect, it } from 'vitest';
import { layoutParagraph } from '../../src/layout/knuth-plass';
import type { PreparedParagraph, PreparedWord } from '../../src/types';
import { hangableRuns } from '../../src/text/punctuation';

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
    const lines = layoutParagraph(prepared, 212);
    expect(lines[0]!.words.length).toBe(4);
    expect(lines[0]!.hangEnd).toBe(4);
    expect(lines[0]!.stretchedLineWidth).toBeLessThanOrEqual(212 - 0.5);
  });

  it('hangs only as far as the room allows, and not at all when turned off', () => {
    expect(layoutParagraph(prepared, 212, undefined, { start: 0, end: 2 })[0]!.words.length).toBe(3);
    expect(layoutParagraph(prepared, 212, { hangingPunctuation: false })[0]!.words.length).toBe(3);
  });
});
