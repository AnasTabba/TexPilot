import { Shirt } from "lucide-react";
import { fabricLabel, fabricLabelUr } from "./fault-fabric";
import "./scan.css";

type T = (en: string, ur?: string) => string;

/** The "Cloth for the fault check" pills (not the result's "Fabric type" answer): Auto, or one of the fabrics the scanner's fault check knows. Shown by the single-photo
 * scan and by roll setup; the caller keeps the choice (fault-fabric.ts) and hides this when there is nothing to pick. */
export default function FabricChoice({ t, id, choices, chosen, onPick, note }: {
  t: T;
  /** Prefix for the element ids, unique on the page. */
  id: string;
  choices: string[];
  chosen: string | null;
  onPick: (name: string | null) => void;
  /** The line under the title when Auto is picked; the default suits a single photo. */
  note?: string;
}) {
  return (
    <div className="sc-row sc-fabric" role="group" aria-labelledby={`${id}-name`} aria-describedby={`${id}-note`}>
      <span className="sc-row-icon" aria-hidden="true"><Shirt size={19} /></span>
      <span className="sc-row-text">
        <strong id={`${id}-name`}>{t("Cloth for the fault check", "خرابی کی جانچ کا کپڑا")}</strong>
        <small id={`${id}-note`}>{chosen
          ? t("The fault check compares the photo with this cloth.", "خرابی کی جانچ تصویر کا اسی کپڑے سے موازنہ کرتی ہے۔")
          : note ?? t("Auto lets the scanner choose. Pick one to match your cloth.", "خودکار میں اسکینر خود چنتا ہے۔ اپنے کپڑے سے ملتا ہوا چنیں۔")}</small>
      </span>
      <div className="sc-fabric-pills">
        <button type="button" aria-pressed={!chosen} onClick={() => onPick(null)}>
          {t("Auto", "خودکار")}
        </button>
        {choices.map((name) => (
          <button key={name} type="button" aria-pressed={chosen === name} title={name} onClick={() => onPick(name)}>
            <bdi>{t(fabricLabel(name), fabricLabelUr(name) ?? fabricLabel(name))}</bdi>
          </button>
        ))}
      </div>
    </div>
  );
}
