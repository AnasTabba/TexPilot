import { expect, test, type Page } from "@playwright/test";
import type { ScanResult } from "../src/scanner/scanner-client";
import { signIn } from "./helpers";

// The /scan flow on a phone, as a worker uses it all day: big targets, nothing off the edge, text at 14 px or
// more, a failed or offline check that keeps the photo and offers Try again, an analysing sweep that moves only
// transform and opacity, and a result that does not shift the page.
test.use({ serviceWorkers: "block" });
test.beforeEach(async ({ page }) => { await page.request.post("/__test/reset"); });

const photo = "src/assets/fabrics/denim.webp";
const head = (label: string, confidence = 0.91) => ({ label, confidence, topk: [[label, confidence] as [string, number]] });
const answer: ScanResult = {
  scan_id: "phone-fixture", verdict: "INSUFFICIENT_EVIDENCE", structure: head("denim"), treatment: null, fibre_family: null, garment: null,
  stated_composition: { source: null, fibers: [], ocr_confidence: null, section: null },
  flags: [], candidates: {}, custom: { finish: head("dyed", 0.82) }, capture_quality: { blur: 150, exposure: "normal", framing: "good" },
  fault: {
    score: 0.61, is_fault: true, threshold: 0.4, heatmap_png_b64: null, model_version: "fault-wfdd-v1", skipped_reason: null, reference: "trained",
    regions: [{ box: [0.58, 0.18, 0.74, 0.34], score: 0.71 }, { box: [0.18, 0.6, 0.3, 0.72], score: 0.52 }],
    verdict: "possible_fault", verdict_text: "Possible fault: look at the marked area.", confidence: "medium",
  },
  model_version: "scanner-v8+fault=fault-wfdd-v1", kb_version: "v5", timestamp: "2026-12-19T09:30:00Z",
};

type Scan = { status: number } | { json: ScanResult } | "hold";
async function stub(page: Page) {
  const state: { next: Scan; release: () => void } = { next: { json: answer }, release: () => {} };
  await page.route("**/api/v1/model", route => route.fulfill({ json: { ready: true, model_version: answer.model_version, mode: "scanner" } }));
  await page.route("**/api/v1/fabrics", route => route.fulfill({ json: { fabrics: ["denim_3x1", "plain_poplin"], default: null } }));
  await page.route("**/api/v1/scan", async route => {
    if (state.next === "hold") await new Promise<void>(resolve => { state.release = resolve; });
    const next = state.next === "hold" ? { json: answer } : state.next;
    await route.fulfill("status" in next ? { status: next.status, json: { detail: "busy" } } : { json: next.json });
  });
  return state;
}

/** Nothing wider than the screen, every visible control at least 44 x 44 px (a control inside a label counts
 * the label: the whole row is the tap target), and no visible text under 14 px. */
