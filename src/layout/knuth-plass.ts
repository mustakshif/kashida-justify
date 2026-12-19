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

/** Slack fractions (of the measure) separating the four fitness classes. */
const FITNESS_BOUNDS = [0.015, 0.04, 0.08];
const FITNESS_CLASSES = FITNESS_BOUNDS.length + 1;
/** Cost per class beyond one between neighbouring lines (TeX's \adjdemerits). */
const ADJACENT_FITNESS_DEMERIT = 6;
/** Last lines shorter than this fraction of the measure are charged, quadratically. */
const SHORT_LAST_LINE_FILL = 0.3;
const SHORT_LAST_LINE_DEMERIT = 160;
/**
 * Expansive style: share of the measure each justified line should fill with kashida.
 * Lines short of it are charged quadratically, so the solver chooses looser breaks and
 * leaves the room to elongations instead of packing words.
 */
const EXPANSIVE_KASHIDA_SHARE = 0.13;
const EXPANSIVE_SHORTFALL_DEMERIT = 60;
/**
 * Expansive style: extra penalty for starting an elongation in a word whose neighbour on the
 * same line is already elongated, so long kashidas spread out instead of bunching up.
 */
const EXPANSIVE_ADJACENT_PENALTY = 2.5;
/**
 * Space compression: Arabic marks word ends with letterforms, so spaces can tighten well
 * below their natural width before words run together, and read better tight than wide.
 * Up to GENTLE_GIVE of each space is nearly free: kashida may overshoot the measure by that
 * much, so the remainder its discrete steps leave tightens the spaces rather than widening
 * them. Past it, the cost grows with the square of what each space gives up, so packing an
 * extra word in by tight spaces never crowds out kashida.
 */
const DEFAULT_MIN_SPACE_RATIO = 0.88;
const GENTLE_GIVE = 0.12;
const COMPRESS_DEMERIT = 250;
/** Widening up to this ratio counts as a sub-tatweel remainder, nearly free. */
const NEAR_FREE_SPACE_RATIO = 1.03;
/**
 * How far below the measure a compressed line is set (px), past the 0.5px soft-wrap margin,
 * so the browser's `text-align: justify` only ever widens it by a fraction of a pixel.
 */
const COMPRESS_MARGIN = 0.6;
/**
 * Demerit for two consecutive justified lines both using an alternate on their last word
 * (left edge of the RTL line), which stacks swashes vertically down the margin.
 */
const CONSECUTIVE_END_ALT_DEMERIT = 16;
/**
 * Tiny cost when a line suppresses its own line-end alternate, so non-consecutive lines
 * still prefer the line end while consecutive lines stagger into the interior.
 */
const STAGGER_ALT_COST = 0.1;
/**
 * Superlinear per-line repeat surcharge for justification alternates (`jalt`):
 * the 2nd `jalt` stays gentle (+0.8, still ahead of 2-unit tier-1 Tatweel +3.0),
 * while the 3rd+ steepens by multiples of +2.4 so heavy lines share slack with
 * Kashida and Knuth-Plass prefers splitting 3+0 into 2+1 across neighbouring lines.
 */
const JALT_SECOND_PENALTY = 0.8;
const JALT_EXTRA_PENALTY = 2.4;
/**
 * Superlinear per-line repeat surcharge for decorative/stylistic alternates (`cswh`,
 * `swsh`, `salt`, `ssXX`, or untagged alternates): the 2nd costs +2.2 (balanced against
 * Tatweel), while the 3rd+ steepens by multiples of +5.5 to avoid piling on one line.
 */
const DECO_SECOND_PENALTY = 2.2;
const DECO_EXTRA_PENALTY = 5.5;
/**
 * Penalty per adjacent pair of words that both use an alternate, active in both
 * `compact` and `expansive` modes so `compact` tie-breaking does not pack alternates
 * back-to-back at the left edge of the RTL line.
 */
const ALT_ADJACENT_PENALTY = 2.0;

const isAlternate = (o: StretchOption | null | undefined): boolean =>
  o?.quotaGroup === 'alternate';

const isJaltAlternate = (o: StretchOption): boolean => o.featureTag === 'jalt';

function repeatAltStep(isJalt: boolean, existingCount: number): number {
  if (existingCount <= 0) return 0;
  if (existingCount === 1) return isJalt ? JALT_SECOND_PENALTY : DECO_SECOND_PENALTY;
  return (existingCount - 1) * (isJalt ? JALT_EXTRA_PENALTY : DECO_EXTRA_PENALTY);
}

function repeatAltTotal(isJalt: boolean, count: number): number {
  if (count <= 1) return 0;
  const second = isJalt ? JALT_SECOND_PENALTY : DECO_SECOND_PENALTY;
  if (count === 2) return second;
  const extra = isJalt ? JALT_EXTRA_PENALTY : DECO_EXTRA_PENALTY;
  return second + (extra * (count - 1) * (count - 2)) / 2;
}

/**
 * Marginal change in the order-independent superlinear repeat surcharge when a word
 * moves from `cur` to `next`.
 */
function repeatAltDelta(
  cur: StretchOption | null | undefined,
  next: StretchOption,
  jaltCount: number,
  decoCount: number
): number {
  const wasAlt = isAlternate(cur);
  const nowAlt = isAlternate(next);
  if (!wasAlt && !nowAlt) return 0;
  const wasJalt = wasAlt && isJaltAlternate(cur!);
  const nowJalt = nowAlt && isJaltAlternate(next);
  if (wasAlt && nowAlt && wasJalt === nowJalt) return 0;
  let delta = 0;
  if (wasAlt) {
    delta -= repeatAltStep(wasJalt, (wasJalt ? jaltCount : decoCount) - 1);
  }
  if (nowAlt) {
    delta += repeatAltStep(nowJalt, nowJalt ? jaltCount : decoCount);
  }
  return delta;
}

function altNeighbours(selected: ArrayLike<StretchOption | null | undefined>, i: number): number {
  return (
    (i > 0 && isAlternate(selected[i - 1]) ? 1 : 0) +
    (i + 1 < selected.length && isAlternate(selected[i + 1]) ? 1 : 0)
  );
}

