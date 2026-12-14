/** Placeholder character standing in for an atomic inline element inside a word's raw text. */
export const ATOMIC_PLACEHOLDER = '\uFFFC';

/** Breakable inter-word whitespace. Unlike `\s`, excludes NBSP (U+00A0) and other no-break spaces. */
export const BREAKABLE_SPACE_RE = /[ \t\n\r\f]+/;

/**
 * Splits `rendered` (the word's raw text with extra characters inserted, e.g. U+0640)
 * back into per-fragment pieces. Each inserted character is attributed to the fragment
 * that owns the preceding raw character, so Tatweels stay attached to the letter they
 * extend.
 */
export function distributeInsertions(
  fragmentTexts: string[],
  rendered: string
): string[] {
  const raw = fragmentTexts.join('');
  const owner: number[] = [];
  fragmentTexts.forEach((text, idx) => {
    for (let k = 0; k < text.length; k++) owner.push(idx);
  });

  const out = fragmentTexts.map(() => '');
  let r = 0;
  for (let k = 0; k < rendered.length; k++) {
    const ch = rendered[k]!;
    if (r < raw.length && ch === raw[r]) {
      out[owner[r]!] += ch;
      r++;
    } else {
      out[r > 0 ? owner[r - 1]! : 0] += ch;
    }
  }
  return out;
}
