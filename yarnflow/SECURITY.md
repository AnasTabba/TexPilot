# Security in TexPilot (Yarnflow)

This file explains how TexPilot protects the factory's data. It covers who we defend against, what each control does, what changed in the security work of December 2026, and what is still open. It describes the code in this folder. Where a control depends on a Cloudflare setting or on how the owner runs the app, it says so.

## 1. What we protect and from whom

**What matters.** Stock balances and their history, QC decisions (accept, reject, hold), supplier and buyer orders, claims and payments, the audit trail, and staff accounts.

**Who uses it.** Factory staff on shared phones and tablets. They sign in with their name and a 4-digit PIN. Suppliers and buyers use separate portals with email and password (`server/supplier-portal.mjs`, `server/buyer-portal.mjs`).

**Threats we design for:**

| Threat | Example |
|---|---|
| Someone guesses a colleague's PIN | Tries PINs on a shared tablet, or scripts guesses against `/api/auth/login` |
| A person approves their own work | An inspector or admin creates a report and then accepts it |
| Another website acts with a signed-in user's cookie (CSRF) | A link that posts a stock change |
| Script injection or framing (XSS, clickjacking) | A page that loads TexPilot in a hidden frame |
| A leaked copy of the database | PIN hashes are attacked offline |
| Misuse of the scanner pass-through | `/api/v1/*` used as an open proxy or to set cookies |

**Out of scope.** A compromised Cloudflare account. Someone who already has the owner's database credentials. A rooted or malware-infected phone. Physical coercion. The factory network.

## 2. Architecture in one paragraph

The app runs as one Cloudflare Worker (`server/cloudflare.mjs`) with a D1 (SQLite) database. Static files (HTML, JS, CSS) come from Cloudflare's asset layer. Only `/api/*` runs Worker code. The preview link (`fyp-…workers.dev`) is a preview version of the same Worker, and it uses the **same live database**. That fact shapes several decisions below.

## 3. Controls

### 3.1 Staff sign-in and PINs (`server/auth.mjs`, `server/inventory.mjs`)

**PIN storage.** PINs are never stored in plain text. Each person has a random 128-bit salt. The stored hash is `pbkdf2-sha256$100000$<hex>`, which is PBKDF2-SHA256 with 100,000 iterations through the Workers WebCrypto API. 100,000 is the most Workers allows. One hash takes about 20 ms. Hashes are compared in constant time (`sameText`).

**Upgrade of old hashes.** Older code stored `SHA-256(salt:PIN)`. Those hashes still verify. After the next successful sign-in, the hash is silently rewritten in the PBKDF2 format, so nobody has to do anything.

**Honest limit.** A 4-digit PIN has only 10,000 possible values. If someone stole the database, PBKDF2 slows an offline attack, but a GPU still tries 10,000 PINs per person in seconds. Real protection for PINs comes from the online controls below, which stop guessing against the live app, and from keeping the database private. A server-side secret "pepper" would fix offline attacks too (see section 6).

**Lockout per account.**
- After 5 wrong PINs the account locks for 5 minutes. Each further 5 wrong PINs doubles the lock: 10, 20, 40 minutes, up to 60 minutes.
- After **50 wrong PINs** in total the account stays locked until an admin resets the PIN. At most 49 guesses ever reach the PIN check before that, so a random guesser has about a 0.5% chance against a PIN that is not on the common-PIN list, compared with roughly 14% per day under the old 5-minute lock. This follows the spirit of NIST SP 800-63B, which caps guesses at 100.
- The counter is updated with **one atomic SQL statement**, which also checks that the account is not locked. Twenty guesses sent at the same moment still get at most 4 "wrong PIN" answers before the lock, because each request has to win its own update. There is a test for this.
- Names are matched case-insensitively and with spaces trimmed (`nameKey`), so "FAHAD" and " fahad " share Fahad's one counter.
- A correct PIN resets the counter. An admin PIN reset clears the lock.
- The same check protects the QC re-authentication PIN prompt (`server/qc.mjs`), the "current PIN" on the change-PIN screen, and the PIN typed again before a decision (section 3.4). None of them is a way around the lock: a wrong PIN in any of them counts toward the same lock, and a locked account cannot sign in, change its PIN or decide anything. A person who is already signed in stays signed in while locked.
- Every staff PIN check goes through one function, `checkStaffPin` in `server/pin-check.mjs`.

**Wrong PINs and locks are recorded (new).** Each wrong PIN, wherever it was typed, writes `user.pin_failed` to the audit trail (`erp_audit_events`), and the wrong PIN that sets a lock also writes `user.locked`. The row names the account, where the PIN was typed (`sign-in`, `decision`, `pin-change` or `qc-check`) and the count, and for a lock its length in minutes or "until an admin resets the PIN". The actor is `system:pin-check`, shown as "System", because nobody knows who typed it. The PIN typed is never written. Attempts refused while the account is already locked check no PIN and are not written, so a script cannot flood the trail: at most 49 rows per account before the hard lock. Sign-in attempts with a name that does not exist are not written either (there is no account to file them under, and the text is whatever was typed); the per-address limit still counts them.

**Admins are told when an account locks (new).** The same wrong PIN that sets a lock sends every active admin a notification, "Account locked after wrong PINs", with the person's name. It opens the Team screen, where the admin sees the lock and can reset the PIN. All of this uses existing tables: no schema change.

