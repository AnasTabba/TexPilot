// A finished roll as the phone sends it to POST /api/rolls (src/scanner/roll/roll-sync.ts, uploadRequest).
import { jpeg } from './portal-fixture.mjs';

export const photoUrl = (bytes = jpeg) => 'data:image/jpeg;base64,' + Buffer.from(bytes).toString('base64');

export function rollRequest({ id = crypto.randomUUID(), lot = null, sample = false, status = 'done', stops = 2, defects = 1, finishedAt = Date.now() - 1000, photo = photoUrl(), supersedes, rollNo = '1042', inspector = 'Qasim', extra = {} } = {}) {
  const base = id.split('.')[0];
  const roll = {
    id: base, sample, rollNo, fabric: 'Denim 3/1', lengthM: 120, width: 58, widthUnit: 'in', fieldCm: 30, limits: { a: 20, b: 28, c: 40 },
    inspectedM: 118, status, inspector, createdAt: finishedAt - 3600000, updatedAt: finishedAt, finishedAt,
    stops: Array.from({ length: stops }, (_, i) => ({ id: `stop-${i}`, metre: i * 10, photo, ratio: 1.33, regions: [{ box: [0.1, 0.1, 0.2, 0.2], score: 0.8 }], scanId: `scan-${i}`, at: finishedAt - 1000 })),
    defects: Array.from({ length: defects }, (_, i) => ({ id: `d-${i}`, stopId: 'stop-0', region: 0, metre: 5 + i, type: 'hole', points: 4, suggested: 4, source: 'ai', status: 'confirmed' })),
    ...(lot ? { lot } : {}), ...extra,
  };
  return { id, ...(supersedes ? { supersedes } : {}), summary: { grade: 'A', per100m2: 4.1, per100yd2: 3.4, defects, flaggedM: 0.25 * defects }, roll };
}
