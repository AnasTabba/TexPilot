/** Plain words for the admin's Security view (SECURITY.md 3.12), in English and Urdu. Pure: no React, unit tested in
 * tests/security-text.test.ts. In Urdu every name and number is isolated (shared/bidi.ts), so "Tariq" or "5" keeps its
 * place inside the right-to-left sentence. Display only: the server's events are never changed here. */
import { REQUEST_KIND, auditSentence } from './audit-text.ts';
import { isolate } from './shared/bidi.ts';
import { factoryDateTime } from './shared/clock.ts';

export type SecurityLanguage = 'en' | 'ur';
export type SecurityKind = 'all' | 'sign-in' | 'locks' | 'approvals' | 'pins';
export type PinWhere = 'sign-in' | 'decision' | 'pin-change' | 'qc-check';
export type DeviceKind = 'phone' | 'tablet' | 'computer';
export type BrowserFamily = 'chrome' | 'safari' | 'firefox' | 'edge' | 'samsung' | 'opera' | 'other';
/** One event as GET /api/erp/admin/security returns it. */
export interface SecurityEvent {
  id: string; action: string; at: number;
  actorName: string | null; actorRole: string | null; system: boolean;
  personId: string | null; personName: string | null; lockedNow: boolean; lockedUntilReset: boolean;
  where: PinWhere | null; attempts: number | null; minutes: number | null; untilReset: boolean;
  fromRole?: string | null; toRole?: string | null; fromName?: string | null; toName?: string | null; limit?: string | null; requestType?: string | null;
  reason: string | null; interventionReason: string | null;
  /** The coarse device of a sign-in or a wrong PIN at sign-in or PIN change; null when the request named none. */
  device?: DeviceKind | null; browser?: BrowserFamily | null;
  /** A sign-in with a PIN that must still be replaced. */
  mustChangePin?: boolean;
  /** Why a PIN was changed: replacing one an admin gave, replacing a weak one, or by choice (null on older rows). */
  pinWhy?: 'given' | 'weak' | 'own' | null;
  /** Other devices signed out: how many and why. */
  devices?: number | null; cause?: 'pin-change' | 'pin-reset' | 'removed' | 'deactivated' | null;
  /** A refused attempt to decide one's own work: on what, and whether they raised it or worked on it. */
  workKind?: 'approval' | 'inspection' | 'claim' | 'sample' | null; workWhy?: 'raised' | 'worked' | null;
  /** How a timed lock ended, worked out by the server at read time: 'time' (ran out), 'admin' (new PIN), or not yet. */
  lockEnded?: 'time' | 'admin' | null; lockEndedAt?: number | null;
}
export interface LockedPerson { id: string; name: string; untilReset: boolean; minutesLeft: number | null }
export interface SecuritySummary {
  dayStart: number; failedSignIns: number; wrongDecisionPins: number; wrongCurrentPins: number;
  locks: number; pinResets: number; pinChanges: number; signIns: number; ownWorkRefused: number; lockedNow: LockedPerson[];
}
export interface SecurityPage { events: SecurityEvent[]; next: string | null; summary: SecuritySummary }
export type SecurityTone = 'bad' | 'warn' | 'neutral';

const pick = (language: SecurityLanguage, en: string, ur: string) => (language === 'ur' ? ur : en);
/** A name or number inside an Urdu sentence keeps its own order; English is left as it is. */
const own = (language: SecurityLanguage, value: string | number) => (language === 'ur' ? isolate(String(value)) : String(value));

/** The filters, in the order the screen shows them. */
export const SECURITY_FILTERS: [SecurityKind, string, string][] = [
  ['all', 'All', 'سب'], ['sign-in', 'Sign-in', 'سائن اِن'], ['locks', 'Locks', 'لاک'], ['approvals', 'Approvals', 'منظوریاں'], ['pins', 'PIN changes', 'پن کی تبدیلی'],
];
export const securityKind = (value: string): SecurityKind => (SECURITY_FILTERS.some(([kind]) => kind === value) ? value as SecurityKind : 'all');

