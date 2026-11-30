// Client-side checks for the procurement forms. Each rule copies a check the server already makes
// (server/erp-utils.mjs text/multiline/integer/date/reason and the POST /api/erp/rfqs and
// /api/erp/orders/quantity handlers in server/procurement.mjs) plus the client's own fixedInput and
// factoryInput parsing (src/erp-client.ts). Nothing here is a new rule: it only lets the form name
// every problem at once instead of one server error per save. The server stays the authority.
import { factoryInput, fixedInput } from './erp-client.ts';

/** English and Urdu text for one problem. */
export type Msg = readonly [en: string, ur: string];

// Control characters the server refuses: text() refuses all of U+0000–U+001F; multiline() allows tab, LF and CR.
const LINE_CONTROL = /[\u0000-\u001f]/;
const BLOCK_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;

/** Mirrors server text() / multiline(): trimmed length min..max, no control characters. */
export function textProblem(value: string, min: number, max: number, lengthMsg: Msg, multiline = false): Msg | null {
 if ((multiline ? BLOCK_CONTROL : LINE_CONTROL).test(value)) return multiline ? ['Remove the special control characters from this text.', 'اس متن سے خاص کنٹرول حروف ہٹا دیں۔'] : ['Write this on one line, without special characters.', 'یہ ایک سطر میں، خاص حروف کے بغیر لکھیں۔'];
 const length = value.trim().length;
 return length < min || length > max ? lengthMsg : null;
}

/** Mirrors fixedInput(value, 3) and server integer(quantityMilli, 1, 1e9). */
export function quantityProblem(value: string): Msg | null {
 if (!value.trim()) return ['Enter the quantity.', 'مقدار درج کریں۔'];
 if (!/^\d+(?:\.\d{1,3})?$/.test(value.trim())) return ['Use digits only, for example 100 or 12.5 (up to 3 decimal places).', 'صرف ہندسے لکھیں، مثلاً 100 یا 12.5 (اعشاریہ کے بعد زیادہ سے زیادہ 3 ہندسے)۔'];
 try { fixedInput(value, 3, 'Quantity'); } catch { return ['Enter more than 0 and no more than 1,000,000.', '0 سے زیادہ اور 1,000,000 تک درج کریں۔']; }
 return null;
}

/** Mirrors factoryInput (a valid factory date and time) and server date(value, label, true) (in the future). */
export function factoryDate(value: string): number | null {
 if (!value) return null;
 try { return factoryInput(value); } catch { return null; }
}

/**
 * Start of today in factory time (Asia/Karachi, UTC+5, no daylight saving). The device clock may differ from the
 * server's, so the form only calls a date "past" when it is before today; anything later is left to the server.
 */
export const factoryDayStart = (now: number) => Math.floor((now + 5 * 3_600_000) / 86_400_000) * 86_400_000 - 5 * 3_600_000;

export interface RfqValues { title: string; categoryId: string; specifications: string; qty: string; unit: string; deliveryLocation: string; deadline: string; delivery: string; intervention: string }
export type RfqField = keyof RfqValues;
/** Field order on screen; the error summary lists problems in this order. */
export const RFQ_FIELDS: readonly RfqField[] = ['title', 'categoryId', 'specifications', 'qty', 'unit', 'deliveryLocation', 'deadline', 'delivery', 'intervention'];

/**
 * Every problem the server would report for POST /api/erp/rfqs, all at once.
 * `retry`: this form already sent its request ID once. The server replays a stored request before it checks future dates, so the client must not block that retry.
 * `needsIntervention`: the server's role(member, data, 'purchase_manager') asks an admin (and only an admin) for a 5–1000 character reason.
 */
