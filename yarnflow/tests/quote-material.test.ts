import test from 'node:test';
import assert from 'node:assert/strict';
import { namedIn, quoteMaterial, recentMaterial } from '../src/quote-material.ts';

// The material a new quote starts with (25 Dec, src/quote-material.ts).
const cotton = { id: 'cc', name: 'Combed cotton Ne 30/1', sku: 'CC-30' };
const carded = { id: 'cd', name: 'Carded cotton Ne 20/1', sku: 'CD-20' };
const poly = { id: 'pc', name: 'Poly cotton 52/48', sku: 'PC' };
const products = [cotton, carded, poly];

test('the buyer\'s request names the material by its name or its code', () => {
  assert.equal(namedIn('Combed cotton Ne 30/1, raw white, on paper cones', products), 'cc');
  assert.equal(namedIn('combed  COTTON ne 30/1 for weaving', products), 'cc');
  assert.equal(namedIn('Need CD-20 on cones', products), 'cd');
  // A code only counts as a whole word: "PC" inside "PCS" is not the poly cotton.
  assert.equal(namedIn('500 pcs of something', products), '');
  assert.equal(namedIn('Cotton yarn, the usual', products), '');
  assert.equal(namedIn('', products), '');
});

test('a quote starts from the buyer\'s last order, then the request, the only material, the most recent sale', () => {
  assert.deepEqual(quoteMaterial({ products, specifications: 'Combed cotton Ne 30/1', lastProductId: 'pc' }), { productId: 'pc', from: 'last' });
  // A last material that is no longer on the list is skipped.
  assert.deepEqual(quoteMaterial({ products, specifications: 'Combed cotton Ne 30/1', lastProductId: 'gone' }), { productId: 'cc', from: 'request' });
  assert.deepEqual(quoteMaterial({ products: [cotton], specifications: 'the usual yarn' }), { productId: 'cc', from: 'only' });
  assert.deepEqual(quoteMaterial({ products, specifications: 'the usual yarn', recentProductId: 'cd' }), { productId: 'cd', from: 'recent' });
  assert.deepEqual(quoteMaterial({ products, specifications: 'the usual yarn' }), { productId: '', from: '' });
  assert.deepEqual(quoteMaterial({ products: [], specifications: 'Combed cotton Ne 30/1' }), { productId: '', from: '' });
});

test('the most recent sale that named a material, cancelled sales left out', () => {
  const orders = [
    { id: 'a', status: 'confirmed', reference: 'SO-1', created_at: 1 },
    { id: 'b', status: 'cancelled', reference: 'SO-2', created_at: 3 },
    { id: 'c', status: 'confirmed', reference: 'SO-3', created_at: 2 },
    { id: 'd', status: 'confirmed', reference: 'SO-4', created_at: 4 },
  ];
  const lines = [{ sales_order_id: 'a', product_id: 'cc' }, { sales_order_id: 'b', product_id: 'pc' }, { sales_order_id: 'c', product_id: 'cd' }, { sales_order_id: 'd', product_id: null }];
  assert.deepEqual(recentMaterial(orders, lines), { productId: 'cd', reference: 'SO-3' });
  assert.equal(recentMaterial([], []), null);
});
