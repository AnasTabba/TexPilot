import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { useForgetKept, useKeptDraft, useKeptRequestId, usePeekKept } from './shared/kept-draft';
import { KeyRound, Trash2, UserCheck, UserPlus } from 'lucide-react';
import { AsyncForm, Field, errorMessage } from './shared/forms';
import { Correction } from './CorrectionForm';
import { Avatar } from './shared/SignIn';
import { when } from './WorkspaceDashboard';
import { inventoryRequest as api, roleLabel, type Role, type Member } from './inventory-client';
import { translate, useLanguage } from './shared/i18n';
import { kg, money } from './PortalCommon';
import { ChoiceTiles, EmptyState, ErrorState, LoadingLines, RowCard, Sheet, StatusTag, Tabs, LoadingCards } from './shared/ui';
import './people-ui.css';

interface Person { id: string; name: string; role: Role | null; status: 'active' | 'pending' | 'deactivated'; created_at: number; locked: boolean; needsPin?: boolean }

import { permissionInfo } from './permission-info';
import { makePin } from './admin-day-rules';
import { Summary } from './sales-day';
export { permissionInfo };
export const accessSummary = (role: Role, language: 'en' | 'ur' = 'en') => translate(language, ...roleLabel[role]);
function RolePicker({ value, onChange, disabled = false }: { value: Role; onChange: (value: Role) => void; disabled?: boolean }) {
  const { t } = useLanguage();
  return <ChoiceTiles label={t('Role', 'کردار')} value={value} onChange={v => onChange(v as Role)} options={(Object.keys(roleLabel) as Role[]).map((role, i) => ({ value: role, title: t(...roleLabel[role]), hint: t(['Full access', 'Buy and receive stock', 'Check fabric quality', 'Manage floor work', 'Manage sales', 'Send approved stock'][i] ?? 'Team access', ['مکمل اختیار', 'خرید اور وصولی', 'کپڑے کا معیار دیکھیں', 'کام سنبھالیں', 'فروخت سنبھالیں', 'منظور شدہ اسٹاک بھیجیں'][i] ?? 'ٹیم کا اختیار'), icon: <UserCheck aria-hidden="true" /> }))} />;
}

