import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, KeyRound, RotateCw, ShieldAlert, UserRound, History } from 'lucide-react';
import { useLanguage } from './shared/i18n';
import { errorMessage } from './shared/forms';
import { LoadingCards, StatusTag } from './shared/ui';
import { inventoryRequest as api } from './inventory-client';
import { SplitView, type SplitItem } from './SplitView';
import { factoryDateTime } from './shared/clock';
import { isolateIn, joinParts } from './shared/bidi';
import {
  NOT_RECORDED, SECURITY_FILTERS, deviceWords, lockLeft, offersUnlock, securityActor, securityAdvice, securityKind, securitySentence, securityTitle, securityTone,
  summaryLine, type SecurityEvent, type SecurityPage, type SecuritySummary,
} from './security-text';
import './security.css';

type Navigate = (to: string, id?: string) => void;

/** The admin's Security view (SECURITY.md 3.12): what the server already records about sign-ins, locks, PINs and
 * approvals, in plain words, with today's counts on top and, for each event, what to do if it looks wrong.
 * Read-only: the only actions are links to steps that already exist (a new PIN in Team, the audit log).
 * The filter and the open event live in the URL (#/security/<filter>/<event>), so Back and refresh keep them. */
export default function SecurityView({ tab, id, navigate }: { tab: string; id: string; navigate: Navigate }) {
  const { t, language, fromServer } = useLanguage();
  const kind = securityKind(tab);
  const [events, setEvents] = useState<SecurityEvent[] | null>(null), [summary, setSummary] = useState<SecuritySummary | null>(null);
  const [next, setNext] = useState<string | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true; setEvents(null); setError('');
    api<SecurityPage>(`/erp/admin/security?kind=${kind}`)
      .then(page => { if (active) { setEvents(page.events); setSummary(page.summary); setNext(page.next); } })
      .catch(e => { if (active) setError(errorMessage(e)); });
    return () => { active = false; };
  }, [kind, revision]);
  async function loadOlder() {
    if (!next) return;
    setBusy(true); setError('');
    try { const page = await api<SecurityPage>(`/erp/admin/security?kind=${kind}&before=${encodeURIComponent(next)}`); setEvents(old => [...(old || []), ...page.events]); setNext(page.next); }
    catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }
  const retry = () => setRevision(x => x + 1);
  const at = (value: number) => factoryDateTime(value, language);
  // Only the lock itself says "Locked now"; the wrong PINs that led to it stay plain, so the list stays calm.
  const tag = (event: SecurityEvent) => offersUnlock(event) && event.action === 'user.locked' ? <StatusTag tone="bad" label={t('Locked now', 'ابھی مقفل')} />
    : securityTone(event) === 'bad' ? <StatusTag tone="warn" label={t('Look into it', 'جانچ کریں')} /> : undefined;
  const items: SplitItem[] = (events || []).map(event => ({
    id: event.id,
    title: securityTitle(event, language),
    // The kind of phone or computer, where the server kept it, so a sign-in from an unusual device stands out in the list.
    meta: joinParts([event.personName || securityActor(event, language), deviceWords(event, language), at(event.at)].filter((part): part is string => !!part), language),
    text: securitySentence(event, language),
    status: tag(event),
  }));

  const head = <>
    {summary && <section className="sec-summary" aria-label={t('Today', 'آج')}>
      <p><strong>{summaryLine(summary, language)}</strong></p>
      <small>{t('Counted since midnight, factory time (Pakistan).', 'آدھی رات سے گنتی، فیکٹری کا وقت (پاکستان)۔')}</small>
      {summary.lockedNow.length > 0 && <ul className="sec-locked" aria-label={t('Locked now', 'ابھی مقفل')}>{summary.lockedNow.map(person => <li key={person.id}>
        <span><strong><bdi>{person.name}</bdi></strong><small>{lockLeft(person, language)}</small></span>
        <a className="button" href={`#/team/${person.id}/pin`}><KeyRound size={18} aria-hidden="true" />{t('Set a new PIN', 'نیا پن مقرر کریں')}</a>
      </li>)}</ul>}
    </section>}
  </>;
  const foot = <>
    {next && events && <button type="button" className="button" disabled={busy} onClick={() => void loadOlder()}><ChevronDown size={18} aria-hidden="true" />{t('Load older', 'پرانے ریکارڈ')}</button>}
    <details className="sec-not-recorded">
      <summary>{t('What this screen cannot show', 'یہ صفحہ کیا نہیں دکھا سکتا')}</summary>
      <p>{t('The server does not record these, so they never appear here:', 'سرور یہ چیزیں درج نہیں کرتا، اس لیے یہ یہاں کبھی نظر نہیں آتیں:')}</p>
      <ul>{NOT_RECORDED.map(([en, ur]) => <li key={en}>{t(en, ur)}</li>)}</ul>
    </details>
  </>;

  function detail(eventId: string) {
    const event = events?.find(item => item.id === eventId);
    if (!event) return <p className="split-none">{t('This event is not in the list loaded so far. Load older events to find it.', 'یہ واقعہ اب تک لوڈ شدہ فہرست میں نہیں۔ اسے ڈھونڈنے کے لیے پرانے ریکارڈ لوڈ کریں۔')}</p>;
    const tone = securityTone(event), name = event.personName, who = name ? isolateIn(name, language) : null;
    const facts: [string, ReactNode][] = [
      [t('When', 'کب'), <time dateTime={new Date(event.at).toISOString()}>{factoryDateTime(event.at, language, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</time>],
      [t('Done by', 'کس نے'), <bdi>{securityActor(event, language)}</bdi>],
      ...(name && name !== event.actorName ? [[t('Account', 'اکاؤنٹ'), <bdi>{name}</bdi>]] as [string, ReactNode][] : []),
      ...(deviceWords(event, language) ? [[t('Device', 'آلہ'), <span>{deviceWords(event, language)}</span>]] as [string, ReactNode][] : []),
      ...(event.lockEnded && event.lockEndedAt ? [[t('Lock ended', 'لاک ختم ہوا'), <time dateTime={new Date(event.lockEndedAt).toISOString()}>{joinParts([factoryDateTime(event.lockEndedAt, language), event.lockEnded === 'time' ? t('ran out by itself', 'خود ختم ہوا') : t('an admin set a new PIN', 'ایڈمن نے نیا پن مقرر کیا')], language)}</time>]] as [string, ReactNode][] : []),
      ...(event.reason ? [[t('Reason', 'وجہ'), <q dir="auto">{event.reason}</q>]] as [string, ReactNode][] : []),
      ...(event.interventionReason && event.interventionReason !== event.reason ? [[t('Why an admin stepped in', 'ایڈمن نے مداخلت کیوں کی'), <q dir="auto">{event.interventionReason}</q>]] as [string, ReactNode][] : []),
    ];
    const link = offersUnlock(event)
      ? <a className="button primary" href={`#/team/${event.personId}/pin`}><KeyRound size={18} aria-hidden="true" />{t(`Set a new PIN for ${name ?? 'them'}`, `${who ?? 'ان'} کا نیا پن مقرر کریں`)}</a>
      : event.personId && event.action !== 'user.removed' ? <a className="button" href={`#/team/${event.personId}`}><UserRound size={18} aria-hidden="true" />{t(`Open ${name ?? 'this person'} in Team`, `ٹیم میں ${who ?? 'یہ فرد'} کھولیں`)}</a>
      : event.action === 'user.removed' ? <a className="button" href="#/team"><UserRound size={18} aria-hidden="true" />{t('Open Team', 'ٹیم کھولیں')}</a>
      : event.action === 'tracking.settings_changed' ? <a className="button" href="#/procurement/tracking"><History size={18} aria-hidden="true" />{t('Open tracking settings', 'ٹریکنگ کی ترتیبات کھولیں')}</a>
      : <a className="button" href="#/admin-activity/audit"><History size={18} aria-hidden="true" />{t('Open the audit log', 'آڈٹ لاگ کھولیں')}</a>;
    return <article className="split-record sec-record">
      <div className="split-title"><h2>{securityTitle(event, language)}</h2>{tag(event)}</div>
      <p className="sec-sentence">{securitySentence(event, language)}</p>
      <dl className="split-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <section className={`sec-advice is-${tone}`} aria-labelledby={`sec-advice-${event.id}`}>
        <h3 id={`sec-advice-${event.id}`}><ShieldAlert size={20} aria-hidden="true" />{t('If this looks wrong', 'اگر یہ غلط لگے')}</h3>
        <p>{securityAdvice(event, language)}</p>
        {link}
      </section>
    </article>;
  }

  return <section className="yf-section sec-view">
    {error && <p className="live-error" role="alert">{fromServer(error)} <button type="button" className="live-text-button" onClick={retry}><RotateCw size={16} aria-hidden="true" />{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
    {events === null && !error ? <>{head}<LoadingCards label={t('Loading…', 'لوڈ ہو رہا ہے…')} /></>
      : <SplitView label={t('Security events', 'سیکیورٹی کے واقعات')} tabsLabel={t('Show', 'دکھائیں')} head={head} foot={foot}
        tabs={SECURITY_FILTERS.map(([value, en, ur]) => ({ id: value, label: t(en, ur) }))} tab={kind} onTab={value => navigate(`security/${value}`)}
        items={items} selectedId={id} onSelect={eventId => navigate(`security/${kind}`, eventId)} renderDetail={detail}
        empty={kind === 'all' ? t('No security events recorded yet.', 'ابھی کوئی سیکیورٹی واقعہ درج نہیں ہوا۔') : t('No events of this kind yet.', 'اس قسم کا ابھی کوئی واقعہ نہیں۔')}
        emptyDetail={t('Choose an event to see what happened and what to do.', 'کیا ہوا اور کیا کرنا ہے، دیکھنے کے لیے کوئی واقعہ چنیں۔')} />}
  </section>;
}
