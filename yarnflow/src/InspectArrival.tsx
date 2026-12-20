import { useEffect, useRef } from 'react';
import { useForgetKept } from './shared/kept-draft';
import { useLanguage } from './shared/i18n';
import { quantity } from './erp-client';
import type { WorkspaceState } from './inventory-client';
import InspectDelivery from './inspect-delivery';
import './inspect-arrival.css';

export type Arrival = NonNullable<WorkspaceState['qcArrivals']>[number];
interface Props { arrival: Arrival; isAdmin: boolean; onClose: () => void; onDone: (message: string) => Promise<void> }

/**
 * Inspects a whole arrival from Stock (the inspector's Needs QC rows, and admins), in a sheet. The form is the same one
 * the lot page uses (`inspect-delivery.tsx`): what you found, a photo, the issue, a summary, then Send. It writes the
 * same records as the Inspections page (a draft, its issue and photos, then submit). A saved draft (its photo failed
 * earlier) is resumed under its own id and quantities.
 */
export default function InspectArrival({ arrival, isAdmin, onClose, onDone }: Props) {
  const { t } = useLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const forget = useForgetKept(), kept = `inspect.arrival:${arrival.id}`;
  useEffect(() => { const d = dialog.current; if (d && !d.open) d.showModal(); }, []);
  const open = arrival.draft_id ? (arrival.draft_accepted ?? 0) + (arrival.draft_rejected ?? 0) : arrival.open_milli;
  // Closing on purpose (Close, Escape, a tap outside) drops what was typed; an idle lock unmounts without closing, so it stays.
  return <dialog ref={dialog} className="inspect-arrival" aria-labelledby="inspect-arrival-title" onClose={() => { forget(kept); onClose(); }}
    onCancel={e => { if (dialog.current?.querySelector('[aria-busy="true"]')) e.preventDefault(); }}
    onClick={e => { if (e.target === e.currentTarget && !dialog.current?.querySelector('[aria-busy="true"]')) dialog.current?.close(); }}>
    <div className="inspect-arrival-form">
      <header><h2 id="inspect-arrival-title">{t('Inspect arrival', 'آمد کا معائنہ کریں')}</h2>
        <p><bdi>{arrival.reference}</bdi>{t(', ', '، ')}<bdi>{arrival.supplier_name}</bdi></p>
        <p><span>{t('Still to inspect:', 'معائنہ باقی:')}&nbsp;<bdi dir="ltr">{quantity(open)} {arrival.unit}</bdi></span></p></header>
      <InspectDelivery delivery={arrival} isAdmin={isAdmin} onDone={message => onDone(message)} onCancel={() => dialog.current?.close()} />
    </div>
  </dialog>;
}
