import { COMBINING_MARK_RE, DUAL_JOIN, RIGHT_JOIN, hasArabicLetter } from '../arabic/joining';
import { BREAKABLE_SPACE_RE, distributeInsertions } from '../text/fragments';
import {
  findBestKashidaSlot,
  findKashidaSlots,
  injectTatweels,
  type KashidaSlot,
} from '../arabic/naskh-rules';
import { edgeDirection, hangableRuns, type HangContext } from '../text/punctuation';
import type {
  JustifyOptions,
  PreparedParagraph,
  PreparedWord,
  StretchOption,
} from '../types';
import type { StyleProfile, TextMeasurer } from './measurer';

export interface StretchCandidate {
  /** String to measure for width calibration */
  measureText: string;
  penalty: number;
  quotaGroup?: string;
  /** Optional step index (1..k) for Tatweel monotonicity guard */
  stepIndex?: number;
  /** Kashida slot quality (1 best) for Tatweel candidates; prices the measured width */
  tier?: 1 | 2 | 3;
  kind: 'tatweel' | 'feature';
  renderVisual: (rawWord: string) => string | HTMLElement;
}

export interface StretchProvider {
  getCandidates(word: string): StretchCandidate[];
}

export interface StyledTokenFragment {
  text: string;
  profile: StyleProfile;
  /** Fixed advance for atomic (text-less) inline elements; `text` is then a placeholder */
  fixedWidth?: number;
}

export interface StyledTokenInput {
  raw: string;
  profile: StyleProfile;
  /**
   * Pieces of a word that spans several inline elements (concatenated texts === raw).
   * Omit for a single uniformly styled piece.
   */
  fragments?: StyledTokenFragment[];
  /** A forced line break (`<br>`) follows this word */
  forcedBreakAfter?: boolean;
  /** Style of the space after this word when not the container's (e.g. between two bold words) */
  spaceProfile?: StyleProfile;
}

/** Penalty of the n-th Tatweel unit at a slot of the given tier (convex: grows per unit). */
function stepPenalty(tier: 1 | 2 | 3, step: number): number {
  if (step === 1) return tier === 1 ? 1.0 : tier === 2 ? 2.0 : 3.5;
  if (step === 2) return tier === 1 ? 3.0 : tier === 2 ? 4.5 : 7.0;
  const base3 = tier === 1 ? 6.0 : tier === 2 ? 8.5 : 12.0;
  return step === 3 ? base3 : base3 + (step - 3) * 6.0;
}

function computeRoundRobinPenalty(tier: 1 | 2 | 3, count: number): number {
  let total = 0;
  for (let step = 1; step <= count; step++) total += stepPenalty(tier, step);
  return total;
}

/**
 * Width of the reference Tatweel the penalty table was tuned on (Amiri's U+0640), in em.
 * Fonts draw U+0640 anywhere from ~0.08em to ~0.29em wide, so penalties and the per-word
 * limit work on measured width instead of on Tatweel counts.
 */
export const REFERENCE_TATWEEL_EM = 0.18;

/** Default per-word Kashida elongation limit, in em. */
export const DEFAULT_MAX_KASHIDA_EM = 1.25;
/** Per-word cap when `stretchStyle` is 'expansive': longer elongations are the point. */
export const EXPANSIVE_MAX_KASHIDA_EM = 2;

/** Narrowest Tatweel seen across fonts, in em (Sakkal Majalla ~0.037em; Readex Pro/Cairo ~0.076em). */
const NARROWEST_TATWEEL_EM = 0.036;
/** Default hard ceiling on U+0640 per word when callers use `createTatweelProvider()` directly. */
export const DEFAULT_MAX_TATWEELS = 16;
/** Bounds the batch size when a large em limit is requested (covers 2em even in ~0.037em Tatweels). */
const MAX_DERIVED_TATWEELS = 60;

/**
 * Minimum excess first-step width jump (`Δ1 - Δ2`, in em) to treat a slot as breaking a
 * font ligature or tight vertical stack. Below this, normal GPOS kerning release is ignored.
 */
