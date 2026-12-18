// What each permission lets a person record. Kept apart from the Team screen so the batch page can name a
// permission without loading Team's code (Team loads when it is first opened).
import { ArrowRightLeft, ClipboardCheck, Package, PackagePlus, ShieldCheck, Trash2, Truck, Undo2, UserCheck, type LucideIcon } from 'lucide-react';
import type { Permission } from './inventory-client';

// The same icons as the batch actions they unlock.
export const permissionInfo: [Permission, string, string, LucideIcon][] = [
  ['receive', 'Receive deliveries', 'Book stock in when it arrives', PackagePlus],
  ['produce', 'Move between stages', 'Raw to work in progress to finished', ArrowRightLeft],
  ['dispatch', 'Dispatch', 'Send approved stock to customers', Truck],
  ['waste', 'Record waste', 'Write off damaged or lost stock', Trash2],
  ['catalog', 'Materials and batches', 'Add new yarns and their batches', Package],
  ['inspect', 'Inspections', 'Record care labels and scan evidence', ClipboardCheck],
  ['qc', 'QC decisions', 'Approve a batch or put it on hold', ShieldCheck],
  ['reverse', 'Reverse entries', 'Correct a saved entry, with a reason', Undo2],
  ['suppliers', 'Supplier directory', 'Maintain supplier contacts and categories', UserCheck],
  ['procure', 'Procurement', 'Create RFQs, review bids and accept purchase orders', PackagePlus],
  ['sales', 'Sales orders', 'Manage buyers, quotations and invoices', Truck],
  ['production', 'Production planning', 'Plan machines, shifts and production batches', ArrowRightLeft],
  ['payments', 'Customer payments', 'Record payments and manage receivables', ClipboardCheck],
];
