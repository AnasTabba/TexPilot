import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { Globe2 } from 'lucide-react';

export type Language = 'en' | 'ur';
const storageKey = 'yf-language';
const storedLanguage = (): Language => { try { return localStorage.getItem(storageKey) === 'ur' ? 'ur' : 'en'; } catch { return 'en'; } };

// The Urdu dictionary (translations.ts and the scanner's paired copy, about 80 KB) loads only for Urdu, so an English
// phone's first download is smaller. It starts loading at once when the phone was left in Urdu.
type Dictionary = typeof import('./urdu-dictionary');
let dictionary: Dictionary | null = null;
let loading: Promise<boolean> | null = null;
/** Resolves true once the Urdu dictionary is here, false if it could not be fetched (offline before it was saved). */
export function loadUrdu(): Promise<boolean> {
  if (dictionary) return Promise.resolve(true);
  return loading ??= import('./urdu-dictionary').then(module => { dictionary = module; return true; }, () => { loading = null; return false; });
}
if (storedLanguage() === 'ur') void loadUrdu();

export function translate(language: Language, english: string, translation?: string): string {
  return language === 'ur' ? translation || dictionary?.urdu[english] || dictionary?.scannerUrdu[english] || english : english;
}

const COULD_NOT = 'یہ کام مکمل نہیں ہو سکا۔ ریفریش کر کے دوبارہ کوشش کریں۔';
/** A sentence the server sent (a refusal or an error), in the reader's language. Urdu comes from the dictionary or the
 * server's own sentence list (server-urdu.ts, exact or by pattern). A sentence with no Urdu yet reads as a plain Urdu
 * line with the English kept after it, isolated, so an Urdu reader is never left with English alone and nothing is lost
 * for whoever helps them. tests/server-errors-urdu.test.ts keeps that fallback for new sentences only. */
export function serverText(language: Language, message: string): string {
  // Already Urdu (a screen's own words, or errorMessage(error, 'ur')): shown as it is.
  if (language !== 'ur' || !message || /[\u0600-\u06ff]/.test(message)) return message;
  if (!dictionary) return message;
  return dictionary.urdu[message] || dictionary.scannerUrdu[message] || dictionary.serverUrduFor(message, dictionary.urdu) || `${COULD_NOT} (\u2068${message}\u2069)`;
}

/** fromServer: a sentence the server sent (an error), in the reader's language; see serverText. */
type LanguageState = { language: Language; setLanguage: (language: Language) => void; t: (english: string, urdu?: string) => string; fromServer: (message: string) => string };
const LanguageContext = createContext<LanguageState>({ language: 'en', setLanguage: () => {}, t: english => english, fromServer: message => message });

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setShown] = useState<Language>(storedLanguage);
  // Opened in Urdu: the page's loading state (the brand name, as index.html draws it before the code is here) shows
  // until the dictionary is here, so no screen flashes half in English. On a first visit the dictionary downloads
  // beside the app's own files (vite-urdu-start.ts); on a phone that has them saved it comes with them. If it cannot
  // come (offline before it was saved), Urdu still shows, with the Urdu each screen carries itself.
  const [ready, setReady] = useState(() => language === 'en' || !!dictionary);
  const [, setLoaded] = useState(!!dictionary);
  useEffect(() => { if (!ready) void loadUrdu().then(() => setReady(true)); }, [ready]);
  // Switched by hand: the switch shows at once and the dictionary's words follow when it arrives.
  const update = useCallback((next: Language) => {
    setShown(next);
    if (next === 'ur' && !dictionary) void loadUrdu().then(loaded => setLoaded(loaded));
  }, []);
  const setLanguage = useCallback((next: Language) => {
    update(next);
    try { localStorage.setItem(storageKey, next); } catch { /* The language still works for this visit. */ }
  }, [update]);
  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'ur' ? 'rtl' : 'ltr';
  }, [language]);
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === storageKey) update(event.newValue === 'ur' ? 'ur' : 'en'); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [update]);
  const words = language === 'ur' && !!dictionary; // a new t once the dictionary arrives, so screens draw again with it
  const t = useCallback((english: string, urdu?: string) => translate(language, english, urdu), [language, words]);
  const fromServer = useCallback((message: string) => serverText(language, message), [language, words]);
  const value = useMemo(() => ({ language, setLanguage, t, fromServer }), [language, setLanguage, t, fromServer]);
  return <LanguageContext.Provider value={value}>{ready ? children : <StartingUp />}</LanguageContext.Provider>;
}

/** The same loading state index.html and scan.html draw before the app's code is here (styled there). */
function StartingUp() {
  return <div className="tp-boot" aria-busy="true"><span>TexPilot</span><span className="tp-boot-bar" /></div>;
}

export const useLanguage = () => useContext(LanguageContext);

export function LanguageSelect() {
  const { language, setLanguage, t } = useLanguage();
  // Each language's name is read in its own language (lang), whatever the page's language is.
  return <div className="yf-language" role="group" aria-label={t('Language', 'زبان')} dir="ltr">
    <span className="yf-language-globe"><Globe2 size={17} aria-hidden="true" /></span>
    <button type="button" aria-pressed={language === 'en'} aria-label="EN — Switch language to English" lang="en" onClick={() => setLanguage('en')}>EN</button>
    <button type="button" aria-pressed={language === 'ur'} lang="ur" dir="rtl" onClick={() => setLanguage('ur')}>اردو</button>
  </div>;
}
