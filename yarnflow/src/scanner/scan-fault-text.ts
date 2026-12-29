import type { ScanResult } from "./scanner-client";

export type FaultHeadline = { tone: "flag" | "pass" | "check"; en: string; ur: string };

/** Headline for the fault block; null hides it (no fault model, or the check did not run). */
export function faultHeadline(fault: ScanResult["fault"]): FaultHeadline | null {
  if (!fault || fault.skipped_reason) return null;
  if (fault.reference === "self_relative")
    return fault.is_fault
      ? {
          tone: "check",
          en: "Unusual area marked. Fabric unlike the fabrics the fault check learned: check by eye.",
          ur: "غیر معمولی حصہ نشان زد ہے۔ یہ کپڑا ان کپڑوں جیسا نہیں جن پر خرابی جانچنے والا ماڈل سکھایا گیا: آنکھ سے جانچیں۔",
        }
      : {
          tone: "check",
          en: "Fabric unlike the fabrics the fault check learned. Marked spots are only unusual areas: check by eye.",
          ur: "یہ کپڑا ان کپڑوں جیسا نہیں جن پر خرابی جانچنے والا ماڈل سکھایا گیا۔ نشان زد جگہیں صرف غیر معمولی حصے ہیں: آنکھ سے جانچیں۔",
        };
  return fault.is_fault
    ? { tone: "flag", en: "Possible fabric fault: look at the marked area", ur: "کپڑے میں ممکنہ خرابی: نشان زد حصے کو دیکھیں" }
    : { tone: "pass", en: "No fabric fault found", ur: "کپڑے میں کوئی خرابی نہیں ملی" };
}

export type Pair = { en: string; ur: string };
export type VerdictCode = "no_fault" | "possible_fault" | "retake" | "not_checked";
/** The scanner's plain answer, in the app's own words in both languages. Server text that the app does not know
 * is kept as detail, as the server wrote it. */
export type FaultVerdict = {
  code: VerdictCode;
  /** The app's own headline for this verdict. */
  headline: Pair;
  /** A second line from the server's text, when it says more than the headline. */
  detail: Pair | null;
  /** How sure the scanner is (no_fault only, today). */
  confidence: Pair | null;
  /** What to fix in the photo, in order: the whole answer for retake, an aside on possible_fault. */
  reasons: Pair[];
  /** What this answer can miss, or why the check did not run. */
  note: Pair | null;
};

const CODES: readonly VerdictCode[] = ["no_fault", "possible_fault", "retake", "not_checked"];

const CONFIDENCE: Record<string, Pair> = {
  high: { en: "Very sure", ur: "پورا یقین" },
  medium: { en: "Fairly sure", ur: "کافی حد تک یقین" },
  low: { en: "Not very sure", ur: "زیادہ یقین نہیں" },
};

/** services/vision/fault_verdict.py RETAKE_TEXT, keyed by what each sentence is about. */
const RETAKE: { match: RegExp; text: Pair }[] = [
  { match: /too dark/i, text: { en: "Too dark. Move to brighter light.", ur: "تصویر بہت اندھیری ہے۔ زیادہ روشنی میں لیں۔" } },
  { match: /too bright|glare/i, text: { en: "Too bright or shiny. Turn off the flash and keep direct light off the cloth.", ur: "تصویر بہت روشن ہے یا چمک رہی ہے۔ فلیش بند کریں اور کپڑے پر سیدھی روشنی نہ پڑنے دیں۔" } },
  { match: /blur/i, text: { en: "Blurred. Hold the phone still and tap the cloth to focus.", ur: "تصویر دھندلی ہے۔ فون ہلائے بغیر پکڑیں اور فوکس کے لیے کپڑے پر ٹیپ کریں۔" } },
  { match: /too far|too small/i, text: { en: "Too far away. Move closer so the cloth fills most of the photo.", ur: "کپڑا بہت دور ہے۔ قریب جائیں تاکہ کپڑا تصویر کا زیادہ حصہ بھر دے۔" } },
];

/** Sentences the scanner sends today (fault_verdict.py), with their Urdu. */
const KNOWN: Record<string, string> = {
  "Every part of the cloth looks like the rest of it.": "کپڑے کا ہر حصہ باقی کپڑے جیسا ہے۔",
  "This fabric is unlike the ones the fault model was trained on, so the photo was checked against itself. That finds holes and spots well; a faint stain or a single missing yarn can be missed.":
    "یہ کپڑا ان کپڑوں جیسا نہیں جن پر خرابی جانچنے والا ماڈل سکھایا گیا، اس لیے تصویر کو اسی کپڑے کے باقی حصے سے ملا کر جانچا گیا۔ اس طرح سوراخ اور دھبے اچھی طرح پکڑے جاتے ہیں؛ ہلکا داغ یا ایک غائب دھاگا رہ سکتا ہے۔",
  "garment too small for a close-up fault check": "قریب سے خرابی جانچنے کے لیے لباس تصویر میں بہت چھوٹا ہے",
};