/**
 * Distributes available line slack across eligible word-internal StretchOptions
 * while strictly preserving the soft-wrap invariant: `addedWidth <= slack - 0.5`.
 *
 * Greedy by marginal penalty: each step moves one word from its current option to any
 * wider option (one option per word, so a feature alternate never stacks with U+0640).
 * Feature-alternate rules:
 * - at most `maxAlternatesPerLine` (default `Infinity`) words use one at a time (counted from
 *   current choices, so a word that trades its alternate for a wider Tatweel frees the slot);
 * - superlinear per-line repeat penalties balance alternates against Tatweels and discourage
 *   piling 3+ onto one line (`jalt` stays gentler than decorative/stylistic alternates);
 * - adjacent pairs of words using alternates incur `ALT_ADJACENT_PENALTY` in both `compact`
 *   and `expansive` modes so alternates space out along the line;
 * - the line's last word (left edge of the RTL line) has priority: when only the final quota
 *   slot remains and its alternate option still fits, no other word may claim it, and its step
 *   costs half.
 * On equal scores, prefers words closer to the left end of the RTL line and smaller steps.
 * `adjacentPenalty` is charged once per pair of neighbouring words that both stretch: it is
 * added to the step that starts the second one and counted in `optionPenaltySum`.
 */
export function allocateLineOptions(
  lineWords: PreparedWord[],
  slack: number,
  maxAlternatesPerLine = Infinity,
  adjacentPenalty = 0,
  forbidLastAlternate = false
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
  const lastHasAlternate = !forbidLastAlternate && hasAlternate !== null && hasAlternate[last]!;
  let alternatesUsed = 0;
  let jaltCount = 0;
  let decoCount = 0;

  while (true) {
    // Does the last word still have the final remaining quota slot that would fit?
    const lastCur = selectedOptions[last]!;
    const lastCurDelta = lastCur ? lastCur.deltaWidth : 0;
    const lastPending =
      lastHasAlternate &&
      !isAlternate(lastCur) &&
      alternatesUsed < maxAlternatesPerLine &&
      alternatesUsed + 1 >= maxAlternatesPerLine &&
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
            if (forbidLastAlternate && i === last) continue;
            if (alternatesUsed >= maxAlternatesPerLine) continue;
            if (i !== last && lastPending) continue;
          }
        } else {
          if (nextPlainSeen) continue;
          nextPlainSeen = true;
        }

        let stepPenalty = next.penalty - curPenalty + repeatAltDelta(cur, next, jaltCount, decoCount);
        if (!cur && adjacentPenalty > 0) {
          stepPenalty += adjacentPenalty * stretchedNeighbours(selectedOptions, i);
        }
        if (isAlternate(cur) !== isAlternate(next)) {
          const altAdj = altNeighbours(selectedOptions, i);
          if (altAdj > 0) {
            stepPenalty += (isAlternate(next) ? 1 : -1) * ALT_ADJACENT_PENALTY * altAdj;
          }
        }
        const score =
          isAlternate(next) && i === last
            ? stepPenalty * 0.5
            : isAlternate(next) && forbidLastAlternate && len > 2
              ? stepPenalty + (0.05 * Math.abs(i - (len - 2) * 0.5)) / len
              : stepPenalty;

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
    const prevOpt = selectedOptions[bestWord];
    if (isAlternate(prevOpt)) {
      alternatesUsed--;
      if (isJaltAlternate(prevOpt!)) jaltCount--;
      else decoCount--;
    }
    if (isAlternate(bestOpt)) {
      alternatesUsed++;
      if (isJaltAlternate(bestOpt!)) jaltCount++;
      else decoCount++;
    }
    selectedOptions[bestWord] = bestOpt;
    selectedIndex[bestWord] = bestIndex;
    addedWidth += bestDelta;
  }

  let optionPenaltySum = 0;
  for (let i = 0; i < len; i++) {
    const o = selectedOptions[i];
    if (!o) continue;
    optionPenaltySum += o.penalty;
    if (i > 0 && selectedOptions[i - 1]) optionPenaltySum += adjacentPenalty;
    if (i > 0 && isAlternate(o) && isAlternate(selectedOptions[i - 1])) {
      optionPenaltySum += ALT_ADJACENT_PENALTY;
    }
  }
  optionPenaltySum += repeatAltTotal(true, jaltCount) + repeatAltTotal(false, decoCount);
  return { selectedOptions, addedWidth, optionPenaltySum };
}

function stretchedNeighbours(selected: ArrayLike<unknown>, i: number): number {
  return (i > 0 && selected[i - 1] ? 1 : 0) + (i + 1 < selected.length && selected[i + 1] ? 1 : 0);
}

// Scratch buffers for the plain-line and single-alt fast paths (layout is synchronous; never re-entered)
let plainSel = new Int32Array(64);
let plainNext = new Int32Array(64);
let plainStep = new Float64Array(64);
let plainScore = new Float64Array(64);
let altWordIndices = new Int32Array(64);
// Indexed binary min-heap over word indices, ordered by (score, -index) like the tie-break rule
let heap = new Int32Array(64);
let heapPos = new Int32Array(64);
let heapSize = 0;
let plainAdded = 0;
let plainPenalty = 0;

function ensureScratch(len: number): void {
  if (plainSel.length < len) {
    const size = Math.max(len, plainSel.length * 2);
    plainSel = new Int32Array(size);
    plainNext = new Int32Array(size);
    plainStep = new Float64Array(size);
    plainScore = new Float64Array(size);
    altWordIndices = new Int32Array(size);
    heap = new Int32Array(size);
    heapPos = new Int32Array(size);
  }
}

/** Whether word k1's candidate move beats k2's: lower score, then later word. */
function heapLess(k1: number, k2: number): boolean {
  const s1 = plainScore[k1]!;
  const s2 = plainScore[k2]!;
  return s1 < s2 || (s1 === s2 && k1 > k2);
}

function heapSiftUp(i: number): void {
  const k = heap[i]!;
  while (i > 0) {
    const parent = (i - 1) >> 1;
    const pk = heap[parent]!;
    if (!heapLess(k, pk)) break;
    heap[i] = pk;
    heapPos[pk] = i;
    i = parent;
  }
  heap[i] = k;
  heapPos[k] = i;
}

function heapSiftDown(i: number): void {
  const k = heap[i]!;
  const half = heapSize >> 1;
  while (i < half) {
    let child = i * 2 + 1;
    const right = child + 1;
    if (right < heapSize && heapLess(heap[right]!, heap[child]!)) child = right;
    const ck = heap[child]!;
    if (!heapLess(ck, k)) break;
    heap[i] = ck;
    heapPos[ck] = i;
    i = child;
  }
  heap[i] = k;
  heapPos[k] = i;
}

function heapRemoveAt(i: number): void {
  const removed = heap[i]!;
  const last = heap[--heapSize]!;
  heapPos[removed] = -1;
  if (i < heapSize) {
    heap[i] = last;
    heapPos[last] = i;
    heapUpdate(last);
  }
}

