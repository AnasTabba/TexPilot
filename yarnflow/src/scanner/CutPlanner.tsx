import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type MouseEvent } from "react";
import { AlertTriangle, ArrowLeft, Check, Download, Plus, Printer, Scissors, X } from "lucide-react";
import { useLanguage } from "../shared/i18n";
import { Step, Steps } from "../shared/ui";
import type { ScanResult } from "./scanner-client";
import { boxToRect, planCuts, type CutInput, type Rect } from "./cut-plan";
import CutLayout from "./CutLayout";
import { faultVerdict } from "./scan-fault-text";
import { useScrolledFlag } from "../shared/scrolled-flag";
import "./cut-planner.css";
import { printDateTime } from "../shared/print-sheet";

type Setup = Omit<CutInput, "defects"> & { roll: string };
type Mark = { area: Rect; decision: "pending" | "exclude" | "dismiss" };
type Props = {
  open: boolean;
  onClose: () => void;
  fault: NonNullable<ScanResult["fault"]>;
  scanId: string;
  photo: { file: File; url: string };
  /** The factory's name, at the top of the printed plan (empty if it could not be read). */
  factory?: string;
};

function within(area: Rect, sheet: Setup) {
  return Object.values(area).every(Number.isInteger) && area.x >= 0 && area.y >= 0 &&
    area.width > 0 && area.height > 0 && area.x + area.width <= sheet.width &&
    area.y + area.height <= sheet.height;
}

