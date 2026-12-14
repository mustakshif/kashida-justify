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

// Scratch buffers for the plain-line fast path (layout is synchronous; never re-entered)
let plainSel = new Int32Array(64);
let plainNext = new Int32Array(64);
let plainStep = new Float64Array(64);
let plainScore = new Float64Array(64);
let plainAdded = 0;
let plainPenalty = 0;

/**
 * Fast path of `allocateLineOptions` for a line whose words offer no alternate options,
 * over `words[start..end)`. Produces exactly the same choices, in the same order: each word
 * has a single candidate move (its next wider option), and since the remaining budget only
 * shrinks, a move that does not fit now never will, so only the word that just moved needs
 * recomputing. Results go to `plainSel` (option index per word, -1 for none), `plainAdded`
 * and `plainPenalty`.
 */
function allocatePlainLine(
  words: PreparedWord[],
  start: number,
  end: number,
  slack: number
): void {
  const len = end - start;
  if (plainSel.length < len) {
    const size = Math.max(len, plainSel.length * 2);
    plainSel = new Int32Array(size);
    plainNext = new Int32Array(size);
    plainStep = new Float64Array(size);
    plainScore = new Float64Array(size);
  }
  plainSel.fill(-1, 0, len);
  plainAdded = 0;
  plainPenalty = 0;
  if (slack <= 0.5 || len === 0) return;
  const maxAllowedAdded = slack - 0.5;

  const computeNext = (k: number): void => {
    const options = words[start + k]!.options;
    const cur = plainSel[k]!;
    const curDelta = cur >= 0 ? options[cur]!.deltaWidth : 0;
    const curPenalty = cur >= 0 ? options[cur]!.penalty : 0;
    plainNext[k] = -1;
    for (let j = cur + 1; j < options.length; j++) {
      const next = options[j]!;
      const stepDelta = next.deltaWidth - curDelta;
      if (stepDelta <= 0) continue;
      if (plainAdded + stepDelta > maxAllowedAdded) return; // options sorted by width
      plainNext[k] = j;
      plainStep[k] = stepDelta;
      plainScore[k] = next.penalty - curPenalty;
      return;
    }
  };
  for (let k = 0; k < len; k++) computeNext(k);

  while (true) {
    let best = -1;
    let bestScore = Infinity;
    for (let k = 0; k < len; k++) {
      if (plainNext[k]! < 0) continue;
      // The budget shrank since this move was computed: it can never fit again
      if (plainAdded + plainStep[k]! > maxAllowedAdded) {
        plainNext[k] = -1;
        continue;
      }
      // Ties: later word (left end of the RTL line) wins, as in allocateLineOptions
      const score = plainScore[k]!;
      if (score < bestScore || (score === bestScore && k > best)) {
        bestScore = score;
        best = k;
      }
    }
    if (best === -1) break;
    plainAdded += plainStep[best]!;
    plainSel[best] = plainNext[best]!;
    computeNext(best);
  }

  for (let k = 0; k < len; k++) {
    const sel = plainSel[k]!;
    if (sel >= 0) plainPenalty += words[start + k]!.options[sel]!.penalty;
  }
}

/**
 * `allocateLineOptions` for lines without alternate options, via the fast path. Returns the
 * same result; exported so tests can hold the two implementations to each other.
 */
