import { createContext, useContext, useEffect, useRef, useState, useId, Children, cloneElement, isValidElement, type ReactElement, type FormEvent, type ReactNode } from 'react';
import { Check, CheckCheck, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { serverText, translate, useLanguage } from './i18n';
import { ActionBar, KeyFacts } from './ui';
import { useForgetKept } from './kept-draft';

// A blur message that appears while the pointer is still pressed moves the button under it, and that click is lost.
// Wait until the press has finished (its click has been dispatched) before showing such a message.
let pressing = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { pressing = true; }, true);
  window.addEventListener('pointerup', () => { pressing = false; }, true);
  window.addEventListener('pointercancel', () => { pressing = false; }, true);
}
export function afterPress(run: () => void) {
  if (!pressing) { run(); return; }
  window.addEventListener('pointerup', () => { setTimeout(run, 0); }, { once: true, capture: true });
}


/** What went wrong, as a sentence in the reader's language: a server refusal through serverText (its Urdu, or a plain
 * Urdu line with the English kept after it), anything else as "This could not be saved". */
export const errorMessage = (error: unknown, language: 'en' | 'ur' = 'en') => {
  if (error instanceof Error && error.message === 'The two PINs are different. Type the same 4 digits twice.') return translate(language, error.message, 'دونوں پن مختلف ہیں۔ ایک ہی چار ہندسے دو بار درج کریں۔');
  if (error instanceof Error && error.message) return serverText(language, error.message);
  return translate(language, 'This could not be saved. Try again.', 'محفوظ نہیں ہو سکا۔ دوبارہ کوشش کریں۔');
};
/** True when the server answered and refused the save (a 4xx): nothing was stored under its request id, so a form may draw
 * a new one. A lost answer (no status) or a server error (5xx) may have saved it, so the kept id stays for the retry. */
export const refused = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500;
};
/** [English, Urdu, control name?]. With a name, the problem is also shown under that control and links to it. */
export type FormProblem = readonly [string, string, string?];
/** Problems the surrounding form found with its own rules; a Field shows the one for its control's `name`. */
export const FormProblems = createContext<readonly FormProblem[]>([]);

export function Field({ children, className = '' }: { children: ReactNode; className?: string }) {
  const { t } = useLanguage();
  const formProblems = useContext(FormProblems);
  const [error, setError] = useState<{ english: string; urdu?: string } | null>(null);
  // A field is checked on blur only after it was edited: an untouched empty field that shouted on blur
  // shifted the form under the pointer, so the first click on Cancel or Close never landed.
  const [edited, setEdited] = useState(false);
  const controlId = useId(); const errorId = useId();
  const nodes = Children.toArray(children);
  const label = nodes.filter(child => typeof child === 'string' || typeof child === 'number');
  const name = (nodes.find(isValidElement) as ReactElement<{ name?: string }> | undefined)?.props.name;
  // The browser's own message wins; otherwise the form's rule for this control (e.g. "Weight must be more than 0.").
  const custom = name ? formProblems.find(problem => problem[2] === name) : undefined;
  const shown = error ?? (custom ? { english: custom[0], urdu: custom[1] } : null);
  function validate(target: EventTarget) {
    if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement)) return;
    const validity = target.validity;
    setError(validity.valid ? null : { english: target.validationMessage, urdu:
      validity.valueMissing ? 'یہ خانہ پُر کریں۔'
      : validity.typeMismatch ? 'درست معلومات درج کریں۔'
      : validity.patternMismatch ? 'بتائے گئے طریقے سے درج کریں۔'
      : validity.tooShort ? 'مزید حروف یا ہندسے درج کریں۔'
      : validity.tooLong ? 'حروف یا ہندسے کم کریں۔'
      : validity.rangeUnderflow ? 'یہ عدد کم از کم حد سے کم ہے۔'
      : validity.rangeOverflow ? 'یہ عدد زیادہ سے زیادہ حد سے بڑا ہے۔'
      : validity.stepMismatch ? 'مقررہ وقفے کے مطابق عدد درج کریں۔'
      : validity.badInput ? 'درست عدد درج کریں۔' : undefined });
  }
  return <div className={`live-field ${className}`} onBlur={e => { if (edited) { const target = e.target; afterPress(() => validate(target)); } }} onInvalid={e => validate(e.target)} onChange={e => { setEdited(true); if (error) validate(e.target); }}>
    <label htmlFor={controlId}>{label}</label>
    {nodes.filter(isValidElement).map(child => cloneElement(child as ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>, { id: controlId, 'aria-describedby': shown ? errorId : undefined, 'aria-invalid': !!shown }))}
    {shown && <span id={errorId} className="live-field-error"><TriangleAlert size={18} aria-hidden="true" />{t(shown.english, shown.urdu)}</span>}
  </div>;
}

