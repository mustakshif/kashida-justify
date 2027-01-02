import {
  ALEF_SET,
  ARABIC_LETTER_RE,
  DUAL_JOIN,
  RIGHT_JOIN,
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

const TATWEEL = 'ـ';
const ZWNJ = '‌';
const SEEN_SET = new Set(['س', 'ش']);
const SAD_SET = new Set(['ص', 'ض', 'ط', 'ظ']);
const TOOTH_SET = new Set(['ب', 'ت', 'ث', 'ن', 'ي', 'پ', 'ٹ', 'ی']);
const REH_SET = new Set(['ر', 'ز', 'ژ', 'ڑ']);
const FINAL_YAA_SET = new Set(['ي', 'ى', 'ی', 'ے']);
const HIGH_FINAL = new Set('ةهتثبيىكفقشسصضطظعغحخجپچکگیٹںھہۀۂۃےۓ'.split(''));
const TOP_FINAL = new Set('ةهتثبيىكفقپکگیٹہھۀۂۃےۓ'.split(''));
const PERSIAN_ZWNJ_PREFIXES = new Set(['می', 'نمی']);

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
 * Scans an Arabic word for eligible Naskh Kashida insertion slots, ordered by descending
 * priority (breaking ties toward the end of the word).
 * Enforces orthographic constraints:
 * - Never splits mandatory Lam-Alef (`لا`).
 * - Never opens the Lam-Heh of the name of Allah (`الله`).
 * - Never stretches inside or right after a leading article, with or without proclitics
 *   (`ال`, `بال`, `وال`, `فبال`, `لل`).
 * - Never inserts after right-joining or final letters.
 * - Supports 3+-letter cursive runs as primary candidates, and 2-letter cursive runs
 *   in >=4-letter words (e.g. `جديد`, `تاريخ`, `قانون`, `توازن`) as secondary/fallback candidates.
 * - Plain 2-letter words (`في`, `عن`, `بل`, `كل`, `من`) are skipped for flat U+0640 Tatweel
 *   and left to OpenType swashes unless they open with Seen/Sheen/Sad/Dad/Tah/Zah (`شح`, tier 2).
 * - Short <=3-letter words ending in `ي`/`ى` (`ففي`, `على`, `حتى`) and 3-letter 2-letter-run
 *   words (`كان`) are demoted to tier 3 last resort so longer words stretch first.
 */
export function findKashidaSlots(word: string, limit = 2): KashidaSlot[] {
  if (limit <= 0 || !hasArabicLetter(word)) {
    return [];
  }

  const clusters = parseClusters(word);

  // Priority 1: if the author already placed a U+0640 Tatweel between two joined letters
  // (e.g. كــتاب، الكتــابة), extend that exact stroke rather than opening a second one.
  if (word.includes(TATWEEL)) {
    const authorSlots: KashidaSlot[] = [];
    for (let i = 0; i < clusters.length; i++) {
      if (clusters[i]!.base !== TATWEEL) continue;
      let endIdx = i;
      while (endIdx + 1 < clusters.length && clusters[endIdx + 1]!.base === TATWEEL) {
        endIdx++;
      }
      const prev = clusters[i - 1];
      const next = clusters[endIdx + 1];
      if (
        prev &&
        next &&
        DUAL_JOIN.has(prev.base) &&
        (DUAL_JOIN.has(next.base) || RIGHT_JOIN.has(next.base))
      ) {
        authorSlots.push({
          insertAt: clusters[endIdx]!.end,
          priority: 10,
          tier: 1,
        });
      }
      i = endIdx;
    }
    if (authorSlots.length > 0) {
      authorSlots.sort((a, b) => b.insertAt - a.insertAt);
      return authorSlots.slice(0, limit);
    }
  }

  const arabicClusters = clusters.filter(
    (c) => c.base !== TATWEEL && ARABIC_LETTER_RE.test(c.base)
  );
  const totalArabicLetters = arabicClusters.length;

  if (totalArabicLetters < 2) {
    return [];
  }

  const runs = extractCursiveRuns(clusters);
  if (runs.length === 0) {
    return [];
  }

  // Clusters belonging to a leading (proclitic +) definite article, e.g. ال، بال، وال، فبال، لل.
  // No Kashida may follow any of them (ignoring leading punctuation such as `«` or `(`).
  const articlePrefix = new Set(findArticlePrefix(arabicClusters));

  const lastArabicCluster = arabicClusters[totalArabicLetters - 1]!;
  const isAllah = endsInAllah(arabicClusters);
  const clusterIndex = new Map<LetterCluster, number>();
  clusters.forEach((c, idx) => clusterIndex.set(c, idx));
  const slots: KashidaSlot[] = [];

  for (const run of runs) {
    if (run.length < 2) {
      continue;
    }

    // Skip Persian ZWNJ present/continuous prefixes (می‌ / نمی‌) when followed by a stem,
    // so elongation lands in the stem (می‌خواهم، نمی‌دانم) instead of the prefix.
    const runEndIdx = clusterIndex.get(run[run.length - 1]!) ?? -1;
    if (
      runEndIdx >= 0 &&
      clusters[runEndIdx + 1]?.base === ZWNJ &&
      PERSIAN_ZWNJ_PREFIXES.has(run.map((c) => c.base).join(''))
    ) {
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
        const isShortFinalYaa =
          totalArabicLetters <= 3 &&
          isBeforeFinal &&
          right === lastArabicCluster &&
          FINAL_YAA_SET.has(right.base);
        const afterRight = j + 2 < run.length ? run[j + 2]! : null;
        // Shift before a tooth+Raa/Zay pair (خبر -> خـبر، حبر -> حـبر) only when the
        // preceding letter is not itself a tooth, so كبير/منير never split between بـي/نـي.
        const isBeforeToothReh =
          afterRight !== null &&
          !TOOTH_SET.has(left.base) &&
          TOOTH_SET.has(right.base) &&
          REH_SET.has(afterRight.base);
        // Last-resort slot before a Lam-Alef in >=4-letter words (هلال -> هـلال، كلام -> كـلام).
        const isBeforeLamAlefFallback =
          totalArabicLetters >= 4 &&
          run.length === 3 &&
          j === 0 &&
          right.base === 'ل' &&
          afterRight !== null &&
          ALEF_SET.has(afterRight.base);

        if (SEEN_SET.has(left.base)) {
          priority = 9;
        } else if (isShortFinalYaa) {
          // Short <=3-letter words ending in ي/ى (ففي، على، حتى) should not claim tier 1/2
          // ahead of longer words on the line; keep them at tier-3 last resort.
          priority = 3;
        } else if (isBeforeFinal && TOP_FINAL.has(right.base)) {
          priority = 9;
        } else if (isBeforeToothReh) {
          priority = 8;
        } else if (SAD_SET.has(left.base)) {
          priority = 7;
        } else if (isBeforeFinal) {
          priority = 7;
        } else if (run.length >= 4) {
          priority = 5;
        } else if (isBeforeLamAlefFallback) {
          priority = 3;
        }

        if (priority > 0) {
          slots.push({
            insertAt: left.end,
            priority,
            tier: priority >= 9 ? 1 : priority >= 7 ? 2 : 3,
          });
        }
      }
    } else {
      // run.length === 2: a secondary slot in >=4-letter words (e.g. جديد، تاريخ، قانون، توازن);
      // in shorter words (كان) the last resort, unless the word opens with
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
      // Plain 2-letter words (في، عن، بل، كل، من) break visually under a flat U+0640 Tatweel
      // and are left to OpenType swashes (e.g. Kaf jalt/cswh) unless opened by Seen/Sad.
      if (totalArabicLetters === 2 && !isSeenOrSad) {
        continue;
      }
      // In Naskh, avoid elongating a short 2-letter join directly into Raa/Zay/Zhe/Rreh
      // unless preceded by Seen/Sheen/Sad/Dad/Tah/Zah (e.g. شـروط is fine, قـرآن is avoided).
      if (REH_SET.has(right.base) && !isSeenOrSad) {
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

      slots.push({
        insertAt: left.end,
        priority,
        tier: priority >= 6 ? 2 : 3,
      });
    }
  }

  slots.sort((a, b) => b.priority - a.priority || b.insertAt - a.insertAt);
  return slots.slice(0, limit);
}

/**
 * Returns the highest-priority Naskh Kashida insertion slot for an Arabic word.
 */
export function findBestKashidaSlot(word: string): KashidaSlot | null {
  return findKashidaSlots(word, 1)[0] ?? null;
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
