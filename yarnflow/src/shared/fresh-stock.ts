// Another phone's Stock figure catches up (25 Dec). The workspace is read every 30 s; on top of that the app reads it
// again when it comes back to the foreground and when a notice about stock or loads arrives. These are the plain rules
// for that, kept apart from LiveApp so they can be tested without a browser (tests/fresh-stock.test.ts).

/** Coming back to the app fires visibilitychange and focus together: one read after this wait. */
export const WAKE_WAIT_MS = 300;
/** No read on coming back when the workspace was read this recently, after the app was left. */
export const WAKE_GAP_MS = 2000;

/** Notices whose change moves kg on the Stock screen: stock moves, arrivals and inspections, loads. */
export const movesStock = (event: string) => /^(stock\.|dispatch\.)/.test(event) || event === 'lot.ready' || event === 'inspection.decided';

/**
 * True when the inbox holds a notice that moves stock and that this phone has not seen. Every notice in the inbox is
 * then marked seen. The first inbox after signing in only marks (nothing in it is news to the figures just read).
 */
export function unseenStockNotice(seen: { current: Set<string> | null }, inbox: { notifications: readonly { id: string; event: string }[] }): boolean {
  if (!seen.current) { seen.current = new Set(inbox.notifications.map(n => n.id)); return false; }
  const known = seen.current;
  const fresh = inbox.notifications.some(n => !known.has(n.id) && movesStock(n.event));
  for (const n of inbox.notifications) known.add(n.id);
  return fresh;
}