/** Inserts or updates word k according to its current `plainNext`/`plainScore`. */
function heapUpdate(k: number): void {
  const present = heapPos[k]! >= 0;
  if (plainNext[k]! < 0) {
    if (present) heapRemoveAt(heapPos[k]!);
    return;
  }
  if (!present) {
    heap[heapSize] = k;
    heapPos[k] = heapSize;
    heapSize++;
    heapSiftUp(heapSize - 1);
    return;
  }
  const i = heapPos[k]!;
  if (i > 0 && heapLess(k, heap[i >> 1]!)) {
    // heapSiftUp reads heap[i], which still holds k
    heapSiftUp(i);
  } else {
    heapSiftDown(i);
  }
}

function heapBuild(validCount: number): void {
  heapSize = validCount;
  for (let i = (validCount >> 1) - 1; i >= 0; i--) heapSiftDown(i);
}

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
  slack: number,
  adjacentPenalty = 0
): void {
  const len = end - start;
  ensureScratch(len);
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
      let score = next.penalty - curPenalty;
      if (cur < 0 && adjacentPenalty > 0) {
        score +=
          adjacentPenalty *
          ((k > 0 && plainSel[k - 1]! >= 0 ? 1 : 0) +
            (k + 1 < len && plainSel[k + 1]! >= 0 ? 1 : 0));
      }
      plainScore[k] = score;
      return;
    }
  };
  heapPos.fill(-1, 0, len);
  heapSize = 0;
  for (let k = 0; k < len; k++) {
    computeNext(k);
    if (plainNext[k]! >= 0) {
      heap[heapSize] = k;
      heapPos[k] = heapSize;
      heapSize++;
    }
  }
  heapBuild(heapSize);

  while (heapSize > 0) {
    const best = heap[0]!;
    // The budget shrank since this move was computed: it can never fit again
    if (plainNext[best]! < 0 || plainAdded + plainStep[best]! > maxAllowedAdded) {
      plainNext[best] = -1;
      heapRemoveAt(0);
      continue;
    }
    let started = plainSel[best]! < 0;
    plainAdded += plainStep[best]!;
    plainSel[best] = plainNext[best]!;
    computeNext(best);
    heapUpdate(best);
    // Repeat immediately if the same word still beats the runner-up and didn't affect neighbours
    while (
      (adjacentPenalty === 0 || !started) &&
      heapSize > 0 &&
      heap[0] === best &&
      plainNext[best]! >= 0
    ) {
      started = false;
      plainAdded += plainStep[best]!;
      plainSel[best] = plainNext[best]!;
      computeNext(best);
      heapUpdate(best);
    }
    // A word that starts stretching makes starting its idle neighbours dearer
    if (started && adjacentPenalty > 0) {
      if (best > 0 && plainSel[best - 1]! < 0 && plainNext[best - 1]! >= 0) {
        computeNext(best - 1);
        heapUpdate(best - 1);
      }
      if (best + 1 < len && plainSel[best + 1]! < 0 && plainNext[best + 1]! >= 0) {
        computeNext(best + 1);
        heapUpdate(best + 1);
      }
    }
  }

  for (let k = 0; k < len; k++) {
    const sel = plainSel[k]!;
    if (sel < 0) continue;
    plainPenalty += words[start + k]!.options[sel]!.penalty;
    if (k > 0 && plainSel[k - 1]! >= 0) plainPenalty += adjacentPenalty;
  }
}

/**
 * Zero-allocation fast path for lines where every word has at most one alternate option
 * (`wordAltIdx[i]` is `-1` for none, or the option index >= 0). Produces identical choices
 * and tie-breaking to `allocateLineOptions`. Results go to `plainSel`, `plainAdded`, `plainPenalty`.
 */
