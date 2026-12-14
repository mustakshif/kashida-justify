import type {
  JustifyOptions,
  LineLayout,
  PreparedParagraph,
  PreparedWord,
  StretchOption,
} from '../types';

export interface LineAllocationResult {
  selectedOptions: Array<StretchOption | null>;
  addedWidth: number;
  optionPenaltySum: number;
}

const isAlternate = (o: StretchOption | null | undefined): boolean =>
  o?.quotaGroup === 'alternate';

/**
 * Distributes available line slack across eligible word-internal StretchOptions
 * while strictly preserving the soft-wrap invariant: `addedWidth <= slack - 0.5`.
 *
 * Greedy by marginal penalty: each step moves one word from its current option to any
 * wider option (one option per word, so a feature alternate never stacks with U+0640).
 * Feature-alternate rules:
 * - at most `maxAlternatesPerLine` words use one at a time (counted from current choices,
 *   so a word that trades its alternate for a wider Tatweel frees the slot);
 * - the line's last word (left edge of the RTL line) has priority: while its alternate
 *   option still fits, no other word may claim the quota, and its step costs half.
 * On equal scores, prefers words closer to the left end of the RTL line and smaller steps.
 */
export function allocateLineOptions(
  lineWords: PreparedWord[],
  slack: number,
  maxAlternatesPerLine = 1
): LineAllocationResult {
  const len = lineWords.length;
  const selectedOptions = new Array<StretchOption | null>(len).fill(null);
  const selectedIndex = new Array<number>(len).fill(-1);

  if (slack <= 0.5 || len === 0) {
    return { selectedOptions, addedWidth: 0, optionPenaltySum: 0 };
  }

  const maxAllowedAdded = slack - 0.5;
  const last = len - 1;
  let addedWidth = 0;
  // Alternate bookkeeping only when some word on the line offers an alternate option
  let hasAlternate: boolean[] | null = null;
  for (let i = 0; i < len; i++) {
    if (lineWords[i]!.options.some(isAlternate)) {
      hasAlternate = lineWords.map((w) => w.options.some(isAlternate));
      break;
    }
  }
  const lastHasAlternate = hasAlternate !== null && hasAlternate[last]!;
  let alternatesUsed = 0;

  while (true) {
    // Does the last word still have an unclaimed alternate option that would fit?
    const lastCur = selectedOptions[last]!;
    const lastCurDelta = lastCur ? lastCur.deltaWidth : 0;
    const lastPending =
      lastHasAlternate &&
      !isAlternate(lastCur) &&
      alternatesUsed < maxAlternatesPerLine &&
      lineWords[last]!.options.some(
        (o) =>
          isAlternate(o) &&
          o.deltaWidth > lastCurDelta &&
          addedWidth + o.deltaWidth - lastCurDelta <= maxAllowedAdded
      );

    let bestWord = -1;
    let bestIndex = -1;
    let bestOpt: StretchOption | null = null;
    let bestScore = Infinity;
    let bestDelta = 0;

    for (let i = 0; i < len; i++) {
      const options = lineWords[i]!.options;
      const cur = selectedOptions[i]!;
      const curDelta = cur ? cur.deltaWidth : 0;
      const curPenalty = cur ? cur.penalty : 0;

      // Candidate moves: the next wider non-alternate option (Tatweel penalties grow with
      // width, so the nearest one is the cheapest) and every wider alternate option.
      // Skipping past a blocked alternate rung keeps it from trapping the word.
      let nextPlainSeen = false;
      for (let j = selectedIndex[i]! + 1; j < options.length; j++) {
        if (nextPlainSeen && (hasAlternate === null || !hasAlternate[i])) break;
        const next = options[j]!;
        const stepDelta = next.deltaWidth - curDelta;
        if (stepDelta <= 0) continue;
        if (addedWidth + stepDelta > maxAllowedAdded) break; // options sorted by width
        if (isAlternate(next)) {
          if (!isAlternate(cur)) {
            if (alternatesUsed >= maxAlternatesPerLine) continue;
            if (i !== last && lastPending) continue;
          }
        } else {
          if (nextPlainSeen) continue;
          nextPlainSeen = true;
        }

        const stepPenalty = next.penalty - curPenalty;
        const score =
          isAlternate(next) && i === last ? stepPenalty * 0.5 : stepPenalty;

        // Ties: later word (left end of the RTL line) wins; same word keeps the smaller step
        if (score < bestScore || (score === bestScore && i > bestWord)) {
          bestScore = score;
          bestWord = i;
          bestIndex = j;
          bestOpt = next;
          bestDelta = stepDelta;
        }
      }
    }

    if (bestWord === -1) break;
    if (isAlternate(bestOpt) !== isAlternate(selectedOptions[bestWord])) {
      alternatesUsed += isAlternate(bestOpt) ? 1 : -1;
    }
    selectedOptions[bestWord] = bestOpt;
    selectedIndex[bestWord] = bestIndex;
    addedWidth += bestDelta;
  }

  let optionPenaltySum = 0;
  for (const o of selectedOptions) if (o) optionPenaltySum += o.penalty;
  return { selectedOptions, addedWidth, optionPenaltySum };
}

