import { describe, expect, it } from 'vitest';
import { earlyBreakLines, sameRendering } from '../../src/render/lines';
import type { LineLayout, PreparedWord, StretchOption } from '../../src/types';

const word = (raw: string, baseWidth: number, options: StretchOption[] = []): PreparedWord => ({
  raw,
  isArabic: true,
  baseWidth,
  options,
});

const line = (
  words: PreparedWord[],
  selectedOptions: Array<StretchOption | null>,
  stretchedLineWidth: number,
  isLastLine = false
): LineLayout => ({
  words,
  selectedOptions,
  stretchedLineWidth,
  extraWordSpacing: 0,
  spaceRatio: 1,
  isLastLine,
});

const opt = { text: 'كتـاب', deltaWidth: 4 } as unknown as StretchOption;
const a = word('كتاب', 30, [opt]);
const b = word('قلم', 20);
const c = word('بيت', 25);

describe('sameRendering', () => {
  it('holds for new line objects with the same words, options and hangs', () => {
    const x = [line([a, b], [opt, null], 54), line([c], [null], 25, true)];
    const y = [line([a, b], [opt, null], 54.7), line([c], [null], 25, true)];
    expect(sameRendering(x, y)).toBe(true);
  });

  it('fails when a word moves, an option changes or a hang changes', () => {
    const x = [line([a, b], [opt, null], 54), line([c], [null], 25, true)];
    expect(sameRendering(x, [line([a], [opt], 34), line([b, c], [null, null], 48, true)])).toBe(false);
    expect(sameRendering(x, [line([a, b], [null, null], 50), line([c], [null], 25, true)])).toBe(false);
    expect(
      sameRendering(x, [{ ...line([a, b], [opt, null], 54), hangEnd: 3 }, line([c], [null], 25, true)])
    ).toBe(false);
  });
});

describe('earlyBreakLines', () => {
  it('flags a line only while the next word would still fit at the width', () => {
    const lines = [line([a, b], [opt, null], 54), line([c], [null], 25, true)];
    const none = { start: 0, end: 0 };
    // 54 + space 3 + 25 = 82
    expect(earlyBreakLines(lines, 3, 81, none)).toEqual([true, false]);
    expect(earlyBreakLines(lines, 3, 80, none)).toEqual([false, false]);
  });
});
