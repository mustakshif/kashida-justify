import { describe, expect, it } from 'vitest';
import { allocateLineOptions, allocatePlainLineOptions } from '../../src/layout/knuth-plass';
import type { PreparedWord, StretchOption } from '../../src/types';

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
      const fast = allocatePlainLineOptions(words, slack);
      const general = allocateLineOptions(words, slack);
      expect(fast.addedWidth).toBe(general.addedWidth);
      expect(fast.optionPenaltySum).toBe(general.optionPenaltySum);
      expect(fast.selectedOptions).toEqual(general.selectedOptions);
      expect(fast.selectedOptions.every((o, i) => o === general.selectedOptions[i])).toBe(true);
    }
  });
});
