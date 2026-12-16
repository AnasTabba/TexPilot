// One photo along the roll: the whole photo is checked (flat fabric), against the fabric picked at roll setup.
import { analyzeMaterial, type ScanResult } from '../scanner-client.ts';

/** POST /api/v1/scan for a roll photo. faultFabric null or absent: Auto, the scanner chooses. */
export function scanRollPhoto(endpoint: string, file: File, faultFabric: string | null | undefined, signal?: AbortSignal): Promise<ScanResult> {
  return analyzeMaterial(endpoint, file, null, '', signal, true, faultFabric ?? null);
}
