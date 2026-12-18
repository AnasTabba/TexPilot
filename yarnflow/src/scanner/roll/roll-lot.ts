// The rolls linked to one factory stock batch, for the batch page: this phone's, and those saved to the factory from
// any phone (roll-factory.ts). Read-only: nothing here writes a roll.
import type { Grade } from './roll-score';
import { listRolls, type Roll } from './roll-store';
import { summarize } from './roll-summary';
import { mergeLotRolls, readFactoryRolls } from './roll-factory';

export type LotRoll = {
  id: string;
  rollNo: string;
  fabric: string;
  lengthM: number;
  /** The grade counted on this phone from the confirmed faults, as the roll list shows it. */
  grade: Grade;
  per100yd2: number;
  status: 'open' | 'done';
  sample: boolean;
  updatedAt: number;
  /** Saved to the factory from another phone (or deleted from this one): not on this phone. */
  fromFactory?: boolean;
};

const fold = (s: string) => s.toLocaleLowerCase().replace(/\s+/g, ' ').trim();

/** A roll belongs to the batch when it was picked from the stock list (same lot id), or, when its batch number was
 * typed by hand, when that number is the batch's number. */
export function linkedTo(roll: Roll, lot: { id: string; batch: string }): boolean {
  if (!roll.lot) return false;
  if (roll.lot.id) return roll.lot.id === lot.id;
  return !!lot.batch && fold(roll.lot.code) === fold(lot.batch);
}

export function lotRolls(rolls: Roll[], lot: { id: string; batch: string }): LotRoll[] {
  return rolls.filter(r => linkedTo(r, lot)).map(r => {
    const s = summarize(r);
    return { id: r.id, rollNo: r.rollNo, fabric: r.fabric, lengthM: r.lengthM, grade: s.grade, per100yd2: s.per100yd2, status: r.status, sample: r.sample, updatedAt: r.updatedAt };
  });
}

/** Rolls linked to this batch, newest first: this phone's (IndexedDB, or localStorage where it is missing) and the
 * factory's. `factory` is false when the factory could not answer, so the list is this phone's only. */
export async function readLotRolls(lot: { id: string; batch: string }): Promise<{ rolls: LotRoll[]; factory: boolean }> {
  const [local, saved] = await Promise.all([listRolls(), readFactoryRolls(`?lot=${encodeURIComponent(lot.id)}`)]);
  return { rolls: mergeLotRolls(lotRolls(local, lot), saved), factory: saved !== null };
}