const ROLE: Record<string, [string, string]> = {
  admin: ['Admin', 'ایڈمن'], purchase_manager: ['Purchase Manager', 'خریداری مینیجر'], quality_inspector: ['Quality Inspector', 'کوالٹی انسپکٹر'],
  supervisor: ['Supervisor', 'سپروائزر'], sales_manager: ['Sales Manager', 'سیلز مینیجر'], dispatch: ['Dispatch', 'ڈسپیچ'],
};
const LIMIT: Record<string, [string, string]> = {
  purchase: ['purchase', 'خریداری'], inventory_adjustment: ['stock adjustment', 'اسٹاک کی تبدیلی'], claim: ['claim', 'دعوے'], dispatch_stock_issue: ['dispatch stock issue', 'ڈسپیچ اسٹاک مسئلے'],
};
const WHERE_TITLE: Record<PinWhere, [string, string]> = {
  'sign-in': ['Wrong PIN at sign-in', 'سائن اِن پر غلط پن'],
  decision: ['Wrong PIN on a decision', 'فیصلے پر غلط پن'],
  'pin-change': ['Wrong current PIN', 'غلط موجودہ پن'],
  'qc-check': ['Wrong PIN at a QC check', 'QC جانچ پر غلط پن'],
};
const WHERE_PLACE: Record<PinWhere, [string, string]> = {
  'sign-in': ['at sign-in', 'سائن اِن پر'],
  decision: ['to confirm a decision', 'فیصلے کی تصدیق کے لیے'],
  'pin-change': ['as the current PIN while changing the PIN', 'پن بدلتے وقت موجودہ پن کے طور پر'],
  'qc-check': ['at a QC PIN check', 'QC پن جانچ پر'],
};
const TITLES: Record<string, [string, string]> = {
  'user.signed_in': ['Signed in', 'سائن اِن کیا'],
  'user.signed_out_elsewhere': ['Signed out on other devices', 'دوسرے فون اور کمپیوٹر سے سائن آؤٹ'],
  'approval.own_work_refused': ['Tried to decide own work', 'اپنا ہی کام طے کرنے کی کوشش'],
  'user.locked': ['Account locked', 'اکاؤنٹ مقفل ہو گیا'],
  'user.pin_reset': ['New PIN set by an admin', 'ایڈمن نے نیا پن مقرر کیا'],
  'user.pin_changed': ['PIN changed', 'پن بدل دیا گیا'],
  'user.created': ['Person added', 'نیا فرد شامل ہوا'],
  'user.removed': ['Person removed', 'فرد ہٹا دیا گیا'],
  'user.restored': ['Person restored', 'فرد بحال ہوا'],
  'user.deactivated': ['Person deactivated', 'فرد غیر فعال ہوا'],
  'user.reactivated': ['Person reactivated', 'فرد دوبارہ فعال ہوا'],
  'user.role_changed': ['Role changed', 'کردار بدل دیا گیا'],
  'user.renamed': ['Name changed', 'نام بدل دیا گیا'],
  'user_threshold.changed': ['Personal approval limit changed', 'ذاتی منظوری کی حد بدلی گئی'],
  'threshold.changed': ['Factory approval limit changed', 'فیکٹری کی منظوری کی حد بدلی گئی'],
  'tracking.settings_changed': ['Shipment tracking settings changed', 'کھیپ کی ٹریکنگ کی ترتیبات بدلی گئیں'],
  'approval.rejected': ['Request refused by a checker', 'جانچنے والے نے درخواست مسترد کی'],
  'approval.undone': ['Approved request undone', 'منظور شدہ درخواست واپس لی گئی'],
};
const SECURITY_ACTIONS = new Set(['user.pin_failed', ...Object.keys(TITLES)]);
const DEVICE: Record<DeviceKind, [string, string]> = { phone: ['a phone', 'فون'], tablet: ['a tablet', 'ٹیبلٹ'], computer: ['a computer', 'کمپیوٹر'] };
const BROWSER: Record<BrowserFamily, string> = { chrome: 'Chrome', safari: 'Safari', firefox: 'Firefox', edge: 'Edge', samsung: 'Samsung Internet', opera: 'Opera', other: '' };
/** "a phone (Chrome)" / "فون (Chrome)", or null when the server kept no device. Browser names stay in Latin letters. */
export function deviceWords(event: SecurityEvent, language: SecurityLanguage): string | null {
  if (!event.device || !DEVICE[event.device]) return null;
  const browser = event.browser ? BROWSER[event.browser] : '';
  const kind = pick(language, ...DEVICE[event.device]);
  return browser ? `${kind} (${own(language, browser)})` : kind;
}
const CAUSE: Record<string, [string, string]> = {
  'pin-change': ['because they changed their PIN', 'کیونکہ انہوں نے اپنا پن بدلا'],
  'pin-reset': ['because an admin set a new PIN', 'کیونکہ ایڈمن نے نیا پن مقرر کیا'],
  removed: ['because they were removed from the team', 'کیونکہ انہیں ٹیم سے ہٹایا گیا'],
  deactivated: ['because they were deactivated', 'کیونکہ انہیں غیر فعال کیا گیا'],
};
const at = (value: number, language: SecurityLanguage) => factoryDateTime(value, language);

/** True when the event is only listed because an admin stepped into another role's work. */
export const isIntervention = (event: SecurityEvent) => !SECURITY_ACTIONS.has(event.action) && !!event.interventionReason;

/** Who did it, or "System" for wrong PINs and locks (nobody knows who typed the PIN). */
export function securityActor(event: SecurityEvent, language: SecurityLanguage): string {
  if (event.actorName) return event.actorName;
  return event.system ? pick(language, 'System', 'سسٹم') : pick(language, 'Unknown person', 'نامعلوم فرد');
}
const personOf = (event: SecurityEvent, language: SecurityLanguage) => event.personName || pick(language, 'a team member', 'ٹیم کے ایک رکن');