async function phoneRules(page: Page, where: string) {
  const report = await page.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect(), s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && !el.closest("[hidden], .ui-sr-only");
    };
    const small: string[] = [];
    // The marks on the result photo carry an invisible 44 px hit area (::before), and the Photo / Heat map
    // buttons count the switch's 3 px track; the numbered rows under the photo open the same marks at 72 px.
    const ownHitArea = ".fault-view-box, .fault-view-switch button";
    for (const el of document.querySelectorAll(".sc-app button, .sc-app a[href], .sc-app input, .sc-app summary, .sc-app select, .sc-app textarea, .sc-app label.sc-file")) {
      if (!visible(el) && !(el instanceof HTMLInputElement && el.type === "file")) continue;
      if (el.matches(ownHitArea)) continue;
      const target = el.closest("label") ?? el;
      if (!visible(target)) continue;
      const r = target.getBoundingClientRect();
      if (r.width < 44 - 0.5 || r.height < 44 - 0.5)
        small.push(`${el.tagName}.${(el as HTMLElement).className} "${(el.textContent || el.getAttribute("aria-label") || "").trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const switchTrack = document.querySelector(".fault-view-switch");
    if (switchTrack && switchTrack.getBoundingClientRect().height < 44) small.push("fault-view-switch track");
    const tiny: string[] = [];
    for (const el of document.querySelectorAll(".sc-app *")) {
      if (!visible(el) || el.closest("svg")) continue;
      const own = [...el.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent!.trim());
      if (own && parseFloat(getComputedStyle(el).fontSize) < 14)
        tiny.push(`${el.tagName}.${(el as HTMLElement).className} "${el.textContent!.trim().slice(0, 24)}" ${getComputedStyle(el).fontSize}`);
    }
    const wide = [...document.querySelectorAll(".sc-app *")].filter(el => visible(el) && el.getBoundingClientRect().right > innerWidth + 1 && !el.closest(".sc-hero, .fault-view-stage, .sc-thumb"))
      .map(el => `${el.tagName}.${(el as HTMLElement).className}`).slice(0, 5);
    return { scroll: document.documentElement.scrollWidth - innerWidth, small, tiny: tiny.slice(0, 8), wide };
  });
  expect(report.scroll, `${where}: page wider than the screen ${JSON.stringify(report.wide)}`).toBeLessThanOrEqual(0);
  expect(report.wide, `${where}: off the right edge`).toEqual([]);
  expect(report.small, `${where}: tap targets under 44 px`).toEqual([]);
  expect(report.tiny, `${where}: text under 14 px`).toEqual([]);
}

for (const width of [360, 390]) {
  for (const language of ["en", "ur"] as const) {
    test(`phone ${width} px, ${language}: every step fits, taps at 44 px, reads at 14 px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 360 ? 780 : 844 });
      const scan = await stub(page);
      await signIn(page);
      await page.evaluate(lang => localStorage.setItem("yf-language", lang), language);
      await page.goto("/scan");
      const ur = language === "ur";
      await expect(page.locator("html")).toHaveAttribute("dir", ur ? "rtl" : "ltr");
      await expect(page.locator(".sc-ready")).toBeVisible();
      // The first step says what to do, and its two buttons are on the first screen.
      await expect(page.locator(".sc-copy h2")).toHaveText(ur ? "کپڑے کی تصویر لیں" : "Take a photo of the cloth");
      for (const button of await page.locator(".sc-actions > .sc-pill").all()) await expect(button).toBeInViewport({ ratio: 1 });
      await phoneRules(page, "start");

      await page.locator("input[type=file]").first().setInputFiles(photo);
      await expect(page.locator(".sc-hero.has-photo img")).toBeVisible();
      // Fabric names read in Urdu when every word has an Urdu name.
      await expect(page.locator(".sc-fabric-pills")).toContainText(ur ? "سادہ پاپلن" : "Plain poplin");
      await phoneRules(page, "photo chosen");

      scan.next = "hold";
      await page.locator(".sc-actions .is-ink").click();
      await expect(page.locator(".sc-scanning")).toBeVisible();
      await phoneRules(page, "analysing");
      scan.next = { json: answer };
      scan.release();
      await expect(page.locator(".sc-result-head h2")).toContainText(ur ? "2 ممکنہ خرابیاں" : "2 possible faults");
      // What is wrong, where, and what to do next.
      await expect(page.locator(".sc-next")).toHaveText(ur
        ? "کپڑے پر ہر نمبر والا حصہ ڈھونڈیں اور کٹائی سے پہلے ہاتھ سے جانچیں۔"
        : "Find each numbered area on the cloth and check it by hand before cutting.");
      const marks = page.getByRole("list", { name: ur ? "نشان زد حصے" : "Marked areas" });
      await expect(marks.getByRole("listitem").first()).toContainText(ur ? "ہاتھ سے جانچیں" : "Check it by hand");
      await expect(marks).not.toContainText(ur ? "خرابی کا ماڈل" : "Fault model");
      await expect(page.locator(".sc-result-actions")).toBeVisible();
      await phoneRules(page, "result");

      scan.next = { status: 503 };
      await page.locator(".sc-result-actions .is-ink").click();
      await page.locator(".sc-actions .is-ink").click();
      await expect(page.getByRole("alert")).toBeVisible();
      await phoneRules(page, "failed");
    });
  }
}

