// The fabric the fault check compares a photo with (fault_fabric on POST /api/v1/scan). One choice per phone,
// shared by the single-photo scan and roll inspection: the scanner lists what it knows at GET /api/v1/fabrics.
import { parseFaultFabrics, type FaultFabrics } from "./scanner-client.ts";

/** The fabric picked for the fault check, kept on this phone. */
export const FABRIC_KEY = "yf-scanner-fault-fabric";

export function savedFabric(): string | null {
  try { return globalThis.localStorage?.getItem(FABRIC_KEY) ?? null; } catch { return null; }
}

/** Remember the choice for the next scan or roll; null goes back to Auto. */
export function rememberFabric(name: string | null) {
  try {
    if (name) globalThis.localStorage?.setItem(FABRIC_KEY, name);
    else globalThis.localStorage?.removeItem(FABRIC_KEY);
  } catch { /* Keep the choice for this visit. */ }
}

/** Dataset tags the scanner puts in front of a fabric name; a worker doesn't need them. */
const SOURCE_TAG = /^(?:wfdd|pk|mvtec|aitex|tilda|zju|kaggle|texpilot)(?:__|[_-])/i;

/** The scanner's names, readable: "wfdd__grey_cloth" -> "Grey cloth", "denim-3x1" -> "Denim 3/1",
 * "pk-khaddar-plain" -> "Khaddar plain". The raw name stays in the pill's title. */
export const fabricLabel = (name: string) => {
  const words = name.replace(SOURCE_TAG, "").replace(/__/g, ", ").replace(/[_-]+/g, " ")
    .replace(/(\d)\s*x\s*(\d)/gi, "$1/$2").trim() || name;
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** The fabrics to offer: only when the scanner has two or more, so a choice means something. */
export function fabricChoices(list: FaultFabrics | null): string[] {
  return list && list.fabrics.length > 1 ? list.fabrics : [];
}

/** The remembered name when the scanner still offers it; anything else is Auto (null). */
export function chosenFabric(choices: string[], name: string | null | undefined): string | null {
  return name && choices.includes(name) ? name : null;
}

/** A fabric name kept on a roll, checked the way the scanner spells names; anything else reads as Auto. */
export function cleanFabric(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return parseFaultFabrics({ fabrics: [value] }).fabrics[0] ?? null;
}