export function allocatePlainLineOptions(
  lineWords: PreparedWord[],
  slack: number
): LineAllocationResult {
  allocatePlainLine(lineWords, 0, lineWords.length, slack);
  const selectedOptions: Array<StretchOption | null> = [];
  for (let k = 0; k < lineWords.length; k++) {
    const sel = plainSel[k]!;
    selectedOptions.push(sel >= 0 ? lineWords[k]!.options[sel]! : null);
  }
  return { selectedOptions, addedWidth: plainAdded, optionPenaltySum: plainPenalty };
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
  // For the exact lower bound below: the most width a word can gain (one option per
  // word) and the most its penalty can lower a line's cost (only negative penalties do).
  const prefMaxDelta = new Float64Array(n + 1);
  const prefNegPenalty = new Float64Array(n + 1);
  // Words offering an alternate option; lines without any take the plain fast path
  const prefAlternate = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    const w = words[i]!;
    prefW[i + 1] = prefW[i]! + w.baseWidth;
    let maxDelta = 0;
    let minPenalty = 0;
    for (const o of w.options) {
      if (o.deltaWidth > maxDelta) maxDelta = o.deltaWidth;
      if (o.penalty < minPenalty) minPenalty = o.penalty;
    }
    prefMaxDelta[i + 1] = prefMaxDelta[i]! + maxDelta;
    prefAlternate[i + 1] = prefAlternate[i]! + (w.options.some(isAlternate) ? 1 : 0);
    prefNegPenalty[i + 1] = prefNegPenalty[i]! + minPenalty;
  }

  /**
   * Cost of a line's leftover space. Non-decreasing in `residual`, which is what makes
   * the pruning bound exact.
   */
  const residualBadness = (residual: number, gaps: number): number => {
    const spaceRatio =
      gaps > 0 && spaceWidth > 0 ? (spaceWidth + residual / gaps) / spaceWidth : 1;
    // A single-word line cannot be justified: its residual stays as one ragged blank.
    // Price it like a single gap holding the whole residual, on the same scale as
    // multi-word lines, so a half-empty line never looks cheaper than a wide space.
    const badnessRatio =
      gaps === 0 && spaceWidth > 0 ? (spaceWidth + residual) / spaceWidth : spaceRatio;
    if (gaps === 0 && residual <= 2) return 0; // single word filling its line: free
    if (residual <= 3.5 || badnessRatio <= 1.12) {
      // Sub-tatweel discrete quantization remainder: nearly free
      return Math.max(0, badnessRatio - 1.0) * 6;
    }
    // Macro unfilled space slack: penalize steeply to prevent white rivers
    const excessRatio = Math.max(0, badnessRatio - 1.12);
    return 1 + Math.pow(excessRatio / safeGentleSpan, 2.6) * 70;
  };

  const dp = new Float64Array(n + 1).fill(Infinity);
  const prev = new Int32Array(n + 1).fill(-1);
  const lineMeta = new Array<{
    /** null for plain lines: rebuilt from `slack` for the winning lines only */
    selectedOptions: Array<StretchOption | null> | null;
    slack: number;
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
            slack: 0,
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

      // Exact pruning: even with every word at its widest option (as far as the soft-wrap
      // margin allows) and the lowest possible penalties, this line cannot beat the best
      // way found so far to reach j, so the full allocation is skipped.
      const maxAdded =
        slack <= 0.5 ? 0 : Math.min(slack - 0.5, prefMaxDelta[j]! - prefMaxDelta[i]!);
      const lowerBound =
        baseDp +
        8 +
        residualBadness(Math.max(0, slack - maxAdded), gaps) +
        (prefNegPenalty[j]! - prefNegPenalty[i]!) * 0.35;
      if (lowerBound >= dp[j]!) continue;

      let selectedOptions: Array<StretchOption | null> | null = null;
      let addedWidth: number;
      let optionPenaltySum: number;
      if (prefAlternate[j]! - prefAlternate[i]! === 0) {
        allocatePlainLine(words, i, j, slack);
        addedWidth = plainAdded;
        optionPenaltySum = plainPenalty;
      } else {
        const allocation = allocateLineOptions(words.slice(i, j), slack, maxAlternatesPerLine);
        selectedOptions = allocation.selectedOptions;
        addedWidth = allocation.addedWidth;
        optionPenaltySum = allocation.optionPenaltySum;
      }

      const stretchedLineWidth = baseLineW + addedWidth;
      const residual = Math.max(0, targetWidth - stretchedLineWidth);
      const extraWordSpacing = gaps > 0 ? residual / gaps : 0;
      const spaceRatio =
        gaps > 0 && spaceWidth > 0
          ? (spaceWidth + extraWordSpacing) / spaceWidth
          : 1;

      let badness = residualBadness(residual, gaps);

      // Weight Kashida usage gently so stretching via Kashida is strongly preferred over wide spaces
      badness += optionPenaltySum * 0.35;

      const totalCost = baseDp + badness + 8;
      if (totalCost < dp[j]!) {
        dp[j] = totalCost;
        prev[j] = i;
        lineMeta[j] = {
          selectedOptions,
          slack,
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
    let selectedOptions = meta.selectedOptions;
    if (!selectedOptions) {
      allocatePlainLine(words, start, curr, meta.slack);
      selectedOptions = [];
      for (let k = 0; k < curr - start; k++) {
        const sel = plainSel[k]!;
        selectedOptions.push(sel >= 0 ? words[start + k]!.options[sel]! : null);
      }
    }
    lines.push({
      words: words.slice(start, curr),
      selectedOptions,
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
