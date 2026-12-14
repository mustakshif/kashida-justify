import { ARABIC_LETTER_RE, hasArabicLetter, parseClusters } from '../arabic/joining';
import { BREAKABLE_SPACE_RE, distributeInsertions } from '../text/fragments';
import { findBestKashidaSlot, injectTatweels } from '../arabic/naskh-rules';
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
}

const TERMINAL_BOWL_LETTERS = new Set('نيىسشصضقلبتثفك'.split(''));

function computeRoundRobinPenalty(tier: 1 | 2 | 3, count: number): number {
  let total = 0;
  for (let step = 1; step <= count; step++) {
    if (step === 1) {
      total += tier === 1 ? 1.0 : tier === 2 ? 2.0 : 3.5;
    } else if (step === 2) {
      total += tier === 1 ? 3.0 : tier === 2 ? 4.5 : 7.0;
    } else if (step === 3) {
      total += tier === 1 ? 6.0 : tier === 2 ? 8.5 : 12.0;
    } else {
      const base3 = tier === 1 ? 6.0 : tier === 2 ? 8.5 : 12.0;
      total += base3 + (step - 3) * 6.0;
    }
  }
  return total;
}

/**
 * Generates v1 U+0640 Tatweel stretch candidates for eligible Arabic words.
 * Uses convex incremental step penalties so 1-tatweel elongations distribute
 * round-robin across eligible words on a line before stacking 2 or 3 tatweels.
 */
export function createTatweelProvider(maxTatweels = 3): StretchProvider {
  const capped = Math.max(0, Math.floor(maxTatweels));
  return {
    getCandidates(word: string): StretchCandidate[] {
      if (capped === 0) return [];
      const slot = findBestKashidaSlot(word);
      if (!slot) return [];

      const candidates: StretchCandidate[] = [];
      for (let k = 1; k <= capped; k++) {
        const stretched = injectTatweels(word, slot.insertAt, k);
        const penalty = computeRoundRobinPenalty(slot.tier, k);
        candidates.push({
          measureText: stretched,
          penalty,
          stepIndex: k,
          kind: 'tatweel',
          renderVisual: () => stretched,
        });
      }
      return candidates;
    },
  };
}

/**
 * v2 extensibility provider: generates a single terminal-swash candidate for
 * words ending in eligible bowl letters using an explicit OpenType feature tag.
 */
