/** Wire contract: TexPilot main /services/api/schemas.py, POST /api/v1/scan. */
export interface HeadPrediction {
  label: string;
  confidence: number;
  topk: [string, number][];
}
export type HeadName = "structure" | "treatment" | "fibre_family";
export interface FaultHint {
  box: [number, number, number, number];
  score: number;
  found_by?: "pattern" | null;
  hint?: boolean | null;
}
export interface FabricType {
  /** Which head answered, e.g. "local_fabric_pk". */
  head: string;
  answered: boolean;
  label: string | null;
  confidence: number | null;
  /** What a head that declined was weighing: details only, never the answer. */
  candidates: [string, number][];
  /** The family of look-alike types ("sheer", "light cotton" ...) and its summed probability. */
  family?: { label: string; confidence: number; types: string[] } | null;
  /** Types that together hold the right one on `set_coverage` of photos (conformal prediction). */
  answer_set?: string[];
  set_coverage?: number | null;
}
export interface ScanResult {
  scan_id: string;
  flat_fabric?: boolean;
  verdict: "PASS" | "FLAG" | "INSUFFICIENT_EVIDENCE";
  structure: HeadPrediction | null;
  treatment: HeadPrediction | null;
  fibre_family: HeadPrediction | null;
  garment: {
    label: string;
    confidence: number | null;
    box: [number, number, number, number];
  } | null;
  stated_composition: {
    source: "care_label" | "purchase_order" | null;
    fibers: { name: string; pct: number }[];
    ocr_confidence: number | null;
    section: string | null;
  };
  flags: { code: string; message: string; severity: string }[];
  /** For heads that abstained: what they were weighing. Never a verdict. */
  candidates: Partial<Record<HeadName | string, [string, number][]>>;
  /** Heads the factory taught the scanner (e.g. "wash"); null where that head abstained. */
  custom: Record<string, HeadPrediction | null>;
  /** What to order to make this fabric: the label's blend, then the typical yarn. Older servers omit it. */
  yarn_advice?: string[];
  /** How long each model took on this scan, in ms (total, garment_detector, fabric_model, ...). */
  timings_ms?: Record<string, number>;
  /** Fabric fault check; absent or null when the scanner serves no fault model. */
  fault?: {
    score: number;
    is_fault: boolean;
    threshold: number;
    /** Full-photo coordinates, after EXIF rotation. Absent on older scanners. */
    regions?: {
      box: [number, number, number, number];
      score: number;
      /** Which check found it: the fault model, or the training-free pattern check. Absent on older scanners. */
      found_by?: "model" | "pattern" | null;
    }[];
    heatmap_png_b64: string | null;
    model_version: string;
    /** Set when the check did not run (e.g. the garment is too small in the photo). */
    skipped_reason: string | null;
    /** Which rule judged the photo: the fixed trained limit, or the photo's own level. Absent on older scanners. */
    reference?: "trained" | "self_relative" | null;
    /** The plain answer (scan-fault-text.ts faultVerdict reads it). All absent on older scanners. */
    verdict?: "no_fault" | "possible_fault" | "retake" | "not_checked" | null;
    verdict_text?: string | null;
    /** no_fault: high on a fabric like the trained ones, medium when judged against the rest of the photo. */
    confidence?: "high" | "medium" | "low" | null;
    /** What to fix in the photo, one sentence each. */
    retake_reasons?: string[];
    checked_by?: string[];
    /** What the answer can miss, when that matters. */
    verdict_note?: string | null;
    pattern_score?: number | null;
    pattern_threshold?: number | null;
    /** Spots only the pattern check found: worth a quick look, never faults (not in regions, is_fault or the
     * verdict). Absent on older scanners; malformed entries are dropped. */
    hints?: FaultHint[];
  } | null;
  /** The fabric type (khaddar, lawn ...). answered false: the scanner was not sure and gives no label. Absent on
   * older scanners; a malformed one is dropped. */
  fabric_type?: FabricType | null;
  capture_quality: {
    blur: number | null;
    exposure: string | null;
    framing: string | null;
  };
  model_version: string;
  kb_version: string;
  timestamp: string;
}
/** What the answer card shows for a head: its accepted prediction, else its best guess (the user wants an answer
 * with its confidence, never "not sure"). */
