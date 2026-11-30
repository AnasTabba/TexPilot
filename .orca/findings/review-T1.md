
codex
1. **High — newly blocked action / validation race:** [src/stock-validation.ts:83](/Users/zuhairmerchant/TexPilot/yarnflow/src/stock-validation.ts:83). Adjustment removal is blocked using the client’s cached balance. If a removal succeeds but its response is lost, the next workspace refresh reduces that balance and prevents retrying the same request ID. The server accepts that retry: [server/stock.mjs:312](/Users/zuhairmerchant/TexPilot/yarnflow/server/stock.mjs:312) checks for an existing adjustment **before** checking stock. Concurrent stock additions can also make this cached check stricter than the server.

2. **Medium — stricter production validation:** [src/ToProduction.tsx:30](/Users/zuhairmerchant/TexPilot/yarnflow/src/ToProduction.tsx:30), [src/stock-validation.ts:139](/Users/zuhairmerchant/TexPilot/yarnflow/src/stock-validation.ts:139). A note such as `"Shift complete\n"` now blocks Review. Submission trims the note at line 40 and sends `"Shift complete"`, which the production/finish handlers accept at [server/stock.mjs:233](/Users/zuhairmerchant/TexPilot/yarnflow/server/stock.mjs:233) and line 268. Validate the value actually submitted.

3. **Medium — custom validation errors lack field associations:** [src/forms.tsx:62](/Users/zuhairmerchant/TexPilot/yarnflow/src/forms.tsx:62). Entering `--50` produces a summary error, but the text input passes native validity, so `Field` leaves `aria-invalid=false` and provides no associated error description. Focus remains on Submit; the summary has no links to affected controls. Screen-reader users revisiting the field cannot discover its error there.

Business-logic/schema/auth edits: **none found**. Batch **Reverse availability is unchanged** from `git show HEAD:yarnflow/src/LiveApp.tsx`: the same `reversible` predicate and rendering condition remain, including transfers after dispatch.

Other functional regressions: **none found**. New Urdu/RTL, untranslated-string or touch-target defects: **none found**.

`npm test` did not pass in this sandbox: tests encountered `EPERM` creating temporary directories. No files were changed.

NEEDS FIXES
hook: Stop
hook: Stop Completed
