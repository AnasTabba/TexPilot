import { CheckCircle2, ClipboardList, TriangleAlert } from 'lucide-react';
import { qualityName, type Quality } from './inventory-client';
import { useLanguage } from './shared/i18n';
import './WorkspaceDashboard.css';
import { factoryDateTime } from './shared/clock';

export function QualityBadge({ value }: { value: Quality }) {
  const { t } = useLanguage();
  const Icon = value === 'approved' ? CheckCircle2 : value === 'hold' ? TriangleAlert : ClipboardList;
  const urdu = { uninspected: 'معائنہ درکار ہے', approved: 'کوالٹی منظور ہے', hold: 'کوالٹی پر روک' };
  return <span className={`live-quality ${value}`}><Icon size={18} aria-hidden="true" />{t(qualityName[value], urdu[value])}</span>;
}

// Keep a yarn count with its system on narrow screens: "Ne 30/1" never splits.
export const yarnName = (name: string) => name.replace(/\b(Ne|Nm|Tex) (?=\d)/g, '$1 ');
// "18 Dec, 19:45"; in Urdu the time keeps its own order (shared/clock.ts).
export const when = { format: (value: number | Date, language: 'en' | 'ur' = 'en') => factoryDateTime(value, language) };
export const movedName: Record<string, string> = { receive: 'Received', dispatch: 'Dispatched', transfer: 'Moved', waste: 'Waste recorded', reverse: 'Reversed' };


