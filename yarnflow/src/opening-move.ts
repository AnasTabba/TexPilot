/** Opening stock in the stock history (server/opening-stock.mjs): its receive movements carry a request_hash that starts
 * `source:opening:`, so every screen can tell them from a delivery or a finished batch and name them for what they are. */
export const OPENING_SOURCE = 'source:opening:';
export const isOpening = (move: { request_hash?: string | null }) => !!move.request_hash?.startsWith(OPENING_SOURCE);

/** An opening stock note ("Godown 2 · PKR 450.00/kg") for display: the currency stays with its amount, so a narrow
 * line never ends with "PKR" and starts the next with "450.00/kg". Display only: the stored note is not changed. */
export const keepAmounts = (note: string) => note.replace(/\b([A-Z]{3}) (?=\d)/g, '$1\u00a0').replace(/ · /g, '\u00a0· ');