export function noFabricFound(result: ScanResult): boolean {
  return result.flags.some(({ code }) => code === "NO_FABRIC_FOUND");
}

export function topGuess(
  head: Pick<HeadPrediction, "label" | "confidence"> | null | undefined,
  near: [string, number][] | undefined,
): [string, number] | null {
  return head ? [head.label, head.confidence] : near?.[0] ?? null;
}
export interface ModelInfo {
  ready: boolean;
  model_version: string;
  mode: string;
  verified: boolean;
}
export type ScanErrorCode =
  | "endpoint"
  | "insecure"
  | "offline"
  | "unreachable"
  | "timeout"
  | "aborted"
  | "invalid-image"
  | "too-large"
  | "response"
  | "stub"
  | "server"
  | "unsupported";
export class ScanError extends Error {
  code: ScanErrorCode;
  detail: string;
  constructor(code: ScanErrorCode, detail = "") {
    super(code);
    this.name = "ScanError";
    this.code = code;
    this.detail = detail;
  }
}
export function normalizeEndpoint(value: string, securePage = true): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new ScanError("endpoint");
  }
  if (
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new ScanError("endpoint");
  if (securePage && url.protocol !== "https:") throw new ScanError("insecure");
  return url.href.replace(/\/$/, "").replace(/\/api\/v1(\/(scan|model|spec))?\/?$/, "");
}
export function validateImage(
  file: Pick<File, "size" | "type" | "name">,
): void {
  if (file.size === 0) throw new ScanError("invalid-image");
  if (file.size > 10 * 1024 * 1024) throw new ScanError("too-large");
  if (
    ![
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "image/bmp",
    ].includes(file.type)
  )
    throw new ScanError("unsupported");
}
const record = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const score = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1;
function head(value: unknown): value is HeadPrediction | null {
  return (
    value === null ||
    (record(value) &&
      typeof value.label === "string" &&
      score(value.confidence) &&
      Array.isArray(value.topk) &&
      value.topk.every(
        (pair) =>
          Array.isArray(pair) &&
          pair.length === 2 &&
          typeof pair[0] === "string" &&
          score(pair[1]),
      ))
  );
}
export function parseScanResult(value: unknown): ScanResult {
  if (
    !record(value) ||
    typeof value.scan_id !== "string" ||
    (value.flat_fabric !== undefined && typeof value.flat_fabric !== "boolean") ||
    (value.flat_fabric === true && value.garment !== null) ||
    !["PASS", "FLAG", "INSUFFICIENT_EVIDENCE"].includes(
      String(value.verdict),
    ) ||
    typeof value.model_version !== "string" ||
    typeof value.kb_version !== "string" ||
    typeof value.timestamp !== "string" ||
    !Number.isFinite(Date.parse(value.timestamp)) ||
    !head(value.structure) ||
    !head(value.treatment) ||
    !head(value.fibre_family)
  )
    throw new ScanError("response");
  if (value.model_version.toLowerCase().includes("stub"))
    throw new ScanError("stub");
  if (
    value.yarn_advice !== undefined &&
    !(Array.isArray(value.yarn_advice) && value.yarn_advice.every((x) => typeof x === "string"))
  )
    throw new ScanError("response");
  if (
    value.timings_ms !== undefined &&
    !(record(value.timings_ms) && Object.values(value.timings_ms).every((x) => typeof x === "number" && Number.isFinite(x)))
  )
    throw new ScanError("response");
  const fault = value.fault;
  if (
    fault != null &&
    !(
      record(fault) &&
      typeof fault.score === "number" &&
      Number.isFinite(fault.score) &&
      typeof fault.threshold === "number" &&
      Number.isFinite(fault.threshold) &&
      typeof fault.is_fault === "boolean" &&
      typeof fault.model_version === "string" &&
      (value.flat_fabric !== true || fault.skipped_reason != null ||
        (Array.isArray(fault.regions) && fault.is_fault === (fault.regions.length > 0) && fault.reference != null)) &&
      (fault.regions === undefined ||
        (Array.isArray(fault.regions) && fault.regions.length <= 5 &&
          fault.regions.every(r =>
            record(r) && Number.isFinite(r.score) &&
            Array.isArray(r.box) && r.box.length === 4 && r.box.every(score) &&
            r.box[0] < r.box[2] && r.box[1] < r.box[3]
          ))) &&
      (fault.heatmap_png_b64 == null || (typeof fault.heatmap_png_b64 === "string" && /^[A-Za-z0-9+/=]+$/.test(fault.heatmap_png_b64))) &&
      (fault.skipped_reason == null || typeof fault.skipped_reason === "string") &&
      (fault.reference == null || fault.reference === "trained" || fault.reference === "self_relative")
    )
  )
    throw new ScanError("response");
  const composition = value.stated_composition;
  const quality = value.capture_quality;
  if (
    !record(composition) ||
    ![null, "care_label", "purchase_order"].includes(
      composition.source as null,
    ) ||
    !Array.isArray(composition.fibers) ||
    !composition.fibers.every(
      (f) =>
        record(f) &&
        typeof f.name === "string" &&
        typeof f.pct === "number" &&
        Number.isFinite(f.pct) &&
        f.pct >= 0 &&
        f.pct <= 100,
    ) ||
    (composition.ocr_confidence !== null &&
      !score(composition.ocr_confidence)) ||
    (composition.section !== null && typeof composition.section !== "string")
  )
    throw new ScanError("response");
  if (
    !record(quality) ||
    (quality.blur !== null &&
      (typeof quality.blur !== "number" || !Number.isFinite(quality.blur))) ||
    (quality.exposure !== null && typeof quality.exposure !== "string") ||
    (quality.framing !== null && typeof quality.framing !== "string") ||
    !Array.isArray(value.flags) ||
    !value.flags.every(
      (f) =>
        record(f) &&
        typeof f.code === "string" &&
        typeof f.message === "string" &&
        typeof f.severity === "string",
    )
  )
    throw new ScanError("response");
  const garment = value.garment;
  if (
    garment !== null &&
    (!record(garment) ||
      typeof garment.label !== "string" ||
      (garment.confidence !== null && !score(garment.confidence)) ||
      !Array.isArray(garment.box) ||
      garment.box.length !== 4 ||
      !garment.box.every(score))
  )
    throw new ScanError("response");
  const candidates = value.candidates ?? {}; // absent from APIs before candidates existed
  if (
    !record(candidates) ||
    !Object.values(candidates).every(
      (list) =>
        Array.isArray(list) &&
        list.every(
          (pair) =>
            Array.isArray(pair) &&
            pair.length === 2 &&
            typeof pair[0] === "string" &&
            score(pair[1]),
        ),
    )
  )
    throw new ScanError("response");
  const custom = value.custom ?? {}; // absent from APIs before taught heads existed
  if (!record(custom) || !Object.values(custom).every(head)) throw new ScanError("response");
  const out: ScanResult = {
    ...(value as unknown as ScanResult),
    candidates: candidates as ScanResult["candidates"],
    custom: custom as ScanResult["custom"],
  };
  // Additive fields are cleaned, not checked: a malformed one is dropped and the scan still shows. Absent stays absent.
  if (value.fabric_type !== undefined) out.fabric_type = parseFabricType(value.fabric_type);
  if (out.fault && record(fault) && fault.hints !== undefined) out.fault = { ...out.fault, hints: parseHints(fault.hints) };
  return out;
}