const HEADLINE: Record<VerdictCode, Pair> = {
  no_fault: { en: "No faults found.", ur: "کوئی خرابی نہیں ملی۔" },
  possible_fault: { en: "Possible fault. Look at the marked area.", ur: "ممکنہ خرابی۔ نشان زد حصہ دیکھیں۔" },
  retake: { en: "Take the photo again.", ur: "تصویر دوبارہ لیں۔" },
  not_checked: { en: "The fault check did not run.", ur: "خرابی کی جانچ نہیں ہوئی۔" },
};

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
/** Known server sentence: its Urdu; anything else: the server's words in both languages. */
const known = (en: string): Pair => hintSentence(en) ?? { en, ur: Object.hasOwn(KNOWN, en) ? KNOWN[en] : en };
const cap = (s: string) => s.replace(/^./, (c) => c.toUpperCase());

export function retakeText(reason: string): Pair {
  return RETAKE.find((r) => r.match.test(reason))?.text ?? { en: reason, ur: reason };
}

/** The plain verdict, or null on a scanner that does not send one (older scanners keep faultHeadline). */
export function faultVerdict(fault: ScanResult["fault"]): FaultVerdict | null {
  const code = fault?.verdict;
  if (!fault || !code || !CODES.includes(code)) return null;
  const said = text(fault.verdict_text);
  const reasons = (Array.isArray(fault.retake_reasons) ? fault.retake_reasons : [])
    .map(text).filter(Boolean).map(retakeText);
  const noteText = text(fault.verdict_note);
  let detail: Pair | null = null;
  let note: Pair | null = noteText ? known(noteText) : null;
  if (code === "no_fault") {
    const rest = said.replace(/^No faults? found\.?\s*/i, "");
    if (rest && rest !== said) detail = known(rest);
    else if (said && !/^No faults? found\.?$/i.test(said)) detail = known(said);
  } else if (code === "not_checked") {
    const why = said.match(/^The fault check did not run:\s*(.+?)\.?$/i)?.[1] ?? text(fault.skipped_reason);
    if (why) detail = { en: cap(why) + ".", ur: Object.hasOwn(KNOWN, why) ? KNOWN[why] + "۔" : cap(why) + "." };
    else if (said && said !== HEADLINE.not_checked.en) detail = known(said);
  } else if (code === "possible_fault") {
    if (said && !/^Possible fault:/i.test(said)) detail = known(said);
  } else if (code === "retake") {
    if (!reasons.length && said) reasons.push(retakeText(said));
  }
  if (note && detail && note.en === detail.en) note = null;
  const level = text(fault.confidence);
  return {
    code,
    headline: HEADLINE[code],
    detail,
    confidence: Object.hasOwn(CONFIDENCE, level) ? CONFIDENCE[level] : null,
    reasons,
    note,
  };
}

/** Which check marked a region, as a short tag; null when the scanner does not say. */
export function foundByText(found: unknown): Pair | null {
  if (found === "pattern") return { en: "Pattern check", ur: "پیٹرن کی جانچ" };
  if (found === "model") return { en: "Fault model", ur: "خرابی کا ماڈل" };
  return null;
}

/** Knit and woven, said the way a worker knows them, with what it means for the fault check. */
export function structureText(label: string | null | undefined): { name: Pair; line: Pair } | null {
  if (label === "knit")
    return {
      name: { en: "Knit (like a t-shirt)", ur: "نِٹ (ٹی شرٹ جیسا)" },
      line: {
        en: "Made of loops, so it stretches. Look for holes and dropped stitches (ladders).",
        ur: "دھاگے کے پھندوں سے بنتا ہے، اس لیے کھنچتا ہے۔ سوراخ اور چھوٹے ہوئے ٹانکے (سیڑھی) دیکھیں۔",
      },
    };
  if (label === "woven")
    return {
      name: { en: "Woven (like a shirt)", ur: "وون (قمیض جیسا)" },
      line: {
        en: "Threads cross over and under, so it holds its shape. Look for broken or thick threads.",
        ur: "دھاگے ایک دوسرے کے اوپر نیچے سے گزرتے ہیں، اس لیے شکل برقرار رہتی ہے۔ ٹوٹے یا موٹے دھاگے دیکھیں۔",
      },
    };
  return null;
}

/** A spot only the pattern check found (fault.hints): worth a look, never a fault. */
export const HINT_TITLE: Pair = { en: "Look here", ur: "یہاں دیکھیں" };
export const HINT_LINE: Pair = { en: "Worth a quick look: the weave changes here", ur: "ایک نظر دیکھ لیں: یہاں بُنائی بدلتی ہے" };

/** fault_verdict.py hint_text(): "Worth a quick look: the weave changes in one spot / N spots, marked on the photo." */
export function hintSentence(en: string): Pair | null {
  const m = en.match(/^Worth a quick look: the weave changes in (?:one spot|(\d+) spots), marked on the photo\.$/i);
  if (!m) return null;
  return m[1]
    ? { en, ur: `ایک نظر دیکھ لیں: ${m[1]} جگہوں پر بُنائی بدلتی ہے، تصویر پر نشان لگے ہیں۔` }
    : { en, ur: "ایک نظر دیکھ لیں: ایک جگہ بُنائی بدلتی ہے، تصویر پر نشان لگا ہے۔" };
}

