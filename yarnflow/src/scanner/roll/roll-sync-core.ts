// Saving finished rolls to the factory: the queue and its rules, with no browser APIs of its own (tests/roll-sync.test.ts).
// The phone stays the place of work. A roll is queued when it is finished; the uploader sends queued rolls one at a time
// and notes in a small book on the phone which finished version of each roll the factory has. It never writes the roll
// itself (the open roll belongs to roll-keeper), and nothing is ever removed from the phone. A failure keeps the roll
// queued: no signal, a database that does not have the roll table yet (503 ROLLS_NOT_READY) and a lapsed sign-in stop
// the run quietly and the next run tries again; a refusal of this roll (its role, its batch, its size) is noted against
// that finished version, and the report offers "Try again".
import type { Roll } from './roll-store.ts';

/** What the factory has of one roll, kept on the phone (localStorage) by roll id. */
export type SyncEntry = {
  /** The factory's id of the last version saved: the roll's own id, or "<id>.<finished time>" for a correction. */
  savedId?: string;
  /** The finished time of that version. The roll is queued again when it is finished again (reopened and edited). */
  savedFinishedAt?: number;
  syncedAt?: number;
  /** The factory refused this finished version. Not retried by itself; "Try again" clears it. */
  refused?: { finishedAt: number; status: number; code: string };
};
export type SyncBook = Record<string, SyncEntry>;

/** Why the last run stopped before the queue was empty. */
export type SyncPause = 'offline' | 'not-ready' | 'signed-out' | null;

export type RollSummaryWire = { grade: 'A' | 'B' | 'C' | 'R'; per100m2: number; per100yd2: number; defects: number; flaggedM: number };
export type UploadRequest = { id: string; supersedes?: string; summary: RollSummaryWire; roll: Roll };
export type SendResult = { status: number; code?: string; roll?: { id: string; finishedAt: number } };

export const BOOK_KEY = 'tp-roll-sync';
export const PHOTO_LIMIT = 60 * 1024;

export function readBook(): SyncBook {
  try {
    const value = JSON.parse(globalThis.localStorage?.getItem(BOOK_KEY) || '{}') as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as SyncBook : {};
  } catch { return {}; }
}
export function writeBook(book: SyncBook) {
  try { globalThis.localStorage?.setItem(BOOK_KEY, JSON.stringify(book)); } catch { /* Full: the next run sends again; the server answers the saved row. */ }
}

/** A real roll, finished, whose finished version the factory does not have yet. */
export function queued(roll: Roll, entry: SyncEntry | undefined): boolean {
  return !roll.sample && roll.status === 'done' && typeof roll.finishedAt === 'number' && entry?.savedFinishedAt !== roll.finishedAt;
}
/** Queued, and not refused for this finished version (a refused one waits for "Try again"). */
export function due(roll: Roll, entry: SyncEntry | undefined): boolean {
  return queued(roll, entry) && entry?.refused?.finishedAt !== roll.finishedAt;
}

/** The bytes a base64 data URL holds. */
export function dataUrlBytes(url: string): number {
  const comma = url.indexOf(',');
  if (comma < 0) return url.length;
  const b64 = url.length - comma - 1;
  return Math.floor(b64 * 3 / 4) - (url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0);
}

/** The request for one roll: its first version under its own id; a later finish of a saved roll as a correction. */
export async function uploadRequest(roll: Roll, entry: SyncEntry | undefined, deps: {
  summary: (roll: Roll) => RollSummaryWire;
  /** A JPEG data URL of at most 60 KB for the photo (the phone keeps its own copy as it is). */
  shrink: (photo: string) => Promise<string>;
}): Promise<UploadRequest> {
  const correction = !!entry?.savedId && entry.savedFinishedAt !== roll.finishedAt;
  const stops = [];
  for (const stop of roll.stops) stops.push({ ...stop, photo: stop.photo ? await deps.shrink(stop.photo) : '' });
  return {
    id: correction ? `${roll.id}.${roll.finishedAt}` : roll.id,
    ...(correction ? { supersedes: entry!.savedId } : {}),
    summary: deps.summary(roll),
    roll: { ...roll, stops },
  };
}

