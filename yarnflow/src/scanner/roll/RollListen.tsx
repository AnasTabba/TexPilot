// "Listen": the roll's result read aloud with the phone's own voice (speechSynthesis), in the app's language. Many on
// the floor read Urdu slowly or not at all, and hands are busy on the machine. Urdu needs an Urdu voice on the phone;
// without one the summary is read in English and a small line says so.
import { useEffect, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { useLanguage } from '../../shared/i18n';
import type { RollReportWire } from '../scanner-client';
import { lettersFor, machineFindings, pct, verdictWord } from './roll-grade';
import type { Grade } from './roll-score';
import type { Roll } from './roll-store';
import { summarize } from './roll-summary';

type T = (en: string, ur?: string) => string;

/** Grade letters as they are said: "B" in English, "بی" in Urdu, so an Urdu voice does not spell a Latin letter. */
function said(g: Grade, t: T) {
  return g === 'A' ? t('A', 'اے') : g === 'B' ? t('B', 'بی') : g === 'C' ? t('C', 'سی') : t('Reject', 'مسترد');
}

/** The short summary that is read out, from what the report shows: TexPilot's grade when it is the one on screen,
 * the count on this phone otherwise. "Roll 1042, Denim 3/1. Grade B or C, borderline. 12 faults, 4 from Roller 3." */
export function rollSpeech(roll: Roll, t: T, report: RollReportWire | null): string {
  // Names typed in Latin stay in their own direction inside an Urdu sentence on screen; the voice skips the marks.
  const iso = (name: string) => `\u2068${name.replace(/ /g, '\u00a0')}\u2069`;
  const no = iso(roll.rollNo), fabric = iso(roll.fabric);
  const parts: string[] = [];
  if (roll.sample) parts.push(t('Sample roll, not an actual inspection.', 'نمونے کا رول، اصل جانچ نہیں۔'));
  parts.push(roll.fabric ? t(`Roll ${no}, ${fabric}.`, `رول ${no}، ${fabric}۔`) : t(`Roll ${no}.`, `رول ${no}۔`));
  let faults: number;
  if (report) {
    const g = report.grade;
    if (g.verdict === 'INSUFFICIENT_COVERAGE') {
      parts.push(t(`Not graded yet. ${pct(g.coverage)} of the roll is photographed.`, `ابھی گریڈ نہیں۔ رول کا ${pct(g.coverage)} تصویر میں ہے۔`));
    } else {
      const [lo, hi] = lettersFor(g.points_per_100, roll.limits);
      const grade = lo === hi ? t(`Grade ${said(lo, t)}`, `گریڈ ${said(lo, t)}`) : t(`Grade ${said(lo, t)} or ${said(hi, t)}`, `گریڈ ${said(lo, t)} یا ${said(hi, t)}`);
      parts.push(`${grade}${t(', ', '، ')}${verdictWord(g.verdict, t).toLowerCase()}${t('.', '۔')}`);
    }
    faults = report.defects.length;
  } else {
    const s = summarize(roll);
    parts.push(s.grade === 'R' ? t('Rejected, over the buyer’s limit.', 'مسترد، خریدار کی حد سے زیادہ۔') : t(`Grade ${said(s.grade, t)}.`, `گریڈ ${said(s.grade, t)}۔`));
    faults = s.confirmed.length;
  }
  const count = faults === 0 ? t('No faults', 'کوئی خرابی نہیں') : faults === 1 ? t('One fault', 'ایک خرابی') : t(`${faults} faults`, `${faults} خرابیاں`);
  // The strongest machine pattern: a roller named by the factory's own list, or by its size.
  const roller = report ? machineFindings(report).filter(f => f.kind === 'repeating').sort((a, b) => b.defect_ids.length - a.defect_ids.length)[0] : undefined;
  if (roller) {
    const n = roller.defect_ids.length;
    const where = roller.machine ? iso(roller.machine) : t('one roller', 'ایک رولر');
    parts.push(t(`${count}, ${n} from ${where}.`, `${count}، ${n} ${where} سے۔`));
  } else parts.push(`${count}${t('.', '۔')}`);
  return parts.join(' ');
}

const en: T = english => english;
const isUrdu = (v: SpeechSynthesisVoice) => /^ur([-_]|$)/i.test(v.lang);
function englishVoice(voices: SpeechSynthesisVoice[]) {
  return ['en-PK', 'en-IN', 'en-GB', 'en-US'].map(l => voices.find(v => v.lang.replace('_', '-').toLowerCase() === l.toLowerCase())).find(Boolean)
    ?? voices.find(v => /^en/i.test(v.lang)) ?? null;
}

/** The phone's voices, which some browsers only list after a "voiceschanged" event. */
function useVoices() {
  const supported = typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance === 'function';
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => supported ? speechSynthesis.getVoices() : []);
  useEffect(() => {
    if (!supported) return;
    const load = () => setVoices(speechSynthesis.getVoices());
    load();
    speechSynthesis.addEventListener?.('voiceschanged', load);
    return () => speechSynthesis.removeEventListener?.('voiceschanged', load);
  }, [supported]);
  return { supported, voices };
}

export function RollListen({ roll, report }: { roll: Roll; report: RollReportWire | null }) {
  const { t, language } = useLanguage();
  const { supported, voices } = useVoices();
  const [speaking, setSpeaking] = useState(false);
  const urduVoice = voices.find(v => /^ur[-_]PK$/i.test(v.lang)) ?? voices.find(isUrdu) ?? null;
  const fallback = language === 'ur' && !urduVoice;
  const text = rollSpeech(roll, fallback ? en : t, report);

  // Leaving the report, or a new grade, stops the voice.
  useEffect(() => () => { if (supported) speechSynthesis.cancel(); }, [supported, roll.id]);
  if (!supported) return null;

  function listen() {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/[\u2068\u2069]/g, '').replace(/\u00a0/g, ' '));
    const voice = fallback || language !== 'ur' ? englishVoice(voices) : urduVoice;
    u.lang = voice?.lang ?? (fallback || language !== 'ur' ? 'en-GB' : 'ur-PK');
    try { if (voice) u.voice = voice; } catch { /* lang alone picks the voice */ }
    u.rate = 0.95;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    speechSynthesis.speak(u);
  }
  function stop() { speechSynthesis.cancel(); setSpeaking(false); }

  return (
    <div className="rl-listen">
      {speaking
        ? <button type="button" className="sc-pill is-ink is-small rl-listen-btn" onClick={stop}><Square size={15} fill="currentColor" aria-hidden="true" />{t('Stop', 'روکیں')}</button>
        : <button type="button" className="sc-pill is-pale is-small rl-listen-btn" onClick={listen} aria-describedby={fallback ? 'rl-listen-note' : undefined}>
            <Volume2 size={18} aria-hidden="true" />{t('Listen', 'سنیں')}
          </button>}
      {fallback && <small id="rl-listen-note" className="rl-listen-note">{t('No Urdu voice on this phone, so it reads in English.', 'اس فون پر اردو آواز نہیں، اس لیے انگریزی میں سنائے گا۔')}</small>}
      <p key={fallback ? 'en' : 'ur'} className="rl-listen-text" role="status" dir={fallback ? 'ltr' : 'auto'}>{speaking ? text : ''}</p>
    </div>
  );
}
