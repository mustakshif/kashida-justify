/**
 * Punctuation that may hang past the line edges. Line end: stops, commas, colons and
 * closing quotes/brackets (question and exclamation marks are too wide to hang whole).
 * Line start: opening quotes/brackets.
 */
const HANG_END = new Set(['،', '.', ',', '؛', ';', ':', '۔', '»', ')', ']', '}', '”', '’', '"', "'", '›']);
const HANG_START = new Set(['«', '(', '[', '{', '“', '‘', '"', "'", '‹']);
/** Longest punctuation run at a word edge that still counts as attached to the word. */
const MAX_RUN = 2;
/**
 * A left-to-right letter next to the run: bidi reordering may place the punctuation inside
 * the LTR run instead of at the line edge, so such words never hang.
 */
const LTR_LETTER_RE = /[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/;
/** The run must sit right against the word itself (not more punctuation, e.g. "..."). */
const WORD_CHAR_RE = /[\p{L}\p{N}\p{M}]/u;
const hangsNext = (ch: string): boolean => WORD_CHAR_RE.test(ch) && !LTR_LETTER_RE.test(ch);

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
 */
export function hangableRuns(raw: string): HangRuns {
  const chars = Array.from(raw);
  let s = 0;
  while (s < chars.length && s < MAX_RUN && HANG_START.has(chars[s]!)) s++;
  let e = chars.length;
  while (e > s && chars.length - e < MAX_RUN && HANG_END.has(chars[e - 1]!)) e--;
  // A word made only of punctuation never hangs: the whole token would leave the measure
  if (e <= s) return { lead: '', trail: '' };
  const lead = s > 0 && hangsNext(chars[s]!) ? chars[0]! : '';
  const trail = e < chars.length && hangsNext(chars[e - 1]!) ? chars[chars.length - 1]! : '';
  return { lead, trail };
}
