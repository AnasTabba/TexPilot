import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Delete, KeyRound, LockKeyhole, LoaderCircle, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react';
import { errorMessage } from './forms';
import { InventoryError, inventoryRequest as api, pinCancelled, postLogout, roleLabel, setPinAsker, type Role } from './session';
import { useLanguage } from './i18n';
import { noteActivity } from './idle-lock';
import { idleLockedLine } from './IdleLock';
import './auth.css';
// The hero is decoration: WebP (41 KB, was an 87 KB JPEG), and on a phone a wide crop (27 KB) of the band the
// phone shows, cut so the hole stays at 67% 30% where the pin points (object-position in auth.css).
import heroImage from './assets/signin-denim.webp';
import heroWide from './assets/signin-denim-wide.webp';

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return <span className={`yf-avatar${large ? ' is-large' : ''}`} aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span>;
}
const pinInput = { type: 'password', inputMode: 'numeric', pattern: '[0-9]{4}', minLength: 4, maxLength: 4, autoComplete: 'off', required: true, dir: 'ltr' } as const;
// 'choose': the PIN just used was set by an admin or the starting PIN, so the person picks their own before anything opens.
type Step = { at: 'people' } | { at: 'pin'; name: string } | { at: 'choose'; name: string; currentPin: string };

/** Sign-in: choose your name, enter your 4-digit PIN. Admins create accounts. */
export default function SignIn({ onSignedIn: signedIn, sessionEnded = false, scanner = false, lockedName = '' }: { onSignedIn: (who?: { role?: Role; workspace?: string }) => Promise<void>; sessionEnded?: boolean; scanner?: boolean; lockedName?: string }) {
  const { t, language, setLanguage, fromServer } = useLanguage();
  const [list, setList] = useState<{ workspace: string; people: { name: string; role: Role }[] } | null>(null);
  const [loadError, setLoadError] = useState(''); const [retry, setRetry] = useState(0);
  // After an idle lock the same person is most likely back, so their PIN pad opens first.
  const [step, setStep] = useState<Step>(() => lockedName ? { at: 'pin', name: lockedName } : { at: 'people' });
  useEffect(() => {
    setLoadError('');
    api<{ workspace: string; people: { name: string; role: Role }[] }>('/auth/people').then(setList).catch(error => setLoadError(errorMessage(error)));
  }, [retry]);
  const back = () => setStep({ at: 'people' });
  // The factory's name came with the names list: passed on, so the app need not ask for it again (the scanner prints it).
  const onSignedIn = (who?: { role?: Role }) => signedIn({ ...who, workspace: list?.workspace });
  return <main className="tp-signin" data-step={step.at} data-app={scanner ? 'scanner' : 'workspace'}>
    <header className="tp-signin-bar yf-signin-rail">
      <span className="tp-wordmark" dir="ltr"><span className="tp-wordmark-dot" aria-hidden="true" />TexPilot</span>
      <div className="tp-lang yf-signin-languages" role="group" aria-label={t('Language', 'زبان')} dir="ltr">
        <button type="button" aria-pressed={language === 'en'} onClick={() => setLanguage('en')} lang="en">EN</button>
        <button type="button" aria-pressed={language === 'ur'} onClick={() => setLanguage('ur')} lang="ur" dir="rtl">اردو</button>
      </div>
    </header>
    <figure className="tp-signin-hero" aria-hidden="true">
      <picture>
        <source media="(max-width: 899px)" srcSet={heroWide} width={780} height={578} />
        <img src={heroImage} alt="" width={780} height={1040} decoding="async" fetchPriority="low" />
      </picture>
      <span className="tp-hero-pin"><b>{t('Hole', 'سوراخ')}</b></span>
      <figcaption>
        <strong>{scanner ? t('TexPilot checks every roll.', 'ٹیکس پائلٹ ہر رول جانچتا ہے۔') : t('Yarn comes in, fabric goes out.', 'دھاگا اندر، کپڑا باہر۔')}</strong>
        {!scanner && <FactoryClock workspace={list?.workspace ?? ''} />}
      </figcaption>
    </figure>
    <section className="tp-signin-panel yf-signin-sheet">
      {step.at === 'people' && <div className="tp-signin-step yf-signin-step" key="people">
        <h1>{t('Who are you?', 'آپ کون ہیں؟')}</h1>
        <p className="tp-signin-lead">{scanner ? t('Tap your name, then your PIN.', 'اپنا نام منتخب کریں، پھر اپنا پن۔') : t('Tap your name to start.', 'شروع کرنے کے لیے اپنا نام منتخب کریں۔')}</p>
        {sessionEnded && <p className="tp-signin-note" role="status"><LockKeyhole size={18} aria-hidden="true" />{t('Your session ended. Sign in again to continue.', 'آپ کا سیشن ختم ہو گیا۔ جاری رکھنے کے لیے دوبارہ سائن اِن کریں۔')}</p>}
        {loadError && <p className="tp-signin-note is-bad" role="alert"><TriangleAlert size={18} aria-hidden="true" />{fromServer(loadError)}<button type="button" className="tp-pill-link" onClick={() => setRetry(n => n + 1)}><RefreshCw size={16} aria-hidden="true" />{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
        {!list && !loadError && <ul className="tp-people is-loading" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map(i => <li key={i}><span className="tp-person" /></li>)}</ul>}
        {!list && !loadError && <p role="status" className="tp-sr">{t('Loading names…', 'نام لوڈ ہو رہے ہیں…')}</p>}
        {list?.people.length === 0 && <p role="status" className="tp-signin-note">{t("Ask your admin to set up a PIN account.", "پن اکاؤنٹ بنانے کے لیے اپنے ایڈمن سے کہیں۔")}</p>}
        {!!list?.people.length && <ul className="tp-people yf-people">{list.people.map(({ name, role }, index) => <li key={name} style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}><button type="button" className="tp-person yf-person" onClick={() => setStep({ at: 'pin', name })}><span className="tp-face" data-tone={index % 4} aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span><strong>{name}</strong><small>{t(...roleLabel[role])}</small></button></li>)}</ul>}
      </div>}
      {step.at === 'pin' && <PinPad key={step.name} name={step.name} note={step.name === lockedName ? idleLockedLine(t) : ''} role={list?.people.find(p => p.name === step.name)?.role} onBack={back} onSignedIn={onSignedIn} onMustChoose={currentPin => setStep({ at: 'choose', name: step.name, currentPin })} />}
      {step.at === 'choose' && <PinChooser key={'choose-' + step.name} mode="forced" name={step.name} currentPin={step.currentPin} onBack={() => { void postLogout().catch(() => {}); back(); }} onDone={onSignedIn} />}
    </section>
  </main>;
}

