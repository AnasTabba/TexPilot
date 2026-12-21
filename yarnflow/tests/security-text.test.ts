// Plain words for the admin's Security view (src/security-text.ts): every recorded kind gets a sentence and advice in
// both languages, names and numbers keep their place in Urdu, and the summary line counts only what happened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOT_RECORDED, SECURITY_FILTERS, deviceWords, lockEndSentence, lockLeft, offersUnlock, securityAdvice, securityKind, securitySentence, securityTitle, securityTone, summaryLine, type SecurityEvent, type SecuritySummary } from '../src/security-text.ts';

const FSI = '\u2068', PDI = '\u2069';
const event = (action: string, extra: Partial<SecurityEvent> = {}): SecurityEvent => ({
  id: 'e1', action, at: 0, actorName: 'Anas', actorRole: 'admin', system: false, personId: 'u2', personName: 'Tariq',
  lockedNow: false, lockedUntilReset: false, where: null, attempts: null, minutes: null, untilReset: false, reason: null, interventionReason: null, ...extra,
});
const wrongPin = (extra: Partial<SecurityEvent> = {}) => event('user.pin_failed', { actorName: null, actorRole: 'system', system: true, where: 'sign-in', attempts: 3, ...extra });
const ALL = ['user.pin_failed', 'user.locked', 'user.pin_reset', 'user.pin_changed', 'user.created', 'user.removed', 'user.restored', 'user.deactivated',
  'user.reactivated', 'user.role_changed', 'user.renamed', 'user_threshold.changed', 'threshold.changed', 'tracking.settings_changed', 'approval.rejected', 'approval.undone',
  'user.signed_in', 'user.signed_out_elsewhere', 'approval.own_work_refused'];

test('a wrong sign-in PIN reads as plain words, with the count, and the system as actor', () => {
  assert.equal(securityTitle(wrongPin(), 'en'), 'Wrong PIN at sign-in');
  assert.equal(securitySentence(wrongPin(), 'en'), 'Someone typed a wrong PIN for Tariq at sign-in. Wrong PINs since the last correct one: 3.');
  // Urdu: the Latin name and the digit are isolated, so they keep their place in the right-to-left line.
  assert.equal(securitySentence(wrongPin(), 'ur'), `کسی نے ${FSI}Tariq${PDI} کے لیے سائن اِن پر غلط پن درج کیا۔ آخری درست پن کے بعد غلط پن: ${FSI}3${PDI}۔`);
  assert.equal(securityTitle(wrongPin({ where: 'decision' }), 'en'), 'Wrong PIN on a decision');
  assert.equal(securityTone(wrongPin({ where: 'decision' })), 'bad');
  assert.equal(securityTone(wrongPin()), 'warn');
});

test('locks: timed and until reset, and the unlock link only while the person is still locked', () => {
  const timed = event('user.locked', { actorName: null, system: true, attempts: 5, minutes: 5, lockedNow: true });
  assert.equal(securitySentence(timed, 'en'), 'Tariq’s account locked for 5 minutes after 5 wrong PINs.');
  assert.equal(securityTone(timed), 'bad');
  assert.equal(offersUnlock(timed), true);
  assert.match(securityAdvice(timed, 'en'), /set a new PIN for them in Team/);
  const hard = event('user.locked', { actorName: null, system: true, attempts: 50, untilReset: true, lockedNow: true, lockedUntilReset: true });
  assert.equal(securityTitle(hard, 'en'), 'Account locked until reset');
  assert.match(securitySentence(hard, 'en'), /stays locked until an admin sets a new PIN/);
  const over = { ...timed, lockedNow: false };
  assert.equal(offersUnlock(over), false);
  assert.match(securityAdvice(over, 'en'), /is not locked now/);
  assert.equal(offersUnlock({ ...timed, personId: null }), false);
});

