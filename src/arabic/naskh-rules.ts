import {
  ALEF_SET,
  ARABIC_LETTER_RE,
  extractCursiveRuns,
  hasArabicLetter,
  parseClusters,
} from './joining';

export interface KashidaSlot {
  insertAt: number;
  priority: number;
  tier: 1 | 2 | 3;
}

const SEEN_SET = new Set(['س', 'ش']);
const SAD_SET = new Set(['ص', 'ض', 'ط', 'ظ']);
const HIGH_FINAL = new Set('ةهتثبيىكفقشسصضطظعغحخج'.split(''));
const TOP_FINAL = new Set('ةهتثبيىكفق'.split(''));

/**
 * Scans an Arabic word for the highest-priority Naskh Kashida insertion slot.
 * Enforces orthographic constraints:
 * - Never stretches 2-letter particles (`في`, `من`, `بل`, `عن`, `لا`).
 * - Never splits mandatory Lam-Alef (`لا`).
 * - Never stretches immediately after the leading definite article `ال`.
 * - Never inserts after right-joining or final letters.
 * - Supports 3+-letter cursive runs as primary candidates, and 2-letter cursive runs
 *   in >=4-letter words (e.g. `جديد`, `تاريخ`, `قانون`, `توازن`) as secondary/fallback candidates.
 */
export function findBestKashidaSlot(word: string): KashidaSlot | null {
  if (!hasArabicLetter(word)) {
    return null;
  }

  const clusters = parseClusters(word);
  const arabicClusters = clusters.filter((c) => ARABIC_LETTER_RE.test(c.base));
  const totalArabicLetters = arabicClusters.length;

  // Never stretch 1- or 2-letter words/particles (في، من، بل، كل، عن)
  if (totalArabicLetters < 3) {
    return null;
  }

  const runs = extractCursiveRuns(clusters);
  if (runs.length === 0) {
    return null;
  }

  // Detect leading definite article `ال` on the first two Arabic letter clusters
  // (ignoring leading punctuation such as `«` or `(`).
  const leadingLamCluster =
    totalArabicLetters >= 3 &&
    ALEF_SET.has(arabicClusters[0]!.base) &&
    arabicClusters[1]!.base === 'ل'
      ? arabicClusters[1]!
      : null;

  const lastArabicCluster = arabicClusters[totalArabicLetters - 1]!;
  let best: KashidaSlot | null = null;

  for (const run of runs) {
    if (run.length < 2) {
      continue;
    }

    if (run.length >= 3) {
      for (let j = 0; j < run.length - 1; j++) {
        const left = run[j]!;
        const right = run[j + 1]!;

        // Hard forbid 1: never split mandatory Lam-Alef ligature (لا)
        if (left.base === 'ل' && ALEF_SET.has(right.base)) {
          continue;
        }

        // Hard forbid 2: never stretch immediately after leading definite article ال
        if (leadingLamCluster !== null && left === leadingLamCluster) {
          continue;
        }

        let priority = 0;
        const isBeforeFinal = j === run.length - 2;

        if (SEEN_SET.has(left.base)) {
          priority = 9;
        } else if (isBeforeFinal && TOP_FINAL.has(right.base)) {
          priority = 9;
        } else if (SAD_SET.has(left.base)) {
          priority = 7;
        } else if (isBeforeFinal) {
          priority = 7;
        } else if (run.length >= 4) {
          priority = 5;
        }

        if (priority > 0) {
          if (
            best === null ||
            priority > best.priority ||
            (priority === best.priority && left.end > best.insertAt)
          ) {
            best = {
              insertAt: left.end,
              priority,
              tier: priority >= 9 ? 1 : priority >= 7 ? 2 : 3,
            };
          }
        }
      }
    } else {
      // run.length === 2: allow only in >=4-letter words (e.g. جديد، تاريخ، قانون، توازن),
      // or in 3-letter words starting with Seen/Sheen/Sad/Dad/Tah/Zah (e.g. شرط، سرع).
      const left = run[0]!;
      const right = run[1]!;

      if (left.base === 'ل' && ALEF_SET.has(right.base)) {
        continue;
      }
      if (leadingLamCluster !== null && left === leadingLamCluster) {
        continue;
      }

      const isSeenOrSad = SEEN_SET.has(left.base) || SAD_SET.has(left.base);
      if (totalArabicLetters < 4 && !isSeenOrSad) {
        continue;
      }
      // In Naskh, avoid elongating a short 2-letter join directly into Raa/Zay (ر/ز)
      // unless preceded by Seen/Sheen/Sad/Dad/Tah/Zah (e.g. شـروط is fine, قـرآن is avoided).
      if ((right.base === 'ر' || right.base === 'ز') && !isSeenOrSad) {
        continue;
      }

      let priority = 4;
      if (SEEN_SET.has(left.base)) {
        priority = 6;
      } else if (right === lastArabicCluster && HIGH_FINAL.has(right.base)) {
        priority = 6;
      }

      if (
        best === null ||
        priority > best.priority ||
        (priority === best.priority && left.end > best.insertAt)
      ) {
        best = {
          insertAt: left.end,
          priority,
          tier: priority >= 6 ? 2 : 3,
        };
      }
    }
  }

  return best;
}

/**
 * Inserts `count` U+0640 Tatweel characters at `insertAt`.
 */
export function injectTatweels(
  word: string,
  insertAt: number,
  count: number
): string {
  if (count <= 0) {
    return word;
  }
  return word.slice(0, insertAt) + '\u0640'.repeat(count) + word.slice(insertAt);
}
