import { useEffect, useRef, useState, type ReactNode } from 'react';
import { dateFormat } from './shared/intl.ts';
import { CheckCheck, CheckCircle2, ClipboardList, Info, Truck, ClipboardCheck, Boxes, FileText, ShoppingCart, Package, Bell, UserPlus, ListChecks, ChevronRight } from 'lucide-react';
import { RowCard, StatusTag, ActionBar, EmptyState, Section, JobTile } from './shared/ui';
import { portal } from './PortalCommon';
import { when } from './WorkspaceDashboard';
import { joinParts } from './shared/bidi';
import { ItemBoundary } from './shared/render-boundary';
import { useLanguage } from './shared/i18n';
import { eventTitle, INSTALLED_MODULES, objectRoute } from './roles';
import { NO_ROUTE, needsAction } from './routes.ts';
import { inventoryRequest, type Member, type StockMovement, type WorkspaceState } from './inventory-client';
import { AttentionWidget, inProduction, useAttentionQueue } from './AttentionWidget';
import type { ProductionJob } from './ToProduction';
import { MoneyFigures, StockMix, WeekChart } from './home-figures';
import { HomeGauge, HomeStats } from './home-gauge';
import { HomeRecent } from './home-recent';
import { HomeBatches } from './home-batches';
import { HomeRolls } from './home-rolls';
// The first-run card's code loads only while a new factory still needs it (home-setup-needed.ts); its CSS stays here.
import './home-setup?styles';
import './home-loads?styles';
import { setupNeeded } from './home-setup-needed';
import { lazyScreen } from './shared/lazy-screen';
import { useAfterFirstPaint, usePhoneLayout } from './shared/after-paint';
import './people-ui.css';
import './WorkspaceDashboard.css';
import './home-dashboard.css';
const HomeSetup = lazyScreen(() => import('./home-setup').then(module => ({ default: module.HomeSetup })), { quiet: true });
// The dispatch clerk's trucks on the road and loads on hold (22 Dec); loaded only for that role.
const HomeLoads = lazyScreen(() => import('./home-loads').then(module => ({ default: module.HomeLoads })), { quiet: true });

/** handled: the server found the work this notice asked for already done (an inspection sent, an approval decided...);
 * absent on notices that ask for nothing. A handled notice stays listed as history but no longer needs anyone. */
export interface Notice { id: string; event: string; object_type: string; object_id: string; label: string; status: 'unread' | 'read'; created_at: number; handled?: boolean }
/** Work still waiting on this person: an action notice, not yet read, whose work is not done yet. */
export const waitsOnYou = (notice: Notice) => notice.status === 'unread' && needsAction(notice.event) && notice.handled !== true;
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

/** Reads the inbox again when Home or the notification centre opens, so work this person just finished (an
 * inspection sent, an approval decided) stops reading "Needs you" at once instead of at the next 20 s poll. */
function useFreshInbox(reload: () => Promise<void>) {
  const latest = useRef(reload);
  latest.current = reload;
  useEffect(() => { latest.current().catch(() => { /* The regular poll tries again. */ }); }, []);
}

