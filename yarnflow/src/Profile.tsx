import { useState } from 'react';
import { ChevronRight, Download, KeyRound, Languages, PlugZap } from 'lucide-react';
import { errorMessage } from './shared/forms';
import { useLanguage } from './shared/i18n';
import { inventoryRequest, roleLabel, type WorkspaceState } from './inventory-client';
import { ChoiceTiles } from './shared/ui';
import { Avatar, ChangePin } from './shared/SignIn';
import { IDLE_LOCK_MINUTES } from './shared/idle-lock';

/** Admin-only: asks the server whether the optional InvenTree link answers. */
function InventreeCheck() {
  const { t, fromServer } = useLanguage();
  const [busy, setBusy] = useState(false); const [result, setResult] = useState('');
  async function check() {
    setBusy(true);
    try {
      const found = await inventoryRequest<{ connected: boolean; reason?: string }>('/integrations/inventree');
      setResult(found.connected ? 'InvenTree is connected.' : found.reason || 'InvenTree answered, but not with access.');
    } catch (error) { setResult(errorMessage(error)); } finally { setBusy(false); }
  }
  return <>
    <button className="pf-row" onClick={() => void check()} disabled={busy}><span className="pf-row-icon"><PlugZap size={22} aria-hidden="true" /></span><span><strong>{busy ? t('Checking…', 'جانچ ہو رہی ہے…') : t('Check InvenTree', 'InvenTree جانچیں')}</strong><small>{t('InvenTree connection', 'InvenTree کا رابطہ')}</small></span><ChevronRight size={20} aria-hidden="true" /></button>
    {result && <p className="pf-result" role="status">{fromServer(result)}</p>}
  </>;
}

/** What Settings held: language, who you are and what you may record, the admin backup, and the shared record counts. */
export default function Profile({ state, backupBusy, onBackup, onSessionEnded }: { state: WorkspaceState; backupBusy: boolean; onBackup: () => void; onSessionEnded: () => void }) {
  const { t, language, setLanguage } = useLanguage();
  const me = state.member;
  const [changingPin, setChangingPin] = useState(false);
  return <div className="yf-profile pf">
    <section className="pf-hero" aria-label={t('Your profile', 'آپ کی پروفائل')}>
      <div className="yf-profile-identity"><Avatar name={me.name} large /><div><strong>{me.name}</strong><span>{t(...roleLabel[me.role])}</span></div></div>
      <p className="pf-factory"><bdi>{state.workspace.name}</bdi></p>
    </section>
    <section className="pf-card" aria-label={t('Language', 'زبان')}>
      <h2>{t('Language', 'زبان')}</h2>
      <ChoiceTiles label={t('Choose a language', 'زبان منتخب کریں')} value={language} onChange={v => setLanguage(v as 'en' | 'ur')} options={[{value:'en',title:'English',lang:'en',icon:<Languages/>},{value:'ur',title:'اردو',lang:'ur',icon:<Languages/>}]} />
    </section>
    <section className="pf-card" aria-label={t('PIN and security', 'پن اور حفاظت')}>
      <h2>{t('PIN and security', 'پن اور حفاظت')}</h2>
      <div className="pf-rows">
        <button className="pf-row" onClick={() => setChangingPin(true)}><span className="pf-row-icon"><KeyRound size={22} aria-hidden="true" /></span><span><strong>{t('Change PIN', 'پن بدلیں')}</strong><small>{t('Other devices will need to sign in again', 'دوسرے آلات پر دوبارہ سائن اِن کرنا ہوگا')}</small></span><ChevronRight size={20} aria-hidden="true" /></button>
      </div>
      <p className="pf-result">{t(`This app locks itself after ${IDLE_LOCK_MINUTES} minutes without use.`, `یہ ایپ ${IDLE_LOCK_MINUTES} منٹ تک استعمال نہ ہونے پر خود بند ہو جاتی ہے۔`)}</p>
    </section>
    {changingPin && <ChangePin name={me.name} onClose={() => setChangingPin(false)} onSessionEnded={() => { setChangingPin(false); onSessionEnded(); }} />}
    {me.admin && <section className="pf-card" aria-label={t('Admin tools', 'ایڈمن کے اوزار')}>
      <h2>{t('Admin tools', 'ایڈمن کے اوزار')}</h2>
      <div className="pf-rows">
        <button className="pf-row" onClick={onBackup} disabled={backupBusy}><span className="pf-row-icon"><Download size={22} aria-hidden="true" /></span><span><strong>{backupBusy ? t('Preparing backup…', 'بیک اپ تیار ہو رہا ہے…') : t('Download backup', 'بیک اپ ڈاؤن لوڈ کریں')}</strong><small>{t('Backup', 'بیک اپ')}, JSON</small></span><ChevronRight size={20} aria-hidden="true" /></button>
        <InventreeCheck />
      </div>
    </section>}
  </div>;
}