// Approval limits a supervisor gets for their own approvals. Blank means the factory limit applies.
const limitTypes = ['purchase', 'inventory_adjustment', 'claim', 'dispatch_stock_issue'] as const;
type LimitType = typeof limitTypes[number];
const limitName: Record<LimitType, [string, string]> = {
  purchase: ['Purchase approval', 'خریداری کی منظوری'],
  inventory_adjustment: ['Stock adjustment', 'اسٹاک کی تبدیلی'],
  claim: ['Claim approval', 'دعوے کی منظوری'],
  dispatch_stock_issue: ['Dispatch stock issue', 'ڈسپیچ اسٹاک مسئلہ'],
};
const currencies = ['PKR', 'USD', 'EUR', 'GBP'];
const moneyLimit = (type: LimitType) => type === 'purchase' || type === 'claim';
// Money limits are stored in minor units and stock limits in grams, as the workspace thresholds are.
const scaleOf = (type: LimitType) => (moneyLimit(type) ? 100 : 1000);
const showLimit = (type: LimitType, value: number, currency: string) => (moneyLimit(type) ? money(value, currency) : kg(value));
type Draft = Record<LimitType, { amount: string; currency: string }>;
interface PersonalLimit { type: LimitType; value: number; currency: string | null }
interface Factory { currency: string; values: Partial<Record<LimitType, number>> }
interface LimitChange { type: LimitType; value: number | null; currency?: string }
const blankDraft = (): Draft => Object.fromEntries(limitTypes.map(type => [type, { amount: '', currency: '' }])) as Draft;
const draftFrom = (rows: PersonalLimit[]): Draft => {
  const draft = blankDraft();
  for (const row of rows) draft[row.type] = { amount: String(row.value / scaleOf(row.type)), currency: row.currency ?? '' };
  return draft;
};
function useFactoryLimits() {
  const [factory, setFactory] = useState<Factory | null>(null), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError('');
    void Promise.all([api<{ thresholds: { type: LimitType; value: number }[] }>('/erp/admin/thresholds'), api<{ settings: { currency: string } }>('/erp/admin/settings')])
      .then(([thresholds, settings]) => { if (live) setFactory({ currency: settings.settings.currency, values: Object.fromEntries(thresholds.thresholds.map(row => [row.type, row.value])) }); })
      .catch(caught => { if (live) setError(errorMessage(caught)); });
    return () => { live = false; };
  }, [attempt]);
  return { factory, error, retry: () => setAttempt(n => n + 1) };
}
// The changed limits only. Throws before anything is saved when a number is not valid.
function limitChanges(draft: Draft, saved: Draft, factoryCurrency: string, language: 'en' | 'ur'): LimitChange[] {
  return limitTypes.flatMap((type): LimitChange[] => {
    const next = draft[type], before = saved[type], amount = next.amount.trim();
    const sameCurrency = (next.currency || factoryCurrency) === (before.currency || factoryCurrency);
    if (amount === before.amount.trim() && (!moneyLimit(type) || sameCurrency)) return [];
    if (amount === '') return [{ type, value: null }];
    const parsed = Number(amount);
    if (!Number.isFinite(parsed) || parsed < 0) throw new Error(translate(language, 'Enter a valid non-negative limit.', 'درست غیر منفی حد درج کریں۔'));
    return [{ type, value: Math.round(parsed * scaleOf(type)), ...(moneyLimit(type) && next.currency ? { currency: next.currency } : {}) }];
  });
}
async function saveLimitChanges(userId: string, changes: LimitChange[]) {
  for (const change of changes) await api('/erp/admin/users/thresholds', { userId, ...change });
}
function LimitFields({ draft, onChange, factory, disabled }: { draft: Draft; onChange: (draft: Draft) => void; factory: Factory | null; disabled: boolean }) {
  const { t } = useLanguage();
  const update = (type: LimitType, patch: Partial<Draft[LimitType]>) => onChange({ ...draft, [type]: { ...draft[type], ...patch } });
  return <fieldset className="yf-limits" disabled={disabled}>
    <legend>{t('Approval limits', 'منظوری کی حدیں')}</legend>
    <p className="live-muted">{t('Blank uses the factory limit, shown in grey in each field. Amounts are in the factory currency; stock limits are in kg.', 'خالی چھوڑنے پر فیکٹری کی حد لاگو ہوگی، جو ہر خانے میں ہلکے رنگ میں لکھی ہے۔ رقم فیکٹری کی کرنسی میں اور اسٹاک کی حد کلوگرام میں ہے۔')}</p>
    <div className="live-fields">{limitTypes.map(type => {
      const inherited = factory?.values[type];
      // Nothing while the factory limits are loading or after they failed: the error and its retry sit above the list.
      // Short enough not to truncate on a phone: the factory value itself, or "Not set".
      const placeholder = !factory ? '' : inherited === undefined ? t('Not set', 'مقرر نہیں') : showLimit(type, inherited, factory.currency);
      return <Fragment key={type}>
        <Field>{t(...limitName[type])}<input inputMode="decimal" aria-label={t(...limitName[type])} value={draft[type].amount} placeholder={placeholder} onChange={e => update(type, { amount: e.target.value })} /></Field>
        {moneyLimit(type) && <Field>{t('Currency', 'کرنسی')}<select aria-label={t('Currency', 'کرنسی')} value={draft[type].currency || factory?.currency || 'PKR'} onChange={e => update(type, { currency: e.target.value })}>{currencies.map(code => <option key={code} value={code}>{code}</option>)}</select></Field>}
      </Fragment>;
    })}</div>
  </fieldset>;
}

/** Admins only: who can sign in, and what each person can record. */
/** `openId` (from #/team/<id>) opens that person; `openPin` (#/team/<id>/pin, the Security view's unlock link) opens
 * their PIN form too, the same form an admin reaches with More actions. */
