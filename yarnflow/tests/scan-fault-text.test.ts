import assert from "node:assert/strict";
import { test } from "node:test";
import { faultHeadline } from "../src/scanner/scan-fault-text.ts";

const base = { score: 0.4, is_fault: false, threshold: 0.5, heatmap_png_b64: null, model_version: "f", skipped_reason: null };

test("self-relative, no fault: asks for a look, never says no fault found", () => {
  const h = faultHeadline({ ...base, reference: "self_relative" });
  assert.equal(h?.tone, "check");
  assert.equal(h?.en, "Fabric unlike the fabrics the fault check learned. Marked spots are only unusual areas: check by eye.");
  assert.ok(!h?.en.includes("No fabric fault found"));
});

test("self-relative, fault: unusual area", () => {
  const h = faultHeadline({ ...base, is_fault: true, reference: "self_relative" });
  assert.equal(h?.tone, "check");
  assert.match(h!.en, /^Unusual area marked\. Fabric unlike the fabrics the fault check learned: check by eye\.$/);
});

test("trained or missing reference keeps today's wording", () => {
  for (const reference of ["trained", undefined, null] as const) {
    const ok = faultHeadline({ ...base, reference });
    assert.deepEqual([ok?.tone, ok?.en], ["pass", "No fabric fault found"]);
    const bad = faultHeadline({ ...base, is_fault: true, reference });
    assert.deepEqual([bad?.tone, bad?.en], ["flag", "Possible fabric fault: look at the marked area"]);
  }
});

test("skipped or missing fault hides the block", () => {
  assert.equal(faultHeadline({ ...base, skipped_reason: "garment too small" }), null);
  assert.equal(faultHeadline(null), null);
  assert.equal(faultHeadline(undefined), null);
});

test("every headline has Urdu", () => {
  for (const reference of ["trained", "self_relative", undefined] as const)
    for (const is_fault of [true, false]) assert.ok(faultHeadline({ ...base, is_fault, reference })!.ur.length > 0);
});

test("Urdu uses plain trade wording", () => {
  const all = ["trained", "self_relative"].flatMap((reference) => [true, false].map((is_fault) => faultHeadline({ ...base, is_fault, reference: reference as "trained" | "self_relative" })!.ur)).join(" ");
  assert.ok(!all.includes("جانچ سیکھی گئی"));
  assert.ok(all.includes("جانچنے والا ماڈل سکھایا گیا"));
});

// ---- The plain verdict (scanner fault_verdict.py), with older scanners left as they were ----
import {
  FABRIC_TYPE_UNSURE,
  HINT_LINE,
  fabricTypeName,
  fabricTypeLine,
  faultVerdict,
  foundByText,
  hintSentence,
  retakeText,
  structureText,
} from "../src/scanner/scan-fault-text.ts";

const UNFAMILIAR =
  "This fabric is unlike the ones the fault model was trained on, so the photo was checked against itself. That finds holes and spots well; a faint stain or a single missing yarn can be missed.";

test("no verdict field: an older scanner, faultVerdict stays out of the way", () => {
  assert.equal(faultVerdict({ ...base, reference: "self_relative" }), null);
  assert.equal(faultVerdict(null), null);
  assert.equal(faultVerdict({ ...base, verdict: "something_new" as never }), null);
});

test("clean unfamiliar fabric: no faults found, fairly sure, never 'check by eye'", () => {
  const v = faultVerdict({
    ...base, reference: "self_relative", verdict: "no_fault",
    verdict_text: "No faults found. Every part of the cloth looks like the rest of it.",
    confidence: "medium", retake_reasons: [], verdict_note: UNFAMILIAR,
  })!;
  assert.equal(v.code, "no_fault");
  assert.deepEqual(v.headline, { en: "No faults found.", ur: "کوئی خرابی نہیں ملی۔" });
  assert.equal(v.detail?.en, "Every part of the cloth looks like the rest of it.");
  assert.equal(v.detail?.ur, "کپڑے کا ہر حصہ باقی کپڑے جیسا ہے۔");
  assert.equal(v.confidence?.en, "Fairly sure");
  assert.equal(v.note?.en, UNFAMILIAR);
  assert.notEqual(v.note?.ur, UNFAMILIAR, "the known note has Urdu");
  const all = JSON.stringify(v);
  assert.ok(!/by eye|آنکھ سے/i.test(all));
});

test("clean trained fabric: very sure, no detail line", () => {
  const v = faultVerdict({ ...base, reference: "trained", verdict: "no_fault", verdict_text: "No faults found.", confidence: "high" })!;
  assert.equal(v.confidence?.ur, "پورا یقین");
  assert.equal(v.detail, null);
  assert.equal(v.note, null);
});

test("retake: each reason becomes its exact fix, in both languages", () => {
  const v = faultVerdict({
    ...base, verdict: "retake", verdict_text: "The photo is too dark. Take it in brighter light.",
    retake_reasons: [
      "The photo is too dark. Take it in brighter light.",
      "The photo is blurred. Hold the phone still and tap the cloth to focus.",
      "The cloth is too far away. Move closer so the cloth fills most of the photo.",
    ],
  })!;
  assert.equal(v.code, "retake");
  assert.deepEqual(v.reasons.map((r) => r.en), [
    "Too dark. Move to brighter light.",
    "Blurred. Hold the phone still and tap the cloth to focus.",
    "Too far away. Move closer so the cloth fills most of the photo.",
  ]);
  assert.ok(v.reasons.every((r) => r.ur && r.ur !== r.en));
  assert.equal(retakeText("The photo is too bright or has glare. Turn off the flash and avoid direct light on the cloth.").en,
    "Too bright or shiny. Turn off the flash and keep direct light off the cloth.");
});

