// The sample roll: four bundled denim photos with model-style results made in advance. It lets the scanner be
// learned (or shown) when the model server cannot be reached. A sample is always marked and never counted as a
// real inspection: its roll carries sample: true, its scan ids start with "sample-", and the report says so.
import one from '../assets/sample-roll-1.webp';
import two from '../assets/sample-roll-2.webp';
import three from '../assets/sample-roll-3.webp';
import four from '../assets/sample-roll-4.webp';
import type { RollReportWire } from '../scanner-client';
import type { Box, ServerGrade } from './roll-store';

export type SampleShot = { photo: string; metre: number; regions: { box: Box; score: number }[] };

// Boxes are where the faults were drawn into the procedural photos (strongest first, like the model returns).
export const SAMPLE_SHOTS: SampleShot[] = [
  { photo: one, metre: 6, regions: [{ box: [0.393, 0.354, 0.598, 0.467], score: 0.93 }] },
  { photo: two, metre: 19, regions: [
    { box: [0.316, 0.532, 0.675, 0.801], score: 0.71 },
    { box: [0.02, 0.303, 1, 0.341], score: 0.64 },
  ] },
  { photo: three, metre: 31, regions: [{ box: [0.385, 0.359, 0.573, 0.474], score: 0.9 }] },
  { photo: four, metre: 44, regions: [
    { box: [0.325, 0.545, 0.684, 0.745], score: 0.66 },
    { box: [0.0, 0.274, 1, 0.31], score: 0.58 },
  ] },
];

export const SAMPLE_ROLL = {
  rollNo: 'SAMPLE-1042',
  fabric: 'Denim 3/1',
  lengthM: 50,
  width: 58,
  widthUnit: 'in' as const,
  fieldCm: 30,
};

export const SAMPLE_MODEL = 'sample-results (not a model)';

/** The sample roll's machines, so its finding names one. */
export const SAMPLE_MACHINES = [{ name: 'Roller 3', circumferenceMm: 314 }, { name: 'Calender roll 2', circumferenceMm: 471 }];

/** TexPilot's grade after each sample photo, made in advance with the real grader (scanner/services/inspection,
 * roll-inspection-2) on a made-up run: the whole 50 m photographed edge to edge at 46 stops by a rig, one photo
 * blurred and one missed; the four sample photos are the stops with the clearest marks. Loaded only for the sample. */
export async function sampleGrade(step: number): Promise<ServerGrade> {
  const all = (await import('./sample-grades.json')).default as unknown as { frames: [string, number, number, boolean][]; report: RollReportWire }[];
  const one = all[Math.max(0, Math.min(all.length - 1, step - 1))];
  return { key: `sample-${step}`, report: one.report, at: Date.now(), sampleFrames: one.frames };
}