test("a failed or offline check keeps the photo and offers Try again", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const scan = await stub(page);
  await signIn(page);
  await page.goto("/scan");
  await page.getByLabel("Upload material photo").setInputFiles(photo);
  const shown = page.locator(".sc-hero.has-photo img");
  const src = await shown.getAttribute("src");
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  scan.next = { status: 503 };
  await button("Check fabric").click();
  await expect(page.locator(".sc-copy h2")).toHaveText("The scanner could not finish");
  await expect(page.getByRole("alert")).toHaveText("Your photo is kept. Try again in a moment.");
  await expect(page.locator(".sc-hero-chip")).toHaveText("Not checked yet");
  await expect(shown).toHaveAttribute("src", src!);
  await expect(button("Check fabric")).toHaveCount(0);
  await expect(button("Try again")).toBeInViewport();

  // Offline: said in place, the photo stays, Try again waits for the internet.
  await context.setOffline(true);
  await expect(page.locator(".sc-copy h2")).toHaveText("No internet, so the photo was not checked");
  await expect(button("Try again")).toBeDisabled();
  await expect(shown).toHaveAttribute("src", src!);
  await expect(page.locator(".sc-status")).toHaveCount(0); // no banner pushing the photo down
  await context.setOffline(false);
  await expect(page.locator(".sc-copy h2")).toHaveText("The scanner could not finish");

  // The scanner answers now: Try again gives the result for the same photo.
  scan.next = { json: answer };
  await button("Try again").click();
  await expect(page.locator(".sc-result-head h2")).toContainText("2 possible faults");
  await expect(page.locator(".fault-view-photo")).toHaveAttribute("src", src!);

  // The connection drops during the check (the phone still thinks it is online): the screen says so.
  await button("New scan").click();
  await page.unroute("**/api/v1/scan");
  await page.route("**/api/v1/scan", route => route.abort("internetdisconnected"));
  await button("Check fabric").click();
  await expect(page.locator(".sc-copy h2")).toHaveText("Could not reach the scanner");
  await expect(page.getByRole("alert")).toHaveText("Check the internet, then try again. Your photo is kept.");
  await expect(shown).toHaveAttribute("src", src!);
});

test("analysing moves only transform and opacity, stands still under reduced motion, and the result does not shift the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const scan = await stub(page);
  await signIn(page);
  await page.goto("/scan");
  await page.getByLabel("Upload material photo").setInputFiles(photo);
  await page.evaluate(() => {
    (window as { shift?: number }).shift = 0;
    new PerformanceObserver(list => {
      for (const e of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[])
        if (!e.hadRecentInput) (window as { shift?: number }).shift! += e.value;
    }).observe({ type: "layout-shift" });
  });
  scan.next = "hold";
  await page.getByRole("button", { name: "Check fabric", exact: true }).click();
  await expect(page.locator(".sc-scanning")).toBeVisible();
  const animated = await page.evaluate(() => document.getAnimations()
    .filter(a => (a.effect as KeyframeEffect | null)?.target?.closest?.(".sc-hero"))
    .flatMap(a => (a.effect as KeyframeEffect).getKeyframes().flatMap(k => Object.keys(k)))
    .filter(k => !["offset", "computedOffset", "easing", "composite"].includes(k)));
  expect(animated.length).toBeGreaterThan(0);
  expect(animated.filter(k => k !== "transform" && k !== "opacity")).toEqual([]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  // Nothing loops under reduced motion (a 0.01 ms settle from the shared reduced-motion rule may flash by).
  await expect.poll(() => page.evaluate(() => document.getAnimations()
    .filter(a => a instanceof CSSAnimation && (a.effect as KeyframeEffect | null)?.target?.closest?.(".sc-hero"))
    .map(a => (a as CSSAnimation).animationName))).toEqual([]);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Let the sweep run past a full pass: a line moved by top used to count as a layout shift each pass.
  await page.waitForTimeout(2600);
  scan.next = { json: answer };
  scan.release();
  await expect(page.locator(".sc-result-actions")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as { shift?: number }).shift)).toBeLessThan(0.01);
});

for (const language of ["en", "ur"] as const) {
  test(`cut planning on a 360 px phone, ${language}: fits, taps at 44 px, reads at 14 px`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const scan = await stub(page);
    scan.next = { json: { ...answer, flat_fabric: true } };
    await signIn(page);
    await page.evaluate(lang => localStorage.setItem("yf-language", lang), language);
    await page.goto("/scan");
    await page.locator("input[type=file]").first().setInputFiles(photo);
    await page.getByRole("switch").check();
    await page.locator(".sc-actions .is-ink").click();
    await page.locator(".sc-result-actions .is-ink").click();
    await expect(page.locator(".cut-top")).toBeVisible();
    await phoneRules(page, "cut planner, measure");
    for (const [name, value] of Object.entries({ roll: "R-12", width: "500", height: "500", pieceWidth: "200", pieceHeight: "200", clearance: "0" }))
      await page.locator(`input[name="${name}"]`).fill(value);
    await page.locator(".cut-planner form button.primary").click();
    await expect(page.locator(".cut-top .ui-step").nth(1)).toHaveAttribute("aria-current", "step");
    await phoneRules(page, "cut planner, review");
  });
}