/** The short row title. */
export function securityTitle(event: SecurityEvent, language: SecurityLanguage): string {
  if (event.action === 'user.pin_failed') return pick(language, ...WHERE_TITLE[event.where ?? 'sign-in']);
  if (event.action === 'user.locked' && event.untilReset) return pick(language, 'Account locked until reset', 'اکاؤنٹ ری سیٹ تک مقفل');
  if (event.action === 'user.pin_changed' && event.pinWhy === 'given') return pick(language, 'PIN set by an admin replaced', 'ایڈمن کا مقرر کردہ پن بدلا گیا');
  if (event.action === 'user.pin_changed' && event.pinWhy === 'weak') return pick(language, 'Weak PIN replaced', 'کمزور پن بدلا گیا');
  if (event.action === 'user.pin_changed' && event.pinWhy === 'own') return pick(language, 'PIN changed by choice', 'پن اپنی مرضی سے بدلا گیا');
  const title = TITLES[event.action];
  if (title) return pick(language, ...title);
  return pick(language, 'Admin stepped in for another role', 'ایڈمن نے دوسرے کردار کا کام کیا');
}

/** Red for locks and wrong PINs on decisions, amber for other wrong PINs and access changes, grey for the rest. */
export function securityTone(event: SecurityEvent): SecurityTone {
  if (event.action === 'user.locked') return 'bad';
  if (event.action === 'approval.own_work_refused') return 'warn';
  if (event.action === 'user.pin_failed') return event.where === 'decision' || event.where === 'qc-check' ? 'bad' : 'warn';
  if (event.action === 'user.role_changed' && event.toRole === 'admin') return 'warn';
  if (['user.pin_reset', 'user.removed', 'user.deactivated', 'tracking.settings_changed', 'approval.undone'].includes(event.action) || isIntervention(event)) return 'warn';
  return 'neutral';
}

function lockSentence(event: SecurityEvent, language: SecurityLanguage, name: string, count: (value: number | null) => string) {
  return event.untilReset
    ? pick(language, `${name}’s account locked after ${count(event.attempts)} wrong PINs. It stays locked until an admin sets a new PIN.`,
      `${count(event.attempts)} غلط پن کے بعد ${name} کا اکاؤنٹ مقفل ہو گیا۔ یہ اس وقت تک مقفل رہے گا جب تک ایڈمن نیا پن مقرر نہ کرے۔`)
    : pick(language, `${name}’s account locked for ${count(event.minutes)} minutes after ${count(event.attempts)} wrong PINs.`,
      `${count(event.attempts)} غلط پن کے بعد ${name} کا اکاؤنٹ ${count(event.minutes)} منٹ کے لیے مقفل ہو گیا۔`);
}
/** How the lock ended, as the server worked it out when the page loaded (a timed lock running out is not written). */
export function lockEndSentence(event: SecurityEvent, language: SecurityLanguage): string {
  if (event.action !== 'user.locked' || !event.lockEnded || !event.lockEndedAt) return '';
  return event.lockEnded === 'time'
    ? pick(language, ` The lock ran out by itself at ${at(event.lockEndedAt, language)}.`, ` لاک ${at(event.lockEndedAt, language)} پر خود ختم ہو گیا۔`)
    : pick(language, ` It ended at ${at(event.lockEndedAt, language)}, when an admin set a new PIN.`, ` یہ ${at(event.lockEndedAt, language)} پر ختم ہوا جب ایڈمن نے نیا پن مقرر کیا۔`);
}

