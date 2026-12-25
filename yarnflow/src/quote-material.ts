// The material a new quote starts with (25 Dec). In a new factory the first quote for a buyer had no material until the
// sales manager opened "Change other terms"; the sale line then carried none and the dispatch had nothing to match.
// Kept apart from the screen so it can be tested without a browser (tests/quote-material.test.ts). The person sees the
// choice and where it came from in the "You are sending" summary and can change it; nothing here writes.

export type MaterialFrom = 'last' | 'request' | 'only' | 'recent' | '';
type Order = { id: string; status: string; reference: string; created_at: number };
type Line = { sales_order_id: string; product_id: string | null };

const plain = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The material the buyer's own words name: the longest material name (or code, as a whole word) in the request. */
export function namedIn(specifications: string, products: readonly { id: string; name: string; sku?: string }[]): string {
  const words = plain(specifications);
  if (!words) return '';
  const byName = products.filter(p => plain(p.name).length >= 3 && words.includes(plain(p.name))).sort((a, b) => plain(b.name).length - plain(a.name).length)[0];
  if (byName) return byName.id;
  return products.find(p => p.sku && plain(p.sku).length >= 2 && new RegExp(`(^|[^a-z0-9])${escape(plain(p.sku))}($|[^a-z0-9])`).test(words))?.id ?? '';
}

/** The material and order of the factory's most recent sale that named one (any buyer), or null. */
export function recentMaterial(orders: readonly Order[], lines: readonly Line[]): { productId: string; reference: string } | null {
  for (const order of [...orders].filter(o => o.status !== 'cancelled').sort((a, b) => b.created_at - a.created_at)) {
    const line = lines.find(l => l.sales_order_id === order.id && l.product_id);
    if (line?.product_id) return { productId: line.product_id, reference: order.reference };
  }
  return null;
}

/**
 * In order: the material of this buyer's last order; the one the buyer's request names; the factory's only material;
 * the material of the factory's most recent sale. A material no longer on the list is never chosen.
 */
export function quoteMaterial({ products, specifications, lastProductId, recentProductId }: {
  products: readonly { id: string; name: string; sku?: string }[]; specifications: string; lastProductId?: string; recentProductId?: string;
}): { productId: string; from: MaterialFrom } {
  const known = (id?: string) => !!id && products.some(p => p.id === id);
  if (known(lastProductId)) return { productId: lastProductId!, from: 'last' };
  const named = namedIn(specifications, products);
  if (named) return { productId: named, from: 'request' };
  if (products.length === 1) return { productId: products[0].id, from: 'only' };
  if (known(recentProductId)) return { productId: recentProductId!, from: 'recent' };
  return { productId: '', from: '' };
}
