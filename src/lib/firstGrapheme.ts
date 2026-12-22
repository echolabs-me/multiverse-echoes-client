/** A grapheme a person does not see: only spaces, the blank braille
 *  pattern U+2800 (a common blank name), controls, format characters and
 *  default-ignorable code points (zero-width space, joiners, marks of
 *  direction, variation selectors, tag characters, U+0001, U+007F, U+FFF9).
 *  A prepended concatenation mark such as U+0600 is a format character with
 *  a glyph of its own, so it is seen, and stays with the digit it marks. */
const UNSEEN =
  /^(?:(?![\u0600-\u0605\u06DD\u070F\u0890\u0891\u08E2\u{110BD}\u{110CD}])[\s\u2800\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}])+$/u;

let segmenter: Intl.Segmenter | null | undefined;

/** One grapheme segmenter for every call, or `null` where the browser has
 *  none (Firefox before 125). */
function graphemes(): Intl.Segmenter | null {
  if (segmenter === undefined) {
    segmenter =
      typeof Intl.Segmenter === 'function'
        ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
        : null;
  }
  return segmenter;
}

/**
 * The first character a person sees in `text`: its first grapheme cluster
 * that is not wholly unseen (spaces, U+2800, controls, format characters and
 * default-ignorable code points), or `undefined` when there is none. A
 * cluster comes back whole, so an emoji outside the Basic Multilingual
 * Plane, a flag (a subdivision flag's tag characters included), a ZWJ
 * sequence, a letter with combining marks or a prefix with the digit it
 * marks is never cut, where `text[0]` would cut it. Where the browser has no
 * `Intl.Segmenter` it is the first such code point, which still never
 * splits a surrogate pair.
 */
export function firstGrapheme(
  text: string | null | undefined,
): string | undefined {
  const value = text ?? '';
  const segments = graphemes()?.segment(value);
  const units = segments
    ? Array.from(segments, ({ segment }) => segment)
    : Array.from(value);
  return units.find((unit) => !UNSEEN.test(unit));
}

/** Forget the segmenter, so a test can take `Intl.Segmenter` away. */
export function resetGraphemeSegmenterForTests(): void {
  segmenter = undefined;
}
