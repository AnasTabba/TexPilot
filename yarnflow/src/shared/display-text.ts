/** Text React can always draw, from a value the server sent. A string or a finite number is shown as it is; anything
 * else (null, a missing field, true/false, an object, a list) is an empty string, never "[object Object]", and never
 * the object itself: React cannot draw an object, and one such value used to blank the whole app.
 * Example: `<strong>{displayText(row.reference)}</strong>` */
export function displayText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'bigint') return String(value);
  return '';
}