export default function CutPlanner({ open, onClose, fault, scanId, photo, factory = "" }: Props) {
  const { t } = useLanguage();
  // Same bar rule as /scan and the factory app: solid, a hairline only once the page scrolls under it.
  const topRef = useScrolledFlag<HTMLDivElement>();
  const heading = useRef<HTMLHeadingElement>(null);
  const [step, setStep] = useState(0);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const [corner, setCorner] = useState<[number, number] | null>(null);
  const [checked, setChecked] = useState(false);
  const [plan, setPlan] = useState<ReturnType<typeof planCuts> | null>(null);
  const [choice, setChoice] = useState<"fixed" | "optimized">("fixed");
  // The layout shows on the photo by default: the photo is the flat rectangle, so mm map straight onto it.
  const [view, setView] = useState<"photo" | "plan">("photo");
  const [error, setError] = useState("");
  const regions = fault.regions ?? [];
  const verdict = faultVerdict(fault);
  const active = editing === null ? null : marks[editing];
  const pending = marks.filter(m => m.decision === "pending").length;
  const pieces = plan?.[choice] ?? [];
  useEffect(() => {
    if (open) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.closest(".cut-planner")?.scrollIntoView({ block: "start" });
    }
  }, [open, step]);

  if (!open) return null;

  function measure(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const roll = String(fields.get("roll") ?? "").trim();
    const [width, height, pieceWidth, pieceHeight, clearance] =
      ["width", "height", "pieceWidth", "pieceHeight", "clearance"].map(key => Number(fields.get(key)));
    if (!roll) return setError(t("Enter the roll or remnant ID.", "تھان یا ٹکڑے کا نمبر درج کریں۔"));
    if (Math.floor(width / pieceWidth) * Math.floor(height / pieceHeight) > 2500)
      return setError(t("Use a smaller section that fits at most 2,500 pieces.", "ایسا چھوٹا حصہ لیں جس میں زیادہ سے زیادہ ۲۵۰۰ ٹکڑے آئیں۔"));
    if (!setup || setup.width !== width || setup.height !== height) {
      if (marks.length && !window.confirm(t("Changing the sheet size resets the marks. Measure again?", "سائز بدلنے پر نشانات دوبارہ لگانے ہوں گے۔ سائز بدلیں؟"))) return;
      setMarks(regions.map(r => ({ area: boxToRect(r.box, width, height), decision: "pending" })));
      setEditing(regions.length ? 0 : null);
      setCorner(null);
    }
    setSetup({ width, height, pieceWidth, pieceHeight, clearance, roll });
    setChecked(false);
    setError("");
    setStep(1);
  }

  function edit(index: number | null) {
    setChecked(false);
    setEditing(index);
    setCorner(null);
  }

  function update(area: Rect) {
    setMarks(marks.map((m, i) => i === editing ? { area, decision: "pending" } : m));
    setChecked(false);
    setCorner(null);
  }

  function decide(decision: "exclude" | "dismiss") {
    if (editing === null || !active || !setup) return;
    const next = [...marks];
    if (decision === "dismiss") {
      if (editing >= regions.length) next.splice(editing, 1);
      else next[editing] = { decision, area: boxToRect(regions[editing].box, setup.width, setup.height) };
    } else {
      if (!within(active.area, setup) || corner) return;
      next[editing] = { decision, area: active.area };
    }
    setMarks(next);
    const index = next.findIndex(m => m.decision === "pending");
    edit(index < 0 ? null : index);
  }

  function markCorner(event: MouseEvent<HTMLDivElement>) {
    if (!active || !setup) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width));
    const y = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height));
    if (!corner || corner[0] === x || corner[1] === y) return setCorner([x, y]);
    update(boxToRect([Math.min(corner[0], x), Math.min(corner[1], y),
      Math.max(corner[0], x), Math.max(corner[1], y)], setup.width, setup.height));
  }

  function compare() {
    if (!setup || !checked || pending || active) return;
    const defects = marks.filter(m => m.decision === "exclude").map(m => m.area);
    setPlan(planCuts({ ...setup, defects }));
    setChoice("fixed");
    setStep(2);
  }

  async function download() {
    if (!setup || !plan) return;
    try {
      const hash = await crypto.subtle.digest("SHA-256", await photo.file.arrayBuffer());
      const photoSha256 = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
      const evidence = {
        scanId, photoSha256, group_id: setup.roll, reviewedAt: new Date().toISOString(),
        review: "operator_saw_model_suggestions", units: "mm", origin: "top_left", grain: "vertical",
        ...setup, model: fault.model_version, reference: fault.reference ?? null, verdict: fault.verdict ?? null,
        marks: marks.map((mark, i) => ({
          suggestion: regions[i] ?? null, decision: mark.decision,
          measured: mark.decision === "exclude" ? mark.area : null,
        })),
        blocked: plan.blocked, fixedCount: plan.fixed.length, optimizedCount: plan.optimized.length,
        selected: choice, pieces,
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(evidence, null, 2)], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "cut-review-" + photoSha256.slice(0, 12) + ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setError("");
    } catch {
      setError(t("Could not save the review. Use HTTPS or localhost, or print the layout.", "ریکارڈ محفوظ نہیں ہوا۔ محفوظ کنکشن یا لوکل ہوسٹ استعمال کریں یا خاکہ پرنٹ کریں۔"));
    }
  }

  const field = (name: keyof Omit<Setup, "roll">, label: string) =>
    <label>{label}<input type="number" dir="ltr" name={name} inputMode="numeric" required
      defaultValue={setup?.[name]} min={name === "clearance" ? 0 : 1} max={10000} step={1} /></label>;
  const coord = (name: keyof Rect, label: string) => active && setup &&
    <label>{label}<input type="number" dir="ltr" inputMode="numeric" min={name === "x" || name === "y" ? 0 : 1}
      max={name === "x" || name === "width" ? setup.width : setup.height} step={1}
      value={Number.isFinite(active.area[name]) ? active.area[name] : ""}
      onChange={e => update({ ...active.area, [name]: e.target.valueAsNumber })} /></label>;
  const canExclude = active && setup && within(active.area, setup);
  const title = [t("Measure the fabric", "کپڑا ناپیں"), t("Check the marks", "نشانات جانچیں"), t("Compare cut layouts", "کٹائی کے نقشے دیکھیں")];
  return <section className="cut-planner scanner-stage-result">
    <div className="cut-top" ref={topRef}>
      <button className="sc-icon" type="button" aria-label={step === 0 ? t("Back to scan", "اسکین پر واپس") : t("Back", "واپس")} onClick={() => {
        setError("");
        if (step === 0) onClose();
        else { setChecked(false); setStep(step - 1); }
      }}><ArrowLeft size={20} aria-hidden="true" /></button>
      <Steps className="cut-steps" label={t("Cut planning", "کٹائی کا منصوبہ")}>
        {[t("Measure", "پیمائش"), t("Review", "جانچ"), t("Layout", "نقشہ")].map((s, i) =>
          <Step key={i} state={step === i ? "current" : step > i ? "done" : "later"} title={s} />)}
      </Steps>
    </div>
    {/* Only on paper: what this sheet is, for which roll, and who checked it on the cloth. */}
    {step === 2 && setup && <header className="cut-print-head">
      <div>{factory && <p className="cut-print-factory"><bdi>{factory}</bdi></p>}<p>{t("TexPilot cut plan", "ٹیکس پائلٹ کٹائی کا نقشہ")}</p><h1>{t("Roll", "رول")} <bdi>{setup.roll}</bdi></h1></div>
      <p><bdi>{setup.width} × {setup.height} mm</bdi><br /><bdi>{printDateTime(Date.now())}</bdi></p>
    </header>}
    <div className="cut-work">
      <div className="cut-visual">
        {step === 2 && setup && plan
          ? <>
            <div className="cut-view-switch" role="group" aria-label={t("Show the layout", "نقشہ دکھائیں")}>
              <button type="button" aria-pressed={view === "photo"} onClick={() => setView("photo")}>{t("On the photo", "تصویر پر")}</button>
              <button type="button" aria-pressed={view === "plan"} onClick={() => setView("plan")}>{t("Plan with sizes", "پیمائش کے ساتھ نقشہ")}</button>
            </div>
            {/* Cut lines drawn on the cloth itself. The plan with sizes stays for printing. */}
            <div className="cut-photo cut-on-photo" dir="ltr" data-view={view} key={choice}>
              <img src={photo.url} alt={t("Your fabric with the cut lines drawn on it", "کٹائی کی لکیروں کے ساتھ آپ کا کپڑا")} draggable={false} />
              {plan.blocked.map((b, i) =>
                <span key={"b" + i} className="cut-avoid" style={{ left: b.x/setup.width*100+"%", top: b.y/setup.height*100+"%", width: b.width/setup.width*100+"%", height: b.height/setup.height*100+"%" }} />)}
              {pieces.map((p, i) =>
                <span key={i} className="cut-line" style={{ left: p.x/setup.width*100+"%", top: p.y/setup.height*100+"%", width: p.width/setup.width*100+"%", height: p.height/setup.height*100+"%", "--i": Math.min(i, 40) } as CSSProperties}>
                  {pieces.length <= 60 && <b>{i+1}</b>}
                </span>)}
            </div>
            <div className="cut-plan-view" data-view={view}>
              <CutLayout width={setup.width} height={setup.height} pieces={pieces} blocked={plan.blocked} />
            </div>
            <p className="cut-legend"><span><span className="cut-key-line" />{t(`${pieces.length} pieces to cut`, `${pieces.length} ٹکڑے کاٹنے ہیں`)}</span><span><span className="cut-key-avoid" />{t("Keep clear: fault and gap", "چھوڑیں: خرابی اور فاصلہ")}</span></p>
          </>
          : <>
            <div className="cut-photo" dir="ltr" data-editing={!!active && step === 1} onClick={step === 1 ? markCorner : undefined}>
              <img src={photo.url} alt={t("Scanned fabric, viewed from above", "اوپر سے اسکین کیا گیا کپڑا")} draggable={false} />
              {step === 0 && regions.map(({ box: [x, y, endX, endY] }, i) =>
                <span key={i} className="cut-box" style={{ left: x*100+"%", top: y*100+"%", width: (endX-x)*100+"%", height: (endY-y)*100+"%" }}><b>{i+1}</b></span>)}
              {step === 1 && setup && marks.map(({ area, decision }, i) =>
                (decision !== "dismiss" || editing === i) && within(area, setup) &&
                <span key={i} className={`cut-box ${editing === i ? "active" : decision}`}
                  style={{ left: area.x/setup.width*100+"%", top: area.y/setup.height*100+"%", width: area.width/setup.width*100+"%", height: area.height/setup.height*100+"%" }}>
                  <b>{i+1}</b>
                </span>)}
              {corner && step === 1 && <span className="cut-point" style={{ left: corner[0]*100+"%", top: corner[1]*100+"%" }} />}
            </div>
            <p>{step === 1 && active
              ? corner ? t("Tap the opposite corner.", "اب مخالف کونے پر دبائیں۔") : t("Tap two opposite corners to redraw, or enter measurements.", "دوبارہ نشان لگانے کے لیے دو مخالف کونوں پر دبائیں یا پیمائش لکھیں۔")
              : t("Top left is zero. Grain runs down the photo.", "پیمائش اوپر بائیں کونے سے شروع ہوتی ہے۔ تانا اوپر سے نیچے ہے۔")}</p>
          </>}
      </div>
      <div className="cut-controls">
        <h2 ref={heading} tabIndex={-1}>{title[step]}</h2>
        {step === 0 && <form onSubmit={measure}>
          <p>{t("Use a straight overhead photo of one flat rectangle. Its four edges must match the frame. Measure in whole millimetres.", "ایک مستطیل کپڑے کی سیدھی تصویر اوپر سے لیں۔ چاروں کنارے فریم سے ملنے چاہئیں۔ پورے ملی میٹر میں ناپیں۔")}</p>
          <label>{t("Roll or remnant ID", "تھان یا ٹکڑے کا نمبر")}<input name="roll" required maxLength={80} defaultValue={setup?.roll} /></label>
          <fieldset><legend>{t("Usable fabric (mm)", "قابل استعمال کپڑا (ملی میٹر)")}</legend>
            {field("width", t("Fabric width", "کپڑے کی چوڑائی"))}{field("height", t("Fabric length", "کپڑے کی لمبائی"))}
          </fieldset>
          <fieldset><legend>{t("One blank, including allowances (mm)", "ایک ٹکڑا، سلائی سمیت (ملی میٹر)")}</legend>
            {field("pieceWidth", t("Piece width", "ٹکڑے کی چوڑائی"))}{field("pieceHeight", t("Piece length", "ٹکڑے کی لمبائی"))}
          </fieldset>
          {field("clearance", t("Extra gap around each fault (mm)", "ہر خرابی کے گرد اضافی فاصلہ (ملی میٹر)"))}
          <button className="button primary" type="submit">{t("Review marks", "نشانات دیکھیں")}</button>
        </form>}
        {step === 1 && setup && <>
          {/* Older scanners give no verdict: their unfamiliar-fabric marks still need an eye. With a verdict, a clean
              answer needs no warning, and a possible fault on unfamiliar cloth says what the check can miss. */}
          {!verdict && fault.reference !== "trained" && <p className="cut-warning"><AlertTriangle size={18} aria-hidden="true" />{t("Check by eye. This photo has no trained reference for faults.", "خود جانچیں۔ اس کپڑے کی خرابیوں کے لیے تربیت یافتہ نمونہ دستیاب نہیں۔")}</p>}
          {verdict?.code === "possible_fault" && fault.reference === "self_relative" && <p className="cut-warning"><AlertTriangle size={18} aria-hidden="true" />{t("Checked against the rest of this cloth. A faint stain or a single missing yarn can be missed.", "اس کپڑے کو اسی کے باقی حصے سے ملا کر جانچا گیا۔ ہلکا داغ یا ایک غائب دھاگا رہ سکتا ہے۔")}</p>}
          <p>{t("Measure every fault from the top left. Correct the estimates and check the entire cloth for missed faults.", "ہر خرابی کو اوپر بائیں کونے سے ناپیں۔ تخمینے درست کریں اور رہ جانے والی خرابیوں کے لیے پورا کپڑا جانچیں۔")}</p>
          {active && editing !== null ? <>
            <fieldset><legend aria-live="polite">{editing < regions.length ? t(`Suggested area ${editing+1} of ${regions.length}`, `تجویز کردہ حصہ ${editing+1} از ${regions.length}`) : t(`Manual area ${editing+1}`, `خود لگایا نشان ${editing+1}`)}, mm</legend>
              {coord("x", t("From left", "بائیں سے"))}{coord("y", t("From top", "اوپر سے"))}
              {coord("width", t("Fault width", "خرابی کی چوڑائی"))}{coord("height", t("Fault length", "خرابی کی لمبائی"))}
            </fieldset>
            {!canExclude && <p role="alert">{t("Enter a whole, positive size inside the measured fabric.", "کپڑے کی حدود کے اندر درست پورے اعداد درج کریں۔")}</p>}
            <div className="cut-actions">
              <button type="button" className="button primary" disabled={!canExclude || !!corner} onClick={() => decide("exclude")}><Check size={18} />{t("Exclude area", "حصہ نکالیں")}</button>
              <button type="button" className="button" onClick={() => decide("dismiss")}><X size={18} />{editing < regions.length ? t("Dismiss mark", "نشان رد کریں") : t("Remove area", "حصہ ہٹائیں")}</button>
            </div>
          </> : <>
            {!regions.length && <p>{t("No suggested areas. Add any faults you find by hand.", "کوئی تجویز کردہ جگہ نہیں۔ جو خرابیاں ملیں ان پر نشان لگائیں۔")}</p>}
            {marks.length > 0 && <ul className="cut-list">{marks.map((m, i) => <li key={i}>
              <span><bdi>#{i+1}</bdi>, {m.decision === "dismiss" ? t("Dismissed", "رد کیا") :
                <>{t("Excluded", "نکالا")} <bdi>{m.area.width} × {m.area.height} mm</bdi></>}</span>
              <button className="live-text-button" onClick={() => edit(i)}>{t("Edit", "تبدیل کریں")}</button>
            </li>)}</ul>}
            <button className="button" disabled={marks.length >= 50} onClick={() => {
              setMarks([...marks, { area: { x: NaN, y: NaN, width: NaN, height: NaN }, decision: "pending" }]);
              edit(marks.length);
            }}><Plus size={18} aria-hidden="true" />{t("Add missed fault", "رہ جانے والی خرابی لگائیں")}</button>
            <label className="cut-check"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />
              {t("I checked the full rectangle and verified the marks on the cloth.", "میں نے پورا کپڑا دیکھ کر اس پر تمام نشان جانچ لیے ہیں۔")}</label>
            <button className="button primary" disabled={!checked || !!pending} onClick={compare}><Scissors size={18} />{t("Compare layouts", "نقشے دیکھیں")}</button>
          </>}
        </>}
        {step === 2 && plan && setup && <>
          <p className="cut-job"><bdi>{setup.roll}</bdi>{t(", ", "، ")}<bdi>{setup.width} × {setup.height} mm</bdi></p>
          <div className="cut-switch" role="group" aria-label={t("Layout", "نقشہ")}>
            {(["fixed", "optimized"] as const).map(key => <button key={key} aria-pressed={choice === key} onClick={() => setChoice(key)}>
              {key === "fixed" ? t("Fixed grid", "مقررہ جال") : t("Shifted strips", "سرکی ہوئی پٹیاں")}<strong>{plan[key].length}</strong>
            </button>)}
          </div>
          <p aria-live="polite">{plan.optimized.length === 0 ? t("No piece fits. Check the measurements or use this remnant for smaller pieces.", "کوئی ٹکڑا نہیں آتا۔ پیمائش جانچیں یا چھوٹے ٹکڑے نکالیں۔") :
            plan.optimized.length === plan.fixed.length ? t("Moving the strips gives no extra pieces.", "پٹیاں سرکانے سے اضافی ٹکڑے نہیں ملتے۔") :
            t(`Moving the strips fits ${plan.optimized.length-plan.fixed.length} more. Both layouts avoid the same marked areas.`, `پٹیاں سرکانے سے ${plan.optimized.length-plan.fixed.length} مزید ٹکڑے آتے ہیں۔ دونوں نقشے انہی نشانات سے بچتے ہیں۔`)}</p>
          <p>{t("Blank", "ٹکڑا")} <bdi>{setup.pieceWidth} × {setup.pieceHeight} mm</bdi>, {t("Fault gap", "فاصلہ")} <bdi>{setup.clearance} mm</bdi></p>
          <p className="cut-warning"><AlertTriangle size={18} aria-hidden="true" />{t("Check every placement before cutting. Moving a piece can put it over an unmarked fault.", "کٹائی سے پہلے ہر جگہ جانچیں۔ ٹکڑا سرکنے سے چھپی خرابی پر آ سکتا ہے۔")}</p>
          <div className="cut-actions">
            <button className="button primary" disabled={!pieces.length} onClick={() => window.print()}><Printer size={18} />{t("Print layout", "نقشہ پرنٹ کریں")}</button>
            <button className="button" onClick={download}><Download size={18} />{t("Save review", "ریکارڈ محفوظ کریں")}</button>
          </div>
          <p className="cut-hint">{t("Save measurements, decisions and the selected plan as JSON. The photo stays separate. No stock changes.", "پیمائش، فیصلے اور منتخب نقشہ JSON میں محفوظ کریں۔ تصویر الگ رہے گی۔ اسٹاک تبدیل نہیں ہوگا۔")}</p>
          <div className="cut-print-sign"><span aria-hidden="true" />{t("Marks checked on the cloth by: name, signature and date", "کپڑے پر نشانات جانچنے والا: نام، دستخط اور تاریخ")}</div>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
    {step === 2 && !!pieces.length && <section className="cut-table">
      <h3>{choice === "fixed" ? t("Fixed grid", "مقررہ جال") : t("Shifted strips", "سرکی ہوئی پٹیاں")}, {t(`${pieces.length} pieces`, `${pieces.length} ٹکڑے`)}</h3>
      <p>{t("Measure each start from the top left of the fabric. All distances in mm. Keep the grain vertical.", "ہر ٹکڑے کی شروعات کپڑے کے اوپر بائیں کونے سے ناپیں۔ تمام فاصلے ملی میٹر میں ہیں۔ تانا عمودی رکھیں۔")}</p>
      <div><table><thead><tr><th>{t("Piece", "ٹکڑا")}</th><th>{t("From left", "بائیں سے")}</th><th>{t("From top", "اوپر سے")}</th></tr></thead>
        <tbody>{pieces.map(({x,y}, i) => <tr key={i}><th scope="row">{i+1}</th><td>{x}</td><td>{y}</td></tr>)}</tbody>
      </table></div>
    </section>}
  </section>;
}
