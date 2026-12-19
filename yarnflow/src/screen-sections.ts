// Which route sections each role's screen module answers. Kept apart from the screens themselves so the
// app shell can decide what to show without loading the screens' code (they load when first opened).
export const ADMIN_SECTIONS = ['approvals', 'thresholds', 'claims', 'admin-activity', 'security', 'reports', 'analytics', 'settings'];
export const SALES_SECTIONS = ['dashboard', 'buyers', 'buyer-rfqs', 'invoices', 'dispatch-requests', 'analytics'];
export const DISPATCH_SECTIONS = ['dashboard', 'new-dispatch', 'dispatches', 'history'];
export const SUPERVISOR_SECTIONS = ['requests', 'report'] as const;
export type SupervisorSection = (typeof SUPERVISOR_SECTIONS)[number];
