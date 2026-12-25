import { numberFormat, once } from './shared/intl.ts';
/** Money and weight as text. Pure (no React), so the approval facts and their tests can use them too. */
// Rupees use lakh grouping (12,34,567.00); other currencies keep thousands.
export const money = (minor: number, currency = 'PKR') => `${currency} ${numberFormat(currency === 'PKR' ? 'en-IN' : 'en', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(minor / 100)}`;
/** Money as a headline figure: the same lakh grouping as `money`, but whole amounts drop the ".00" (PKR 1,47,500). */
export const moneyFigure = (minor: number, currency = 'PKR') => `${currency} ${numberFormat(currency === 'PKR' ? 'en-IN' : 'en', { minimumFractionDigits: minor % 100 === 0 ? 0 : 2, maximumFractionDigits: 2 }).format(minor / 100)}`;
const kgFormat = once(() => new Intl.NumberFormat('en', { maximumFractionDigits: 3 }));
export const kg = (grams: number) => `${kgFormat().format(grams / 1000)} kg`;