/** Which factory this is and the time there, as one quiet line. Display only; the name is shown as stored. */
function FactoryClock({ workspace }: { workspace: string }) {
  const { t, language } = useLanguage();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(timer); }, []);
  const locale = language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB';
  const date = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Karachi', weekday: 'short', day: 'numeric', month: 'short' }).format(now);
  const time = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Karachi', hour: '2-digit', minute: '2-digit' }).format(now);
  return <span className="tp-signin-place" aria-label={t('Factory and time', 'فیکٹری اور وقت')}>
    {workspace && <span><bdi>{workspace}</bdi>{t(',', '،')}</span>}
    <span><time dateTime={new Date(now).toISOString()}><bdi dir="ltr">{time}</bdi></time>{t(', ', '، ')}{date}</span>
  </span>;
}

type T = (english: string, urdu?: string) => string;
// The server states the minutes left in English; keep the number and translate the sentence around it.
function lockMessage(t: T, text: string) {
  const minutes = text.match(/(\d+) min/)?.[1];
  return minutes ? t(`Too many wrong PINs. Try again in ${minutes} min.`, `بہت زیادہ غلط پن درج ہوئے۔ ${minutes} منٹ بعد دوبارہ کوشش کریں۔`) : t(text);
}

/** The four dots over a hidden number field (the phone keyboard or a hardware keyboard types into it). */
function PinDots({ inputRef, pin, label, shake, onShaken, onType, disabled, error, errorId, autoComplete = 'off' }: { inputRef: React.RefObject<HTMLInputElement | null>; pin: string; label: string; shake: boolean; onShaken: () => void; onType: (value: string) => void; disabled: boolean; error: boolean; errorId: string; autoComplete?: string }) {
  return <label className="tp-dots yf-pin-dots" data-shake={shake || undefined} onAnimationEnd={onShaken}>
    <span className="control-label">{label}</span>
    <input ref={inputRef} className="tp-pin-input" {...pinInput} autoComplete={autoComplete} required={false} aria-label={label} value={pin} onChange={event => onType(event.target.value)} disabled={disabled} aria-invalid={error} aria-describedby={error ? errorId : undefined} />
    {[0, 1, 2, 3].map(i => <span key={i} className={i < pin.length ? 'filled' : ''} />)}
  </label>;
}

