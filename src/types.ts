/**
 * A discrete stretch candidate exposed by a word to the layout solver.
 * Decouples the underlying elongation mechanism (U+0640 Tatweel or explicit OpenType
 * alternate features) so the Knuth-Plass solver and C-DOM interactive layer remain
 * agnostic to glyph implementation details.
 */
export interface StretchOption {
  /** Net measured width gain over `baseWidth` in px (strictly > 0). */
  deltaWidth: number;
  /** Aesthetic penalty for selecting this option (lower is preferred). */
  penalty: number;
  /** Optional per-line quota group (e.g. `'alternate'` for OpenType alternates). */
  quotaGroup?: string;
  /** OpenType feature tag that produced this option (feature alternates only). */
  featureTag?: string;
  /** Produces the visual-layer node or string for the C-DOM renderer. */
  renderVisual: (rawWord: string) => string | HTMLElement;
}

export interface PreparedWord {
  /** Raw word string including any attached punctuation. */
  raw: string;
  /** Whether the token contains at least one Arabic-script letter. */
  isArabic: boolean;
  /** Measured baseline width of the unstretched word under its active styles (px). */
  baseWidth: number;
  /** Stretch options sorted in strictly increasing `deltaWidth` order; empty for rigid words. */
  options: StretchOption[];
  /** A forced line break (`<br>`) follows this word: it always ends a line. */
  forcedBreakAfter?: boolean;
  /** Measured width of leading opening quotes/brackets that may hang past line start (px). */
  hangStart?: number;
  /** Measured width of trailing stop/closing punctuation that may hang past line end (px). */
  hangEnd?: number;
  /** Measured width of the trailing space when it differs from `spaceWidth` (e.g. after Latin words). */
  spaceAfter?: number;
}

export interface PreparedParagraph {
  words: PreparedWord[];
  /** Measured standard inter-word space width under the host font (px). */
  spaceWidth: number;
  /** Cache signature combining font metrics and OpenType feature settings. */
  styleSignature: string;
}

export interface LineLayout {
  words: PreparedWord[];
  /** Parallel to `words`; `null` keeps the word unstretched, otherwise the chosen `StretchOption`. */
  selectedOptions: Array<StretchOption | null>;
  /**
   * Total line width in px at `word-spacing: 0` with selected options applied (excluding
   * hanging punctuation). Exceeds the measure on a compressed line, whose negative
   * `extraWordSpacing` brings it back within.
   */
  stretchedLineWidth: number;
  /** Width hanging past the line-start edge (px), omitted when zero. */
  hangStart?: number;
  /** Width hanging past the line-end edge (px), omitted when zero. */
  hangEnd?: number;
  /**
   * Extra spacing per gap (px): distributed by `text-align: justify` or an early-break inline
   * span, or negative on a compressed line (set by its inline span).
   */
  extraWordSpacing: number;
  /** Effective space multiplier: `(spaceWidth + extraWordSpacing) / spaceWidth`. */
  spaceRatio: number;
  isLastLine: boolean;
}