function NoticeRow({ notice, onOpen, blocked, failed = false, onMarkRead }: { notice: Notice; onOpen: (notice: Notice) => void; blocked: boolean; failed?: boolean; onMarkRead: (notice: Notice) => void }) {
  const { language, t } = useLanguage();
  const [en, ur] = eventTitle[notice.event] || [notice.event, notice.event];
  const unread = notice.status === 'unread', action = needsAction(notice.event) && notice.handled !== true;
  // Unread is a neutral dot (with the word for screen readers); only work waiting on this person is amber.
  // A notice whose work someone already did says so quietly, so the list still reads as history.
  const done = notice.handled === true && needsAction(notice.event);
  const status = !unread && !done ? undefined : <span className="nt-status">
    {action && unread && <StatusTag tone="warn" label={t('Needs you', 'آپ کا منتظر')} />}
    {done && <StatusTag tone="done" label={t('Done', 'ہو گیا')} />}
    {unread && <span className="nt-unread"><span className="nt-dot" aria-hidden="true" /><span className="ui-sr-only">{t('Unread', 'نہیں پڑھی')}</span></span>}
  </span>;
  return <li className="wd-notice-item">
    <RowCard
      title={t(en, ur)}
      detail={joinParts([notice.label, when.format(notice.created_at, language)], language)}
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
  useFreshInbox(reload);
  const markAll = async () => { await portal('/notifications/read', { all: true }); await reload(); };
  const waiting = inbox.notifications.filter(waitsOnYou);
  const updates = inbox.notifications.filter(notice => !waiting.includes(notice));
  const row = (notice: Notice) => <ItemBoundary key={notice.id} name="notification" listItem><NoticeRow notice={notice} blocked={blocked === notice.id} failed={failed === notice.id} onOpen={notice => void open(notice)} onMarkRead={notice => void markRead(notice)} /></ItemBoundary>;
  return <section className="wd-inbox" aria-label={t('Notifications', 'اطلاعات')}>
    {waiting.length > 0 && <Section title={t('Needs action', 'کارروائی درکار')} className="nt-group"><ul className="wd-inbox-list">{waiting.map(row)}</ul></Section>}
    {updates.length > 0 && <Section title={t('Updates', 'تازہ کاری')} className="nt-group"><ul className="wd-inbox-list">{updates.map(row)}</ul></Section>}
    {!inbox.notifications.length && <EmptyState message={t('No notifications yet.', 'ابھی کوئی اطلاع نہیں۔')} emptyIso="inbox" />}
    {inbox.unread > 0 && <ActionBar primary={{ label: t('Mark all read', 'سب کو پڑھا ہوا کریں'), onClick: () => void markAll(), icon: <CheckCheck size={20} aria-hidden="true" /> }} />}
  </section>;
}

const JOBS = {
  admin: [['Approvals', 'منظوریاں', 'approvals', ClipboardCheck], ['Stock', 'اسٹاک', 'inventory', Boxes], ['Reports', 'رپورٹس', 'reports', FileText]],
  supervisor: [['Review', 'جائزہ', 'reviews', ClipboardCheck], ['Incoming QC', 'آمد کی کوالٹی جانچ', 'incoming-qc', ClipboardList], ['Stock', 'اسٹاک', 'inventory', Boxes]],
  quality_inspector: [['Inspections', 'معائنے', 'lots', ClipboardCheck], ['Incoming QC', 'آمد کی کوالٹی جانچ', 'incoming-qc', ClipboardList], ['Stock', 'اسٹاک', 'inventory', Boxes]],
  purchase_manager: [['Procurement', 'خریداری', 'procurement', ShoppingCart], ['Incoming QC', 'آمد کی کوالٹی جانچ', 'incoming-qc', ClipboardList]],
  sales_manager: [['Sales portal', 'سیلز پورٹل', 'buyers', Package], ['Buyer requests', 'خریدار کی درخواستیں', 'buyer-rfqs', FileText], ['Invoices', 'انوائسز', 'invoices', FileText]],
  dispatch: [['Incoming QC', 'آمد کی کوالٹی جانچ', 'incoming-qc', ClipboardList], ['Dispatches', 'ڈسپیچز', 'dispatches', Truck], ['New dispatch', 'نئی ڈسپیچ', 'new-dispatch', Truck]],
} as const;