export function createFeatureProvider(featureTag: string): StretchProvider {
  return {
    getCandidates(word: string): StretchCandidate[] {
      if (!hasArabicLetter(word)) return [];
      const clusters = parseClusters(word);
      let lastLetter: string | null = null;
      for (let i = clusters.length - 1; i >= 0; i--) {
        const ch = clusters[i]!.base;
        if (ARABIC_LETTER_RE.test(ch)) {
          lastLetter = ch;
          break;
        }
      }
      if (!lastLetter || !TERMINAL_BOWL_LETTERS.has(lastLetter)) {
        return [];
      }

      return [
        {
          measureText: word,
          penalty: 1.8,
          quotaGroup: 'terminal',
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

/** True when the word must be measured piecewise (mixed styles or atomic pieces). */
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

  const maxTatweels = options?.maxTatweelsPerWord ?? 3;
  const tatweelProvider = createTatweelProvider(maxTatweels);
  const featureTag = options?.terminalFeature;
  const featureProvider = featureTag ? createFeatureProvider(featureTag) : null;

  const candidateCache = new Map<
    string,
    { tatweel: StretchCandidate[]; feature: StretchCandidate[] }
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

  function featureProfileOf(p: StyleProfile): StyleProfile {
    let fp = featureProfiles.get(p.styleSignature);
    if (!fp) {
      fp = {
        ...p,
        fontFeatureSettings: mergeFeatureSettings(p.fontFeatureSettings, featureTag!),
        styleSignature: `${p.styleSignature}|feat:${featureTag}`,
        needsDomSandbox: true,
      };
      featureProfiles.set(p.styleSignature, fp);
    }
    return fp;
  }

  /** Splits `text` (raw with insertions) into measurable units for this token. */
  function unitsFor(
    token: StyledTokenInput,
    text: string,
    feature: boolean
  ): MeasureUnit[] {
    const prof = (p: StyleProfile) => (feature ? featureProfileOf(p) : p);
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
      const prevText = idx > 0 && frags[idx - 1]!.fixedWidth === undefined;
      const nextText =
        idx < frags.length - 1 && frags[idx + 1]!.fixedWidth === undefined;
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

  const rootGroup = ensureGroup(rootProfile);
  rootGroup.strings.add('ا ا');
  rootGroup.strings.add('اا');
  rootGroup.strings.add(' ');

  const plans = tokens.map((token) => {
    let cands = candidateCache.get(token.raw);
    if (!cands) {
      cands = {
        tatweel: tatweelProvider.getCandidates(token.raw),
        feature: featureProvider ? featureProvider.getCandidates(token.raw) : [],
      };
      candidateCache.set(token.raw, cands);
    }
    const base = unitsFor(token, token.raw, false);
    const tatweel = cands.tatweel.map((c) => unitsFor(token, c.measureText, false));
    const feature = cands.feature.map((c) => unitsFor(token, c.measureText, true));
    request(base);
    tatweel.forEach(request);
    feature.forEach(request);
    return { cands, base, tatweel, feature };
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

  const rootWidths = widthsBySig.get(rootProfile.styleSignature)!;
  const pairWithSpace = rootWidths.get('ا ا') ?? 0;
  const pairWithoutSpace = rootWidths.get('اا') ?? 0;
  const spaceDiff = pairWithSpace - pairWithoutSpace;
  const spaceWidth =
    spaceDiff > 0.5
      ? spaceDiff
      : (rootWidths.get(' ') ?? 0) > 0
        ? rootWidths.get(' ')!
        : 4;

  const preparedCache = new Map<string, PreparedWord>();
  const words: PreparedWord[] = [];

  tokens.forEach((token, tokenIdx) => {
    const key = isMixed(token)
      ? token
          .fragments!.map(
            (f) => `${f.fixedWidth ?? ''}\u0001${f.profile.styleSignature}\u0001${f.text}`
          )
          .join('\u0002')
      : `${token.profile.styleSignature}\0${token.raw}`;
    let pw = preparedCache.get(key);
    if (!pw) {
      const plan = plans[tokenIdx]!;
      const baseWidth = widthOf(plan.base);
      const stretchOptions: StretchOption[] = [];

      // Monotonicity guard for Tatweel candidates
      let prevWidth = baseWidth;
      for (let i = 0; i < plan.cands.tatweel.length; i++) {
        const cand = plan.cands.tatweel[i]!;
        const measured = widthOf(plan.tatweel[i]!);
        if (i === 0) {
          if (measured <= baseWidth + 1.0) {
            break;
          }
        } else if (measured <= prevWidth + 0.5) {
          break;
        }
        prevWidth = measured;
        stretchOptions.push({
          deltaWidth: measured - baseWidth,
          penalty: cand.penalty,
          quotaGroup: cand.quotaGroup,
          renderVisual: cand.renderVisual,
        });
      }

      const mergedFeatures = featureTag
        ? mergeFeatureSettings(token.profile.fontFeatureSettings, featureTag)
        : '';
      plan.cands.feature.forEach((cand, i) => {
        const measured = widthOf(plan.feature[i]!);
        if (measured > baseWidth + 1.5) {
          stretchOptions.push({
            deltaWidth: measured - baseWidth,
            penalty: cand.penalty,
            quotaGroup: cand.quotaGroup,
            // Keep the word's inherited features active alongside the terminal feature
            renderVisual: (rawWord: string) => {
              const rendered = cand.renderVisual(rawWord);
              if (typeof rendered !== 'string') {
                rendered.style.fontFeatureSettings = mergedFeatures;
              }
              return rendered;
            },
          });
        }
      });

      stretchOptions.sort((a, b) => a.deltaWidth - b.deltaWidth);
      pw = {
        raw: token.raw,
        isArabic: hasArabicLetter(token.raw),
        baseWidth,
        options: stretchOptions,
      };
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