export default function Team({ me, onChanged, openId = '', openPin = false }: { me: Member; onChanged: () => Promise<void>; openId?: string; openPin?: boolean }) {
  const { t, fromServer } = useLanguage();
  const [people, setPeople] = useState<Person[] | null>(null);
  // The open sheet or form (a person, or "new") and what was typed in it survive an idle lock for the same admin.
  const [error, setError] = useState(''); const [open, setOpen] = useKeptDraft('team.open', '');
  const [removedView, setRemovedView] = useState(false);
  useEffect(() => { if (openId) setOpen(openId); }, [openId]);
  const [addNote, setAddNote] = useState(''), [addFailed, setAddFailed] = useState(false);
  const { factory, error: factoryError, retry: retryFactory } = useFactoryLimits();
  const load = useCallback(async () => {
    try { setPeople((await api<{ users: Person[] }>(removedView ? '/erp/admin/users?removed=1' : '/erp/admin/users')).users); setError(''); } catch (error) { setError(errorMessage(error)); }
  }, [removedView]);
  useEffect(() => { void load(); }, [load]);
  const changed = async () => { await load(); await onChanged(); };
  const waiting = people?.filter(p => p.status === 'pending') ?? [];
  const listed = people?.filter(p => p.status !== 'pending') ?? [];
  return <>
    {error && <ErrorState reason={fromServer(error)} onRetry={() => void load()} />}
    {factoryError && <p className="live-error" role="alert">{t(factoryError)}<button className="live-text-button" onClick={retryFactory}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>}
    {!people && !error && <LoadingLines lines={3} />}
    {waiting.length > 0 && <section className="live-panel" aria-labelledby="yf-waiting">
      <div className="yf-head"><h2 id="yf-waiting">{t('Waiting for you', 'آپ کی منظوری کا انتظار')}</h2><span>{t(waiting.length === 1 ? '1 request' : `${waiting.length} requests`, `${waiting.length} درخواست${waiting.length === 1 ? '' : 'یں'}`)}</span></div>
      <div className="yf-requests">{waiting.map(person => <Request key={person.id} person={person} onDone={changed} />)}</div>
    </section>}
    {open === 'new' && <AddPerson factory={factory} onDone={async (openId, note) => { setOpen(openId ?? ''); setAddNote(note ?? ''); setAddFailed(!!openId); await changed(); }} onCancel={() => setOpen('')} />}
    {people && <section className="yf-team-page" aria-label={t('Team', 'ٹیم')}>
      <div className="yf-head yf-team-actions"><Tabs label={t('Show', 'دکھائیں')} items={[{id:'team',label:t('Team','ٹیم')},{id:'removed',label:t('Removed','ہٹائے گئے') }]} value={removedView ? 'removed' : 'team'} onChange={value => setRemovedView(value === 'removed')} />{open !== 'new' && !removedView && <button className="button" onClick={() => { setAddNote(''); setOpen('new'); }}><UserPlus size={18} aria-hidden="true" />{t('Add a person', 'نیا فرد شامل کریں')}</button>}</div>
      {addNote && (addFailed ? <p className="live-error" role="alert">{addNote}</p> : <p className="live-success" role="status"><span>{addNote}</span></p>)}
      {removedView
        ? <ul className="yf-team">{listed.map(person => <RemovedPerson key={person.id} person={person} me={me} onDone={changed} />)}</ul>
        : listed.length === 0 ? <EmptyState emptyIso="people" message={t('No one is on the team yet. Add a person to give them a name, role and PIN.', 'ابھی ٹیم میں کوئی نہیں۔ نام، کردار اور پن دینے کے لیے فرد شامل کریں۔')} action={<button className="button primary" onClick={() => setOpen('new')}><UserPlus size={18} aria-hidden="true" />{t('Add a person', 'نیا فرد شامل کریں')}</button>} />
        : <ul className="yf-team">{listed.map(person => <Member key={person.id} person={person} self={person.id === me.user_id} open={open === person.id} onToggle={() => setOpen(open === person.id ? '' : person.id)} pinFirst={openPin && openId === person.id} onDone={changed} canLimits={me.admin} factory={factory} />)}</ul>}
    </section>}
  </>;
}