/** The whole event as one or two plain sentences: what happened, to whom, by whom. */
export function securitySentence(event: SecurityEvent, language: SecurityLanguage): string {
  const actor = own(language, securityActor(event, language)), name = own(language, personOf(event, language));
  const count = (value: number | null) => own(language, value ?? 0);
  switch (event.action) {
    case 'user.pin_failed': {
      const [en, ur] = WHERE_PLACE[event.where ?? 'sign-in'];
      const device = deviceWords(event, language);
      return pick(language,
        `Someone typed a wrong PIN for ${name} ${en}. Wrong PINs since the last correct one: ${count(event.attempts)}.${device ? ` It was typed on ${device}.` : ''}`,
        `کسی نے ${name} کے لیے ${ur} غلط پن درج کیا۔ آخری درست پن کے بعد غلط پن: ${count(event.attempts)}۔${device ? ` یہ ${device} پر درج کیا گیا۔` : ''}`);
    }
    case 'user.signed_in': {
      const device = deviceWords(event, language);
      const where = device ? pick(language, ` on ${device}`, ` ${device} پر`) : '';
      return pick(language, `${name} signed in${where}.`, `${name} نے${where} سائن اِن کیا۔`)
        + (event.mustChangePin ? pick(language, ` The PIN was given by an admin or is too easy to guess, so ${name} must choose their own before using the app.`,
          ` پن ایڈمن کا دیا ہوا تھا یا آسانی سے اندازہ لگنے والا، اس لیے ${name} کو ایپ استعمال کرنے سے پہلے اپنا پن چننا ہوگا۔`) : '');
    }
    case 'user.signed_out_elsewhere': {
      const n = event.devices ?? 0, other = event.cause === 'pin-change';
      const devices = pick(language,
        n === 1 ? `${other ? 'one other phone or computer' : 'one phone or computer'}` : `${n} ${other ? 'other ' : ''}phones or computers`,
        `${count(n)} ${other ? 'دوسرے ' : ''}فون یا کمپیوٹر`);
      const cause = event.cause && CAUSE[event.cause] ? pick(language, ...CAUSE[event.cause]) : '';
      return pick(language, `${name} was signed out on ${devices}${cause ? ` ${cause}` : ''}.`, `${name} ${devices} سے سائن آؤٹ ہو گئے${cause ? `، ${cause}` : ''}۔`);
    }
    case 'approval.own_work_refused': {
      const kind = event.requestType && REQUEST_KIND[event.requestType] ? pick(language, ...REQUEST_KIND[event.requestType]) : '';
      const what: Record<string, [string, string]> = {
        approval: event.workWhy === 'raised'
          ? [`approve a ${kind ? `${kind} ` : ''}request they raised themselves`, `اپنی ہی بھیجی ہوئی ${kind ? `${kind} کی ` : ''}درخواست منظور کرنے`]
          : [`approve a ${kind ? `${kind} ` : ''}request about work they did themselves`, `اپنے ہی کام سے متعلق ${kind ? `${kind} کی ` : ''}درخواست منظور کرنے`],
        inspection: ['decide an inspection they worked on', 'اپنی ہی کی ہوئی جانچ کا فیصلہ کرنے'],
        claim: ['settle a claim they raised themselves', 'اپنا ہی اٹھایا ہوا دعویٰ طے کرنے'],
        sample: ['review a QC sample they worked on', 'اپنے ہی QC نمونے کا جائزہ لینے'],
      };
      const [en, ur] = what[event.workKind ?? 'approval'] ?? what.approval;
      return pick(language, `${name} tried to ${en}. The app refused: another person must decide it. Nothing changed.`,
        `${name} نے ${ur} کی کوشش کی۔ ایپ نے منع کر دیا: اس کا فیصلہ کوئی دوسرا شخص کرے گا۔ کچھ نہیں بدلا۔`);
    }
    case 'user.locked':
      return lockSentence(event, language, name, count) + lockEndSentence(event, language);
    case 'user.pin_changed':
      if (event.pinWhy === 'given') return pick(language, `${actor} replaced the PIN an admin had given them (a starting PIN or a new one), as the app requires. Their other phones and computers were signed out.`,
        `${actor} نے ایڈمن کا دیا ہوا پن (ابتدائی یا نیا) بدل کر اپنا پن چنا، جیسا کہ ایپ میں لازمی ہے۔ ان کے دوسرے فون اور کمپیوٹر سائن آؤٹ ہو گئے۔`);
      if (event.pinWhy === 'weak') return pick(language, `${actor} replaced a PIN that was too easy to guess, as the app requires. Their other phones and computers were signed out.`,
        `${actor} نے آسانی سے اندازہ لگنے والا پن بدلا، جیسا کہ ایپ میں لازمی ہے۔ ان کے دوسرے فون اور کمپیوٹر سائن آؤٹ ہو گئے۔`);
      if (event.pinWhy === 'own') return pick(language, `${actor} chose to change their PIN; nothing required it. Their other phones and computers were signed out.`,
        `${actor} نے اپنی مرضی سے پن بدلا؛ یہ لازمی نہیں تھا۔ ان کے دوسرے فون اور کمپیوٹر سائن آؤٹ ہو گئے۔`);
      return pick(language, `${actor} chose a new PIN. Their other phones and computers were signed out.`,
        `${actor} نے اپنا نیا پن چنا۔ ان کے دوسرے فون اور کمپیوٹر سائن آؤٹ ہو گئے۔`);
    case 'user.pin_reset':
      return pick(language, `${actor} set a new PIN for ${name}. This unlocks the account and signs ${name} out on every device. ${name} must choose their own PIN at the next sign-in.`,
        `${actor} نے ${name} کا نیا پن مقرر کیا۔ اس سے اکاؤنٹ کھل جاتا ہے اور ${name} ہر فون اور کمپیوٹر سے سائن آؤٹ ہو جاتے ہیں۔ اگلے سائن اِن پر ${name} کو اپنا پن چننا ہوگا۔`);
    case 'user.created':
      return pick(language, `${actor} added ${name} to the team with a starting PIN. ${name} must choose their own PIN at the first sign-in.`,
        `${actor} نے ${name} کو ابتدائی پن کے ساتھ ٹیم میں شامل کیا۔ پہلے سائن اِن پر ${name} کو اپنا پن چننا ہوگا۔`);
    case 'user.removed':
      return pick(language, `${actor} removed ${name} from the team. ${name} was signed out on every device.`, `${actor} نے ${name} کو ٹیم سے ہٹا دیا۔ ${name} ہر فون اور کمپیوٹر سے سائن آؤٹ ہو گئے۔`);
    case 'user.restored':
      return pick(language, `${actor} restored ${name} to the team, with no PIN until an admin sets one.`, `${actor} نے ${name} کو ٹیم میں بحال کیا، بغیر پن کے، جب تک ایڈمن پن مقرر نہ کرے۔`);
    case 'user.deactivated':
      return pick(language, `${actor} deactivated ${name}. ${name} was signed out and cannot sign in.`, `${actor} نے ${name} کو غیر فعال کیا۔ ${name} سائن آؤٹ ہو گئے اور سائن اِن نہیں کر سکتے۔`);
    case 'user.reactivated':
      return pick(language, `${actor} reactivated ${name}. ${name} can sign in again.`, `${actor} نے ${name} کو دوبارہ فعال کیا۔ ${name} پھر سائن اِن کر سکتے ہیں۔`);
    case 'user.role_changed': {
      const role = (value?: string | null) => own(language, value && ROLE[value] ? pick(language, ...ROLE[value]) : pick(language, 'none', 'کوئی نہیں'));
      return pick(language, `${actor} changed ${name}’s role from ${role(event.fromRole)} to ${role(event.toRole)}.`, `${actor} نے ${name} کا کردار ${role(event.fromRole)} سے ${role(event.toRole)} کر دیا۔`);
    }
    case 'user.renamed':
      return pick(language, `${actor} renamed ${own(language, event.fromName || '?')} to ${own(language, event.toName || '?')}.`, `${actor} نے ${own(language, event.fromName || '?')} کا نام بدل کر ${own(language, event.toName || '?')} رکھا۔`);
    case 'user_threshold.changed':
    case 'threshold.changed': {
      const limit = event.limit && LIMIT[event.limit] ? pick(language, ...LIMIT[event.limit]) : pick(language, 'an', 'ایک');
      return event.action === 'threshold.changed'
        ? pick(language, `${actor} changed the factory’s ${limit} approval limit.`, `${actor} نے فیکٹری کی ${limit} کی منظوری کی حد بدلی۔`)
        : pick(language, `${actor} changed ${name}’s own ${limit} approval limit.`, `${actor} نے ${name} کی اپنی ${limit} کی منظوری کی حد بدلی۔`);
    }
    case 'tracking.settings_changed':
      return pick(language, `${actor} changed the shipment tracking settings.`, `${actor} نے کھیپ کی ٹریکنگ کی ترتیبات بدلیں۔`);
    case 'approval.rejected':
    case 'approval.undone':
      // The audit log's own sentence, with the kind of request read from the event (never a record id).
      return `${auditSentence({ id: event.id, action: event.action, created_at: event.at, actor_name: event.actorName, actor_role: event.actorRole, detail_json: JSON.stringify({ type: event.requestType ?? '' }) }, language)}${pick(language, '.', '۔')}`;
    default: {
      // An intervention on some other record: the audit log's own sentence for the action, without its detail.
      const sentence = auditSentence({ id: event.id, action: event.action, created_at: event.at, actor_name: event.actorName, actor_role: event.actorRole }, language);
      return pick(language, `${sentence}, doing another role’s work.`, `${sentence}، دوسرے کردار کا کام کرتے ہوئے۔`);
    }
  }
}

