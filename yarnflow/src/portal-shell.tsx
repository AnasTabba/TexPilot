// The frame both outside portals share (buyers at #/buyer, suppliers at #/supplier): the factory's name at the top,
// the signed-in company with an obvious Sign out, the sign-in page with what the portal is for, a password field with
// Show and its rule in sight before typing, and server refusals as plain sentences in English and Urdu.
import { useContext, useId, useState, type ReactNode } from 'react';
import { Check, Eye, EyeOff, LogOut } from 'lucide-react';
import { Cone } from './Cone';
import { InventoryError } from './inventory-client';
import { AsyncForm, FormProblems } from './shared/forms';
import { LanguageSelect, useLanguage } from './shared/i18n';
import { isolate } from './shared/bidi';
import './portal.css';

export type PortalKind = 'buyer' | 'supplier';
export const PASSWORD_MIN = 12;

/** Top bar: the factory's name leads; the portal and TexPilot follow small. Signed in, the company and Sign out. */
export function PortalHeader({ kind, factory, company, person, onSignOut }: { kind: PortalKind; factory: string | null; company?: string; person?: string; onSignOut?: () => void }) {
  const { t } = useLanguage();
  return <header className="erp-portal-header portal-header">
    <div className="portal-id">
      <Cone hue={kind === 'buyer' ? '#2f6fd6' : '#0f8a8a'} size={30} />
      <div>
        <strong className="portal-factory">{factory || t('Factory portal', 'فیکٹری پورٹل')}</strong>
        <span className="portal-kind">{kind === 'buyer' ? t('Buyer portal', 'خریدار پورٹل') : t('Supplier portal', 'سپلائر پورٹل')}<span aria-hidden="true"> · </span><span className="live-brand">TexPilot</span></span>
      </div>
    </div>
    <LanguageSelect />
    {onSignOut && <div className="portal-account">
      {company && <span className="portal-account-name"><bdi>{company}</bdi>{person && <small><bdi>{person}</bdi></small>}</span>}
      <button type="button" className="button portal-signout" onClick={onSignOut}><LogOut size={18} aria-hidden="true" />{t('Sign out', 'سائن آؤٹ')}</button>
    </div>}
  </header>;
}

/** The signed-out page: what this portal is for beside the sign-in card (two columns on a laptop, stacked on a phone). */
export function PortalAuth({ kind, factory, points, children }: { kind: PortalKind; factory: string | null; points: [string, string][]; children: ReactNode }) {
  const { t } = useLanguage();
  const name = factory || t('our factory', 'ہماری فیکٹری');
  return <div className="portal-auth">
    <section className="portal-intro" aria-labelledby="portal-intro-title">
      <h1 id="portal-intro-title">{kind === 'buyer' ? t(`Buy from ${name}`, `${isolate(name)} سے خریداری`) : t(`Supply to ${name}`, `${isolate(name)} کو سپلائی`)}</h1>
      <ul>{points.map(([en, ur]) => <li key={en}><Check size={18} aria-hidden="true" />{t(en, ur)}</li>)}</ul>
    </section>
    <div className="portal-card">{children}</div>
  </div>;
}

/** Password with Show/Hide and, for a new password, its one rule in sight before typing and ticked once met. */
export function PasswordField({ label, value, onChange, isNew = false, rule = isNew, name }: { label: string; value: string; onChange: (value: string) => void; isNew?: boolean; rule?: boolean; name?: string }) {
  const { t } = useLanguage();
  const id = useId(), hint = useId();
  const [shown, setShown] = useState(false);
  const met = value.length >= PASSWORD_MIN && value.trim().length >= PASSWORD_MIN;
  // A field the form's own check flagged (AsyncForm validate, listed above the fields) is marked invalid for a screen reader.
  const invalid = useContext(FormProblems).some(item => name !== undefined && item[2] === name);
  return <div className="live-field portal-password-field">
    <label htmlFor={id}>{label}</label>
    <div className="portal-password" dir="ltr">
      <input id={id} name={name} type={shown ? 'text' : 'password'} autoComplete={isNew ? 'new-password' : 'current-password'} value={value} onChange={event => onChange(event.target.value)}
        required minLength={PASSWORD_MIN} maxLength={128} dir="ltr" spellCheck={false} autoCapitalize="none" aria-describedby={rule ? hint : undefined} aria-invalid={invalid || undefined} />
      <button type="button" className="portal-reveal" aria-controls={id} aria-pressed={shown} aria-label={shown ? t('Hide password', 'پاس ورڈ چھپائیں') : t('Show password', 'پاس ورڈ دکھائیں')} onClick={() => setShown(!shown)}>
        {shown ? <EyeOff size={20} aria-hidden="true" /> : <Eye size={20} aria-hidden="true" />}
      </button>
    </div>
    {rule && <span id={hint} className={`portal-hint${met ? ' is-met' : ''}`}>{met ? <Check size={16} aria-hidden="true" /> : null}
      {t(`At least ${PASSWORD_MIN} characters. A short sentence is easy to remember.`, `کم از کم ${PASSWORD_MIN} حروف۔ ایک چھوٹا جملہ یاد رکھنا آسان ہے۔`)}
      {!met && value.length > 0 && <> <bdi dir="ltr">({value.length}/{PASSWORD_MIN})</bdi></>}</span>}
  </div>;
}

