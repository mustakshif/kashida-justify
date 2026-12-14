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

/**
 * Distributes available line slack across eligible word-internal StretchOptions
 * while strictly preserving the soft-wrap invariant: `addedWidth <= slack - 0.5`.
 * On equal-penalty ties, prefers words closer to the left end of the RTL line.
 */
export function allocateLineOptions(
  lineWords: PreparedWord[],
  slack: number,
  maxTerminalPerLine = 1
): LineAllocationResult {
  const len = lineWords.length;
  const selectedIndices = new Array<number>(len).fill(-1);
  const selectedOptions = new Array<StretchOption | null>(len).fill(null);

  if (slack <= 0.5 || len === 0) {
    return { selectedOptions, addedWidth: 0, optionPenaltySum: 0 };
  }

  let addedWidth = 0;
  let optionPenaltySum = 0;
  let terminalUsed = 0;
  const maxAllowedAdded = slack - 0.5;

  while (true) {
    let bestWordIdx = -1;
    let bestNextOptIdx = -1;
    let bestEffectiveScore = Infinity;
    let bestStepDelta = 0;
    let bestStepPenalty = 0;

    for (let i = 0; i < len; i++) {
      const word = lineWords[i]!;
      if (word.options.length === 0) continue;

      const curIdx = selectedIndices[i]!;
      const nextIdx = curIdx + 1;
      if (nextIdx >= word.options.length) continue;

      const curOpt = curIdx >= 0 ? word.options[curIdx]! : null;
      const nextOpt = word.options[nextIdx]!;

      const stepDelta = nextOpt.deltaWidth - (curOpt ? curOpt.deltaWidth : 0);
      if (stepDelta <= 0 || addedWidth + stepDelta > maxAllowedAdded) {
        continue;
      }

      if (
        nextOpt.quotaGroup === 'terminal' &&
        curOpt?.quotaGroup !== 'terminal' &&
        terminalUsed >= maxTerminalPerLine
      ) {
        continue;
      }

      const stepPenalty = nextOpt.penalty - (curOpt ? curOpt.penalty : 0);
      const effectiveScore =
        nextOpt.quotaGroup === 'terminal' && i === len - 1
          ? stepPenalty * 0.5
          : stepPenalty;

      // Use <= so ties prefer words closer to the end (left edge) of the RTL line
      if (effectiveScore <= bestEffectiveScore) {
        bestEffectiveScore = effectiveScore;
        bestWordIdx = i;
        bestNextOptIdx = nextIdx;
        bestStepDelta = stepDelta;
        bestStepPenalty = stepPenalty;
      }
    }

    if (bestWordIdx === -1) {
      break;
    }

    const prevOpt =
      selectedIndices[bestWordIdx]! >= 0
        ? lineWords[bestWordIdx]!.options[selectedIndices[bestWordIdx]!]!
        : null;
    const chosenOpt = lineWords[bestWordIdx]!.options[bestNextOptIdx]!;

    if (
      chosenOpt.quotaGroup === 'terminal' &&
      prevOpt?.quotaGroup !== 'terminal'
    ) {
      terminalUsed++;
    }

    selectedIndices[bestWordIdx] = bestNextOptIdx;
    selectedOptions[bestWordIdx] = chosenOpt;
    addedWidth += bestStepDelta;
    optionPenaltySum += bestStepPenalty;
  }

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
  const maxTerminalPerLine = options?.maxTerminalPerLine ?? 1;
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
        allocateLineOptions(slice, slack, maxTerminalPerLine);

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