/** What an admin can do if the event looks wrong. Only steps the app already has: a new PIN in Team, the person in
 * Team, asking the person. */
export function securityAdvice(event: SecurityEvent, language: SecurityLanguage): string {
  const name = own(language, personOf(event, language)), actor = own(language, securityActor(event, language));
  switch (event.action) {
    case 'user.pin_failed':
      if (event.where === 'decision' || event.where === 'qc-check') return pick(language,
        `A wrong PIN on a decision can mean someone used a phone that ${name} left signed in. Nothing was decided. Ask ${name}. If it was not them, set a new PIN for ${name} in Team: that signs out every device.`,
        `فیصلے پر غلط پن کا مطلب ہو سکتا ہے کہ کسی نے وہ فون استعمال کیا جو ${name} نے سائن اِن چھوڑا تھا۔ کوئی فیصلہ نہیں ہوا۔ ${name} سے پوچھیں۔ اگر وہ نہیں تھے تو ٹیم میں ${name} کا نیا پن مقرر کریں: اس سے ہر فون اور کمپیوٹر سائن آؤٹ ہو جاتا ہے۔`);
      if (event.where === 'pin-change') return pick(language,
        `Someone signed in as ${name} tried to change the PIN without knowing it. If it was not ${name}, set a new PIN for them in Team.`,
        `${name} کے نام سے سائن اِن کسی شخص نے پن جانے بغیر اسے بدلنے کی کوشش کی۔ اگر یہ ${name} نہیں تھے تو ٹیم میں ان کا نیا پن مقرر کریں۔`);
      return pick(language,
        `One or two wrong PINs are usually a slip. Every 5 wrong PINs lock the account, for longer each time (5 minutes, then 10, up to an hour), and 50 lock it until an admin sets a new PIN. If ${name} says it was not them, set a new PIN for ${name} in Team, or ask them to change it in My profile.`,
        `ایک دو غلط پن عموماً غلطی ہوتے ہیں۔ ہر ${own(language, 5)} غلط پن پر اکاؤنٹ مقفل ہو جاتا ہے، ہر بار پہلے سے زیادہ دیر کے لیے (${own(language, 5)} منٹ، پھر ${own(language, 10)}، زیادہ سے زیادہ ایک گھنٹہ)، اور ${own(language, 50)} غلط پن پر ایڈمن کے نیا پن مقرر کرنے تک۔ اگر ${name} کہیں کہ یہ وہ نہیں تھے تو ٹیم میں ${name} کا نیا پن مقرر کریں، یا انہیں میری پروفائل میں پن بدلنے کو کہیں۔`);
    case 'user.locked':
      return event.lockedNow
        ? pick(language, `If ${name} locked themselves out, set a new PIN for them in Team and tell them in person. If it was not ${name}, someone may be guessing: set a new PIN and ask who used the phone.`,
          `اگر ${name} نے خود اکاؤنٹ مقفل کیا تو ٹیم میں ان کا نیا پن مقرر کریں اور خود جا کر بتائیں۔ اگر یہ ${name} نہیں تھے تو شاید کوئی پن کا اندازہ لگا رہا ہے: نیا پن مقرر کریں اور پوچھیں کہ فون کس نے استعمال کیا۔`)
        : pick(language, `${name} is not locked now: the lock ran out or an admin set a new PIN. If the wrong PINs were not ${name}’s, set a new PIN for them in Team.`,
          `${name} اب مقفل نہیں: لاک کا وقت ختم ہو گیا یا ایڈمن نے نیا پن مقرر کیا۔ اگر غلط پن ${name} کے نہیں تھے تو ٹیم میں ان کا نیا پن مقرر کریں۔`);
    case 'user.pin_reset':
      return pick(language, `If you did not expect this, ask ${actor} why. Tell ${name} the new PIN in person, never in a group chat.`,
        `اگر آپ کو اس کی توقع نہیں تھی تو ${actor} سے وجہ پوچھیں۔ ${name} کو نیا پن خود جا کر بتائیں، گروپ چیٹ میں کبھی نہیں۔`);
    case 'user.pin_changed':
      return pick(language, `If ${name} did not change it, set a new PIN for them in Team: that signs out every device.`,
        `اگر ${name} نے پن نہیں بدلا تو ٹیم میں ان کا نیا پن مقرر کریں: اس سے ہر فون اور کمپیوٹر سائن آؤٹ ہو جاتا ہے۔`);
    case 'user.removed': case 'user.deactivated':
      return pick(language, `If this was a mistake, open ${name} in Team to reactivate or restore them.`, `اگر یہ غلطی تھی تو ٹیم میں ${name} کو کھول کر دوبارہ فعال یا بحال کریں۔`);
    case 'user.role_changed':
      if (event.toRole === 'admin') return pick(language, `${name} can now do everything an admin can, including setting PINs. If you did not expect this, change the role back in Team and ask ${actor} why.`,
        `${name} اب ایڈمن کے سارے کام کر سکتے ہیں، پن مقرر کرنا بھی۔ اگر آپ کو اس کی توقع نہیں تھی تو ٹیم میں کردار واپس بدلیں اور ${actor} سے وجہ پوچھیں۔`);
      return pick(language, `If you did not expect this, check ${name} in Team and ask ${actor} why.`, `اگر آپ کو اس کی توقع نہیں تھی تو ٹیم میں ${name} کو دیکھیں اور ${actor} سے وجہ پوچھیں۔`);
    case 'user_threshold.changed': case 'threshold.changed':
      return pick(language, 'Approval limits decide which changes need a second person to approve. If you did not expect this, check the limits in Team.',
        'منظوری کی حدیں طے کرتی ہیں کہ کون سی تبدیلی کے لیے دوسرے شخص کی منظوری چاہیے۔ اگر آپ کو اس کی توقع نہیں تھی تو ٹیم میں حدیں دیکھیں۔');
    case 'tracking.settings_changed':
      return pick(language, 'The tracking service address receives the factory’s tracking key. If you did not expect this, check the address in the tracking settings.',
        'ٹریکنگ سروس کے پتے پر فیکٹری کی ٹریکنگ کی چابی جاتی ہے۔ اگر آپ کو اس کی توقع نہیں تھی تو ٹریکنگ کی ترتیبات میں پتہ دیکھیں۔');
    case 'approval.rejected':
      return pick(language, `A refusal is the checker doing their job: the request changed nothing. If the reason does not fit, ask ${actor}. The person who asked can send a corrected request.`,
        `مسترد کرنا جانچنے والے کا کام ہے: درخواست سے کچھ نہیں بدلا۔ اگر وجہ مناسب نہ لگے تو ${actor} سے پوچھیں۔ درخواست دینے والا درست درخواست دوبارہ بھیج سکتا ہے۔`);
    case 'approval.undone':
      return pick(language, `Undoing puts back what the approval changed. If you did not expect this, read the reason below and ask ${actor}. The record’s own history is in the Audit log.`,
        `واپس لینے سے منظوری کی تبدیلیاں پلٹ جاتی ہیں۔ اگر آپ کو اس کی توقع نہیں تھی تو نیچے لکھی وجہ پڑھیں اور ${actor} سے پوچھیں۔ ریکارڈ کی پوری تاریخ آڈٹ لاگ میں ہے۔`);
    case 'user.signed_in': {
      const device = deviceWords(event, language);
      return device ? pick(language, `If ${name} was not at work then, or does not use ${device}, someone else may know the PIN. Set a new PIN for ${name} in Team: that signs out every device. Sign-ins on the same kind of device within 10 minutes are shown once.`,
        `اگر ${name} اس وقت کام پر نہیں تھے، یا ${device} استعمال نہیں کرتے، تو شاید کسی اور کو پن معلوم ہے۔ ٹیم میں ${name} کا نیا پن مقرر کریں: اس سے ہر فون اور کمپیوٹر سائن آؤٹ ہو جاتا ہے۔ ${own(language, 10)} منٹ کے اندر ایک ہی قسم کے فون یا کمپیوٹر سے دوبارہ سائن اِن ایک بار دکھایا جاتا ہے۔`)
        : pick(language, `If ${name} was not at work then, someone else may know the PIN. Set a new PIN for ${name} in Team: that signs out every device.`,
          `اگر ${name} اس وقت کام پر نہیں تھے تو شاید کسی اور کو پن معلوم ہے۔ ٹیم میں ${name} کا نیا پن مقرر کریں: اس سے ہر فون اور کمپیوٹر سائن آؤٹ ہو جاتا ہے۔`);
    }
    case 'user.signed_out_elsewhere':
      return pick(language, `This is expected after a PIN change, a new PIN, a removal or a deactivation: a phone left signed in cannot be used any more. Nothing else to do unless the reason looks wrong.`,
        `پن کی تبدیلی، نئے پن، ہٹانے یا غیر فعال کرنے کے بعد ایسا ہی ہوتا ہے: سائن اِن چھوڑا ہوا فون اب استعمال نہیں ہو سکتا۔ جب تک وجہ غلط نہ لگے، کچھ اور کرنے کی ضرورت نہیں۔`);
    case 'approval.own_work_refused':
      return pick(language, `Nothing was decided: nobody, admins included, can decide their own work. Once is usually a slip. If ${name} keeps trying, talk to them and check that another person is available to decide. Tries on the same record within 10 minutes are shown once.`,
        `کوئی فیصلہ نہیں ہوا: کوئی بھی، ایڈمن بھی، اپنا کام خود طے نہیں کر سکتا۔ ایک بار عموماً غلطی ہوتی ہے۔ اگر ${name} بار بار کوشش کریں تو ان سے بات کریں اور دیکھیں کہ فیصلے کے لیے کوئی دوسرا شخص موجود ہے۔ ایک ہی ریکارڈ پر ${own(language, 10)} منٹ کے اندر کوششیں ایک بار دکھائی جاتی ہیں۔`);
    case 'user.created': case 'user.restored': case 'user.reactivated': case 'user.renamed':
      return pick(language, `If you did not expect this, check ${name} in Team and ask ${actor} why.`, `اگر آپ کو اس کی توقع نہیں تھی تو ٹیم میں ${name} کو دیکھیں اور ${actor} سے وجہ پوچھیں۔`);
    default:
      return pick(language, `An admin did another role’s work and gave the reason below. If the reason does not fit, ask ${actor}. Nobody, admins included, can approve their own work.`,
        `ایڈمن نے دوسرے کردار کا کام کیا اور نیچے لکھی وجہ دی۔ اگر وجہ مناسب نہ لگے تو ${actor} سے پوچھیں۔ کوئی بھی، ایڈمن بھی، اپنا کام خود منظور نہیں کر سکتا۔`);
  }
}

