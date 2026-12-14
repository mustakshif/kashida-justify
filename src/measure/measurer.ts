export interface StyleProfile {
  font: string;
  fontSize: string;
  fontFamily: string;
  fontWeight: string;
  fontStyle: string;
  fontStretch: string;
  fontFeatureSettings: string;
  fontVariationSettings: string;
  fontVariantLigatures: string;
  fontVariantAlternates: string;
  fontKerning: string;
  fontOpticalSizing: string;
  textRendering: string;
  letterSpacing: string;
  wordSpacing: string;
  textTransform: string;
  styleSignature: string;
  needsDomSandbox: boolean;
}

export interface TextMeasurer {
  measureBatch(strings: string[], profile: StyleProfile): Map<string, number>;
  measureSpaceWidth(profile: StyleProfile): number;
  clearCache?(): void;
}

function getFontLoadFingerprint(fontSpec: string): string {
  if (typeof document === 'undefined' || !document.fonts) {
    return 'ssr';
  }
  let loadedCount = 0;
  try {
    document.fonts.forEach((face) => {
      if (face.status === 'loaded') {
        loadedCount++;
      }
    });
  } catch {
    // Ignore iteration errors in non-standard environments
  }
  let specLoaded = false;
  try {
    specLoaded = document.fonts.check(fontSpec);
  } catch {
    specLoaded = false;
  }
  return `${loadedCount}:${specLoaded ? 1 : 0}`;
}

/**
 * Extracts typography and OpenType feature settings from an element.
 * Embeds a live FontFaceSet load fingerprint in `styleSignature` so fallback-font
 * measurements taken before a WebFont finishes downloading never poison the cache.
 */
export function extractStyleProfile(el: HTMLElement): StyleProfile {
  const cs = getComputedStyle(el);
  const fontSize = cs.fontSize || '16px';
  const fontFamily = cs.fontFamily || 'sans-serif';
  const fontWeight = cs.fontWeight || '400';
  const fontStyle = cs.fontStyle || 'normal';
  const fontStretch = cs.fontStretch || 'normal';
  // Build clean CSS font shorthand without line-height to avoid 2D Canvas parser quirks
  const cleanFont = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;

  const fontFeatureSettings = cs.fontFeatureSettings || 'normal';
  const fontVariationSettings = cs.fontVariationSettings || 'normal';
  const fontVariantLigatures = cs.fontVariantLigatures || 'normal';
  const fontVariantAlternates = cs.fontVariantAlternates || 'normal';
  const fontKerning = cs.fontKerning || 'auto';
  const fontOpticalSizing = cs.fontOpticalSizing || 'auto';
  const textRendering = cs.textRendering || 'auto';
  const letterSpacing = cs.letterSpacing || 'normal';
  const wordSpacing = cs.wordSpacing || '0px';
  const textTransform = cs.textTransform || 'none';

  // The Canvas fast path only honours the `font` shorthand built above. Anything else
  // that changes advance widths must be measured in the DOM sandbox.
  const needsDomSandbox =
    fontFeatureSettings !== 'normal' ||
    fontVariationSettings !== 'normal' ||
    fontVariantAlternates !== 'normal' ||
    fontVariantLigatures !== 'normal' ||
    (fontStretch !== 'normal' && fontStretch !== '100%') ||
    fontKerning !== 'auto' ||
    fontOpticalSizing !== 'auto' ||
    textRendering !== 'auto' ||
    (letterSpacing !== 'normal' && parseFloat(letterSpacing) !== 0) ||
    parseFloat(wordSpacing) !== 0 ||
    textTransform !== 'none';

  const fontFingerprint = getFontLoadFingerprint(cleanFont);

  const styleSignature = [
    cleanFont,
    fontStretch,
    fontFeatureSettings,
    fontVariationSettings,
    fontVariantLigatures,
    fontVariantAlternates,
    fontKerning,
    fontOpticalSizing,
    textRendering,
    letterSpacing,
    wordSpacing,
    textTransform,
    fontFingerprint,
  ].join('|');

  return {
    font: cleanFont,
    fontSize,
    fontFamily,
    fontWeight,
    fontStyle,
    fontStretch,
    fontFeatureSettings,
    fontVariationSettings,
    fontVariantLigatures,
    fontVariantAlternates,
    fontKerning,
    fontOpticalSizing,
    textRendering,
    letterSpacing,
    wordSpacing,
    textTransform,
    styleSignature,
    needsDomSandbox,
  };
}

