import { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, Delete, KeyRound, LockKeyhole, LoaderCircle, RefreshCw, TriangleAlert } from 'lucide-react';
import { errorMessage } from './forms';
import { InventoryError, inventoryRequest as api, postLogout, roleLabel, type Role } from './session';
import { useLanguage } from './i18n';
import './auth.css';
import heroImage from './assets/signin-denim.jpg';

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return <span className={`yf-avatar${large ? ' is-large' : ''}`} aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span>;
}
const pinInput = { type: 'password', inputMode: 'numeric', pattern: '[0-9]{4}', minLength: 4, maxLength: 4, autoComplete: 'off', required: true, dir: 'ltr' } as const;
// 'choose': the PIN just used was set by an admin or the starting PIN, so the person picks their own before anything opens.
type Step = { at: 'people' } | { at: 'pin'; name: string } | { at: 'choose'; name: string; currentPin: string };

/** Sign-in: choose your name, enter your 4-digit PIN. Admins create accounts. */
export default function SignIn({ onSignedIn, sessionEnded = false, scanner = false }: { onSignedIn: () => Promise<void>; sessionEnded?: boolean; scanner?: boolean }) {
  const { t, language, setLanguage } = useLanguage();
  const [list, setList] = useState<{ workspace: string; people: { name: string; role: Role }[] } | null>(null);
  const [loadError, setLoadError] = useState(''); const [retry, setRetry] = useState(0);
  const [step, setStep] = useState<Step>({ at: 'people' });
  useEffect(() => {
    setLoadError('');
    api<{ workspace: string; people: { name: string; role: Role }[] }>('/auth/people').then(setList).catch(error => setLoadError(errorMessage(error)));
  }, [retry]);
  const back = () => setStep({ at: 'people' });
  return <main className="tp-signin" data-step={step.at} data-app={scanner ? 'scanner' : 'workspace'}>
    <header className="tp-signin-bar yf-signin-rail">
      <span className="tp-wordmark" dir="ltr"><span className="tp-wordmark-dot" aria-hidden="true" />TexPilot</span>
      <div className="tp-lang yf-signin-languages" role="group" aria-label={t('Language', 'زبان')} dir="ltr">
        <button type="button" aria-pressed={language === 'en'} onClick={() => setLanguage('en')}>EN</button>
        <button type="button" aria-pressed={language === 'ur'} onClick={() => setLanguage('ur')} lang="ur">اردو</button>
      </div>
    </header>
    <figure className="tp-signin-hero" aria-hidden="true">
      <img src={heroImage} alt="" width={780} height={1040} />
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
        {loadError && <p className="tp-signin-note is-bad" role="alert"><TriangleAlert size={18} aria-hidden="true" />{t(loadError)}<button type="button" className="tp-pill-link" onClick={() => setRetry(n => n + 1)}><RefreshCw size={16} aria-hidden="true" />{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
        {!list && !loadError && <ul className="tp-people is-loading" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map(i => <li key={i}><span className="tp-person" /></li>)}</ul>}
        {!list && !loadError && <p role="status" className="tp-sr">{t('Loading names…', 'نام لوڈ ہو رہے ہیں…')}</p>}
        {list?.people.length === 0 && <p role="status" className="tp-signin-note">{t("Ask your admin to set up a PIN account.", "پن اکاؤنٹ بنانے کے لیے اپنے ایڈمن سے کہیں۔")}</p>}
        {!!list?.people.length && <ul className="tp-people yf-people">{list.people.map(({ name, role }, index) => <li key={name} style={{ animationDelay: `${Math.min(index, 8) * 30}ms` }}><button type="button" className="tp-person yf-person" onClick={() => setStep({ at: 'pin', name })}><span className="tp-face" data-tone={index % 4} aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span><strong>{name}</strong><small>{t(...roleLabel[role])}</small></button></li>)}</ul>}
      </div>}
      {step.at === 'pin' && <PinPad key={step.name} name={step.name} role={list?.people.find(p => p.name === step.name)?.role} onBack={back} onSignedIn={onSignedIn} onMustChoose={currentPin => setStep({ at: 'choose', name: step.name, currentPin })} />}
      {step.at === 'choose' && <ChoosePin key={'choose-' + step.name} name={step.name} currentPin={step.currentPin} onBack={() => { void postLogout().catch(() => {}); back(); }} onChosen={onSignedIn} />}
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

function PinPad({ name, role, onBack, onSignedIn, onMustChoose }: { name: string; role?: Role; onBack: () => void; onSignedIn: () => Promise<void>; onMustChoose: (currentPin: string) => void }) {
  const { t } = useLanguage();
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
      await onSignedIn();
    }
    catch (error) { setError(errorMessage(error)); setLocked(error instanceof InventoryError && error.status === 429); setPin(''); setShake(true); setBusy(false); }
  }
  // The server states the minutes left in English; keep the number and translate the sentence around it.
  const lockMessage = (text: string) => {
    const minutes = text.match(/(\d+) min/)?.[1];
    return minutes ? t(`Too many wrong PINs. Try again in ${minutes} min.`, `بہت زیادہ غلط پن درج ہوئے۔ ${minutes} منٹ بعد دوبارہ کوشش کریں۔`) : t(text);
  };
  const state = busy ? 'busy' : locked ? 'locked' : error ? 'error' : undefined;
  return <form className="tp-signin-step yf-signin-step tp-pin" data-state={state} onSubmit={event => { event.preventDefault(); void type(pin); }}>
    <button type="button" className="tp-back yf-signin-back" onClick={onBack}><ArrowLeft size={18} aria-hidden="true" />{t(`Not ${name}?`, `آپ ${name} نہیں ہیں؟`)}</button>
    <div className="tp-pin-person">
      <span className="tp-face is-large" aria-hidden="true">{locked ? <LockKeyhole size={30} /> : name.trim().charAt(0).toUpperCase()}</span>
      <h1>{name}</h1>
      {role && <p>{t(...roleLabel[role])}</p>}
    </div>
    <label className="tp-dots yf-pin-dots" data-shake={shake || undefined} onAnimationEnd={() => setShake(false)}>
      <span className="control-label">{t('4-digit PIN', 'چار ہندسوں کا پن')}</span>
      <input ref={input} className="tp-pin-input" {...pinInput} required={false} value={pin} onChange={event => void type(event.target.value)} disabled={busy || locked} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} />
      {[0, 1, 2, 3].map(i => <span key={i} className={i < pin.length ? 'filled' : ''} />)}
    </label>
    <p className="tp-pin-status" data-state={state} role={error ? 'alert' : 'status'} id={errorId}>
      {busy ? <><LoaderCircle className="live-spinning" size={18} aria-hidden="true" />{t('Signing in…', 'سائن اِن ہو رہا ہے…')}</>
        : locked ? <><span>{lockMessage(error)}</span><button type="button" className="tp-pill-link" onClick={() => { setLocked(false); setError(''); }}><RefreshCw size={16} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button></>
        : error ? <><TriangleAlert size={18} aria-hidden="true" />{t(error)}</>
        : t('Enter your PIN', 'اپنا پن درج کریں')}
    </p>
    <div className="tp-keypad yf-keypad" dir="ltr">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'delete'].map(key => key === ''
      ? <span key="gap" />
      : <button type="button" key={key} className={key === 'delete' ? 'is-delete' : undefined} disabled={busy || locked} aria-label={key === 'delete' ? t('Delete last digit', 'آخری ہندسہ مٹائیں') : undefined} onClick={() => key === 'delete' ? setPin(old => old.slice(0, -1)) : void type(pin + key)}>{key === 'delete' ? <Delete size={26} aria-hidden="true" /> : key}</button>)}</div>
  </form>;
}

