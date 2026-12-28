import { copy } from "../shared/ui-copy";
import { Fragment, startTransition, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  Camera,
  Upload,
  Check,
  RefreshCw,
  X,
  WifiOff,
  AlertTriangle,
  LoaderCircle,
  Download,
  Tag,
  StopCircle,
  PlugZap,
  Blend,
  Paintbrush,
  Ruler,
  Scissors,
  ChevronRight,
  ChevronDown,
  ScanLine,
  Layers,
  History,
  Images,
  ShieldCheck,
  Info,
  Hand,
  type LucideIcon,
} from "lucide-react";
import {
  analyzeMaterial,
  connectModel,
  listFabrics,
  fabricRefused,
  normalizeEndpoint,
  validateImage,
  resultFilename,
  topGuess,
  noFabricFound,
  ScanError,
  type ScanResult,
  type ModelInfo,
  type HeadPrediction,
  type FaultFabrics,
} from "./scanner-client";
import {
  FABRIC_TYPE_UNSURE,
  HINT_LINE,
  HINT_TITLE,
  fabricTypeName,
  fabricTypeLine,
  faultHeadline,
  faultVerdict,
  structureText,
} from "./scan-fault-text";
import ScannerArtwork from "./ScannerArtwork";
import FabricChoice from "./FabricChoice";
import { chosenFabric as offered, fabricChoices as choicesOf, rememberFabric, savedFabric } from "./fault-fabric";
import CutPlanner from "./CutPlanner";
import FaultView from "./FaultView";
import { useLanguage } from "../shared/i18n";
import { ScanProgress, useSlowScanner } from "./scan-status";
import heroPhoto from "./assets/fabric-hero.webp";
import "./scan.css";
type T = (en: string, ur?: string) => string;
type Photo = {
  file: File;
  url: string;
};
type Box = [number, number, number, number];

/** A sentence with one value set in peach: the template holds "{n}" where the value goes. */
function rich(text: string, value: string): ReactNode {
  const [before, after = ""] = text.split("{n}");
  return <>{before}<em><bdi>{value}</bdi></em>{after}</>;
}

/** Share of the photo outside every marked box, on a 100 × 100 grid so overlaps count once. Each box marks only
 * the cells whose centres it holds: a nested loop with a closure per cell took ~60 ms on a slow phone. */
function clearShare(boxes: Box[]): number {
  if (!boxes.length) return 1;
  const grid = new Uint8Array(10000);
  // Cell i has its centre at (i + 0.5) / 100; a box [a, b) holds the centres from from(a) up to from(b) - 1.
  // The first cell whose centre is at or past v, by the same test as a cell-by-cell check (no rounding drift).
  const from = (v: number) => {
    let c = Math.min(100, Math.max(0, Math.ceil(v * 100 - 0.5)));
    while (c > 0 && (c - 0.5) / 100 >= v) c--;
    while (c < 100 && (c + 0.5) / 100 < v) c++;
    return c;
  };
  let marked = 0;
  for (const b of boxes) {
    const i1 = from(b[2]), j1 = from(b[3]);
    for (let i = from(b[0]); i < i1; i++) {
      for (let j = from(b[1]); j < j1; j++) {
        if (!grid[i * 100 + j]) { grid[i * 100 + j] = 1; marked++; }
      }
    }
  }
  return 1 - marked / 10000;
}

/** Where a box sits on the photo, in the words a cutter uses. */
function whereOnPhoto(box: Box, t: T): string {
  const cx = (box[0] + box[2]) / 2, cy = (box[1] + box[3]) / 2;
  const row = cy < 1 / 3 ? 0 : cy > 2 / 3 ? 2 : 1;
  const col = cx < 1 / 3 ? 0 : cx > 2 / 3 ? 2 : 1;
  const names: [string, string][][] = [
    [["Top left", "اوپر بائیں"], ["Top", "اوپر"], ["Top right", "اوپر دائیں"]],
    [["Left", "بائیں"], ["Centre", "درمیان"], ["Right", "دائیں"]],
    [["Bottom left", "نیچے بائیں"], ["Bottom", "نیچے"], ["Bottom right", "نیچے دائیں"]],
  ];
  const place = t(...names[row][col]);
  const edge = Math.min(box[0], box[1], 1 - box[2], 1 - box[3]) < 0.06;
  return edge ? `${place}${t(", ", "، ")}${t("near the edge", "کنارے کے قریب")}` : place;
}

/** A round crop of the photo around one box, square in real pixels (ratio is the photo's width / height). */
function cropStyle(url: string, box: Box, ratio: number): CSSProperties {
  const side = Math.min(Math.max((box[2] - box[0]) * ratio, box[3] - box[1]) * 2.2, Math.min(ratio, 1));
  const w = Math.max(side / ratio, 0.04), h = Math.max(side, 0.04);
  const left = Math.min(Math.max((box[0] + box[2]) / 2 - w / 2, 0), 1 - w);
  const top = Math.min(Math.max((box[1] + box[3]) / 2 - h / 2, 0), 1 - h);
  return {
    backgroundImage: `url("${url}")`,
    backgroundSize: `${100 / w}% ${100 / h}%`,
    backgroundPosition: `${w >= 1 ? 50 : (left / (1 - w)) * 100}% ${h >= 1 ? 50 : (top / (1 - h)) * 100}%`,
  };
}

/** What the scanner does, drawn on a denim close-up: a hole, a thick yarn and a stain, each pinned. */
function IdleArt({ t }: { t: T }) {
  const pins = [
    { x: 67.6, y: 28.8, top: 10, name: t("Hole", "سوراخ") },
    { x: 45, y: 70.8, top: 52, name: t("Thick yarn", "موٹا دھاگا") },
    { x: 24.4, y: 89.6, top: 79, name: t("Stain", "داغ") },
  ];
  return (
    <div className="sc-art" dir="ltr" role="img"
      aria-label={t("Example: a denim photo with a hole, a thick yarn and a stain marked", "مثال: ڈینم کی تصویر جس پر سوراخ، موٹا دھاگا اور داغ نشان زد ہیں")}>
      <img src={heroPhoto} alt="" width={780} height={880} decoding="async" />
      {pins.map((p, i) => (
        <span key={i} className="sc-pin" aria-hidden="true"
          style={{ "--x": `${p.x}%`, "--y": `${p.y}%`, "--t": `${p.top}%`, "--i": i } as CSSProperties}>
          <b dir="auto">{p.name}</b>
        </span>
      ))}
    </div>
  );
}

