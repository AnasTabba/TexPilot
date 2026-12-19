// Plain words for the admin's Security view (src/security-text.ts): every recorded kind gets a sentence and advice in
// both languages, names and numbers keep their place in Urdu, and the summary line counts only what happened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NOT_RECORDED, SECURITY_FILTERS, lockLeft, offersUnlock, securityAdvice, securityKind, securitySentence, securityTitle, securityTone, summaryLine, type SecurityEvent, type SecuritySummary } from '../src/security-text.ts';

const FSI = '\u2068', PDI = '\u2069';
const event = (action: string, extra: Partial<SecurityEvent> = {}): SecurityEvent => ({
  id: 'e1', action, at: 0, actorName: 'Anas', actorRole: 'admin', system: false, personId: 'u2', personName: 'Tariq',
  lockedNow: false, lockedUntilReset: false, where: null, attempts: null, minutes: null, untilReset: false, reason: null, interventionReason: null, ...extra,
});
const wrongPin = (extra: Partial<SecurityEvent> = {}) => event('user.pin_failed', { actorName: null, actorRole: 'system', system: true, where: 'sign-in', attempts: 3, ...extra });
const ALL = ['user.pin_failed', 'user.locked', 'user.pin_reset', 'user.pin_changed', 'user.created', 'user.removed', 'user.restored', 'user.deactivated',
  'user.reactivated', 'user.role_changed', 'user.renamed', 'user_threshold.changed', 'threshold.changed', 'tracking.settings_changed', 'approval.rejected', 'approval.undone'];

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
    const e = event(action, { where: action === 'user.pin_failed' ? 'sign-in' : null, attempts: 2, minutes: 5, fromRole: 'supervisor', toRole: 'admin', fromName: 'Tariq', toName: 'Tariq Ali', limit: 'claim', requestType: 'claim' });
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
  const none: SecuritySummary = { dayStart: 0, failedSignIns: 0, wrongDecisionPins: 0, wrongCurrentPins: 0, locks: 0, pinResets: 0, pinChanges: 0, lockedNow: [] };
  assert.equal(summaryLine(none, 'en'), 'Today: no wrong PINs and no locks.');
  assert.equal(summaryLine({ ...none, failedSignIns: 3, locks: 1 }, 'en'), 'Today: 3 wrong PINs at sign-in, 1 account locked.');
  assert.equal(summaryLine({ ...none, failedSignIns: 1, pinChanges: 2 }, 'en'), 'Today: 1 wrong PIN at sign-in, 2 PINs changed.');
  assert.equal(summaryLine({ ...none, failedSignIns: 3, locks: 1 }, 'ur'), `آج: سائن اِن پر ${FSI}3${PDI} غلط پن، ${FSI}1${PDI} اکاؤنٹ مقفل۔`);
  assert.equal(summaryLine({ ...none, pinResets: 1, pinChanges: 2 }, 'ur'), `آج: ایڈمن نے ${FSI}1${PDI} پن مقرر کیا، ${FSI}2${PDI} پن بدلے گئے۔`);
  assert.equal(lockLeft({ id: 'u2', name: 'Tariq', untilReset: false, minutesLeft: 4 }, 'en'), 'Locked for about 4 more minutes');
  assert.equal(lockLeft({ id: 'u2', name: 'Tariq', untilReset: true, minutesLeft: null }, 'en'), 'Locked until an admin sets a new PIN');
});

test('filters match the server’s, and an unknown filter falls back to All', () => {
  assert.deepEqual(SECURITY_FILTERS.map(([kind]) => kind), ['all', 'sign-in', 'locks', 'approvals', 'pins']);
  assert.equal(securityKind('pins'), 'pins');
  assert.equal(securityKind('everything'), 'all');
  assert.ok(NOT_RECORDED.length >= 4 && NOT_RECORDED.every(([en, ur]) => en && /[\u0600-\u06ff]/.test(ur)));
});
