/** Text direction for values inside a sentence (a batch number, an English name, "40 kg", a date). On an Urdu
 * (right-to-left) line such a value used to pull its neighbours into its own order: "RCV-2044, 19" read as one
 * left-to-right run, so the day stuck to the batch number, commas and quote marks landed on the wrong side, and
 * "Combed cotton Ne 30/1" broke with "30/1" at the start of the next line. Each value is now isolated, so it keeps
 * its own order and the sentence keeps the reader's. Display only: stored text is never changed.
 *
 * In JSX use <bdi> (or dir="auto" on its own element). These helpers are for strings (row details, toasts, audit
 * sentences). English strings are returned as before, so English text and its tests read exactly as they did. */
export type BidiLanguage = 'en' | 'ur';

/** First-strong isolate: the value takes the direction of its own first letter (Latin left to right, Urdu right to left). */
export const isolate = (text: string) => (text ? `\u2068${text}\u2069` : text);

/** Isolates a value on an Urdu line; leaves it as it is in English. */
export const isolateIn = (text: string, language: BidiLanguage) => (language === 'ur' ? isolate(text) : text);

/** The list comma: Urdu uses its own "،". */
export const listComma = (language: BidiLanguage) => (language === 'ur' ? '، ' : ', ');

/** "RCV-2044, 18 Dec, 08:25" from its parts; empty parts are left out. In Urdu each part is isolated and joined with
 * the Urdu comma, so the batch number, the date and the time each keep their own order. The line starts with a
 * right-to-left mark: a container that picks its direction from the text (dir="auto", unicode-bidi: plaintext) skips
 * isolated parts, and would otherwise lay the line out left to right, the first part on the wrong side. */
export function joinParts(parts: readonly (string | null | undefined | false)[], language: BidiLanguage): string {
  const kept = parts.filter((part): part is string => typeof part === 'string' && part.trim() !== '');
  if (language !== 'ur') return kept.join(', ');
  return kept.length ? '\u200f' + kept.map(isolate).join(listComma('ur')) : '';
}

/** Removes the isolate marks, for comparing or searching text a person typed. */
export const withoutIsolates = (text: string) => text.replace(/[\u200e\u200f\u2066-\u2069]/g, '');
