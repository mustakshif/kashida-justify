export interface LetterCluster {
  base: string;
  start: number;
  end: number;
}

export const DUAL_JOIN = new Set(
  'بتثجحخسشصضطظعغفقكلمنهيئپچکگیٹںھہ'.split('')
);

export const RIGHT_JOIN = new Set('اأإآٱدذرزوؤةىژڈڑۀۂۃےۓ'.split(''));

export const ALEF_SET = new Set('اأإآٱ'.split(''));

export const ARABIC_LETTER_RE =
  /[\u0621-\u064A\u0671\u0679\u067E\u0686\u0688\u0691\u0698\u06A9\u06AF\u06BA\u06BE\u06C0-\u06C3\u06CC\u06D2\u06D3]/;

export const COMBINING_MARK_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED]/;

/**
 * Splits a word into letter clusters, grouping combining diacritics onto their
 * preceding base character so `end` always falls after all attached marks.
 */
export function parseClusters(word: string): LetterCluster[] {
  const clusters: LetterCluster[] = [];
  let i = 0;
  while (i < word.length) {
    const base = word[i]!;
    let end = i + 1;
    while (end < word.length && COMBINING_MARK_RE.test(word[end]!)) {
      end++;
    }
    clusters.push({ base, start: i, end });
    i = end;
  }
  return clusters;
}

/**
 * Returns true if the token contains at least one Arabic-script letter.
 */
export function hasArabicLetter(word: string): boolean {
  return ARABIC_LETTER_RE.test(word);
}

/**
 * Extracts connected cursive runs from a word's letter clusters.
 * A run starts with one or more DUAL_JOIN letters and may terminate with one RIGHT_JOIN letter.
 */
export function extractCursiveRuns(
  clusters: LetterCluster[]
): LetterCluster[][] {
  const runs: LetterCluster[][] = [];
  let idx = 0;

  while (idx < clusters.length) {
    const current = clusters[idx]!;
    if (!DUAL_JOIN.has(current.base)) {
      idx++;
      continue;
    }

    const run: LetterCluster[] = [current];
    idx++;

    while (idx < clusters.length) {
      const next = clusters[idx]!;
      if (DUAL_JOIN.has(next.base)) {
        run.push(next);
        idx++;
      } else if (RIGHT_JOIN.has(next.base)) {
        run.push(next);
        idx++;
        break;
      } else {
        break;
      }
    }

    runs.push(run);
  }

  return runs;
}