export const LIGATURE_JUMP_MIN_EM = 0.08;
/** First-step increment must also exceed `Δ2 * LIGATURE_JUMP_RATIO` to flag a ligature break. */
export const LIGATURE_JUMP_RATIO = 1.5;
/** Penalty surcharge when a word has no clean fallback slot and would break a ligature. */
export const LIGATURE_BREAK_PENALTY = 12;

/**
 * Fonts where flat horizontal U+0640 Tatweels break legibility:
 * - Sloped Nastaliq / Shekasteh styles (Nastaliq, Gulzar, Farisi, Urdu Typesetting) whose
 *   diagonal cascades are torn apart by flat horizontal bars.
 * - Toothless-Sin Ruqʿah styles (Waseem, Rakkas) where a horizontal Tatweel becomes
 *   visually indistinguishable from toothless س / ش even in Arabic prose.
 * Skip U+0640 Tatweel elongation for these families and fall back to word spacing
 * (OpenType alternate features such as jalt/swsh remain available if enabled).
 */
const TATWEEL_INCOMPATIBLE_FONT_RE =
  /nasta['’ʻʿ]?l(?:ee|i|ī)q(?:ue)?|shekasteh|gulzar|farisi|urdu\s+typesetting|waseem|rakkas/i;

export function isTatweelIncompatibleFont(fontFamily: string): boolean {
  return TATWEEL_INCOMPATIBLE_FONT_RE.test(fontFamily);
}

/**
 * Detects whether inserting the first Tatweel (`Δ1 = w(1) - w(0)`) jumps disproportionately
 * more than the second Tatweel (`Δ2 = w(2) - w(1)`), indicating a broken font ligature
 * (e.g. `في`, `لم`, `صر`, `محمد` in traditional Naskh fonts).
 */
export function isLigatureBreakJump(
  delta1: number,
  delta2: number,
  emPx: number
): boolean {
  if (delta2 <= 0) return false;
  const excess = delta1 - delta2;
  return (
    excess >= Math.max(0.5, emPx * LIGATURE_JUMP_MIN_EM) &&
    delta1 >= delta2 * LIGATURE_JUMP_RATIO
  );
}

/**
 * Penalty for elongating a word by `units` reference Tatweels: the count-based penalty
 * ladder, linearly interpolated between whole units, so it stays convex and two fonts pay
 * the same for the same added width.
 */
export function tatweelWidthPenalty(tier: 1 | 2 | 3, units: number): number {
  if (units <= 0) return 0;
  const whole = Math.floor(units);
  return computeRoundRobinPenalty(tier, whole) + (units - whole) * stepPenalty(tier, whole + 1);
}

/**
 * Expansive style ladder: a fixed cost to start elongating a word (cheaper in better
 * slots), then near-linear per unit, turning convex only past ~3 reference Tatweels. The
 * line allocator therefore lengthens words it already stretches before opening new
 * ones: a few long kashidas per line, as in classical book setting, instead of the
 * default ladder's thin spread of one-unit kashidas across every word.
 */
export function expansiveTatweelPenalty(tier: 1 | 2 | 3, units: number): number {
  if (units <= 0) return 0;
  const start = tier === 1 ? 3 : tier === 2 ? 4.5 : 7;
  const over = Math.max(0, units - 3);
  return start + units * 1.2 + over * over * 0.5;
}

/**
 * Generates v1 U+0640 Tatweel stretch candidates for eligible Arabic words.
 * Uses convex incremental step penalties so 1-tatweel elongations distribute
 * round-robin across eligible words on a line before stacking 2 or 3 tatweels.
 */
function buildTatweelCandidates(
  word: string,
  slot: KashidaSlot,
  capped: number
): StretchCandidate[] {
  const candidates: StretchCandidate[] = [];
  for (let k = 1; k <= capped; k++) {
    const stretched = injectTatweels(word, slot.insertAt, k);
    const penalty = computeRoundRobinPenalty(slot.tier, k);
    candidates.push({
      measureText: stretched,
      penalty,
      stepIndex: k,
      tier: slot.tier,
      kind: 'tatweel',
      renderVisual: () => stretched,
    });
  }
  return candidates;
}

export function createTatweelProvider(maxTatweels = DEFAULT_MAX_TATWEELS): StretchProvider {
  const capped = Math.max(0, Math.floor(maxTatweels));
  return {
    getCandidates(word: string): StretchCandidate[] {
      if (capped === 0) return [];
      const slot = findBestKashidaSlot(word);
      if (!slot) return [];
      return buildTatweelCandidates(word, slot, capped);
    },
  };
}

/**
 * v2 extensibility provider: offers one feature-alternate candidate per Arabic word,
 * enabling an explicit OpenType feature tag on the whole word. The variant may act on
 * any letter (medial Kaf, a lengthened connection, a final bowl); whether it is kept
 * is decided later by measured width alone.
 */
export function createFeatureProvider(featureTag: string): StretchProvider {
  return {
    getCandidates(word: string): StretchCandidate[] {
      if (!hasArabicLetter(word)) return [];
      return [
        {
          measureText: word,
          penalty: 1.8,
          quotaGroup: 'alternate',
          kind: 'feature',
          renderVisual: (rawWord: string) => {
            const span = document.createElement('span');
            span.style.fontFeatureSettings = `"${featureTag}" 1`;
            span.textContent = rawWord;
            return span;
          },
        },
      ];
    },
  };
}

/** True when the given settings explicitly turn `tag` off (e.g. `"jalt" 0` or `"jalt" off`). */
export function isFeatureDisabled(settings: string, tag: string): boolean {
  return new RegExp(`["']${tag}["']\\s+(?:0|off)(?![\\w.])`).test(settings);
}

/** The author's CSS turned this feature off somewhere in the word: never override it. */
function featureDisabledFor(token: StyledTokenInput, tag: string): boolean {
  if (isFeatureDisabled(token.profile.fontFeatureSettings, tag)) return true;
  return (token.fragments ?? []).some((f) =>
    isFeatureDisabled(f.profile.fontFeatureSettings, tag)
  );
}

/** Normalizes `alternateFeatures` (one tag or a priority list) to a de-duplicated tag list. */
export function normalizeAlternateFeatures(value: string | string[] | undefined): string[] {
  const list = Array.isArray(value) ? value : value ? [value] : [];
  return Array.from(new Set(list.map((t) => t.trim()).filter(Boolean)));
}

/** Appends `"tag" 1` to existing feature settings instead of replacing them. */
export function mergeFeatureSettings(base: string, tag: string): string {
  const addition = `"${tag}" 1`;
  return !base || base === 'normal' ? addition : `${base}, ${addition}`;
}

interface MeasureUnit {
  text: string;
  profile: StyleProfile;
  fixedWidth?: number;
}

const ZWJ = '\u200D';
const TATWEEL = '\u0640';

/** Last (or first) letter of a piece, skipping combining marks. */
function edgeLetter(text: string, fromEnd: boolean): string {
  const chars = Array.from(text);
  if (fromEnd) chars.reverse();
  return chars.find((c) => !COMBINING_MARK_RE.test(c)) ?? '';
}

/**
 * Whether the browser joins the letters across this fragment boundary. Only then does
 * piecewise measurement need ZWJs: forcing a join where none happens (قريش before a `[36]`
 * footnote) measures a medial شـ instead of the final ش and under-measures the word.
 */
function joinsAcross(before: string, after: string): boolean {
  const a = edgeLetter(before, true);
  const b = edgeLetter(after, false);
  const leftJoining = DUAL_JOIN.has(a) || a === TATWEEL;
  const rightJoining = DUAL_JOIN.has(b) || RIGHT_JOIN.has(b) || b === TATWEEL;
  return leftJoining && rightJoining;
}

/** True when the word must be measured piecewise (mixed styles or atomic pieces). */
const LAST_LETTER_RE = /\p{L}(?=[^\p{L}]*$)/u;
const ARABIC_SCRIPT_RE = /\p{Script=Arabic}/u;

/**
 * `raw` from its last letter on (`Knuth–Plass` -> `s`, `(1.25em).` -> `m).`) when that letter
 * is not Arabic: the script the gap after the word is set in. '' for Arabic or letterless words.
 */
export function nonArabicTail(raw: string): string {
  const m = LAST_LETTER_RE.exec(raw);
  if (!m || ARABIC_SCRIPT_RE.test(m[0])) return '';
  return raw.slice(m.index);
}

function isMixed(token: StyledTokenInput): boolean {
  const frags = token.fragments;
  if (!frags || frags.length <= 1) return false;
  return frags.some(
    (f) =>
      f.fixedWidth !== undefined ||
      f.profile.styleSignature !== token.profile.styleSignature
  );
}

/**
 * Prepares per-token styled words (respecting inline bold/link/feature overrides),
 * batching measurements per distinct StyleProfile and applying the monotonicity guard.
 * Words spanning differently styled elements are measured piece by piece; neighbouring
 * text pieces get a zero-width joiner so letters keep their joined (medial/final) forms.
 */
export function prepareStyledTokens(
  tokens: StyledTokenInput[],
  rootProfile: StyleProfile,
  measurer: TextMeasurer,
  options?: JustifyOptions
): PreparedParagraph {
  if (tokens.length === 0) {
    return {
      words: [],
      spaceWidth: 4,
      styleSignature: rootProfile.styleSignature,
    };
  }

  const expansive = options?.stretchStyle === 'expansive';
  const maxKashidaEm = Math.max(
    0,
    options?.maxKashidaWidth ??
      (options?.stretchStyle === 'expansive' ? EXPANSIVE_MAX_KASHIDA_EM : DEFAULT_MAX_KASHIDA_EM)
  );
  // Candidates are generated before anything is measured, so the count must cover the em
  // limit in the narrowest Tatweel; a fixed 16 stopped narrow-Tatweel fonts near 1.25em.
  const maxTatweels =
    options?.maxTatweelsPerWord ??
    Math.min(
      MAX_DERIVED_TATWEELS,
      Math.max(DEFAULT_MAX_TATWEELS, Math.round(maxKashidaEm / NARROWEST_TATWEEL_EM))
    );
  const tatweelProvider = createTatweelProvider(maxTatweels);
  // Developer-specified feature alternates, in priority order (e.g. jalt > cswh > swsh)
  const featureTags = normalizeAlternateFeatures(options?.alternateFeatures);
  const featureProviders = featureTags.map((tag) => createFeatureProvider(tag));
  const hanging = options?.hangingPunctuation !== false;

  const candidateCache = new Map<
    string,
    {
      tatweel: StretchCandidate[];
      /** One entry per feature tag (same order); each holds 0 or 1 candidate */
      feature: StretchCandidate[][];
    }
  >();

  const profileGroups = new Map<
    string,
    { profile: StyleProfile; strings: Set<string> }
  >();
  const featureProfiles = new Map<string, StyleProfile>();

  function ensureGroup(p: StyleProfile) {
    let g = profileGroups.get(p.styleSignature);
    if (!g) {
      g = { profile: p, strings: new Set() };
      profileGroups.set(p.styleSignature, g);
    }
    return g;
  }

  function featureProfileOf(p: StyleProfile, tag: string): StyleProfile {
    const key = `${p.styleSignature}|feat:${tag}`;
    let fp = featureProfiles.get(key);
    if (!fp) {
      fp = {
        ...p,
        fontFeatureSettings: mergeFeatureSettings(p.fontFeatureSettings, tag),
        styleSignature: key,
        needsDomSandbox: true,
      };
      featureProfiles.set(key, fp);
    }
    return fp;
  }

  /** Splits `text` (raw with insertions) into measurable units for this token. */
  function unitsFor(
    token: StyledTokenInput,
    text: string,
    featureTag: string | null
  ): MeasureUnit[] {
    const prof = (p: StyleProfile) =>
      featureTag ? featureProfileOf(p, featureTag) : p;
    if (!isMixed(token)) {
      return [{ text, profile: prof(token.profile) }];
    }
    const frags = token.fragments!;
    const pieces = distributeInsertions(
      frags.map((f) => f.text),
      text
    );
    return frags.map((f, idx) => {
      if (f.fixedWidth !== undefined) {
        return { text: f.text, profile: f.profile, fixedWidth: f.fixedWidth };
      }
      const prevText =
        idx > 0 &&
        frags[idx - 1]!.fixedWidth === undefined &&
        joinsAcross(pieces[idx - 1]!, pieces[idx]!);
      const nextText =
        idx < frags.length - 1 &&
        frags[idx + 1]!.fixedWidth === undefined &&
        joinsAcross(pieces[idx]!, pieces[idx + 1]!);
      return {
        text: (prevText ? ZWJ : '') + pieces[idx]! + (nextText ? ZWJ : ''),
        profile: prof(f.profile),
      };
    });
  }

  function request(units: MeasureUnit[]): void {
    for (const u of units) {
      if (u.fixedWidth === undefined) ensureGroup(u.profile).strings.add(u.text);
    }
  }

  // Canvas shapes a space under the default script even between Arabic letters, while the
  // browser lays it out as part of the Arabic run. Fonts that pick the space glyph per script
  // then disagree: Aref Ruqaa's `locl` widens the space for Latin only (0.146em -> 0.333em),
  // so Canvas reported more than twice the real gap and every line broke too early. The
  // space probes therefore always go through the DOM sandbox (one small batch per style).
  const inDom = (p: StyleProfile): StyleProfile =>
    p.needsDomSandbox
      ? p
      : { ...p, needsDomSandbox: true, styleSignature: `${p.styleSignature}|dom` };
  const spaceProfile = inDom(rootProfile);
  const spaceGroup = ensureGroup(spaceProfile);
  // Measure against 2 * 'ا' rather than 'اا': fonts like Mirza (+0.84px at 21px) and Gulzar
  // (-0.43px) apply GPOS pair kerning between adjacent Alefs.
  spaceGroup.strings.add('ا ا');
  spaceGroup.strings.add('ا');
  spaceGroup.strings.add(' ');

  // Gaps that differ from the container's space get their own probe: (a) the gap after a word
  // takes the script of the word's last letter (Chromium), so after a Latin word Aref Ruqaa
  // sets the wide Latin space, 4px more per gap than the Arabic probe; (b) a gap inside
  // `<b>` is the bold space (Alyamama: 0.3px wider), and two of them overflowed a line.
  const gapProbes = tokens.map((token) => {
    const tail = nonArabicTail(token.raw);
    const own =
      token.spaceProfile && token.spaceProfile.styleSignature !== rootProfile.styleSignature
        ? inDom(token.spaceProfile)
        : null;
    if (!tail && !own) return null;
    const group = own ? ensureGroup(own) : spaceGroup;
    const lead = tail || 'ا';
    group.strings.add(`${lead} ا`);
    group.strings.add(lead);
    group.strings.add('ا');
    return { signature: group.profile.styleSignature, lead };
  });

  /**
   * Hangable punctuation of a token, measured on its own (punctuation never joins) in the
   * style of the fragment holding it. A run split across fragments or touching an atomic
   * element does not hang.
   */
  function hangUnits(
    token: StyledTokenInput,
    context: HangContext
  ): { lead?: MeasureUnit; trail?: MeasureUnit } {
    const { lead, trail } = hangableRuns(token.raw, context);
    if (!lead && !trail) return {};
    const frags = token.fragments;
    const first = frags ? frags[0]! : null;
    const last = frags ? frags[frags.length - 1]! : null;
    const out: { lead?: MeasureUnit; trail?: MeasureUnit } = {};
    if (lead && (!first || (first.fixedWidth === undefined && first.text.startsWith(lead)))) {
      out.lead = { text: lead, profile: first ? first.profile : token.profile };
    }
    if (trail && (!last || (last.fixedWidth === undefined && last.text.endsWith(trail)))) {
      out.trail = { text: trail, profile: last ? last.profile : token.profile };
    }
    return out;
  }

  // What lies beyond each word for bidi: the nearest letter or number in the words around it.
  // A forced break ends the search (no context there), as do the paragraph's edges.
  const firstDir = tokens.map((t) => edgeDirection(t.raw, false));
  const lastDir = tokens.map((t) => edgeDirection(t.raw, true));
  const contexts: HangContext[] = tokens.map((_, i) => {
    let after: 'ltr' | 'rtl' | null = null;
    for (let j = i + 1; j < tokens.length && !tokens[j - 1]!.forcedBreakAfter; j++) {
      if ((after = firstDir[j]!)) break;
    }
    let before: 'ltr' | 'rtl' | null = null;
    for (let j = i - 1; j >= 0 && !tokens[j]!.forcedBreakAfter; j--) {
      if ((before = lastDir[j]!)) break;
    }
    return { rtlBefore: before === 'rtl', rtlAfter: after === 'rtl' };
  });

  const plans = tokens.map((token, tokenIdx) => {
    let cands = candidateCache.get(token.raw);
    if (!cands) {
      cands = {
        tatweel: tatweelProvider.getCandidates(token.raw),
        feature: featureProviders.map((fp) => fp.getCandidates(token.raw)),
      };
      candidateCache.set(token.raw, cands);
    }
    const skipTatweel =
      isTatweelIncompatibleFont(token.profile.fontFamily) ||
      (token.fragments ?? []).some((f) => isTatweelIncompatibleFont(f.profile.fontFamily));
    const effectiveCands = skipTatweel ? { ...cands, tatweel: [] } : cands;
    const base = unitsFor(token, token.raw, null);
    const tatweel = effectiveCands.tatweel.map((c) => unitsFor(token, c.measureText, null));
    const feature = effectiveCands.feature.map((list, t) =>
      featureDisabledFor(token, featureTags[t]!)
        ? []
        : list.map((c) => unitsFor(token, c.measureText, featureTags[t]!))
    );
    request(base);
    tatweel.forEach(request);
    feature.forEach((list) => list.forEach(request));
    const hang = hanging ? hangUnits(token, contexts[tokenIdx]!) : null;
    if (hang?.lead) request([hang.lead]);
    if (hang?.trail) request([hang.trail]);
    return { cands: effectiveCands, base, tatweel, feature, hang };
  });

  const widthsBySig = new Map<string, Map<string, number>>();
  for (const [sig, group] of profileGroups) {
    widthsBySig.set(
      sig,
      measurer.measureBatch(Array.from(group.strings), group.profile)
    );
  }

  const widthOf = (units: MeasureUnit[]): number =>
    units.reduce(
      (sum, u) =>
        sum +
        (u.fixedWidth ??
          widthsBySig.get(u.profile.styleSignature)?.get(u.text) ??
          0),
      0
    );

  const rootWidths = widthsBySig.get(spaceProfile.styleSignature)!;
  const pairWithSpace = rootWidths.get('ا ا') ?? 0;
  const singleAlef = rootWidths.get('ا') ?? 0;
  const spaceDiff = pairWithSpace - 2 * singleAlef;
  const spaceWidth =
    spaceDiff > 0.5
      ? spaceDiff
      : (rootWidths.get(' ') ?? 0) > 0
        ? rootWidths.get(' ')!
        : 4;

  function evaluateTatweelLadder(
    baseWidth: number,
    cands: StretchCandidate[],
    measuredWidths: number[],
    emPx: number,
    maxKashidaPx: number,
    extraPenalty = 0
  ): { options: StretchOption[]; ligatureBroken: boolean } {
    // Em-scaled monotonicity floor: catches shrunk/zero-width Tatweels and sub-pixel noise
    // without rejecting ultra-narrow Tatweel glyphs (e.g. Sakkal Majalla at ~0.037em).
    const minStepPx = Math.max(0.25, emPx * 0.02);
    const options: StretchOption[] = [];
    let prevWidth = baseWidth;
    let w1: number | null = null;
    let w2: number | null = null;
    for (let i = 0; i < cands.length; i++) {
      const cand = cands[i]!;
      const measured = measuredWidths[i]!;
      if (measured <= prevWidth + minStepPx) {
        break;
      }
      if (i === 0) w1 = measured;
      else if (i === 1) w2 = measured;
      const deltaWidth = measured - baseWidth;
      if (deltaWidth > maxKashidaPx + 0.01) break;
      prevWidth = measured;
      options.push({
        deltaWidth,
        penalty:
          (cand.tier
            ? (expansive ? expansiveTatweelPenalty : tatweelWidthPenalty)(
                cand.tier,
                deltaWidth / (REFERENCE_TATWEEL_EM * emPx)
              )
            : cand.penalty) + extraPenalty,
        quotaGroup: cand.quotaGroup,
        renderVisual: cand.renderVisual,
      });
    }
    if (w1 !== null && w2 === null && measuredWidths.length >= 2) {
      const second = measuredWidths[1]!;
      if (second > w1 + minStepPx) w2 = second;
    }
    const ligatureBroken =
      w1 !== null && w2 !== null
        ? isLigatureBreakJump(w1 - baseWidth, w2 - w1, emPx)
        : false;
    return { options, ligatureBroken };
  }

  // Detect primary slots that break a font ligature (`Δ1 - Δ2` jump) and measure their
  // second-best slot in one optional extra batch (zero extra work when no break occurs).
  const fallbackGroups = new Map<
    string,
    { profile: StyleProfile; strings: Set<string> }
  >();
  const fallbackPlans = new Map<
    number,
    { cands: StretchCandidate[]; units: MeasureUnit[][] }
  >();
  const primaryBrokenByIdx = new Map<number, boolean>();

  tokens.forEach((token, tokenIdx) => {
    const plan = plans[tokenIdx]!;
    if (plan.cands.tatweel.length < 2) return;
    const emPx = parseFloat(token.profile.fontSize) || 16;
    const minStepPx = Math.max(0.25, emPx * 0.02);
    const baseWidth = widthOf(plan.base);
    const w1 = widthOf(plan.tatweel[0]!);
    const w2 = widthOf(plan.tatweel[1]!);
    if (w1 <= baseWidth + minStepPx || w2 <= w1 + minStepPx) return;
    if (!isLigatureBreakJump(w1 - baseWidth, w2 - w1, emPx)) return;

    primaryBrokenByIdx.set(tokenIdx, true);
    const slots = findKashidaSlots(token.raw, 2);
    const secondSlot = slots[1];
    if (!secondSlot || maxTatweels <= 0) return;

    const cands = buildTatweelCandidates(token.raw, secondSlot, maxTatweels);
    const units = cands.map((c) => unitsFor(token, c.measureText, null));
    for (const unitList of units) {
      for (const u of unitList) {
        if (u.fixedWidth !== undefined) continue;
        let g = fallbackGroups.get(u.profile.styleSignature);
        if (!g) {
          g = { profile: u.profile, strings: new Set() };
          fallbackGroups.set(u.profile.styleSignature, g);
        }
        g.strings.add(u.text);
      }
    }
    fallbackPlans.set(tokenIdx, { cands, units });
  });

  if (fallbackGroups.size > 0) {
    for (const [sig, group] of fallbackGroups) {
      const extraWidths = measurer.measureBatch(
        Array.from(group.strings),
        group.profile
      );
      const existing = widthsBySig.get(sig);
      if (existing) {
        for (const [s, w] of extraWidths) existing.set(s, w);
      } else {
        widthsBySig.set(sig, extraWidths);
      }
    }
  }

  const preparedCache = new Map<string, PreparedWord>();
  const words: PreparedWord[] = [];

  tokens.forEach((token, tokenIdx) => {
    const baseKey = isMixed(token)
      ? token
          .fragments!.map(
            (f) => `${f.fixedWidth ?? ''}\u0001${f.profile.styleSignature}\u0001${f.text}`
          )
          .join('\u0002')
      : `${token.profile.styleSignature}\0${token.raw}`;
    // The same word may hang in one place and not another (see hangableRuns)
    const ctx = contexts[tokenIdx]!;
    const gapProbe = gapProbes[tokenIdx];
    const key = `${baseKey}\u0003${ctx.rtlBefore ? 1 : 0}${ctx.rtlAfter ? 1 : 0}\u0004${gapProbe?.signature ?? ''}`;
    let pw = preparedCache.get(key);
    if (!pw) {
      const plan = plans[tokenIdx]!;
      const baseWidth = widthOf(plan.base);
      const stretchOptions: StretchOption[] = [];

      // Tatweel ladder: limited and priced by measured width (in em of the word's font),
      // not by count, so narrow-Tatweel and wide-Tatweel fonts stretch alike.
      const emPx = parseFloat(token.profile.fontSize) || 16;
      const maxKashidaPx = maxKashidaEm * emPx;
      const primaryWidths = plan.tatweel.map((u) => widthOf(u));
      const primaryBroken = primaryBrokenByIdx.get(tokenIdx) ?? false;
      const fallback = fallbackPlans.get(tokenIdx);

      let chosenOptions: StretchOption[] | null = null;
      if (primaryBroken && fallback) {
        const fbWidths = fallback.units.map((u) => widthOf(u));
        const fbEval = evaluateTatweelLadder(
          baseWidth,
          fallback.cands,
          fbWidths,
          emPx,
          maxKashidaPx
        );
        if (fbEval.options.length > 0 && !fbEval.ligatureBroken) {
          chosenOptions = fbEval.options;
        }
      }

      if (!chosenOptions) {
        const primaryEval = evaluateTatweelLadder(
          baseWidth,
          plan.cands.tatweel,
          primaryWidths,
          emPx,
          maxKashidaPx,
          primaryBroken ? LIGATURE_BREAK_PENALTY : 0
        );
        chosenOptions = primaryEval.options;
      }
      stretchOptions.push(...chosenOptions);

      // Feature alternate: the first tag (in priority order) whose variant really widens
      // the word by more than 1.5px. Swashes that only reshape or even narrow it (e.g. a
      // back-hooking Yaa that tucks under the previous letter) never become options.
      for (let t = 0; t < featureTags.length; t++) {
        const cand = plan.cands.feature[t]![0];
        if (!cand || !plan.feature[t]![0]) continue;
        const measured = widthOf(plan.feature[t]![0]!);
        if (measured <= baseWidth + 1.5) continue;
        const merged = mergeFeatureSettings(
          token.profile.fontFeatureSettings,
          featureTags[t]!
        );
        stretchOptions.push({
          deltaWidth: measured - baseWidth,
          penalty: cand.penalty,
          quotaGroup: cand.quotaGroup,
          featureTag: featureTags[t]!,
          // Keep the word's inherited features active alongside the alternate
          renderVisual: (rawWord: string) => {
            const rendered = cand.renderVisual(rawWord);
            if (typeof rendered !== 'string') {
              rendered.style.fontFeatureSettings = merged;
            }
            return rendered;
          },
        });
        break;
      }

      stretchOptions.sort((a, b) => a.deltaWidth - b.deltaWidth);
      pw = {
        raw: token.raw,
        isArabic: hasArabicLetter(token.raw),
        baseWidth,
        options: stretchOptions,
      };
      if (plan.hang?.lead) pw.hangStart = widthOf([plan.hang.lead]);
      if (plan.hang?.trail) pw.hangEnd = widthOf([plan.hang.trail]);
      if (gapProbe) {
        const widths = widthsBySig.get(gapProbe.signature)!;
        const { lead } = gapProbe;
        const gap =
          (widths.get(`${lead} ا`) ?? 0) -
          (widths.get(lead) ?? 0) -
          (widths.get('ا') ?? 0);
        if (gap > 0.5 && Math.abs(gap - spaceWidth) > 0.05) pw.spaceAfter = gap;
      }
      preparedCache.set(key, pw);
    }
    // The cached word is shared between occurrences; the break flag is per occurrence
    words.push(token.forcedBreakAfter ? { ...pw, forcedBreakAfter: true } : pw);
  });

  return {
    words,
    spaceWidth,
    styleSignature: rootProfile.styleSignature,
  };
}

/**
 * Uniform-style convenience wrapper around `prepareStyledTokens` (single batch call).
 */
export function prepareParagraph(
  text: string,
  profile: StyleProfile,
  measurer: TextMeasurer,
  options?: JustifyOptions
): PreparedParagraph {
  const rawWords = text.split(BREAKABLE_SPACE_RE).filter(Boolean);
  const tokens: StyledTokenInput[] = rawWords.map((raw) => ({ raw, profile }));
  return prepareStyledTokens(tokens, profile, measurer, options);
}