test("an unknown retake reason is kept as the server wrote it", () => {
  const v = faultVerdict({ ...base, verdict: "retake", verdict_text: "Wipe the lens.", retake_reasons: ["Wipe the lens."] })!;
  assert.deepEqual(v.reasons, [{ en: "Wipe the lens.", ur: "Wipe the lens." }]);
  const w = faultVerdict({ ...base, verdict: "retake", verdict_text: "Wipe the lens." })!;
  assert.deepEqual(w.reasons.map((r) => r.en), ["Wipe the lens."]);
});

test("not checked: says why, translating the reasons the app knows", () => {
  const v = faultVerdict({ ...base, skipped_reason: "model timed out", verdict: "not_checked", verdict_text: "The fault check did not run: model timed out." })!;
  assert.equal(v.headline.en, "The fault check did not run.");
  assert.equal(v.detail?.en, "Model timed out.");
  const small = faultVerdict({ ...base, skipped_reason: "garment too small for a close-up fault check", verdict: "not_checked",
    verdict_text: "The fault check did not run: garment too small for a close-up fault check.", verdict_note: "Try again later." })!;
  assert.equal(small.detail?.ur, "قریب سے خرابی جانچنے کے لیے لباس تصویر میں بہت چھوٹا ہے۔");
  assert.equal(small.note?.en, "Try again later.");
});

test("possible fault: the app's own headline, retake reasons alongside", () => {
  const v = faultVerdict({
    ...base, is_fault: true, reference: "self_relative", verdict: "possible_fault",
    verdict_text: "Possible fault: 2 spots unlike the rest of the cloth, marked on the photo.",
    retake_reasons: ["The photo is too dark. Take it in brighter light."],
    regions: [{ box: [0, 0, 0.1, 0.1], score: 1, found_by: "pattern" }],
  })!;
  assert.equal(v.code, "possible_fault");
  assert.equal(v.detail, null);
  assert.equal(v.reasons.length, 1);
  assert.equal(v.confidence, null);
});

test("found_by tags and knit / woven names", () => {
  assert.equal(foundByText("pattern")?.en, "Pattern check");
  assert.equal(foundByText("model")?.en, "Fault model");
  assert.equal(foundByText(undefined), null);
  assert.equal(structureText("knit")?.name.en, "Knit (like a t-shirt)");
  assert.equal(structureText("woven")?.name.en, "Woven (like a shirt)");
  assert.ok(structureText("knit")!.line.ur.length > 0 && structureText("woven")!.name.ur.includes("قمیض"));
  assert.equal(structureText("denim"), null);
});


test("pattern hints: no faults found stays the answer, and the hint sentence reads in Urdu", () => {
  const v = faultVerdict({
    ...base, reference: "self_relative", verdict: "no_fault", confidence: "medium",
    verdict_text: "No faults found. Worth a quick look: the weave changes in one spot, marked on the photo.",
    hints: [{ box: [0.1, 0.1, 0.2, 0.2], score: 2.1, found_by: "pattern", hint: true }],
  })!;
  assert.equal(v.code, "no_fault");
  assert.equal(v.headline.en, "No faults found.");
  assert.equal(v.detail?.en, "Worth a quick look: the weave changes in one spot, marked on the photo.");
  assert.ok(v.detail!.ur.includes("بُنائی"));
  assert.ok(hintSentence("Worth a quick look: the weave changes in 3 spots, marked on the photo.")!.ur.includes("3 جگہوں"));
  assert.equal(hintSentence("Something else."), null);
  assert.ok(HINT_LINE.ur.length > 0 && HINT_LINE.en.startsWith("Worth a quick look"));
});

test("fabric type names and the not-sure row", () => {
  assert.deepEqual(fabricTypeName("khaddar"), { en: "Khaddar", ur: "کھدر" });
  assert.equal(fabricTypeName("wash_and_wear").en, "Wash & wear");
  assert.equal(fabricTypeName("Wash & Wear").ur, "واش اینڈ ویئر");
  assert.deepEqual(fabricTypeName("tweed_mix"), { en: "Tweed mix", ur: "Tweed mix" });
  assert.equal(FABRIC_TYPE_UNSURE.name.en, "Not sure");
  assert.equal(FABRIC_TYPE_UNSURE.line.en, "Fabric type wasn't clear from this photo");
  assert.ok(FABRIC_TYPE_UNSURE.name.ur && FABRIC_TYPE_UNSURE.line.ur);
});

test("fabricTypeLine shows a family of look-alikes and a set of more than one type", () => {
  const line = fabricTypeLine({
    family: { label: "sheer", confidence: 0.92, types: ["chiffon", "georgette", "net", "organza"] },
    answer_set: ["chiffon", "georgette"],
    set_coverage: 0.9,
  });
  assert.equal(line?.en, "Sheer family, 92% sure · Chiffon or Georgette, right 9 times in 10");
  assert.ok(line?.ur.includes("10 میں سے 9"));
  // A single-type family and a one-type set add nothing to the answer itself.
  assert.equal(fabricTypeLine({ family: { label: "denim", confidence: 0.9, types: ["denim"] }, answer_set: ["denim"], set_coverage: 0.9 }), null);
  assert.equal(fabricTypeLine({}), null);
  // A long set is left out; the family still shows.
  const long = fabricTypeLine({ family: { label: "sheer", confidence: 0.6, types: ["chiffon", "net"] },
    answer_set: ["chiffon", "net", "organza", "georgette"], set_coverage: 0.9 });
  assert.equal(long?.en, "Sheer family, 60% sure");
});
