# Yarnflow

The factory app for yarn and fabric stock, production, quality, sales and dispatch. Everyone signs
in with a name and a 4-digit PIN; data lives in the shared Cloudflare D1 database `yarnflow-db`.
English and Urdu, phone and desktop.

## Run locally

```sh
npm install
npm run dev
```

Open the local URL printed by Vite. **Yarnflow Factory** opens at `/` and **TexPilot Scanner**
opens at `/scan`. Both use the same name, four-digit PIN and sign-in session. For local PIN sign-in
and inventory, run `YARNFLOW_SEED_PIN=2468 npm run api:dev` in a second terminal to seed a new local
SQLite database. Use a local PIN of your choice.

## What is in it

- **Stock:** materials, batches, receiving, stage transfers, holds, dispatch and reversals with a
  reason. Balances are checked before dispatch or reversal.
- **Quality:** incoming-fabric QC wizard (a supervisor checks every result), batch inspections and optional TexPilot evidence. Scan a batch's barcode from Stock to look it up.
- **Buying and selling:** price requests to suppliers, purchase orders, sales orders, invoices,
  buyer and supplier portals, shipment tracking.
- **Team:** roles, permissions, chat, notifications.

Design rules are in [`DESIGN.md`](DESIGN.md) ("Denim": white cards, one deep indigo, status colour
only with an icon and a word). Product scope is in [`PRODUCT.md`](PRODUCT.md).

## TexPilot scanner

For cutting, choose **Flat fabric for cutting** before analysis. The planner uses verified
measurements to compare two layouts for a single rectangular remnant. It exports the selected
positions and review decisions locally. See the [demo setup](../README.md#quick-start) and
[factory trial plan](../.orca/HANDOFF.md#what-to-do-next).

Photograph a garment or fabric, optionally with its care label, to see the garment, fabric,
composition, finish and fault check with its heat map. TexPilot asks for a new photo when it
finds no fabric. Use Yarn count to measure a close-up fabric scan against a scale.

With the scanner running at `http://127.0.0.1:8000`, `npm run dev` forwards scanner requests to it.
Change the target with `TEXPILOT_API_URL=http://127.0.0.1:PORT`. The published app reaches the
scanner through the Worker secret `TEXPILOT_API_URL` (see `../scanner/deployment/README.md`).
Endpoints: `GET /api/v1/model`, `POST /api/v1/scan`, `POST /api/v1/spec` (yarn count).

## Verify and deploy

```sh
npm test               # unit tests
npm run test:e2e       # Playwright, builds against dist/: run npm run build first
npm run build
npm run deploy:cloudflare
```

Never write test entries to the live ledger.