const box = (v: unknown): v is [number, number, number, number] =>
  Array.isArray(v) && v.length === 4 && v.every(score) && v[0] < v[2] && v[1] < v[3];

/** Pattern-check hints: additive, so a malformed entry is dropped rather than failing the scan. At most 5. */
export function parseHints(value: unknown): FaultHint[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((r): r is Record<string, unknown> => record(r) && box(r.box) && typeof r.score === "number" && Number.isFinite(r.score))
    .slice(0, 5)
    .map((r) => ({ box: r.box as FaultHint["box"], score: r.score as number, found_by: "pattern", hint: true }));
}

/** The fabric-type answer, or null when absent or malformed (the result then shows no fabric-type row). */
export function parseFabricType(value: unknown): FabricType | null {
  if (!record(value) || typeof value.head !== "string" || typeof value.answered !== "boolean") return null;
  const near = Array.isArray(value.candidates)
    ? value.candidates.filter((p): p is [string, number] => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && score(p[1]))
    : [];
  const extra = fabricTypeExtra(value);
  if (!value.answered) return { head: value.head, answered: false, label: null, confidence: null, candidates: near, ...extra };
  if (typeof value.label !== "string" || !value.label || !score(value.confidence)) return null;
  return { head: value.head, answered: true, label: value.label, confidence: value.confidence, candidates: near, ...extra };
}
/** The optional family and answer set; anything malformed is left out, never a reason to drop the answer. */
function fabricTypeExtra(value: Record<string, unknown>): Pick<FabricType, "family" | "answer_set" | "set_coverage"> {
  const out: Pick<FabricType, "family" | "answer_set" | "set_coverage"> = {};
  const f = value.family;
  if (record(f) && typeof f.label === "string" && f.label && score(f.confidence)) {
    const types = Array.isArray(f.types) ? f.types.filter((x): x is string => typeof x === "string" && !!x) : [];
    out.family = { label: f.label, confidence: f.confidence, types };
  }
  const set = Array.isArray(value.answer_set) ? value.answer_set.filter((x): x is string => typeof x === "string" && !!x) : [];
  if (set.length && score(value.set_coverage)) {
    out.answer_set = set;
    out.set_coverage = value.set_coverage;
  }
  return out;
}
async function request<T>(
  url: string,
  init: RequestInit,
  externalSignal: AbortSignal | undefined,
  timeout: number,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  externalSignal?.addEventListener("abort", abort, { once: true });
  if (externalSignal?.aborted) controller.abort();
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);
  try {
    // The body is read inside the timer too, so a response that stalls after its headers still times out.
    return await read(
      await fetch(url, {
        ...init,
        signal: controller.signal,
        // The published site's sign-in cookie goes only to its own /api/v1; never to another server.
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
      }),
    );
  } catch (e) {
    if (timedOut) throw new ScanError("timeout");
    if (controller.signal.aborted) throw new ScanError("aborted");
    if (e instanceof ScanError) throw e;
    throw new ScanError("unreachable", e instanceof Error ? e.message : "");
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", abort);
  }
}
export async function connectModel(
  endpoint: string,
  signal?: AbortSignal,
): Promise<ModelInfo> {
  const model = await request<{ status: number; ok: boolean; value: unknown }>(
    endpoint + "/api/v1/model",
    { method: "GET" },
    signal,
    120000, // A free serverless host may need to load the models after sleeping.
    async (response) => ({
      status: response.status,
      ok: response.ok,
      value: await response.json().catch(() => null),
    }),
  );
  if (model.status === 404) {
    const health = await request<{ ok: boolean; value: unknown }>(
      endpoint + "/health",
      { method: "GET" },
      signal,
      10000,
      async (response) => ({
        ok: response.ok,
        value: await response.json().catch(() => null),
      }),
    );
    if (!health.ok) throw new ScanError("server");
    const payload = health.value;
    if (!record(payload) || payload.status !== "ok")
      throw new ScanError("response");
    return { ready: true, model_version: "", mode: "unknown", verified: false };
  }
  if (!model.ok) throw new ScanError("server");
  const value = model.value;
  if (
    !record(value) ||
    typeof value.ready !== "boolean" ||
    typeof value.model_version !== "string" ||
    typeof value.mode !== "string"
  )
    throw new ScanError("response");
  if (
    !value.ready ||
    value.model_version.toLowerCase().includes("stub") ||
    value.mode === "stub"
  )
    throw new ScanError("stub");
  return {
    ready: value.ready,
    model_version: value.model_version,
    mode: value.mode,
    verified: true,
  };
}
/** GET /api/v1/fabrics: the fabrics the scanner's fault check can be told a photo is of. */
export interface FaultFabrics {
  fabrics: string[];
  default: string | null;
}
/** How the scanner spells a fabric (services/api/main.py FABRIC_NAME); anything else is dropped. */
const FABRIC_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
export function parseFaultFabrics(value: unknown): FaultFabrics {
  if (!record(value) || !Array.isArray(value.fabrics)) throw new ScanError("response");
  const fabrics = [...new Set(value.fabrics.filter((n): n is string => typeof n === "string" && FABRIC_NAME.test(n)))];
  const fallback = typeof value.default === "string" && fabrics.includes(value.default) ? value.default : null;
  return { fabrics, default: fallback };
}
/** Throws when the scanner has no such list (an older scanner answers 404): the app then offers no choice. */
export async function listFabrics(endpoint: string, signal?: AbortSignal): Promise<FaultFabrics> {
  return request<FaultFabrics>(
    endpoint + "/api/v1/fabrics",
    { method: "GET" },
    signal,
    15000,
    async (response) => {
      if (!response.ok) return failure(response);
      return parseFaultFabrics(await body(response));
    },
  );
}
/** A 422 from the scanner about the fabric (not the photo): the list on the phone is out of date. */
export function fabricRefused(e: unknown): boolean {
  return e instanceof ScanError && e.code === "invalid-image" && e.detail.includes("fault_fabric");
}
export async function analyzeMaterial(
  endpoint: string,
  surface: File,
  label: File | null,
  labelText: string,
  signal?: AbortSignal,
  flatFabric = false,
  faultFabric: string | null = null,
): Promise<ScanResult> {
  validateImage(surface);
  if (label) validateImage(label);
  const form = new FormData();
  form.append("surface_image", surface, surface.name);
  if (flatFabric) form.append("flat_fabric", "true");
  if (faultFabric) form.append("fault_fabric", faultFabric);
  if (label) form.append("label_image", label, label.name);
  if (labelText.trim()) form.append("label_text", labelText.trim());
  return request<ScanResult>(
    endpoint + "/api/v1/scan",
    { method: "POST", body: form },
    signal,
    120000,
    async (response) => {
      if (!response.ok) return failure(response);
      return parseScanResult(await body(response));
    },
  );
}
async function failure(response: Response): Promise<never> {
  let detail = "";
  try {
    const value: unknown = await response.json();
    if (record(value) && typeof value.detail === "string") detail = value.detail;
  } catch {
    /* The status remains useful without JSON. */
  }
  throw new ScanError(
    response.status === 413
      ? "too-large"
      : response.status === 422
        ? "invalid-image"
        : "server",
    detail,
  );
}
async function body(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new ScanError("response");
  }
}

