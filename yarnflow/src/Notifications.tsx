import { useEffect, useRef, useState } from 'react';
import { CheckCheck, CheckCircle2, ClipboardList, Info, ScanLine, Truck, ClipboardCheck, Boxes, FileText, ShoppingCart, Package, Bell, UserPlus, ListChecks, ArrowRight } from 'lucide-react';
import { RowCard, StatusTag, ActionBar, EmptyState, Section, Banner, JobTile } from './ui';
import { portal } from './PortalCommon';
import { when } from './WorkspaceDashboard';
import { useLanguage } from './i18n';
import { eventTitle, INSTALLED_MODULES, objectRoute } from './roles';
import { NO_ROUTE, needsAction } from './routes.ts';
import { inventoryRequest, type Member, type StockMovement, type WorkspaceState } from './inventory-client';
import { AttentionWidget, useAttentionQueue } from './AttentionWidget';
import { HomeFigures } from './home-figures';
import './people-ui.css';
import './WorkspaceDashboard.css';
import './home-dashboard.css';

export interface Notice { id: string; event: string; object_type: string; object_id: string; label: string; status: 'unread' | 'read'; created_at: number }
export interface Inbox { notifications: Notice[]; unread: number }

/** Navigates and resolves true once that route is the current one (a hashchange happened, or it already was). */
function openRoute(target: string): Promise<boolean> {
  const same = () => { try { return decodeURI(location.hash) === decodeURI(target); } catch { return location.hash === target; } };
  if (same()) return Promise.resolve(true);
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); window.removeEventListener('hashchange', finish); resolve(same()); };
    const timer = setTimeout(finish, 1500);
    window.addEventListener('hashchange', finish);
    location.hash = target;
  });
}

/** The route a notice opens. A stock receipt carries a movement id: when this device has that movement, it opens the batch. */
function noticeRoute(notice: Notice, member: Member, movements: StockMovement[] = []) {
  const context = { role: member.role, installedModules: INSTALLED_MODULES };
  const lot = notice.object_type === 'inventory' ? movements.find(movement => movement.id === notice.object_id)?.lot_id : undefined;
  return lot ? objectRoute('lot', lot, context) : objectRoute(notice.object_type, notice.object_id, context);
}

/** Opens a notice's record, and marks it read only after that screen has opened. A notice with no screen for this
 * role does not navigate and is not marked read: its row says so and offers "Mark as read". */
function useOpen(member: Member, reload: () => Promise<void>, movements?: StockMovement[]) {
  const [blocked, setBlocked] = useState('');
  const [failed, setFailed] = useState('');
  const markRead = async (notice: Notice) => { await portal('/notifications/read', { ids: [notice.id] }); await reload(); };
  const open = async (notice: Notice) => {
    const target = noticeRoute(notice, member, movements);
    if (target === NO_ROUTE) { setBlocked(notice.id); return; }
    setBlocked('');
    const opened = await openRoute(target);
    if (opened && notice.status === 'unread') await markRead(notice).catch(() => { /* The next inbox poll shows it unread again. */ });
  };
  // An explicit "Mark as read": a failure is said on the row, never swallowed.
  const markByHand = async (notice: Notice) => {
    setFailed('');
    try { await markRead(notice); setBlocked(''); } catch { setFailed(notice.id); }
  };
  return { open, blocked, failed, markRead: markByHand };
}

