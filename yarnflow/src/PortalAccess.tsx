// "Give portal access" (server/portal-access.mjs, SECURITY.md 3.2b): on an active buyer or an approved supplier, the
// sales manager (buyers), the purchase manager (suppliers) or an admin gives the company its portal login. The app makes
// the starting password and shows it here once; it lives only in this component's memory (never in a kept draft,
// never sent anywhere else) and is gone when Done is pressed, the record closes or the phone locks. The company chooses
// its own password at its first sign-in. A company that chose its own password and forgot it: an admin resets it here
// (ResetForm, SECURITY.md 3.2c), which gives a new starting password the same way.
import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, KeyRound, RefreshCw, RotateCcw } from 'lucide-react';
import { inventoryRequest as api, type Member } from './inventory-client';
import { AsyncForm, Field, errorMessage } from './shared/forms';
import { InterventionField, ReasonField } from './PortalCommon';
import { useLanguage } from './shared/i18n';
import { isolate } from './shared/bidi';
import { useKeptDraft, useKeptRequestId } from './shared/kept-draft';
import { factoryTime } from './erp-client';
import { factoryDateTime } from './shared/clock';
import './portal-access.css';

type Kind = 'buyer' | 'supplier';
type Login = { email: string; starting: boolean; expired: boolean; validUntil: number | null } | null;
type Given = { login: NonNullable<Login>; startingPassword: string; renewed: boolean; reset?: boolean };
export type PortalRecord = { id: string; name: string; email: string; contact_name?: string; status: string };

const OWNER = { buyer: 'sales_manager', supplier: 'purchase_manager' } as const;
const READY = { buyer: 'active', supplier: 'approved' } as const;

/** Whether this person may give this record a portal login (the server checks again). */
export const canGivePortalAccess = (kind: Kind, record: PortalRecord, member: Member) => (member.admin || member.role === OWNER[kind]) && record.status === READY[kind];