export function rfqProblems(v: RfqValues, { now, needsIntervention, categoryIds, retry = false }: { now: number; needsIntervention: boolean; categoryIds: readonly string[]; retry?: boolean }): Partial<Record<RfqField, Msg>> {
 const out: Partial<Record<RfqField, Msg>> = {};
 const set = (field: RfqField, problem: Msg | null) => { if (problem) out[field] = problem; };
 set('title', textProblem(v.title, 3, 120, ['Write a title of 3 to 120 characters.', 'عنوان 3 سے 120 حروف کا لکھیں۔']));
 if (!v.categoryId || !categoryIds.includes(v.categoryId)) out.categoryId = ['Choose a yarn category.', 'دھاگے کی قسم چنیں۔'];
 set('specifications', textProblem(v.specifications, 5, 4000, ['Describe the yarn in 5 to 4,000 characters.', 'دھاگے کی تفصیل 5 سے 4,000 حروف میں لکھیں۔'], true));
 set('qty', quantityProblem(v.qty));
 if (!['kg', 'tonne'].includes(v.unit)) out.unit = ['Choose kg or tonne.', 'کلو یا ٹن چنیں۔'];
 set('deliveryLocation', textProblem(v.deliveryLocation, 3, 200, ['Write the delivery location in 3 to 200 characters.', 'ترسیل کی جگہ 3 سے 200 حروف میں لکھیں۔']));
 const deadline = factoryDate(v.deadline), delivery = factoryDate(v.delivery), today = factoryDayStart(now);
 if (deadline === null) out.deadline = ['Choose the bid deadline date and time.', 'بولی کی آخری تاریخ اور وقت چنیں۔'];
 else if (!retry && deadline < today) out.deadline = ['The bid deadline is in the past. Choose a later date.', 'بولی کی آخری تاریخ گزر چکی ہے۔ بعد کی تاریخ چنیں۔'];
 if (delivery === null) out.delivery = ['Choose the delivery date and time.', 'ترسیل کی تاریخ اور وقت چنیں۔'];
 else if (deadline !== null && delivery < deadline) out.delivery = ['Delivery must be on or after the bid deadline.', 'ترسیل بولی کی آخری تاریخ کے دن یا اس کے بعد ہونی چاہیے۔'];
 else if (!retry && delivery < today) out.delivery = ['The delivery date is in the past. Choose a later date.', 'ترسیل کی تاریخ گزر چکی ہے۔ بعد کی تاریخ چنیں۔'];
 if (needsIntervention) set('intervention', textProblem(v.intervention, 5, 1000, ['Say why you are acting for this role, in 5 to 1,000 characters.', '5 سے 1,000 حروف میں بتائیں کہ آپ اس کردار کی جگہ کیوں کام کر رہے ہیں۔'], true));
 return out;
}

/** POST /api/erp/orders/quantity: the same quantity rule, and the server refuses an unchanged quantity. */
export function orderQuantityProblem(value: string, currentMilli: number): Msg | null {
 const problem = quantityProblem(value);
 if (problem) return problem;
 return fixedInput(value, 3, 'Quantity') === currentMilli ? ['Choose a different quantity from the current one.', 'موجودہ مقدار سے مختلف مقدار چنیں۔'] : null;
}

// ---------------------------------------------------------------------------- procurement hash routes
// #/procurement/<view>[/<stage>][/<record id>]. Procurement declares no tabs in roles.ts, so LiveApp
// reads the second segment as an id it does not use; this screen reads the whole hash itself.
export type ProcurementView = 'board' | 'suppliers' | 'tracking' | 'incoming';
export type ProcurementStage = 'rfq' | 'bids' | 'po' | 'incoming' | 'inspect';
const VIEW_SLUG: Record<ProcurementView, string> = { board: 'buying', suppliers: 'suppliers', tracking: 'tracking', incoming: 'incoming-stock' };
const STAGE_SLUG: Record<ProcurementStage, string> = { rfq: 'price-requests', bids: 'bids', po: 'orders', incoming: 'arriving', inspect: 'to-inspect' };
// 'board' is also accepted: notification links (src/routes.ts, T2) use the internal view name.
const VIEWS = { ...Object.fromEntries(Object.entries(VIEW_SLUG).map(([k, v]) => [v, k])), board: 'board' } as Record<string, ProcurementView>;
const STAGES = Object.fromEntries(Object.entries(STAGE_SLUG).map(([k, v]) => [v, k])) as Record<string, ProcurementStage>;
// Own keys only: "constructor" or "__proto__" in a hash must not resolve to an inherited property.
const viewOf = (slug: string): ProcurementView | null => Object.hasOwn(VIEWS, slug) ? VIEWS[slug] : null;
const stageOf = (slug: string): ProcurementStage | null => Object.hasOwn(STAGES, slug) ? STAGES[slug] : null;

/**
 * Reads a procurement hash. `#/tracking` (old alias) opens Tracking; an unknown second segment is a record id.
 * The record id may be a bare id or a card key (`rfq:<id>`, `bid:<id>`, `order:<id>`, `lot:<id>`), as in
 * `#/procurement/board/order:<id>`; on Suppliers and Tracking the third segment is a supplier or shipment id.
 */
export function parseProcurementHash(hash: string): { view: ProcurementView | null; stage: ProcurementStage | null; recordId: string } {
 const parts = hash.replace(/^#?\/?/, '').split('/').map(part => { try { return decodeURIComponent(part); } catch { return ''; } });
 if (parts[0] === 'tracking') return { view: 'tracking', stage: null, recordId: '' };
 if (parts[0] !== 'procurement') return { view: null, stage: null, recordId: '' };
 const view = viewOf(parts[1] ?? '');
 if (!view) return { view: null, stage: null, recordId: parts[1] ?? '' };
 const stage = view === 'board' ? stageOf(parts[2] ?? '') : null;
 return { view, stage, recordId: (stage ? parts[3] : parts[2]) ?? '' };
}

/** The hash for a view (and, on Buying, a stage). */
export function procurementHash(view: ProcurementView, stage?: ProcurementStage): string {
 return '/procurement/' + VIEW_SLUG[view] + (view === 'board' && stage ? '/' + STAGE_SLUG[stage] : '');
}
