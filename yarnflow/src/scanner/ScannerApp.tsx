import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, ChevronLeft, Globe2, KeyRound, LoaderCircle, LogOut, MoreHorizontal, PlugZap, RefreshCw, Ruler, TriangleAlert } from 'lucide-react';
import { LanguageSelect, useLanguage } from '../shared/i18n';
import SignIn, { ChangePin } from '../shared/SignIn';
import { IdleWarning, useIdleLock } from '../shared/IdleLock';
import { clearPendingSignOut, InventoryError, inventoryRequest, markPendingSignOut, pendingSignOut, postLogout, PENDING_SIGN_OUT_KEY, roleLabel, startEarlyReads, type Role } from '../shared/session';
import Scanner from './Scanner';
// The fabric scanner opens first; yarn count and roll inspection (#rolls) load their code when first opened.
// Their CSS stays in the first download, in its old order (vite-screen-styles.ts).
import './SpecScan?styles';
import './roll/RollApp?styles';
import { lazyScreen } from '../shared/lazy-screen';
import { useScrolledFlag } from '../shared/scrolled-flag';
const SpecScan = lazyScreen(() => import('./SpecScan'));
const RollApp = lazyScreen(() => import('./roll/RollApp'));

type Session = { name: string; role: Role };
type Screen = { view: 'loading' | 'sign-in' | 'unavailable' | 'signing-out' } | { view: 'scanner'; session: Session };

