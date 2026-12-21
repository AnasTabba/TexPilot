import { useState, type CSSProperties } from "react";
import "./fault-view.css";

type Region = { box: [number, number, number, number]; score: number };

/** One inspection view in place of two small pictures side by side: the photo at full width with each marked
 * area drawn on it and numbered, strongest first, and a switch to the heat map. Boxes are normalised
 * full-photo coordinates (after EXIF rotation, which the browser also applies), so they sit on the photo.
 * Hints (spots only the pattern check found) are softer "Look here" markers: dashed, not numbered and not counted
 * as marked areas. With a list beside the photo, hint j is lit as index regions.length + j. */
export default function FaultView({ photoUrl, heatmapB64, regions, hints, tone, t, active: shown, onActive, photoRatio }: {
  t: (english: string, urdu?: string) => string;
  photoUrl?: string;
  heatmapB64: string | null;
  regions?: Region[];
  hints?: Region[];
  tone: "flag" | "pass" | "check";
  /** The lit area, when a list beside the photo controls it. */
  active?: number | null;
  onActive?: (index: number | null) => void;
  /** The photo's width / height when the caller already knows it, so the stage has its shape on the first frame
   * and nothing below it jumps when the image loads. */
  photoRatio?: number | null;
}) {
  const [layer, setLayer] = useState<"photo" | "map">(photoUrl ? "photo" : "map");
  const [ratio, setRatio] = useState<number | null>(photoRatio ?? null);
  const [own, setOwn] = useState<number | null>(null);
  const active = onActive ? shown ?? null : own;
  const setActive = onActive ?? setOwn;
  const heatmap = heatmapB64 ? `data:image/png;base64,${heatmapB64}` : null;
  const marked = [...(regions ?? [])].sort((a, b) => b.score - a.score);
  if (!photoUrl && !heatmap) return null;
  const count = marked.length;
  const looks = [...(hints ?? [])].sort((a, b) => b.score - a.score);
  return (
    <figure className="fault-view" data-tone={tone} data-lit={active !== null || undefined}>
      <div className="fault-view-stage" dir="ltr" style={ratio ? ({ aspectRatio: String(ratio), "--ratio": ratio } as CSSProperties) : undefined}>
        {photoUrl && (
          <img
            className="fault-view-photo"
            src={photoUrl}
            alt={t("Your fabric photo", "آپ کے کپڑے کی تصویر")}
            onLoad={(e) => setRatio(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight))}
          />
        )}
        {heatmap && (
          <img
            className="fault-view-map"
            src={heatmap}
            alt={t("Fault heat map", "خرابی کا نقشہ")}
            data-shown={layer === "map" || !photoUrl}
            onLoad={(e) => { if (!photoUrl) setRatio(e.currentTarget.naturalWidth / Math.max(1, e.currentTarget.naturalHeight)); }}
          />
        )}
        {marked.map((r, i) => (
          <button
            type="button"
            key={i}
            className="fault-view-box"
            data-active={active === i || undefined}
            data-top={r.box[1] < 0.1 || undefined}
            style={{
              left: `${r.box[0] * 100}%`,
              top: `${r.box[1] * 100}%`,
              width: `${(r.box[2] - r.box[0]) * 100}%`,
              height: `${(r.box[3] - r.box[1]) * 100}%`,
              "--i": i,
            } as CSSProperties}
            aria-label={t(`Marked area ${i + 1}`, `نشان زد حصہ ${i + 1}`)}
            aria-pressed={active === i}
            onClick={() => setActive(active === i ? null : i)}
          >
            <b>{i + 1}</b>
          </button>
        ))}
        {looks.map((r, j) => {
          const k = count + j;
          return (
            <button
              type="button"
              key={`hint-${j}`}
              className="fault-view-box is-hint"
              data-active={active === k || undefined}
              style={{
                left: `${r.box[0] * 100}%`,
                top: `${r.box[1] * 100}%`,
                width: `${(r.box[2] - r.box[0]) * 100}%`,
                height: `${(r.box[3] - r.box[1]) * 100}%`,
                "--i": k,
              } as CSSProperties}
              aria-label={t("Look here: the weave changes", "یہاں دیکھیں: بُنائی بدلتی ہے")}
              aria-pressed={active === k}
              onClick={() => setActive(active === k ? null : k)}
            />
          );
        })}
      </div>
      <figcaption>
        <span className="fault-view-count">
          {count === 0
            ? t("No areas marked", "کوئی حصہ نشان زد نہیں")
            : count === 1
              ? t("1 area marked", "1 حصہ نشان زد")
              : t(`${count} areas marked, strongest is 1`, `${count} حصے نشان زد، سب سے نمایاں 1 ہے`)}
          {looks.length > 0 && (
            <span className="fault-view-hints">
              {t(", ", "، ")}
              {looks.length === 1
                ? t("1 place to look at", "دیکھنے کے لیے 1 جگہ")
                : t(`${looks.length} places to look at`, `دیکھنے کے لیے ${looks.length} جگہیں`)}
            </span>
          )}
        </span>
        {photoUrl && heatmap && (
          <span className="fault-view-switch" role="group" aria-label={t("What to show", "کیا دکھایا جائے")}>
            <button type="button" aria-pressed={layer === "photo"} onClick={() => setLayer("photo")}>{t("Photo", "تصویر")}</button>
            <button type="button" aria-pressed={layer === "map"} onClick={() => setLayer("map")}>{t("Heat map", "حرارتی نقشہ")}</button>
          </span>
        )}
      </figcaption>
      {layer === "map" && <p className="fault-view-legend">{t("Blue is ordinary cloth. Yellow and red stand out from it most.", "نیلا عام کپڑا ہے۔ پیلا اور سرخ سب سے زیادہ مختلف حصے ہیں۔")}</p>}
    </figure>
  );
}