function allocateSingleAltLine(
  words: PreparedWord[],
  wordAltIdx: Int32Array,
  start: number,
  end: number,
  slack: number,
  maxAlternatesPerLine = Infinity,
  adjacentPenalty = 0,
  forbidLastAlternate = false
): void {
  const len = end - start;
  ensureScratch(len);
  plainSel.fill(-1, 0, len);
  plainAdded = 0;
  plainPenalty = 0;
  if (slack <= 0.5 || len === 0) return;
  const maxAllowedAdded = slack - 0.5;
  const last = len - 1;
  const lastAlt = forbidLastAlternate ? -1 : wordAltIdx[start + last]!;

  let altWordCount = 0;
  for (let k = 0; k < len; k++) {
    if (wordAltIdx[start + k]! >= 0 && !(forbidLastAlternate && k === last)) {
      altWordIndices[altWordCount++] = k;
    }
  }

  let alternatesUsed = 0;
  let jaltCount = 0;
  let decoCount = 0;
  const checkLastPending = (): boolean => {
    if (
      lastAlt < 0 ||
      plainSel[last]! === lastAlt ||
      alternatesUsed >= maxAlternatesPerLine ||
      alternatesUsed + 1 < maxAlternatesPerLine
    ) {
      return false;
    }
    const lastOpts = words[start + last]!.options;
    const lastCur = plainSel[last]!;
    const lastCurDelta = lastCur >= 0 ? lastOpts[lastCur]!.deltaWidth : 0;
    const stepD = lastOpts[lastAlt]!.deltaWidth - lastCurDelta;
    return stepD > 0 && plainAdded + stepD <= maxAllowedAdded;
  };
  let lastPending = checkLastPending();

  const computeNext = (k: number): void => {
    const options = words[start + k]!.options;
    const cur = plainSel[k]!;
    const curDelta = cur >= 0 ? options[cur]!.deltaWidth : 0;
    const curPenalty = cur >= 0 ? options[cur]!.penalty : 0;
    const rawAltIdx = wordAltIdx[start + k]!;
    const altIdx = forbidLastAlternate && k === last ? -1 : rawAltIdx;
    const isCurAlt = cur >= 0 && cur === altIdx;
    const idleAdj =
      cur < 0 && adjacentPenalty > 0
        ? adjacentPenalty *
          ((k > 0 && plainSel[k - 1]! >= 0 ? 1 : 0) +
            (k + 1 < len && plainSel[k + 1]! >= 0 ? 1 : 0))
        : 0;
    const altAdj =
      (k > 0 && plainSel[k - 1]! >= 0 && plainSel[k - 1]! === wordAltIdx[start + k - 1]! ? 1 : 0) +
      (k + 1 < len && plainSel[k + 1]! >= 0 && plainSel[k + 1]! === wordAltIdx[start + k + 1]!
        ? 1
        : 0);

    let bestJ = -1;
    let bestJScore = Infinity;
    let bestJStep = 0;
    let nextPlainSeen = false;

    for (let j = cur + 1; j < options.length; j++) {
      if (nextPlainSeen && (altIdx <= cur || j > altIdx)) break;
      const next = options[j]!;
      const stepDelta = next.deltaWidth - curDelta;
      if (stepDelta <= 0) continue;
      if (plainAdded + stepDelta > maxAllowedAdded) break;

      if (j === rawAltIdx) {
        if (forbidLastAlternate && k === last) continue;
        if (!isCurAlt) {
          if (alternatesUsed >= maxAlternatesPerLine) continue;
          if (k !== last && lastPending) continue;
        }
      } else {
        if (nextPlainSeen) continue;
        nextPlainSeen = true;
      }

      const curOpt = cur >= 0 ? options[cur]! : null;
      const isNextAlt = j === rawAltIdx;
      const altAdjDelta =
        isCurAlt !== isNextAlt && altAdj > 0
          ? (isNextAlt ? 1 : -1) * ALT_ADJACENT_PENALTY * altAdj
          : 0;
      const stepPenalty =
        next.penalty -
        curPenalty +
        repeatAltDelta(curOpt, next, jaltCount, decoCount) +
        idleAdj +
        altAdjDelta;
      const score =
        j === altIdx && k === last
          ? stepPenalty * 0.5
          : j === altIdx && forbidLastAlternate && len > 2
            ? stepPenalty + (0.05 * Math.abs(k - (len - 2) * 0.5)) / len
            : stepPenalty;
      if (score < bestJScore) {
        bestJScore = score;
        bestJ = j;
        bestJStep = stepDelta;
      }
    }

    plainNext[k] = bestJ;
    plainStep[k] = bestJStep;
    plainScore[k] = bestJScore;
  };

  heapPos.fill(-1, 0, len);
  heapSize = 0;
  for (let k = 0; k < len; k++) {
    computeNext(k);
    if (plainNext[k]! >= 0) {
      heap[heapSize] = k;
      heapPos[k] = heapSize;
      heapSize++;
    }
  }
  heapBuild(heapSize);

  while (heapSize > 0) {
    const best = heap[0]!;
    if (plainNext[best]! < 0) {
      heapRemoveAt(0);
      continue;
    }
    if (plainAdded + plainStep[best]! > maxAllowedAdded) {
      const bestAltIdx = wordAltIdx[start + best]!;
      if (bestAltIdx > plainSel[best]! && bestAltIdx <= plainNext[best]!) {
        computeNext(best);
        heapUpdate(best);
      } else {
        plainNext[best] = -1;
        heapRemoveAt(0);
      }
      continue;
    }

    const prevSel = plainSel[best]!;
    const nextSel = plainNext[best]!;
    const bestAltIdx = wordAltIdx[start + best]!;
    const wasAlt = prevSel >= 0 && prevSel === bestAltIdx;
    const isAlt = nextSel === bestAltIdx;
    const prevAltsUsed = alternatesUsed;
    if (isAlt !== wasAlt) {
      const sign = isAlt ? 1 : -1;
      alternatesUsed += sign;
      if (isJaltAlternate(words[start + best]!.options[bestAltIdx]!)) jaltCount += sign;
      else decoCount += sign;
    }

    plainAdded += plainStep[best]!;
    plainSel[best] = nextSel;

    const prevLastPending = lastPending;
    lastPending = checkLastPending();

    if (alternatesUsed !== prevAltsUsed || lastPending !== prevLastPending) {
      for (let a = 0; a < altWordCount; a++) {
        const k = altWordIndices[a]!;
        computeNext(k);
        heapUpdate(k);
      }
      if (bestAltIdx < 0) {
        computeNext(best);
        heapUpdate(best);
      }
    } else {
      computeNext(best);
      heapUpdate(best);
    }

    if (prevSel < 0 && adjacentPenalty > 0) {
      if (best > 0 && plainSel[best - 1]! < 0 && plainNext[best - 1]! >= 0) {
        computeNext(best - 1);
        heapUpdate(best - 1);
      }
      if (best + 1 < len && plainSel[best + 1]! < 0 && plainNext[best + 1]! >= 0) {
        computeNext(best + 1);
        heapUpdate(best + 1);
      }
    }
  }

  for (let k = 0; k < len; k++) {
    const sel = plainSel[k]!;
    if (sel < 0) continue;
    plainPenalty += words[start + k]!.options[sel]!.penalty;
    if (k > 0 && plainSel[k - 1]! >= 0) plainPenalty += adjacentPenalty;
    if (
      k > 0 &&
      sel === wordAltIdx[start + k]! &&
      plainSel[k - 1]! >= 0 &&
      plainSel[k - 1]! === wordAltIdx[start + k - 1]!
    ) {
      plainPenalty += ALT_ADJACENT_PENALTY;
    }
  }
  plainPenalty += repeatAltTotal(true, jaltCount) + repeatAltTotal(false, decoCount);
}

/**
 * `allocateLineOptions` for lines where each word has at most one alternate option,
 * via the fast path. Exported so unit tests can hold the two implementations to each other.
 */
export function allocateSingleAltLineOptions(
  lineWords: PreparedWord[],
  slack: number,
  maxAlternatesPerLine = Infinity,
  adjacentPenalty = 0,
  forbidLastAlternate = false
): LineAllocationResult {
  const wordAltIdx = new Int32Array(lineWords.length);
  for (let i = 0; i < lineWords.length; i++) {
    let idx = -1;
    const opts = lineWords[i]!.options;
    for (let j = 0; j < opts.length; j++) {
      if (isAlternate(opts[j])) {
        idx = idx === -1 ? j : -2;
      }
    }
    wordAltIdx[i] = idx;
  }
  allocateSingleAltLine(
    lineWords,
    wordAltIdx,
    0,
    lineWords.length,
    slack,
    maxAlternatesPerLine,
    adjacentPenalty,
    forbidLastAlternate
  );
  const selectedOptions: Array<StretchOption | null> = [];
  for (let k = 0; k < lineWords.length; k++) {
    const sel = plainSel[k]!;
    selectedOptions.push(sel >= 0 ? lineWords[k]!.options[sel]! : null);
  }
  return { selectedOptions, addedWidth: plainAdded, optionPenaltySum: plainPenalty };
}