function NoticeRow({ notice, onOpen, blocked, failed = false, onMarkRead }: { notice: Notice; onOpen: (notice: Notice) => void; blocked: boolean; failed?: boolean; onMarkRead: (notice: Notice) => void }) {
  const { language, t } = useLanguage();
  const [en, ur] = eventTitle[notice.event] || [notice.event, notice.event];
  const unread = notice.status === 'unread', action = needsAction(notice.event);
  // Unread is a neutral dot (with the word for screen readers); only work waiting on this person is amber.
  const status = !unread ? undefined : <span className="nt-status">
    {action && unread && <StatusTag tone="warn" label={t('Needs you', 'آپ کا منتظر')} />}
    {unread && <span className="nt-unread"><span className="nt-dot" aria-hidden="true" /><span className="ui-sr-only">{t('Unread', 'نہیں پڑھی')}</span></span>}
  </span>;
  return <li className="wd-notice-item">
    <RowCard
      title={t(en, ur)}
      detail={[notice.label, when.format(notice.created_at, language)].filter(Boolean).join(' · ')}
      leading={action ? <ClipboardList size={20} aria-hidden="true" /> : <Info size={20} aria-hidden="true" />}
      status={status}
      onClick={() => onOpen(notice)}
      className={`${unread ? 'is-unread' : ''} ${action ? 'is-action' : 'is-info'}`}
    />
    {blocked && <p className="nt-blocked" role="status"><span>{t('There is no screen for this in your role, so it stays here for your record.', 'آپ کے کردار میں اس کا کوئی صفحہ نہیں، اس لیے یہ ریکارڈ کے لیے یہیں رہے گی۔')}</span>
      {unread && <button type="button" className="live-text-button" onClick={() => onMarkRead(notice)}><CheckCheck size={18} aria-hidden="true" />{t('Mark as read', 'پڑھی ہوئی کریں')}</button>}</p>}
    {failed && <p className="live-error" role="alert">{t('Could not mark this as read. Check the connection and try again.', 'اسے پڑھا ہوا نہیں کیا جا سکا۔ کنکشن دیکھ کر دوبارہ کوشش کریں۔')}</p>}
  </li>;
}

/** The notification centre: work waiting for this person first, then routine updates, newest first. */
export function Notifications({ member, inbox, reload }: { member: Member; inbox: Inbox; reload: () => Promise<void> }) {
  const { t } = useLanguage();
  const { open, blocked, failed, markRead } = useOpen(member, reload);
  const markAll = async () => { await portal('/notifications/read', { all: true }); await reload(); };
  const waiting = inbox.notifications.filter(notice => notice.status === 'unread' && needsAction(notice.event));
  const updates = inbox.notifications.filter(notice => !waiting.includes(notice));
  const row = (notice: Notice) => <NoticeRow key={notice.id} notice={notice} blocked={blocked === notice.id} failed={failed === notice.id} onOpen={notice => void open(notice)} onMarkRead={notice => void markRead(notice)} />;
  return <section className="wd-inbox" aria-label={t('Notifications', 'اطلاعات')}>
    {waiting.length > 0 && <Section title={t('Needs action', 'کارروائی درکار')} className="nt-group"><ul className="wd-inbox-list">{waiting.map(row)}</ul></Section>}
    {updates.length > 0 && <Section title={t('Updates', 'تازہ کاری')} className="nt-group"><ul className="wd-inbox-list">{updates.map(row)}</ul></Section>}
    {!inbox.notifications.length && <EmptyState message={t('No notifications yet.', 'ابھی کوئی اطلاع نہیں۔')} emptyIso="inbox" />}
    {inbox.unread > 0 && <ActionBar primary={{ label: t('Mark all read', 'سب کو پڑھا ہوا کریں'), onClick: () => void markAll(), icon: <CheckCheck size={20} aria-hidden="true" /> }} />}
  </section>;
}

const JOBS = {
  admin: [['Scan', 'اسکین', 'scanner', ScanLine], ['Approvals', 'منظوریاں', 'approvals', ClipboardCheck], ['Stock', 'اسٹاک', 'inventory', Boxes], ['Reports', 'رپورٹس', 'reports', FileText]],
  supervisor: [['Scan', 'اسکین', 'scanner', ScanLine], ['Review', 'جائزہ', 'reviews', ClipboardCheck], ['Incoming QC', 'آمد کی کوالٹی جانچ', 'incoming-qc', ClipboardList], ['Stock', 'اسٹاک', 'inventory', Boxes]],
  quality_inspector: [['Scan', 'اسکین', 'scanner', ScanLine], ['Inspections', 'معائنے', 'lots', ClipboardCheck], ['Incoming QC', 'آمد کی کوالٹی جانچ', 'incoming-qc', ClipboardList], ['Stock', 'اسٹاک', 'inventory', Boxes]],
  purchase_manager: [['Scan', 'اسکین', 'scanner', ScanLine], ['Procurement', 'خریداری', 'procurement', ShoppingCart], ['Incoming QC', 'آمد کی کوالٹی جانچ', 'incoming-qc', ClipboardList]],
  sales_manager: [['Scan', 'اسکین', 'scanner', ScanLine], ['Sales portal', 'سیلز پورٹل', 'buyers', Package], ['Buyer requests', 'خریدار کی درخواستیں', 'buyer-rfqs', FileText], ['Invoices', 'انوائسز', 'invoices', FileText]],
  dispatch: [['Scan', 'اسکین', 'scanner', ScanLine], ['Incoming QC', 'آمد کی کوالٹی جانچ', 'incoming-qc', ClipboardList], ['Dispatches', 'ڈسپیچز', 'dispatches', Truck], ['New dispatch', 'نئی ڈسپیچ', 'new-dispatch', Truck]],
} as const;

