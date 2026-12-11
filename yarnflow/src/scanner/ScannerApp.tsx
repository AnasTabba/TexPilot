import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Camera, LoaderCircle, LogOut, RefreshCw, Ruler, TriangleAlert } from 'lucide-react';
import { LanguageSelect, useLanguage } from '../shared/i18n';
import SignIn from '../shared/SignIn';
import { clearPendingSignOut, InventoryError, inventoryRequest, markPendingSignOut, pendingSignOut, postLogout, PENDING_SIGN_OUT_KEY, roleLabel, type Role } from '../shared/session';
import Scanner from './Scanner';
import SpecScan from './SpecScan';

type Session = { name: string; role: Role };
type Screen = { view: 'loading' | 'sign-in' | 'unavailable' | 'signing-out' } | { view: 'scanner'; session: Session };

export default function ScannerApp() {
  const { t } = useLanguage();
  const [screen, setScreen] = useState<Screen>({ view: 'loading' });
  const [sessionEnded, setSessionEnded] = useState(false);
  const [mode, setMode] = useState<'fabric' | 'yarn'>('fabric');
  const sessionRead = useRef(0);
  const logoutInProgress = useRef(false);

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
      if (isCurrent() && !pendingSignOut()) setScreen({ view: 'scanner', session });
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

  async function signOut() {
    logoutInProgress.current = true;
    sessionRead.current++;
    markPendingSignOut();
    setScreen({ view: 'signing-out' });
    try {
      if ((await postLogout()).ok) clearPendingSignOut();
    } catch { /* A later visit can finish an offline sign-out. */ }
    logoutInProgress.current = false;
    setSessionEnded(false);
    setMode('fabric');
    setScreen({ view: 'sign-in' });
  }

  function open(next: typeof mode) {
    setMode(next);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  if (screen.view === 'sign-in') return <SignIn scanner sessionEnded={sessionEnded} onSignedIn={async () => {
    clearPendingSignOut();
    setSessionEnded(false);
    await readSession();
  }} />;

  if (screen.view !== 'scanner') {
    const unavailable = screen.view === 'unavailable';
    return <main className="texpilot-state live-panel">
      {unavailable ? <TriangleAlert aria-hidden="true" /> : <LoaderCircle className="spin" aria-hidden="true" />}
      <h1>{unavailable
        ? t('TexPilot is unavailable', 'ٹیکس پائلٹ دستیاب نہیں')
        : screen.view === 'signing-out' ? t('Signing out…', 'سائن آؤٹ ہو رہا ہے…') : t('Opening TexPilot…', 'ٹیکس پائلٹ کھولا جا رہا ہے…')}</h1>
      {unavailable && <>
        <p role="alert">{t('Check your connection and try again.', 'اپنا انٹرنیٹ کنکشن چیک کریں اور دوبارہ کوشش کریں۔')}</p>
        <button className="button primary" onClick={() => { setScreen({ view: 'loading' }); void readSession(); }}><RefreshCw size={18} aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button>
      </>}
    </main>;
  }

  return <div className="texpilot">
    <header className="texpilot-header">
      <div className="texpilot-header-inner">
        <span className="texpilot-brand" dir="ltr">TexPilot</span>
        <div className="texpilot-account">
          <LanguageSelect />
          <button type="button" className="live-text-button" onClick={() => void signOut()}><LogOut size={18} aria-hidden="true" />{t('Sign out', 'سائن آؤٹ')}</button>
        </div>
      </div>
    </header>
    <main className="texpilot-main" key={screen.session.name}>
      <div className="texpilot-heading">
        <h1>{mode === 'fabric' ? t('Scan fabric', 'کپڑا اسکین کریں') : t('Measure yarn count', 'یارن کاؤنٹ ناپیں')}</h1>
        {Object.hasOwn(roleLabel, screen.session.role) && <a className="live-text-button" href="/">{t('Factory workspace', 'فیکٹری ورک اسپیس')}<ArrowUpRight size={16} aria-hidden="true" /></a>}
      </div>
      <div className="live-segments texpilot-modes" role="group" aria-label={t('Scan mode', 'اسکین کا طریقہ')}>
        <button aria-pressed={mode === 'fabric'} onClick={() => open('fabric')}><Camera size={20} aria-hidden="true" />{t('Fabric', 'کپڑا')}</button>
        <button aria-pressed={mode === 'yarn'} onClick={() => open('yarn')}><Ruler size={20} aria-hidden="true" />{t('Yarn count', 'یارن کاؤنٹ')}</button>
      </div>
      {mode === 'fabric' ? <Scanner t={t} onMeasure={() => open('yarn')} /> : <SpecScan />}
    </main>
  </div>;
}