/**
 * `allocateLineOptions` for lines without alternate options, via the fast path. Returns the
 * same result; exported so tests can hold the two implementations to each other.
 */
export function allocatePlainLineOptions(
  lineWords: PreparedWord[],
  slack: number,
  adjacentPenalty = 0
): LineAllocationResult {
  allocatePlainLine(lineWords, 0, lineWords.length, slack, adjacentPenalty);
  const selectedOptions: Array<StretchOption | null> = [];
  for (let k = 0; k < lineWords.length; k++) {
    const sel = plainSel[k]!;
    selectedOptions.push(sel >= 0 ? lineWords[k]!.options[sel]! : null);
  }
  return { selectedOptions, addedWidth: plainAdded, optionPenaltySum: plainPenalty };
}

/** Most a line may hang past each edge (px): the room before the nearest clip. */
export interface HangRoom {
  start: number;
  end: number;
}

/** Width-independent prefix data of a prepared paragraph, reused across relayouts. */
interface ParagraphPrefixData {
  prefGap: Float64Array;
  prefW: Float64Array;
  prefMaxDelta: Float64Array;
  prefNegPenalty: Float64Array;
  prefAlternate: Int32Array;
  wordAltIdx: Int32Array;
  prefMultiAlt: Int32Array;
  prefSatDelta: Float64Array;
  prefSatPenalty: Float64Array;
  prefSatAdj: Int32Array;
}

const prefixCache = new WeakMap<PreparedParagraph, ParagraphPrefixData>();

function getPrefixData(prepared: PreparedParagraph): ParagraphPrefixData {
  const cached = prefixCache.get(prepared);
  if (cached) return cached;
  const { words, spaceWidth } = prepared;
  const n = words.length;
  // Width of the gaps after words 0..k-1 (a gap after a Latin word can be wider)
  const prefGap = new Float64Array(n + 1);
  for (let k = 0; k < n; k++) prefGap[k + 1] = prefGap[k]! + (words[k]!.spaceAfter ?? spaceWidth);

  const prefW = new Float64Array(n + 1);
  // For the exact lower bound below: the most width a word can gain (one option per
  // word) and the most its penalty can lower a line's cost (only negative penalties do).
  const prefMaxDelta = new Float64Array(n + 1);
  const prefNegPenalty = new Float64Array(n + 1);
  // Words offering an alternate option; lines without any take the plain fast path
  const prefAlternate = new Int32Array(n + 1);
  // Per-word single-alternate index (-1 none, >=0 single index, -2 multiple alternates)
  const wordAltIdx = new Int32Array(n);
  const prefMultiAlt = new Int32Array(n + 1);
  // Prefix sums for O(1) saturated plain-line shortcut
  const prefSatDelta = new Float64Array(n + 1);
  const prefSatPenalty = new Float64Array(n + 1);
  const prefSatAdj = new Int32Array(n + 1);
  let prevHasReachable = 0;

  for (let i = 0; i < n; i++) {
    const w = words[i]!;
    prefW[i + 1] = prefW[i]! + w.baseWidth;
    let maxDelta = 0;
    let minPenalty = 0;
    let altIdx = -1;
    let altCount = 0;
    let satDelta = 0;
    let satPenalty = 0;
    for (let j = 0; j < w.options.length; j++) {
      const o = w.options[j]!;
      if (o.deltaWidth > maxDelta) maxDelta = o.deltaWidth;
      if (o.penalty < minPenalty) minPenalty = o.penalty;
      if (o.deltaWidth > satDelta) {
        satDelta = o.deltaWidth;
        satPenalty = o.penalty;
      }
      if (isAlternate(o)) {
        altIdx = altCount === 0 ? j : -2;
        altCount++;
      }
    }
    prefMaxDelta[i + 1] = prefMaxDelta[i]! + maxDelta;
    prefAlternate[i + 1] = prefAlternate[i]! + (altCount > 0 ? 1 : 0);
    prefNegPenalty[i + 1] = prefNegPenalty[i]! + minPenalty;
    wordAltIdx[i] = altIdx;
    prefMultiAlt[i + 1] = prefMultiAlt[i]! + (altIdx === -2 ? 1 : 0);
    prefSatDelta[i + 1] = prefSatDelta[i]! + satDelta;
    prefSatPenalty[i + 1] = prefSatPenalty[i]! + satPenalty;
    const hasReachable = satDelta > 0 ? 1 : 0;
    prefSatAdj[i + 1] = prefSatAdj[i]! + (i > 0 && prevHasReachable && hasReachable ? 1 : 0);
    prevHasReachable = hasReachable;
  }
  const data: ParagraphPrefixData = {
    prefGap,
    prefW,
    prefMaxDelta,
    prefNegPenalty,
    prefAlternate,
    wordAltIdx,
    prefMultiAlt,
    prefSatDelta,
    prefSatPenalty,
    prefSatAdj,
  };
  prefixCache.set(prepared, data);
  return data;
}

/**
 * Phase 2 (pure arithmetic): runs word-internal elastic Knuth-Plass DP over
 * a PreparedParagraph for `targetWidth`. Every non-last line strictly satisfies
 * `stretchedLineWidth + gaps * min(0, extraWordSpacing) <= targetWidth - 0.5`: a line either
 * fits at natural spacing (stretched by kashida, widened only by `text-align: justify`) or
 * is a compressed line whose spaces tighten (to at most `minSpaceRatio`) by a negative
 * `word-spacing`. Hanging punctuation (up to `hangRoom`, unlimited when omitted) does not
 * count toward the width.
 */
