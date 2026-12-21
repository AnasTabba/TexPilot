import { test } from "node:test";
import assert from "node:assert/strict";
import { scanRollPhoto } from "../src/scanner/roll/roll-scan.ts";
import { chosenFabric, cleanFabric, FABRIC_KEY, fabricChoices, fabricLabel, fabricLabelUr, rememberFabric, savedFabric } from "../src/scanner/fault-fabric.ts";

const jpeg = (name: string) => new File([new Uint8Array([255, 216, 255])], name, { type: "image/jpeg" });

async function withFetch(handler: typeof fetch, run: () => Promise<void>) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { await run(); } finally { globalThis.fetch = original; }
}

/** A stand-in for the phone's localStorage. */
function withStorage(run: (store: Map<string, string>) => void) {
  const store = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) },
  });
  try { run(store); } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

test("A roll photo sends the roll's fault fabric, and checks the whole photo", async () => {
  const forms: FormData[] = [];
  await withFetch(async (url, init) => {
    assert.equal(url, "https://model.example/api/v1/scan");
    forms.push(init?.body as FormData);
    return Response.json({ detail: "stop here" }, { status: 422 });
  }, async () => {
    await assert.rejects(scanRollPhoto("https://model.example", jpeg("r.jpg"), "denim-3x1"));
    await assert.rejects(scanRollPhoto("https://model.example", jpeg("r.jpg"), null));
    await assert.rejects(scanRollPhoto("https://model.example", jpeg("r.jpg"), undefined));
  });
  assert.deepEqual(forms.map((f) => f.get("fault_fabric")), ["denim-3x1", null, null]);
  assert.deepEqual(forms.map((f) => f.get("flat_fabric")), ["true", "true", "true"]);
  assert.ok(forms.every((f) => f.get("label_image") === null && f.get("label_text") === null));
});

test("The single scan and roll setup share one remembered choice, under the existing key", () => {
  withStorage((store) => {
    assert.equal(savedFabric(), null);
    rememberFabric("wfdd__grey_cloth");
    assert.equal(store.get(FABRIC_KEY), "wfdd__grey_cloth");
    assert.equal(FABRIC_KEY, "yf-scanner-fault-fabric");
    assert.equal(savedFabric(), "wfdd__grey_cloth");
    rememberFabric(null);
    assert.equal(savedFabric(), null);
  });
});

test("A choice is offered only with two or more fabrics, and a name the scanner dropped reads as Auto", () => {
  assert.deepEqual(fabricChoices(null), []);
  assert.deepEqual(fabricChoices({ fabrics: ["denim-3x1"], default: null }), []);
  const choices = fabricChoices({ fabrics: ["denim-3x1", "pk-lawn"], default: null });
  assert.deepEqual(choices, ["denim-3x1", "pk-lawn"]);
  assert.equal(chosenFabric(choices, "pk-lawn"), "pk-lawn");
  assert.equal(chosenFabric(choices, "silk"), null);
  assert.equal(chosenFabric(choices, null), null);
  assert.equal(chosenFabric([], "pk-lawn"), null);
});

test("A fabric name kept on a roll is checked the scanner's way; anything else is Auto", () => {
  assert.equal(cleanFabric("denim-3x1"), "denim-3x1");
  assert.equal(cleanFabric("../etc"), null);
  assert.equal(cleanFabric(""), null);
  assert.equal(cleanFabric(4), null);
  assert.equal(cleanFabric(undefined), null);
  assert.equal(fabricLabel("wfdd__grey_cloth"), "Grey cloth");
  assert.equal(fabricLabel("denim-3x1"), "Denim 3/1");
  assert.equal(fabricLabel("pk-khaddar-plain"), "Khaddar plain");
  assert.equal(fabricLabel("pk"), "Pk");
  // Urdu word by word, or nothing (the pill then keeps the English name rather than mixing the two).
  assert.equal(fabricLabelUr("plain_poplin"), "سادہ پاپلن");
  assert.equal(fabricLabelUr("denim-3x1"), "ڈینم 3/1");
  assert.equal(fabricLabelUr("wfdd__grey_cloth"), "گرے کپڑا");
  assert.equal(fabricLabelUr("mvtec__carpet"), null);
});