/** A removed person comes back with no PIN: they cannot sign in until an admin sets one. */
function RemovedPerson({ person, me, onDone }: { person: Person; me: Member; onDone: () => Promise<void> }) {
  const { t } = useLanguage();
  return <li className="yf-member"><div className="yf-member-row"><Avatar name={person.name} /><span><strong>{person.name}</strong><span>{person.role ? <span className="pp-role">{accessSummary(person.role)}</span> : t('Role not assigned', 'کردار مقرر نہیں')}</span></span></div>
    <div className="yf-member-body"><Correction member={me} keepAs={`team.restore:${person.id}`} label={t('Restore this person', 'یہ فرد بحال کریں')} title={t('Restore this person', 'یہ فرد بحال کریں')} effect={t('They return to the team with no PIN. Set a new PIN before they can sign in.', 'وہ ٹیم میں واپس آ جائیں گے مگر بغیر پن کے۔ سائن اِن سے پہلے نیا پن مقرر کریں۔')} submit={t('Restore person', 'فرد بحال کریں')} owners={['admin']} path="/erp/admin/users/restore" payload={() => ({ userId: person.id })} onSaved={onDone} /></div>
  </li>;
}

function Request({ person, onDone }: { person: Person; onDone: () => Promise<void> }) {
  const { language, t, fromServer } = useLanguage();
  const [role, setRole] = useKeptDraft<Role>(`team.request:${person.id}/role`, person.role ?? 'quality_inspector');
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  async function act(path: string, body: object) {
    setBusy(true); setError('');
    try { await api(path, body); await onDone(); } catch (error) { setError(errorMessage(error)); setBusy(false); }
  }
  return <article className="yf-request" aria-label={t(`${person.name} wants to join`, `${person.name} شامل ہونا چاہتے ہیں`)}>
    <header><Avatar name={person.name} /><div><strong>{person.name}</strong><span>{t('Asked', 'درخواست دی')} {when.format(person.created_at, language)}</span></div></header>
    <p className="live-muted">{t(`Choose a role for ${person.name}, then approve.`, `${person.name} کا کردار چنیں، پھر منظوری دیں۔`)}</p>
    <RolePicker value={role} onChange={setRole} disabled={busy} />
    {error && <p className="live-error" role="alert">{fromServer(error)}</p>}
    <div className="live-actions">
      <button className="button primary" disabled={busy} onClick={() => void act('/erp/admin/users/update', { id: person.id, active: true, role })}><UserCheck size={18} aria-hidden="true" />{t(`Approve ${person.name}`, `${person.name} کو منظور کریں`)}</button>
    </div>
  </article>;
}

