import type { Role } from './shared/session.ts';
import { once } from './shared/intl.ts';
export { InventoryError, inventoryRequest, roleLabel, type Role } from './shared/session.ts';
export type StockStage = 'raw' | 'wip' | 'finished' | 'cops';
export type Quality = 'uninspected' | 'approved' | 'hold';
export interface Product { id: string; sku: string; name: string; barcode: string | null }
export interface StockLot { id: string; product_id: string; batch: string; supplier: string; quality: Quality; created_at: number; inventory_type?: 'raw' | 'finished' | null; source?: 'qc_lot' | 'production' | null;
  /** Opening stock (server/opening-stock.mjs): when it was brought in and by whom; null for any other batch. */
  opening_at?: number | null; opening_by?: string | null }
export interface StockBalance { lot_id: string; stage: StockStage; grams: number; cartons: number; cones: number }
export interface StockMovement {
  id: string; lot_id: string; action: string; from_stage: StockStage | null;
  to_stage: StockStage | null; grams: number; cartons: number; cones: number;
  note: string; actor_name: string; created_at: number; reverses: string | null;
  /** `source:…` of the write that made it; `source:opening:` is opening stock (opening-move.ts). */
  request_hash?: string;
}
export interface Inspection {
  id: string; lot_id: string; label_text: string; note: string; source: string;
  result_json: string | null; actor_name: string; created_at: number;
}
// What an admin can let each person record. Admins can do all of it; scanning and viewing need none.
export type Permission = 'receive' | 'produce' | 'dispatch' | 'catalog' | 'inspect' | 'qc' | 'waste' | 'reverse' | 'suppliers' | 'procure' | 'sales' | 'production' | 'payments';
export interface Member { user_id: string; name: string; role: Role; admin: boolean; permissions: Permission[] }
export interface WorkspaceState {
  workspace: { id: string; name: string };
  member: Member;
  products: Product[]; lots: StockLot[]; balances: StockBalance[]; movements: StockMovement[];
  members: { name: string; role: string; joined_at: number }[];
  inspections: Inspection[];
  photos: { id: string; lot_id: string; content_type: string; size: number; actor_name: string; created_at: number }[];
  qualityEvents: { id: string; lot_id: string; status: Quality; note: string; actor_name: string; created_at: number }[];
  pending: number; serverTime: number; backend: string;
  /** QC arrivals of the last eight days, decided or not, for Home's "Last 7 days" (home-week.ts). */
  arrivals?: { quantity_milli: number; unit: 'kg' | 'tonne'; arrived_at: number }[];
  qcArrivals?: { id: string; product_id: string; reference: string; unit: 'kg' | 'tonne'; arrived_at: number; open_milli: number; supplier_name: string; draft_id?: string | null; draft_accepted?: number | null; draft_rejected?: number | null }[];
}
export const can = (member: Member, permission: Permission) => member.admin || member.permissions.includes(permission);
export const stockStages: StockStage[] = ['raw', 'wip', 'finished'];
export const stageName: Record<StockStage, string> = { raw: 'Raw material', wip: 'Work in progress', finished: 'Finished stock', cops: 'Cops' };
export const qualityName: Record<Quality, string> = { uninspected: 'Needs inspection', approved: 'QC approved', hold: 'QC hold' };
const kgFormat = once(() => new Intl.NumberFormat('en', { maximumFractionDigits: 3 }));
const timeFormat = once(() => new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }));
export const weight = (grams: number) => kgFormat().format(grams / 1000);
export const timestamp = (value: number) => timeFormat().format(value);
export function gramsFromKg(value: string) {
  if (!/^\d+(\.\d{1,3})?$/.test(value.trim())) throw new Error('Enter kilograms with up to three decimal places.');
  const [whole, part = ''] = value.trim().split('.');
  const grams = Number(whole) * 1000 + Number(part.padEnd(3, '0'));
  if (!Number.isSafeInteger(grams) || grams <= 0 || grams > 9e12) throw new Error('Enter a positive weight of up to 9,000,000,000 kg.');
  return grams;
}