/** Wire contract: POST /api/v1/spec (services/api/spec.py): the yarn to order. */
export interface SpecResult {
  spec_id: string;
  construction: "woven" | "knit";
  dpi: number; // pixels per inch the threads were measured at
  scale_source?: "form" | "file" | "card" | null; // card: the printed TexPilot card
  weave?: string | null; // e.g. "3/1 twill, right-hand"; null for knits or no clear repeat
  density: {
    ends_per_inch: number; // knits: wales
    picks_per_inch: number; // knits: courses
    spread_pct: number;
    tiles: number;
    skew_deg: number;
  };
  weight_gsm: number | null;
  yarn: {
    warp_ne: [number, number];
    weft_ne: [number, number] | null;
    warp_standard_ne: number;
    weft_standard_ne: number | null;
    basis: string;
  } | null;
  stated_composition: ScanResult["stated_composition"];
  yarn_order: string[];
  flags: { code: string; message: string; severity: string }[];
  timestamp: string;
}
export interface SpecOptions {
  dpi?: number;
  construction: "woven" | "knit";
  weight?: number;
  unit?: "gsm" | "oz";
  labelText?: string;
  label?: File | null;
  cardMm?: number; // what the card's black square measures, if it did not print at 30 mm
}
const SCAN_TYPES = ["image/jpeg", "image/png", "image/tiff", "image/webp", "image/bmp"];
/** Flatbed scans: TIFF allowed (scanners' default), and larger than photos. */
export function validateScan(file: Pick<File, "size" | "type" | "name">): void {
  if (file.size === 0) throw new ScanError("invalid-image");
  if (file.size > 60 * 1024 * 1024) throw new ScanError("too-large");
  const tiffByName = !file.type && /\.tiff?$/i.test(file.name);
  if (!SCAN_TYPES.includes(file.type) && !tiffByName) throw new ScanError("unsupported");
}
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const range = (v: unknown): v is [number, number] =>
  Array.isArray(v) && v.length === 2 && v.every(positive);
