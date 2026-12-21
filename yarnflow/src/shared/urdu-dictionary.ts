import { copy } from './ui-copy';
import { urdu } from './translations';

// The Urdu for fixed interface copy that screens pass to t() without their own Urdu. Only Urdu needs it, so it loads
// on its own (i18n.tsx loadUrdu) and an English phone never downloads it.
export { urdu };
// Urdu for the server's own sentences (errors), exact or by pattern; used by serverText in i18n.tsx.
export { serverUrduFor } from './server-urdu';
// Reuse the scanner's existing, explicitly paired English/Urdu copy.
export const scannerUrdu: Record<string, string> = {};
let previous = '';
for (const [key, value] of Object.entries(copy)) {
  if (typeof value !== 'string') { previous = ''; continue; }
  if (key.startsWith('urdu') || key.endsWith('Ur')) {
    if (previous) scannerUrdu[previous] = value;
  } else previous = value;
}