/**
 * Problems found before saving, all at once; the entered values stay. Each problem with a control name is a button
 * that moves focus to that control. When `attempt` grows (a blocked save), focus moves to this summary.
 */
export function ProblemList({ problems, id, attempt }: { problems: readonly FormProblem[]; id?: string; attempt?: number }) {
  const { t } = useLanguage();
  const box = useRef<HTMLDivElement>(null); const headingId = useId();
  useEffect(() => { if (attempt) { box.current?.focus(); box.current?.scrollIntoView({ block: 'nearest' }); } }, [attempt]);
  if (!problems.length) return null;
  const pick = (field: string) => {
    const control = box.current?.closest('form')?.elements.namedItem(field);
    if (control instanceof HTMLElement) { control.focus(); control.scrollIntoView({ block: 'center' }); }
  };
  // Focused on a blocked save, so it is not also an alert (that would read it twice).
  return <div className="live-error live-problems" role={attempt === undefined ? 'alert' : 'group'} aria-labelledby={headingId} id={id} ref={box} tabIndex={-1}><TriangleAlert size={20} aria-hidden="true" /><div><p id={headingId}>{problems.length === 1 ? t('Check this before saving:', 'محفوظ کرنے سے پہلے یہ درست کریں:') : t(`Check these ${problems.length} things before saving:`, `محفوظ کرنے سے پہلے یہ ${problems.length} چیزیں درست کریں:`)}</p><ul>{problems.map(([en, ur, field]) => <li key={en}>{field ? <button type="button" className="live-problem-link" onClick={() => pick(field)}>{t(en, ur)}</button> : t(en, ur)}</li>)}</ul></div></div>;
}

/**
 * `kept`: the key under which the fields of this form keep their draft across an idle lock (useKeptDraft keys
 * `kept` or `kept/field`). A save that succeeds, Cancel and Close forget that draft.
 */