/** The run's answer to one send. */
export function outcome(result: SendResult): 'saved' | 'pause' | 'refused' {
  if (result.status === 200 || result.status === 201) return result.roll ? 'saved' : 'pause';
  // Another person is signed in now (a shared phone changed hands while the run was going): theirs to send later.
  if (result.code === 'ROLL_OTHER_INSPECTOR') return 'pause';
  if (result.status === 0 || result.status === 401 || result.status === 408 || result.status === 429 || result.status >= 500) return 'pause';
  return 'refused';
}
export function pauseOf(result: SendResult): SyncPause {
  if (result.code === 'ROLLS_NOT_READY') return 'not-ready';
  if (result.status === 401 || result.code === 'ROLL_OTHER_INSPECTOR') return 'signed-out';
  return 'offline';
}

/**
 * One run over the rolls on this phone. Only rolls that `who` inspected are sent (another person's finished rolls on a
 * shared phone wait for them, so the factory's record names the right inspector); a roll with no inspector name goes
 * with anyone. Returns whether anything was saved, and why it stopped early, if it did.
 */
export async function runSync(deps: {
  who: string;
  list: () => Promise<Roll[]>;
  send: (request: UploadRequest) => Promise<SendResult>;
  summary: (roll: Roll) => RollSummaryWire;
  shrink: (photo: string) => Promise<string>;
  /** Called after each change to the book, so the report line can follow. */
  changed?: () => void;
  /** False once `who` has signed out on this phone: the run stops before its next send, so it never goes on under the
   * next person's sign-in (the server refuses a roll in another person's name too). */
  active?: () => boolean;
  now?: () => number;
}): Promise<{ saved: number; pause: SyncPause }> {
  const now = deps.now ?? Date.now;
  let saved = 0;
  const rolls = (await deps.list()).filter(r => !r.inspector || r.inspector === deps.who).sort((a, b) => (a.finishedAt ?? 0) - (b.finishedAt ?? 0));
  for (const roll of rolls) {
    // A saved row with another finished time (this phone's book was lost) needs one more send: the correction.
    for (let attempt = 0; attempt < 2; attempt++) {
      const book = readBook();
      if (!due(roll, book[roll.id])) break;
      if (deps.active && !deps.active()) return { saved, pause: 'signed-out' };
      let result: SendResult;
      try { result = await deps.send(await uploadRequest(roll, book[roll.id], deps)); } catch { result = { status: 0 }; }
      const kind = outcome(result);
      if (kind === 'pause') return { saved, pause: pauseOf(result) };
      const latest = readBook();
      if (kind === 'refused') {
        latest[roll.id] = { ...latest[roll.id], refused: { finishedAt: roll.finishedAt!, status: result.status, code: result.code ?? '' } };
        writeBook(latest); deps.changed?.();
        break;
      }
      const row = result.roll!;
      latest[roll.id] = { savedId: row.id, savedFinishedAt: row.finishedAt, syncedAt: now() };
      writeBook(latest); deps.changed?.();
      saved++;
    }
  }
  return { saved, pause: null };
}

/** "Try again" on a refused roll: the next run sends it. */
export function clearRefusal(rollId: string) {
  const book = readBook();
  if (!book[rollId]?.refused) return;
  const { refused: _drop, ...rest } = book[rollId];
  book[rollId] = rest;
  writeBook(book);
}

export type RollSaveState =
  | { kind: 'none' }
  | { kind: 'saved'; at: number }
  | { kind: 'saving' }
  | { kind: 'waiting'; pause: Exclude<SyncPause, null> }
  | { kind: 'refused'; status: number; code: string };

/** The line the report shows under its title. Open rolls and sample rolls show none. */
export function saveState(roll: Roll, entry: SyncEntry | undefined, run: { busy: boolean; pause: SyncPause }): RollSaveState {
  if (roll.sample || roll.status !== 'done' || roll.finishedAt === null) return { kind: 'none' };
  if (!queued(roll, entry)) return { kind: 'saved', at: entry?.syncedAt ?? 0 };
  if (entry?.refused?.finishedAt === roll.finishedAt) return { kind: 'refused', status: entry.refused.status, code: entry.refused.code };
  if (run.busy) return { kind: 'saving' };
  return { kind: 'waiting', pause: run.pause ?? 'offline' };
}