export function parseSpecResult(value: unknown): SpecResult {
  const d = record(value) ? value.density : null;
  const y = record(value) ? value.yarn : null;
  if (
    !record(value) ||
    typeof value.spec_id !== "string" ||
    !["woven", "knit"].includes(String(value.construction)) ||
    !positive(value.dpi) ||
    (value.scale_source != null && typeof value.scale_source !== "string") ||
    (value.weave != null && typeof value.weave !== "string") ||
    !record(d) ||
    !positive(d.ends_per_inch) ||
    !positive(d.picks_per_inch) ||
    typeof d.spread_pct !== "number" ||
    !Number.isInteger(d.tiles) ||
    typeof d.skew_deg !== "number" ||
    (value.weight_gsm !== null && !positive(value.weight_gsm)) ||
    (y !== null &&
      (!record(y) ||
        !range(y.warp_ne) ||
        (y.weft_ne !== null && !range(y.weft_ne)) ||
        !positive(y.warp_standard_ne) ||
        (y.weft_standard_ne !== null && !positive(y.weft_standard_ne)) ||
        typeof y.basis !== "string")) ||
    !record(value.stated_composition) ||
    !Array.isArray(value.stated_composition.fibers) ||
    !Array.isArray(value.yarn_order) ||
    !value.yarn_order.every((line) => typeof line === "string") ||
    !Array.isArray(value.flags) ||
    !value.flags.every(
      (f) =>
        record(f) &&
        typeof f.code === "string" &&
        typeof f.message === "string" &&
        typeof f.severity === "string",
    ) ||
    typeof value.timestamp !== "string" ||
    !Number.isFinite(Date.parse(value.timestamp))
  )
    throw new ScanError("response");
  return value as unknown as SpecResult;
}
export async function analyzeSpec(
  endpoint: string,
  scan: File,
  options: SpecOptions,
  signal?: AbortSignal,
): Promise<SpecResult> {
  validateScan(scan);
  // The label is a care-label photo, so its size error names the label, not the fabric scan.
  if (options.label && options.label.size > 10 * 1024 * 1024) throw new ScanError("too-large", "label");
  if (options.label) validateImage(options.label);
  const form = new FormData();
  form.append("scan_image", scan, scan.name);
  form.append("construction", options.construction);
  if (options.dpi) form.append("dpi", String(options.dpi));
  if (options.cardMm) form.append("card_mm", String(options.cardMm));
  if (options.weight) form.append(options.unit === "oz" ? "oz" : "gsm", String(options.weight));
  if (options.labelText?.trim()) form.append("label_text", options.labelText.trim());
  if (options.label) form.append("label_image", options.label, options.label.name);
  return request<SpecResult>(
    endpoint + "/api/v1/spec",
    { method: "POST", body: form },
    signal,
    120000,
    async (response) => {
      if (!response.ok) return failure(response);
      return parseSpecResult(await body(response));
    },
  );
}
export function resultFilename(result: ScanResult) {
  return (
    "texpilot-scan-" +
    result.scan_id.replace(/[^a-z0-9-]/gi, "").slice(0, 80) +
    ".json"
  );
}