/** One quiet line under each Start tile, so a tile says where it leads. */
const JOB_HINTS: Record<string, [string, string]> = {
  approvals: ['Requests waiting for your OK', 'آپ کی منظوری کی منتظر درخواستیں'],
  inventory: ['Materials and their batches', 'مٹیریل اور ان کے بیچ'],
  reports: ['Supervisor reports', 'سپروائزر رپورٹیں'],
  reviews: ['Inspection reports to accept', 'قبول کرنے کے لیے معائنہ رپورٹیں'],
  'incoming-qc': ['Check fabric as it arrives', 'آنے والا کپڑا جانچیں'],
  lots: ['Batches waiting for inspection', 'معائنے کے منتظر بیچ'],
  procurement: ['Suppliers, bids and orders', 'سپلائرز، بولیاں اور آرڈر'],
  buyers: ['Buyers and their accounts', 'خریدار اور ان کے کھاتے'],
  'buyer-rfqs': ['Price requests from buyers', 'خریداروں کی قیمت کی درخواستیں'],
  invoices: ['Money to collect', 'وصول کرنے والی رقم'],
  dispatches: ['Loads leaving the mill', 'مل سے روانہ ہونے والا مال'],
  'new-dispatch': ['Send approved stock out', 'منظور شدہ اسٹاک روانہ کریں'],
};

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
export function Dashboard({ member, inbox, reload, state, onChanged, onProduce }: { member: Member; inbox: Inbox; reload: () => Promise<void>; state: WorkspaceState; onChanged?: () => Promise<void>; onProduce?: (job: ProductionJob) => void }) {
  const { t } = useLanguage();
  const queue = useAttentionQueue(member);
  const isAdmin = member.role === 'admin';
  const { count: approvals, settled: approvalsSettled } = usePendingApprovals(isAdmin);
  const { open, blocked, failed, markRead } = useOpen(member, reload, state.movements);
  useFreshInbox(reload);
  // Phones draw the first screen (greeting, counts, batches, the work waiting) first and the cards below it in the next
  // frame: a cheap phone shows Home sooner and still gets every card. Recent activity is a laptop card (hidden on
  // phones by home-recent.css), so a phone does not draw it at all. Laptops draw everything at once, as before.
  const phone = usePhoneLayout();
  const below = useAfterFirstPaint(phone);
  const attentionLive = queue.canAct && !queue.hidden;
  // Stock moved (a batch sent to production or finished from the app's own sheet): read the queue again at once, so
  // a row that is done does not wait for the next 30 s poll.
  const stockKey = state.balances.map(b => `${b.lot_id}:${b.stage}:${b.grams}`).join('|');
  const lastKey = useRef(stockKey);
  useEffect(() => { if (lastKey.current === stockKey) return; lastKey.current = stockKey; if (queue.canAct) void queue.load(); }, [stockKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const actionable = inbox.notifications.filter(notice => waitsOnYou(notice)
    && !(approvals !== null && notice.object_type === 'approval' && (COVERED_BY_APPROVALS.has(notice.event) || notice.event === 'reminder'))
    && !(attentionLive && queue.data && COVERED_BY_ATTENTION.has(notice.event))
    // A submitted inspection whose report is already a row in the QC queue is the same piece of work.
    && !(attentionLive && notice.event === 'inspection.submitted' && queue.data?.reports.some(report => report.inspectionId === notice.object_id)));
  const routineUnread = inbox.notifications.filter(notice => notice.status === 'unread' && !waitsOnYou(notice)).length;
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
  const hour = Number(dateFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Karachi' }).format(now));
  const [en, ur] = hour < 12 ? ['Good morning', 'صبح بخیر'] : hour < 17 ? ['Good afternoon', 'دوپہر بخیر'] : ['Good evening', 'شام بخیر'];
  const personName = member.name.trim().split(/\s+/)[0] ?? '';
  // Urdu takes its own comma (،) between the greeting and the name.
  const greeting = `${t(en, ur)}${personName ? `${t(', ', '، ')}${personName}` : ''}`;
  const waitingText = checking && waitingCount === 0
    ? t('Checking what needs you', 'آپ کے کام دیکھے جا رہے ہیں')
    : waitingCount === 0
    ? t('Nothing is waiting for you', 'آپ کے لیے کچھ منتظر نہیں')
    : t(`${waitingCount} ${waitingCount === 1 ? 'thing needs you' : 'things need you'}`, `${waitingCount} چیزیں آپ کی منتظر ہیں`);
  const nothing = !checking && waitingCount === 0;
  const moneyRole = member.role === 'admin' || member.role === 'sales_manager';
  // Work waiting on this person, in the same card language as the batch cards: an icon tile, a title, a quiet line, a status.
  const actCard = (key: string, icon: ReactNode, title: string, detail: string, go: string) => <li key={key}><a className="wh-act" href={go}>
    <span className="wh-act-tile" aria-hidden="true">{icon}</span>
    <span className="wh-act-copy"><strong>{title}</strong><small>{detail}</small></span>
    <span className="wh-act-status"><span className="wh-act-dot" aria-hidden="true" />{t('Needs you', 'آپ کا منتظر')}</span>
    <span className="wh-act-go" aria-hidden="true"><ChevronRight size={16} strokeWidth={2.4} className="home-flip" /></span>
  </a></li>;
  return <div className="wd-home wh" data-sales={moneyRole || undefined}>
    <span className="wh-hero-bg" aria-hidden="true" />
    <HomeGauge state={state} greeting={greeting} />
    <HomeStats state={state} waiting={waitingText} waitingCount={nothing ? 0 : waitingCount} />
    {setupNeeded(member, state) && <HomeSetup member={member} state={state} />}
    <HomeBatches state={state} />
    {/* Kept out of view while the first check runs, so the cards below do not jump up when it finds nothing; the line under the counts says it is checking. */}
    <section className="home-action" data-empty={((nothing || (checking && waitingCount === 0)) && !(attentionLive && member.role === 'supervisor' && inProduction(state).length)) || undefined} aria-labelledby="home-action-title">
      <div className="home-head"><h2 id="home-action-title">{t('Action needed', 'کارروائی درکار')}</h2>{waitingCount > 0 && <span className="home-count"><span aria-hidden="true">{waitingCount}</span><span className="ui-sr-only">{t(`${waitingCount} items`, `${waitingCount} اشیا`)}</span></span>}</div>
      {targetGone && <p className="nt-blocked" role="status">{t('That QC report is no longer waiting for a decision.', 'وہ QC رپورٹ اب فیصلے کی منتظر نہیں۔')}</p>}
      {(approvals || joinRequests > 0 || actionable.length > 0) ? <ul className="wd-do-list wh-act-list">
        {!!approvals && actCard('approvals', <ListChecks size={20} />, t(`${approvals} ${approvals === 1 ? 'approval is' : 'approvals are'} waiting`, `${approvals} منظوریاں منتظر ہیں`), t('Purchase awards, stock changes, claims and dispatch issues', 'خریداری ایوارڈ، اسٹاک کی تبدیلی، دعوے اور ڈسپیچ مسائل'), '#/approvals')}
        {joinRequests > 0 && actCard('join', <UserPlus size={20} />, t(`${joinRequests} ${joinRequests === 1 ? 'person asks' : 'people ask'} to join`, `${joinRequests} افراد شامل ہونا چاہتے ہیں`), t('Choose a role and approve them in Team', 'ٹیم میں کردار چن کر منظوری دیں'), '#/team')}
        {actionable.map(notice => <ItemBoundary key={notice.id} name="notification" listItem><NoticeRow notice={notice} blocked={blocked === notice.id} failed={failed === notice.id} onOpen={notice => void open(notice)} onMarkRead={notice => void markRead(notice)} /></ItemBoundary>)}
      </ul> : null}
      <AttentionWidget member={member} onChanged={onChanged} queue={queue} state={state} onProduce={onProduce} />
      {nothing && <div className="home-clear"><CheckCircle2 size={24} aria-hidden="true" /><p>{t('Nothing needs you right now.', 'اس وقت آپ کے لیے کوئی کام منتظر نہیں۔')}</p></div>}
    </section>
    {below && <>
      {member.role === 'dispatch' && <HomeLoads />}
      <HomeRolls />
      <StockMix state={state} />
      <WeekChart state={state} />
      {!phone && <HomeRecent state={state} />}
      {moneyRole && <MoneyFigures member={member} />}
      <Section title={t('Start', 'شروع کریں')} className="wd-start">
        <nav aria-label={t('Main jobs', 'اہم کام')} className="wd-jobs"><ul>{JOBS[member.role].map(([enLabel, urLabel, to, Icon]) => <li key={to}><JobTile className="wd-job" icon={<Icon />} label={t(enLabel, urLabel)} hint={JOB_HINTS[to] ? t(...JOB_HINTS[to]) : undefined} onClick={() => { location.hash = `#/${to}`; }} /></li>)}</ul></nav>
      </Section>
      <a className="home-updates" href="#/notifications">
        <Bell size={20} aria-hidden="true" />
        <span><strong>{t('All notifications', 'تمام اطلاعات')}</strong><small>{routineUnread > 0 ? t(`${routineUnread} unread ${routineUnread === 1 ? 'update' : 'updates'}`, `${routineUnread} نہ پڑھی ہوئی تازہ کاری`) : t('Updates and history', 'تازہ کاری اور تاریخ')}</small></span>
        <ChevronRight className="home-flip" size={20} aria-hidden="true" />
      </a>
    </>}
  </div>;
}
