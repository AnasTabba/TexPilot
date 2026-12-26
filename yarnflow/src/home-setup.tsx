import { useEffect, useState, type ReactNode } from 'react';
import { Boxes, Check, ChevronRight, FileSpreadsheet, PackagePlus, ScanLine, UsersRound, UserPlus, X } from 'lucide-react';
import { inventoryRequest, type Member, type WorkspaceState } from './inventory-client';
import { isolateIn } from './shared/bidi';
import { useLanguage } from './shared/i18n';
import { setupNeeded } from './home-setup-needed';
import './home-setup.css';

/**
 * "Set up your factory": the first things a new factory does, on Home, for its admins only. Built from what the app
 * already reads (the workspace snapshot and the buyers list an admin can open) and the screens that already exist;
 * nothing is stored on the server. Each step ticks itself off once its records exist.
 *
 * The card shows while the factory still lacks one of the basics (a team, materials, its first delivery): a running
 * factory with stock and people never sees it, even with no buyer yet. It goes when every step is done, or when this
 * admin hides it (remembered on this device per factory and person, in localStorage).
 */
export const setupHiddenKey = (workspaceId: string, userId: string) => `yf-setup-hidden:${workspaceId}:${userId}`;
/** A scan on /scan leaves no factory record unless it is saved to a batch, so opening the scanner from the card counts. */
export const setupScanKey = (workspaceId: string, userId: string) => `yf-setup-scan:${workspaceId}:${userId}`;

const read = (key: string) => { try { return localStorage.getItem(key) === '1'; } catch { return false; } };
const remember = (key: string) => { try { localStorage.setItem(key, '1'); } catch { /* private mode: this visit only */ } };

interface BuyerRow { status: string }
/** Buyers sign up on the buyer portal and wait for approval: null while unknown (loading or not readable). */
function useBuyers(enabled: boolean) {
  const [buyers, setBuyers] = useState<BuyerRow[] | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    inventoryRequest<{ buyers: BuyerRow[] }>('/erp/sales/buyers/summary').then(result => { if (live) setBuyers(result.buyers); }, () => { /* unknown: the step stays open */ });
    return () => { live = false; };
  }, [enabled]);
  return buyers;
}

interface Step { key: string; done: boolean; icon: ReactNode; title: string; detail: string; href: string; onOpen?: () => void }