test('every recorded kind has its own title, a sentence and advice in both languages, with no code left in', () => {
  for (const action of ALL) for (const language of ['en', 'ur'] as const) {
    const e = event(action, { where: action === 'user.pin_failed' ? 'sign-in' : null, attempts: 2, minutes: 5, device: 'phone', browser: 'chrome', devices: 2, cause: 'pin-reset', workKind: 'approval', workWhy: 'raised', fromRole: 'supervisor', toRole: 'admin', fromName: 'Tariq', toName: 'Tariq Ali', limit: 'claim', requestType: 'claim' });
    for (const words of [securityTitle(e, language), securitySentence(e, language), securityAdvice(e, language)]) {
      assert.ok(words.length > 5, `${action} ${language}`);
      assert.doesNotMatch(words, /undefined|null|\{|_|user\.|approval\./, `${action} ${language}: ${words}`);
      if (language === 'ur') assert.match(words, /[\u0600-\u06ff]/, `${action} has Urdu words`);
    }
  }
  assert.equal(securitySentence(event('approval.rejected', { requestType: 'claim', personId: null }), 'en'), 'Anas rejected a claim request.');
  assert.equal(securitySentence(event('approval.undone', { requestType: 'mystery', personId: null }), 'en'), 'Anas undid an approved request.');
  assert.equal(securitySentence(event('user.role_changed', { fromRole: 'supervisor', toRole: 'admin' }), 'en'), 'Anas changed Tariq’s role from Supervisor to Admin.');
  assert.equal(securityTone(event('user.role_changed', { toRole: 'admin' })), 'warn');
  assert.match(securityAdvice(event('user.role_changed', { toRole: 'admin' }), 'en'), /everything an admin can/);
});

test('an admin stepping into another role is listed with the reason, in the audit log’s words', () => {
  const stepIn = event('qc_claim.decided', { personId: null, personName: null, interventionReason: 'Inspector off sick' });
  assert.equal(securityTitle(stepIn, 'en'), 'Admin stepped in for another role');
  assert.match(securitySentence(stepIn, 'en'), /doing another role’s work\.$/);
  assert.equal(securityTone(stepIn), 'warn');
  assert.match(securityAdvice(stepIn, 'en'), /Nobody, admins included, can approve their own work/);
});

test('the summary line counts only what happened today, in both languages', () => {
  const none: SecuritySummary = { dayStart: 0, failedSignIns: 0, wrongDecisionPins: 0, wrongCurrentPins: 0, locks: 0, pinResets: 0, pinChanges: 0, signIns: 0, ownWorkRefused: 0, lockedNow: [] };
  assert.equal(summaryLine(none, 'en'), 'Today: no wrong PINs and no locks.');
  assert.equal(summaryLine({ ...none, failedSignIns: 3, locks: 1 }, 'en'), 'Today: 3 wrong PINs at sign-in, 1 account locked.');
  assert.equal(summaryLine({ ...none, failedSignIns: 1, pinChanges: 2 }, 'en'), 'Today: 1 wrong PIN at sign-in, 2 PINs changed.');
  assert.equal(summaryLine({ ...none, failedSignIns: 3, locks: 1 }, 'ur'), `آج: سائن اِن پر ${FSI}3${PDI} غلط پن، ${FSI}1${PDI} اکاؤنٹ مقفل۔`);
  assert.equal(summaryLine({ ...none, pinResets: 1, pinChanges: 2 }, 'ur'), `آج: ایڈمن نے ${FSI}1${PDI} پن مقرر کیا، ${FSI}2${PDI} پن بدلے گئے۔`);
  // Sign-ins lead and are ordinary; a refused own-work decision is counted with the rest.
  assert.equal(summaryLine({ ...none, signIns: 14 }, 'en'), 'Today: 14 sign-ins; no wrong PINs and no locks.');
  assert.equal(summaryLine({ ...none, signIns: 1, failedSignIns: 2, ownWorkRefused: 1 }, 'en'), 'Today: 1 sign-in, 1 try to decide own work, 2 wrong PINs at sign-in.');
  assert.equal(summaryLine({ ...none, signIns: 14 }, 'ur'), `آج: ${FSI}14${PDI} سائن اِن؛ کوئی غلط پن نہیں اور کوئی اکاؤنٹ مقفل نہیں ہوا۔`);
  assert.equal(lockLeft({ id: 'u2', name: 'Tariq', untilReset: false, minutesLeft: 4 }, 'en'), 'Locked for about 4 more minutes');
  assert.equal(lockLeft({ id: 'u2', name: 'Tariq', untilReset: true, minutesLeft: null }, 'en'), 'Locked until an admin sets a new PIN');
});

test('filters match the server’s, and an unknown filter falls back to All', () => {
  assert.deepEqual(SECURITY_FILTERS.map(([kind]) => kind), ['all', 'sign-in', 'locks', 'approvals', 'pins']);
  assert.equal(securityKind('pins'), 'pins');
  assert.equal(securityKind('everything'), 'all');
  assert.ok(NOT_RECORDED.length >= 4 && NOT_RECORDED.every(([en, ur]) => en && /[\u0600-\u06ff]/.test(ur)));
});

test('the newly recorded events: sign-in with its device, other devices signed out, forced or chosen PIN, own work refused', () => {
  const self = { actorName: 'Tariq', actorRole: null, system: false };
  const signIn = event('user.signed_in', { ...self, device: 'phone', browser: 'chrome' });
  assert.equal(securityTitle(signIn, 'en'), 'Signed in');
  assert.equal(securitySentence(signIn, 'en'), 'Tariq signed in on a phone (Chrome).');
  assert.equal(securitySentence(signIn, 'ur'), `${FSI}Tariq${PDI} نے فون (${FSI}Chrome${PDI}) پر سائن اِن کیا۔`);
  assert.equal(securitySentence({ ...signIn, device: null, browser: null }, 'en'), 'Tariq signed in.');
  assert.match(securitySentence({ ...signIn, mustChangePin: true }, 'en'), /must choose their own before using the app\.$/);
  assert.equal(securityTone(signIn), 'neutral');
  assert.match(securityAdvice(signIn, 'en'), /does not use a phone \(Chrome\)/);
  assert.equal(deviceWords(event('user.signed_in', { device: 'computer', browser: 'other' }), 'en'), 'a computer');
  assert.equal(deviceWords(event('user.signed_in'), 'en'), null);
  // A wrong PIN says where it was typed when the server kept the device.
  assert.match(securitySentence(wrongPin({ device: 'tablet', browser: 'safari' }), 'en'), /It was typed on a tablet \(Safari\)\.$/);

  const ended = (cause: SecurityEvent['cause'], devices: number) => event('user.signed_out_elsewhere', { actorName: null, actorRole: 'system', system: true, cause, devices });
  assert.equal(securitySentence(ended('pin-change', 2), 'en'), 'Tariq was signed out on 2 other phones or computers because they changed their PIN.');
  assert.equal(securitySentence(ended('pin-reset', 1), 'en'), 'Tariq was signed out on one phone or computer because an admin set a new PIN.');
  assert.equal(securitySentence(ended('removed', 3), 'ur'), `${FSI}Tariq${PDI} ${FSI}3${PDI} فون یا کمپیوٹر سے سائن آؤٹ ہو گئے، کیونکہ انہیں ٹیم سے ہٹایا گیا۔`);

  const changed = (pinWhy: SecurityEvent['pinWhy']) => event('user.pin_changed', { ...self, pinWhy });
  assert.equal(securityTitle(changed('given'), 'en'), 'PIN set by an admin replaced');
  assert.equal(securityTitle(changed('weak'), 'en'), 'Weak PIN replaced');
  assert.equal(securityTitle(changed('own'), 'en'), 'PIN changed by choice');
  assert.equal(securityTitle(changed(null), 'en'), 'PIN changed');
  assert.match(securitySentence(changed('given'), 'en'), /^Tariq replaced the PIN an admin had given them/);
  assert.match(securitySentence(changed('own'), 'en'), /nothing required it/);
  assert.match(securitySentence(changed(null), 'en'), /^Tariq chose a new PIN\./);

  const refused = (workKind: SecurityEvent['workKind'], workWhy: SecurityEvent['workWhy'], requestType: string | null = null) => event('approval.own_work_refused', { ...self, workKind, workWhy, requestType });
  assert.equal(securityTitle(refused('approval', 'raised'), 'en'), 'Tried to decide own work');
  assert.equal(securitySentence(refused('approval', 'raised', 'claim'), 'en'), 'Tariq tried to approve a claim request they raised themselves. The app refused: another person must decide it. Nothing changed.');
  assert.equal(securitySentence(refused('inspection', 'worked'), 'en'), 'Tariq tried to decide an inspection they worked on. The app refused: another person must decide it. Nothing changed.');
  assert.match(securitySentence(refused('sample', 'worked'), 'ur'), /QC نمونے/);
  assert.equal(securityTone(refused('claim', 'raised')), 'warn');
  assert.match(securityAdvice(refused('claim', 'raised'), 'en'), /Nothing was decided/);
});

test('how a timed lock ended, as the server worked it out', () => {
  const lock = event('user.locked', { actorName: null, system: true, attempts: 5, minutes: 5 });
  const at = Date.UTC(2026, 11, 19, 5, 35); // 10:35 in Karachi
  assert.equal(lockEndSentence(lock, 'en'), '');
  assert.equal(lockEndSentence({ ...lock, lockEnded: 'time', lockEndedAt: at }, 'en'), ' The lock ran out by itself at 19 Dec, 10:35.');
  assert.match(lockEndSentence({ ...lock, lockEnded: 'admin', lockEndedAt: at }, 'en'), /when an admin set a new PIN\.$/);
  assert.match(securitySentence({ ...lock, lockEnded: 'time', lockEndedAt: at }, 'en'), /^Tariq’s account locked for 5 minutes after 5 wrong PINs\. The lock ran out by itself/);
  assert.match(lockEndSentence({ ...lock, lockEnded: 'time', lockEndedAt: at }, 'ur'), /خود ختم ہو گیا/);
});