export function layoutParagraph(
  prepared: PreparedParagraph,
  targetWidth: number,
  options?: JustifyOptions,
  hangRoom?: HangRoom
): LineLayout[] {
  const { words, spaceWidth } = prepared;
  const n = words.length;
  if (n === 0) {
    return [];
  }

  const maxGentleSpaceRatio = options?.maxGentleSpaceRatio ?? 1.22;
  const minSpaceRatio = Math.min(1, Math.max(0, options?.minSpaceRatio ?? DEFAULT_MIN_SPACE_RATIO));
  /** Most each gap of a compressed line may give up (px). */
  const shrinkPerGap = spaceWidth * (1 - minSpaceRatio);
  /** Most each gap gives up nearly free, letting kashida overshoot the measure (px). */
  const gentlePerGap = Math.min(shrinkPerGap, spaceWidth * GENTLE_GIVE);
  /** Cost of tightening each space by `give` (a fraction of a space). */
  const compressCost = (give: number): number =>
    give <= GENTLE_GIVE
      ? give * 6
      : GENTLE_GIVE * 6 + (give - GENTLE_GIVE) * (give - GENTLE_GIVE) * COMPRESS_DEMERIT;
  const maxAlternatesPerLine = options?.maxAlternatesPerLine ?? Infinity;
  const safeGentleSpan = Math.max(0.08, maxGentleSpaceRatio - 1.0);
  const expansive = options?.stretchStyle === 'expansive';
  const kashidaGoal = expansive ? EXPANSIVE_KASHIDA_SHARE * targetWidth : 0;
  const adjacentPenalty = expansive ? EXPANSIVE_ADJACENT_PENALTY : 0;
  /** Expansive style only: cost of a line using less kashida than the goal (non-increasing). */
  const shortfallCost = (added: number): number => {
    if (kashidaGoal <= 0 || added >= kashidaGoal) return 0;
    const f = (kashidaGoal - added) / kashidaGoal;
    return f * f * EXPANSIVE_SHORTFALL_DEMERIT;
  };

  const hanging = options?.hangingPunctuation !== false;
  const roomStart = hanging ? Math.max(0, hangRoom?.start ?? Infinity) : 0;
  const roomEnd = hanging ? Math.max(0, hangRoom?.end ?? Infinity) : 0;
  const hangStartOf = (k: number): number => Math.min(roomStart, words[k]!.hangStart ?? 0);
  const hangEndOf = (k: number): number => Math.min(roomEnd, words[k]!.hangEnd ?? 0);
  let maxHangEnd = 0;
  for (let k = 0; k < n; k++) maxHangEnd = Math.max(maxHangEnd, hangEndOf(k));

  const {
    prefGap,
    prefW,
    prefMaxDelta,
    prefNegPenalty,
    prefAlternate,
    wordAltIdx,
    prefMultiAlt,
    prefSatDelta,
    prefSatPenalty,
    prefSatAdj,
  } = getPrefixData(prepared);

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
    if (residual <= 3.5 || badnessRatio <= NEAR_FREE_SPACE_RATIO) {
      // Sub-tatweel discrete quantization remainder: nearly free
      return Math.max(0, badnessRatio - 1.0) * 6;
    }
    // Macro unfilled space slack: penalize steeply to prevent white rivers
    const excessRatio = Math.max(0, badnessRatio - NEAR_FREE_SPACE_RATIO);
    return 1 + Math.pow(excessRatio / safeGentleSpan, 2.6) * 70;
  };

  /**
   * A last line that holds only a sliver of the measure leaves a hole at the end of the
   * paragraph. Graded rather than all-or-nothing, and never charged when the whole
   * paragraph is one line (nothing can be moved down onto it).
   */
  const shortLastLinePenalty = (i: number, j: number, width: number): number => {
    if (i === 0 || j !== n) return 0;
    const short = (SHORT_LAST_LINE_FILL - width / targetWidth) / SHORT_LAST_LINE_FILL;
    return short > 0 ? short * short * SHORT_LAST_LINE_DEMERIT : 0;
  };

  // Fitness classes (as in TeX): how much a line has to stretch, from its slack before
  // stretching. Neighbouring lines more than one class apart read as loose next to tight,
  // so the DP state is (break, class of the line ending there, whether its last word used
  // an alternate when alternates are active). State FREE starts the paragraph and follows
  // a forced break: no neighbour to match.
  const trackEndAlt = prefAlternate[n]! > 0 && maxAlternatesPerLine > 0;
  const ALT_STATES = trackEndAlt ? 2 : 1;
  const FREE = FITNESS_CLASSES * ALT_STATES;
  const S = FREE + 1;
  const fitnessOf = (slack: number): number => {
    const f = slack / targetWidth;
    let c = 0;
    while (c < FITNESS_BOUNDS.length && f >= FITNESS_BOUNDS[c]!) c++;
    return c;
  };

  const dp = new Float64Array((n + 1) * S).fill(Infinity);
  const prevBreak = new Int32Array((n + 1) * S).fill(-1);
  const prevState = new Int32Array((n + 1) * S).fill(-1);
  const lineMeta = new Array<{
    /** null for plain lines: rebuilt from `slack` (the allocation budget) for the winning lines only */
    selectedOptions: Array<StretchOption | null> | null;
    slack: number;
    stretchedLineWidth: number;
    extraWordSpacing: number;
    spaceRatio: number;
    isLastLine: boolean;
    hangStart: number;
    hangEnd: number;
    forbidLastAlternate?: boolean;
  } | null>((n + 1) * S).fill(null);

  dp[FREE] = 0;
  // Best way to reach break i for a line of fitness class c, split by whether predecessor used a line-end alternate
  const reachCost0 = new Float64Array(FITNESS_CLASSES);
  const reachState0 = new Int32Array(FITNESS_CLASSES);
  const reachCost1 = new Float64Array(FITNESS_CLASSES);
  const reachState1 = new Int32Array(FITNESS_CLASSES);
  const reachCostAny = new Float64Array(FITNESS_CLASSES);
  const reachStateAny = new Int32Array(FITNESS_CLASSES);

  for (let i = 0; i < n; i++) {
    let anyState = false;
    let freeCost = Infinity;
    let freeState = -1;
    for (let c = 0; c < S; c++) {
      const v = dp[i * S + c]!;
      if (v < freeCost) {
        freeCost = v;
        freeState = c;
      }
      if (v !== Infinity) anyState = true;
    }
    if (!anyState) continue;
    const hangStart = hangStartOf(i);
    for (let c = 0; c < FITNESS_CLASSES; c++) {
      reachCost0[c] = Infinity;
      reachCost1[c] = Infinity;
      reachCostAny[c] = Infinity;
      for (let pc = 0; pc < S; pc++) {
        const v = dp[i * S + pc]!;
        if (v === Infinity) continue;
        const prevFit = pc === FREE ? FREE : pc < FITNESS_CLASSES ? pc : pc - FITNESS_CLASSES;
        const jump = prevFit === FREE ? 0 : Math.abs(c - prevFit) - 1;
        const cost = v + (jump > 0 ? jump * ADJACENT_FITNESS_DEMERIT : 0);
        const prevEndAlt = pc !== FREE && pc >= FITNESS_CLASSES;
        if (prevEndAlt) {
          if (cost < reachCost1[c]!) {
            reachCost1[c] = cost;
            reachState1[c] = pc;
          }
        } else {
          if (cost < reachCost0[c]!) {
            reachCost0[c] = cost;
            reachState0[c] = pc;
          }
        }
        if (cost < reachCostAny[c]!) {
          reachCostAny[c] = cost;
          reachStateAny[c] = pc;
        }
      }
    }

    for (let j = i + 1; j <= n; j++) {
      const wordCount = j - i;
      const gaps = wordCount - 1;
      const baseWordsW = prefW[j]! - prefW[i]!;
      // Width inside the measure: hanging punctuation sits outside it
      const fullLineW = baseWordsW + (prefGap[j - 1]! - prefGap[i]!) - hangStart;

      // Soft-wrap invariant: multi-word lines must fit within targetWidth - 0.5 once their
      // spaces are compressed as far as allowed (last lines may sit up to targetWidth + 0.5).
      // The bound with the widest possible end hang and the tightest spaces only grows with j
      // (a word adds more than its gap can give up), so past it no line fits.
      if (wordCount > 1 && fullLineW - maxHangEnd - gaps * shrinkPerGap > targetWidth + 0.5) {
        break;
      }

      // A line ending at a forced break (<br>) is laid out like a paragraph's last line
      const forcedBreak = words[j - 1]!.forcedBreakAfter === true;
      const isLastLine = j === n || forcedBreak;
      // Only a justified line reaches the end edge
      const hangEnd = isLastLine ? 0 : hangEndOf(j - 1);
      const baseLineW = fullLineW - hangEnd;
      // Too wide at natural spacing: only a justified line may tighten its spaces to fit;
      // a last/single line gets +0.5px tolerance so shrink-to-fit boxes never split into 2 lines.
      const overflow = baseLineW - (targetWidth - COMPRESS_MARGIN);
      const compressed = wordCount > 1 && baseLineW > targetWidth - 0.5;
      if (
        isLastLine
          ? wordCount > 1 && baseLineW > targetWidth + 0.5
          : compressed && overflow > gaps * shrinkPerGap
      ) {
        if (forcedBreak) break;
        continue;
      }
      if (isLastLine) {
        // Discourage single-word orphan/widow runts on the final line when avoidable
        const widowPenalty =
          j === n && wordCount === 1 && n >= 5 && baseLineW < targetWidth * 0.38
            ? 55
            : 0;
        const cost = freeCost + 8 + widowPenalty + shortLastLinePenalty(i, j, baseLineW);
        const at = j * S + FREE;
        if (cost < dp[at]!) {
          dp[at] = cost;
          prevBreak[at] = i;
          prevState[at] = freeState;
          lineMeta[at] = {
            selectedOptions: new Array<StretchOption | null>(wordCount).fill(null),
            slack: 0,
            stretchedLineWidth: baseLineW,
            extraWordSpacing: 0,
            spaceRatio: 1,
            isLastLine: true,
            hangStart,
            hangEnd: 0,
          };
        }
        if (forcedBreak) break; // no line may run past a forced break
        continue;
      }

      const slack = targetWidth - baseLineW;
      const fitness = fitnessOf(slack);
      const base0 = reachCost0[fitness]!;
      const base1 = reachCost1[fitness]!;
      const baseAny = reachCostAny[fitness]!;
      if (baseAny === Infinity) continue;
      const at0 = j * S + fitness;
      const at1 = trackEndAlt ? j * S + FITNESS_CLASSES + fitness : -1;

      if (compressed) {
        // No kashida on a line that is already too long: its spaces give up the overflow
        const extraWordSpacing = -overflow / gaps;
        const spaceRatio = spaceWidth > 0 ? (spaceWidth + extraWordSpacing) / spaceWidth : 1;
        const totalCost = baseAny + 8 + compressCost(1 - spaceRatio) + shortfallCost(0);
        if (totalCost < dp[at0]!) {
          dp[at0] = totalCost;
          prevBreak[at0] = i;
          prevState[at0] = reachStateAny[fitness]!;
          lineMeta[at0] = {
            selectedOptions: new Array<StretchOption | null>(wordCount).fill(null),
            slack,
            stretchedLineWidth: baseLineW,
            extraWordSpacing,
            spaceRatio,
            isLastLine: false,
            hangStart,
            hangEnd,
          };
        }
        continue;
      }

      // Kashida may run past the measure by what the spaces give up nearly free (an
      // overshooting line is set COMPRESS_MARGIN under the measure, not 0.5)
      const gentle = gaps * gentlePerGap;
      const budget = gentle > 0 ? slack + gentle - (COMPRESS_MARGIN - 0.5) : slack;

      // Exact pruning: even with every word at its widest option (as far as the soft-wrap
      // margin allows) and the lowest possible penalties, this line cannot beat the best
      // way found so far to reach j, so the full allocation is skipped. (A residual below
      // zero costs at least nothing, so the bound clamps it there.)
      const maxAdded =
        budget <= 0.5 ? 0 : Math.min(budget - 0.5, prefMaxDelta[j]! - prefMaxDelta[i]!);
      const lineLowerBound =
        8 +
        residualBadness(Math.max(0, slack - maxAdded), gaps) +
        shortfallCost(maxAdded) +
        (prefNegPenalty[j]! - prefNegPenalty[i]!) * 0.35;
      const lastCanAlt = trackEndAlt && wordAltIdx[j - 1]! !== -1;
      if (!lastCanAlt) {
        if (baseAny + lineLowerBound >= dp[at0]!) continue;
      } else if (
        baseAny + lineLowerBound >= dp[at0]! &&
        base0 + lineLowerBound >= dp[at1]! &&
        base1 + CONSECUTIVE_END_ALT_DEMERIT + lineLowerBound >= dp[at1]!
      ) {
        continue;
      }

      const scoreLine = (addedW: number, optPenaltySum: number) => {
        const stretchedLineWidth = baseLineW + addedW;
        // Past the soft-wrap margin, the spaces take up the overshoot
        const overshoot = stretchedLineWidth > targetWidth - 0.5;
        const residual = overshoot
          ? targetWidth - COMPRESS_MARGIN - stretchedLineWidth
          : Math.max(0, targetWidth - stretchedLineWidth);
        const extraWordSpacing = gaps > 0 ? residual / gaps : 0;
        const spaceRatio =
          gaps > 0 && spaceWidth > 0
            ? (spaceWidth + extraWordSpacing) / spaceWidth
            : 1;
        let badness = overshoot ? compressCost(1 - spaceRatio) : residualBadness(residual, gaps);
        // Weight Kashida usage gently so stretching via Kashida is strongly preferred over wide spaces
        badness += optPenaltySum * 0.35;
        badness += shortfallCost(addedW);
        return { stretchedLineWidth, extraWordSpacing, spaceRatio, lineCost: badness + 8 };
      };

      let selectedOptions: Array<StretchOption | null> | null = null;
      let addedWidth: number;
      let optionPenaltySum: number;
      let usedLastAlt = false;
      const altCount = prefAlternate[j]! - prefAlternate[i]!;
      const multiAlt = altCount > 0 && prefMultiAlt[j]! - prefMultiAlt[i]! > 0;
      if (altCount === 0) {
        const sumSatDelta = prefSatDelta[j]! - prefSatDelta[i]!;
        if (budget > 0.5 && sumSatDelta <= budget - 0.5 - 1e-9) {
          addedWidth = sumSatDelta;
          const adjCount = j - i > 1 ? prefSatAdj[j]! - prefSatAdj[i + 1]! : 0;
          optionPenaltySum =
            prefSatPenalty[j]! - prefSatPenalty[i]! + adjacentPenalty * adjCount;
        } else {
          allocatePlainLine(words, i, j, budget, adjacentPenalty);
          addedWidth = plainAdded;
          optionPenaltySum = plainPenalty;
        }
      } else if (!multiAlt) {
        allocateSingleAltLine(
          words,
          wordAltIdx,
          i,
          j,
          budget,
          maxAlternatesPerLine,
          adjacentPenalty,
          false
        );
        addedWidth = plainAdded;
        optionPenaltySum = plainPenalty;
        usedLastAlt = lastCanAlt && plainSel[wordCount - 1]! === wordAltIdx[j - 1]!;
      } else {
        const allocation = allocateLineOptions(
          words.slice(i, j),
          budget,
          maxAlternatesPerLine,
          adjacentPenalty,
          false
        );
        selectedOptions = allocation.selectedOptions;
        addedWidth = allocation.addedWidth;
        optionPenaltySum = allocation.optionPenaltySum;
        usedLastAlt = lastCanAlt && isAlternate(selectedOptions[wordCount - 1]);
      }

      const res = scoreLine(addedWidth, optionPenaltySum);
      if (!usedLastAlt) {
        const totalCost = baseAny + res.lineCost;
        if (totalCost < dp[at0]!) {
          dp[at0] = totalCost;
          prevBreak[at0] = i;
          prevState[at0] = reachStateAny[fitness]!;
          lineMeta[at0] = {
            selectedOptions,
            slack: budget,
            stretchedLineWidth: res.stretchedLineWidth,
            extraWordSpacing: res.extraWordSpacing,
            spaceRatio: res.spaceRatio,
            isLastLine: false,
            hangStart,
            hangEnd,
          };
        }
      } else {
        const cost0 = base0 + res.lineCost;
        const cost1 = base1 + CONSECUTIVE_END_ALT_DEMERIT + res.lineCost;
        const totalCost1 = cost0 <= cost1 ? cost0 : cost1;
        if (totalCost1 < dp[at1]!) {
          dp[at1] = totalCost1;
          prevBreak[at1] = i;
          prevState[at1] = cost0 <= cost1 ? reachState0[fitness]! : reachState1[fitness]!;
          lineMeta[at1] = {
            selectedOptions,
            slack: budget,
            stretchedLineWidth: res.stretchedLineWidth,
            extraWordSpacing: res.extraWordSpacing,
            spaceRatio: res.spaceRatio,
            isLastLine: false,
            hangStart,
            hangEnd,
          };
        }

        if (baseAny + STAGGER_ALT_COST + lineLowerBound < dp[at0]!) {
          let altSelected: Array<StretchOption | null> | null = null;
          let altAdded: number;
          let altPenalty: number;
          if (!multiAlt) {
            allocateSingleAltLine(
              words,
              wordAltIdx,
              i,
              j,
              budget,
              maxAlternatesPerLine,
              adjacentPenalty,
              true
            );
            altAdded = plainAdded;
            altPenalty = plainPenalty;
          } else {
            const allocation = allocateLineOptions(
              words.slice(i, j),
              budget,
              maxAlternatesPerLine,
              adjacentPenalty,
              true
            );
            altSelected = allocation.selectedOptions;
            altAdded = allocation.addedWidth;
            altPenalty = allocation.optionPenaltySum;
          }
          const resAlt = scoreLine(altAdded, altPenalty);
          const staggerTotal = baseAny + resAlt.lineCost + STAGGER_ALT_COST;
          if (staggerTotal < dp[at0]!) {
            dp[at0] = staggerTotal;
            prevBreak[at0] = i;
            prevState[at0] = reachStateAny[fitness]!;
            lineMeta[at0] = {
              selectedOptions: altSelected,
              slack: budget,
              stretchedLineWidth: resAlt.stretchedLineWidth,
              extraWordSpacing: resAlt.extraWordSpacing,
              spaceRatio: resAlt.spaceRatio,
              isLastLine: false,
              hangStart,
              hangEnd,
              forbidLastAlternate: true,
            };
          }
        }
      }
    }
  }

  const lines: LineLayout[] = [];
  let curr = n;
  let state = FREE;
  while (curr > 0 && prevBreak[curr * S + state] !== -1) {
    const at = curr * S + state;
    const start = prevBreak[at]!;
    const meta = lineMeta[at]!;
    let selectedOptions = meta.selectedOptions;
    if (!selectedOptions) {
      if (prefAlternate[curr]! - prefAlternate[start]! === 0) {
        allocatePlainLine(words, start, curr, meta.slack, adjacentPenalty);
      } else {
        allocateSingleAltLine(
          words,
          wordAltIdx,
          start,
          curr,
          meta.slack,
          maxAlternatesPerLine,
          adjacentPenalty,
          meta.forbidLastAlternate ?? false
        );
      }
      selectedOptions = [];
      for (let k = 0; k < curr - start; k++) {
        const sel = plainSel[k]!;
        selectedOptions.push(sel >= 0 ? words[start + k]!.options[sel]! : null);
      }
    }
    const line: LineLayout = {
      words: words.slice(start, curr),
      selectedOptions,
      stretchedLineWidth: meta.stretchedLineWidth,
      extraWordSpacing: meta.extraWordSpacing,
      spaceRatio: meta.spaceRatio,
      isLastLine: meta.isLastLine,
    };
    if (meta.hangStart > 0) line.hangStart = meta.hangStart;
    if (meta.hangEnd > 0) line.hangEnd = meta.hangEnd;
    lines.push(line);
    state = prevState[at]!;
    curr = start;
  }

  lines.reverse();
  return lines;
}