function Member({ person, self, open, onToggle, onDone, canLimits, factory, pinFirst = false }: { person: Person; self: boolean; open: boolean; onToggle: () => void; onDone: () => Promise<void>; canLimits: boolean; factory: Factory | null; pinFirst?: boolean }) {
  const { language, t, fromServer } = useLanguage();
  // Name, role and limits typed here are kept across an idle lock (kept-draft.ts). The PIN never is.
  const [role, setRole] = useKeptDraft<Role>(`team.person:${person.id}/role`, person.role ?? 'quality_inspector');
  const [pin, setPin] = useState(''), [made, setMade] = useState(false); const [name, setName] = useKeptDraft(`team.person:${person.id}/name`, person.name), [busy, setBusy] = useState(false);
  const pinInput = useRef<HTMLInputElement>(null);
  const [moreOpen, setMoreOpen] = useKeptDraft(`team.person:${person.id}/more`, false);
  // The Security view's unlock link (#/team/<id>/pin) lands on the PIN field, now in the person's first sheet.
  useEffect(() => { if (pinFirst && open) requestAnimationFrame(() => { pinInput.current?.scrollIntoView({ block: 'center' }); pinInput.current?.focus({ preventScroll: true }); }); }, [pinFirst, open]);
  // A saved change (or someone else's) replaces the fields; the first render keeps a restored draft.
  const seen = useRef({ name: person.name, role: person.role });
  useEffect(() => {
    if (seen.current.name !== person.name) setName(person.name);
    if (seen.current.role !== person.role) setRole(person.role ?? 'quality_inspector');
    seen.current = { name: person.name, role: person.role };
  }, [person.name, person.role]); // eslint-disable-line react-hooks/exhaustive-deps
  const [error, setError] = useState(''); const [notice, setNotice] = useState<[string, string?] | null>(null);
  const showLimits = canLimits && role === 'supervisor';
  const [savedLimits, setSavedLimits] = useState<Draft>(blankDraft), [limitsReady, setLimitsReady] = useState(false);
  // Limits are kept once the saved ones have loaded; limits typed before an idle lock replace the saved ones then.
  const [limits, setLimits] = useKeptDraft<Draft>(limitsReady ? `team.person:${person.id}/limits` : null, savedLimits);
  const keptLimits = usePeekKept<Draft | null>(`team.person:${person.id}/limits`, null);
  const [limitsError, setLimitsError] = useState(''), [limitsAttempt, setLimitsAttempt] = useState(0);
  useEffect(() => {
    if (!open || !showLimits) return;
    let live = true;
    setLimitsError('');
    void api<{ thresholds: PersonalLimit[] }>(`/erp/admin/users/thresholds?userId=${person.id}`)
      .then(result => { if (live) { const saved = draftFrom(result.thresholds); setSavedLimits(saved); setLimits(limitsReady ? saved : keptLimits ?? saved); setLimitsReady(true); } })
      .catch(caught => { if (live) setLimitsError(errorMessage(caught)); });
    return () => { live = false; };
  }, [open, showLimits, person.id, limitsAttempt]);
  async function saveLimitsNow() {
    setBusy(true); setError(''); setNotice(null);
    try { await saveLimitChanges(person.id, limitChanges(limits, savedLimits, factory?.currency ?? '', language)); setSavedLimits(limits); setNotice([`${person.name}'s approval limits are saved.`, `${person.name} کی منظوری کی حدیں محفوظ ہو گئیں۔`]); }
    catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  }
  const nameDraft = name.trim();
  const dirty = role !== person.role || nameDraft !== person.name;
  // Resolves true only when the change was saved, so a typed PIN is cleared only then.
  async function act(path: string, body: object, done: [string, string?] | null): Promise<boolean> {
    setBusy(true); setError(''); setNotice(null);
    try { await api(path, body); setNotice(done); await onDone(); return true; } catch (error) { setError(errorMessage(error)); return false; } finally { setBusy(false); }
  }
  // One Save for name and role: the same two update requests as before (name, then role), sent only for what changed.
  async function saveProfile() {
    setBusy(true); setError(''); setNotice(null);
    let nameSaved = false;
    try {
      if (nameDraft !== person.name) { await api('/erp/admin/users/update', { id: person.id, name: nameDraft }); nameSaved = true; }
      if (role !== person.role) await api('/erp/admin/users/update', { id: person.id, role });
      setNotice([`${nameDraft}'s name and access are saved.`, `${nameDraft} کا نام اور اختیارات محفوظ ہو گئے۔`]);
    } catch (caught) {
      // Name saved, role refused: say both, so nobody thinks nothing was saved. Saving again sends only the role.
      setError(nameSaved
        ? translate(language, `The name is saved. The role was not saved: ${errorMessage(caught)}`, `نام محفوظ ہو گیا۔ کردار محفوظ نہیں ہوا: ${errorMessage(caught, language)}`)
        : errorMessage(caught));
    }
    try { await onDone(); } catch { /* The list refresh failing leaves the saved values; the next load shows them. */ }
    finally { setBusy(false); }
  }
  const messages = <>
    {error && <p className="live-error" role="alert">{fromServer(error)}</p>}
    {notice && <p className="live-success" role="status"><span>{t(...notice)}</span></p>}
  </>;
  return <li className={`yf-member${open ? ' is-open' : ''}`}>
    <RowCard className="yf-member-card" title={`${person.name}${self ? `, ${t('you', 'آپ')}` : ''}`} detail={person.role ? accessSummary(person.role, language) : t('Role not assigned', 'کردار مقرر نہیں')} leading={<Avatar name={person.name} />} onClick={onToggle} status={person.locked ? <StatusTag tone="bad" label={t('Locked', 'مقفل')} /> : person.needsPin ? <StatusTag tone="warn" label={t('Needs a new PIN', 'نئے پن کی ضرورت')} /> : person.status === 'deactivated' ? <StatusTag tone="neutral" label={t('Deactivated', 'غیر فعال')} /> : undefined} />
    <Sheet open={open} title={person.name} onClose={onToggle} className="yf-person-sheet">
      <form className="yf-sheet-section" aria-labelledby={`yf-profile-${person.id}`} onSubmit={event => { event.preventDefault(); if (dirty) void saveProfile(); }}>
        <h3 id={`yf-profile-${person.id}`}>{t('Name and role', 'نام اور کردار')}</h3>
        <Field>{t('Name', 'نام')}<input value={name} onChange={e => setName(e.target.value)} minLength={2} maxLength={40} required disabled={busy} /></Field>
        <RolePicker value={role} onChange={setRole} disabled={busy} />
        {self && person.role === 'admin' && role !== 'admin' && <p className="live-error" role="alert">{t('You would stop being an admin at once: Team, Approvals and Claims close for you, and only another admin can give it back.', 'آپ فوراً ایڈمن نہیں رہیں گے: ٹیم، منظوریاں اور دعوے آپ کے لیے بند ہو جائیں گے، اور صرف کوئی دوسرا ایڈمن یہ واپس دے سکتا ہے۔')}</p>}
        <div className="live-actions"><button className="button primary" disabled={busy || !dirty}>{t('Save changes', 'تبدیلیاں محفوظ کریں')}</button></div>
      </form>
      {self ? <section className="yf-sheet-section" aria-labelledby={`yf-pin-${person.id}`}>
        {/* Your own PIN changes only where your current PIN is asked; the server refuses it here (SECURITY.md 3.1). */}
        <h3 id={`yf-pin-${person.id}`}>{t('PIN', 'پن')}</h3>
        <p className="live-muted">{t('Change your own PIN in My profile > Change PIN. It asks for your current PIN. If you are locked out, another admin resets it here.', 'اپنا پن میری پروفائل میں «پن بدلیں» سے بدلیں۔ وہاں آپ کا موجودہ پن پوچھا جاتا ہے۔ اگر آپ کا اکاؤنٹ مقفل ہو جائے تو کوئی دوسرا ایڈمن یہاں سے نیا پن مقرر کرے گا۔')}</p>
        <a className="button" href="#/profile"><KeyRound size={18} aria-hidden="true" />{t('Open My profile', 'میری پروفائل کھولیں')}</a>
      </section>
      : <form className="yf-sheet-section" aria-labelledby={`yf-pin-${person.id}`} onSubmit={event => { event.preventDefault(); if (busy) return; if (pin.length !== 4) { setError(t('Type 4 digits, or press Make one for me.', 'چار ہندسے لکھیں، یا "میرے لیے بنائیں" دبائیں۔')); return; } void act('/erp/admin/users/update', { id: person.id, pin }, [`New PIN set for ${person.name}${made ? `: ${pin}` : ''}. Tell ${person.name} the PIN; they choose their own when they sign in.`, `${person.name} کا نیا پن مقرر ہو گیا${made ? `: ${pin}` : ''}۔ ${person.name} کو پن بتا دیں؛ سائن اِن پر وہ اپنا پن چنیں گے۔`]).then(saved => { if (saved) { setPin(''); setMade(false); } }); }}>
        <h3 id={`yf-pin-${person.id}`}>{t('PIN', 'پن')}</h3>
        <div className="yf-pin-reset">
          <Field>{person.locked ? t('Locked after wrong PINs. Set a new PIN to unlock', 'غلط پن سے اکاؤنٹ مقفل ہے۔ کھولنے کے لیے نیا پن مقرر کریں') : t('Set a new PIN', 'نیا پن مقرر کریں')}<input ref={pinInput} type={made ? 'text' : 'password'} dir="ltr" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete="new-password" value={pin} onChange={event => { setMade(false); setPin(event.target.value.replace(/\D/g, '')); }} /></Field>
          <div className="ad-pin-row"><button type="button" className="button" disabled={busy} onClick={() => { setPin(makePin()); setMade(true); }}>{t('Make one for me', 'میرے لیے بنائیں')}</button></div>
          {pin.length === 4 && <p className="ad-pin-made" role="status">{made ? <>{t('Starting PIN', 'ابتدائی پن')}: <strong dir="ltr">{pin}</strong>. </> : null}{t(`${person.name} is signed out everywhere${person.locked ? ', the lock is cleared,' : ''} and chooses their own PIN at the next sign-in.`, `${person.name} ہر جگہ سے سائن آؤٹ ہوں گے${person.locked ? '، لاک ختم ہو جائے گا،' : ''} اور اگلے سائن اِن پر اپنا پن چنیں گے۔`)}</p>}
          <button className="button primary" disabled={busy}><KeyRound size={18} aria-hidden="true" />{t('Set PIN', 'پن مقرر کریں')}</button>
        </div>
      </form>}
      {!moreOpen && messages}
      <button className="button" type="button" onClick={() => setMoreOpen(true)}>{t('More actions', 'مزید کام')}</button>
    </Sheet>
    <Sheet open={moreOpen} title={t('More actions', 'مزید کام')} onClose={() => setMoreOpen(false)} className="yf-person-sheet">
      {showLimits && <section className="yf-sheet-section" aria-label={t('Approval limits', 'منظوری کی حدیں')}>{limitsReady
        ? <><LimitFields draft={limits} onChange={setLimits} factory={factory} disabled={busy} /><div className="live-actions"><button className="button primary" disabled={busy || !factory} onClick={() => void saveLimitsNow()}>{t('Save approval limits', 'منظوری کی حدیں محفوظ کریں')}</button></div></>
        : limitsError ? <p className="live-error" role="alert">{fromServer(limitsError)}<button className="live-text-button" onClick={() => setLimitsAttempt(n => n + 1)}>{t('Retry', 'دوبارہ کوشش کریں')}</button></p>
        : <LoadingCards cards={2} label={t('Loading approval limits…', 'منظوری کی حدیں لوڈ ہو رہی ہیں…')} />}</section>}
      {moreOpen && messages}
      {!self && <section className="yf-danger-zone" aria-labelledby={`yf-danger-${person.id}`}>
        <h3 id={`yf-danger-${person.id}`}>{t('Danger zone', 'خطرناک کام')}</h3>
        <p className="live-muted">{person.role === 'admin'
          ? t('Deactivating stops this person signing in until reactivated. Admins cannot be removed.', 'غیر فعال کرنے سے یہ فرد دوبارہ فعال ہونے تک سائن اِن نہیں کر سکے گا۔ ایڈمن کو ہٹایا نہیں جا سکتا۔')
          : t('Deactivating stops this person signing in until reactivated. Removing takes them off the team; an admin can restore them later.', 'غیر فعال کرنے سے یہ فرد دوبارہ فعال ہونے تک سائن اِن نہیں کر سکے گا۔ ہٹانے سے وہ ٹیم سے نکل جائیں گے؛ ایڈمن بعد میں بحال کر سکتا ہے۔')}</p>
        <div className="yf-danger-actions">
          <button type="button" className={person.status === 'deactivated' ? 'button' : 'yf-remove yf-deactivate'} disabled={busy} onClick={() => void act('/erp/admin/users/update', { id: person.id, active: person.status === 'deactivated' }, null)}>{person.status === 'deactivated' ? t('Reactivate', 'دوبارہ فعال کریں') : t('Deactivate', 'غیر فعال کریں')}</button>
          {person.role !== 'admin' && <button type="button" className="yf-remove" disabled={busy} onClick={() => { if (window.confirm(t(`Remove ${person.name} from the team? They will be signed out and cannot sign in unless an admin restores them.`, `${person.name} کو ٹیم سے ہٹائیں؟ وہ سائن آؤٹ ہو جائیں گے اور جب تک ایڈمن بحال نہ کرے سائن اِن نہیں کر سکیں گے۔`))) void act('/erp/admin/users/remove', { userId: person.id }, null); }}><Trash2 size={16} aria-hidden="true" />{t('Remove', 'ہٹائیں')}</button>}
        </div>
      </section>}
    </Sheet>
  </li>;
}

