import type { Roll } from './roll-store';
import { buildRollPdf, reportFileName } from './roll-report-pdf';
import { fmt, GRADE_EN, summarize } from './roll-summary';

export type ShareOutcome = 'shared' | 'downloaded' | 'cancelled';

export async function rollPdfFile(roll: Roll): Promise<File> {
  const pdf = await buildRollPdf(roll);
  return new File([pdf.output('blob')], reportFileName(roll), { type: 'application/pdf' });
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function shareText(roll: Roll) {
  const s = summarize(roll);
  return `${roll.sample ? '[SAMPLE] ' : ''}Roll ${roll.rollNo}: grade ${GRADE_EN[s.grade]}, ${fmt(s.per100yd2)} points/100 yd2. Points confirmed by the inspector.`;
}

/** The phone's share sheet with the PDF attached (on Android it can go straight to WhatsApp); a download where
 * the browser cannot share files (desktop, or a page not on HTTPS). Call it straight from a tap with a file made
 * beforehand: the share sheet needs the tap's user activation, which a slow PDF build could use up. */
export async function shareRollFile(roll: Roll, file: File, forceDownload = false): Promise<ShareOutcome> {
  if (!forceDownload && typeof navigator.share === 'function' && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `Roll ${roll.rollNo}`, text: shareText(roll) });
      return 'shared';
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    }
  }
  downloadFile(file);
  return 'downloaded';
}
