/** Factory (Karachi) dates and times for both languages. In Urdu the time keeps its own order, "07:45 PM": its
 * Latin AM/PM would otherwise move in front of the digits on a right-to-left line ("PM 07:45"). */
type Language = 'en' | 'ur';
const zone = 'Asia/Karachi';
/** Keeps a left-to-right run (a time, "40 kg") in its own order inside an Urdu line. */
export const ltrIsolate = (text: string) => `\u2066${text}\u2069`;
const clockFormats = {
  en: new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit' }),
  ur: new Intl.DateTimeFormat('ur-PK-u-nu-latn', { timeZone: zone, hour: '2-digit', minute: '2-digit' }),
};
/** "19:45" in English, "07:45 PM" kept in that order in Urdu. */
export const factoryClock = (value: number | Date, language: Language) =>
  language === 'ur' ? ltrIsolate(clockFormats.ur.format(value)) : clockFormats.en.format(value);
/** "18 Dec, 19:45" in English; "18 دسمبر، 07:45 PM" in Urdu, the time in its own order. `date` picks the date parts. */
export function factoryDateTime(value: number | Date, language: Language, date: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }) {
  if (language !== 'ur') return new Intl.DateTimeFormat('en-GB', { ...date, hour: '2-digit', minute: '2-digit', timeZone: zone }).format(value);
  return `${new Intl.DateTimeFormat('ur-PK-u-nu-latn', { ...date, timeZone: zone }).format(value)}، ${factoryClock(value, 'ur')}`;
}