function AddPerson({ factory, onDone, onCancel }: { factory: Factory | null; onDone: (openId?: string, note?: string) => Promise<void>; onCancel: () => void }) {
  const { t, language } = useLanguage();
  // One screen (22 Dec): name, role, a starting PIN (typed twice, or made by the app and shown once), a summary, one
  // Add person. Name, role and limits are kept across an idle lock; the PIN never is, so it is asked again after a lock.
  const forget = useForgetKept();
  const [name, setName] = useKeptDraft('team.add/name', ''); const [pin, setPin] = useState(''), [made, setMade] = useState(false);
  const [role, setRole] = useKeptDraft<Role>('team.add/role', 'supervisor'); const [again, setAgain] = useState('');
  const [limits, setLimits] = useKeptDraft<Draft>('team.add/limits', blankDraft);
  // One request id per opening, kept with the draft: a resend after a lost answer gets the saved person, not "already taken".
  const [requestId] = useKeptRequestId('team.add/requestId');
  const who = name.trim();
  const ready = who.length >= 2 && pin.length === 4 && (made || again === pin);
  return <AsyncForm title={t('Add a person', 'نیا فرد شامل کریں')} detail={t('They sign in with this name and PIN. Tell them the PIN yourself.', 'وہ اس نام اور پن سے سائن اِن کریں گے۔ پن آپ خود انہیں بتائیں۔')} submit={t('Add person', 'فرد شامل کریں')} note={t('PINs are stored scrambled. Nobody can read them back, not even an admin.', 'پن خفیہ شکل میں محفوظ ہوتے ہیں۔ انہیں ایڈمن بھی نہیں پڑھ سکتا۔')} onCancel={() => { forget('team.add'); onCancel(); }} onSubmit={async () => {
    if (!made && pin !== again) throw new Error(t('The two PINs are different. Type the same 4 digits twice.', 'دونوں پن مختلف ہیں۔ ایک ہی چار ہندسے دو بار درج کریں۔'));
    // Limits are checked before the person exists, so a bad number never leaves a half-added person.
    // A limit save that fails after the person exists is reported, never retried: a retry would add the person twice.
    const changes = role === 'supervisor' ? limitChanges(limits, blankDraft(), factory?.currency ?? '', language) : [];
    const created = await api<{ id: string }>('/erp/admin/users', { id: requestId, name, pin, role });
    forget('team.add');
    const told = made ? t(` Tell ${who} the PIN ${pin}.`, ` ${who} کو پن ${pin} بتا دیں۔`) : '';
    try { await saveLimitChanges(created.id, changes); }
    catch { await onDone(created.id, t('Person added, but not all approval limits were saved. Set them from the list.', 'فرد شامل ہو گیا، مگر منظوری کی تمام حدیں محفوظ نہیں ہوئیں۔ فہرست سے مقرر کریں۔') + told); return; }
    await onDone(undefined, made ? t(`${who} is on the team.`, `${who} ٹیم میں شامل ہو گئے۔`) + told : undefined);
  }}>
    <Field>{t('Name', 'نام')}<input value={name} onChange={e => setName(e.target.value)} minLength={2} maxLength={40} required autoComplete="off" /></Field>
    <RolePicker value={role} onChange={setRole} />
    <fieldset className="yf-limits ad-pin"><legend>{t('Starting PIN', 'ابتدائی پن')}</legend>
      <div className="ad-pin-row"><button type="button" className="button" onClick={() => { setPin(makePin()); setAgain(''); setMade(true); }}>{t('Make one for me', 'میرے لیے بنائیں')}</button></div>
      <Field>{t('4-digit PIN', 'چار ہندسوں کا پن')}<input type={made ? 'text' : 'password'} dir="ltr" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete="new-password" value={pin} onChange={e => { setMade(false); setPin(e.target.value.replace(/\D/g, '')); }} required /></Field>
      {!made && <Field>{t('Type it again', 'دوبارہ درج کریں')}<input type="password" dir="ltr" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete="new-password" value={again} onChange={e => setAgain(e.target.value.replace(/\D/g, ''))} required /></Field>}
    </fieldset>
    {role === 'supervisor' && <details className="yf-optional-limits"><summary>{t('Set approval limits', 'منظوری کی حدیں مقرر کریں')} <span>{t('Optional', 'اختیاری')}</span></summary><LimitFields draft={limits} onChange={setLimits} factory={factory} disabled={false} /></details>}
    {ready && <Summary title={t('You are adding', 'آپ شامل کر رہے ہیں')} rows={[
      [t('Name', 'نام'), who],
      [t('Role', 'کردار'), t(...roleLabel[role]), role === 'admin' ? t('Full access, including Team and Approvals', 'مکمل اختیار، ٹیم اور منظوریوں سمیت') : undefined],
      [t('Starting PIN', 'ابتدائی پن'), made ? pin : t('Typed twice', 'دو بار درج'), t('They choose their own at the first sign-in', 'پہلے سائن اِن پر وہ اپنا پن چنیں گے')],
    ]} />}
  </AsyncForm>;
}
