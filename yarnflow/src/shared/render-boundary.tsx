import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, Home, RotateCw } from 'lucide-react';
import { useLanguage } from './i18n';
import './ui.css';

/**
 * Catches an error thrown while drawing its children, so one bad record cannot blank the whole app (React unmounts
 * everything above the nearest boundary). Shows `fallback` instead and logs the error to this browser's console only:
 * nothing is sent anywhere. It starts over (draws the children again) when `resetKey` changes, for example the route,
 * and when the fallback's retry is pressed.
 *
 * `catches` narrows what it handles; anything else goes up to the next boundary untouched (the lazy screen loader
 * catches only failed downloads this way). Event handlers and async code are not covered: React does not route those
 * errors through boundaries, and the screens already show their own error messages for them.
 *
 * Most code wants `ScreenBoundary` or `ItemBoundary` below, not this class.
 */
export class RenderBoundary extends Component<{
  fallback: (retry: () => void, error: unknown) => ReactNode;
  catches?: (error: unknown) => boolean;
  resetKey?: unknown;
  /** Names the place in the console message, e.g. "page approvals" or "approval card". */
  name?: string;
  children: ReactNode;
}, { failed: boolean; error: unknown }> {
  state: { failed: boolean; error: unknown } = { failed: false, error: null };
  static getDerivedStateFromError(error: unknown) { return { failed: true, error }; }
  componentDidCatch(error: unknown, info: ErrorInfo) {
    if (this.props.catches && !this.props.catches(error)) return;
    console.error(`[TexPilot] ${this.props.name || 'part of the page'} could not be shown`, error, info.componentStack);
  }
  componentDidUpdate(previous: { resetKey?: unknown }) {
    if (this.state.failed && !Object.is(previous.resetKey, this.props.resetKey)) this.setState({ failed: false, error: null });
  }
  retry = () => this.setState({ failed: false, error: null });
  render() {
    if (!this.state.failed) return this.props.children;
    if (this.props.catches && !this.props.catches(this.state.error)) throw this.state.error;
    return this.props.fallback(this.retry, this.state.error);
  }
}

function PageProblem({ retry, home }: { retry: () => void; home?: string }) {
  const { t } = useLanguage();
  return <div className="ui-error ui-render-problem" role="alert">
    <p><AlertCircle aria-hidden="true" />{t('This page hit a problem. The rest of the app still works.', 'اس صفحے میں مسئلہ آ گیا۔ باقی ایپ ٹھیک کام کر رہی ہے۔')}</p>
    <div className="ui-render-actions">
      <button className="ui-action ui-action-secondary" type="button" onClick={retry}><RotateCw aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button>
      {home && <a className="ui-action ui-action-secondary" href={home}><Home aria-hidden="true" />{t('Back to Home', 'ہوم پر واپس')}</a>}
    </div>
  </div>;
}

function ItemProblem({ retry }: { retry: () => void }) {
  const { t } = useLanguage();
  return <div className="ui-error ui-render-problem is-item" role="status">
    <p><AlertCircle aria-hidden="true" />{t('This item could not be shown.', 'یہ آئٹم نہیں دکھایا جا سکا۔')}</p>
    <button className="ui-action ui-action-secondary" type="button" onClick={retry}><RotateCw aria-hidden="true" />{t('Try again', 'دوبارہ کوشش کریں')}</button>
  </div>;
}

/** Around a whole page, under the top bar: a page that throws while drawing says so, with Try again and Back to Home,
 * while the top bar, sidebar and bottom bar keep working. Starts over when `resetKey` (the route) changes.
 * Example: `<ScreenBoundary resetKey={route} home="#/dashboard">{page}</ScreenBoundary>` */
export function ScreenBoundary({ resetKey, home, name = 'page', children }: { resetKey?: unknown; home?: string; name?: string; children: ReactNode }) {
  return <RenderBoundary name={name} resetKey={resetKey} fallback={retry => <PageProblem retry={retry} home={home} />}>{children}</RenderBoundary>;
}

/** Around one record in a list (an approval card, a notification, an audit row): if that record cannot be drawn, it
 * alone says "This item could not be shown" and the rest of the list stays. Example:
 * `{rows.map(row => <ItemBoundary key={row.id} name="approval card"><ApprovalCard row={row} /></ItemBoundary>)}` */
export function ItemBoundary({ name = 'item', resetKey, listItem = false, children }: { name?: string; resetKey?: unknown; /** The children are an <li>: the message is one too. */ listItem?: boolean; children: ReactNode }) {
  return <RenderBoundary name={name} resetKey={resetKey} fallback={retry => listItem ? <li><ItemProblem retry={retry} /></li> : <ItemProblem retry={retry} />}>{children}</RenderBoundary>;
}
