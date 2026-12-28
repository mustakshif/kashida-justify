import {
  ALEF_SET,
  ARABIC_LETTER_RE,
  extractCursiveRuns,
  hasArabicLetter,
  parseClusters,
  type LetterCluster,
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

const CONJ_PROCLITICS = new Set(['و', 'ف']);
const PREP_PROCLITICS = new Set(['ب', 'ك', 'ل']);

/**
 * Returns the leading clusters that form an optional proclitic chain plus the definite
 * article: (و|ف)? (ب|ك|ل)? ال, or the contracted (و|ف)? لل. Empty if there is none.
 * Requires at least one letter after the article, so short words like `بال` are untouched.
 */
function findArticlePrefix(arabic: LetterCluster[]): LetterCluster[] {
  let idx = 0;
  if (idx < arabic.length && CONJ_PROCLITICS.has(arabic[idx]!.base)) idx++;
  let prep: string | null = null;
  if (idx < arabic.length && PREP_PROCLITICS.has(arabic[idx]!.base)) {
    prep = arabic[idx]!.base;
    idx++;
  }

  const candidates: number[] = [];
  // Full article ال after the proclitics (also covers the bare ال with idx === 0)
  if (
    ALEF_SET.has(arabic[idx]?.base ?? '') &&
    arabic[idx + 1]?.base === 'ل'
  ) {
    candidates.push(idx + 1);
  }
  // Contracted لل: preposition ل followed directly by the article's ل
  if (prep === 'ل' && arabic[idx]?.base === 'ل') {
    candidates.push(idx);
  }
  for (const lamIdx of candidates) {
    if (lamIdx + 1 < arabic.length) {
      return arabic.slice(0, lamIdx + 1);
    }
  }
  return [];
}

/**
 * True if the word is or ends in the name of Allah (الله، والله، تالله، عبدالله). Many fonts draw
 * its Lam-Lam-Heh as one ligature, which a Tatweel before the Heh would break apart.
 */
function endsInAllah(arabic: LetterCluster[]): boolean {
  const [alef, lam1, lam2, heh] = arabic.slice(-4);
  return (
    ALEF_SET.has(alef?.base ?? '') &&
    lam1?.base === 'ل' &&
    lam2?.base === 'ل' &&
    heh?.base === 'ه'
  );
}

/**
 * Scans an Arabic word for the highest-priority Naskh Kashida insertion slot.
 * Enforces orthographic constraints:
 * - Never splits mandatory Lam-Alef (`لا`).
 * - Never opens the Lam-Heh of the name of Allah (`الله`).
 * - Never stretches inside or right after a leading article, with or without proclitics
 *   (`ال`, `بال`, `وال`, `فبال`, `لل`).
 * - Never inserts after right-joining or final letters.
 * - Supports 3+-letter cursive runs as primary candidates, and 2-letter cursive runs
 *   in >=4-letter words (e.g. `جديد`, `تاريخ`, `قانون`, `توازن`) as secondary/fallback candidates.
 * - Short words (`شح`, `في`, `عن`, `كان`) stretch too, as they do in book setting, but only
 *   as the last resort (tier 3) unless they open with Seen/Sheen/Sad/Dad/Tah/Zah (tier 2):
 *   in a narrow line they are often all there is between the spaces.
 */
export function findBestKashidaSlot(word: string): KashidaSlot | null {
  if (!hasArabicLetter(word)) {
    return null;
  }

  const clusters = parseClusters(word);
  const arabicClusters = clusters.filter((c) => ARABIC_LETTER_RE.test(c.base));
  const totalArabicLetters = arabicClusters.length;

  if (totalArabicLetters < 2) {
    return null;
  }

  const runs = extractCursiveRuns(clusters);
  if (runs.length === 0) {
    return null;
  }

  // Clusters belonging to a leading (proclitic +) definite article, e.g. ال، بال، وال، فبال، لل.
  // No Kashida may follow any of them (ignoring leading punctuation such as `«` or `(`).
  const articlePrefix = new Set(findArticlePrefix(arabicClusters));

  const lastArabicCluster = arabicClusters[totalArabicLetters - 1]!;
  const isAllah = endsInAllah(arabicClusters);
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

        // Hard forbid 2: never stretch inside or right after a leading article (بال، وال، لل…)
        if (articlePrefix.has(left)) {
          continue;
        }

        // Hard forbid 3: never open the Lam-Heh of the name of Allah (الله)
        if (isAllah && right === lastArabicCluster) {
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
      // run.length === 2: a secondary slot in >=4-letter words (e.g. جديد، تاريخ، قانون، توازن);
      // in shorter words (في، عن، كان) the last resort, unless the word opens with
      // Seen/Sheen/Sad/Dad/Tah/Zah (شح، شرط، سرع).
      const left = run[0]!;
      const right = run[1]!;

      if (left.base === 'ل' && ALEF_SET.has(right.base)) {
        continue;
      }
      if (articlePrefix.has(left)) {
        continue;
      }

      const isSeenOrSad = SEEN_SET.has(left.base) || SAD_SET.has(left.base);
      const shortWord = totalArabicLetters < 4;
      // In Naskh, avoid elongating a short 2-letter join directly into Raa/Zay (ر/ز)
      // unless preceded by Seen/Sheen/Sad/Dad/Tah/Zah (e.g. شـروط is fine, قـرآن is avoided).
      if ((right.base === 'ر' || right.base === 'ز') && !isSeenOrSad) {
        continue;
      }

      let priority = 4;
      if (SEEN_SET.has(left.base)) {
        priority = 6;
      } else if (shortWord) {
        priority = isSeenOrSad ? 6 : 3;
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