export function PortalAccess({ kind, record, member }: { kind: Kind; record: PortalRecord; member: Member }) {
  const { t, fromServer } = useLanguage();
  const [login, setLogin] = useState<Login | undefined>(undefined), [error, setError] = useState(''), [open, setOpen] = useState<'' | 'give' | 'reset'>('');
  const [shown, setShown] = useState<Given | null>(null), [copied, setCopied] = useState(false);
  const load = useCallback(() => {
    setError('');
    api<{ login: Login }>(`/erp/portal-access/${kind}s/${record.id}`).then(answer => setLogin(answer.login)).catch(problem => setError(errorMessage(problem)));
  }, [kind, record.id]);
  const allowed = canGivePortalAccess(kind, record, member);
  useEffect(() => { setLogin(undefined); setShown(null); setOpen(''); if (allowed) load(); }, [load, allowed]);
  if (!allowed) return null;
  const portal = `${location.origin}/#/${kind}`, who = record.contact_name || record.name;
  // Inside an Urdu sentence the date is an Urdu date ("30 دسمبر 2026، 02:15 PM"), like every other Urdu date in the app.
  const until = (time: number | null) => time === null ? '' : factoryDateTime(time, 'ur', { day: 'numeric', month: 'short', year: 'numeric' });
  const shownAs = (given: Given) => { setShown(given); setCopied(false); setLogin(given.login); setOpen(''); };
  const copy = async (value: string) => { try { await navigator.clipboard.writeText(value); setCopied(true); } catch { setCopied(false); } };
  return <section className="live-panel pa-panel" aria-labelledby={`pa-${record.id}`}>
    <h3 id={`pa-${record.id}`}><KeyRound size={18} aria-hidden="true" />{t('Portal login', 'پورٹل لاگ اِن')}</h3>
    {error && <p className="live-error" role="alert">{fromServer(error)} <button type="button" className="live-text-button" onClick={load}>{t('Try again', 'دوبارہ کوشش کریں')}</button></p>}
    {shown ? <div className="pa-shown" role="status">
      <p><strong>{shown.reset ? t('Password reset. New starting password', 'پاس ورڈ ری سیٹ ہو گیا۔ نیا ابتدائی پاس ورڈ') : shown.renewed ? t('New starting password', 'نیا ابتدائی پاس ورڈ') : t('Portal login made', 'پورٹل لاگ اِن بن گیا')}</strong></p>
      <p>{t(`Email: ${shown.login.email}`, `ای میل: ${isolate(shown.login.email)}`)}</p>
      <output className="pa-password" dir="ltr" aria-label={t('Starting password', 'ابتدائی پاس ورڈ')}>{shown.startingPassword}</output>
      <p className="pa-once">{shown.reset ? t(`Shown only now. Give it to ${who} by phone or in person, with the portal address below. Their old password no longer works; they choose a new one at their next sign-in, by ${factoryTime(shown.login.validUntil ?? 0)}. Do not send it in a group chat.`,
        `یہ صرف ابھی دکھایا جا رہا ہے۔ اسے نیچے دیے گئے پورٹل پتے کے ساتھ فون پر یا خود مل کر ${isolate(who)} کو دیں۔ ان کا پرانا پاس ورڈ اب کام نہیں کرتا؛ وہ اگلی بار سائن اِن پر ${until(shown.login.validUntil)} تک نیا پاس ورڈ چنیں گے۔ اسے کسی گروپ چیٹ میں نہ بھیجیں۔`)
        : t(`Shown only now. Give it to ${who} by phone or in person, with the portal address below. They choose their own password at their first sign-in, by ${factoryTime(shown.login.validUntil ?? 0)}. Do not send it in a group chat.`,
        `یہ صرف ابھی دکھایا جا رہا ہے۔ اسے نیچے دیے گئے پورٹل پتے کے ساتھ فون پر یا خود مل کر ${isolate(who)} کو دیں۔ وہ پہلی بار سائن اِن پر ${until(shown.login.validUntil)} تک اپنا پاس ورڈ چنیں گے۔ اسے کسی گروپ چیٹ میں نہ بھیجیں۔`)}</p>
      <p>{t('Portal address', 'پورٹل کا پتہ')}: <bdi dir="ltr">{portal}</bdi></p>
      <div className="pa-actions">
        <button type="button" className="button" onClick={() => void copy(shown.startingPassword)}>{copied ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}{copied ? t('Copied', 'کاپی ہو گیا') : t('Copy password', 'پاس ورڈ کاپی کریں')}</button>
        <button type="button" className="button primary" onClick={() => { setShown(null); setCopied(false); }}>{t('Done, I gave it', 'ہو گیا، میں نے دے دیا')}</button>
      </div>
    </div>
    : login === undefined ? !error && <p className="live-muted" role="status">{t('Checking the portal login…', 'پورٹل لاگ اِن دیکھا جا رہا ہے…')}</p>
    : open === 'give' ? <GiveForm kind={kind} record={record} member={member} login={login} onCancel={() => setOpen('')} onGiven={shownAs} />
    : open === 'reset' && login ? <ResetForm kind={kind} record={record} login={login} onCancel={() => setOpen('')} onReset={shownAs} />
    : <>
      <p className="pa-state">{login === null ? t(`No portal login yet. Give one so ${record.name} can sign in to the ${kind} portal without registering again.`, `ابھی کوئی پورٹل لاگ اِن نہیں۔ لاگ اِن دیں تاکہ ${isolate(record.name)} دوبارہ رجسٹر کیے بغیر ${kind === 'buyer' ? 'خریدار' : 'سپلائر'} پورٹل پر سائن اِن کر سکے۔`)
        : !login.starting ? t(`Signs in as ${login.email} with the company’s own password.`, `${isolate(login.email)} سے کمپنی کے اپنے پاس ورڈ کے ساتھ سائن اِن کرتا ہے۔`)
        : login.expired ? t(`Login for ${login.email}. The starting password expired on ${factoryTime(login.validUntil ?? 0)} before it was used. Give a new one.`, `${isolate(login.email)} کا لاگ اِن۔ ابتدائی پاس ورڈ استعمال ہونے سے پہلے ${until(login.validUntil)} کو ختم ہو گیا۔ نیا دیں۔`)
        : t(`Login for ${login.email}. Waiting for the first sign-in; the starting password works until ${factoryTime(login.validUntil ?? 0)}.`, `${isolate(login.email)} کا لاگ اِن۔ پہلے سائن اِن کا انتظار ہے؛ ابتدائی پاس ورڈ ${until(login.validUntil)} تک کام کرے گا۔`)}</p>
      {(login === null || login.starting) && <button type="button" className="button" onClick={() => setOpen('give')}>
        {login === null ? <KeyRound size={18} aria-hidden="true" /> : <RefreshCw size={18} aria-hidden="true" />}{login === null ? t('Give portal access', 'پورٹل تک رسائی دیں') : t('New starting password', 'نیا ابتدائی پاس ورڈ')}</button>}
      {login !== null && !login.starting && member.role === 'admin' && <div className="pa-reset">
        <p>{t('Company forgot its password? Reset it. Its current password stops working at once and it is signed out of the portal everywhere. You give it a new starting password, and it chooses its own again at the next sign-in.',
          'کمپنی اپنا پاس ورڈ بھول گئی؟ اسے ری سیٹ کریں۔ اس کا موجودہ پاس ورڈ فوراً کام کرنا بند کر دے گا اور وہ ہر جگہ پورٹل سے سائن آؤٹ ہو جائے گی۔ آپ اسے نیا ابتدائی پاس ورڈ دیں گے، اور وہ اگلی بار سائن اِن پر دوبارہ اپنا پاس ورڈ چنے گی۔')}</p>
        <button type="button" className="button" onClick={() => setOpen('reset')}><RotateCcw size={18} aria-hidden="true" />{t('Reset password', 'پاس ورڈ ری سیٹ کریں')}</button>
      </div>}
    </>}
  </section>;
}

