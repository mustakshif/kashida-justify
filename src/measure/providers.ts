import { ARABIC_LETTER_RE, hasArabicLetter, parseClusters } from '../arabic/joining';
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

export interface StyledTokenInput {
  raw: string;
  profile: StyleProfile;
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

/**
 * Prepares per-token styled words (respecting inline bold/link/feature overrides),
 * batching measurements per distinct StyleProfile and applying the monotonicity guard.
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
  const featureProvider = options?.terminalFeature
    ? createFeatureProvider(options.terminalFeature)
    : null;

  const candidateCache = new Map<
    string,
    { tatweel: StretchCandidate[]; feature: StretchCandidate[] }
  >();

  // Group strings to measure by StyleProfile signature
  const profileGroups = new Map<
    string,
    { profile: StyleProfile; strings: Set<string>; featureStrings: Set<string> }
  >();

  function ensureGroup(p: StyleProfile) {
    let g = profileGroups.get(p.styleSignature);
    if (!g) {
      g = { profile: p, strings: new Set(), featureStrings: new Set() };
      profileGroups.set(p.styleSignature, g);
    }
    return g;
  }

  const rootGroup = ensureGroup(rootProfile);
  rootGroup.strings.add('ا ا');
  rootGroup.strings.add('اا');
  rootGroup.strings.add(' ');

  for (const token of tokens) {
    const group = ensureGroup(token.profile);
    group.strings.add(token.raw);

    let cands = candidateCache.get(token.raw);
    if (!cands) {
      cands = {
        tatweel: tatweelProvider.getCandidates(token.raw),
        feature: featureProvider ? featureProvider.getCandidates(token.raw) : [],
      };
      candidateCache.set(token.raw, cands);
    }

    for (const c of cands.tatweel) {
      group.strings.add(c.measureText);
    }
    for (const c of cands.feature) {
      group.featureStrings.add(c.measureText);
    }
  }

  const widthsBySig = new Map<string, Map<string, number>>();
  const featureWidthsBySig = new Map<string, Map<string, number>>();

  for (const [sig, group] of profileGroups) {
    widthsBySig.set(
      sig,
      measurer.measureBatch(Array.from(group.strings), group.profile)
    );
    if (
      featureProvider &&
      options?.terminalFeature &&
      group.featureStrings.size > 0
    ) {
      const featureProfile: StyleProfile = {
        ...group.profile,
        fontFeatureSettings: `"${options.terminalFeature}" 1`,
        styleSignature: `${group.profile.styleSignature}|feat:${options.terminalFeature}`,
        needsDomSandbox: true,
      };
      featureWidthsBySig.set(
        sig,
        measurer.measureBatch(Array.from(group.featureStrings), featureProfile)
      );
    }
  }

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

  for (const token of tokens) {
    const key = `${token.profile.styleSignature}\0${token.raw}`;
    let pw = preparedCache.get(key);
    if (!pw) {
      const widths = widthsBySig.get(token.profile.styleSignature)!;
      const featureWidths = featureWidthsBySig.get(token.profile.styleSignature);
      const baseWidth = widths.get(token.raw) ?? 0;
      const isArabic = hasArabicLetter(token.raw);
      const entry = candidateCache.get(token.raw)!;
      const stretchOptions: StretchOption[] = [];

      // Monotonicity guard for Tatweel candidates
      let prevWidth = baseWidth;
      for (let i = 0; i < entry.tatweel.length; i++) {
        const cand = entry.tatweel[i]!;
        const measured = widths.get(cand.measureText) ?? 0;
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

      if (featureWidths) {
        for (const cand of entry.feature) {
          const measured = featureWidths.get(cand.measureText) ?? 0;
          if (measured > baseWidth + 1.5) {
            stretchOptions.push({
              deltaWidth: measured - baseWidth,
              penalty: cand.penalty,
              quotaGroup: cand.quotaGroup,
              renderVisual: cand.renderVisual,
            });
          }
        }
      }

      stretchOptions.sort((a, b) => a.deltaWidth - b.deltaWidth);
      pw = {
        raw: token.raw,
        isArabic,
        baseWidth,
        options: stretchOptions,
      };
      preparedCache.set(key, pw);
    }
    words.push(pw);
  }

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
  const rawWords = text.trim().split(/\s+/).filter(Boolean);
  const tokens: StyledTokenInput[] = rawWords.map((raw) => ({ raw, profile }));
  return prepareStyledTokens(tokens, profile, measurer, options);
}
