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

  const needsDomSandbox =
    fontFeatureSettings !== 'normal' ||
    fontVariationSettings !== 'normal' ||
    fontVariantAlternates !== 'normal';

  const fontFingerprint = getFontLoadFingerprint(cleanFont);

  const styleSignature = [
    cleanFont,
    fontFeatureSettings,
    fontVariationSettings,
    fontVariantLigatures,
    fontVariantAlternates,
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
    styleSignature,
    needsDomSandbox,
  };
}

const MAX_CACHE_ENTRIES = 10_000;

/**
 * Creates a browser-backed dual-channel TextMeasurer with an internal width cache.
 * - Fast path: offscreen Canvas 2D measureText (zero DOM touch).
 * - Sandbox path: singleton `contain: layout style paint` hidden DOM container
 *   measuring all uncached strings in a single write + single read batch.
 */
export function createBrowserMeasurer(): TextMeasurer {
  const cache = new Map<string, number>();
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
      for (const s of uncached) {
        const w = ctx.measureText(s).width;
        cache.set(`${profile.styleSignature}\0${s}`, w);
        result.set(s, w);
      }
      return result;
    }

    // DOM sandbox path: single write batch, single read batch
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

    const frag = document.createDocumentFragment();
    const spans: HTMLSpanElement[] = new Array(uncached.length);
    for (let i = 0; i < uncached.length; i++) {
      const span = document.createElement('span');
      span.style.whiteSpace = 'pre';
      span.textContent = uncached[i]!;
      spans[i] = span;
      frag.appendChild(span);
    }
    sandbox.appendChild(frag);

    // Single synchronous read pass
    for (let i = 0; i < uncached.length; i++) {
      const s = uncached[i]!;
      const w = spans[i]!.getBoundingClientRect().width;
      cache.set(`${profile.styleSignature}\0${s}`, w);
      result.set(s, w);
    }

    sandbox.textContent = '';
    return result;
  }

  function measureSpaceWidth(profile: StyleProfile): number {
    const widths = measureBatch(['ا ا', 'اا', ' '], profile);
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
  }

  return {
    measureBatch,
    measureSpaceWidth,
    clearCache,
  };
}
