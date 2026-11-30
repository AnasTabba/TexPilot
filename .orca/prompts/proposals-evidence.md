You are a READ-ONLY code investigator. Do not modify, create or delete any file. Do not run git commands other than git log/show/diff. Do not run npm, wrangler or any server.
Repo: /Users/zuhairmerchant/TexPilot/yarnflow (server in server/, SQL migrations in drizzle/, client in src/). Read /Users/zuhairmerchant/TexPilot/.orca/PROPOSALS.md.
For each proposal P1–P5 report the CURRENT behaviour with evidence (path:line + one-line quote):
P1/B2: Can a lot be approved for production/dispatch with no inspection record? (server/quality.mjs, server/qc-store.mjs, server/stock.mjs, drizzle/0000_inventory.sql triggers, report decide route)
P2/B3: Which server routes reverse a stock movement, and what checks do they make (balance, downstream dispatch/invoice)? (server/stock.mjs, stock-ledger.mjs, inventory.mjs)
P3/B4: Can the same user (incl. admin via interventionReason) submit and accept an inspection report? Minimum length of the intervention reason? (server/erp-utils.mjs role(), report acceptance code)
P4/R1: How are PINs stored/verified; any uniqueness rule between users' PINs; lockout rules? (server/auth.mjs, server/inventory.mjs authRoute)
P5/R2: How is a role changed in server/admin.mjs; is it audited?
Output markdown: one section per proposal with "Current behaviour", "Evidence", "Audit finding: Confirmed / Partially / Not confirmed".
