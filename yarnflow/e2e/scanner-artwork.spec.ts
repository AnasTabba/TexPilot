import { test, expect } from "@playwright/test";
import type { ScanResult } from "../src/scanner/scanner-client";
import { signIn, analyzeAgain } from "./helpers";

// Route fixtures must reach the test rather than the production offline worker.
test.use({ serviceWorkers: "block" });

test("model responses choose illustrations; abstentions ignore candidates and label claims", async ({ page }, testInfo) => {
  const head = (label: string) => ({ label, confidence: 0.93, topk: [[label, 0.93] as [string, number]] });
  let result: ScanResult = {
    scan_id: "artwork-fixture-1", verdict: "PASS", structure: head("velvet"),
    treatment: head("printed"), fibre_family: head("protein"),
    garment: { label: "dress", confidence: 0.91, box: [0.1, 0.1, 0.9, 0.9] },
    stated_composition: { source: null, fibers: [], ocr_confidence: null, section: null },
    flags: [], candidates: {}, custom: { mix: head("cotton:98,elastane_spandex:2") },
    capture_quality: { blur: 150, exposure: "normal", framing: "good" },
    model_version: "scanner-v6", kb_version: "v5", timestamp: new Date().toISOString(),
  };
  await page.route("**/api/v1/model", route => route.fulfill({ json: { ready: true, model_version: "scanner-v6", mode: "scanner" } }));
  await page.route("**/api/v1/scan", route => route.fulfill({ json: result }));
  await page.context().setExtraHTTPHeaders({ "x-yarnflow-test-user": "artwork-" + crypto.randomUUID() });
  // The scanner lives behind the shared PIN sign-in now.
  await signIn(page, "Qasim");
  await page.goto("/scan");
  await page.locator("input[type=file]").first().setInputFiles("src/assets/fabrics/denim.webp");
  const analyze = page.getByRole("button", { name: "Check fabric", exact: true });
  await expect(analyze).toBeEnabled();
  await analyze.click();
  // Garment first, with its picture; then one card per composition answer.
  const rows = page.getByRole("list", { name: "What the fabric is" });
  const garment = rows.getByRole("listitem").first();
  await expect(garment.locator('[data-artwork-kind="garment"]')).toHaveAttribute("data-artwork-id", "dress");
  await expect(garment.locator(".sc-card-text strong")).toHaveText("Dress");
  await expect(page.getByRole("heading", { name: "Save this scan to a batch" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save to a batch", exact: true })).toHaveCount(0);
  const fabricArt = rows.locator('[data-artwork-kind="structure"]');
  await expect(fabricArt).toHaveAttribute("data-artwork-id", "velvet");
  // Composition: the taught mix head's exact mix.
  await expect(rows).toContainText("98% Cotton, 2% Elastane (spandex)");
  await expect(garment.locator(".sc-card-side strong")).toHaveText("91%");
  await expect(page.locator('[data-artwork-kind="verdict"]')).toHaveAttribute("data-artwork-id", "pass");
  await fabricArt.scrollIntoViewIfNeeded();
  await expect.poll(() => fabricArt.locator("img").evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  // The result is still: looping motion on the answer pictures was taken out on 16 Dec (DESIGN.md, Motion),
  // with or without reduced motion.
  await expect(fabricArt.locator("img")).toHaveCSS("animation-name", "none");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(fabricArt.locator("img")).toHaveCSS("animation-name", "none");
  await page.screenshot({ path: testInfo.outputPath("scanner-artwork.png"), fullPage: true });
  const layout = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth, viewport: innerWidth,
    overflow: [...document.querySelectorAll("body *")].filter(el => el.getBoundingClientRect().right > innerWidth + 1).map(el => ({ tag: el.tagName, class: el.className, right: el.getBoundingClientRect().right })).slice(0, 12),
  }));
  expect(layout.width <= layout.viewport, JSON.stringify(layout)).toBe(true);

  result = { ...result, scan_id: "artwork-fixture-2", verdict: "FLAG", structure: head("corduroy"),
    garment: { label: "pants", confidence: 0.95, box: [0, 0, 1, 1] } };
  await analyzeAgain(page);
  await expect(fabricArt).toHaveAttribute("data-artwork-id", "corduroy");
  await expect(page.locator('[data-artwork-kind="garment"]')).toHaveAttribute("data-artwork-id", "denim");
  await expect(page.locator('[data-artwork-kind="verdict"]')).toHaveAttribute("data-artwork-id", "flag");

  // Heads that abstained still show their top guess with its confidence; the label's mix wins.
  result = { ...result, scan_id: "artwork-fixture-3", verdict: "INSUFFICIENT_EVIDENCE",
    structure: null, treatment: null, fibre_family: null, garment: null,
    candidates: { structure: [["denim", 0.49]], fibre_family: [["synthetic", 0.45]], garment_type: [["kurta", 0.6]] },
    stated_composition: { source: "care_label", fibers: [{ name: "cotton", pct: 100 }], ocr_confidence: 0.99, section: null },
    custom: { garment_type: null } };
  await analyzeAgain(page);
  await expect(garment.locator(".sc-card-text strong")).toHaveText("Kurta");
  await expect(fabricArt).toHaveAttribute("data-artwork-id", "denim");
  await expect(rows).toContainText("49%");
  await expect(rows).toContainText("100% Cotton");

  // No label and the mix head abstained: no photo guess at composition, only the honest line.
  result = { ...result, scan_id: "artwork-fixture-4", stated_composition: { source: null, fibers: [], ocr_confidence: null, section: null },
    candidates: { ...result.candidates, mix: [["cotton:100", 0.96]] }, custom: { mix: null } };
  await analyzeAgain(page);
  // Wording since 08db460: the answer, then what to do, on its own line.
  await expect(rows).toContainText("Can't tell from the photo");
  await expect(rows).toContainText("Add the care label to read it.");
  await expect(rows).not.toContainText("100% Cotton");

  // A grouped composition head answers with a group name.
  result = { ...result, scan_id: "artwork-fixture-5", custom: { mix: head("polyester") } };
  await analyzeAgain(page);
  await expect(rows).toContainText("Polyester");
  await expect(rows).toContainText("93%");
  await expect(page.locator('[data-artwork-kind="verdict"]')).toHaveAttribute("data-artwork-id", "insufficient_evidence");
});
