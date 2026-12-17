import { Component, Suspense, lazy, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { useLanguage } from './i18n';
import { ErrorState, LoadingCards } from './ui';

/** A screen's code could not be fetched: offline before the service worker saved it, a dropped
 * connection, or an old page asking for a file that a newer release replaced. */
class ScreenLoadError extends Error {}

type Loaded<P> = { default: ComponentType<P> };

/**
 * Load a screen's code the first time it is shown, so the first page a phone opens downloads less.
 * While the code arrives the screen shows loading cards (or nothing, with `quiet`); if it cannot arrive
 * it says so plainly, in English or Urdu, with a Try again button. Errors thrown by the screen itself
 * are not caught here; they reach the app exactly as before.
 * Example: `const Chat = lazyScreen(() => import('./Chat'));`
 */
export function lazyScreen<P extends object>(load: () => Promise<Loaded<P>>, { quiet = false }: { quiet?: boolean } = {}): ComponentType<P> {
  let failures = 0;
  const make = () => lazy(() => load().then(
    module => { failures = 0; return module; },
    error => { failures++; throw new ScreenLoadError(error instanceof Error ? error.message : String(error), { cause: error }); },
  ));
  let Code = make();
  function LazyScreen(props: P) {
    const [attempt, setAttempt] = useState(0);
    const retry = () => {
      // A second failure while online is most likely a page from before an update asking for a file that
      // is gone: reloading fetches the current app. Offline, reloading could lose the app, so try again here.
      if (failures > 1 && navigator.onLine) { location.reload(); return; }
      Code = make();
      setAttempt(n => n + 1);
    };
    return <LoadBoundary key={attempt} retry={retry}>
      <Suspense fallback={quiet ? null : <ScreenLoading />}><Code {...(props as P & JSX.IntrinsicAttributes)} /></Suspense>
    </LoadBoundary>;
  }
  return LazyScreen;
}

function ScreenLoading() {
  const { t } = useLanguage();
  return <LoadingCards label={t('Loading…', 'لوڈ ہو رہا ہے…')} cards={2} />;
}

function ScreenUnavailable({ retry }: { retry: () => void }) {
  const { t } = useLanguage();
  const reason = navigator.onLine
    ? t('This screen could not load. Check the connection and try again.', 'یہ اسکرین نہیں کھل سکی۔ کنکشن دیکھیں اور دوبارہ کوشش کریں۔')
    : t('This screen is not saved on this phone yet, so it cannot open offline. Connect to the internet and try again.', 'یہ اسکرین ابھی اس فون پر محفوظ نہیں، اس لیے انٹرنیٹ کے بغیر نہیں کھل سکتی۔ انٹرنیٹ سے جڑیں اور دوبارہ کوشش کریں۔');
  return <ErrorState reason={reason} onRetry={retry} />;
}

class LoadBoundary extends Component<{ retry: () => void; children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown) { return { error }; }
  render() {
    const { error } = this.state;
    if (error == null) return this.props.children;
    // Only a failed download is this boundary's business; anything else goes up as it always did.
    if (!(error instanceof ScreenLoadError)) throw error;
    return <ScreenUnavailable retry={this.props.retry} />;
  }
}