export interface JustifyOptions {
  /**
   * Rendering mode: `'c-dom'` (default, two-layer DOM with clean selection/search) or
   * `'single-dom'` (lightweight single layer; copying still strips U+0640).
   * Elements using `line-clamp` always render as `'single-dom'` because WebKit triggers
   * misplaced ellipses whenever clamped content contains positioned boxes.
   */
  mode?: 'c-dom' | 'single-dom';
  /**
   * Maximum width a single word may gain via U+0640 Tatweel, in `em` units of the word's font size.
   * Defaults to `1.25` (`2` under `stretchStyle: 'expansive'`). Since U+0640 width varies nearly 4x
   * across fonts (~0.08em to ~0.29em), capping by width keeps elongation visually consistent.
   */
  maxKashidaWidth?: number;
  /**
   * Hard upper bound on U+0640 characters inserted per word before width measurement.
   * Candidate strings are generated in a single pre-measurement batch; usable options are then
   * truncated to `maxKashidaWidth`. Defaults to a value derived from `maxKashidaWidth` (16 for 1.25em,
   * 26 for 2em, capped at 40) so even the narrowest Tatweel fonts can reach the width cap.
   */
  maxTatweelsPerWord?: number;
  /**
   * Justification rhythm: `'compact'` (default) packs words tightly and uses kashida for small
   * remainders; `'expansive'` leaves ~13% of the measure for longer, staggered calligraphic
   * elongations (defaulting `maxKashidaWidth` to `2em`), typically adding a few lines.
   * `'expansive'` seldom compresses spaces (see `minSpaceRatio`): it would rather elongate.
   */
  stretchStyle?: 'compact' | 'expansive';
  /**
   * Optical hanging punctuation, enabled by default (`true`). Lets stops, commas, colons,
   * and outer quotes/brackets extend past the measure edges (at most one mark per side per line)
   * so letterforms align optically, clamped to the nearest clipping ancestor or viewport.
   */
  hangingPunctuation?: boolean;
  /** Gentle inter-word space expansion threshold before cubic penalties kick in. Default: `1.22`. */
  maxGentleSpaceRatio?: number;
  /**
   * Narrowest an inter-word space may become, as a multiple of its natural width.
   * Default: `0.88`. Arabic marks word ends with letterforms, so tight spaces read better
   * than wide ones. Up to 12% of each space is given up nearly free: kashida may overshoot
   * the measure by that much, so the remainder its steps leave tightens spaces instead of
   * widening them, and a line a little too long may keep its last word. Lower values (`0.5`,
   * say, for dense old-print setting with less kashida) let lines fit extra words by
   * tightening further, at a cost growing with the square of what each space gives up.
   * `1` disables compression.
   */
  minSpaceRatio?: number;
  /** Automatically attach a shared `ResizeObserver` to re-layout on width changes. Default: `true`. */
  observeResize?: boolean;
  /**
   * Lazy viewport-driven justification. Default: `false`. When `true`, only paragraphs within
   * one viewport height above or below the viewport are measured and laid out; off-screen
   * paragraphs defer work until scrolled nearby.
   */
  lazy?: boolean;
  /** Optional callback invoked after each layout pass (including WebFont-triggered re-layouts). */
  onLayout?: (lines: LineLayout[]) => void;
  /**
   * Explicit OpenType feature tag (e.g. `'jalt'`) or priority-ordered list (e.g. `['jalt', 'cswh', 'salt']`)
   * to test per Arabic word as calligraphic alternates. Only variants that widen the word by >1.5px
   * are kept; narrowing swashes or features explicitly disabled on the host (`"jalt" 0`) are skipped.
   * Never guesses or sniffs unlisted features.
   */
  alternateFeatures?: string | string[];
  /**
   * Maximum number of words per line allowed to activate an `alternateFeatures` variant.
   * Default: `2` (`3` under `stretchStyle: 'expansive'`), balanced against Kashida via
   * escalating per-line repeat penalties and adjacent-alternate separation (reserves the
   * final slot for the line-end word). Pass a higher number or `Infinity` to lift the cap,
   * or `0` to disable.
   */
  maxAlternatesPerLine?: number;
}

export interface JustifyController {
  /** Synchronously re-runs layout and DOM commit for the current container width. */
  relayout: () => void;
  /** Re-samples host styles/fonts and rebuilds the measurement cache. */
  reprepare: () => void;
  /**
   * Merges new options and re-lays out (deferred if `lazy` and far off-screen).
   * `mode` can be switched dynamically; `lazy` and `observeResize` remain as initialized.
   * Enables using `justify` directly as a Svelte Action: `<p use:justify={options}>`.
   */
  update: (options?: JustifyOptions) => void;
  /** Returns the most recently computed line layouts for diagnostics or metrics. */
  getLastLayout: () => LineLayout[];
  /** Returns the current cached `PreparedParagraph`. */
  getPrepared: () => PreparedParagraph;
  /** Disconnects observers and restores the original paragraph DOM. */
  destroy: () => void;
}