export function AsyncForm({ title, detail, children, submit, onSubmit, onCancel: cancelled, review, note, validate, kept }: { title: string; detail?: string; children: ReactNode; submit: string; onSubmit: () => Promise<void>; onCancel?: () => void; review?: ReactNode; note?: string; validate?: () => readonly FormProblem[]; kept?: string }) {
  const { language, t } = useLanguage();
  const forget = useForgetKept();
  const onCancel = cancelled ? () => { forget(kept); cancelled(); } : undefined;
  const [busy, setBusy] = useState(false); const [error, setError] = useState<{ cause: unknown } | null>(null); const [reviewing, setReviewing] = useState(false);
  // After a blocked attempt the list follows every edit, so a fixed field drops off at once.
  const [checked, setChecked] = useState(false); const [attempt, setAttempt] = useState(0);
  const problems = checked && validate ? validate() : [];
  const form = useRef<HTMLFormElement>(null); const heading = useRef<HTMLHeadingElement>(null); const problemsId = useId();
  useEffect(() => { if (matchMedia('(pointer: fine)').matches) form.current?.querySelector<HTMLInputElement>('input,select,textarea')?.focus(); }, []);
  useEffect(() => { if (reviewing) heading.current?.focus(); }, [reviewing]);
  async function save(event: FormEvent) {
    event.preventDefault(); if (busy) return;
    if (validate) {
      // The browser's own checks still run (each field shows its message), but no longer one bubble at a time.
      const fieldsOk = form.current?.checkValidity() ?? true;
      const found = validate();
      if (found.length || !fieldsOk) {
        setChecked(true); setReviewing(false); setError(null); setAttempt(value => value + 1);
        // Only the browser's checks failed: there is no summary, so go to the first field it flagged.
        if (!found.length) form.current?.querySelector<HTMLElement>('input:invalid, select:invalid, textarea:invalid')?.focus();
        return;
      }
    }
    if (review && !reviewing) { setReviewing(true); setError(null); return; }
    setBusy(true); setError(null);
    try { await onSubmit(); forget(kept); } catch (error) { setError({ cause: error }); } finally { setBusy(false); }
  }
  const facts = review && isValidElement(review) && review.type === 'dl' ? Children.toArray((review.props as { children?: ReactNode }).children).flatMap(row => {
    if (!isValidElement(row)) return [];
    const cells = Children.toArray((row.props as { children?: ReactNode }).children);
    const label = cells.find(cell => isValidElement(cell) && cell.type === 'dt');
    const value = cells.find(cell => isValidElement(cell) && cell.type === 'dd');
    if (!label || !value || !isValidElement(label) || !isValidElement(value)) return [];
    return [{ label: Children.toArray((label.props as { children?: ReactNode }).children).join(''), value: (value.props as { children?: ReactNode }).children }];
  }) : [];
  return <form className="live-panel live-form" ref={form} onSubmit={save} aria-label={t(title)} noValidate={!!validate}>
    <div className="live-panel-heading"><div><h2 ref={heading} tabIndex={-1}>{reviewing ? t('Review before saving', 'محفوظ کرنے سے پہلے جائزہ لیں') : t(title)}</h2>{detail && !reviewing && <p>{t(detail)}</p>}</div>{onCancel && <button className="live-icon-button" type="button" onClick={onCancel} disabled={busy} aria-label={t('Close form', 'فارم بند کریں')}><X aria-hidden="true" /></button>}</div>
    {review && <ol className="yf-steps yf-formsteps" aria-label={t('Entry steps', 'اندراج کے مراحل')}><li className={reviewing ? 'done' : 'current'} aria-current={reviewing ? undefined : 'step'}><span>{reviewing ? <Check size={14} aria-hidden="true" /> : 1}</span>{t('Details', 'تفصیلات')}</li><li className={reviewing ? 'current' : ''} aria-current={reviewing ? 'step' : undefined}><span>2</span>{t('Review and save', 'جائزہ لیں اور محفوظ کریں')}</li></ol>}
    {!reviewing && <ProblemList problems={problems} id={problemsId} attempt={attempt} />}
    <fieldset disabled={busy} hidden={reviewing}><FormProblems.Provider value={problems}>{children}</FormProblems.Provider></fieldset>
    {reviewing && <section className="live-review" aria-label={t('Entry summary', 'اندراج کا خلاصہ')}><h3>{t(title)}</h3>{facts.length ? <KeyFacts items={facts} /> : review}<p>{t('Check these register values. Stock changes only after you save.', 'رجسٹر کی یہ تفصیلات جانچ لیں۔ اسٹاک صرف محفوظ کرنے کے بعد بدلے گا۔')}</p></section>}
    {error && <p className="live-error" role="alert"><TriangleAlert size={20} aria-hidden="true" />{errorMessage(error.cause, language)}</p>}
    <ActionBar primary={{ label: busy ? t('Saving…', 'محفوظ ہو رہا ہے…') : review && !reviewing ? t('Review entry', 'اندراج کا جائزہ لیں') : t(submit), icon: busy ? <LoaderCircle className="live-spinning" size={20} aria-hidden="true" /> : <CheckCheck size={20} aria-hidden="true" />, onClick: () => {}, type: 'submit', disabled: busy }} secondary={reviewing ? { label: t('Edit entry', 'اندراج بدلیں'), onClick: () => { setReviewing(false); setError(null); }, disabled: busy } : onCancel ? { label: t('Cancel', 'منسوخ کریں'), onClick: onCancel, disabled: busy } : undefined} />
    <p className="live-form-note">{note != null ? t(note) : review ? t('Review the entry before saving it.', 'محفوظ کرنے سے پہلے اندراج کا جائزہ لیں۔') : t('Saved for the whole team when confirmed.', 'تصدیق کے بعد پوری ٹیم کے لیے محفوظ ہوگا۔')}</p>
  </form>;
}