/** Admins only: how many approval requests are pending, from the same list the Approvals screen reads. */
function usePendingApprovals(enabled: boolean) {
  // settled: the read finished (a failed read leaves count null, and the approval notices stay listed instead).
  const [state, setState] = useState<{ count: number | null; settled: boolean }>({ count: null, settled: false });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    inventoryRequest<{ approvals: { status: string }[] }>('/erp/approvals')
      .then(data => { if (live) setState({ count: (data.approvals || []).filter(row => row.status === 'pending').length, settled: true }); })
      .catch(() => { if (live) setState({ count: null, settled: true }); });
    return () => { live = false; };
  }, [enabled]);
  return state;
}

/** The QC report id in `#/dashboard/<id>`; a malformed hash is no target, never a crash. */
function dashboardTarget(hash: string) {
  if (!hash.startsWith('#/dashboard/')) return '';
  try { return decodeURIComponent(hash.split('/')[2] || ''); } catch { return ''; }
}

// Notices the queues above already show as live rows, so Home does not list the same work twice.
const COVERED_BY_APPROVALS = new Set(['approval.pending', 'award.pending_approval']);
const COVERED_BY_ATTENTION = new Set(['qc.report_waiting', 'stock.ready_for_production']);

/** Home: figures first, then the work waiting for this person, then their main jobs. Routine updates live in the
 * notification centre, one tap away. */
