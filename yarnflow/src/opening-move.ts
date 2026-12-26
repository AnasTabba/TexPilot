/** Opening stock in the stock history (server/opening-stock.mjs): its receive movements carry a request_hash that starts
 * `source:opening:`, so every screen can tell them from a delivery or a finished batch and name them for what they are. */
export const OPENING_SOURCE = 'source:opening:';
export const isOpening = (move: { request_hash?: string | null }) => !!move.request_hash?.startsWith(OPENING_SOURCE);