/** True when a new PIN in Team is the fix: the person is locked now. */
export const offersUnlock = (event: SecurityEvent) => !!event.personId && event.lockedNow;

/** Today's counts in one plain line: "Today: 3 wrong PINs at sign-in, 1 account locked." */
export function summaryLine(summary: SecuritySummary, language: SecurityLanguage): string {
  const n = (value: number) => own(language, value);
  const parts: string[] = [];
  const add = (value: number, one: string, many: string, ur: string, urOne = ur) => { if (value > 0) parts.push(pick(language, value === 1 ? one : many.replace('#', String(value)), (value === 1 ? urOne : ur).replace('#', n(value)))); };
  add(summary.ownWorkRefused ?? 0, '1 try to decide own work', '# tries to decide own work', 'اپنا کام طے کرنے کی # کوششیں', 'اپنا کام طے کرنے کی # کوشش');
  add(summary.failedSignIns, '1 wrong PIN at sign-in', '# wrong PINs at sign-in', 'سائن اِن پر # غلط پن');
  add(summary.wrongDecisionPins, '1 wrong PIN on a decision', '# wrong PINs on decisions', 'فیصلوں پر # غلط پن');
  add(summary.wrongCurrentPins, '1 wrong current PIN', '# wrong current PINs', '# غلط موجودہ پن');
  add(summary.locks, '1 account locked', '# accounts locked', '# اکاؤنٹ مقفل');
  add(summary.pinResets, '1 PIN set by an admin', '# PINs set by an admin', 'ایڈمن نے # پن مقرر کیے', 'ایڈمن نے # پن مقرر کیا');
  add(summary.pinChanges, '1 PIN changed', '# PINs changed', '# پن بدلے گئے', '# پن بدلا گیا');
  // Sign-ins come first and are ordinary: with nothing else, the line still says that nothing went wrong.
  const signIns = summary.signIns ?? 0;
  const lead = signIns > 0 ? pick(language, signIns === 1 ? '1 sign-in' : `${signIns} sign-ins`, `${n(signIns)} سائن اِن`) : '';
  if (!parts.length) return lead ? pick(language, `Today: ${lead}; no wrong PINs and no locks.`, `آج: ${lead}؛ کوئی غلط پن نہیں اور کوئی اکاؤنٹ مقفل نہیں ہوا۔`)
    : pick(language, 'Today: no wrong PINs and no locks.', 'آج: کوئی غلط پن نہیں اور کوئی اکاؤنٹ مقفل نہیں ہوا۔');
  const all = lead ? [lead, ...parts] : parts;
  return pick(language, `Today: ${all.join(', ')}.`, `آج: ${all.join('، ')}۔`);
}