export function Dashboard({ member, inbox, reload, state, onChanged }: { member: Member; inbox: Inbox; reload: () => Promise<void>; state: WorkspaceState; onChanged?: () => Promise<void> }) {
  const { t, language } = useLanguage();
  const queue = useAttentionQueue(member);
  const isAdmin = member.role === 'admin';
  const { count: approvals, settled: approvalsSettled } = usePendingApprovals(isAdmin);
  const { open, blocked, failed, markRead } = useOpen(member, reload, state.movements);
  const attentionLive = queue.canAct && !queue.hidden;
  const actionable = inbox.notifications.filter(notice => notice.status === 'unread' && needsAction(notice.event)
    && !(approvals !== null && notice.object_type === 'approval' && (COVERED_BY_APPROVALS.has(notice.event) || notice.event === 'reminder'))
    && !(attentionLive && queue.data && COVERED_BY_ATTENTION.has(notice.event))
    // A submitted inspection whose report is already a row in the QC queue is the same piece of work.
    && !(attentionLive && notice.event === 'inspection.submitted' && queue.data?.reports.some(report => report.inspectionId === notice.object_id)));
  const routineUnread = inbox.notifications.filter(notice => notice.status === 'unread' && !needsAction(notice.event)).length;
  const joinRequests = isAdmin ? state.pending : 0;
  const waitingCount = actionable.length + queue.total + (approvals ?? 0) + joinRequests;
  const checking = (attentionLive && !queue.data && !queue.loadError) || (isAdmin && !approvalsSettled);
  // A link from a notification to one QC report (#/dashboard/<inspection id>) scrolls to that report in the queue.
  const target = dashboardTarget(location.hash);
  const targetGone = !!target && !!queue.data && !queue.data.reports.some(report => report.inspectionId === target);
  // Once per link: the queue refreshes every 30 s and must not pull focus away from someone typing.
  const handled = useRef('');
  useEffect(() => {
    if (!target) { handled.current = ''; return; }
    if (!queue.data || handled.current === target) return;
    handled.current = target;
    const element = document.getElementById(`att-report-${target}`);
    element?.scrollIntoView({ block: 'center' }); element?.focus({ preventScroll: true });
  }, [target, queue.data]);

  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Karachi' }).format(now));
  const [en, ur] = hour < 12 ? ['Good morning', 'صبح بخیر'] : hour < 17 ? ['Good afternoon', 'دوپہر بخیر'] : ['Good evening', 'شام بخیر'];
  const date = new Intl.DateTimeFormat(language === 'ur' ? 'ur-PK-u-nu-latn' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'Asia/Karachi' }).format(now);
  const personName = member.name.trim().split(/\s+/)[0] ?? '';
  const greeting = `${t(en, ur)}${personName ? `, ${personName}` : ''}`;
  const waitingText = checking && waitingCount === 0
    ? t('Checking what needs you', 'آپ کے کام دیکھے جا رہے ہیں')
    : waitingCount === 0
    ? t('Nothing is waiting for you', 'آپ کے لیے کچھ منتظر نہیں')
    : t(`${waitingCount} ${waitingCount === 1 ? 'thing needs you' : 'things need you'}`, `${waitingCount} چیزیں آپ کی منتظر ہیں`);
  const nothing = !checking && waitingCount === 0;
  return <div className="wd-home">
    <Banner tone="brand" title={greeting} text={`${date} · ${waitingText}`} className="wd-home-banner" />
    <HomeFigures member={member} state={state} />
    <section className="home-action" aria-labelledby="home-action-title">
      <div className="home-head"><h2 id="home-action-title">{t('Action needed', 'کارروائی درکار')}</h2>{waitingCount > 0 && <span className="home-count"><span aria-hidden="true">{waitingCount}</span><span className="ui-sr-only">{t(`${waitingCount} items`, `${waitingCount} اشیا`)}</span></span>}</div>
      {targetGone && <p className="nt-blocked" role="status">{t('That QC report is no longer waiting for a decision.', 'وہ QC رپورٹ اب فیصلے کی منتظر نہیں۔')}</p>}
      {(approvals || joinRequests > 0 || actionable.length > 0) ? <ul className="wd-do-list">
        {!!approvals && <li className="wd-notice-item"><RowCard className="is-action" title={t(`${approvals} ${approvals === 1 ? 'approval is' : 'approvals are'} waiting`, `${approvals} منظوریاں منتظر ہیں`)} detail={t('Purchase awards, stock changes, claims and dispatch issues', 'خریداری ایوارڈ، اسٹاک کی تبدیلی، دعوے اور ڈسپیچ مسائل')} leading={<ListChecks size={20} aria-hidden="true" />} status={<StatusTag tone="warn" label={t('Needs you', 'آپ کا منتظر')} />} onClick={() => { location.hash = '#/approvals'; }} /></li>}
        {joinRequests > 0 && <li className="wd-notice-item"><RowCard className="is-action" title={t(`${joinRequests} ${joinRequests === 1 ? 'person asks' : 'people ask'} to join`, `${joinRequests} افراد شامل ہونا چاہتے ہیں`)} detail={t('Choose a role and approve them in Team', 'ٹیم میں کردار چن کر منظوری دیں')} leading={<UserPlus size={20} aria-hidden="true" />} status={<StatusTag tone="warn" label={t('Needs you', 'آپ کا منتظر')} />} onClick={() => { location.hash = '#/team'; }} /></li>}
        {actionable.map(notice => <NoticeRow key={notice.id} notice={notice} blocked={blocked === notice.id} failed={failed === notice.id} onOpen={notice => void open(notice)} onMarkRead={notice => void markRead(notice)} />)}
      </ul> : null}
      <AttentionWidget member={member} onChanged={onChanged} queue={queue} />
      {nothing && <div className="home-clear"><CheckCircle2 size={24} aria-hidden="true" /><p>{t('Nothing needs you right now.', 'اس وقت آپ کے لیے کوئی کام منتظر نہیں۔')}</p></div>}
    </section>
    <Section title={t('Start', 'شروع کریں')} className="wd-start">
      <nav aria-label={t('Main jobs', 'اہم کام')} className="wd-jobs"><ul>{JOBS[member.role].map(([enLabel, urLabel, to, Icon]) => <li key={to}><JobTile className="wd-job" icon={<Icon />} label={t(enLabel, urLabel)} onClick={() => { location.hash = `#/${to}`; }} /></li>)}</ul></nav>
    </Section>
    <a className="home-updates" href="#/notifications">
      <Bell size={20} aria-hidden="true" />
      <span><strong>{t('All notifications', 'تمام اطلاعات')}</strong><small>{routineUnread > 0 ? t(`${routineUnread} unread ${routineUnread === 1 ? 'update' : 'updates'}`, `${routineUnread} نہ پڑھی ہوئی تازہ کاری`) : t('Updates and history', 'تازہ کاری اور تاریخ')}</small></span>
      <ArrowRight className="home-flip" size={20} aria-hidden="true" />
    </a>
  </div>;
}