function GiveForm({ kind, record, member, login, onCancel, onGiven }: { kind: Kind; record: PortalRecord; member: Member; login: Login; onCancel: () => void; onGiven: (given: Given) => void }) {
  const { t } = useLanguage();
  // Only the email, the reason and the request id are kept across an idle lock; the starting password never is.
  const kept = `portal-access.${kind}:${record.id}`;
  const [requestId] = useKeptRequestId(`${kept}/requestId`), [email, setEmail] = useKeptDraft(`${kept}/email`, login?.email ?? record.email ?? ''), [intervention, setIntervention] = useKeptDraft(`${kept}/intervention`, '');
  const renewing = login !== null;
  return <AsyncForm title={renewing ? t('New starting password', 'نیا ابتدائی پاس ورڈ') : t('Give portal access', 'پورٹل تک رسائی دیں')} detail={record.name} kept={kept} onCancel={onCancel}
    submit={renewing ? t('Make a new starting password', 'نیا ابتدائی پاس ورڈ بنائیں') : t('Make the login', 'لاگ اِن بنائیں')}
    note={renewing ? t('The old starting password stops working. The app makes a new one and shows it once. Your PIN is asked next.', 'پرانا ابتدائی پاس ورڈ کام کرنا بند کر دے گا۔ ایپ نیا بنا کر ایک بار دکھائے گی۔ اس کے بعد آپ کا پن پوچھا جائے گا۔')
      : t('The app makes a starting password and shows it once. The company chooses its own at the first sign-in. Your PIN is asked next.', 'ایپ ایک ابتدائی پاس ورڈ بنا کر ایک بار دکھائے گی۔ کمپنی پہلی بار سائن اِن پر اپنا پاس ورڈ چنے گی۔ اس کے بعد آپ کا پن پوچھا جائے گا۔')}
    onSubmit={async () => {
      const given = await api<Given>(`/erp/portal-access/${kind}s`, { id: requestId, [kind === 'buyer' ? 'buyerId' : 'supplierId']: record.id, email: renewing ? login.email : email, ...(intervention ? { interventionReason: intervention } : {}) });
      onGiven(given);
    }}>
    {renewing ? <p>{t('Email', 'ای میل')}: <bdi dir="ltr">{login.email}</bdi></p>
      : <Field>{t('Sign-in email', 'سائن اِن ای میل')}<input type="email" dir="ltr" autoComplete="off" value={email} onChange={event => setEmail(event.target.value)} required maxLength={254} /></Field>}
    <InterventionField member={member} owners={[OWNER[kind]]} value={intervention} onChange={setIntervention} />
  </AsyncForm>;
}

/** An admin resets a login the company chose its own password for (server/portal-access.mjs resetLogin, SECURITY.md
 * 3.2c). Only the reason and the request id are kept across an idle lock; the starting password never is. */
function ResetForm({ kind, record, login, onCancel, onReset }: { kind: Kind; record: PortalRecord; login: NonNullable<Login>; onCancel: () => void; onReset: (given: Given) => void }) {
  const { t } = useLanguage();
  const kept = `portal-reset.${kind}:${record.id}`;
  const [requestId] = useKeptRequestId(`${kept}/requestId`), [reason, setReason] = useKeptDraft(`${kept}/reason`, '');
  return <AsyncForm title={t('Reset portal password', 'پورٹل پاس ورڈ ری سیٹ کریں')} detail={record.name} kept={kept} onCancel={onCancel}
    submit={t('Reset and make a starting password', 'ری سیٹ کریں اور ابتدائی پاس ورڈ بنائیں')}
    note={t('The company’s current password stops working now and every portal session ends. The app makes a starting password and shows it once. Your PIN is asked next.',
      'کمپنی کا موجودہ پاس ورڈ ابھی کام کرنا بند کر دے گا اور پورٹل کے تمام سیشن ختم ہو جائیں گے۔ ایپ ایک ابتدائی پاس ورڈ بنا کر ایک بار دکھائے گی۔ اس کے بعد آپ کا پن پوچھا جائے گا۔')}
    onSubmit={async () => {
      onReset(await api<Given>(`/erp/portal-access/${kind}s/reset`, { id: requestId, [kind === 'buyer' ? 'buyerId' : 'supplierId']: record.id, interventionReason: reason }));
    }}>
    <p>{t('Email', 'ای میل')}: <bdi dir="ltr">{login.email}</bdi></p>
    <ReasonField label={t('Why you are resetting it', 'آپ اسے کیوں ری سیٹ کر رہے ہیں')} value={reason} onChange={setReason} />
  </AsyncForm>;
}