/**
 * Choose your own PIN: shown right after a sign-in with a PIN someone else set (the starting PIN or
 * an admin reset) or a PIN that is too easy to guess. Nothing else opens until the new PIN is saved.
 */
function ChoosePin({ name, currentPin, onBack, onChosen }: { name: string; currentPin: string; onBack: () => void; onChosen: () => Promise<void> }) {
  const { t } = useLanguage();
  const [first, setFirst] = useState<string | null>(null); // the new PIN, once typed; then it is typed again
  const [pin, setPin] = useState(''); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [shake, setShake] = useState(false);
  const input = useRef<HTMLInputElement>(null); const errorId = useId(); const titleId = useId();
  const fine = () => matchMedia('(pointer: fine)').matches;
  useEffect(() => { if (!busy && fine()) input.current?.focus(); }, [busy, first]);
  const wrong = (message: string) => { setError(message); setPin(''); setFirst(null); setShake(true); setBusy(false); };
  async function type(value: string) {
    const digits = value.replace(/\D/g, '').slice(0, 4);
    setPin(digits); if (digits) setError('');
    if (digits.length < 4 || busy) return;
    if (first === null) { setFirst(digits); setPin(''); return; }
    if (digits !== first) { wrong(t('The two PINs are different. Start again.', 'دونوں پن مختلف ہیں۔ دوبارہ شروع کریں۔')); return; }
    setBusy(true);
    try { await api('/auth/pin', { currentPin, newPin: digits }); await onChosen(); }
    catch (error) {
      // The session ended (an admin reset it, or it expired): sign in again from the names.
      if (error instanceof InventoryError && error.status === 401) { onBack(); return; }
      wrong(t(errorMessage(error)));
    }
  }
  const state = busy ? 'busy' : error ? 'error' : undefined;
  return <form className="tp-signin-step yf-signin-step tp-pin tp-choose" data-state={state} aria-labelledby={titleId} onSubmit={event => { event.preventDefault(); void type(pin); }}>
    <button type="button" className="tp-back yf-signin-back" onClick={onBack}><ArrowLeft size={18} aria-hidden="true" />{t(`Not ${name}?`, `آپ ${name} نہیں ہیں؟`)}</button>
    <div className="tp-pin-person">
      <span className="tp-face is-large" aria-hidden="true"><KeyRound size={30} /></span>
      <h1 id={titleId}>{first === null ? t('Choose your own PIN', 'اپنا پن خود منتخب کریں') : t('Type it once more', 'ایک بار پھر درج کریں')}</h1>
      <p>{first === null
        ? t('Your PIN was set for you. Pick 4 digits only you know.', 'آپ کا پن کسی اور نے رکھا تھا۔ چار ہندسے چنیں جو صرف آپ جانتے ہوں۔')
        : t('So we know it is right.', 'تاکہ یقین ہو کہ درست ہے۔')}</p>
    </div>
    <ol className="tp-choose-steps" aria-label={t('Steps', 'مراحل')}>
      <li aria-current={first === null ? 'step' : undefined}>{t('New PIN', 'نیا پن')}</li>
      <li aria-current={first !== null ? 'step' : undefined}>{t('Again', 'دوبارہ')}</li>
    </ol>
    <label className="tp-dots yf-pin-dots" data-shake={shake || undefined} onAnimationEnd={() => setShake(false)}>
      <span className="control-label">{first === null ? t('New 4-digit PIN', 'نیا چار ہندسوں کا پن') : t('New PIN again', 'نیا پن دوبارہ')}</span>
      <input ref={input} className="tp-pin-input" {...pinInput} autoComplete="new-password" required={false} aria-label={first === null ? t('New 4-digit PIN', 'نیا چار ہندسوں کا پن') : t('New PIN again', 'نیا پن دوبارہ')} value={pin} onChange={event => void type(event.target.value)} disabled={busy} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} />
      {[0, 1, 2, 3].map(i => <span key={i} className={i < pin.length ? 'filled' : ''} />)}
    </label>
    <p className="tp-pin-status" data-state={state} role={error ? 'alert' : 'status'} id={errorId}>
      {busy ? <><LoaderCircle className="live-spinning" size={18} aria-hidden="true" />{t('Saving your PIN…', 'آپ کا پن محفوظ ہو رہا ہے…')}</>
        : error ? <><TriangleAlert size={18} aria-hidden="true" />{error}</>
        : t('Not 1234, 0000 or one digit four times.', 'نہ 1234، نہ 0000، نہ ایک ہی ہندسہ چار بار۔')}
    </p>
    <div className="tp-keypad yf-keypad" dir="ltr">{['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'delete'].map(key => key === ''
      ? <span key="gap" />
      : <button type="button" key={key} className={key === 'delete' ? 'is-delete' : undefined} disabled={busy} aria-label={key === 'delete' ? t('Delete last digit', 'آخری ہندسہ مٹائیں') : undefined} onClick={() => key === 'delete' ? setPin(old => old.slice(0, -1)) : void type(pin + key)}>{key === 'delete' ? <Delete size={26} aria-hidden="true" /> : key}</button>)}</div>
  </form>;
}