export default function Scanner({
  t,
  factory = '',
  onMeasure,
  serverRequest = 0,
  onRoll,
  onRolls,
  onSample,
}: {
  t: T;
  /** The factory's name, printed on the cut plan. */
  factory?: string;
  /** Opens the Yarn spec scan (printed card + weight), which measures the exact count. */
  onMeasure?: () => void;
  /** Increments when the top bar's menu asks for the scanner server card. */
  serverRequest?: number;
  /** Roll inspection: start a roll, open the rolls kept on this phone, or open the bundled sample roll. */
  onRoll?: () => void;
  onRolls?: () => void;
  onSample?: () => void;
}) {
  const { language } = useLanguage();
  const [endpoint, setEndpoint] = useState(() => {
    try {
      return (
        localStorage.getItem("yf-scanner-endpoint") ||
        import.meta.env.VITE_SCANNER_API_URL ||
        location.origin
      );
    } catch {
      return import.meta.env.VITE_SCANNER_API_URL || location.origin;
    }
  });
  const [draftUrl, setDraftUrl] = useState(endpoint);
  const [configOpen, setConfigOpen] = useState(false);
  const [info, setInfo] = useState<ModelInfo | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [slot, setSlot] = useState<"surface" | "label">("surface");
  const [surface, setSurface] = useState<Photo | null>(null);
  const [label, setLabel] = useState<Photo | null>(null);
  const [labelText, setLabelText] = useState("");
  const [camera, setCamera] = useState(false);
  const [openingCamera, setOpeningCamera] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [previewPaused, setPreviewPaused] = useState(false);
  const [error, setError] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const [scanning, setScanning] = useState(false);
  const slowConnection = useSlowScanner(connecting);
  const slowScan = useSlowScanner(scanning);
  const verySlowScan = useSlowScanner(scanning, 20000);
  // Why the last check of this photo did not give an answer; the photo stays, and the main button tries again.
  const [failure, setFailure] = useState<ScanError["code"] | null>(null);
  const [result, setResult] = useState<ScanResult | null>(null);
  const [planning, setPlanning] = useState(false);
  const [flatFabric, setFlatFabric] = useState(false);
  const [fabrics, setFabrics] = useState<FaultFabrics | null>(null);
  const [faultFabric, setFaultFabric] = useState<string | null>(savedFabric);
  const planButton = useRef<HTMLButtonElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const mounted = useRef(true);
  const photoUrls = useRef(new Set<string>());
  const connectionRequest = useRef<AbortController | null>(null);
  const scanRequest = useRef<AbortController | null>(null);
  const cameraGeneration = useRef(0);
  const nativeCamera = useRef<HTMLInputElement>(null);
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const activePhoto = slot === "surface" ? surface : label;
  // Offered only when the scanner has two or more; a remembered name it no longer has is ignored.
  const fabricChoices = choicesOf(fabrics);
  const chosenFabric = offered(fabricChoices, faultFabric);
  // Fabric scanning has three visible stages: photo, analysis, and result.
  const step = scanning ? 1 : result ? 2 : 0;
  const msg = (e: unknown) => {
    const code = e instanceof ScanError ? e.code : "server";
    return {
      endpoint: t(copy.enterYourTexpilotServerUrlForExample, copy.url),
      insecure: t(copy.thisPublishedWorkspaceNeedsAnHttpsModel, copy.https),
      unreachable: t("Could not reach TexPilot. Check the server address and internet connection.", "TexPilot سے رابطہ نہیں ہوا۔ پتہ اور انٹرنیٹ چیک کریں۔"),
      timeout: t(copy.theModelTookTooLongToRespond, copy.urdu409),
      aborted: t(
        copy.analysisCancelledYourPhotosAreStillAvailable,
        copy.urdu410,
      ),
      stub: t(copy.texpilotIsRunningWithoutItsTrainedModel, copy.scannerV2),
      response: t("The server did not return a result. Check the server address.", "سرور نے نتیجہ نہیں بھیجا۔ سرور کا پتہ چیک کریں۔"),
      server: t(copy.theTexpilotServerCouldNotFinishThis, copy.urdu411),
      unsupported: t(copy.useAJpegPngOrWebpPhoto, copy.jpegPngWebpHeic),
      "too-large": t(copy.thisPhotoIsLargerThan10Mb, copy.urdu412),
      "invalid-image": t(copy.thisPhotoCouldNotBeReadChoose, copy.urdu413),
      offline: t(copy.youAreOfflineYourSelectedPhotosStay, copy.urdu414),
    }[code];
  };
  function stopCamera() {
    cameraGeneration.current++;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setCamera(false);
    setOpeningCamera(false);
  }
  useEffect(() => {
    mounted.current = true;
    const network = () => setOnline(navigator.onLine);
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    return () => {
      mounted.current = false;
      cameraGeneration.current++;
      stream.current?.getTracks().forEach((track) => track.stop());
      connectionRequest.current?.abort();
      scanRequest.current?.abort();
      photoUrls.current.forEach((url) => URL.revokeObjectURL(url));
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
    };
  }, []);
  const previewBlocked = t("Start the preview, or upload a photo.", "پیش نظارہ شروع کریں یا تصویر اپ لوڈ کریں۔");
  useEffect(() => {
    if (camera && video.current && stream.current) {
      video.current.srcObject = stream.current;
      video.current
        .play()
        .then(() => setPreviewPaused(false))
        .catch(() => {
          setPreviewPaused(true);
          setCameraError(previewBlocked);
        });
    }
  }, [camera, previewBlocked]);
  useEffect(() => {
    void checkConnection(endpoint, false);
    return () => connectionRequest.current?.abort();
    // Connection settings submit their own probe. Only the initial probe belongs here.
  }, []);
  async function checkConnection(
    value: string,
    save: boolean,
    fallbackError?: string,
  ) {
    connectionRequest.current?.abort();
    const controller = new AbortController();
    connectionRequest.current = controller;
    setConnecting(true);
    setConnectionError("");
    setInfo(null);
    setFabrics(null);
    try {
      if (!navigator.onLine) throw new ScanError("offline");
      const clean = normalizeEndpoint(value, location.protocol === "https:");
      const data = await connectModel(clean, controller.signal);
      if (!mounted.current || controller.signal.aborted) return;
      if (save) {
        try { localStorage.setItem("yf-scanner-endpoint", clean); } catch { /* Use the endpoint for this visit. */ }
        setEndpoint(clean);
        setDraftUrl(clean);
      }
      setInfo(data);
      setConfigOpen(false);
      void loadFabrics(clean, controller.signal);
    } catch (e) {
      if (!mounted.current || controller.signal.aborted) return;
      // A saved address goes stale when the host changes wifi. This page's own server is
      // the usual model host, so try it before reporting the original failure.
      if (!save && value !== location.origin) {
        void checkConnection(location.origin, true, msg(e));
        return;
      }
      setConnectionError(fallbackError ?? msg(e));
    } finally {
      if (mounted.current && connectionRequest.current === controller)
        setConnecting(false);
    }
  }
  /** The scanner's fabric list. Any failure (an older scanner has none) hides the choice. */
  async function loadFabrics(clean: string, signal?: AbortSignal) {
    try {
      const list = await listFabrics(clean, signal);
      if (mounted.current && !signal?.aborted) setFabrics(list);
    } catch {
      if (mounted.current && !signal?.aborted) setFabrics(null);
    }
  }
  function pickFabric(name: string | null) {
    setFaultFabric(name);
    rememberFabric(name);
  }
  async function openCamera() {
    setCameraError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      // No live preview here (phones allow it only over HTTPS): open the phone's own camera.
      nativeCamera.current?.click();
      return;
    }
    const generation = ++cameraGeneration.current;
    setOpeningCamera(true);
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
      if (!mounted.current || generation !== cameraGeneration.current) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      setCamera(true);
    } catch (e) {
      if (!mounted.current || generation !== cameraGeneration.current) return;
      const denied =
        e instanceof DOMException &&
        (
          [copy.notallowederror, copy.permissiondeniederror] as string[]
        ).includes(e.name);
      setCameraError(
        denied
          ? t(copy.cameraAccessIsBlockedAllowCameraAccess, copy.urdu416)
          : t(copy.theCameraCouldNotStartCloseOther, copy.urdu417),
      );
    } finally {
      if (mounted.current && generation === cameraGeneration.current)
        setOpeningCamera(false);
    }
  }
  function choosePhoto(file: File) {
    try {
      validateImage(file);
      setError("");
      setFailure(null);
      setCameraError("");
      setResult(null);
      const next = { file, url: URL.createObjectURL(file) };
      photoUrls.current.add(next.url);
      const old = slot === "surface" ? surface : label;
      if (old) {
        URL.revokeObjectURL(old.url);
        photoUrls.current.delete(old.url);
      }
      if (slot === "surface") setSurface(next);
      else setLabel(next);
      stopCamera();
    } catch (e) {
      setError(msg(e));
    }
  }
  function capture() {
    const v = video.current;
    if (!v || !v.videoWidth) {
      setCameraError(t(copy.waitForTheCameraPreviewThenCapture, copy.urdu418));
      return;
    }
    const canvas = document.createElement("canvas");
    const factor = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
    canvas.width = Math.round(v.videoWidth * factor);
    canvas.height = Math.round(v.videoHeight * factor);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(v, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (blob && mounted.current)
          choosePhoto(
            new File([blob], `${slot}-${Date.now()}.jpg`, {
              type: "image/jpeg",
            }),
          );
      },
      "image/jpeg",
      0.9,
    );
  }
  function removePhoto() {
    const photo = slot === "surface" ? surface : label;
    if (photo) {
      URL.revokeObjectURL(photo.url);
      photoUrls.current.delete(photo.url);
    }
    if (slot === "surface") setSurface(null);
    else setLabel(null);
    setResult(null);
    setError("");
    setFailure(null);
  }
  async function analyze() {
    if (!surface || !endpoint || scanning) return;
    if (!online) {
      setFailure("offline");
      return;
    }
    stopCamera();
    setSlot("surface");
    setError("");
    setFailure(null);
    setResult(null);
    setScanning(true);
    const controller = new AbortController();
    scanRequest.current = controller;
    // True once the answer is handed to the transition, which ends the analysing screen itself.
    let answered = false;
    try {
      const response = await analyzeMaterial(
        normalizeEndpoint(endpoint, location.protocol === "https:"),
        surface.file,
        label?.file || null,
        labelText,
        controller.signal,
        flatFabric,
        chosenFabric,
      );
      if (mounted.current && !controller.signal.aborted) {
        // The answer replaces the analysing screen in one step, drawn as a transition: React renders it in short
        // slices instead of one long task, and the sweep keeps running until the result is ready to show.
        startTransition(() => {
          setResult(response);
          setScanning(false);
          setInfo({
            ready: true,
            model_version: response.model_version,
            mode: "scanner",
            verified: true,
          });
        });
        answered = true;
      }
    } catch (e) {
      if (!mounted.current) return;
      if (fabricRefused(e)) {
        // The scanner's fabrics changed since this phone listed them: back to automatic.
        pickFabric(null);
        void loadFabrics(normalizeEndpoint(endpoint, location.protocol === "https:"));
        setError(t("That fabric is no longer on the scanner, so the choice is back to Auto. Check the photo again.", "یہ کپڑا اب اسکینر میں نہیں ہے، اس لیے انتخاب واپس خودکار پر ہے۔ تصویر دوبارہ جانچیں۔"));
      } else {
        const code = e instanceof ScanError ? e.code : "server";
        // Cancel is the worker's own choice: a quiet note. Anything else is a failed check with its own screen.
        if (code === "aborted") setError(msg(e));
        else setFailure(!navigator.onLine && (code === "unreachable" || code === "timeout") ? "offline" : code);
      }
    } finally {
      if (mounted.current && !answered) setScanning(false);
    }
  }
  function download() {
    if (!result) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(result, null, 2)], { type: "application/json" }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = resultFilename(result);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const labelFor = (value: string) =>
    ({
      cellulosic: t(copy.cellulosic, copy.urdu419),
      protein: t(copy.protein, copy.urdu420),
      synthetic: t(copy.synthetic, copy.urdu421),
      blend: t(copy.blend, copy.urdu422),
      knit: t(copy.knit, copy.urdu423),
      woven: t(copy.woven, copy.urdu424),
      denim: t("denim", "ڈینم"),
      twill: t("twill", "ٹوئل"),
      poplin: t("poplin", "پاپلن"),
      jersey: t("jersey", "جرسی"),
      velvet: t("velvet", "مخمل"),
      corduroy: t("corduroy", "کارڈورائے"),
      fleece: t("fleece", "فلیس"),
      pants: t("pants", "پتلون"),
      dress: t("dress", "لباس"),
      kurta: t("kurta", "کرتا"),
      brushed: t("brushed", "برش شدہ"),
      elastane: t("elastane", "الاسٹین"),
      cotton: t(copy.cotton, copy.urdu425),
      polyester: t(copy.polyester, copy.urdu426),
      plain: t(copy.plain, copy.urdu427),
      printed: t(copy.printed, copy.urdu428),
      dyed: t(copy.dyed, copy.urdu429),
      untreated: t(copy.untreated, copy.urdu430),
      elastane_spandex: t("elastane (spandex)", "الاسٹین (اسپینڈیکس)"),
      viscose_rayon: t("viscose", "ویسکوز"),
      flax_linen: t("linen", "لینن"),
      t_shirt: t("T-shirt", "ٹی شرٹ"),
      dupatta_shawl: t("dupatta / shawl", "دوپٹہ / شال"),
    })[value] || value.replaceAll("_", " ");
  const pct = (p: number) => `${Math.round(p * 100)}%`;
  // Taught heads (models/custom) report their raw class names; blends are named the way yarn is bought.
  // A grouped head (no ":" in its classes) names the group; the older head names exact percentages.
  const mixGroup: Record<string, string> = {
    cotton: t("Cotton (90%+)", "کاٹن (90%+)"),
    polyester: t("Polyester", "پولیسٹر"),
    nylon: t("Nylon", "نائلون"),
    cotton_polyester: t("Cotton/polyester blend", "کاٹن/پولیسٹر مکس"),
    viscose: t("Viscose / rayon", "وسکوز / ریان"),
    linen: t("Linen / hemp", "لینن / ہیمپ"),
    wool: t("Wool", "اون"),
    acrylic: t("Acrylic", "ایکریلک"),
  };
  const mixText = (key: string) => key.includes(":") ? mixParts(key) : mixGroup[key] ?? key.replaceAll("_", " ");
  const mixParts = (key: string) =>
    key.split(",").map((part) => { const [fibre, pct] = part.split(":"); return `${pct}% ${taughtLabel("fibre", fibre)}`; }).join(", ");
  const taughtLabel = (name: string, label: string) =>
    name === "blend"
      ? ({
          pure: t("Single fibre", "ایک ریشہ"),
          CVC: t("CVC (cotton-rich cotton/polyester)", "سی وی سی"),
          PC: t("PC (polyester-rich polyester/cotton)", "پی سی"),
          stretch: t("Stretch (with spandex/lycra)", "اسٹریچ"),
        })[label] ?? label
      : t(labelFor(label).replace(/^./, (c) => c.toUpperCase()));
  const fibreName = (label: string) =>
    ({
      cellulosic: t("Plant fibre (cotton, linen, viscose)", "پودوں کا ریشہ (کاٹن، لینن، ویسکوز)"),
      synthetic: t("Synthetic (polyester, nylon)", "مصنوعی (پولیسٹر، نائلون)"),
      protein: t("Animal fibre (wool, silk)", "جانوروں کا ریشہ (اون، ریشم)"),
    })[label] ?? labelFor(label);
  // The one thing still missing before Analyze can run (photo first, then model, then internet).
  const analyzeHint = !surface
    ? t("Take or upload a photo first.", "پہلے تصویر لیں یا اپ لوڈ کریں۔")
    : !online
      ? t("Connect to the internet to analyze.", "تجزیے کے لیے انٹرنیٹ سے جڑیں۔")
      : connecting || !info
        ? t("Analysis is available when the scanner connects.", "اسکینر منسلک ہونے پر تجزیہ دستیاب ہوگا۔")
        : null;
  // A failed check, said plainly: what happened, that the photo is kept, and what to do.
  // Offline wins: a check that failed earlier cannot be tried again until the phone is back online.
  const failed = failure && slot === "surface" && surface && !camera && !scanning ? (online ? failure : "offline") : null;
  const failureText: { title: string; line: string } | null = !failed ? null
    : failed === "offline"
      ? online
        ? { title: t("Back online", "انٹرنیٹ واپس آ گیا"), line: t("Your photo is kept. Check it now.", "آپ کی تصویر محفوظ ہے۔ اب جانچیں۔") }
        : { title: t("No internet, so the photo was not checked", "انٹرنیٹ نہیں، اس لیے تصویر نہیں جانچی گئی"),
            line: t("Your photo is kept on this phone. Try again when you are back online.", "آپ کی تصویر اس فون پر محفوظ ہے۔ انٹرنیٹ واپس آئے تو دوبارہ کوشش کریں۔") }
      : failed === "timeout"
        ? { title: t("The scanner took too long", "اسکینر نے بہت دیر لگائی"),
            line: t("Your photo is kept. Try again; the scanner may have been starting up.", "آپ کی تصویر محفوظ ہے۔ دوبارہ کوشش کریں؛ ہو سکتا ہے اسکینر شروع ہو رہا تھا۔") }
        : failed === "unreachable"
          ? { title: t("Could not reach the scanner", "اسکینر سے رابطہ نہیں ہوا"),
              line: t("Check the internet, then try again. Your photo is kept.", "انٹرنیٹ چیک کریں، پھر دوبارہ کوشش کریں۔ آپ کی تصویر محفوظ ہے۔") }
          : failed === "invalid-image" || failed === "too-large" || failed === "unsupported"
            ? { title: t("This photo could not be checked", "یہ تصویر نہیں جانچی جا سکی"), line: msg(new ScanError(failed)) }
            : { title: t("The scanner could not finish", "اسکینر جانچ مکمل نہیں کر سکا"),
                line: t("Your photo is kept. Try again in a moment.", "آپ کی تصویر محفوظ ہے۔ تھوڑی دیر میں دوبارہ کوشش کریں۔") };
  const photoProblem = failed === "invalid-image" || failed === "too-large" || failed === "unsupported";
  const noFabric = result && noFabricFound(result);
  const fullCheck = flatFabric && result?.flat_fabric && result.fault && !result.fault.skipped_reason && !noFabric
    ? result.fault : null;
  // Known flag codes get a translated sentence; unknown codes keep the server's text.
  const flagText = (code: string, message: string) => {
    const known: Record<string, string> = {
      COMPOSITION_IMPLAUSIBLE: t("The label's composition does not fit this fabric type.", "لیبل پر درج بناوٹ اس قسم کے کپڑے سے میل نہیں کھاتی۔"),
      TREATMENT_UNEXPECTED: t("The finish does not match what this fabric usually has.", "کپڑے کی فنش اس قسم کے کپڑے سے میل نہیں کھاتی۔"),
      FAMILY_MISMATCH: t("The fibre does not match the label.", "ریشہ لیبل سے میل نہیں کھاتا۔"),
    };
    return Object.hasOwn(known, code) ? known[code] : message;
  };
  // The fault row that is lit on the photo, and the photo's shape for the round crops.
  const [activeMark, setActiveMark] = useState<number | null>(null);
  const [photoRatio, setPhotoRatio] = useState(1);
  // The ratio belongs to this photo once read; until then the result's photo takes its shape from its own load.
  const [ratioOf, setRatioOf] = useState<string | null>(null);
  const photoKnown = !!surface && ratioOf === surface.url;
  useEffect(() => {
    if (!surface) return;
    const image = new Image();
    image.onload = () => {
      if (!mounted.current) return;
      setPhotoRatio(image.naturalWidth / Math.max(1, image.naturalHeight));
      setRatioOf(surface.url);
    };
    image.src = surface.url;
  }, [surface]);
  useEffect(() => {
    setActiveMark(null);
    // A new answer starts at the top of the page, its sentence first; focus goes to that sentence without a
    // second scroll.
    if (!result) return;
    window.scrollTo({ top: 0, behavior: "instant" });
    resultHeading.current?.focus({ preventScroll: true });
  }, [result]);
  // The lower half of a result is drawn after the first paint of the headline and photo (see resultView).
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    setSettled(false);
    if (!result) return;
    let timer = 0;
    const frame = requestAnimationFrame(() => { timer = window.setTimeout(() => setSettled(true), 0); });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [result]);
  useEffect(() => {
    if (serverRequest) setConfigOpen(true);
  }, [serverRequest]);

  const stage = scanning ? "scanning" : result ? "result" : camera || activePhoto ? "photo" : "idle";
  const canAnalyze = !!surface && !!info && online && !connecting && !camera;
  const stepLabel = t(`Step ${step + 1} of 3`, `مرحلہ ${step + 1} از 3`);

  const fileInput = (label: string) => (
    <label className={`sc-pill is-pale sc-file${scanning ? " is-disabled" : ""}`}>
      <Upload size={18} aria-hidden="true" />
      {label}
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
        disabled={scanning}
        aria-label={t(copy.uploadMaterialPhoto, copy.urdu469)}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) choosePhoto(file);
          e.target.value = "";
        }}
      />
    </label>
  );

  const notice = (text: string, extra?: ReactNode) => (
    <div className="sc-note" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <span>{text}{extra}</span>
    </div>
  );

  // ---- Before the result: one photo, one sentence, two pills ----
  const captureView = (
    <div className="sc-capture">
      {(slot === "label" || label) && !scanning && (
        <div className="sc-slots" role="group" aria-label={t(copy.photoToCapture, copy.urdu446)}>
          {(["surface", "label"] as const).map((s) => (
            <button key={s} type="button" aria-pressed={slot === s} disabled={scanning}
              onClick={() => { stopCamera(); setSlot(s); }}>
              {(s === "surface" ? surface : label) && <Check size={14} aria-hidden="true" />}
              {s === "surface" ? t("Fabric photo", "کپڑے کی تصویر") : t(copy.careLabel, copy.urdu449)}
            </button>
          ))}
        </div>
      )}
      <div
        className={`sc-hero${activePhoto && !camera ? " has-photo" : ""}${camera ? " has-camera" : ""}`}
        data-full-frame={flatFabric && slot === "surface"}
        aria-busy={scanning}
        data-idle-hold={scanning ? "" : undefined}
      >
        {camera ? (
          <video ref={video} autoPlay playsInline muted aria-label={t(copy.liveCameraPreview, copy.urdu451)} />
        ) : activePhoto ? (
          <img
            src={activePhoto.url}
            title={activePhoto.file.name}
            alt={t(
              slot === "surface" ? copy.selectedFabricPhoto : copy.selectedCareLabelPhoto,
              slot === "surface" ? copy.urdu452 : copy.urdu453,
            )}
          />
        ) : slot === "surface" ? (
          <IdleArt t={t} />
        ) : (
          <div className="sc-hero-empty">
            <Tag size={30} strokeWidth={1.6} aria-hidden="true" />
            <p>{t("A sharp photo of the printed care label", "پرنٹ شدہ کیئر لیبل کی صاف تصویر")}</p>
          </div>
        )}
        {(camera || activePhoto) && (
          <span className="sc-corners" aria-hidden="true"><i /><i /><i /><i /></span>
        )}
        {(camera || activePhoto) && !scanning && (
          <span className="sc-hero-chip" data-tone={failed || (!online && !camera && slot === "surface") ? "wait" : undefined}>
            <i aria-hidden="true" />
            {camera ? t(copy.cameraLive, copy.urdu459)
              : failed ? t("Not checked yet", "ابھی نہیں جانچی گئی")
              : !online && slot === "surface" ? t("Waiting for internet", "انٹرنیٹ کا انتظار")
              : t(copy.readyToAnalyze, copy.urdu460)}
          </span>
        )}
        {activePhoto && !camera && !scanning && (
          <button type="button" className="sc-hero-x" onClick={removePhoto}
            aria-label={t(copy.removeSelectedPhoto, copy.urdu470)} title={t("Remove", "ہٹائیں")}>
            <X size={18} aria-hidden="true" />
          </button>
        )}
        {scanning && (
          /* The cloth is checked in tiles: a line sweeps the photo and each tile lights as it passes. */
          <div className="sc-sweep" aria-hidden="true">
            {Array.from({ length: 24 }, (_, i) => <i key={i} style={{ "--row": Math.floor(i / 6) } as CSSProperties} />)}
            <b />
          </div>
        )}
        {scanning && (
          <div className="sc-scanning" role="status">
            {/* A loom at work: warp threads lift in turn while the weft shuttles across. */}
            <span className="sc-loom" aria-hidden="true"><i /><i /><i /><i /><i /><i /><b /></span>
            <span>{t("Checking the cloth", "کپڑا جانچا جا رہا ہے")}</span>
          </div>
        )}
      </div>

      <div className="sc-copy">
        <span className="ui-sr-only">{stepLabel}</span>
        <h2>
          {failureText ? failureText.title
            : !online && activePhoto && !camera && !scanning && slot === "surface" ? t("No internet", "انٹرنیٹ نہیں")
            : scanning
            ? t("Taking a closer look…", "قریب سے دیکھا جا رہا ہے…")
            : camera
              ? t("Fill the frame with cloth", "فریم کو کپڑے سے بھر دیں")
              : activePhoto
                ? slot === "label"
                  ? t("Label added", "لیبل شامل ہو گیا")
                  : t("Ready to check", "جانچ کے لیے تیار")
                : slot === "label"
                  ? t("Add the care label", "کیئر لیبل شامل کریں")
                  : t("Take a photo of the cloth", "کپڑے کی تصویر لیں")}
        </h2>
        {failureText ? <p role="alert">{failureText.line}</p>
          : !online && activePhoto && !camera && !scanning && slot === "surface"
            ? <p>{t("Your photo is kept on this phone. Check it when you are back online.", "آپ کی تصویر اس فون پر محفوظ ہے۔ انٹرنیٹ واپس آئے تو جانچیں۔")}</p>
          : <p>
          {scanning
            ? verySlowScan
              ? t("Still waiting for the scanner. Keep waiting, or cancel and try again; your photo stays.", "ابھی اسکینر کا انتظار ہے۔ انتظار کریں، یا روک کر دوبارہ کوشش کریں؛ آپ کی تصویر محفوظ رہے گی۔")
              : slowScan
              ? t("Analysis is still running. Keep this page open.", "تجزیہ ابھی جاری ہے۔ یہ صفحہ کھلا رکھیں۔")
              : t(copy.detectingFabricStructureAndCheckingTheLabel, copy.urdu462)
            : camera
              ? t("Hold the phone flat over the fabric, in good light.", "فون کو کپڑے کے اوپر سیدھا رکھیں، اچھی روشنی میں۔")
              : activePhoto
                ? slot === "label"
                  ? t("TexPilot will compare the fabric with this label.", "ٹیکس پائلٹ کپڑے کا اس لیبل سے موازنہ کرے گا۔")
                  : flatFabric
                    ? t("The whole photo is checked, so you can plan cuts after.", "پوری تصویر جانچی جائے گی، پھر آپ کٹائی کا منصوبہ بنا سکتے ہیں۔")
                    : t("TexPilot marks holes, stains and loose yarn, and names the fabric.", "ٹیکس پائلٹ سوراخ، داغ اور ڈھیلے دھاگے نشان زد کرتا ہے اور کپڑا پہچانتا ہے۔")
                : slot === "label"
                  ? t("A clear label photo lets TexPilot check the fabric against it.", "لیبل کی صاف تصویر سے ٹیکس پائلٹ کپڑے کو اس سے ملا کر جانچتا ہے۔")
                  : t("Hold the phone flat over the cloth, in good light.", "فون کو کپڑے کے اوپر سیدھا رکھیں، اچھی روشنی میں۔")}
        </p>}
      </div>

      <div className="sc-actions">
        {scanning ? (
          <button type="button" className="sc-pill is-pale is-wide" onClick={() => scanRequest.current?.abort()}>
            <X size={18} aria-hidden="true" />{t(copy.cancelAnalysis, copy.urdu476)}
          </button>
        ) : camera ? (
          <>
            <button type="button" className="sc-pill is-ink" onClick={capture}>
              <Camera size={19} aria-hidden="true" />{t(copy.capturePhoto, copy.urdu464)}
            </button>
            {previewPaused && (
              <button type="button" className="sc-pill is-pale"
                onClick={() => video.current?.play().then(() => setPreviewPaused(false)).catch(() => setCameraError(previewBlocked))}>
                <Camera size={19} aria-hidden="true" />{t("Start camera preview", "کیمرا پیش نظارہ شروع کریں")}
              </button>
            )}
            <button type="button" className="sc-pill is-pale" onClick={stopCamera}>
              <StopCircle size={18} aria-hidden="true" />{t(copy.stopCamera, copy.urdu463)}
            </button>
          </>
        ) : activePhoto ? (
          <>
            {failed && !photoProblem && slot === "surface"
              ? <button type="button" className="sc-pill is-ink" onClick={analyze} disabled={!canAnalyze}>
                  <RefreshCw size={19} aria-hidden="true" />{t("Try again", "دوبارہ کوشش کریں")}
                </button>
              : <button type="button" className="sc-pill is-ink" onClick={analyze} disabled={!canAnalyze || photoProblem}>
                  <ScanLine size={19} aria-hidden="true" />{t("Check fabric", "کپڑا جانچیں")}
                </button>}
            <button type="button" className="sc-pill is-pale" onClick={openCamera} disabled={openingCamera}>
              {openingCamera ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : <Camera size={18} aria-hidden="true" />}
              {openingCamera ? t(copy.openingCamera, copy.urdu465) : t("Retake", "دوبارہ تصویر لیں")}
            </button>
          </>
        ) : (
          <>
            <button type="button" className="sc-pill is-ink" onClick={openCamera} disabled={openingCamera}>
              {openingCamera ? <LoaderCircle className="spin" size={18} aria-hidden="true" /> : <Camera size={19} aria-hidden="true" />}
              {openingCamera ? t(copy.openingCamera, copy.urdu465) : t("Take photo", "تصویر لیں")}
            </button>
            {fileInput(t("Choose photo", "تصویر منتخب کریں"))}
          </>
        )}
        <input
          ref={nativeCamera}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/gif,image/bmp"
          capture="environment"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) choosePhoto(file);
            e.target.value = "";
          }}
        />
      </div>
      {activePhoto && !camera && !scanning && analyzeHint && online && !failed && <p className="sc-hint">{analyzeHint}</p>}
      {cameraError && notice(cameraError)}
      {error && notice(error, surface && (
        <small>{t("Your photo is still here. Check it again when you are ready.", "آپ کی تصویر موجود ہے۔ تیار ہوں تو دوبارہ جانچیں۔")}</small>
      ))}

      {!scanning && (
        <div className="sc-options">
          {slot === "surface" && !activePhoto && !camera && onRoll && (
            <button type="button" className="sc-row is-roll" onClick={onRoll}>
              <span className="sc-row-icon" aria-hidden="true"><Layers size={19} /></span>
              <span className="sc-row-text">
                <strong>{t("Inspect a roll", "رول جانچیں")}</strong>
                <small>{t("Photo by photo along the roll: 4-point score and an A/B/C grade", "رول کے ساتھ تصویر بہ تصویر: 4 پوائنٹ اسکور اور A/B/C گریڈ")}</small>
              </span>
              <ChevronRight size={20} className="sc-row-chevron sc-flip" aria-hidden="true" />
            </button>
          )}
          {slot === "surface" && !activePhoto && !camera && onRolls && (
            <button type="button" className="sc-row" onClick={onRolls}>
              <span className="sc-row-icon" aria-hidden="true"><History size={19} /></span>
              <span className="sc-row-text">
                <strong>{t("Rolls on this phone", "اس فون پر رول")}</strong>
                <small>{t("Grades and reports, kept offline", "گریڈ اور رپورٹس، آف لائن محفوظ")}</small>
              </span>
              <ChevronRight size={20} className="sc-row-chevron sc-flip" aria-hidden="true" />
            </button>
          )}
          {slot === "surface" && (
            <label className="sc-row sc-switch-row">
              <span className="sc-row-icon" aria-hidden="true"><Scissors size={19} /></span>
              <span className="sc-row-text">
                <strong id="sc-flat-name">{t("Flat fabric for cutting", "کٹائی کے لیے ہموار کپڑا")}</strong>
                <small id="sc-flat-note">{flatFabric
                  ? t("Fill the frame with one flat rectangle, grain running top to bottom. The fault check will cover the full photo.", "پورے فریم میں کپڑے کا ایک ہموار مستطیل حصہ رکھیں، تانے کا رخ اوپر سے نیچے ہو۔ پوری تصویر جانچی جائے گی۔")
                  : t("Check the whole photo, then plan cuts", "پوری تصویر جانچیں، پھر کٹائی کا منصوبہ")}</small>
              </span>
              {/* Named by the title alone, so the name stays the same when the switch flips; the note describes it. */}
              <input type="checkbox" role="switch" className="sc-switch" checked={flatFabric}
                aria-labelledby="sc-flat-name" aria-describedby="sc-flat-note"
                onChange={(e) => setFlatFabric(e.target.checked)} />
            </label>
          )}
          {slot === "surface" && fabricChoices.length > 0 && (
            <FabricChoice t={t} id="sc-fabric" choices={fabricChoices} chosen={chosenFabric}
              onPick={(name) => { pickFabric(name); setResult(null); }} />
          )}
          <details className="sc-row-details">
            <summary className="sc-row">
              <span className="sc-row-icon" aria-hidden="true"><Tag size={19} /></span>
              <span className="sc-row-text">
                <strong>{t("Add care label", "کیئر لیبل شامل کریں")}</strong>
                <small>{label || labelText.trim() ? t(copy.added, copy.urdu448) : t(copy.optional, copy.urdu450)}</small>
              </span>
              <ChevronDown size={20} className="sc-row-chevron" aria-hidden="true" />
            </summary>
            <div className="sc-row-body">
              <button className="sc-pill is-pale" type="button" disabled={scanning}
                onClick={() => { stopCamera(); setSlot("label"); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                <Camera size={18} aria-hidden="true" />{label ? t("Change label photo", "لیبل کی تصویر بدلیں") : t("Add label photo", "لیبل کی تصویر شامل کریں")}
              </button>
              <label className="sc-field">
                {t(copy.compositionPrintedOnTheCareLabel, copy.urdu473)}
                <textarea
                  value={labelText}
                  onChange={(e) => { setLabelText(e.target.value); setResult(null); }}
                  maxLength={2000}
                  rows={2}
                  disabled={scanning}
                  placeholder={copy.label60Cotton40Polyester}
                />
              </label>
              <p className="sc-hint">{t(copy.typedCompositionTakesPriorityOverTheLabel, copy.urdu474)}</p>
            </div>
          </details>
        </div>
      )}
      {info && !scanning && (
        <p className="sc-ready"><i aria-hidden="true" />{t("Scanner connected", "اسکینر منسلک ہے")}</p>
      )}
    </div>
  );

  // ---- The result: one sentence, the photo, a few numbers, the marks ----
  const resultView = (() => {
    if (!result) return null;
    const time = (() => {
      const d = new Date(result.timestamp);
      return Number.isFinite(d.getTime())
        ? d.toLocaleTimeString(language === "ur" ? "ur-PK" : "en-GB", { hour: "2-digit", minute: "2-digit" })
        : "";
    })();
    const fabricGuess = topGuess(result.structure, result.candidates.structure);
    const fabricName = fabricGuess ? taughtLabel("structure", fabricGuess[0]) : null;
    // The time is its own left-to-right run, so an Urdu line keeps "10:21 PM" in order.
    const meta = <>{t("Scanned", "اسکین")} <bdi dir="ltr">{time}</bdi>{fabricName && <>{t(", ", "، ")}{fabricName}</>}</>;

    if (noFabric) {
      return (
        <div className="sc-result is-empty">
          <header className="sc-result-head">
            <p className="sc-meta">{meta}</p>
            <h2 ref={resultHeading} tabIndex={-1}>{t("No fabric found.", "تصویر میں کپڑا نہیں ملا۔")}</h2>
            <p>{t("Photograph a garment or a close-up of the fabric.", "کسی لباس کی یا کپڑے کی قریب سے تصویر لیں۔")}</p>
          </header>
          {surface && <figure className="sc-result-media sc-seen"><img src={surface.url} alt={t("The photo that was analysed", "جس تصویر کا تجزیہ ہوا")} /></figure>}
          <div className="sc-actions sc-result-actions">
            <button className="sc-pill is-ink" type="button" onClick={removePhoto}>
              <RefreshCw size={18} aria-hidden="true" />{t("New scan", "نیا اسکین")}
            </button>
          </div>
        </div>
      );
    }

    // Every row shows the model's top answer with its confidence, never "not sure".
    const garment: [string, number | null] | null =
      topGuess(result.custom.garment_type, result.candidates.garment_type) ??
      (result.garment ? [result.garment.label, result.garment.confidence] : null);
    const stated = result.stated_composition.fibers;
    // Composition from the photo only when the taught "mix" head clears its own threshold. Below it the
    // head's top guess is not shown: a photo alone made polyester tees read "100% cotton, 96%".
    const mix = result.custom.mix ? [result.custom.mix.label, result.custom.mix.confidence] as [string, number] : null;
    type Row = {
      key: string; title: string; guess: [string, number] | null; art?: "structure"; icon?: LucideIcon;
      name?: (l: string) => string; text?: string; line?: string; unsure?: boolean;
    };
    const rows: Row[] = [
      { key: "fabric", title: t("Fabric", "کپڑا"), art: "structure" as const, guess: fabricGuess, name: (l: string) => taughtLabel("structure", l) },
      stated.length
        ? { key: "composition", title: t("Composition (from the label)", "بناوٹ (لیبل سے)"), icon: Blend, guess: result.stated_composition.ocr_confidence === null ? null : ["label", result.stated_composition.ocr_confidence] as [string, number],
            text: stated.map((f) => `${f.pct}% ${labelFor(f.name)}`).join(", ") }
        : mix
          ? { key: "composition", title: t("Composition", "بناوٹ"), icon: Blend, guess: mix, name: mixText }
          // Said plainly, with what to do, and without a "No answer" beside it: the line already says so.
          : { key: "composition", title: t("Composition", "بناوٹ"), icon: Blend, guess: null, unsure: true,
              text: t("Can't tell from the photo", "تصویر سے معلوم نہیں ہو سکتا"),
              line: t("Add the care label to read it.", "اسے جاننے کے لیے کیئر لیبل شامل کریں۔") },
      { key: "finish", title: t("Finish", "فنش"), icon: Paintbrush, guess: topGuess(result.custom.finish, result.candidates.finish), name: (l: string) => taughtLabel("finish", l) },
    ];
    // The fabric type (khaddar, lawn ...) when the scanner sends one: its answer, or an honest "Not sure" when it
    // declined. Older scanners send none, and the result is as before.
    const ft = result.fabric_type;
    if (ft) {
      const named = (l: string) => { const n = fabricTypeName(l); return t(n.en, n.ur); };
      // Family and answer set, when the scanner sends them: "Sheer family, 92% sure · Chiffon or Georgette".
      const extra = fabricTypeLine(ft);
      rows.splice(1, 0, ft.answered && ft.label && ft.confidence !== null
        ? { key: "fabric_type", title: t("Fabric type", "کپڑے کی قسم"), icon: Layers, guess: [ft.label, ft.confidence] as [string, number], name: named,
            ...(extra ? { line: t(extra.en, extra.ur) } : {}) }
        : { key: "fabric_type", title: t("Fabric type", "کپڑے کی قسم"), icon: Layers, guess: null, unsure: true,
            text: t(FABRIC_TYPE_UNSURE.name.en, FABRIC_TYPE_UNSURE.name.ur),
            line: extra ? t(extra.en, extra.ur) : t(FABRIC_TYPE_UNSURE.line.en, FABRIC_TYPE_UNSURE.line.ur) });
    }
    const sure = (p: number | null) => p === null
      ? <span className="sc-card-side"><small>{t("No answer", "جواب نہیں")}</small></span>
      : <span className="sc-card-side" data-level={p >= 0.8 ? "high" : p >= 0.5 ? "mid" : "low"}>
          <strong dir="ltr">{pct(p)}</strong><small>{t("sure", "یقین")}</small>
        </span>;

    // Fault first: on the factory floor it is the news. A scanner that sends a plain verdict leads with it; an
    // older one keeps the headline worked out here, and a skipped check (garment too small) shows nothing there.
    const v = faultVerdict(result.fault);
    const h = v ? null : faultHeadline(result.fault);
    // Retake and not-checked have nothing to draw on the photo: they lead the result without the fault view.
    const answered = v && (v.code === "retake" || v.code === "not_checked") ? v : null;
    const fault = (v ? !answered : h) && result.fault && !(flatFabric && !fullCheck) ? result.fault : null;
    const marks = fault ? [...(fault.regions ?? [])].sort((a, b) => b.score - a.score) : [];
    // Pattern-check hints: worth a look, never faults, so they are not numbered or counted in faults or clear %.
    const looks = fault ? [...(fault.hints ?? [])].sort((a, b) => b.score - a.score) : [];
    const tone = fault
      ? fullCheck || h?.tone === "check" ? "check" : v ? (v.code === "possible_fault" ? "flag" : "pass") : h!.tone
      : null;
    const clear = Math.round(clearShare(marks.map((m) => m.box)) * 100);
    const n = marks.length;
    const unusual = !v && fault?.reference === "self_relative";

    let headline: ReactNode;
    let sub: string | null = null;
    // What to do next, when the answer is that something may be wrong.
    let next: string | null = null;
    const nextStep = n === 1
      ? t("Find area 1 on the cloth and check it by hand before cutting.", "کپڑے پر حصہ 1 ڈھونڈیں اور کٹائی سے پہلے ہاتھ سے جانچیں۔")
      : t("Find each numbered area on the cloth and check it by hand before cutting.", "کپڑے پر ہر نمبر والا حصہ ڈھونڈیں اور کٹائی سے پہلے ہاتھ سے جانچیں۔");
    if (answered) {
      headline = t(answered.headline.en, answered.headline.ur);
      if (answered.detail) sub = t(answered.detail.en, answered.detail.ur);
    } else if (fault && v) {
      if (v.code === "possible_fault") {
        headline = n
          ? <>{t(n === 1 ? `1 possible fault.` : `${n} possible faults.`, n === 1 ? `1 ممکنہ خرابی۔` : `${n} ممکنہ خرابیاں۔`)}{" "}
              {fullCheck
                ? rich(t(n === 1 ? "Cut around it, keep {n}." : "Cut around them, keep {n}.", "ان سے بچ کر کاٹیں، {n} بچائیں۔"), `${clear}%`)
                : rich(t("{n} of the cloth is clear.", "کپڑے کا {n} حصہ صاف ہے۔"), `${clear}%`)}</>
          : t(v.headline.en, v.headline.ur);
      } else {
        headline = rich(t("No faults found. {n} clear.", "کوئی خرابی نہیں ملی۔ {n} صاف۔"), "100%");
        if (fullCheck) sub = t("No areas marked. Check the whole piece for missed faults.", "کوئی نشان نہیں ملا۔ رہ جانے والی خرابیوں کے لیے پورا کپڑا جانچیں۔");
      }
      if (v.detail) sub = [t(v.detail.en, v.detail.ur), sub].filter(Boolean).join(" ");
      if (v.code === "possible_fault" && n && !fullCheck) next = nextStep;
    } else if (fault && h) {
      if (h.tone === "check") {
        headline = n
          ? rich(t(n === 1 ? "{n} unusual area. Check it by eye." : "{n} unusual areas. Check them by eye.", "{n} غیر معمولی حصے۔ آنکھ سے جانچیں۔"), String(n))
          : rich(t("{n} for this fabric. Check it by eye.", "{n}۔ آنکھ سے جانچیں۔"), t("No trained reference", "کوئی تربیت یافتہ نمونہ نہیں"));
        sub = t(h.en, h.ur);
      } else if (fault.is_fault) {
        headline = n
          ? <>{t(n === 1 ? `1 possible fault.` : `${n} possible faults.`, n === 1 ? `1 ممکنہ خرابی۔` : `${n} ممکنہ خرابیاں۔`)}{" "}
              {fullCheck
                ? rich(t(n === 1 ? "Cut around it, keep {n}." : "Cut around them, keep {n}.", "ان سے بچ کر کاٹیں، {n} بچائیں۔"), `${clear}%`)
                : rich(t("{n} of the cloth is clear.", "کپڑے کا {n} حصہ صاف ہے۔"), `${clear}%`)}</>
          : rich(t("{n}. Look at the marked area.", "{n}۔ نشان زد حصہ دیکھیں۔"), t("Possible fault", "ممکنہ خرابی"));
        if (n && !fullCheck) next = nextStep;
      } else {
        headline = rich(t("No faults found. {n} clear.", "کوئی خرابی نہیں ملی۔ {n} صاف۔"), "100%");
        if (fullCheck) sub = t("No areas marked. Check the whole piece for missed faults.", "کوئی نشان نہیں ملا۔ رہ جانے والی خرابیوں کے لیے پورا کپڑا جانچیں۔");
      }
    } else if (fabricGuess && fabricName) {
      headline = rich(t(`${fabricName}, {n} sure.`, `${fabricName}، {n} یقین۔`), pct(fabricGuess[1]));
    } else {
      headline = t("The scan is done.", "اسکین مکمل ہو گیا۔");
    }

    const markName = (i: number) => unusual
      ? t(`Unusual area ${i + 1}`, `غیر معمولی حصہ ${i + 1}`)
      : t(`Possible fault ${i + 1}`, `ممکنہ خرابی ${i + 1}`);
    // "Check by eye" only on older scanners that give no verdict; a verdict is the answer itself.
    // What to do with each mark, in the worker's words. Which check found it is in Details, not on the card.
    const advice = fullCheck
      ? t("Cut around it", "اس سے بچ کر کاٹیں")
      : unusual
        ? t("Check it by eye", "آنکھ سے جانچیں")
        : t("Check it by hand", "ہاتھ سے جانچیں");
    // The plain verdict's extras: how sure, what to fix in the photo, and what the check can miss.
    const confidence = v?.confidence && (v.code === "no_fault" || v.code === "possible_fault") ? v.confidence : null;
    const reasons = v?.reasons ?? [];
    const verdictNote = v?.note ?? null;
    const areaShare = (b: Box) => {
      const p = (b[2] - b[0]) * (b[3] - b[1]) * 100;
      return p < 1 ? "<1%" : `${Math.round(p)}%`;
    };

    const seen = surface && (
      <figure className="sc-seen">
        <img src={surface.url} alt={t("The photo that was analysed", "جس تصویر کا تجزیہ ہوا")} />
        {result.garment && (
          <span className="sc-seen-box" style={{
            left: `${result.garment.box[0] * 100}%`,
            top: `${result.garment.box[1] * 100}%`,
            width: `${(result.garment.box[2] - result.garment.box[0]) * 100}%`,
            height: `${(result.garment.box[3] - result.garment.box[1]) * 100}%`,
          }}>
            <b>{labelFor(result.garment.label)}{result.garment.confidence !== null && ` ${pct(result.garment.confidence)}`}</b>
          </span>
        )}
      </figure>
    );

    return (
      <div className="sc-result">
        <header className="sc-result-head" data-verdict={v?.code}>
          <p className="sc-meta">{meta}</p>
          <h2 ref={resultHeading} tabIndex={-1}>{headline}</h2>
          {confidence && (
            <p className="sc-sure" data-level={result.fault?.confidence ?? undefined}>
              <ShieldCheck size={16} aria-hidden="true" />{t(confidence.en, confidence.ur)}
            </p>
          )}
          {sub && <p>{sub}</p>}
          {next && <p className="sc-next"><Hand size={18} aria-hidden="true" /><span>{next}</span></p>}
          {reasons.length > 0 && (
            <div className="sc-fixes">
              <p>{answered ? t("Fix this, then scan again:", "یہ ٹھیک کریں، پھر دوبارہ اسکین کریں:") : t("The photo could be better:", "تصویر بہتر ہو سکتی ہے:")}</p>
              <ul>
                {reasons.map((r, i) => <li key={i}>{t(r.en, r.ur)}</li>)}
              </ul>
            </div>
          )}
          {verdictNote && <p className="sc-verdict-note"><Info size={16} aria-hidden="true" /><span>{t(verdictNote.en, verdictNote.ur)}</span></p>}
        </header>

        <div className="sc-result-media">
          {flatFabric && !fullCheck && !answered &&
            notice(t("Full fabric check unavailable. Check the cloth by hand.", "پورے کپڑے کی جانچ دستیاب نہیں۔ خود کپڑا جانچیں۔"))}
          {fault && tone ? (
            <FaultView
              t={t}
              photoUrl={surface?.url}
              heatmapB64={fault.heatmap_png_b64}
              regions={fault.regions}
              hints={looks}
              tone={tone}
              active={activeMark}
              onActive={setActiveMark}
              photoRatio={photoKnown ? photoRatio : null}
            />
          ) : seen}
        </div>

        <div className="sc-result-body">
          {fault && (
            <dl className="sc-tiles">
              <div><dt>{unusual ? t("Unusual", "غیر معمولی") : t("Faults", "خرابیاں")}</dt><dd>{n}</dd></div>
              <div><dt>{t("Clear", "صاف")}</dt><dd dir="ltr">{clear}%</dd></div>
              {fabricName
                ? <div><dt>{t("Fabric", "کپڑا")}</dt><dd className="is-word">{fabricName}</dd></div>
                : <div><dt>{t("Score", "اسکور")}</dt><dd dir="ltr">{fault.score.toFixed(2)}</dd></div>}
            </dl>
          )}

          {(n > 0 || looks.length > 0) && surface && (
            <ul className="sc-cards" aria-label={t("Marked areas", "نشان زد حصے")}>
              {marks.map((m, i) => (
                <li key={i}>
                  <button type="button" className="sc-card" aria-pressed={activeMark === i}
                    onClick={() => setActiveMark(activeMark === i ? null : i)}>
                    <span className="sc-thumb" style={cropStyle(surface.url, m.box, photoRatio)} aria-hidden="true"><b>{i + 1}</b></span>
                    <span className="sc-card-text">
                      <strong>{markName(i)}</strong>
                      <small>{whereOnPhoto(m.box, t)}</small>
                      <span className="sc-card-line is-peach">{advice}</span>
                    </span>
                    <span className="sc-card-side">
                      <strong dir="ltr">{areaShare(m.box)}</strong>
                      <small>{t("of the photo", "تصویر کا")}</small>
                    </span>
                  </button>
                </li>
              ))}
              {looks.map((m, j) => (
                <li key={`hint-${j}`}>
                  <button type="button" className="sc-card is-hint" aria-pressed={activeMark === n + j}
                    onClick={() => setActiveMark(activeMark === n + j ? null : n + j)}>
                    <span className="sc-thumb is-hint" style={cropStyle(surface.url, m.box, photoRatio)} aria-hidden="true" />
                    <span className="sc-card-text">
                      <strong>{t(HINT_TITLE.en, HINT_TITLE.ur)}</strong>
                      <span className="sc-card-line">{t(HINT_LINE.en, HINT_LINE.ur)}</span>
                      <small>{whereOnPhoto(m.box, t)}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {/* The rest of the answer (what the fabric is, the buttons, details) is drawn a frame later, so the
              news above shows without one long task on a slow phone. Nothing above it moves when it comes. */}
          {settled && <>
          {!flatFabric && (
            <ul className="sc-cards" aria-label={t("What the fabric is", "کپڑا کیا ہے")}>
              {/* A close-up of cloth has no garment: the row shows only when the scanner named one. */}
              {garment && <li>
                <div className="sc-card">
                  <span className="sc-thumb is-art" aria-hidden="true"><ScannerArtwork kind="garment" label={garment?.[0]} /></span>
                  <span className="sc-card-text">
                    <small>{t("Garment", "لباس")}</small>
                    <strong>{garment ? taughtLabel("garment_type", garment[0]) : t("No answer", "جواب نہیں")}</strong>
                  </span>
                  {sure(garment?.[1] ?? null)}
                </div>
              </li>}
              {rows.map((r) => {
                // Knit and woven are said the way a worker knows them, with what each means for the check.
                const st = r.key === "fabric" && r.guess ? structureText(r.guess[0]) : null;
                return (
                <li key={r.key}>
                  <div className="sc-card">
                    <span className="sc-thumb is-art" aria-hidden="true">
                      {r.art && r.guess ? <ScannerArtwork kind={r.art} label={r.guess[0]} /> : r.icon && <r.icon size={22} />}
                    </span>
                    <span className="sc-card-text">
                      <small>{r.title}</small>
                      <strong>{st ? t(st.name.en, st.name.ur) : r.guess && r.name ? r.name(r.guess[0]) : r.text || t("No answer returned", "جواب نہیں ملا")}</strong>
                      {st && <span className="sc-card-line">{t(st.line.en, st.line.ur)}</span>}
                      {r.line && <span className="sc-card-line">{r.line}</span>}
                    </span>
                    {!r.unsure && sure(r.guess ? r.guess[1] : null)}
                  </div>
                </li>
                );
              })}
              <li>
                <div className={`sc-card sc-verdict is-${result.verdict.toLowerCase()}`}>
                  <span className="sc-thumb is-art" aria-hidden="true"><ScannerArtwork kind="verdict" label={result.verdict} /></span>
                  <span className="sc-card-text">
                    <small>{t(copy.careLabel, copy.urdu449)}</small>
                    <strong>
                      {result.verdict === "PASS"
                        ? t("The fabric matches the care label.", "کپڑا کیئر لیبل سے میل کھاتا ہے۔")
                        : result.verdict === "FLAG"
                          ? t("The fabric does not match the care label.", "کپڑا کیئر لیبل سے میل نہیں کھاتا۔")
                          : result.stated_composition.fibers.length === 0
                            // The verdict compares the fabric with its care label; with no label read there is nothing to compare.
                            ? t("No care label was read, so the label was not checked.", "کیئر لیبل نہیں پڑھا گیا، اس لیے لیبل کی جانچ نہیں ہوئی۔")
                            : t("There is not enough evidence to judge the label.", "لیبل کے بارے میں فیصلہ کرنے کے لیے شواہد کافی نہیں۔")}
                    </strong>
                  </span>
                </div>
              </li>
            </ul>
          )}

          <div className="sc-actions sc-result-actions">
            {fullCheck && surface ? (
              <>
                <button className="sc-pill is-pale" type="button" onClick={() => { setResult(null); setSlot("surface"); setError(""); }}>
                  <RefreshCw size={18} aria-hidden="true" />{t("New scan", "نیا اسکین")}
                </button>
                <button type="button" className="sc-pill is-ink" ref={planButton} onClick={() => setPlanning(true)}>
                  <Scissors size={18} aria-hidden="true" />{t("Plan cuts", "کٹائی کا منصوبہ")}
                </button>
              </>
            ) : (
              <>
                {onMeasure && (
                  <button className="sc-pill is-pale" type="button" onClick={onMeasure}>
                    <Ruler size={18} aria-hidden="true" />{t("Yarn count", "یارن کاؤنٹ")}
                  </button>
                )}
                <button className="sc-pill is-ink" type="button" onClick={() => { setResult(null); setSlot("surface"); setError(""); }}>
                  <RefreshCw size={18} aria-hidden="true" />{t("New scan", "نیا اسکین")}
                </button>
              </>
            )}
          </div>

          <div className="sc-options">
            {fullCheck && onMeasure && (
              <button type="button" className="sc-row" onClick={onMeasure}>
                <span className="sc-row-icon" aria-hidden="true"><Ruler size={19} /></span>
                <span className="sc-row-text"><strong>{t("Measure yarn count", "یارن کاؤنٹ ناپیں")}</strong></span>
                <ChevronRight size={20} className="sc-row-chevron sc-flip" aria-hidden="true" />
              </button>
            )}
            <button type="button" className="sc-row" onClick={download}>
              <span className="sc-row-icon" aria-hidden="true"><Download size={19} /></span>
              <span className="sc-row-text"><strong>{t("Download result", "نتیجہ ڈاؤن لوڈ کریں")}</strong></span>
              <ChevronRight size={20} className="sc-row-chevron sc-flip" aria-hidden="true" />
            </button>
            <details className="sc-row-details">
              <summary className="sc-row">
                <span className="sc-row-icon" aria-hidden="true"><ScanLine size={19} /></span>
                <span className="sc-row-text"><strong>{t("Details", "تفصیل")}</strong><small>{t("Model, scores and photo quality", "ماڈل، اسکور اور تصویر کا معیار")}</small></span>
                <ChevronDown size={20} className="sc-row-chevron" aria-hidden="true" />
              </summary>
              <div className="sc-row-body sc-details">
                {fault && seen}
                <dl>
                  <div>
                    <dt>{t("Model version", "ماڈل ورژن")}</dt>
                    <dd>{result.model_version}, {t("Reference set", "حوالہ سیٹ")} {result.kb_version}</dd>
                  </div>
                  {[
                    ["structure", t("Fabric", "کپڑا"), result.structure, labelFor],
                    ["fibre_family", t("Fibre", "ریشہ"), result.fibre_family, fibreName],
                    ...Object.entries(result.custom).map(([name, head]) => [name, taughtLabel("x", name), head, name === "mix" ? mixText : (l: string) => taughtLabel(name, l)] as const),
                  ].map(([name, title, head, nameOf]) => {
                    const options = (head as HeadPrediction | null)?.topk ?? result.candidates[name as string] ?? [];
                    return options.length ? (
                      <div key={name as string}>
                        <dt>{title as string}</dt>
                        <dd>{options.slice(0, 3).map(([l, p]) => `${(nameOf as (l: string) => string)(l)} ${pct(p)}`).join(", ")}</dd>
                      </div>
                    ) : null;
                  })}
                  {result.fault && !result.fault.skipped_reason && (
                    <div>
                      <dt>{t("Fault model", "خرابی کا ماڈل")}</dt>
                      <dd>{result.fault.model_version}</dd>
                      <dt>{t("Fault score", "خرابی کا اسکور")}</dt>
                      <dd>{result.fault.score.toFixed(3)}, {t("limit", "حد")} {result.fault.threshold.toFixed(3)}</dd>
                      {result.fault.reference && (
                        <>
                          <dt>{t("Fault rule", "جانچ کا طریقہ")}</dt>
                          <dd>
                            {result.fault.reference === "trained"
                              ? t("Fixed limit (trained fabrics)", "مقررہ حد (سیکھے ہوئے کپڑے)")
                              : t("This photo's own level", "اسی تصویر کی اپنی سطح")}
                          </dd>
                        </>
                      )}
                    </div>
                  )}
                  {result.timings_ms?.total !== undefined && (
                    <div>
                      <dt>{t("Time", "وقت")}</dt>
                      <dd>{(result.timings_ms.total / 1000).toFixed(2)} s</dd>
                    </div>
                  )}
                  <div>
                    <dt>{t(copy.captureQuality, copy.urdu494)}</dt>
                    <dd>
                      {t(copy.exposure, copy.urdu495)} {result.capture_quality.exposure || "—"}, {t(copy.framing, copy.urdu496)}{" "}
                      {result.capture_quality.framing || "—"}, {t(copy.sharpnessScore, copy.urdu497)}{" "}
                      {result.capture_quality.blur === null ? "—" : result.capture_quality.blur.toFixed(1)}
                    </dd>
                  </div>
                  {!!result.flags.length && (
                    <div>
                      <dt>{t("Model notes", "ماڈل کے نوٹس")}</dt>
                      <dd>{result.flags.filter((flag) => flag.code !== "FAULT_DETECTED").map((flag) => flagText(flag.code, flag.message)).join(", ") || t("No other notes.", "کوئی اور نوٹس نہیں۔")}</dd>
                    </div>
                  )}
                </dl>
              </div>
            </details>
          </div>
          </>}
        </div>
      </div>
    );
  })();

  return (
    <>
    {surface && result && fullCheck &&
      <CutPlanner key={result.scan_id} open={planning} photo={surface} scanId={result.scan_id} factory={factory}
        fault={fullCheck} onClose={() => {
          setPlanning(false);
          requestAnimationFrame(() => planButton.current?.focus());
        }} />}
    <div hidden={planning} className={`sc-scanner sc-stage-${stage}`}>
      {/* Calm status: only when the scanner is not ready. */}
      {connecting && <div className="sc-status"><ScanProgress slow={slowConnection} opening /></div>}
      {!online && !(stage === "photo" && surface && slot === "surface") && (
        <p className="sc-status" role="status">
          <WifiOff size={17} aria-hidden="true" />{msg(new ScanError("offline"))}
        </p>
      )}
      {online && !configOpen && !connecting && connectionError && (
        <div className="sc-status is-off" role="alert">
          <WifiOff size={17} aria-hidden="true" />
          <span><strong>{t("Scanner offline", "اسکینر آف لائن ہے")}</strong><small>{connectionError}</small></span>
          <span className="sc-status-actions">
            <button type="button" className="sc-pill is-ink is-small" onClick={() => void checkConnection(endpoint, false)}>
              <RefreshCw size={15} aria-hidden="true" />{t("Retry", "دوبارہ")}
            </button>
            {onSample && (
              <button type="button" className="sc-pill is-pale is-small" onClick={onSample}>
                <Images size={15} aria-hidden="true" />{t("Try a sample roll", "نمونے کا رول آزمائیں")}
              </button>
            )}
          </span>
        </div>
      )}
      {configOpen && (
        <section className="sc-server" aria-labelledby="sc-server-title">
          <div className="sc-server-head">
            <span className="sc-row-icon" aria-hidden="true"><PlugZap size={19} /></span>
            <div>
              <h2 id="sc-server-title">{t(copy.connectYourTexpilotModel, copy.urdu439)}</h2>
              <p>{t(copy.connectTheModelServerUsedByYour, copy.urdu440)}</p>
            </div>
            <button type="button" className="sc-icon is-small" aria-label={t("Close", "بند کریں")} onClick={() => setConfigOpen(false)}>
              <X size={18} aria-hidden="true" />
            </button>
          </div>
          <form onSubmit={(e) => { e.preventDefault(); void checkConnection(draftUrl, true); }}>
            <label className="sc-field" htmlFor="scan-endpoint">{t(copy.texpilotServerUrl, copy.url2)}</label>
            <div className="sc-url-row">
              <input
                id="scan-endpoint"
                type="url"
                required
                dir="ltr"
                placeholder={copy.httpsScannerYourfactoryCom}
                value={draftUrl}
                onChange={(e) => { setDraftUrl(e.target.value); setConnectionError(""); }}
                disabled={connecting || scanning}
              />
              <button className="sc-pill is-ink" type="submit" disabled={connecting || scanning}>
                {connecting ? <LoaderCircle size={17} className="spin" aria-hidden="true" /> : <PlugZap size={17} aria-hidden="true" />}
                {connecting ? t(copy.connecting, copy.urdu441) : t(copy.connectModel, copy.urdu442)}
              </button>
            </div>
          </form>
          <p className="sc-hint">{t(copy.theServerUrlIsSavedOnThis, copy.url3)}</p>
          {connectionError && notice(connectionError)}
        </section>
      )}
      {/* Keyed apart so the result gets its own elements: reusing the photo's elements for the result made the
          browser count the whole page as moving (a 0.17 layout shift) when the answer came in. */}
      {stage === "result" ? <Fragment key="result">{resultView}</Fragment> : <Fragment key="capture">{captureView}</Fragment>}
    </div>
    </>
  );
}
