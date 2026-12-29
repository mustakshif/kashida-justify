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
  /**
   * Content language (nearest `lang`, '' if none). Fonts may register ligatures only under a
   * language system (BBC Reith Qalam: لم, في only with `lang="ar"`), so it changes widths.
   */
  lang?: string;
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

/** Nearest `lang` attribute, crossing shadow-root boundaries; '' when none is set. */
function resolveLang(el: Element): string {
  let node: Element | null = el;
  while (node) {
    const owner = node.closest('[lang]');
    if (owner) return owner.getAttribute('lang') ?? '';
    const root = node.getRootNode();
    node = typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot ? root.host : null;
  }
  return '';
}

/**
 * Extracts typography and OpenType feature settings from an element.
 * Embeds a live FontFaceSet load fingerprint in `styleSignature` so fallback-font
 * measurements taken before a WebFont finishes downloading never poison the cache.
 * `wordSpacingOverride` replaces the computed word-spacing (one inherited from a line span).
 */
export function extractStyleProfile(el: HTMLElement, wordSpacingOverride?: string): StyleProfile {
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
  const wordSpacing = wordSpacingOverride ?? (cs.wordSpacing || '0px');
  const textTransform = cs.textTransform || 'none';
  const lang = resolveLang(el);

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
    lang,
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
    lang,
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
type ScriptClass = 'arabic' | 'arabic-punct' | 'joined' | 'other';
const ZWJ = '\u200D';

// A letter (with its marks) right before punctuation, and punctuation right before a letter
// (global, for matchAll only: test() would leave lastIndex behind)
const LETTER_THEN_PUNCT = /(\p{L}\p{M}*)([\p{P}\p{S}]+)/gu;
const PUNCT_THEN_LETTER = /([\p{P}\p{S}]+)(\p{L})/gu;
const LETTER_BESIDE_PUNCT = /\p{L}\p{M}*[\p{P}\p{S}]|[\p{P}\p{S}]\p{L}/u;
const TATWEEL = '\u0640';
const MAX_BOUNDARY_PROBES = 24;

/**
 * Punctuation is shaped apart from the letters next to it by Canvas in Chromium, but
 * together with them in the DOM, so pair adjustments a font makes there go missing: Thmanyah
 * Sans adds 1.5px between ر and ، in the DOM only, and every line holding «السطر،» then
 * overflowed. Arabic words with attached punctuation are therefore calibrated as a class of
 * their own.
 */
function scriptClass(s: string): ScriptClass {
  // Pieces of a split word carry ZWJ to keep their joined forms. Canvas in Chromium drops a
  // trailing one (IBM Plex Sans Arabic: ‍ك‍ 27.6px, its final form, against 13.6 in the
  // DOM), so a class whose sample held only whole words trusted Canvas for them too.
  if (s.includes(ZWJ)) return 'joined';
  if (NON_ARABIC_TEXT.test(s)) return 'other';
  return LETTER_BESIDE_PUNCT.test(s) ? 'arabic-punct' : 'arabic';
}

// A non-Arabic word opening with punctuation or a symbol. Browsers give such characters the
// script of the text around them, so between Arabic words «(1.25em).» takes the font's
// Arabic parentheses: Amiri 130px against 111px on its own, Adobe Naskh 93 against 88, and
// the line overflowed. Chromium looks at the text before; Firefox also at the text after.
const NEUTRAL_LEAD = /^[\p{P}\p{S}]/u;
const ARABIC_NEIGHBOUR = '\u0628';

function contextSensitive(s: string): boolean {
  return NEUTRAL_LEAD.test(s) && NON_ARABIC_TEXT.test(s);
}

/**
 * Short probes for every letter/punctuation boundary in `strings`, the letter kept in its
 * in-word form by a Tatweel on its far side (e.g. «ـر،» for «السطر،»). A sample of whole
 * words would rarely contain the one letter pair a font adjusts.
 */
function boundaryProbes(strings: string[]): string[] {
  const probes = new Set<string>();
  for (const s of strings) {
    for (const m of s.matchAll(LETTER_THEN_PUNCT)) probes.add(TATWEEL + m[1]! + m[2]!);
    for (const m of s.matchAll(PUNCT_THEN_LETTER)) probes.add(m[1]! + m[2]! + TATWEEL);
    if (probes.size >= MAX_BOUNDARY_PROBES) break;
  }
  return Array.from(probes).slice(0, MAX_BOUNDARY_PROBES);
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

    const ctx = profile.needsDomSandbox ? null : getCanvasContext();
    // Canvas shapes without a language unless `lang` is supported; where it is not, a
    // language-tagged style goes to the DOM, since its ligatures may differ.
    const canvasLangOk = ctx !== null && (!profile.lang || 'lang' in ctx);
    if (ctx && canvasLangOk) {
      ctx.font = profile.font;
      if ('lang' in ctx) (ctx as { lang: string }).lang = profile.lang ?? '';
      const byClass = new Map<string, string[]>();
      const toDom: string[] = [];
      for (const str of uncached) {
        // Canvas has no text before the word, so it cannot give the Arabic-context width
        if (contextSensitive(str)) {
          toDom.push(str);
          continue;
        }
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
        const samples = unknown.map(([key, list]) => {
          const sample = list.slice(0, CALIBRATION_SAMPLE_SIZE);
          return key.endsWith('\0arabic-punct') ? sample.concat(boundaryProbes(list)) : sample;
        });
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
      for (const str of toDom) {
        if (!contextSensitive(str)) continue;
        const w = domWidths.get(str)!;
        cache.set(`${profile.styleSignature}\0${str}`, w);
        result.set(str, w);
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
    sandbox.setAttribute('lang', profile.lang ?? '');

    const frag = document.createDocumentFragment();
    const spans: HTMLSpanElement[] = new Array(strings.length);
    // Second reading of context-sensitive words, between Arabic words; each reading sits in
    // an inline-block of its own so the batch's other words cannot lend it their script
    const inContext = new Map<number, HTMLSpanElement>();
    const ownContext = (span: HTMLSpanElement, arabicAround: boolean): HTMLSpanElement => {
      const box = document.createElement('span');
      box.style.display = 'inline-block';
      if (arabicAround) box.append(`${ARABIC_NEIGHBOUR} `, span, ` ${ARABIC_NEIGHBOUR}`);
      else box.append(span);
      return box;
    };
    for (let i = 0; i < strings.length; i++) {
      const span = document.createElement('span');
      span.style.whiteSpace = 'pre';
      // Isolated, or bidi reordering splits a mixed word such as «(1.25em).» around its
      // neighbours and the rect spans the gap (Chromium and WebKit: 249px for 77px).
      span.style.unicodeBidi = 'isolate';
      span.textContent = strings[i]!;
      spans[i] = span;
      // Browsers shape Arabic across adjacent inline elements: without a separator the
      // last letter of one word would join the first letter of the next and skew widths.
      if (i > 0) frag.appendChild(document.createTextNode(' '));
      if (contextSensitive(strings[i]!)) {
        const after = span.cloneNode(true) as HTMLSpanElement;
        // Not isolated: Firefox would then deny it the Arabic words' script. Alone in its box
        // between two Arabic letters, the word stays in one piece without isolation.
        after.style.unicodeBidi = 'normal';
        inContext.set(i, after);
        frag.appendChild(ownContext(span, false));
        frag.appendChild(document.createTextNode(' '));
        frag.appendChild(ownContext(after, true));
      } else {
        frag.appendChild(span);
      }
    }
    sandbox.appendChild(frag);

    // Single synchronous read pass
    const widths: number[] = new Array(strings.length);
    for (let i = 0; i < strings.length; i++) {
      widths[i] = spans[i]!.getBoundingClientRect().width;
      const after = inContext.get(i);
      // The wider reading: overestimating only loosens a line, underestimating overflows it
      if (after) widths[i] = Math.max(widths[i]!, after.getBoundingClientRect().width);
    }

    sandbox.textContent = '';
    return widths;
  }

  function measureSpaceWidth(profile: StyleProfile): number {
    // Always in the DOM: Canvas shapes the space under the default script (see providers.ts).
    // Measure against 2 * 'ا' rather than 'اا': fonts like Mirza (+0.84px at 21px) and Gulzar
    // (-0.43px) apply GPOS pair kerning between adjacent Alefs.
    const domProfile = profile.needsDomSandbox
      ? profile
      : { ...profile, needsDomSandbox: true, styleSignature: `${profile.styleSignature}|dom` };
    const widths = measureBatch(['ا ا', 'ا', ' '], domProfile);
    const pairWithSpace = widths.get('ا ا') ?? 0;
    const singleAlef = widths.get('ا') ?? 0;
    const diff = pairWithSpace - 2 * singleAlef;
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