export function HomeSetup({ member, state }: { member: Member; state: WorkspaceState }) {
  const { t, language } = useLanguage();
  const isAdmin = member.role === 'admin';
  const hiddenKey = setupHiddenKey(state.workspace.id, member.user_id), scanKey = setupScanKey(state.workspace.id, member.user_id);
  const [hidden, setHidden] = useState(() => read(hiddenKey));
  const [scanned, setScanned] = useState(() => read(scanKey));
  const hasTeam = state.members.some(person => person.role !== 'admin');
  const hasMaterials = state.products.length > 0;
  const hasStock = state.lots.length > 0 || (state.qcArrivals?.length ?? 0) > 0;
  const show = isAdmin && !hidden && setupNeeded(member, state);
  const buyers = useBuyers(show);
  if (!show) return null;

  const activeBuyers = buyers?.filter(buyer => buyer.status === 'active').length ?? 0;
  const waitingBuyers = buyers?.filter(buyer => buyer.status === 'pending').length ?? 0;
  const count = (n: number) => isolateIn(String(n), language);
  const steps: Step[] = [
    { key: 'team', done: hasTeam, icon: <UsersRound size={20} />, href: '#/team',
      title: t('Add your team', 'اپنی ٹیم شامل کریں'),
      detail: t('Give each person a role and a starting PIN. They choose their own PIN when they first sign in.', 'ہر شخص کو کردار اور ابتدائی پن دیں۔ پہلی بار سائن اِن پر وہ اپنا پن خود چنتے ہیں۔') },
    { key: 'materials', done: hasMaterials, icon: <Boxes size={20} />, href: '#/inventory',
      title: t('Add your materials', 'اپنے مٹیریل شامل کریں'),
      detail: t('Each yarn or cloth you buy, by name, so batches have somewhere to go.', 'ہر دھاگہ یا کپڑا جو آپ خریدتے ہیں، نام کے ساتھ، تاکہ بیچ اس کے نیچے درج ہوں۔') },
    { key: 'stock', done: hasStock, icon: <PackagePlus size={20} />, href: '#/procurement',
      title: t('Record your first delivery', 'اپنی پہلی آمد درج کریں'),
      detail: t('Ask suppliers for prices and order in Procurement. When it arrives, register it and inspect it.', 'خریداری میں سپلائرز سے قیمت پوچھیں اور آرڈر دیں۔ مال آنے پر آمد درج کریں اور معائنہ کریں۔') },
    { key: 'buyer', done: activeBuyers > 0, icon: <UserPlus size={20} />, href: waitingBuyers > 0 ? '#/buyers/pending' : '#/buyers',
      title: t('Add your first buyer', 'اپنا پہلا خریدار شامل کریں'),
      detail: waitingBuyers > 0
        ? t(`${waitingBuyers} ${waitingBuyers === 1 ? 'buyer is' : 'buyers are'} waiting for your approval.`, `${count(waitingBuyers)} خریدار آپ کی منظوری کے منتظر ہیں۔`)
        : t('Buyers sign up on the buyer portal, then you approve them in the Sales portal.', 'خریدار، خریدار پورٹل پر رجسٹر ہوتے ہیں، پھر آپ سیلز پورٹل میں ان کی منظوری دیتے ہیں۔') },
    { key: 'scan', done: scanned || state.inspections.length > 0, icon: <ScanLine size={20} />, href: '/scan',
      onOpen: () => { remember(scanKey); setScanned(true); },
      title: t('Try the scanner on your cloth', 'اپنے کپڑے پر اسکینر آزمائیں'),
      detail: t('Take a photo of a piece of your own cloth and see what the scanner finds.', 'اپنے کپڑے کے ایک ٹکڑے کی تصویر لیں اور دیکھیں اسکینر کیا بتاتا ہے۔') },
  ];
  const done = steps.filter(step => step.done).length;
  if (done === steps.length) return null;
  const hide = () => { remember(hiddenKey); setHidden(true); };
  return <section className="hsu" aria-labelledby="home-setup-title">
    <div className="hsu-head">
      <div className="hsu-titles">
        <h2 id="home-setup-title">{t('Set up your factory', 'اپنی فیکٹری تیار کریں')}</h2>
        <p>{t('A few things to do first. Each one ticks itself off once it is done.', 'شروع میں چند کام۔ ہر کام مکمل ہوتے ہی خود نشان لگ جاتا ہے۔')}</p>
      </div>
      <button type="button" className="hsu-hide" onClick={hide} aria-label={t('Hide the setup list', 'تیاری کی فہرست چھپائیں')} title={t('Hide', 'چھپائیں')}><X size={20} aria-hidden="true" /></button>
    </div>
    <div className="hsu-progress">
      <span className="hsu-count">{t(`${done} of ${steps.length} done`, `${count(steps.length)} میں سے ${count(done)} مکمل`)}</span>
      <span className="hsu-bar" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label={t('Setup steps done', 'مکمل شدہ مراحل')}><span style={{ inlineSize: `${(done / steps.length) * 100}%` }} /></span>
    </div>
    <ol className="hsu-steps">{steps.map(step => <li key={step.key} data-step={step.key} data-done={step.done || undefined}>
      <a href={step.href} onClick={step.onOpen}>
        <span className="hsu-mark" aria-hidden="true">{step.done ? <Check size={20} strokeWidth={2.6} /> : step.icon}</span>
        <span className="hsu-copy"><strong>{step.title}</strong><small>{step.done ? t('Done', 'مکمل') : step.detail}</small></span>
        {!step.done && <span className="ui-sr-only">{t('Not done yet', 'ابھی باقی ہے')}</span>}
        <span className="hsu-go" aria-hidden="true"><ChevronRight size={16} strokeWidth={2.4} className="home-flip" /></span>
      </a>
    </li>)}</ol>
    {/* Lists the factory already keeps in Excel come in from a file or a paste, instead of being typed one by one. */}
    <a className="hsu-import" href="#/import">
      <span className="hsu-mark" aria-hidden="true"><FileSpreadsheet size={20} /></span>
      <span className="hsu-copy"><strong>{t('Bring in your lists', 'اپنی فہرستیں لائیں')}</strong><small>{t('Buyers, suppliers, materials or your opening stock already in Excel? Bring them in from a CSV file or a paste instead of typing each one.', 'خریدار، سپلائرز، مٹیریل یا شروع کا اسٹاک پہلے سے ایکسل میں ہے؟ ہر ایک ٹائپ کرنے کے بجائے CSV فائل یا پیسٹ سے لے آئیں۔')}</small></span>
      <span className="hsu-go" aria-hidden="true"><ChevronRight size={16} strokeWidth={2.4} className="home-flip" /></span>
    </a>
    <p className="hsu-note">{t('Hide this list any time; every step stays in the menu.', 'یہ فہرست کبھی بھی چھپائیں؛ ہر کام مینو میں موجود رہتا ہے۔')}</p>
  </section>;
}