/** The big round number pad. */
function Keypad({ disabled, onDigit, onDelete }: { disabled: boolean; onDigit: (digit: string) => void; onDelete: () => void }) {
  const { t } = useLanguage();
  return <div className="tp-keypad yf-keypad" dir="ltr">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'delete'].map(key => key === ''
    ? <span key="gap" />
    : <button type="button" key={key} className={key === 'delete' ? 'is-delete' : undefined} disabled={disabled} aria-label={key === 'delete' ? t('Delete last digit', 'آخری ہندسہ مٹائیں') : undefined} onClick={() => key === 'delete' ? onDelete() : onDigit(key)}>{key === 'delete' ? <Delete size={26} aria-hidden="true" /> : key}</button>)}</div>;
}

function PinPad({ name, role, note = '', onBack, onSignedIn, onMustChoose }: { name: string; role?: Role; note?: string; onBack: () => void; onSignedIn: (who?: { role?: Role }) => Promise<void>; onMustChoose: (currentPin: string) => void }) {
  const { t, fromServer } = useLanguage();
  const [pin, setPin] = useState(''); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [shake, setShake] = useState(false);
  const [locked, setLocked] = useState(false); // The server locks this name after repeated wrong PINs (HTTP 429).
  const input = useRef<HTMLInputElement>(null); const errorId = useId();
  const fine = () => matchMedia('(pointer: fine)').matches;
  useEffect(() => { if (fine()) input.current?.focus(); }, []);
  useEffect(() => { if (!busy && !locked && fine()) input.current?.focus(); }, [busy, locked]);
  // The fourth digit signs in; no separate button to find.
  async function type(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    setPin(digits); if (digits) setError('');
    if (digits.length < 4 || busy || locked) return;
    setBusy(true);
    try {
      const result = await api<{ name: string; mustChangePin?: boolean }>('/auth/login', { name, pin: digits });
      if (result.mustChangePin) { onMustChoose(digits); return; }
      noteActivity(); // A fresh sign-in starts the idle time from now, not from before the lock.
      await onSignedIn({ role });
    }
    catch (error) { setError(errorMessage(error)); setLocked(error instanceof InventoryError && error.status === 429); setPin(''); setShake(true); setBusy(false); }
  }
  const state = busy ? 'busy' : locked ? 'locked' : error ? 'error' : undefined;
  return <form className="tp-signin-step yf-signin-step tp-pin" data-state={state} onSubmit={event => { event.preventDefault(); void type(pin); }}>
    <button type="button" className="tp-back yf-signin-back" onClick={onBack}><ArrowLeft size={18} aria-hidden="true" />{t(`Not ${name}?`, `آپ ${name} نہیں ہیں؟`)}</button>
    {note && <p className="tp-signin-note" role="status"><LockKeyhole size={18} aria-hidden="true" />{note}</p>}
    <div className="tp-pin-person">
      <span className="tp-face is-large" aria-hidden="true">{locked ? <LockKeyhole size={30} /> : name.trim().charAt(0).toUpperCase()}</span>
      <h1>{name}</h1>
      {role && <p>{t(...roleLabel[role])}</p>}
    </div>
    <PinDots inputRef={input} pin={pin} label={t('4-digit PIN', 'چار ہندسوں کا پن')} shake={shake} onShaken={() => setShake(false)} onType={value => void type(value)} disabled={busy || locked} error={!!error} errorId={errorId} />
    <p className="tp-pin-status" data-state={state} role={error ? 'alert' : 'status'} id={errorId}>
      {busy ? <><LoaderCircle className="live-spinning" size={18} aria-hidden="true" />{t('Signing in…', 'سائن اِن ہو رہا ہے…')}</>
        : locked ? <><span>{lockMessage(t, error)}</span><button type="button" className="tp-pill-link" onClick={() => { setLocked(false); setError(''); }}><RefreshCw size={16} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button></>
        : error ? <><TriangleAlert size={18} aria-hidden="true" />{fromServer(error)}</>
        : t('Enter your PIN', 'اپنا پن درج کریں')}
    </p>
    <Keypad disabled={busy || locked} onDigit={digit => void type(pin + digit)} onDelete={() => setPin(old => old.slice(0, -1))} />
  </form>;
}