**Limit per network address.** One IP address (Cloudflare's `CF-Connecting-IP`) may make 30 failed sign-ins in 15 minutes, across all names together. After that it gets "Too many attempts". Only failures count, so a busy shift on the factory Wi-Fi is not blocked. This slows someone spreading guesses over many names. It reuses the existing `portal_rate_limits` table, so no database change is needed.

**Weak PINs are refused.** All same digits (`1111`), straight runs (`1234`, `9876`), and the 20 most common 4-digit PINs from the DataGenetics study (`1212`, `1004`, `2000`, `6969`…) are refused. This applies whenever a PIN is set: by an admin, or by the person.

**Starting and admin-set PINs must be changed.** A PIN set by the seed script or by an admin (when creating a person or resetting a PIN) is marked temporary. The marker is a `temp$` prefix on the existing `pin_salt` column, so no schema change is needed.
- Signing in with a temporary PIN gives a half-session. The app shows "Choose your own PIN" (English and Urdu). Every other API, including QC v2, answers 401 for a half-session until a new PIN is chosen through `POST /api/auth/pin`.
- Three older cases are marked temporary at their next sign-in: seed admins still on the starting PIN, anyone whose existing PIN is on the weak list, and anyone created or reset by the new code.
- Changing the PIN asks for the current PIN, refuses a weak PIN or the same PIN, ends that person's sessions on other devices, and writes `user.pin_changed` to the audit trail. The PIN itself is never written there.
- **An admin cannot set their own PIN in Team (new, 22 Dec 2026).** `POST /erp/admin/users/update` with a `pin` for the admin's own id is **403**, "Change your own PIN in My profile > Change PIN. It asks for your current PIN." (Urdu in the app), and nothing in that request is saved. Before, that route let the admin's session set its own PIN with no current PIN, so someone holding an unlocked admin phone could take the account over and then pass every decision PIN prompt (3.4). The Team screen shows, for yourself, a line and a link to My profile instead of the PIN form (`src/Team.tsx`). Another admin may still reset an admin's PIN (a locked-out admin needs that), and an admin may still reset anyone else's. `tests/replay-oracles.test.mjs`.

**Change PIN for anyone signed in (new).** My profile > PIN and security > Change PIN in the factory app, and the ••• menu > Change PIN in the scanner app (`/scan`). It uses the same number pad as the forced change (`src/shared/SignIn.tsx`, `PinChooser` and `ChangePin`) and the same `POST /api/auth/pin`: current PIN, new PIN, new PIN again. The server's messages are shown in English or Urdu (wrong current PIN, weak PIN, same PIN, lock). A wrong current PIN counts toward the sign-in lock like any other wrong PIN. The confirmation says that other phones and computers signed in as that person must sign in again.

**Idle lock on shared phones (new).** After **15 minutes** with no touch, key or mouse wheel (`IDLE_LOCK_MINUTES` in `src/shared/idle-lock.ts`, one constant for both apps), the app signs out through `/api/auth/logout` and opens the PIN pad for the same name, with the line "Locked because nobody used it for 15 minutes". "Not <name>?" goes back to the names.
- The last minute shows a warning bar; any touch keeps the app open.
- It never fires while a write request (any `fetch` that is not GET or HEAD: a save, a photo upload, a scan) is running, or while a scan screen marks itself `data-idle-hold`. A request open for more than 5 minutes stops holding it off, and so does a scan still marked as running when a phone wakes more than a minute after the lock was due (it slept through the scan). The 15 minutes start again when the request or scan ends. A page that scrolls by itself (a chat showing a new message, a list that refreshes) is not use.
- The last use is kept in `localStorage` (`yarnflow.lastActive`), so a tab reopened or a phone woken after the idle time locks before it shows anything, and use in one tab keeps the others open. A changed clock that puts the stored time in the future counts as "used now".
- What is kept: the page (route) in the factory app, the form or sheet that was open, and the values typed into it, for the **same person in the same workspace** when they sign back in (`useKeptDraft` in `src/shared/kept-draft.ts`, `LOCKED_SCREEN` in `src/LiveApp.tsx`). Drafts live in this tab's `sessionStorage` under `yarnflow.kept:<workspace id>:<user id>:<form>`, so closing the tab ends them. The stock form keeps its own `localStorage` draft per workspace and person, as before. Roll inspections in `/scan` are kept on the phone, as before.
- Shared phones: when anyone signs in, every draft that belongs to another person or workspace is deleted before a screen shows (`keepOnly` in LiveApp's `refresh`), so another person never sees it. An explicit sign-out, or a session ended elsewhere, deletes all drafts, also in another tab of the same browser that is already locked (`announceSignOut`, a `storage` event); an idle lock in another tab of the same browser locks this tab the same way and keeps them. A kept value that can no longer be chosen (a suspended buyer, a removed material) is not restored, and a production sheet reopens only on stock that can still move, with today's quantity. A form's Save or Cancel deletes its draft and only its own: forms that can be open together (the payment and credit note of one invoice, the forms of one dispatch) each have their own key. A value equal to what the form started from is not kept. A form whose server deduplicates by request id keeps that id with its draft (`useKeptRequestId`: ratings, corrections and reversals, arrivals and their inspections, payments, credit notes, production moves, the daily report, dispatch requests, stock issues, quotations, stock questions and adding a person), so a send whose answer was lost, sent again after the lock, is saved once (section 3.11).
- Never kept: a PIN or any field named like a secret (pin, password, passcode, secret, token; `isSecretName`, checked again when writing and reading), photos chosen in a form (a file cannot be stored; QC draft photos are purged at every sign-out, as before), the incoming fabric QC sample (memory only by design), search and filter boxes, and a single fabric scan result. The other `/scan` screens keep nothing: its session names no user id to key a draft on.
- Tests: `tests/idle-lock.test.ts` (fake timers), `tests/kept-draft.test.ts` (same person restores, another person or workspace does not, cleared on save, secrets never written), `e2e/idle-lock.spec.ts` (focus in and out of Change PIN, the warning over the open sheet, the lock itself) and `e2e/kept-drafts.spec.ts` (typed text comes back for the same person after the lock, and not for another person).

**Why PINs are not unique across people.** We considered making every person's PIN unique and decided against it. If PINs were unique, "that PIN is already taken" would tell the user that someone else has exactly that PIN. With 10,000 PINs and a public list of names, a curious person could find colleagues' PINs by trying to set them. The name plus PIN pair is the credential. The lockout protects each pair, and two people sharing a PIN learn nothing from it.

### 3.2 Sessions

- On sign-in the server makes a 256-bit random token. The database stores only its SHA-256, so a leaked sessions table cannot be replayed.
- The cookie is `HttpOnly`, so scripts cannot read it. It is `SameSite=Strict`, so it is not sent on requests from other sites, and `Secure` on HTTPS.
- Sessions expire after 30 days on the server. Signing out deletes the session row. Deactivating a person or resetting their PIN deletes all their sessions; changing their own PIN deletes their sessions on other devices.
- **A removed person stays out until Restore (fixed 22 Dec 2026).** Removing a person deletes their sessions and marks the row `removed_at`. Restore (`/erp/admin/users/restore`) is the only way back: it needs a reason, writes a reversal row and clears the PIN, so they cannot sign in until an admin sets a new one. Before, `POST /erp/admin/users/update {active:true}` also brought a removed person back, with their **old PIN**, still listed under Removed and absent from the Team list (and the same request could make them an admin). Now that request is **409**, "This person was removed. Use Restore in the Removed list to bring them back." (Urdu in the app), and nothing in it is saved. As a second line, sign-in refuses a row marked removed (403, "This account was removed. Ask an admin to restore it."), every session lookup (`sessionUser`, QC v2's session lookup and its commit-time `authGuard`) requires `removed_at IS NULL`, and the sign-in name list leaves removed people out. `tests/removed-person.test.mjs`.

### 3.2a Buyer and supplier portal sign-in (`server/buyer-portal.mjs`, `server/supplier-portal.mjs`)

- Email and password (12 to 128 characters), PBKDF2-SHA256 with 100,000 iterations and a per-account salt, compared in constant time. A password is derived even for an unknown email, so the answer time does not say whether the email is registered.
- **Lock: 5 wrong passwords, then 15 minutes.** After the lock ends, each further wrong password locks again until a correct one. A correct password clears the count.
- **The attempt is counted before the password is compared (fixed 22 Dec 2026).** One atomic `UPDATE ... WHERE locked_until<=now RETURNING` (`countPortalAttempt` in `server/supplier-portal.mjs`, shared with the buyer portal) adds the attempt and sets the lock when it is the fifth; no row back means locked (429) and no password is checked. Before, the lock was read, then the password derived, then the failure counted, so guesses sent at the same moment all passed the read: 29 wrong passwords and the right one sent at once got 29 × 401 and **200** for the right one. Now the same burst gets at most 5 × 401 and the right one is 429. `tests/portal-lock.test.mjs`.
- Per network address: 30 sign-in attempts per 15 minutes per portal, and 10 sign-ups per hour (`portal_rate_limits`, unchanged).
- Honest limit: the password rule is length only, so a weak 12-character password is accepted; the lock limits online guessing to 5 per 15 minutes per account.
- A login the factory gave (3.2b) signs in with its starting password into a half-session that can only choose the company's own password (`POST /api/buyer/password`, `/api/portal/password`); every other portal route answers 401 for it. The same route lets any signed-in portal user change their password; its current password goes through the same counted lock.

### 3.2b Portal logins the factory gives (new, 25 Dec 2026: `server/portal-access.mjs`, `src/PortalAccess.tsx`)
- Review 25 Dec: the new password may not be the current one in other capitals or with spaces, dashes or underscores added (server and screen), so a starting password someone else saw can't live on; company names are compared without invisible format characters or the Arabic tatweel, and with the alef forms folded, so a look-alike name can't register past the refusal (`tests/portal-access-review.test.mjs`).

A buyer or supplier brought in from a list (3.13), or one the factory approved, had no portal login: only registering
on the portal made one, and registering again under the same company made a second, pending record. Now staff give
the login, and the portals refuse a second registration. **No schema change**: the login is an ordinary
`buyer_users` / `supplier_users` row; its starting password is marked by the `temp$` prefix on the existing
`password_salt` column, exactly as a staff temporary PIN is marked on `pin_salt` (3.1).

- **Who.** "Give portal access" on an **active** buyer (sales manager) or an **approved** supplier (purchase
  manager), or an admin with an intervention reason (audited). Every other role is 403, a record of another factory
  404, a pending, rejected or suspended record 409. `POST /api/erp/portal-access/buyers` (`{ id, buyerId, email }`) and
  `/suppliers` (`{ id, supplierId, email }`); `GET /api/erp/portal-access/{buyers,suppliers}/<id>` shows staff the
  login's email and state, never a password or hash. The Origin check and the 64 KB body cap apply as on every save.
- **Decision PIN.** The staff member types their PIN again (`decisionPin`, 3.4): the same counted check as sign-in, so
  a phone left signed in cannot hand out logins, and a wrong PIN counts toward that person's lock. The app asks for it
  through the PIN sheet (`PIN_DECISIONS` in `src/shared/session.ts`). The PIN is checked after the request is
  validated, just before anything is written.
- **The starting password.** Made by the server, never typed by staff: 16 characters from a 31-character alphabet
  without look-alikes (no `i l 1 o 0`), drawn with `crypto.getRandomValues` by rejection sampling so each character is
  equally likely, shown in four groups (`k7mq-3hxp-r9tw-v2cn`). That is about **79 bits**; with the portal lock
  (5 tries per 15 minutes per login, 3.2a) and the 7-day life below, online guessing is hopeless. It is returned once,
  in the answer to the request (JSON answers are `no-store`, 3.6), stored only as its PBKDF2 hash with a fresh salt,
  and **never written** to the audit trail, a notification, a log or a kept draft. The app holds it in the record's
  memory only, shows it with Copy and "Done, I gave it", and drops it on Done, on closing the record or at the idle
  lock. The screen tells staff to pass it on by phone or in person, not in a group chat.
- **Forced change.** Signing in with the starting password gives a half-session (`mustChangePassword: true`): the portal
  shows only "Choose your own password" (English and Urdu). It needs a new password of 12 to 128 characters, different
  from the starting one; the change clears the marker, resets the count, ends the login's other sessions and writes
  `buyer.password_changed` / `supplier.password_changed` with `why: starting`. The new password is never written.
- **Expiry.** A starting password signs in for **7 days** from when it was given (the login row's `created_at`, which a
  new starting password moves). After that the right password gets 403, "This starting password has expired. Ask the
  factory for a new one.", and no session; the half-session route checks the same.
- **One login per company, never replaced once the company chose its password.** If the company already set its own
  password (or registered itself), the route is **409** and nothing changes. If the login is still on a starting
  password, the same action gives a **new starting password** for the same email: the old one stops working and any
  half-session ends (audited `…portal_access_renewed`). Staff knew the old one anyway, so replacing a starting password
  the company never used gives nobody anything new. An email that already has a login of that portal is 409.
- **Safe retries (3.11).** The request id becomes the login's id. A resend with the same id from the same person, for
  the same record and email (matched on the `…portal_access_given` audit row), is the lost-answer case: the password
  cannot be shown again (only its hash exists), so the resend gets a **new** starting password (200, `renewed`), and
  the lost one never works. Any other use of the id is 409 and returns nothing. The app keeps the id, the email and the
  reason across an idle lock, never the password.
- **Throttle and lock.** At most 30 logins given or renewed per person per hour (counted from the audit rows, no new
  table); the portal sign-in lock (5 wrong passwords, then 15 minutes) and the per-address limits apply to starting
  passwords as to any other.
- **Audit.** `buyer.portal_access_given` / `supplier.portal_access_given` and `…portal_access_renewed` name who, when,
  the record, the email and the login id (and the admin's intervention reason); `…password_changed` names the login.
- **No second record.** `POST /api/buyer/register` and `/api/portal/register` refuse (**409**) a company name the factory
  already has as an active buyer or approved supplier, compared by the import's name key (case, spacing, Unicode form,
  Arabic/Urdu letter variants), with "This company is already set up with the factory. Ask the factory sales team (or
  purchase team) for your portal login." Nothing is written. Honest limit: this tells anyone who tries a name whether
  the factory already trades with that company; the sign-up limit (10 per hour per address) slows a list being
  checked. A pending, rejected or suspended record does not block a sign-up, as before.
- **Preview and live share one database (4).** Older code reads the `temp$` salt as an ordinary salt, so a staff-made
  login would sign in on a Worker without this change without the forced change. Only this code can make such a login,
  so this matters only while the preview runs ahead of the live app; deploy both together.
- Tests: `tests/portal-access.test.mjs` (both portals: roles, PIN, Origin, statuses, the password stored nowhere in any
  table including the audit trail, the half-session refused on every other route, the change rules, other devices
  signed out, expiry, lock, renewal, replay by another person or for another record, another factory, the hourly
  limit, the registration refusal with name variants), `e2e/portal-access.spec.ts` (the sales manager gives a list
  buyer its login with the PIN sheet, nothing kept in the phone's storage, the forced change, the old password refused,
  the registration refused; the same for a supplier in Urdu with the refusal on the form; a lost answer sent again
  shows a new password; the sales manager cannot give a supplier a login).

### 3.2c Resetting a portal password the company forgot (new, 26 Dec 2026: `server/portal-access.mjs` `resetLogin`, `src/PortalAccess.tsx` `ResetForm`)

Under 3.2b, once a company chose its own password the factory could never touch the login again (409), so a company
that forgot its password had no way back in. Now an admin can reset it. **No schema change**: the reset uses the same
`temp$` marker on `password_salt`, the same `created_at` clock and the existing audit table.

- **Who.** An **admin** only, with a reason (`role()` with no owner role): the sales and purchase managers who give
  logins cannot take away a password a company chose, because whoever resets it learns the password that then opens
  the company's invoices, quotes and orders. Every other role is 403, an admin without a reason 422, a record of
  another factory 404, a record that is no longer active/approved 409, a record with no login 409 ("Give portal access
  instead"). A login still on a starting password is 409 here: "New starting password" (3.2b) is the way for it.
  `POST /api/erp/portal-access/buyers/reset` (`{ id, buyerId, pin, interventionReason }`) and `/suppliers/reset`
  (`supplierId`); the request carries no email and no password (422 for any other field). Origin check and body cap as
  on every save.
- **Decision PIN.** As for giving a login (3.4): `decisionPin`, checked after the request is validated and just before
  anything is written, counted toward the admin's own lock. The app asks through the PIN sheet (`PIN_DECISIONS`).
- **What it does, in one guarded batch.** A new starting password made exactly as in 3.2b (about 79 bits, shown once in
  the answer, stored only as its PBKDF2 hash under a fresh `temp$` salt, never written to the audit trail, a
  notification, a log or a kept draft). The login keeps its email. The update is guarded by the old hash, so two resets
  at the same moment change it once (the second is 409). In the same batch: **every portal session of the login is
  deleted** (a half-session too), the **sign-in lock count and lock are cleared** (the new password is fresh and random,
  so the count of guesses at the old one protects nothing, and the 5-tries lock applies again from zero), and
  `created_at` moves to now.
- **Then exactly like a first starting password.** The company's old password stops working at once; the new one signs
  in only to the half-session that must choose the company's own password (3.2a, 3.2b), within **7 days**, after which
  it is refused as expired.
- **Safe retries (3.11).** The request id is kept in the audit row's detail. The same id from the same admin for the
  same record, while the login is still on the starting password that reset set, is the lost answer: it gets a new
  starting password (200, `renewed`), and the lost one never works. Once the company has chosen a password again since
  the id's last use, the same id is 409 and changes nothing, even if a newer reset (by anyone) has put the login back on
  a starting password: so an old request can never reset a password chosen since, nor undo a newer reset. Another admin or
  another record with the id: 409, nothing returned. The app keeps the id and the reason across an idle lock, never
  the password.
- **Throttle.** Counts toward the same limit as giving and renewing: at most 30 per person per hour, all three counted
  together from the audit rows; over it, 429 before the PIN is checked.
- **Audit.** `buyer.portal_access_reset` / `supplier.portal_access_reset`: who (actor and role), whom (the record id,
  the company's name, the login's email and id), the request id and the admin's reason (`intervention_reason`); never
  the password. The audit log reads it as "Anas reset the portal password of the buyer Ali Traders" (Urdu too,
  `src/audit-text.ts`). The company's later change writes `…password_changed` with `why: starting`, as in 3.2b.
- **A sign-up resend cannot test the new password.** A reset ends the sessions, clears the count and moves `created_at`,
  which is what the portal sign-up resend (3.11) takes as "fresh account, may check its password". So for a company that
  registered itself, a resend of its old sign-up could have checked guesses at the starting password outside the counted
  lock for 15 minutes; and once the company had chosen its next password and signed out, the same resend could check
  guesses at that one too. `retryable` in `server/supplier-portal.mjs` now refuses unless the login is still the one the
  sign-up made (its `created_at` equal to the company record's, which the sign-up writes with the same time; a reset or
  a new starting password moves only the login's) and not on a starting password: such a resend is 409 before any
  password check.
- **The screen.** On a buyer or supplier record whose login uses the company's own password, admins (only) see
  "Company forgot its password? Reset it. Its current password stops working at once and it is signed out of the portal
  everywhere…" with a **Reset password** button (44 px). The form shows the email, asks "Why you are resetting it",
  then the PIN sheet; the new password is shown once with the same Copy and "Done, I gave it" as in 3.2b, and the
  panel then reads "Waiting for the first sign-in". English and Urdu. The styles sit in `src/portal-access.css`, which
  loads with the buyer and supplier screens, not in the first download.
- Tests: `tests/portal-reset.test.mjs` (both portals: the owner role and other roles refused, the admin's reason, a
  missing or wrong PIN counted and nothing changed, every session ended, the old password refused, the new one forcing a
  change and expiring after 7 days, the lock cleared, the hourly limit counting resets with gives, a resend renewing and
  any other use of the id refused, an old id refused once the company chose a password again, the audit row naming who
  and whom with the password stored nowhere, no login or a starting login or another factory refused, and the sign-up
  resend refused after a reset), `tests/audit-text.test.ts` (the sentence), `e2e/portal-access.spec.ts` (an admin
  resets at phone width with the PIN sheet, nothing kept on the phone, the buyer signed out, the old password refused
  and the new one forcing a change; the same in Urdu; the sales manager sees no Reset and the route refuses).

### 3.3 Authorisation

- Every staff API loads the person from the session (`currentMember`) and checks the role and permissions for that action (`role()`, `allow()`, `viewer()` in `server/erp-utils.mjs`). An admin who steps into another role's work must give an "intervention reason", which is audited.
- Queries are scoped to the person's workspace. The app has one workspace per deployment (single tenant). The buyer and supplier portals scope every query to the signed-in buyer or supplier. Section 3.10 checks this route by route with a second workspace.
- All SQL uses bound parameters (`?`). User input is never concatenated into SQL.

### 3.4 Maker-checker: nobody approves their own work (new)

A second person must check every decision, and this applies to admins too:

| Decision | Who may not make it |
|---|---|
| Accept or reject an inspection report, or decide a rejection (`/erp/qc/reports/decide`, `/erp/qc/rejections/decide`) | Anyone who created, edited, photographed or submitted that inspection, or created or edited one of its issues |
| Decide a supplier claim (`/erp/qc/claims/decide`) | Whoever raised the claim, and anyone who worked on its inspection |
| Approve an approval request (`/erp/approvals/decide`), such as a large stock adjustment, a claim over the threshold or an escalation | The admin who raised the request, and anyone who worked on the record it decides |
| Review a QC v2 sample (adjudication) | Whoever picked, registered or photographed that sample |

The server refuses these with **403** and a plain message ("You worked on this inspection, so another person must decide it."), translated into Urdu in the app. Each refusal is also written to the audit trail as `approval.own_work_refused` (one row per person and record in 10 minutes), so the admin's Security view lists it (3.12). An admin may still **reject** their own approval request, because that only withdraws it.

**PIN re-entry before each of these decisions (new).** The four routes above (`/erp/qc/reports/decide`, `/erp/qc/rejections/decide`, `/erp/qc/claims/decide`, `/erp/approvals/decide`) need the person's PIN again in the request (`pin`), for every decision on them, approve or reject. Someone who picks up a phone that is still signed in cannot decide in that person's name, and cannot set a new PIN for that person either: the own-PIN change asks for the current PIN, and the admin route refuses an admin's own PIN (3.1). Nor can an admin learn a colleague's PIN through the "add person" resend (3.11).

The same check covers these decisions that are outside maker-checker:

| Decision | Route | Why it is a decision |
|---|---|---|
| Approve or hold a dispatch (sales manager) | `/erp/dispatch/requests/decide` | It decides whether goods may leave for the buyer: approval is what lets the dispatcher send the batch out, and a hold stops it with a term and a reason. |
| Accept or reject a stock issue (supervisor) | `/erp/dispatch/stock-issues/decide` | It decides whether a reported shortage or mismatch is real: accepting can change the stock at once (a correction), or park the correction for an admin above a threshold; rejecting closes the issue. |
| Issue a credit note (sales manager) | `/erp/sales/credit-notes` | It writes money off an invoice: what the buyer owes goes down by the credit, for good (credit notes cannot be changed or deleted). New 22 Dec 2026, see "Money and stock limits" below. |
| Give a buyer or supplier its portal login (sales or purchase manager) | `/erp/portal-access/buyers`, `/suppliers` | It hands an outside company a way into the factory's portal, with a password only the staff member sees. New 25 Dec 2026, section 3.2b. |
| Reset a portal password the company chose and forgot (admin) | `/erp/portal-access/buyers/reset`, `/suppliers/reset` | It takes a company's own password away and hands a new way in to the person resetting it. New 26 Dec 2026, section 3.2c. |
| Bring in opening stock (admin) | `/erp/import/opening-stock` | It puts stock into the factory in one step, approved and ready to use, with nobody else checking it. New 26 Dec 2026, section 3.13. |

Left out on purpose, because they carry out or report something rather than decide it: requesting or re-requesting a dispatch (`/erp/dispatch`, `/request`), the sales manager's hold notice (`/hold-notices`, a request that the dispatcher then acknowledges), the dispatcher's acknowledgement of that notice (`/hold`), sending an approved dispatch out (`/dispatched`, only possible after the approval above), undoing a dispatch before delivery (`/dispatched/reverse`, a reasoned correction like a stock adjustment), confirming delivery (`/delivered`) and raising a stock issue (`/stock-issues`). The admin's decision on a parked stock-issue correction already goes through `/erp/approvals/decide`.

- The check comes after the request is validated and after maker-checker, just before anything is written (`decisionPin` in `server/pin-check.mjs`). It is the same counted check as sign-in, so a wrong PIN counts toward the same lock.
- Missing or malformed PIN: **422**, code `PIN_REQUIRED`. Wrong PIN: **403**, code `PIN_WRONG`, "That PIN is not right. Nothing was decided." Locked, or this wrong PIN set the lock: **429**, code `PIN_LOCKED`, with the lock message. Nothing is decided in any of these cases. The error answers now carry `code` next to `error` when the server sets one.
- The PIN is not stored, audited or put in any notification.
- In the app, `inventoryRequest` (`src/shared/session.ts`, `PIN_DECISIONS`) sends these seven routes through a small PIN sheet (`PinConfirmHost` in `src/shared/SignIn.tsx`, mounted in `LiveApp`). It uses the sign-in number pad, in English and Urdu. A wrong PIN keeps the sheet open and says so; a lock shows the lock message until the sheet is closed; Cancel decides nothing ("Nothing was decided. The PIN was not entered."). Any other refusal (already decided, maker-checker, offline) closes the sheet and shows where the decision was made, as before. No screen had to change. The credit note form also says, in English and Urdu, the most that can be credited (what is still owed) and that the PIN will be asked (`CreditNoteForm` in `src/SalesScreens.tsx`; `e2e/kept-drafts.spec.ts`).
- QC v2 keeps its own PIN step (`POST /api/qc/v2/reauth`, a short-lived proof bound to the payload, used for model releases; the app has a client call for it but no screen asks for it yet). The decisions above reuse its server check (the counted `checkPin`) but send the PIN with the decision itself, because a proof needs a store of its own and this change adds no table.
- The dispatch approval, the stock-issue decision and the credit note are still outside maker-checker (for example, an admin who stepped in to raise a stock issue may also decide it); only the PIN is new there.

There is no exception for a factory with a single admin. That is a decision for the owner (section 5).

**Money and stock limits (new, 22 Dec 2026; money audit findings 1 to 4).** Each fix has a test that failed before it, in `tests/money-integrity.test.mjs` (and a reused-id probe in `tests/idor.test.mjs`). No schema change.

| Was | Now |
|---|---|
| The stock adjustment threshold was compared with one request at a time, so a supervisor could write off any amount with no admin by splitting it (six write-offs of 9,999 g under a 10 kg limit all applied at once). The stock-issue correction had the same gap. | The threshold is compared with the person's total on the **same lot and stage in the last 24 hours**: the grams (as absolute values) of their applied and pending adjustments, whether made on `/erp/stock/adjustments` or as a stock-issue correction, plus the new one (`adjustmentGate` in `server/stock.mjs`, used by both routes). Rejected requests do not count; other people, lots and stages have their own totals. An undo that nets to zero is left out together with what it undoes (23 Dec 2026): an applied adjustment with `compensatesId` that exactly reverses (opposite grams) an applied adjustment of the same person, lot and stage made at most 24 hours before it, that is not itself an undo and has no other applied or pending exact undo. So undoing your own mistaken write-off applies at once instead of going to an admin, and nothing new can hide behind it: a partial undo, an undo of someone else's adjustment, an undo of an undo, an undo of an older adjustment and a second undo sent at the same moment still count in full (`tests/reversals-stock.test.mjs`). When the total meets the threshold, the request waits for an admin, and the approval request records that total as its amount. The same count runs again **inside the batch** that applies an adjustment at once (`underAdjustmentThreshold`), so two pieces sent at the same moment cannot both skip the admin: the later batch fails, the gate is worked out again, and that piece goes to the admin. |
| A credit note needed no second check, and its cap ignored payments: a fully paid invoice could be credited in full again (credit plus paid twice the total; outstanding showed 0 and "paid", so the money owed back to the buyer showed nowhere). | A credit note asks for the **PIN again** (`decisionPin`, as the decisions above), and is capped at **total minus credited minus paid**, read from `invoice_ledger`. The cap is checked again inside the batch, so a payment saved at the same moment cannot push credit plus paid past the total. There is still no second person or approval request for a credit note: that would need an approval type and screen of its own, left for the owner. |
| A credit note was accepted on a voided invoice (a numbered `CN-…` note and an audit row against a sale that no longer exists). | 409, "This invoice was voided. It takes no credit note." A retry of a credit note saved before still returns it. |
| `/erp/stock/adjustments` saved with an upsert (`ON CONFLICT(id) DO UPDATE`) with no factory or status condition, and the retry check looked only in the caller's factory. Another factory's supervisor who sent the id of a pending adjustment of this factory marked it applied, decided by them and linked to their own movement; this factory's stock never moved, its admin's approval then failed, and the sender's own adjustment was never written (`{"adjustment":null}`). A double tap could also apply one adjustment twice. | A new adjustment is a plain insert; an id already used anywhere is 409 (`REUSED`) before anything is written. Only the approval handlers (the admin's decision on a pending adjustment or stock-issue correction) use the upsert, now limited to a pending row of the same factory, and every path ends with a check in the same batch that the row is applied with this very movement. The same person's retry with the same values still returns the saved adjustment (201 then 200, or 202 while pending). |

**The database still allows the older credit cap.** The trigger `validate_credit_note` (`drizzle/0016`) refuses a credit over **total minus credited** only; it does not count payments or voids. Until a migration changes it, the server route above is the guard: a write that does not go through `/erp/sales/credit-notes` (direct database access) can still over-credit a paid invoice. A new migration touches the shared live database, so it is Anas's decision.

### 3.5 Cross-site requests (CSRF) and CORS

- Every `POST` to `/api/*` must carry an `Origin` header equal to the app's own address, and must not be marked `Sec-Fetch-Site: cross-site`. Otherwise the answer is 403. The scanner pass-through `/api/v1/*` now follows the same rule (new).
- The API sends no `Access-Control-Allow-Origin` header, so other websites cannot read its answers.
- The `SameSite=Strict` cookie is a second, independent lock.

### 3.6 Browser security headers (new: `public/_headers`)

Before this change, Cloudflare served the HTML with no security headers. The CSP in `server/worker.mjs` belongs to a different build and never ran in production. `public/_headers` is copied into `dist` and Cloudflare applies it to every page and file:

- **Content-Security-Policy**:
  - scripts only from this site; no inline or `eval` scripts (the built HTML has none);
  - no plugins (`object-src 'none'`);
  - nobody may frame the app (`frame-ancestors 'none'`);
  - forms post only here;
  - images only from here or `data:`/`blob:` (photos and camera frames).
  - `style-src` allows inline styles because React components set style attributes. `connect-src` allows `https:` because the scanner page can be pointed at the factory's own scanner address.
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy: same-origin`.
- `Permissions-Policy`: the camera is allowed only for this site (the scanner needs it). Microphone, location, payment and USB are off.
- `Strict-Transport-Security` for one year.

**JSON API answers (new).** The Worker (`server/cloudflare.mjs`, `apiHeaders`) adds `X-Content-Type-Options: nosniff` to every `/api/*` answer and `Cache-Control: no-store` to every JSON answer, whichever handler made it. Most handlers already did this; the early refusals of the scanner pass-through and the scanner's own answers did not (a scanner answer could ask to be cached). Files such as photos and invoices keep their own `Cache-Control` (they already say `no-store`), or get `no-store` if they set none.

The local dev server sends the same headers. We checked the sign-in flow, the home screen and `/scan` in Chromium: no CSP violations were reported, and loading the app in a frame was blocked. The Vite dev server (`npm run dev`) does not use these headers, so development is not affected.

### 3.7 The scanner pass-through `/api/v1/*`

`/api/v1/*` forwards scans to the TexPilot model at `TEXPILOT_API_URL`, a server-side setting. It is **not an open proxy and not SSRF to arbitrary hosts**: the destination host is fixed, and only the path is taken from the request. Other protections:
- It requires a signed-in person.
- It sends only `Content-Type` and `Accept` upstream, never the user's cookie, and adds the scanner's own token on the server.
- It refuses redirects and refuses to send the token over plain HTTP.
- New: it refuses cross-site posts, and returns only `Content-Type`, `Content-Length` and `Cache-Control` from the scanner. A compromised scanner can no longer set cookies or headers on this site.

### 3.8 Secrets

There are no secrets in the repository or in the browser bundle. We checked the git history and `dist/assets` for tokens. The scanner token, portal tokens and InvenTree token are Worker secrets. Only `VITE_SCANNER_API_URL`, a public address, is built into the app. The D1 `database_id` in `wrangler.jsonc` is an identifier, not a credential.

### 3.9 Audit trail

Business actions, admin changes to people, PIN changes, and wrong PINs and locks (section 3.1) go to `erp_audit_events` with the actor, role and any intervention reason. Successful sign-ins, other devices signed out and refused own-work decisions are logged there too, by the system (3.12). Database triggers stop decided records from being rewritten or deleted (see `tests/approvals.test.mjs`). Admins read the security part of it in plain words in the Security view (3.12).

### 3.9a Roll inspections saved from the phone (new, `server/rolls.mjs`)

A finished roll inspection is sent from the phone to `POST /api/rolls` and kept as a record (`roll_inspections`, migration
0035). Who: a quality inspector, a supervisor or an admin (an admin needs no intervention reason here: the upload is the
phone's automatic send of the admin's own inspection, not a decision on someone else's work); every other role gets 403.
Every signed-in role may read the factory's rolls (the batch page and Home show them). A roll belongs to the person who
saved it: the row's inspector is the signed-in person, a roll in another person's name is refused (403
`ROLL_OTHER_INSPECTOR`; the phone keeps it for them), and only that person gets the row back on a retry or may correct it.
Checks before anything is written: finished rolls only, never a sample roll; at most 200 photos and 500 defects; each
photo a JPEG of at most 60 KB (checked by its first bytes); the body without photos at most 1 MB; a linked stock batch
must be in the caller's factory. The grade, score, fault count and flagged metres are worked out on the server from the
roll, not taken from the phone's summary. Photos go to photo storage under `rolls/<factory>/<roll>/<send>/<stop>.jpg` and
are served only after the factory-scoped lookup. There is no delete or edit route, and database triggers refuse a delete,
an `INSERT OR REPLACE`, or any change except marking a row replaced, once, by the correction that names it. Each save
writes `roll.saved` or `roll.corrected` to the audit trail. A database without the table answers 503 `ROLLS_NOT_READY` on
every roll route before writing anything; the phone keeps the roll queued. Tests: `tests/rolls.test.mjs`,
`tests/roll-sync.test.ts`, the roll probes in `tests/idor.test.mjs`, and `e2e/roll-sync.spec.ts`.

**Adversarial review (17 Dec 2026).** Each problem below has a test that failed before the fix.

| Checked | Result |
|---|---|
| Roles on every route; factory scoping of reads, photos, batch, correction target | Fine (IDOR probes, section 3.10) |
| Another person of the factory sends a roll id already saved (it is printed in the roll's QR label) | **Fixed:** was 200 with the other person's row, so their phone marked a roll saved that was not; now 409, message only |
| Correcting another person's roll | **Fixed:** any inspector could replace a colleague's record (say a reject with an A); now 403 `ROLL_NOT_YOURS` |
| A roll sent in another person's name (forged name in the report and PDF; a shared phone that changed hands mid-run) | **Fixed:** refused; the phone's uploader also stops once its person signs out |
| Grade and counts in the list, Home and audit | **Fixed:** were the phone's summary, so a request could list a reject as A; now worked out on the server (same arithmetic as the phone, checked by a test) |
| Body contents | **Fixed:** the body stored whatever was sent; now only a roll's own fields, each of its kind (enums, finite numbers, 1e400 refused), strings at most 2000 characters, depth at most 8. The device that draws a factory roll checks it again and drops a server grade that does not parse |
| Two sends of one id at once from two people | **Fixed:** the losing send's photos overwrote the saved row's; each send now has its own photo keys, and a refused send's photos are deleted |
| `INSERT OR REPLACE` | **Fixed in 0035 (never applied):** it rewrote a kept row without firing the delete trigger. Also: a new row starts unreplaced, a correction names an unreplaced row of its factory, and a replacement mark must name the row that corrects it, so the chain cannot branch or loop |
| A malformed `%` escape in a roll or photo address | **Fixed:** was a 500; now 422 |
| Request size (streamed, cut at 18 MB), photo size and type (JPEG magic bytes, served as `image/jpeg` with `nosniff`, `private,no-store`), photo key and stop id patterns (no path traversal), photos only through the scoped lookup, POST behind the Origin check | Fine |
| A roll id of another factory | 409, never its row. Ids are global keys, so another factory that reads a label could take an id first and block that roll's save; only matters once the app hosts several factories (section 3.10) |
| Text in the report and PDF | Fine: React escapes text, jsPDF writes text only, links use server-built paths and `encodeURIComponent`, photos come back as base64 data URLs |
| Sample rolls; a database without the table | Fine: a sample is refused (and never queued by the phone); 503 before any read or write that matters |
| The lists (`GET /api/rolls`, `?lot=`) read every roll's full body (up to 1 MB each, 1000 rows) and threw it away; rolls cannot be deleted, so about 150 large valid rolls from one inspector account would make every later list read pull over 128 MB into the Worker and fail Home and the batch page for the whole factory (review, 22 Dec 2026) | **Fixed:** both lists select only the columns the list shows (`LIST_COLUMNS`); the output is unchanged. `tests/roll-list-columns.test.mjs` saves rolls of about 800 KB and checks that no list row carries a body and that each list item equals the single-roll view's |

Still open: one inspector can fill photo storage with many rolls (as with other uploads; no per-person quota); the phone's
finished time is taken as given. Record tables guarded only by delete and update triggers (for example
`approval_requests`) share the `INSERT OR REPLACE` gap in SQLite with recursive triggers off (the default). No route uses
`REPLACE`, so only someone with direct database access could use it; closing it needs a migration per table.
Checked 18 Dec: no server file or migration uses `INSERT OR REPLACE`, `REPLACE INTO`, `UPDATE OR REPLACE` or an
`ON CONFLICT REPLACE` column clause (the server's only conflict clauses are `INSERT OR IGNORE`, which never overwrites, and
upserts, which fire the update triggers). `tests/no-replace.test.mjs` fails the build if any of these appears, so the gap
stays closed to the app. A schema-level guard on every kept table (a BEFORE INSERT trigger that refuses an existing id)
is left for a later migration, since it changes the live database.

### 3.10 Record ownership across factories: IDOR audit (new)

Each request takes its factory from the session: a staff session gives the person's `workspace_id`, and a portal session gives the buyer's or supplier's own row and its factory. Nothing in the request body or URL can choose the factory. Every route that takes a record id looks the record up with that factory in the same `WHERE` clause. The portals also match their own buyer or supplier there. A record of another factory therefore answers **404 "not found"**, the same as an id that does not exist. Request ids chosen by the client (for safe retries) are global keys. Reusing another factory's id answers 409 or 404 and never returns that record. Photo files are stored under a key that starts with the workspace id, and they are only served after the scoped database lookup.

**Routes reviewed** (every route in `server/`):

| Module | Routes | Record ids taken from the request | Result |
|---|---|---|---|
| Sign-in, workspace, legacy stock (`auth.mjs`, `inventory.mjs`) | `/auth/*`, `/workspace`, `/photos`, `/photos/:id`, `/lots/:id/evidence`, `/lookup`, `/movements`, `/export`, `/model`, `/products`, `/inspections`, `/integrations/inventree` | photo, lot, inspection | Scoped. `/auth/people` is public by design (see below) |
| QC v1 (`quality.mjs`) | 7 reads, 16 writes, photo upload | lot, order, shipment, product, inspection, issue, photo, claim | Scoped. Retries check the factory |
| QC v2 (`qc.mjs`, `qc-store.mjs`, `qc-recalls.mjs`, `qc-retention.mjs`) | all `/api/qc/v2/*` | spec, release, consent, selection, sample, capture set, capture | Scoped. Checked by searching for id lookups without the factory (the only ones use server-made request ids), and already tested in `tests/qc-faults.test.mjs` |
| Stock and receiving (`stock.mjs`, `stock-ledger.mjs`, `receiving.mjs`) | 6 reads, 11 writes, `/erp/receipts/reverse` | lot, movement, product, stock query, report, receipt, buyer RFQ | Scoped |
| Dispatch and delivery (`dispatch.mjs`, `delivery.mjs`) | 2 reads, 10 writes | sale order, lot, dispatch, dispatch request, stock issue | Scoped |
| Sales and buyer ratings (`sales.mjs`, `buyer-ratings.mjs`) | 6 reads, 17 writes | buyer, buyer RFQ, quote revision, invoice, payment, product, rating | Scoped. **Fixed:** two retry checks (finding 2) |
| Procurement and tracking (`procurement.mjs`, `tracking.mjs`, `datalooplabs.mjs`) | 7 reads, 19 writes | supplier, RFQ, bid, order, approval, rating, shipment | Scoped. Tracking key: see below |
| Approvals, admin, notifications, chat, analytics (`governance.mjs`, `admin.mjs`, `notify.mjs`, `chat.mjs`, `analytics.mjs`) | 17 reads, 14 writes | approval, person, notification, thread, message, shared record | Scoped |
| Buyer portal (`buyer-portal.mjs`) | `/buyer/*` | invoice, quote revision, dispatch, PO | Own buyer and factory. **Fixed:** drafts (finding 1) |
| Supplier portal (`supplier-portal.mjs`, portal part of `procurement.mjs`) | `/portal/*` | RFQ, bid, order, dispatch | Own supplier and factory |
| Integration API (`integration.mjs`) | `/integration/v1/*` (token) | supplier, buyer, RFQ, quote | Refuses when there is more than one factory |
| Roll inspections (`rolls.mjs`, new) | `POST /rolls`, `GET /rolls`, `/rolls/:id`, `/rolls/:id/photos/:stop` | roll, stock batch, roll it corrects | Scoped. A batch or roll of another factory answers 404; reusing another factory's (or another person's) roll id answers 409 (section 3.9a) |

**Findings and fixes.** No route let one factory read or change another factory's record. No route let one buyer or supplier reach another's. Two smaller holes are fixed, each with a test that failed before the fix:

1. **The buyer portal showed draft quotes.** `/api/buyer/workspace` returned every quote revision of the buyer, including drafts the sales team had not sent, or had withdrawn back to draft. A draft shows its rate, credit days and internal note. A hidden newer draft also stopped the buyer approving the quote that was actually sent. The portal now returns only sent and approved revisions, which is what the withdraw route already promised ("the quotation the buyer can see now").
2. **Two retry checks ignored the factory.** Withdrawing a quote and reopening a rejected buyer first looked for an earlier identical request in the audit log, by record id and request id only. Someone in another factory who knew both ids got "done" back. No data was shown and nothing changed. Both lookups now include the factory.

**Roles (RBAC).** We checked every write route that takes a record id with a person of each role. Each route admits exactly one owning role, plus the admin with an intervention reason. Two routes are wider: everyone may use chat, and both the supervisor and the sales manager may set a material's product type. These routes are admin only: claim decisions, approvals, reopening a buyer, a buyer's credit limit, and people management. This matches section 3.3 and the owners the app shows on its correction and intervention forms.

**How it is tested** (`tests/idor.test.mjs`). A second factory is one more `workspaces` row and its people, so no schema change is needed. Factory A is filled through the API with a record of nearly every kind. Factory B then runs the following checks:
- **Staff routes:** factory B's people send 117 requests to 94 routes (roll inspections included) with factory A's ids. Every request is refused, and the answer carries only the error message. The refusal is 404, or 409 for a reused request id. A report correction that names factory A's voided report gets 422, because the voided report is looked up in factory B only. Marking factory A's notifications read answers "0 read". A snapshot of every table shows that nothing of factory A was added, changed or removed. The same requests from factory A's own people do not get 404, which proves the requests were valid.
- **Lists, dashboards and exports:** 47 reads by factory B (plus a few per role) contain none of factory A's ids (more than 100).
- **Portals:** another buyer and another supplier, in the same factory and in factory B, get 404 for buyer 1's invoice and quote, and for supplier 1's RFQ, order and dispatch, and see none of them in their workspace. Self-registration and the integration API refuse once there are two factories.
- **Roles:** the role table above.
- **Check on the tests themselves:** removing the factory filter from one lookup and from one list makes the tests fail.

**Still open before the app hosts several factories** (by design or not yet done; none of these affects the single-factory app):
- `/api/auth/people`, before sign-in, lists the names and roles of the people in *every* factory, plus the first factory's name (section 5, "Public name list"). Sign-in by name needs the factory chosen first, for example a URL or code per factory.
- Staff names are unique across all factories (`users.name_key` is `UNIQUE`, and sign-in uses the name only). So "That name is already taken" tells an admin that a name exists in another factory. Supplier and buyer portal emails are global in the same way. Changing this needs a schema change, which was out of scope.
- Portal self-registration and the integration API (fixed tokens) have no factory to scope by, so they refuse when there is more than one. They will need a token or URL per factory.
- The shipment-tracking key `DATALOOPLABS_API_KEY` is one Worker secret, but each factory's admin sets the provider's base URL. An admin of one factory could point that URL at their own server and receive the shared key. With one factory, the admin already controls the key. Before several factories: a key per factory, or pin the host in the deployment's contract.
- Request ids are global keys, so reusing another factory's id answers 409 rather than 404. The ids are random UUIDs and no other factory ever sees them, so this tells an attacker nothing in practice.
- Reviewed in the code but not sent as requests from factory B: chat photo upload and download, the legacy `/api/photos/:id`, and the QC v2 routes (`tests/qc-faults.test.mjs` already covers them). Also not sent: buyer delivery confirmation by a factory B buyer (`tests/buyer-delivery.test.mjs` covers another buyer). Scheduled jobs loop over the workspaces and pass each one's id.

### 3.11 Safe retries (new, 18 Dec 2026)

On the factory floor a phone often sends a write and loses the answer (bad signal), and the person taps again, or the
screen locks and the form comes back after the PIN. Each create route below takes the record id from the app (a random
UUID). The rule: the same id from the **same person in the same workspace** with the same values returns the stored
record and writes nothing more; the same id with other values is **409**; another person's or another factory's use of
the id is 409 (or 404 when the record it names is not in that factory) and never returns the record. The app keeps one id
per form until it is saved (`useKeptRequestId`, or the form's own kept draft), also across an idle lock, and a saved form
starts a new id. No schema change: the checks use existing columns (`created_by`, `movements.actor`, `request_hash`).

Fixed now (each has a "lost answer, sent again" test that failed before, in `tests/safe-retries.test.mjs` and
`e2e/kept-drafts.spec.ts`; the last three rows, added later the same day, have the unit tests only):

| Route | Was | Now |
|---|---|---|
| `POST /erp/dispatch` (new dispatch), `/erp/dispatch/stock-issues` | Server deduped (person included), but the app made a new id on every send, so a resend made a second request or issue | The app keeps the id until saved |
| `POST /erp/stock/queries` (stock question), `/erp/sales/quotes` (draft quotation) | Same: a new id on every send | Same fix (the quotation has no e2e test of its own) |
| `POST /erp/stock/production`, `/finish`, `/finished`, `/transfers/reverse`, `/batches/reverse`, `/erp/dispatch/dispatched/reverse` | Deduped by id, values and workspace, but another person's send with the same id got the first person's move back | Another person gets 409 (`movements.actor`) |
| `POST /api/inspections` (older inspection note) | Any send with a known id answered "saved", whatever it held; another factory's id was a 500 | Values, person and workspace are checked; anything else is 409 |
| `POST /erp/admin/users` (add a person) | The server made the id, so a resend after a lost answer was told "That name is already taken" although the person was saved | The app sends a kept id (`team.add/requestId`); the same admin (`users.created_by`) with the same name, role and starting PIN gets the person back (200). Another admin or factory gets 409. A new request for a taken name is still "already taken". The PIN is compared only while the stored PIN is still the starting PIN this request set: still temporary, the row not changed since (`updated_at = created_at`) and no `user.pin_reset`, `user.pin_changed` or `user.restored` row for the person. Otherwise every resend is 409 before any PIN check, whatever PIN it carries, so it cannot be used to test the PIN the person chose, and an admin reset (even back to the same starting PIN) closes it for good (fixed 22 Dec 2026: before, the right chosen PIN got 200, with no count, lock or audit; `tests/replay-oracles.test.mjs`) |
| `POST /api/products` (add a material) | Same: "That SKU or barcode already exists" | The app sends its form draft's id. `products` has no creator column, so the route now writes a `product.created` audit row in the same batch and a resend is matched on it (`erp_audit_events.actor_id`) plus workspace, SKU, name, barcode and type. Another person or factory gets 409 |
| `POST /api/erp/portal-access/buyers`, `/suppliers` (give portal access, 3.2b) | New route | The id becomes the login's id. The same person's resend for the same record and email gets a new starting password (the first cannot be shown again; it stops working). Another person, record, email or factory: 409, nothing returned |
| `POST /api/buyer/register`, `/api/portal/register` (buyer and supplier sign-up) | Same: "This email is already registered" | The form sends one id per opening. There is no session, so "the same person" is whoever knows the password: a resend with the same details (`request_hash` on `buyers`/`suppliers`, the column the integration sign-up already uses) and a password that matches the stored hash gets the same answer. Any other password or detail is 409 and names nothing. A new sign-up for a taken email is still "already registered". The password is compared only within **15 minutes** of the sign-up, while the account has no session, no wrong password counted and no lock (`retryable` in `server/supplier-portal.mjs`); otherwise every resend is 409 before any check, so it cannot guess passwords past the sign-in lock (fixed 22 Dec 2026; `tests/replay-oracles.test.mjs`). Honest limit: there is no "last sign-in" column, so a sign-in followed by a sign-out inside those 15 minutes leaves no trace, and a resend in what is left of the window can still check the password, limited to 10 per hour per address |

Already safe (deduped by the client's id; "person" says whether another person of the same factory gets 409):

| Route | Person checked | App keeps the id across a lock |
|---|---|---|
| Stock adjustments, stock questions, the daily report (`/erp/stock/adjustments`, `/queries`, `/reports`) | yes | yes |
| Chat messages and photos, roll inspections (`/rolls`), delivery confirmation | yes | chat retries its own queue; rolls wait on the phone |
| Payments, credit notes, payment reversal, invoice void, issue invoice (`/erp/sales/*`), buyer ratings | no (same factory and values) | yes (issue invoice: per opening) |
| Arrivals, inspections, issues, photos (`/erp/qc/lots`, `/inspections`, `/issues`, `/photos`) | no | yes (photos: per file) |
| RFQs, supplier ratings, bill of lading (`/erp/rfqs`, `/erp/suppliers/ratings`, `/rate`, `/erp/shipments`) | no | RFQ and ratings yes; bill of lading per opening |
| Corrections keyed by a request id in `erp_reversals` or the audit trail (quote withdraw, buyer reopen, rating void, RFQ reopen, bid reject undo, order cancel, approval undo, shipment correction, person restore, QC undo and cancel) | no | yes (`CorrectionForm`, `ReverseControl`) |
| Note a sale (`/erp/sales/sales`): one order per quotation revision | n/a | per opening |
| Portals: buyer RFQ, supplier bid and dispatch | own buyer or supplier | n/a |

Where "no", a colleague would need the exact id and the exact values to get the saved record back, and it is a record
of their own factory that they may read anyway; nothing is written twice. Adding a person, adding a material and the portal
sign-ups still accept a request with no id (an app version from before this change): the server then makes the id and
behaves as before. State changes (approve, hold, dispatched, delivered, decisions) are guarded by the record's status and need
no request id.

### 3.12 The admin's Security view (new, 19 Dec 2026: `server/security-log.mjs`, `src/SecurityView.tsx`)

Admins see, in one screen (`#/security`, under Records in the sidebar and in More on a phone), what the server already
records about sign-ins, PINs and approvals. It is built only on `erp_audit_events` and `users.locked_until`: no new
table, column or package. The route itself writes nothing; the few events it needed and the server did not yet record
are written by the routes where they happen (see "Recorded since 19 Dec" below).

**Route.** `GET /api/erp/admin/security?kind=all|sign-in|locks|approvals|pins&limit=1..100&before=<at>:<id>`.
- Admin only: `viewer()` with no other role, so every other role gets 403 and a half-signed-in admin (must choose a PIN) 401.
- Always the caller's own factory: every query is `workspace_id=?` from the session, never from the request. Names and
  lock state are joined on the same factory too, so an audit row that names another factory's person gets no name or lock.
- Paged newest first, at most 100 a page (default 50); the cursor is the last row's time and id, checked by pattern,
  and still filtered by factory, so a cursor built from another factory's row opens nothing. Bad limits, cursors and
  filters get 422.
- Never a PIN, hash, salt, session or raw `detail_json`: each event is a fixed list of named fields read out of the
  row (who, when, whose account, where the wrong PIN was typed, the count, lock minutes, role and name changes, which
  limit, the kind of request, the stored reasons, the kind of device, why a PIN changed, how many devices were signed
  out and why, what kind of own work was refused, how a timed lock ended). A test checks every field name and that no hash, salt, token or PIN
  appears in the answer. `Cache-Control: no-store` like every API answer (3.6).
- A summary for today (from midnight Pakistan time): sign-ins, refused own-work tries, wrong PINs at sign-in, on
  decisions and as the current PIN, locks, admin-set PINs and PIN changes, and who is locked now with the time left.

**What it lists.** Successful sign-ins and other devices signed out; wrong PINs (sign-in, decision, change-PIN, QC
check) and the locks they caused (3.1), with how a timed lock ended; refused attempts to decide one's own work; PINs set by an
admin and PINs people chose; people added, removed, restored, deactivated, reactivated, renamed or given another role;
factory and personal approval limits; tracking settings (the address that receives the tracking key); a checker
refusing a request (`approval.rejected`) and an approved request undone (`approval.undone`); and any work an admin did
in another role's place, with the reason they gave (3.4). Approvals themselves are ordinary work and stay in the audit log.
Filters: All, Sign-in (sign-ins, other devices signed out, wrong PINs at sign-in), Locks, Approvals (decision PINs,
refusals, refused own-work tries, undone approvals, limits, stepping in), PIN changes.

**Screen.** The list-and-record pattern (`SplitView`): today's counts in one sentence, the people locked now with a
"Set a new PIN" button, then each event in plain words with who, when (factory time) and "If this looks wrong": what to
check and, where the app has a fix, a link to it. A lock links to that person's PIN form in Team (`#/team/<id>/pin`,
the existing admin reset that unlocks and signs out every device); other people events open the person in Team; the
rest open the audit log. English and Urdu, names and numbers isolated inside Urdu sentences (`shared/bidi.ts`).

**Recorded since 19 Dec, for this view** (`server/security-events.mjs`, still only `erp_audit_events` and its
`detail_json`: no new table, column, migration or package). Each row names a system actor (`system:sign-in`,
`system:sessions`, `system:maker-checker`) and the person as the record, like wrong PINs, so it never counts as that
person's work in Analytics or their own history, and the view still joins names on the same factory only.

| Event | Action | Detail kept | Why it is worth it |
|---|---|---|---|
| Successful sign-in | `user.signed_in` | name, kind of device and browser family, whether the PIN must still be replaced | Shows who was in and when; a sign-in at an odd hour or from an unusual kind of phone is the first sign of a shared or guessed PIN |
| Other devices signed out | `user.signed_out_elsewhere` | how many open sessions ended, and the cause: `pin-change`, `pin-reset`, `removed`, `deactivated` | Proves a phone left signed in stopped working; counted in the same batch just before the sessions are deleted, written only when there were any |
| PIN change, forced or chosen | `user.pin_changed` gains `why`: `given` (a PIN an admin gave: a starting PIN, a reset, the seed's starting PIN), `weak` (on the weak list), `own` | A forced change is the expected end of a reset; a change nobody required is the one to ask about. Older rows have no `why` and read as "PIN changed" |
| Refused own-work decision | `approval.own_work_refused` | kind (`approval`, `inspection`, `claim`, `sample`), raised or worked on, the request type, and the record id (kept on the server, never shown) | Maker-checker (3.4) already refused it; now an admin can see someone keep trying. Written before the 403, and a failed write never turns the refusal into an error |
| Wrong PIN at sign-in or PIN change | `user.pin_failed` gains the kind of device and browser family | Says whether the guesses came from a phone or a computer |

*Volume.* Rows are kept for good (triggers refuse deletes), so repeats are collapsed: a sign-in by the same person
with the same kind of device and browser within 10 minutes writes no new row unless something happened to the account
in between (a wrong PIN, a lock, a PIN change or reset, a sign-out elsewhere, a role or status change); a refused
own-work try on the same record within 10 minutes writes one row. Each needs a valid session or PIN, so nobody outside
the factory can write them. A factory of 50 people signing in a few times a day adds a few hundred small rows a day.

*Device hint.* Only `phone`, `tablet` or `computer` and a browser family (`chrome`, `safari`, `firefox`, `edge`,
`samsung`, `opera`, `other`) are worked out from the user agent; the user agent itself (with its phone model and
versions) and the network address are never stored. The view reads them back against these fixed lists, so a stored
value outside them shows as unknown.

*A timed lock running out* is not written: the view works it out when the page loads from the lock's own row (its
minutes) and the first admin reset after it, and says "The lock ran out by itself at 10:35" or "It ended when an admin
set a new PIN". Nothing new is stored for it.

**Still not recorded, so not shown** (the screen says so under "What this screen cannot show"):
- ordinary sign-outs (pressing Sign out, or a session running out): the safe action, low value, and it would double the
  sign-in rows;
- sign-in attempts with a name that is not on the team: a name that matches nobody belongs to no factory, so filing it
  under one would be a guess that leaks once the app hosts several, and anyone on the internet can send them, so they
  could fill a table that keeps rows for good. The per-address limit in 3.1 still counts them;
- the network address or exact phone of a sign-in or wrong PIN: only the coarse device hint above;
- which device a wrong PIN on a decision or a QC check came from: those checks run inside a signed-in session, whose
  sign-in row already names the device;
- each repeat inside the 10-minute window (above).

Tests: `tests/security-events.test.mjs` (each event, the device hint, the repeat window, the read-time lock end, and
another factory never seeing them), `tests/security-log.test.mjs`, `tests/security-text.test.ts`,
`e2e/security-view.spec.ts`.

### 3.13 Bringing in the factory's lists (new, 24 Dec 2026: `server/import-lists.mjs`, `src/ImportLists.tsx`)

An admin can add the factory's existing buyers, suppliers and materials from its own spreadsheet. The spreadsheet is
untrusted input, and the import must not become a way to write many records at once or to write them twice.

- **One record per request, nothing before the press.** The browser reads the file, shows a preview and sends nothing
  until the admin presses Add. Then each row is its own request with its own request id (a random UUID), kept with the
  form's draft across an idle lock (`useKeptDraft`). A row whose answer was lost, sent again, is saved once (3.11).
- **Materials** use the existing `POST /api/products` (supervisor or purchase manager; the admin sends a fixed
  intervention reason, audited with each material). **Buyers and suppliers** had no staff route (they register on the
  portals), so there is a new one: `POST /api/erp/import/buyers` and `/suppliers`. Admin only (`viewer()`), every other
  role 403; the workspace comes from the session; the Origin check and the 64 KB body cap apply as on every POST; the
  fields are checked with the same helpers as the portals (`text`, `email`, `phone`, `website`, `categoryIds`), with
  contact details optional. A request id already used is a replay only for the same admin, factory and values (the
  stored `request_hash` and `created_by`); anything else is 409 and never returns the record. A name already in the
  factory (not archived) is 409. Names are compared by a key that ignores case, spacing, the Unicode form (NFKC) and
  the Arabic or Urdu letter variants (ي/ی, ك/ک, ه/ہ, diacritics), the same key as the preview; the name is stored as
  typed. The exact, case-insensitive check runs again inside the insert so two sends at once add it once. A save that
  fails for any other reason (a lost database connection, a failed audit or category row) is a 5xx, never "already in
  TexPilot", so the app shows the row as not added with Try again, and the same request id saves it once.
  At most 500 records per admin and kind in an hour, counted from the audit rows (no new table). Each record writes
  `buyer.imported` or `supplier.imported` with who and when. Imported buyers are `active` and suppliers `approved`:
  the admin is vouching for contacts the factory already trades with. That skips the sales or purchase manager's
  review of these records; it is listed for the owner in section 5. They have no portal account until staff give one
  (3.2b), and the portal sign-ups refuse their names, so they are never registered a second time.
- **The file is data.** At most 1 MB and 500 rows, 40 columns; workbooks (`.xlsx`, a renamed zip or OLE file) are refused
  with how to save as CSV. Every cell is cleaned before it is shown or sent: control characters and Unicode direction
  overrides are removed (a name cannot be made to read differently from what is stored), spaces are tidied, and a
  leading `=`, `+`, `-` or `@` is removed (CSV injection: a name typed by an outsider must never run as a formula when the
  owner exports it to Excel later). The server removes the direction overrides and formula signs again. Phones are rebuilt from digits, so their `+` stays;
  an extension (`ext`, `x`, `#`) and a `(0)` after the country code are left out, and a number of 10 digits or fewer with
  no `0`, `00` or `+` in front (other than a `3xx` mobile) is a problem row, not a guess. A file that is not UTF-8 is
  read as UTF-16 when it starts with that byte order mark; otherwise its Urdu letters are already lost, so Add is
  blocked and the screen says to save it as "CSV UTF-8". A name made mostly of `?` (Excel's stand-in for letters its
  code page lacks) is a problem row.
  Cells are drawn only as React text, never as HTML. The result the admin can copy is tab-separated text in which any
  cell starting with those signs gets a `'` in front, like the analytics CSV (`toCsv`).
- **Buyer, supplier and material lists bring no stock.** A materials list brings names and codes only (`e2e/import-lists.spec.ts`
  checks that no batch appears). Stock already in the store comes in separately, as opening stock (below).

**Opening stock (new, 26 Dec 2026: `server/opening-stock.mjs`, `src/OpeningStock.tsx`, `src/opening-stock-parse.ts`).**
On its first day a factory brings in what is already in its store, from the same CSV or paste flow, as the fourth choice
of "Bring in your lists" (`#/import/stock`, and a link on Stock). No schema change: it writes the existing tables only.

- **Admin only, PIN again, all or nothing.** `POST /api/erp/import/opening-stock` is admin only (`viewer()`, every other
  role 403) and asks for the decision PIN (`decisionPin`, the same counted check and lock as sign-in; `PIN_DECISIONS` in
  the app opens the PIN sheet; Cancel saves nothing). Unlike the other lists the whole list is **one request and one
  database batch**: either every row is saved or none is. A failure that is not one of the refusals here is a 5xx and
  saves nothing; the app says "nothing is confirmed" and Try again sends the same list with the same request id.
- **Safe to send again.** One request id per list (kept with the draft across an idle lock). It is the record id of the
  import's audit row: the same admin, factory and rows get the first answer back (200) and nothing is written; another
  admin, another factory or other rows with that id are 409 and never get the result. A guard inside the batch stops two
  sends at the same moment.
- **Once per material.** A material that already has any batch in the factory is refused (409 `HAS_STOCK`), checked
  before the batch and again inside it, so two imports of one material at once save one. Batches are only ever created
  together with their first movement, so this is "the material already has stock history"; checking batches rather than
  movements also means an opening batch can never clash with an older empty one. A material's rows must therefore all be
  in one list; later changes are a supervisor's reasoned stock adjustment like any other correction (and count as one).
  The app shows such rows as skipped before sending.
- **No clash with a delivery waiting for inspection** (review fix, 26 Dec 2026). A delivery registered for inspection
  becomes a batch named by its lot reference when it is accepted. An opening batch of the same material with that name
  would make the acceptance fail for good, so the import is refused (409 `LOT_REFERENCE`, checked before and inside the
  batch) and the admin names the batch differently. "Waiting" here means any delivery of that material not yet received
  into stock, a rejected one included (it can still be accepted later). The preview reads exactly that list from
  `GET /api/erp/import/opening-stock` (admin only, the deliveries of materials with no stock yet, review fix 27 Dec 2026:
  it knew only the deliveries still waiting, so a rejected delivery's reference passed the preview and was refused on
  Add), flags such a batch and names a batch without one around them (OPENING-2, …). The request id is compared in small letters, so the id sent in
  capitals is the same id (409, or the first answer back), never a failed batch that Try again cannot fix.
- **Marked, and not counted as anything else.** Each row is one approved batch (no source, `inventory_type` raw or
  finished), one `receive` movement and its delta, written set-based (`openingQueries` in `server/stock-ledger.mjs`,
  through `json_each`, a fixed handful of statements for any number of rows). The movement's `request_hash` starts
  `source:opening:<import id>:`; that marks it: the batch history, History and Recent activity say "Opening stock" and
  "Before TexPilot"; the workspace marks each opening batch with when and by whom it came in (`opening_at`,
  `opening_by`, read through that movement, so it holds past the latest 100 movements), and the batch page and the
  Stock list call it "Opening stock" instead of "QC approved", say who brought it in and when, and name no inspection
  step (review fix 27 Dec 2026: it was never inspected in TexPilot); Home's "Last 7 days" counts it neither as received nor as passed QC, and the batch page offers no
  Reverse (it is not a finished-batch entry). It writes no purchase receipt, QC arrival, sale, dispatch, approval request
  or `inventory_adjustments` row, so it is not a delivery, a sale or a write-off: the 24-hour adjustment total (3.4),
  Analytics' adjustments and the supplier figures never see it. Analytics' stock on hand does include it, because it is.
  Analytics' stock age does not guess its age (review fix 27 Dec 2026; it used to count from the import day, so
  years-old yarn read "under 30 days"): TexPilot keeps no arrival date for it, so opening stock has its own bucket,
  "Opening stock, age unknown", is left out of "oldest" and "under 60 days", and its CSV row says the age is not known.
  A reasoned stock adjustment, also a receive movement (`source:<adjustment id>`), is not a delivery either: Home's
  "Last 7 days" counts it neither as received nor as passed QC.
- **Approved stock.** Opening batches are `approved`, ready for production and dispatch: the admin vouches for stock the
  factory already uses (listed for the owner in section 5). Raw or finished per row or for the whole list; stock still in
  production cannot come in (it is a problem row).
- **Location and unit cost** are optional. TexPilot has no column for either, so they are kept as the movement's note
  ("Godown 2 · PKR 450.00/kg") and the cost is counted in the audit row; nothing values stock by them.
- **Rate limit and size.** At most 500 rows in one import and 500 rows per admin in an hour (counted from the audit rows,
  before the batch and again inside it, so two imports at the same moment cannot pass it together; review fix 26 Dec);
  the 64 KB body cap still applies, and the app says before sending when a list must be split (keeping a material's rows
  together).
- **Audited once per import:** `stock.opening_imported` with who, when, how many rows and materials, the kg raw and
  finished, cartons, cones, how many rows had a cost and the kg per material. The PIN is never stored or audited.
- **The file is read strictly.** Same reading as the other lists (UTF-8 or UTF-16 with its byte order mark, code-page
  files blocked, cleaned cells, formula signs and direction overrides removed again by the server). A quantity is read
  only when it has one meaning: `1,250` and `1,25,000` are grouping, `12.5` is a decimal, Urdu digits are read; `12,5`,
  `1.250,5`, `1.234.567` and Excel's short form `1.2E+05` are problems, never a guess; `1.250 kg` is read as a decimal and
  the preview says so. A minus sign is never cleaned away (a negative quantity is a problem). Units: kg, grams, tonnes and
  lb (converted, said so); bags, rolls and metres are not weights and are problems. A unit in the quantity column's
  name is the unit of its numbers ("LBS", "Weight (lbs)", "Closing stock (MT)"; review fix 26 Dec 2026: they were read
  as kg, 2.2 or 1000 times off), and a column named in bags, metres or a pack size ("Stock (10 lb bags)") is a problem
  unless the row writes its own unit; the same holds for a cost column named per bundle or per 10 lb. Materials are matched by code, else
  by name with the same name key as the other lists; a code and name that disagree, or a name two materials share, is a
  problem. Rows of materials not in TexPilot block the send until the admin ticks "Leave these rows out" (or brings the
  materials in first; the stock list is kept). Any problem row blocks the send: a material left out now could not take
  opening stock later.

Tests: `tests/import-lists.test.mjs` (roles, replay, another admin or factory, names, letter variants and races, a
failed save as a 5xx, formula signs, the hourly limit), `tests/import-lists-parse.test.ts` (phones, encodings, names
the server keys the same), `e2e/import-lists.spec.ts` (a dropped answer and an idle lock, then Try again: each buyer
once; a server error is Try again; a code-page file blocks Add; a non-admin has no entry and gets 403).
Opening stock: `tests/opening-stock.test.mjs` (batches, movements and audit totals; no adjustment, receipt or QC rows;
Analytics; roles and PIN; replay, another admin or factory; a material with stock refuses the whole list; two at once;
a failed batch saves nothing, a mock failure and a real mid-batch failure; row checks and formula signs; the hourly
limit; not in the 24-hour adjustment total; production from it; no batch reversal; the id in capitals; a batch named
like a delivery waiting for inspection; two imports at once against the hourly limit), `tests/opening-stock-parse.test.ts`
(numbers, units, costs, stages, columns, the preview), `tests/home-week.test.ts` (not received), and
`e2e/import-lists.spec.ts` (from Stock with a skipped, an unknown and a problem row, PIN Cancel then PIN, the batch
history; all or nothing and a lost answer sent again once; in Urdu on a phone; a non-admin gets 403).

## 4. What changed for people, and how it is deployed

**At the next sign-in on the live app:**
- Everyone keeps their name and current PIN, and they still work.
- Their PIN hash is silently upgraded to PBKDF2.
- Three groups see "Choose your own PIN" first: seed admins still on the starting PIN, anyone whose PIN was set or reset by an admin through the new code, and anyone whose PIN is on the weak list.
- Sessions that are already open stay open. The forced change happens at the next sign-in.

**No database migration.** Everything uses existing columns: `pin_salt` carries the `temp$`/`own$` marker, `pin_hash` carries the `pbkdf2-sha256$…` format, and the IP throttle uses `portal_rate_limits`. The code works on the current live database as it is.

**The preview and the live app share one database.** The live app runs older code that only understands the old hash format. If the preview wrote PBKDF2 hashes, anyone signing in on the preview would be locked out of the live app. So the preview is uploaded with `--var PIN_HASH_UPGRADE:off` (`.github/workflows/preview.yml`). It verifies both formats but keeps writing the old one, so the old live app can read it. The temporary-PIN marker is compatible both ways. Once the live app runs this code, remove that flag.

**Rollback warning.** After the live app has upgraded people's hashes, rolling the live Worker back to a version from before this change would stop those people signing in. Roll forward instead, or deploy with `PIN_HASH_UPGRADE=off` first.

**CPU.** PBKDF2 adds about 20 ms of CPU per sign-in. The supplier and buyer portals already do the same work in production. If the Workers plan's CPU limit is ever hit, `PIN_HASH_ITERATIONS` (10,000 to 100,000) lowers the cost without a code change.

## 5. Decisions for the owner

- **Single admin on shift.** Maker-checker has no bypass. If only one admin is working, their own requests wait for another admin. A "break-glass" exception would need its own audit and alert design.
- **Hard lock trade-off.** Someone who knows a colleague's name can lock that account by entering 50 wrong PINs. This is the price of stopping guessing. An admin reset fixes it. If **every** admin is hard-locked, the owner has to clear `locked_until` in the D1 database directly. The same holds for wrong PINs typed in the decision PIN sheet on a phone someone left signed in; every admin now gets a notice when that happens.
- **Remove the preview flag** once the live app runs this code.
- **Public name list.** `/api/auth/people` shows names and roles to anyone, so the sign-in screen can show name tiles. This makes names public. The PIN and the lockout carry the security.
- **Release signatory** on dispatch documents is a typed name, not a signature.
- **Lists brought in by an admin (3.13)** come in as active buyers and approved suppliers, without the sales or purchase
  manager's review. If the owner prefers that review, the import can add them as pending instead (a small change in
  `server/import-lists.mjs`); each would then be approved one by one.
- **Opening stock brought in by an admin (3.13)** comes in approved, ready for production and dispatch, without a
  supervisor's count or a QC check, and once per material. If the owner wants a second person, the import could park as
  an approval request instead (it would need an approval type and screen); a mistake is corrected today with a reasoned
  stock adjustment, which the 24-hour limit sends to another admin when it is large.
- **Portal logins the factory gives (3.2b).** Chosen here, and easy to change back: (1) a starting password lasts
  7 days (`STARTING_VALID_MS` in `server/supplier-portal.mjs`); (2) staff may give a new starting password while the
  company has not chosen its own (needed for a lost answer, since the first cannot be shown again), but never touch a
  password the company chose; (3) the sign-up refuses only names of active buyers and approved suppliers, not pending
  or suspended ones; (4) a suspended company keeps its login (suspending already ends its sessions and the portal
  shows "not active"). There is still no "forgot password" for portals: a company that forgets the password it chose
  needs a reset path of its own, which would need the owner's decision (for example an admin-only reset that turns
  the login back into a starting password).
- **Known limit: open dispatches hold stock (22 Dec 2026), closed by a reasoned cancel once migration 0036 is applied.** A pending, approved or on-hold dispatch reserves its batch's finished stock until it ships (`server/dispatch.mjs`). The sales manager (or an admin, with an intervention reason) may now cancel a pending or on-hold dispatch with a reason and the PIN again (`POST /api/erp/dispatch/cancel`; audited, the dispatch clerks are told, idempotent by request id); a cancelled dispatch claims no stock or order quantity and can never be approved, held, re-requested or loaded. An approved dispatch still cannot be cancelled (send a hold notice). Until `drizzle/0036_dispatch_cancellations.sql` is applied to the live D1 the cancel route answers 503 `CANCEL_NOT_READY` and the limit stands as before. It never crosses factories (all checks are scoped by workspace). `tests/dispatch.test.mjs` ("a held dispatch still claims its stock") and `tests/dispatch-cancel.test.mjs` record the behaviour; plan `.orca/DISPATCH_CANCEL_PLAN.md`.

## 6. Next steps (not done)

1. **Pepper**: an HMAC of the PIN with a Worker secret before PBKDF2. A stolen database alone would then be useless for PINs.
2. ~~**PIN re-entry** before approvals outside QC v2~~: done for the four maker-checker decisions and for the dispatch approval and stock-issue decisions (section 3.4).
3. ~~**Idle auto-lock**~~ and ~~**Change PIN**~~: done (section 3.1). Open forms and their typed values now survive an idle lock for the same person (section 3.1).
4. ~~**Alert admins** when an account locks, and keep a log of failed sign-ins~~: done (section 3.1). Not logged: sign-in attempts with a name that does not exist.
5. **6-digit PINs** for admins.
6. **Cloudflare rate-limiting rules** at the edge, in front of the Worker.
7. ~~A deeper **IDOR audit**~~: done (section 3.10). Every route was reviewed and tested with a second factory, and two holes were fixed. Before the app hosts several factories, the items under "Still open" in 3.10 remain: the public name list across factories, global names and emails, per-factory portal tokens and the shared tracking key.
8. ~~Add security headers (`nosniff`, `Cache-Control: no-store`) to the JSON API answers too~~: done (section 3.6).

## 7. Tests

`tests/security.test.mjs` covers:
- PBKDF2 storage, legacy verification, the upgrade and the preview switch;
- the weak-PIN rules;
- the forced change (half-session refused everywhere, the change rules, other devices signed out);
- admin-set PINs;
- lockout (name variants, parallel guesses, escalation, hard lock, admin reset);
- the IP limit;
- maker-checker on inspections and approvals;
- PIN re-entry on all six decision routes (missing, malformed, wrong and right PIN; nothing decided without it; no PIN in the audit trail): the four maker-checker routes, and approving and holding a dispatch, accepting a stock issue with a correction (no stock moves without the PIN), accepting one that waits for an admin (nothing parked without it) and rejecting one; and its lock (wrong decision PINs lock the account, the right PIN is refused while locked, sign-in is locked too);
- wrong PINs and locks in the audit trail, and the lock notice to every admin;
- the headers file, and `nosniff` plus `no-store` on every JSON API answer (including the scanner pass-through's refusals and answers);
- the scanner pass-through.

`tests/idor.test.mjs` covers record ownership with a second factory (section 3.10): factory A's ids are refused on every staff route that takes one, and nothing of factory A changes. Factory B's lists and exports show none of factory A's records. Buyers and suppliers cannot reach each other's records. Drafts stay out of the buyer portal, and each write route admits its owning role only.

`tests/safe-retries.test.mjs` covers safe retries (section 3.11): a send repeated after a lost answer writes once, and other values, another person or another factory get 409 and never the record. `e2e/kept-drafts.spec.ts` sends a new dispatch, a stock issue and a stock question whose answer is lost, locks the phone, and checks that the second send carries the same id and saves once.

`tests/replay-oracles.test.mjs` covers the 22 Dec 2026 review fixes (3.1, 3.11): once a person has chosen their own PIN, or an admin has reset it (even to the starting PIN), an "add person" resend is 409 for the right PIN and any other, and counts nothing against them; an admin's own PIN is refused on the Team route, while another admin's reset and My profile > Change PIN still work; a buyer or supplier sign-up resend is 409 once the account is locked, has a wrong password counted, has signed in, or is older than 15 minutes, and still 200 right after signing up.

`tests/security-log.test.mjs` covers the Security view's route (section 3.12): an admin sees wrong sign-in PINs, the lock and who is locked now, and the reset clears it; no PIN, hash, salt, session or raw detail leaves the route and only the named fields do; every other role gets 403 for every filter and a half-signed-in admin 401; a second factory's events, names and locks never appear, on any filter, page or crafted cursor; each filter picks its events; pages are newest first with no overlap or gap, and bad limits, cursors and filters get 422. `tests/security-text.test.ts` covers the plain English and Urdu words. `e2e/security-view.spec.ts` makes five wrong-PIN sign-ins, then the admin opens Security from More, reads the counts, filters to locks and follows the lock's link to the PIN form in Team; the same screen in Urdu; and a non-admin is sent Home, has no Security in More and gets 403 from the route.

`tests/portal-access.test.mjs` and `e2e/portal-access.spec.ts` cover portal logins the factory gives (3.2b); `tests/portal-reset.test.mjs` and the same e2e spec cover the admin's reset of a forgotten portal password (3.2c).

`tests/idle-lock.test.ts` covers the idle lock with fake timers: the countdown, activity, never during a scan or upload, a phone that wakes late, a stale or future stored time, and the write tracker.

`tests/approvals.test.mjs` and `tests/rbac.test.mjs` cover approvals and roles; every test that decides sends the fixture PIN (`PIN` in `tests/portal-fixture.mjs`). `e2e/inventory.spec.ts` drives the "Choose your own PIN" screen in a real browser, `e2e/procurement.spec.ts` drives the decision PIN sheet (a wrong PIN, then the right one), and `e2e/dispatch-pin.spec.ts` drives it on a stock-issue decision (Cancel and a wrong PIN decide nothing, the right PIN decides). The dispatch approval has no e2e because the test database has no sale order; the server tests cover it.
