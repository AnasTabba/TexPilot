// What the rolls add up to, for Home's "Caught before cutting" card: this phone's, and those saved to the factory from
// any phone (roll-factory.ts). Real rolls only: a sample roll is never counted. Read-only: nothing here writes a roll.
import { listRolls, type Roll } from './roll-store.ts';
import { summarize } from './roll-summary.ts';
import { mergeTally, readFactoryRolls } from './roll-factory.ts';

/** Cloth cut out around one confirmed fault when its size is not known (or is shorter): a quarter metre. */
export const CUT_PER_FAULT_M = 0.25;

export type RollTally = {
  /** Real rolls with at least one photo, or finished. */
  rolls: number;
  /** Metres inspected: a finished roll's inspected length; an open roll's furthest photo. */
  metres: number;
  /** Faults the inspector confirmed. */
  faults: number;
  /** Cloth around confirmed faults that would be cut out, in metres (overlaps counted once). */
  flaggedM: number;
};

/** One roll's flagged metres: each confirmed fault takes CUT_PER_FAULT_M centred on it, or its own length if the
 * inspector's size is longer; stretches that overlap count once, and nothing runs past the roll's ends. */
export function flaggedMetres(roll: Roll): number {
  const spans = summarize(roll).confirmed.map(d => {
    const len = Math.max(CUT_PER_FAULT_M, (d.sizeCm ?? 0) / 100);
    return [Math.max(0, d.metre - len / 2), Math.min(roll.lengthM, d.metre + len / 2)] as const;
  }).sort((a, b) => a[0] - b[0]);
  let total = 0;
  let end = -Infinity;
  for (const [a, b] of spans) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total;
}

const counted = (r: Roll) => !r.sample && (r.status === 'done' || r.stops.length > 0);

export function tallyRolls(rolls: Roll[]): RollTally {
  const real = rolls.filter(counted);
  return {
    rolls: real.length,
    metres: real.reduce((s, r) => s + (r.status === 'done'
      ? (r.inspectedM ?? r.lengthM)
      : Math.min(r.lengthM, Math.max(0, ...r.stops.map(x => x.metre)))), 0),
    faults: real.reduce((s, r) => s + summarize(r).confirmed.length, 0),
    flaggedM: real.reduce((s, r) => s + flaggedMetres(r), 0),
  };
}

/** The tally of the rolls kept on this phone (IndexedDB, or localStorage where it is missing) and saved to the factory.
 * `factory` is false when the factory could not answer, so the tally is this phone's only. */
export async function readRollTally(): Promise<{ tally: RollTally; factory: boolean }> {
  const [local, saved] = await Promise.all([listRolls(), readFactoryRolls('')]);
  return { tally: mergeTally(tallyRolls(local), local, saved), factory: saved !== null };
}
