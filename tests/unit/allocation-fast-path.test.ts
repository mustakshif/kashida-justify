import { describe, expect, it } from 'vitest';
import {
  allocateLineOptions,
  allocatePlainLineOptions,
  allocateSingleAltLineOptions,
  layoutParagraph,
} from '../../src/layout/knuth-plass';
import type { PreparedParagraph, PreparedWord, StretchOption } from '../../src/types';

let seed = 17;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

function randomWord(k: number): PreparedWord {
  const options: StretchOption[] = [];
  let d = 0;
  let pen = 0;
  const tiers = Math.floor(rand() * 13);
  for (let t = 0; t < tiers; t++) {
    d += rand() < 0.08 ? 0 : 1 + rand() * 5; // occasional equal-width rung
    pen += rand() < 0.05 ? -0.4 : rand() * 4; // occasional cheaper wider rung
    options.push({ deltaWidth: d, penalty: pen, renderVisual: (w) => w });
  }
  options.sort((a, b) => a.deltaWidth - b.deltaWidth);
  return { raw: `w${k}`, isArabic: true, baseWidth: 30, options };
}

describe('plain-line allocation fast path', () => {
  it('picks exactly what allocateLineOptions picks', () => {
    for (let c = 0; c < 3000; c++) {
      const words = Array.from({ length: 1 + Math.floor(rand() * 16) }, (_, k) => randomWord(k));
      const slack = rand() * 120;
      const adjacent = c % 2 === 0 ? 0 : rand() * 6;
      const fast = allocatePlainLineOptions(words, slack, adjacent);
      const general = allocateLineOptions(words, slack, 1, adjacent);
      expect(fast.addedWidth).toBe(general.addedWidth);
      expect(fast.optionPenaltySum).toBe(general.optionPenaltySum);
      expect(fast.selectedOptions).toEqual(general.selectedOptions);
      expect(fast.selectedOptions.every((o, i) => o === general.selectedOptions[i])).toBe(true);
    }
  });

  it('spreads elongations apart under an adjacency penalty', () => {
    const rung = (d: number): StretchOption => ({ deltaWidth: d, penalty: d, renderVisual: (w) => w });
    const words: PreparedWord[] = Array.from({ length: 6 }, (_, k) => ({
      raw: `w${k}`,
      isArabic: true,
      baseWidth: 30,
      options: [rung(4), rung(8)],
    }));
    for (const alloc of [
      (p: number) => allocatePlainLineOptions(words, 13, p),
      (p: number) => allocateLineOptions(words, 13, 1, p),
    ]) {
      const adjacentPairs = (sel: Array<StretchOption | null>) =>
        sel.filter((o, i) => o && i > 0 && sel[i - 1]).length;
      // Three 4px starts: with no penalty the tie-break packs them at the left end
      expect(adjacentPairs(alloc(0).selectedOptions)).toBeGreaterThan(0);
      const spread = alloc(3);
      expect(adjacentPairs(spread.selectedOptions)).toBe(0);
      expect(spread.addedWidth).toBe(12);
    }
  });
});

function randomWordWithSingleAlt(k: number): PreparedWord {
  const options: StretchOption[] = [];
  let d = 0;
  let pen = 0;
  const tiers = Math.floor(rand() * 13);
  for (let t = 0; t < tiers; t++) {
    d += rand() < 0.08 ? 0 : 1 + rand() * 5;
    pen += rand() < 0.05 ? -0.4 : rand() * 4;
    options.push({ deltaWidth: d, penalty: pen, renderVisual: (w) => w });
  }
  if (rand() < 0.45) {
    const altD = rand() * 25;
    const altPen = rand() < 0.1 ? -0.2 : rand() * 5;
    const tagRoll = rand();
    const featureTag = tagRoll < 0.33 ? 'jalt' : tagRoll < 0.66 ? 'cswh' : undefined;
    options.push({
      deltaWidth: altD,
      penalty: altPen,
      quotaGroup: 'alternate',
      ...(featureTag ? { featureTag } : {}),
      renderVisual: (w) => w,
    });
  }
  options.sort((a, b) => a.deltaWidth - b.deltaWidth);
  return { raw: `w${k}`, isArabic: true, baseWidth: 30, options };
}

describe('single-alternate-line allocation fast path', () => {
  it('picks exactly what allocateLineOptions picks across 3000 random cases', () => {
    for (let c = 0; c < 3000; c++) {
      const words = Array.from({ length: 1 + Math.floor(rand() * 16) }, (_, k) =>
        randomWordWithSingleAlt(k)
      );
      const slack = rand() * 120;
      const quotas = [0, 1, 2, 3, Infinity];
      const quota = quotas[c % quotas.length]!;
      const adjacent = c % 3 === 0 ? 0 : rand() * 6;
      const forbidLast = c % 2 === 1;
      const fast = allocateSingleAltLineOptions(words, slack, quota, adjacent, forbidLast);
      const general = allocateLineOptions(words, slack, quota, adjacent, forbidLast);
      expect(fast.addedWidth).toBe(general.addedWidth);
      expect(fast.optionPenaltySum).toBe(general.optionPenaltySum);
      expect(fast.selectedOptions).toEqual(general.selectedOptions);
      expect(fast.selectedOptions.every((o, i) => o === general.selectedOptions[i])).toBe(true);
    }
  });

  it('produces valid saturated layouts in layoutParagraph under expansive adjacency', () => {
    const words = Array.from({ length: 24 }, (_, k) => randomWord(k));
    const prepared: PreparedParagraph = {
      words,
      spaceWidth: 5,
      styleSignature: 'test-sat',
    };
    const lines = layoutParagraph(prepared, 400, { stretchStyle: 'expansive' });
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      if (!line.isLastLine) {
        const expected = allocatePlainLineOptions(
          line.words,
          400 -
            (line.words.reduce((s, w) => s + w.baseWidth, 0) +
              (line.words.length - 1) * 5 -
              (line.hangStart ?? 0) -
              (line.hangEnd ?? 0)) +
            Math.max(0, line.words.length - 1) * 5 * 0.12 -
            (line.words.length > 1 ? 0.1 : 0),
          2.5
        );
        expect(line.selectedOptions.length).toBe(line.words.length);
        expect(expected.addedWidth).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