/** "4 minutes left" or "until an admin sets a new PIN", for someone locked now. */
export function lockLeft(person: LockedPerson, language: SecurityLanguage): string {
  if (person.untilReset || person.minutesLeft === null) return pick(language, 'Locked until an admin sets a new PIN', 'ایڈمن کے نیا پن مقرر کرنے تک مقفل');
  return person.minutesLeft === 1 ? pick(language, 'Locked for about 1 more minute', `تقریباً ${own(language, 1)} منٹ مزید مقفل`)
    : pick(language, `Locked for about ${person.minutesLeft} more minutes`, `تقریباً ${own(language, person.minutesLeft)} منٹ مزید مقفل`);
}

/** What the server does not record, so the screen can say so instead of implying it watches everything. */
export const NOT_RECORDED: [string, string][] = [
  ['Ordinary sign-outs (pressing Sign out, or a sign-in running out by time)', 'عام سائن آؤٹ (سائن آؤٹ دبانا، یا سائن اِن کا وقت ختم ہونا)'],
  ['Sign-in attempts with a name that is not on the team (the per-address limit still counts them)', 'ایسے نام سے سائن اِن کی کوشش جو ٹیم میں نہیں (فی پتہ حد پھر بھی انہیں گنتی ہے)'],
  ['The network address or the exact phone a sign-in or a wrong PIN came from: only the kind of device and browser are kept', 'سائن اِن یا غلط پن کس نیٹ ورک پتے یا کس خاص فون سے آیا: صرف آلے کی قسم اور براؤزر رکھا جاتا ہے'],
  ['Which device a wrong PIN on a decision or a QC check came from (that phone’s sign-in shows it)', 'فیصلے یا QC جانچ پر غلط پن کس آلے سے آیا (اس فون کا سائن اِن یہ دکھاتا ہے)'],
  ['Each repeat: sign-ins on the same kind of device, and tries on the same record, within 10 minutes are shown once', `ہر دہرائی: ایک ہی قسم کے آلے سے سائن اِن، اور ایک ہی ریکارڈ پر کوششیں، ${isolate('10')} منٹ کے اندر ایک بار دکھائی جاتی ہیں`],
];
