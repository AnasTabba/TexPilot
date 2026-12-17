// The open roll, kept in one place so every change applies to the roll as it is now. A change is a function of the
// latest roll (a new photo, TexPilot's grade, a confirmed mark, the batch), never a whole roll copied from the last
// screen render: two changes that land a few milliseconds apart (a photo saved, then a grade answer before the screen
// redraws) both stay. Rolls live only on the phone, so a change lost here is a worker's photo lost for good.
import type { Roll, ServerGrade } from './roll-store';

/** A change to the roll, given the latest roll. Return the same roll (or null) to leave it as it is. */
export type RollUpdate = (latest: Roll) => Roll | null;
export type SaveRoll = (update: RollUpdate) => void;

/** TexPilot's grade answer, added to the latest roll without touching its photos or marks. */
export const withGrade = (graded: ServerGrade): RollUpdate => latest => ({ ...latest, graded });

export type RollKeeper = {
  /** The latest roll, including changes the screen has not drawn yet. */
  current: () => Roll | null;
  /** A roll opened from storage (or none): shown, not written back. */
  load: (roll: Roll | null) => void;
  /** Apply one change to the latest roll with this id, show it and store it. Returns the roll after the change, or
   * null when that roll is no longer the open one (the change is dropped rather than written over another roll). */
  update: (id: string, update: RollUpdate) => Roll | null;
  /** Resolves once every change so far is stored. */
  stored: () => Promise<void>;
};

export function createRollKeeper({ show, store }: {
  /** Draw the roll (React state). It may draw later; the keeper does not wait for it. */
  show: (roll: Roll | null) => void;
  /** Write the roll to the phone. Writes go one at a time, in the order the changes were made. */
  store: (roll: Roll) => Promise<void> | void;
}): RollKeeper {
  let latest: Roll | null = null;
  let writing: Promise<void> = Promise.resolve();
  return {
    current: () => latest,
    load(roll) { latest = roll; show(roll); },
    update(id, change) {
      // A late change for a roll that is no longer open (the screen moved on): never applied to another roll.
      if (!latest || latest.id !== id) return null;
      const before = latest;
      const next = change(before);
      if (!next || next === before || next.id !== id) return before;
      latest = next;
      show(next);
      writing = writing.then(() => store(next)).catch(() => { /* saveRoll falls back by itself; keep the queue going */ });
      return next;
    },
    stored: () => writing,
  };
}
