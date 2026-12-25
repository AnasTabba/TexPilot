/**
 * Intl formatters, made once per locale and options and then reused. Making a new Intl.DateTimeFormat or NumberFormat
 * costs far more than using one, and Home, Stock and the lists format a date or a weight for every row: on a slow phone
 * the week chart alone spent about 40 ms making formatters (26 Dec). Same arguments as the constructors, same output.
 */
const dates = new Map<string, Intl.DateTimeFormat>();
const numbers = new Map<string, Intl.NumberFormat>();
const keyOf = (locale: string | undefined, options: object | undefined) => `${locale ?? ''}|${options ? JSON.stringify(options) : ''}`;

export function dateFormat(locale?: string, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = keyOf(locale, options);
  let format = dates.get(key);
  if (!format) { format = new Intl.DateTimeFormat(locale, options); dates.set(key, format); }
  return format;
}

export function numberFormat(locale?: string, options?: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = keyOf(locale, options);
  let format = numbers.get(key);
  if (!format) { format = new Intl.NumberFormat(locale, options); numbers.set(key, format); }
  return format;
}

/** One formatter made on first use, for a call that always passes the same arguments (no key to build on each call):
 * `const kgText = once(() => new Intl.NumberFormat('en', { maximumFractionDigits: 3 }));` then `kgText().format(n)`. */
export function once<T>(make: () => T): () => T {
  let made: T | undefined;
  return () => made ??= make();
}
