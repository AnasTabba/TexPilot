import { test } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeMaterial,
  calibrateWeave,
  fabricRefused,
  listFabrics,
  parseFaultFabrics,
  roughScaleMissing,
  ScanError,
} from "../src/scanner/scanner-client.ts";

const jpeg = (name: string) => new File([new Uint8Array([255, 216, 255])], name, { type: "image/jpeg" });

async function withFetch(handler: typeof fetch, run: () => Promise<void>) {
  const original = globalThis.fetch;
  globalThis.fetch = handler;
  try { await run(); } finally { globalThis.fetch = original; }
}

test("Fabric list: names the scanner could not have meant are dropped, and a stale default is ignored", () => {
  assert.deepEqual(
    parseFaultFabrics({ fabrics: ["denim-3x1", "../x", "wfdd__grey", 4, "denim-3x1", ""], default: "gone" }),
    { fabrics: ["denim-3x1", "wfdd__grey"], default: null },
  );
  assert.deepEqual(parseFaultFabrics({ fabrics: ["a", "b"], default: "b" }), { fabrics: ["a", "b"], default: "b" });
  assert.throws(() => parseFaultFabrics({ fabrics: "denim" }), ScanError);
  assert.throws(() => parseFaultFabrics(null), ScanError);
});

test("Fabric list: an older scanner without the route is an error, so the app offers no choice", async () => {
  await withFetch(async (url) => {
    assert.equal(url, "https://model.example/api/v1/fabrics");
    return Response.json({ detail: "Not Found" }, { status: 404 });
  }, async () => {
    await assert.rejects(listFabrics("https://model.example"), ScanError);
  });
});

test("A scan sends fault_fabric only when one is chosen", async () => {
  const sent: (FormDataEntryValue | null)[] = [];
  await withFetch(async (_url, init) => {
    sent.push((init?.body as FormData).get("fault_fabric"));
    return Response.json({ detail: "stop here" }, { status: 422 });
  }, async () => {
    await assert.rejects(analyzeMaterial("https://model.example", jpeg("f.jpg"), null, "", undefined, true));
    await assert.rejects(analyzeMaterial("https://model.example", jpeg("f.jpg"), null, "", undefined, true, "denim-3x1"));
  });
  assert.deepEqual(sent, [null, "denim-3x1"]);
});

test("A refused fabric and a missing rough width are told apart from a bad photo", () => {
  assert.ok(fabricRefused(new ScanError("invalid-image", "unknown fault_fabric 'silk'; this scanner knows: denim")));
  assert.ok(!fabricRefused(new ScanError("invalid-image", "The photo could not be read.")));
  assert.ok(roughScaleMissing(new ScanError("invalid-image", "give approx_frame_width_mm (rough photo width on the cloth) or expected_mm_per_px")));
  assert.ok(!roughScaleMissing(new ScanError("invalid-image", "approx_frame_width_mm must be 1 to 10000")));
  assert.ok(!roughScaleMissing(new ScanError("server", "give approx_frame_width_mm")));
});

test("Weave calibration sends the rough photo width in mm", async () => {
  const forms: FormData[] = [];
  await withFetch(async (url, init) => {
    assert.equal(url, "https://model.example/api/v1/roll/calibrate-weave");
    forms.push(init?.body as FormData);
    return Response.json({ mm_per_px: 0.1, rel_uncertainty: 0.02, image_px: [4000, 3000], frame_mm: [400, 300], source: "weave", cross_checked: true, skew_deg: 0 });
  }, async () => {
    await calibrateWeave("https://model.example", jpeg("w.jpg"), { ends: 72, picks: 48, approxWidthMm: 600 });
    await calibrateWeave("https://model.example", jpeg("w.jpg"), { ends: 72 });
  });
  assert.equal(forms[0].get("approx_frame_width_mm"), "600");
  assert.equal(forms[0].get("ends_per_inch"), "72");
  assert.equal(forms[1].get("approx_frame_width_mm"), null);
});