/** The scan ran out of time on the server (TEXPILOT_SCAN_TIMEOUT_S, 90 s by default): an honest "not sure", not a
 * failure. The photo was fine; the same spot is worth trying again. */
export function scanTimedOut(result: ScanResult): boolean {
  return result.flags.some(({ code }) => code === "TIMEOUT");
}

/** Wire contract: scanner/services/inspection/schemas.py, POST /api/v1/roll/grade (RollRequest -> RollReport). */
export type RollBox = [number, number, number, number];
export interface RollFrameScale {
  frame_mm?: [number, number] | null;
  mm_per_px?: number | null;
  image_px?: [number, number] | null;
  rel_uncertainty?: number;
  source?: "rig" | "card" | "weave" | "declared";
}
export interface RollFrameWire {
  frame_id: string;
  start_mm: number;
  x_offset_mm?: number;
  position_uncertainty_mm?: number;
  scale: RollFrameScale;
  along_axis?: "y" | "x";
  regions: { box: RollBox; score: number; type?: string | null }[];
  fault_checked?: boolean;
  reference?: "trained" | "self_relative" | null;
  capture_ok?: boolean;
}
export interface RollGradeRequest {
  roll_id: string;
  width_mm: number;
  length_mm?: number | null;
  construction?: "woven" | "knit";
  units?: "imperial" | "metric";
  acceptance_points?: number;
  min_coverage?: number;
  hole_rule?: "common" | "none";
  machines?: { name: string; circumference_mm: number }[];
  frames: RollFrameWire[];
}
export type RollVerdict = "PASS" | "FAIL" | "BORDERLINE" | "INSUFFICIENT_COVERAGE";
export interface RollDefectWire {
  defect_id: string;
  box_mm: RollBox;
  length_mm: [number, number];
  points: [number, number];
  continuous: boolean;
  full_width: boolean;
  type?: string | null;
  score: number;
  frames: string[];
  yards: number[];
}
export type FindingKind = "repeating" | "lengthwise_line" | "widthwise_mark" | "selvedge" | "cluster" | "scattered";
export interface RollFinding {
  kind: FindingKind;
  message: string;
  likely_cause: string;
  defect_ids: string[];
  position_mm?: number | null;
  period_mm?: number | null;
  roller_diameter_mm?: number | null;
  machine?: string | null;
  p_value?: number | null;
}
export interface RollReportWire {
  roll_id: string;
  grade: {
    verdict: RollVerdict;
    points: [number, number];
    points_per_100: [number, number];
    unit_area: "100 sq yd" | "100 m2";
    acceptance_points: number;
    inspected_length_mm: number;
    coverage: number;
    scheme: string;
  };
  defects: RollDefectWire[];
  linear_units: { index: number; points: [number, number]; inspected: boolean }[];
  findings: RollFinding[];
  gaps: { start_mm: number; end_mm: number }[];
  borderline_defects: string[];
  frames_used: number;
  frames_not_inspected: string[];
  frames_self_relative: string[];
  notes: string[];
  method_version: string;
}
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pair = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && v.every(finite);
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const FINDING_KINDS = ["repeating", "lengthwise_line", "widthwise_mark", "selvedge", "cluster", "scattered"];
export function parseRollReport(value: unknown): RollReportWire {
  const g = record(value) ? value.grade : null;
  if (
    !record(value) ||
    typeof value.roll_id !== "string" ||
    !record(g) ||
    !["PASS", "FAIL", "BORDERLINE", "INSUFFICIENT_COVERAGE"].includes(String(g.verdict)) ||
    !pair(g.points) ||
    !pair(g.points_per_100) ||
    !["100 sq yd", "100 m2"].includes(String(g.unit_area)) ||
    !finite(g.acceptance_points) ||
    !finite(g.inspected_length_mm) ||
    !finite(g.coverage) ||
    typeof g.scheme !== "string" ||
    !Array.isArray(value.defects) ||
    !value.defects.every(
      (d) =>
        record(d) &&
        typeof d.defect_id === "string" &&
        Array.isArray(d.box_mm) && d.box_mm.length === 4 && d.box_mm.every(finite) &&
        pair(d.length_mm) &&
        pair(d.points) &&
        typeof d.continuous === "boolean" &&
        typeof d.full_width === "boolean" &&
        strings(d.frames),
    ) ||
    !Array.isArray(value.findings) ||
    !value.findings.every(
      (f) =>
        record(f) &&
        FINDING_KINDS.includes(String(f.kind)) &&
        typeof f.message === "string" &&
        typeof f.likely_cause === "string" &&
        strings(f.defect_ids) &&
        (f.period_mm == null || finite(f.period_mm)) &&
        (f.position_mm == null || finite(f.position_mm)) &&
        (f.machine == null || typeof f.machine === "string"),
    ) ||
    !Array.isArray(value.gaps) ||
    !value.gaps.every((x) => record(x) && finite(x.start_mm) && finite(x.end_mm)) ||
    !strings(value.borderline_defects) ||
    !strings(value.frames_not_inspected) ||
    !strings(value.frames_self_relative ?? []) ||
    !strings(value.notes ?? [])
  )
    throw new ScanError("response");
  const report = value as unknown as RollReportWire;
  return {
    ...report,
    linear_units: report.linear_units ?? [],
    frames_self_relative: report.frames_self_relative ?? [],
    notes: report.notes ?? [],
  };
}
/** Grade a roll from the fault regions the phone already has: pure arithmetic on the server, under a second. */
export async function gradeRoll(
  endpoint: string,
  roll: RollGradeRequest,
  signal?: AbortSignal,
): Promise<RollReportWire> {
  return request<RollReportWire>(
    endpoint + "/api/v1/roll/grade",
    { method: "POST", body: JSON.stringify(roll), headers: { "Content-Type": "application/json", Accept: "application/json" } },
    signal,
    30000,
    async (response) => {
      if (!response.ok) return failure(response);
      return parseRollReport(await body(response));
    },
  );
}
/** POST /api/v1/roll/calibrate: one photo with the printed card lying flat -> what every photo covers, in mm. */
export interface CardCalibration {
  mm_per_px: number;
  rel_uncertainty: number;
  image_px: [number, number];
  frame_mm: [number, number];
  marker_mm: number;
  tilt_ratio: number;
}
/** POST /api/v1/roll/calibrate-weave: a photo's scale from the spec sheet's ends and picks per inch. */
export interface WeaveCalibration {
  mm_per_px: number;
  rel_uncertainty: number;
  image_px: [number, number];
  frame_mm: [number, number];
  source: "weave";
  cross_checked: boolean;
  skew_deg: number;
  agrees_with_expected?: boolean | null;
  note?: string;
}
function parseCalibration<T extends { mm_per_px: number; rel_uncertainty: number; frame_mm: [number, number] }>(value: unknown): T {
  if (
    !record(value) ||
    !positive(value.mm_per_px) ||
    !finite(value.rel_uncertainty) ||
    !range(value.frame_mm)
  )
    throw new ScanError("response");
  return value as unknown as T;
}
/** The scanner refused a weave measurement because it was not told roughly how wide the photo is. */
export function roughScaleMissing(e: unknown): boolean {
  return e instanceof ScanError && e.code === "invalid-image" && e.detail.includes("give approx_frame_width_mm");
}
export async function calibrateCard(
  endpoint: string,
  photo: File,
  signal?: AbortSignal,
): Promise<CardCalibration> {
  validateImage(photo);
  const form = new FormData();
  form.append("image", photo, photo.name);
  return request<CardCalibration>(
    endpoint + "/api/v1/roll/calibrate",
    { method: "POST", body: form },
    signal,
    60000,
    async (response) => {
      if (!response.ok) return failure(response);
      return parseCalibration<CardCalibration>(await body(response));
    },
  );
}
export async function calibrateWeave(
  endpoint: string,
  photo: File,
  counts: { ends?: number; picks?: number; approxWidthMm?: number },
  signal?: AbortSignal,
): Promise<WeaveCalibration> {
  validateImage(photo);
  const form = new FormData();
  form.append("image", photo, photo.name);
  if (counts.ends) form.append("ends_per_inch", String(counts.ends));
  if (counts.picks) form.append("picks_per_inch", String(counts.picks));
  // The photo's rough width on the cloth: the scanner needs it to tell threads from a beat pattern.
  if (counts.approxWidthMm) form.append("approx_frame_width_mm", String(Math.round(counts.approxWidthMm * 10) / 10));
  return request<WeaveCalibration>(
    endpoint + "/api/v1/roll/calibrate-weave",
    { method: "POST", body: form },
    signal,
    60000,
    async (response) => {
      if (!response.ok) return failure(response);
      return parseCalibration<WeaveCalibration>(await body(response));
    },
  );
}