type ChooseStep = 'current' | 'new' | 'again' | 'done';
/**
 * Pick a new PIN on the number pad, typed twice, then saved through POST /api/auth/pin.
 * 'forced': right after a sign-in with a PIN someone else set (the starting PIN or an admin reset) or a
 * PIN that is too easy to guess; the current PIN is the one just typed and nothing else opens until it is saved.
 * 'change': anyone signed in changes their own PIN; it asks for the current PIN first and ends on a
 * confirmation. The server checks the current PIN (wrong tries count toward the sign-in lock), refuses
 * weak PINs and signs this person out on every other device.
 */
function PinChooser({ name, mode, currentPin: givenPin = '', onBack, onDone, onSessionEnded }: { name: string; mode: 'forced' | 'change'; currentPin?: string; onBack: () => void; onDone: () => void | Promise<void>; onSessionEnded?: () => void }) {
  const { t } = useLanguage();
  const change = mode === 'change';
  const [step, setStep] = useState<ChooseStep>(change ? 'current' : 'new');
  const [current, setCurrent] = useState(givenPin); // held in memory only, for the one request
  const [first, setFirst] = useState(''); // the new PIN, once typed; then it is typed again
  const [pin, setPin] = useState(''); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [shake, setShake] = useState(false);
  const [locked, setLocked] = useState(false);
  const input = useRef<HTMLInputElement>(null); const errorId = useId(); const titleId = useId();
  const fine = () => matchMedia('(pointer: fine)').matches;
  useEffect(() => { if (!busy && !locked && fine()) input.current?.focus(); }, [busy, locked, step]);
  const wrong = (message: string, back: ChooseStep) => {
    setError(message); setPin(''); setFirst(''); if (back === 'current') setCurrent('');
    setStep(back); setShake(true); setBusy(false);
  };
  async function type(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    setPin(digits); if (digits) setError('');
    if (digits.length < 4 || busy || locked || step === 'done') return;
    if (step === 'current') { setCurrent(digits); setPin(''); setStep('new'); return; }
    if (step === 'new') { setFirst(digits); setPin(''); setStep('again'); return; }
    if (digits !== first) { wrong(t('The two PINs are different. Start again.', 'دونوں پن مختلف ہیں۔ دوبارہ شروع کریں۔'), 'new'); return; }
    setBusy(true);
    try {
      await api('/auth/pin', { currentPin: current, newPin: digits });
      if (change) { setCurrent(''); setFirst(''); setPin(''); setBusy(false); setStep('done'); return; }
      noteActivity();
      await onDone();
    } catch (error) {
      const status = error instanceof InventoryError ? error.status : 0;
      // The session ended (an admin reset it, or it expired): sign in again from the names.
      if (status === 401) { (onSessionEnded ?? onBack)(); return; }
      if (change && status === 429) { setLocked(true); wrong(lockMessage(t, errorMessage(error)), 'current'); return; }
      // A wrong current PIN (403) or a PIN changed elsewhere (409) starts again from the current PIN;
      // a weak or unchanged new PIN (422) only asks for a new one.
      wrong(t(errorMessage(error)), change && (status === 403 || status === 409) ? 'current' : 'new');
    }
  }
  if (step === 'done') return <div className="tp-signin-step yf-signin-step tp-pin tp-choose tp-pin-done">
    <div className="tp-pin-person">
      <span className="tp-face is-large" aria-hidden="true"><CheckCircle2 size={34} /></span>
      <h1>{t('PIN changed', 'پن بدل گیا')}</h1>
      <p role="status">{t('Use your new PIN from now on. Other phones and computers signed in as you will need to sign in again.', 'اب سے نیا پن استعمال کریں۔ جن دوسرے فون اور کمپیوٹر پر آپ سائن اِن ہیں، وہاں دوبارہ سائن اِن کرنا ہوگا۔')}</p>
    </div>
    <button type="button" className="button primary tp-done-button" autoFocus onClick={() => void onDone()}>{t('Done', 'ٹھیک ہے')}</button>
  </div>;
  const heading = step === 'current' ? t('Change your PIN', 'اپنا پن بدلیں')
    : step === 'new' ? (change ? t('Choose a new PIN', 'نیا پن منتخب کریں') : t('Choose your own PIN', 'اپنا پن خود منتخب کریں'))
    : t('Type it once more', 'ایک بار پھر درج کریں');
  const lead = step === 'current' ? t('First, the PIN you use now.', 'پہلے وہ پن جو آپ ابھی استعمال کرتے ہیں۔')
    : step === 'again' ? t('So we know it is right.', 'تاکہ یقین ہو کہ درست ہے۔')
    : change ? t('Pick 4 digits only you know.', 'چار ہندسے چنیں جو صرف آپ جانتے ہوں۔')
    : t('Your PIN was set for you. Pick 4 digits only you know.', 'آپ کا پن کسی اور نے رکھا تھا۔ چار ہندسے چنیں جو صرف آپ جانتے ہوں۔');
  const label = step === 'current' ? t('Current 4-digit PIN', 'موجودہ چار ہندسوں کا پن')
    : step === 'new' ? t('New 4-digit PIN', 'نیا چار ہندسوں کا پن') : t('New PIN again', 'نیا پن دوبارہ');
  const steps: [ChooseStep, string][] = [...(change ? [['current', t('Current', 'موجودہ')] as [ChooseStep, string]] : []), ['new', t('New PIN', 'نیا پن')], ['again', t('Again', 'دوبارہ')]];
  const state = busy ? 'busy' : locked ? 'locked' : error ? 'error' : undefined;
  return <form className="tp-signin-step yf-signin-step tp-pin tp-choose" data-state={state} aria-labelledby={titleId} onSubmit={event => { event.preventDefault(); void type(pin); }}>
    <button type="button" className="tp-back yf-signin-back" onClick={onBack}><ArrowLeft size={18} aria-hidden="true" />{change ? t('Cancel', 'منسوخ کریں') : t(`Not ${name}?`, `آپ ${name} نہیں ہیں؟`)}</button>
    <div className="tp-pin-person">
      <span className="tp-face is-large" aria-hidden="true">{locked ? <LockKeyhole size={30} /> : <KeyRound size={30} />}</span>
      <h1 id={titleId}>{heading}</h1>
      <p>{lead}</p>
    </div>
    <ol className="tp-choose-steps" aria-label={t('Steps', 'مراحل')}>
      {steps.map(([id, text]) => <li key={id} aria-current={step === id ? 'step' : undefined}>{text}</li>)}
    </ol>
    <PinDots inputRef={input} pin={pin} label={label} autoComplete={step === 'current' ? 'current-password' : 'new-password'} shake={shake} onShaken={() => setShake(false)} onType={value => void type(value)} disabled={busy || locked} error={!!error} errorId={errorId} />
    <p className="tp-pin-status" data-state={state} role={error ? 'alert' : 'status'} id={errorId}>
      {busy ? <><LoaderCircle className="live-spinning" size={18} aria-hidden="true" />{t('Saving your PIN…', 'آپ کا پن محفوظ ہو رہا ہے…')}</>
        : locked ? <><span>{error}</span><button type="button" className="tp-pill-link" onClick={() => { setLocked(false); setError(''); }}><RefreshCw size={16} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button></>
        : error ? <><TriangleAlert size={18} aria-hidden="true" />{error}</>
        : step === 'current' ? t('Enter your current PIN', 'اپنا موجودہ پن درج کریں')
        : t('Not 1234, 0000 or one digit four times.', 'نہ 1234، نہ 0000، نہ ایک ہی ہندسہ چار بار۔')}
    </p>
    <Keypad disabled={busy || locked} onDigit={digit => void type(pin + digit)} onDelete={() => setPin(old => old.slice(0, -1))} />
  </form>;
}

