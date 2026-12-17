// The uploader on the phone: runs when a roll is finished, when the phone comes back online, and when /scan opens.
// The rules live in roll-sync-core.ts; this file is the browser's part (IndexedDB, fetch, canvas) and the report line.
import { useEffect, useState } from 'react';
import { listRolls, type Roll } from './roll-store';
import { summarize } from './roll-summary';
import { flaggedMetres } from './roll-tally';
import {
  clearRefusal, dataUrlBytes, PHOTO_LIMIT, readBook, runSync, saveState,
  type RollSaveState, type RollSummaryWire, type SendResult, type SyncPause, type UploadRequest,
} from './roll-sync-core';

let busy = false;
/** The person this phone's uploader runs for (startRollSync); null once they sign out. */
let current: string | null = null;
let pause: SyncPause = null;
let running: Promise<number> | null = null;
const listeners = new Set<() => void>();
const notify = () => { for (const l of listeners) l(); };

export function rollSummary(roll: Roll): RollSummaryWire {
  const s = summarize(roll);
  return { grade: s.grade, per100m2: s.per100m2, per100yd2: s.per100yd2, defects: s.confirmed.length, flaggedM: Math.min(roll.lengthM, flaggedMetres(roll)) };
}

/** Re-encode a photo smaller until it fits the factory's 60 KB per photo (the phone keeps its own copy). */
async function encode(source: string, max: number, quality: number): Promise<string> {
  const img = new Image();
  img.decoding = 'async';
  img.src = source;
  await img.decode();
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}
export async function shrinkPhoto(photo: string): Promise<string> {
  if (/^data:image\/jpeg;base64,/.test(photo) && dataUrlBytes(photo) <= PHOTO_LIMIT) return photo;
  let out = photo;
  for (const [max, quality] of [[720, 0.7], [600, 0.62], [480, 0.55], [360, 0.5]] as const) {
    out = await encode(photo, max, quality);
    if (dataUrlBytes(out) <= PHOTO_LIMIT) return out;
  }
  return out;
}

async function send(request: UploadRequest): Promise<SendResult> {
  const controller = new AbortController();
  // A long roll on a weak signal can take a while; a cut-off send is simply sent again (same id).
  const timer = setTimeout(() => controller.abort(), 120_000);
  try {
    const response = await fetch('/api/rolls', {
      method: 'POST', body: JSON.stringify(request), headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
    });
    const data = await response.json().catch(() => null) as { code?: string; roll?: { id: string; finishedAt: number } } | null;
    return { status: response.status, code: typeof data?.code === 'string' ? data.code : '', roll: data?.roll };
  } catch { return { status: 0 }; } finally { clearTimeout(timer); }
}

/** Send this person's finished rolls that the factory does not have yet. One run at a time; returns how many were saved. */
export function syncRolls(who: string): Promise<number> {
  if (running) return running;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { pause = 'offline'; notify(); return Promise.resolve(0); }
  busy = true; notify();
  running = runSync({ who, list: listRolls, send, summary: rollSummary, shrink: shrinkPhoto, changed: notify, active: () => current === null || current === who })
    .then(r => { pause = r.pause; return r.saved; })
    .catch(() => { pause = 'offline'; return 0; })
    .finally(() => { busy = false; running = null; notify(); });
  return running;
}

/** Keep sending while the scanner is open: now, and each time the phone comes back online. */
export function startRollSync(who: string): () => void {
  current = who;
  const again = () => { void syncRolls(who); };
  again();
  window.addEventListener('online', again);
  return () => { window.removeEventListener('online', again); if (current === who) current = ''; };
}

/** The report's line for one roll, kept current while uploads run. */
export function useRollSave(roll: Roll, who: string): { state: RollSaveState; retry: () => void } {
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick(n => n + 1);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);
  const state = saveState(roll, readBook()[roll.id], { busy, pause });
  return { state, retry: () => { clearRefusal(roll.id); notify(); void syncRolls(who); } };
}