export default function ScannerApp() {
  const { t } = useLanguage();
  const [screen, setScreen] = useState<Screen>({ view: 'loading' });
  const [sessionEnded, setSessionEnded] = useState(false);
  // Set when the screen locked itself after no use; the sign-in opens on that person's PIN pad.
  const [lockedName, setLockedName] = useState('');
  const [changingPin, setChangingPin] = useState(false);
  const [mode, setMode] = useState<'fabric' | 'yarn'>('fabric');
  // The menu's "Scanner server" item asks the fabric scanner to open its connection card.
  const [serverRequest, setServerRequest] = useState(0);
  // Roll inspection lives under #rolls in the address, so the back button and a reload keep the place.
  const [hash, setHash] = useState(() => location.hash);
  const topRef = useScrolledFlag<HTMLElement>();
  useEffect(() => {
    const read = () => setHash(location.hash);
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  const rollRoute = hash.startsWith('#rolls') ? hash.slice(6) : null;
  const openRolls = (to: string) => { location.hash = to; window.scrollTo({ top: 0, behavior: 'instant' }); };
  const sessionRead = useRef(0);
  const logoutInProgress = useRef(false);
  // The factory's name, for printed sheets (the cut plan). It comes with the names list the scanner already reads:
  // from the sign-in screen, or, when a session was still open, the early read of that list started beside the
  // session read below (no extra request; a new one only if that read is gone, as after a very slow session read).
  const [factory, setFactory] = useState('');

  const readSession = useCallback(async (signal?: AbortSignal) => {
    if (logoutInProgress.current) return;
    const read = ++sessionRead.current;
    const isCurrent = () => !signal?.aborted && read === sessionRead.current;
    try {
      if (pendingSignOut()) {
        if ((await postLogout()).ok) clearPendingSignOut();
        if (isCurrent()) setScreen({ view: 'sign-in' });
        return;
      }
      const session = await inventoryRequest<Session>('/auth/session', undefined, signal);
      // A session is open again (signed in here, or in another tab and picked up here): any idle lock is over, so a
      // later sign-out opens on the names, not on the locked person's PIN pad with the idle line.
      if (isCurrent() && !pendingSignOut()) { setLockedName(''); setScreen({ view: 'scanner', session }); }
    } catch (error) {
      if (!isCurrent()) return;
      if ((error instanceof InventoryError && error.status === 401) || pendingSignOut()) {
        setScreen({ view: 'sign-in' });
      } else {
        setScreen(previous => previous.view === 'scanner' ? previous : { view: 'unavailable' });
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const recheck = () => { if (!document.hidden) void readSession(controller.signal); };
    const fromCache = (event: PageTransitionEvent) => { if (event.persisted) recheck(); };
    const remoteSignOut = (event: StorageEvent) => {
      if (event.key === PENDING_SIGN_OUT_KEY && event.newValue === '1') {
        sessionRead.current++;
        setSessionEnded(true);
        setMode('fabric');
        setScreen({ view: 'sign-in' });
      }
    };
    recheck();
    window.addEventListener('focus', recheck);
    window.addEventListener('pageshow', fromCache);
    window.addEventListener('storage', remoteSignOut);
    return () => {
      controller.abort();
      window.removeEventListener('focus', recheck);
      window.removeEventListener('pageshow', fromCache);
      window.removeEventListener('storage', remoteSignOut);
    };
  }, [readSession]);
  // If nobody is signed in, the sign-in screen needs the names next: ask now, beside the session read (one round trip less).
  useEffect(() => { if (!pendingSignOut()) startEarlyReads(['/auth/people']); }, []);

  const signedInNow = screen.view === 'scanner';
  useEffect(() => {
    if (!signedInNow || factory) return;
    let current = true;
    inventoryRequest<{ workspace: string }>('/auth/people').then(list => { if (current) setFactory(list.workspace); }, () => { /* The sheet prints without it. */ });
    return () => { current = false; };
  }, [signedInNow, factory]);

  async function signOut(ended = false) {
    logoutInProgress.current = true;
    setChangingPin(false);
    sessionRead.current++;
    markPendingSignOut();
    setScreen({ view: 'signing-out' });
    try {
      if ((await postLogout()).ok) clearPendingSignOut();
    } catch { /* A later visit can finish an offline sign-out. */ }
    logoutInProgress.current = false;
    setSessionEnded(ended);
    setMode('fabric');
    setScreen({ view: 'sign-in' });
  }

  // Shared phones: lock after IDLE_LOCK_MINUTES without use, never while a scan or upload runs.
  // A roll being inspected is kept on the phone; a single fabric result on screen is not.
  const signedInName = screen.view === 'scanner' ? screen.session.name : '';
  const idleSeconds = useIdleLock(signedInName !== '', () => { setLockedName(signedInName); void signOut(); });
  // Finished rolls go to the factory when /scan opens and when the phone is back online (roll/roll-sync.ts); the
  // uploader loads with the roll screens' code, not before.
  useEffect(() => {
    if (!signedInName) return;
    let live = true, stop: (() => void) | null = null;
    void import('./roll/roll-sync').then(m => { if (live) stop = m.startRollSync(signedInName); }).catch(() => { /* next open tries again */ });
    return () => { live = false; stop?.(); };
  }, [signedInName]);

  function open(next: typeof mode) {
    setMode(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  if (screen.view === 'sign-in') return <SignIn scanner sessionEnded={sessionEnded} lockedName={lockedName} onSignedIn={async who => {
    if (who?.workspace) setFactory(who.workspace);
    clearPendingSignOut();
    setLockedName('');
    setSessionEnded(false);
    await readSession();
  }} />;

  if (screen.view !== 'scanner') {
    const unavailable = screen.view === 'unavailable';
    return <main className="sc-app sc-state">
      <span className="sc-state-icon" aria-hidden="true">{unavailable ? <TriangleAlert /> : <LoaderCircle className="spin" />}</span>
      <h1>{unavailable
        ? t('TexPilot is unavailable', 'ٹیکس پائلٹ دستیاب نہیں')
        : screen.view === 'signing-out' ? t('Signing out…', 'سائن آؤٹ ہو رہا ہے…') : t('Opening TexPilot…', 'ٹیکس پائلٹ کھولا جا رہا ہے…')}</h1>
      {unavailable && <>
        <p role="alert">{t('Check your connection and try again.', 'اپنا انٹرنیٹ کنکشن چیک کریں اور دوبارہ کوشش کریں۔')}</p>
        <button className="sc-pill is-ink" onClick={() => { setScreen({ view: 'loading' }); void readSession(); }}><RefreshCw size={18} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button>
      </>}
    </main>;
  }

  const hasWorkspace = Object.hasOwn(roleLabel, screen.session.role);
  return <div className="sc-app" data-roll={mode === 'fabric' && rollRoute !== null ? '' : undefined}>
    <header className="sc-top" ref={topRef}>
      {hasWorkspace
        ? <a className="sc-icon" href="/" aria-label={t('Back to factory workspace', 'فیکٹری ورک اسپیس پر واپس')} title={t('Factory workspace', 'فیکٹری ورک اسپیس')}>
            <ChevronLeft size={22} className="sc-flip" aria-hidden="true" />
          </a>
        : <span className="sc-icon-spacer" aria-hidden="true" />}
      <div className="sc-modes" role="group" aria-label={t('Scan mode', 'اسکین کا طریقہ')} data-mode={mode}>
        <span className="sc-modes-thumb" aria-hidden="true" />
        <button type="button" aria-pressed={mode === 'fabric'} onClick={() => open('fabric')}><Camera size={16} aria-hidden="true" />{t('Fabric', 'کپڑا')}</button>
        <button type="button" aria-pressed={mode === 'yarn'} onClick={() => open('yarn')}><Ruler size={16} aria-hidden="true" />{t('Yarn count', 'یارن کاؤنٹ')}</button>
      </div>
      <MoreMenu
        name={screen.session.name}
        onServer={mode === 'fabric' ? () => setServerRequest(n => n + 1) : undefined}
        onChangePin={() => setChangingPin(true)}
        onSignOut={() => void signOut()}
      />
    </header>
    <main className="sc-main" key={screen.session.name}>
      <h1 className="control-label">{mode === 'fabric' ? (rollRoute !== null ? t('Inspect a roll', 'رول جانچیں') : t('Scan fabric', 'کپڑا اسکین کریں')) : t('Measure yarn count', 'یارن کاؤنٹ ناپیں')}</h1>
      {mode === 'yarn' ? <SpecScan />
        : rollRoute !== null ? <RollApp route={rollRoute} inspector={screen.session.name} />
        : <Scanner t={t} factory={factory} onMeasure={() => open('yarn')} serverRequest={serverRequest}
            onRoll={() => openRolls('#rolls/new')} onRolls={() => openRolls('#rolls')} onSample={() => openRolls('#rolls/sample')} />}
    </main>
    {changingPin && <ChangePin name={screen.session.name} onClose={() => setChangingPin(false)} onSessionEnded={() => void signOut(true)} />}
    <IdleWarning secondsLeft={idleSeconds} />
  </div>;
}

/** The quiet corner: language, the scanner's server address and sign out, behind one rounded button. */
function MoreMenu({ name, onServer, onChangePin, onSignOut }: { name: string; onServer?: () => void; onChangePin: () => void; onSignOut: () => void }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); toggle.current?.focus(); } };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  const close = () => { setOpen(false); toggle.current?.focus(); };
  return <div className="sc-more" ref={root}>
    <button ref={toggle} type="button" className="sc-icon" aria-expanded={open} aria-controls="sc-menu"
      aria-label={t('More: language, PIN and sign out', 'مزید: زبان، پن اور سائن آؤٹ')} onClick={() => setOpen(!open)}>
      <MoreHorizontal size={22} aria-hidden="true" />
    </button>
    <div className="sc-menu" id="sc-menu" hidden={!open}>
      <p className="sc-menu-name"><bdi>{name}</bdi></p>
      <div className="sc-menu-row">
        <span><Globe2 size={18} aria-hidden="true" />{t('Language', 'زبان')}</span>
        <LanguageSelect />
      </div>
      {onServer && <button type="button" className="sc-menu-item" onClick={() => { onServer(); close(); }}>
        <PlugZap size={18} aria-hidden="true" />{t('Scanner server', 'اسکینر سرور')}
      </button>}
      <button type="button" className="sc-menu-item" onClick={() => { close(); onChangePin(); }}>
        <KeyRound size={18} aria-hidden="true" />{t('Change PIN', 'پن بدلیں')}
      </button>
      <button type="button" className="sc-menu-item" onClick={onSignOut}>
        <LogOut size={18} className="sc-flip" aria-hidden="true" />{t('Sign out', 'سائن آؤٹ')}
      </button>
    </div>
  </div>;
}