/**
 * Phase 2 (pure arithmetic): runs word-internal elastic Knuth-Plass DP over
 * a PreparedParagraph for `targetWidth`. Every non-last line strictly satisfies
 * `stretchedLineWidth <= targetWidth - 0.5`.
 */
export function layoutParagraph(
  prepared: PreparedParagraph,
  targetWidth: number,
  options?: JustifyOptions
): LineLayout[] {
  const { words, spaceWidth } = prepared;
  const n = words.length;
  if (n === 0) {
    return [];
  }

  const maxGentleSpaceRatio = options?.maxGentleSpaceRatio ?? 1.22;
  const maxAlternatesPerLine = options?.maxAlternatesPerLine ?? 1;
  const safeGentleSpan = Math.max(0.08, maxGentleSpaceRatio - 1.0);

  const prefW = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    prefW[i + 1] = prefW[i]! + words[i]!.baseWidth;
  }

  const dp = new Float64Array(n + 1).fill(Infinity);
  const prev = new Int32Array(n + 1).fill(-1);
  const lineMeta = new Array<{
    selectedOptions: Array<StretchOption | null>;
    stretchedLineWidth: number;
    extraWordSpacing: number;
    spaceRatio: number;
    isLastLine: boolean;
  } | null>(n + 1).fill(null);

  dp[0] = 0;

  for (let i = 0; i < n; i++) {
    const baseDp = dp[i]!;
    if (baseDp === Infinity) continue;

    for (let j = i + 1; j <= n; j++) {
      const wordCount = j - i;
      const gaps = wordCount - 1;
      const baseWordsW = prefW[j]! - prefW[i]!;
      const baseLineW = baseWordsW + gaps * spaceWidth;

      // Soft-wrap invariant: multi-word lines must fit within targetWidth - 0.5
      if (wordCount > 1 && baseLineW > targetWidth - 0.5) {
        break;
      }

      // A line ending at a forced break (<br>) is laid out like a paragraph's last line
      const forcedBreak = words[j - 1]!.forcedBreakAfter === true;
      const isLastLine = j === n || forcedBreak;
      if (isLastLine) {
        // Discourage single-word orphan/widow runts on the final line when avoidable
        const widowPenalty =
          j === n && wordCount === 1 && n >= 5 && baseLineW < targetWidth * 0.38
            ? 55
            : 0;
        const cost = baseDp + 8 + widowPenalty;
        if (cost < dp[j]!) {
          dp[j] = cost;
          prev[j] = i;
          lineMeta[j] = {
            selectedOptions: new Array<StretchOption | null>(wordCount).fill(null),
            stretchedLineWidth: baseLineW,
            extraWordSpacing: 0,
            spaceRatio: 1,
            isLastLine: true,
          };
        }
        if (forcedBreak) break; // no line may run past a forced break
        continue;
      }

      const slack = targetWidth - baseLineW;
      const slice = words.slice(i, j);
      const { selectedOptions, addedWidth, optionPenaltySum } =
        allocateLineOptions(slice, slack, maxAlternatesPerLine);

      const stretchedLineWidth = baseLineW + addedWidth;
      const residual = Math.max(0, targetWidth - stretchedLineWidth);
      const extraWordSpacing = gaps > 0 ? residual / gaps : 0;
      const spaceRatio =
        gaps > 0 && spaceWidth > 0
          ? (spaceWidth + extraWordSpacing) / spaceWidth
          : 1;

      // A single-word line cannot be justified: its residual stays as one ragged blank.
      // Price it like a single gap holding the whole residual, on the same scale as
      // multi-word lines, so a half-empty line never looks cheaper than a wide space.
      const badnessRatio =
        gaps === 0 && spaceWidth > 0
          ? (spaceWidth + residual) / spaceWidth
          : spaceRatio;

      let badness = 0;
      if (gaps === 0 && residual <= 2) {
        // Single word filling its line: free
      } else if (residual <= 3.5 || badnessRatio <= 1.12) {
        // Sub-tatweel discrete quantization remainder: nearly free
        badness += Math.max(0, badnessRatio - 1.0) * 6;
      } else {
        // Macro unfilled space slack: penalize steeply to prevent white rivers
        const excessRatio = Math.max(0, badnessRatio - 1.12);
        badness += 1 + Math.pow(excessRatio / safeGentleSpan, 2.6) * 70;
      }

      // Weight Kashida usage gently so stretching via Kashida is strongly preferred over wide spaces
      badness += optionPenaltySum * 0.35;

      const totalCost = baseDp + badness + 8;
      if (totalCost < dp[j]!) {
        dp[j] = totalCost;
        prev[j] = i;
        lineMeta[j] = {
          selectedOptions,
          stretchedLineWidth,
          extraWordSpacing,
          spaceRatio,
          isLastLine: false,
        };
      }
    }
  }

  const lines: LineLayout[] = [];
  let curr = n;
  while (curr > 0 && prev[curr] !== -1) {
    const start = prev[curr]!;
    const meta = lineMeta[curr]!;
    lines.push({
      words: words.slice(start, curr),
      selectedOptions: meta.selectedOptions,
      stretchedLineWidth: meta.stretchedLineWidth,
      extraWordSpacing: meta.extraWordSpacing,
      spaceRatio: meta.spaceRatio,
      isLastLine: meta.isLastLine,
    });
    curr = start;
  }

  lines.reverse();
  return lines;
}