/**
 * "Change PIN" for anyone signed in, full screen over the app in a modal dialog (Escape or Cancel
 * closes it). The parent renders it only while open. onSessionEnded runs when the server no longer
 * knows this session, so the app can return to the sign-in screen.
 */
export function ChangePin({ name, onClose, onSessionEnded }: { name: string; onClose: () => void; onSessionEnded: () => void }) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  // A layout effect, so the sheet is open before the number pad's own effect puts focus in the PIN field (a closed
  // dialog cannot take focus). On close, focus goes back to what opened it; a dialog removed while still open would
  // leave focus nowhere.
  useLayoutEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    if (element && !element.open) element.showModal();
    return () => {
      if (element?.open) element.close();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  return <dialog ref={dialog} className="tp-signin tp-pin-dialog" data-step="pin" aria-label={t('Change PIN', 'پن بدلیں')} onCancel={event => { event.preventDefault(); onClose(); }}>
    <section className="tp-signin-panel">
      <PinChooser mode="change" name={name} onBack={onClose} onDone={onClose} onSessionEnded={onSessionEnded} />
    </section>
  </dialog>;
}

type PinAsk = { id: number; send: (pin: string) => Promise<unknown>; resolve: (value: unknown) => void; reject: (reason: unknown) => void };
/**
 * PIN re-entry before a decision (accept or return a report, decide a rejection or a claim, an approval
 * request, approve or hold a dispatch, decide a stock issue, issue a credit note): mounted once while someone is signed in. inventoryRequest sends those decisions through it
 * (PIN_DECISIONS in session.ts). A wrong PIN keeps the sheet open; the lock message stays until it is closed.
 */