/** The portal's refusals and failures as sentences a customer can act on. Unknown server words pass through unchanged. */
const plain: [RegExp, string][] = [
  [/^Email and password do not match\.$/, 'That email and password do not match. Check both and try again.'],
  [/^Too many incorrect passwords/, 'Too many wrong passwords. This account is locked for 15 minutes; try again after that.'],
  [/^Use a password with 12–128 characters\.$/, 'Passwords have at least 12 characters.'],
  [/^This email is already registered/, 'This email already has an account. Sign in instead, or ask the factory to reset it.'],
  [/^Sign in to the (buyer|supplier) portal\.$/, 'Your session has ended. Sign in again to continue.'],
];
export const SESSION_ENDED = 'Your session has ended. Sign in again to continue.';
export function portalProblem(error: unknown): Error {
  if (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')) return new Error('No connection to the factory. Check your internet and try again.');
  if (!(error instanceof Error)) return new Error('This could not be saved. Try again.');
  const hit = plain.find(([pattern]) => pattern.test(error.message));
  const message = hit ? hit[1] : error.message;
  return error instanceof InventoryError ? new InventoryError(message, error.status, error.code) : new Error(message);
}

/** Calls one portal route; any refusal comes back as a plain sentence, and a lost session (401 once signed in) runs `ended`. */
export function guarded(request: <T>(path: string, data?: unknown) => Promise<T>, open: readonly string[], ended: () => void) {
  return async <T,>(path: string, data?: unknown): Promise<T> => {
    try { return await request<T>(path, data); }
    catch (error) {
      if (error instanceof InventoryError && error.status === 401 && !open.some(prefix => path.startsWith(prefix))) ended();
      throw portalProblem(error);
    }
  };
}

/**
 * The first sign-in with a starting password the factory gave ("Give portal access", server/portal-access.mjs): the
 * portal opens only after the company chooses its own password. The starting password was just typed at sign-in and is
 * held in memory only, so it is sent as the current password without asking for it again. SECURITY.md 3.2b.
 */
export function ChooseOwnPassword({ current, send, onDone, onSignOut }: { current: string; send: (body: { currentPassword: string; newPassword: string }) => Promise<unknown>; onDone: () => Promise<void>; onSignOut: () => void }) {
  const { t } = useLanguage();
  const [password, setPassword] = useState(''), [again, setAgain] = useState('');
  return <>
    <AsyncForm title={t('Choose your own password', 'اپنا پاس ورڈ چنیں')} detail={t('The factory gave you a starting password. Choose your own now; after that the starting password stops working.', 'فیکٹری نے آپ کو ابتدائی پاس ورڈ دیا تھا۔ اب اپنا پاس ورڈ چنیں؛ اس کے بعد ابتدائی پاس ورڈ کام نہیں کرے گا۔')}
      submit={t('Save my password', 'میرا پاس ورڈ محفوظ کریں')} note={t('Only you know this password. The factory cannot see it.', 'یہ پاس ورڈ صرف آپ جانتے ہیں۔ فیکٹری اسے نہیں دیکھ سکتی۔')}
      // The app's own list in the reader's language, instead of the browser's bubble (English on most phones).
      validate={() => [
        ...(password.trim().length < PASSWORD_MIN ? [[`The new password needs at least ${PASSWORD_MIN} characters.`, `نئے پاس ورڈ میں کم از کم ${PASSWORD_MIN} حروف ہونے چاہییں۔`, 'new-password'] as const] : []),
        ...(again !== password ? [['The two passwords are not the same. Type the same password twice.', 'دونوں پاس ورڈ ایک جیسے نہیں۔ ایک ہی پاس ورڈ دو بار لکھیں۔', 'new-password-again'] as const] : []),
      ]}
      onSubmit={async () => {
        if (password !== again) throw new Error(t('The passwords do not match.', 'پاس ورڈ ایک جیسے نہیں ہیں۔'));
        const squash = (value: string) => value.toLowerCase().replace(/[\s_-]/g, '');
        if (password === current || squash(password).includes(squash(current))) throw new Error(t('Choose a password that is different from the starting password.', 'ایسا پاس ورڈ چنیں جو ابتدائی پاس ورڈ سے مختلف ہو۔'));
        await send({ currentPassword: current, newPassword: password }); setPassword(''); setAgain(''); await onDone();
      }}>
      <PasswordField label={t('New password', 'نیا پاس ورڈ')} value={password} onChange={setPassword} isNew name="new-password" />
      <PasswordField label={t('New password again', 'نیا پاس ورڈ دوبارہ')} value={again} onChange={setAgain} isNew rule={false} name="new-password-again" />
    </AsyncForm>
    <button type="button" className="live-text-button portal-not-now" onClick={onSignOut}>{t('Not now, sign out', 'ابھی نہیں، سائن آؤٹ کریں')}</button>
  </>;
}
