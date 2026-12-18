import type { ReactNode } from 'react';
import { StatusTag, type StatusTone } from './shared/ui';
import { useLanguage } from './shared/i18n';
import { factoryDateTime } from './shared/clock';
import './review-inspect.css';

// The inspection evidence both Review (supervisor) and Inspections (inspector) show: photos and described issues.
interface Photo { id: string; issue_id: string | null; taken_at: number }
interface Issue { id: string; type: string; severity: string; description: string }
const SEVERITY: Record<string, { tone: StatusTone; en: string; ur: string }> = {
  minor: { tone: 'neutral', en: 'Minor', ur: 'معمولی' }, major: { tone: 'warn', en: 'Major', ur: 'بڑا' }, critical: { tone: 'bad', en: 'Critical', ur: 'سنگین' },
};

/** The inspection's photos as thumbnails that open the full picture. */
export function PhotoStrip({ photos, label, children }: { photos: Photo[]; label: string; children?: (photo: Photo) => ReactNode }) {
  const { t, language } = useLanguage();
  if (!photos.length) return null;
  return <ul className="ri-photos" aria-label={label}>{photos.map(p => <li key={p.id}><a href={`/api/erp/qc/photos/${p.id}`} target="_blank" rel="noreferrer">
    <img src={`/api/erp/qc/photos/${p.id}`} alt={t(`Photo taken ${factoryDateTime(p.taken_at, 'en')}`, `تصویر، ${factoryDateTime(p.taken_at, language)}`)} width={88} height={88} loading="lazy" /></a>{children?.(p)}</li>)}</ul>;
}

/** One issue the inspector described: its kind and severity in words, then the description as written. */
export function IssueCard({ issue, children }: { issue: Issue; children?: ReactNode }) {
  const { t } = useLanguage();
  const severity = SEVERITY[issue.severity];
  return <li className="ri-issue">
    <div className="ri-issue-head"><strong dir="auto">{issue.type}</strong>{severity ? <StatusTag tone={severity.tone} label={t(severity.en, severity.ur)} /> : <StatusTag tone="neutral" label={issue.severity} />}</div>
    <p dir="auto">{issue.description}</p>
    {children}
  </li>;
}

