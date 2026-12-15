/**
 * Punctuation that may hang past the line edges. Line end: stops, commas, colons and
 * closing quotes/brackets (question and exclamation marks are too wide to hang whole).
 * Line start: opening quotes/brackets.
 */
const HANG_END = new Set(['،', '.', ',', '؛', ';', ':', '۔', '»', ')', ']', '}', '”', '’', '"', "'", '›']);
const HANG_START = new Set(['«', '(', '[', '{', '“', '‘', '"', "'", '‹']);
/** Longest punctuation run at a word edge that still counts as attached to the word. */
const MAX_RUN = 2;
/** Left-to-right letters (Latin, Greek, Cyrillic); everything else in a word counts as RTL. */
const LTR_LETTER_RE = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/;
/** The run must sit right against the word itself (not more punctuation, e.g. "..."). */
const WORD_CHAR_RE = /[\p{L}\p{N}\p{M}]/u;
const LETTER_OR_NUMBER_RE = /[\p{L}\p{N}]/u;

/**
 * Direction of the first (or last) letter or number of `raw`, as it pulls on neighbouring
 * punctuation: digits act like RTL letters there (UAX #9, N1). null when it has none.
 */
export function edgeDirection(raw: string, fromEnd: boolean): 'ltr' | 'rtl' | null {
  const chars = Array.from(raw);
  for (let k = 0; k < chars.length; k++) {
    const ch = chars[fromEnd ? chars.length - 1 - k : k]!;
    if (LETTER_OR_NUMBER_RE.test(ch)) return LTR_LETTER_RE.test(ch) ? 'ltr' : 'rtl';
  }
  return null;
}

/** What lies beyond the word on each side, for punctuation next to a left-to-right letter. */
export interface HangContext {
  /** The nearest letter or number before the word is RTL (or a digit) */
  rtlBefore?: boolean;
  /** The nearest letter or number after the word is RTL (or a digit) */
  rtlAfter?: boolean;
}

export interface HangRuns {
  /** The opening mark that may hang past the line start ('' if none) */
  lead: string;
  /** The closing mark that may hang past the line end ('' if none) */
  trail: string;
}

/**
 * The marks of a word that may hang. A run of up to two marks may sit against the word, but
 * only the outermost one hangs (CSS Text 3: at most one punctuation character per line
 * edge), so «العين»،» hangs the comma and keeps the quote inside the measure.
 *
 * Punctuation has no direction of its own: in an RTL paragraph it reaches the line edge
 * unless strong left-to-right text lies on both sides of it (UAX #9, N1/N2), where bidi
 * reordering pulls it inside the LTR run. So a mark against a Latin letter hangs only when
 * `context` says the text beyond it is RTL: `HarfBuzz،` before an Arabic word hangs, before
 * `OpenType` it does not. Without context (paragraph edges, forced breaks) it never does.
 */
export function hangableRuns(raw: string, context: HangContext = {}): HangRuns {
  const chars = Array.from(raw);
  let s = 0;
  while (s < chars.length && s < MAX_RUN && HANG_START.has(chars[s]!)) s++;
  let e = chars.length;
  while (e > s && chars.length - e < MAX_RUN && HANG_END.has(chars[e - 1]!)) e--;
  // A word made only of punctuation never hangs: the whole token would leave the measure
  if (e <= s) return { lead: '', trail: '' };
  const reachesEdge = (inner: string, rtlBeyond: boolean | undefined): boolean =>
    WORD_CHAR_RE.test(inner) && (!LTR_LETTER_RE.test(inner) || rtlBeyond === true);
  const lead = s > 0 && reachesEdge(chars[s]!, context.rtlBefore) ? chars[0]! : '';
  const trail =
    e < chars.length && reachesEdge(chars[e - 1]!, context.rtlAfter) ? chars[chars.length - 1]! : '';
  return { lead, trail };
}