/** The fabric-type row when the scanner declined: an honest not sure, never a guess. */
export const FABRIC_TYPE_UNSURE: { name: Pair; line: Pair } = {
  name: { en: "Not sure", ur: "یقین نہیں" },
  line: { en: "Fabric type wasn't clear from this photo", ur: "اس تصویر سے کپڑے کی قسم واضح نہیں ہوئی" },
};

const FABRIC_TYPES: Record<string, Pair> = {
  cambric: { en: "Cambric", ur: "کیمبرک" },
  chiffon: { en: "Chiffon", ur: "شیفون" },
  cotton: { en: "Cotton", ur: "کاٹن" },
  dobby: { en: "Dobby", ur: "ڈوبی" },
  jacquard: { en: "Jacquard", ur: "جیکارڈ" },
  karandi: { en: "Karandi", ur: "کرنڈی" },
  khaddar: { en: "Khaddar", ur: "کھدر" },
  lawn: { en: "Lawn", ur: "لان" },
  linen: { en: "Linen", ur: "لینن" },
  net: { en: "Net", ur: "نیٹ" },
  silk: { en: "Silk", ur: "ریشم" },
  slub: { en: "Slub", ur: "سلب" },
  velvet: { en: "Velvet", ur: "مخمل" },
  viscose: { en: "Viscose", ur: "ویسکوز" },
  wash_and_wear: { en: "Wash & wear", ur: "واش اینڈ ویئر" },
  boski: { en: "Boski", ur: "بوسکی" },
  marina: { en: "Marina", ur: "مرینا" },
  dhanak: { en: "Dhanak", ur: "دھنک" },
  organza: { en: "Organza", ur: "آرگنزا" },
  georgette: { en: "Georgette", ur: "جارجٹ" },
  crepe: { en: "Crepe", ur: "کریپ" },
  satin: { en: "Satin", ur: "ساٹن" },
  denim: { en: "Denim", ur: "ڈینم" },
  jersey: { en: "Jersey", ur: "جرسی" },
  fleece: { en: "Fleece", ur: "فلیس" },
  wool: { en: "Wool", ur: "اون" },
};

/** A fabric-type label (khaddar, wash_and_wear ...) in both languages; an unknown one keeps its own words. */
const FABRIC_FAMILIES: Record<string, Pair> = {
  sheer: { en: "Sheer", ur: "باریک" },
  shiny: { en: "Shiny", ur: "چمکدار" },
  "light cotton": { en: "Light cotton", ur: "ہلکی سوتی" },
  "winter weave": { en: "Winter weave", ur: "سردیوں کی بُنائی" },
  "patterned weave": { en: "Patterned weave", ur: "نقش دار بُنائی" },
  knit: { en: "Knit", ur: "بُنا ہوا" },
};

type FabricExtra = {
  family?: { label: string; confidence: number; types: string[] } | null;
  answer_set?: string[];
  set_coverage?: number | null;
};

/** The line under the fabric type: its family when that groups several look-alike types, and the
 * answer set when it holds two or three types, e.g. "Sheer family, 92% sure · Chiffon or Georgette,
 * right 9 times in 10". Null when there is nothing beyond the answer itself. */
export function fabricTypeLine(ft: FabricExtra): Pair | null {
  const parts: Pair[] = [];
  const fam = ft.family;
  if (fam && fam.types.length > 1 && Object.hasOwn(FABRIC_FAMILIES, fam.label)) {
    const n = FABRIC_FAMILIES[fam.label];
    const pct = `${Math.round(fam.confidence * 100)}%`;
    parts.push({ en: `${n.en} family, ${pct} sure`, ur: `${n.ur} قسم، ${pct} یقین` });
  }
  const set = ft.answer_set ?? [];
  // A long set ("one of 9 fabrics") tells the reader nothing, so only a short one is shown.
  if (set.length > 1 && set.length <= 3 && ft.set_coverage) {
    const names = set.map(fabricTypeName);
    const times = Math.round(ft.set_coverage * 10);
    parts.push({
      en: `${names.map((x) => x.en).join(" or ")}, right ${times} times in 10`,
      ur: `${names.map((x) => x.ur).join(" یا ")}، 10 میں سے ${times} بار درست`,
    });
  }
  if (!parts.length) return null;
  return { en: parts.map((x) => x.en).join(" · "), ur: parts.map((x) => x.ur).join(" · ") };
}

export function fabricTypeName(label: string): Pair {
  const key = label.trim().toLowerCase().replace(/[\s-]+/g, "_").replace(/&/g, "and");
  if (Object.hasOwn(FABRIC_TYPES, key)) return FABRIC_TYPES[key];
  const words = label.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());
  return { en: words, ur: words };
}