const MAX_CACHE_ENTRIES = 10_000;
/** Largest Canvas-vs-DOM width gap per word still treated as the same shaping. */
const CANVAS_TOLERANCE_PX = 0.3;
const CALIBRATION_SAMPLE_SIZE = 8;
const NON_ARABIC_TEXT = /[A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF0-9]/;

/**
 * Canvas/DOM agreement is checked per script class: Arabic words can match while Latin runs
 * of the same style do not (WebKit shapes Latin differently in Canvas), so a verdict reached
 * on an Arabic-only paragraph must not be reused for Latin words that show up later.
 */
function scriptClass(s: string): 'arabic' | 'other' {
  return NON_ARABIC_TEXT.test(s) ? 'other' : 'arabic';
}

/**
 * Creates a browser-backed dual-channel TextMeasurer with an internal width cache.
 * - Fast path: offscreen Canvas 2D measureText (zero DOM touch).
 * - Sandbox path: singleton `contain: layout style paint` hidden DOM container
 *   measuring all uncached strings in a single write + single read batch.
 */
export function createBrowserMeasurer(): TextMeasurer {
  const cache = new Map<string, number>();
  // `${styleSignature}\0${scriptClass}` -> whether Canvas widths matched the DOM
  const canvasTrusted = new Map<string, boolean>();
  let canvasCtx: CanvasRenderingContext2D | null = null;
  let sandboxEl: HTMLDivElement | null = null;

  function getCanvasContext(): CanvasRenderingContext2D {
    if (!canvasCtx) {
      const canvas = document.createElement('canvas');
      canvasCtx = canvas.getContext('2d');
      if (!canvasCtx) {
        throw new Error('Failed to acquire 2D canvas context for text measurement');
      }
    }
    return canvasCtx;
  }

  function getSandbox(): HTMLDivElement {
    if (sandboxEl && sandboxEl.isConnected) {
      return sandboxEl;
    }
    const existing = document.querySelector<HTMLDivElement>(
      '[data-kashida-sandbox]'
    );
    if (existing) {
      sandboxEl = existing;
      return sandboxEl;
    }
    const div = document.createElement('div');
    div.setAttribute('data-kashida-sandbox', '');
    div.setAttribute('aria-hidden', 'true');
    div.style.cssText = [
      'position: fixed',
      'top: -9999px',
      'left: -9999px',
      'visibility: hidden',
      'pointer-events: none',
      'white-space: nowrap',
      'contain: layout style paint',
      'direction: rtl',
      'margin: 0',
      'padding: 0',
      'border: 0',
    ].join(';');
    document.body.appendChild(div);
    sandboxEl = div;
    return div;
  }

  function evictIfNeeded(): void {
    if (cache.size > MAX_CACHE_ENTRIES) {
      cache.clear();
    }
  }

  function measureBatch(
    strings: string[],
    profile: StyleProfile
  ): Map<string, number> {
    const result = new Map<string, number>();
    const uncached: string[] = [];

    for (const s of strings) {
      if (result.has(s)) continue;
      const key = `${profile.styleSignature}\0${s}`;
      const cached = cache.get(key);
      if (cached !== undefined) {
        result.set(s, cached);
      } else {
        result.set(s, 0);
        uncached.push(s);
      }
    }

    if (uncached.length === 0) {
      return result;
    }

    evictIfNeeded();

    if (!profile.needsDomSandbox) {
      const ctx = getCanvasContext();
      ctx.font = profile.font;
      const byClass = new Map<string, string[]>();
      for (const str of uncached) {
        const key = `${profile.styleSignature}\0${scriptClass(str)}`;
        const list = byClass.get(key);
        if (list) list.push(str);
        else byClass.set(key, [str]);
      }

      // Canvas and DOM can shape the same text differently (WebKit: Cairo "OpenType" is
      // 2.4px narrower in Canvas), which breaks the soft-wrap invariant. Check a sample of
      // each script class once per style; classes that disagree are measured in the DOM.
      const domWidths = new Map<string, number>();
      const unknown = Array.from(byClass).filter(([key]) => !canvasTrusted.has(key));
      if (unknown.length > 0) {
        const samples = unknown.map(([, list]) => list.slice(0, CALIBRATION_SAMPLE_SIZE));
        const flat = samples.flat();
        const measured = measureInSandbox(flat, profile);
        flat.forEach((str, i) => domWidths.set(str, measured[i]!));
        if (canvasTrusted.size > MAX_CACHE_ENTRIES) canvasTrusted.clear();
        unknown.forEach(([key], i) => {
          const ok = samples[i]!.every(
            (str) => Math.abs(ctx.measureText(str).width - domWidths.get(str)!) <= CANVAS_TOLERANCE_PX
          );
          canvasTrusted.set(key, ok);
        });
      }

      const toDom: string[] = [];
      for (const [key, list] of byClass) {
        if (canvasTrusted.get(key)) {
          for (const str of list) {
            const w = ctx.measureText(str).width;
            cache.set(`${profile.styleSignature}\0${str}`, w);
            result.set(str, w);
          }
        } else {
          for (const str of list) if (!domWidths.has(str)) toDom.push(str);
        }
      }
      const rest = measureInSandbox(toDom, profile);
      toDom.forEach((str, i) => domWidths.set(str, rest[i]!));
      for (const [key, list] of byClass) {
        if (canvasTrusted.get(key)) continue;
        for (const str of list) {
          const w = domWidths.get(str)!;
          cache.set(`${profile.styleSignature}\0${str}`, w);
          result.set(str, w);
        }
      }
      return result;
    }

    const widths = measureInSandbox(uncached, profile);
    for (let i = 0; i < uncached.length; i++) {
      const s = uncached[i]!;
      cache.set(`${profile.styleSignature}\0${s}`, widths[i]!);
      result.set(s, widths[i]!);
    }
    return result;
  }

  /** DOM sandbox path: single write batch, single read batch. */
  function measureInSandbox(strings: string[], profile: StyleProfile): number[] {
    if (strings.length === 0) return [];
    const sandbox = getSandbox();
    sandbox.style.fontSize = profile.fontSize;
    sandbox.style.fontFamily = profile.fontFamily;
    sandbox.style.fontWeight = profile.fontWeight;
    sandbox.style.fontStyle = profile.fontStyle;
    sandbox.style.fontStretch = profile.fontStretch;
    sandbox.style.fontFeatureSettings = profile.fontFeatureSettings;
    sandbox.style.fontVariationSettings = profile.fontVariationSettings;
    sandbox.style.fontVariantLigatures = profile.fontVariantLigatures;
    sandbox.style.fontVariantAlternates = profile.fontVariantAlternates;
    // Set explicitly: the sandbox lives under <body> and would otherwise inherit body's values
    sandbox.style.fontKerning = profile.fontKerning;
    sandbox.style.fontOpticalSizing = profile.fontOpticalSizing;
    sandbox.style.textRendering = profile.textRendering;
    sandbox.style.letterSpacing = profile.letterSpacing;
    sandbox.style.wordSpacing = profile.wordSpacing;
    sandbox.style.textTransform = profile.textTransform;

    const frag = document.createDocumentFragment();
    const spans: HTMLSpanElement[] = new Array(strings.length);
    for (let i = 0; i < strings.length; i++) {
      const span = document.createElement('span');
      span.style.whiteSpace = 'pre';
      span.textContent = strings[i]!;
      spans[i] = span;
      // Browsers shape Arabic across adjacent inline elements: without a separator the
      // last letter of one word would join the first letter of the next and skew widths.
      if (i > 0) frag.appendChild(document.createTextNode(' '));
      frag.appendChild(span);
    }
    sandbox.appendChild(frag);

    // Single synchronous read pass
    const widths: number[] = new Array(strings.length);
    for (let i = 0; i < strings.length; i++) {
      widths[i] = spans[i]!.getBoundingClientRect().width;
    }

    sandbox.textContent = '';
    return widths;
  }

  function measureSpaceWidth(profile: StyleProfile): number {
    // Always in the DOM: Canvas shapes the space under the default script (see providers.ts)
    const domProfile = profile.needsDomSandbox
      ? profile
      : { ...profile, needsDomSandbox: true, styleSignature: `${profile.styleSignature}|dom` };
    const widths = measureBatch(['ا ا', 'اا', ' '], domProfile);
    const pairWithSpace = widths.get('ا ا') ?? 0;
    const pairWithoutSpace = widths.get('اا') ?? 0;
    const diff = pairWithSpace - pairWithoutSpace;
    if (diff > 0.5) {
      return diff;
    }
    const rawSpace = widths.get(' ') ?? 0;
    return rawSpace > 0 ? rawSpace : 4;
  }

  function clearCache(): void {
    cache.clear();
    canvasTrusted.clear();
  }

  return {
    measureBatch,
    measureSpaceWidth,
    clearCache,
  };
}