let pinAsks = 0;
export function PinConfirmHost({ name }: { name: string }) {
  const [ask, setAsk] = useState<PinAsk | null>(null);
  const open = useRef<PinAsk | null>(null);
  useEffect(() => {
    setPinAsker(<T,>(send: (pin: string) => Promise<T>) => new Promise<T>((resolve, reject) => {
      open.current?.reject(pinCancelled()); // only one decision at a time
      const next = { id: ++pinAsks, send, resolve: resolve as (value: unknown) => void, reject };
      open.current = next; setAsk(next);
    }));
    return () => { setPinAsker(null); open.current?.reject(pinCancelled()); open.current = null; };
  }, []);
  if (!ask) return null;
  const done = () => { if (open.current === ask) open.current = null; setAsk(current => current === ask ? null : current); };
  return <PinSheet key={ask.id} name={name} ask={ask} onDone={done} />;
}

function PinSheet({ name, ask, onDone }: { name: string; ask: PinAsk; onDone: () => void }) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pin, setPin] = useState(''); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [shake, setShake] = useState(false);
  const [locked, setLocked] = useState<unknown>(null); // the server's lock refusal, passed on when the sheet closes
  const input = useRef<HTMLInputElement>(null); const errorId = useId(); const titleId = useId();
  useEffect(() => { const element = dialog.current; if (element && !element.open) element.showModal(); }, []);
  useEffect(() => { if (!busy && !locked && matchMedia('(pointer: fine)').matches) input.current?.focus(); }, [busy, locked]);
  const finish = (settle: () => void) => { dialog.current?.close(); onDone(); settle(); };
  const cancel = () => { if (!busy) finish(() => ask.reject(locked ?? pinCancelled())); };
  async function type(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    setPin(digits); if (digits) setError('');
    if (digits.length < 4 || busy || locked) return;
    setBusy(true);
    try { const result = await ask.send(digits); finish(() => ask.resolve(result)); }
    catch (problem) {
      const code = problem instanceof InventoryError ? problem.code : '';
      setPin(''); setBusy(false);
      if (code === 'PIN_WRONG') { setError(t('That PIN is not right. Try again.', 'یہ پن درست نہیں۔ دوبارہ کوشش کریں۔')); setShake(true); return; }
      if (code === 'PIN_LOCKED') { setLocked(problem); setError(lockMessage(t, errorMessage(problem))); return; }
      finish(() => ask.reject(problem)); // anything else (already decided, not allowed, offline) is shown where the decision was made
    }
  }
  const state = busy ? 'busy' : locked ? 'locked' : error ? 'error' : undefined;
  return <dialog ref={dialog} className="tp-signin tp-pin-sheet" aria-labelledby={titleId} onCancel={event => { event.preventDefault(); cancel(); }}>
    <form className="tp-pin" data-state={state} onSubmit={event => { event.preventDefault(); void type(pin); }}>
      <div className="tp-pin-sheet-head">
        <span className="tp-face" aria-hidden="true">{locked ? <LockKeyhole size={24} /> : <ShieldCheck size={24} />}</span>
        <div>
          <h2 id={titleId}>{t('Confirm with your PIN', 'اپنے پن سے تصدیق کریں')}</h2>
          <p>{t(`${name}, decisions need your PIN so nobody else can make them in your name.`, `${name}، فیصلے کے لیے آپ کا پن ضروری ہے تاکہ کوئی اور آپ کے نام سے فیصلہ نہ کر سکے۔`)}</p>
        </div>
      </div>
      <PinDots inputRef={input} pin={pin} label={t('Your 4-digit PIN', 'آپ کا چار ہندسوں کا پن')} autoComplete="current-password" shake={shake} onShaken={() => setShake(false)} onType={value => void type(value)} disabled={busy || !!locked} error={!!error} errorId={errorId} />
      <p className="tp-pin-status" data-state={state} role={error ? 'alert' : 'status'} id={errorId}>
        {busy ? <><LoaderCircle className="live-spinning" size={18} aria-hidden="true" />{t('Checking…', 'جانچ ہو رہی ہے…')}</>
          : error ? <>{!locked && <TriangleAlert size={18} aria-hidden="true" />}<span>{error}</span></>
          : t('Enter your PIN', 'اپنا پن درج کریں')}
      </p>
      <Keypad disabled={busy || !!locked} onDigit={digit => void type(pin + digit)} onDelete={() => setPin(old => old.slice(0, -1))} />
      <button type="button" className="tp-pin-sheet-cancel" disabled={busy} onClick={cancel}>{locked ? t('Close', 'بند کریں') : t('Cancel', 'منسوخ کریں')}</button>
    </form>
  </dialog>;
}
