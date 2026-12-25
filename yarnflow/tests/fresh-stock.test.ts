import { test } from 'node:test';
import assert from 'node:assert/strict';
import { movesStock, unseenStockNotice } from '../src/shared/fresh-stock.ts';

// Another phone's Stock figure catches up on a notice about stock (25 Dec, src/shared/fresh-stock.ts).
const notice = (id: string, event: string) => ({ id, event });

test('notices about stock moves, arrivals, inspections and loads move the Stock figure; others do not', () => {
  for (const event of ['stock.adjusted', 'stock.to_production', 'stock.finished', 'stock.received', 'stock.ready_for_production', 'dispatch.approved', 'dispatch.cancelled', 'lot.ready', 'inspection.decided']) assert.equal(movesStock(event), true, event);
  for (const event of ['buyer.pending', 'payment.overdue', 'user.added', 'quotation.accepted', 'reminder']) assert.equal(movesStock(event), false, event);
});

test('a new stock notice reads the workspace again once; the first inbox and seen notices do not', () => {
  const seen: { current: Set<string> | null } = { current: null };
  // The first inbox after signing in: everything in it is already in the figures just read.
  assert.equal(unseenStockNotice(seen, { notifications: [notice('a', 'stock.adjusted')] }), false);
  assert.equal(unseenStockNotice(seen, { notifications: [notice('a', 'stock.adjusted')] }), false);
  // A new notice about something else.
  assert.equal(unseenStockNotice(seen, { notifications: [notice('b', 'buyer.pending'), notice('a', 'stock.adjusted')] }), false);
  // A new stock notice, once.
  assert.equal(unseenStockNotice(seen, { notifications: [notice('c', 'stock.finished'), notice('b', 'buyer.pending')] }), true);
  assert.equal(unseenStockNotice(seen, { notifications: [notice('c', 'stock.finished')] }), false);
  // Read and cleared notices leaving the inbox, then a new load notice: still news, though unread did not rise.
  assert.equal(unseenStockNotice(seen, { notifications: [notice('d', 'dispatch.approved')] }), true);
});
