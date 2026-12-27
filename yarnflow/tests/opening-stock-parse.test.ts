import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFile, matchFields, readTable } from '../src/import-lists-parse.ts';
import { STOCK_FIELDS, buildStockPreview, readCost, readCount, readNumber, readQuantity, readStage, readUnit, stockRequest, stockTotals, westernDigits, type StockContext } from '../src/opening-stock-parse.ts';

// Opening stock: reading a factory's stock list (src/opening-stock-parse.ts). Each reading has one sensible meaning,
// or the row is a problem; never a guess that could put a thousand times too much stock in.

const products = [
  { id: 'p-cotton', name: 'Cotton combed 30/1', sku: 'CC-30' },
  { id: 'p-poly', name: 'Poly 150D', sku: 'P-150' },
  { id: 'p-urdu', name: 'دھاگہ سفید', sku: 'D-1' },
  { id: 'p-old', name: 'Old Yarn', sku: 'OLD' },
];
const context = (extra: Partial<StockContext> = {}): StockContext => ({ products, stocked: new Set(['p-old']), unit: 'kg', stage: 'raw', currency: 'PKR', ...extra });
const preview = (text: string, extra: Partial<StockContext> = {}) => {
  const { rows, numbers } = readTable(text);
  const match = matchFields(rows[0], STOCK_FIELDS);
  return buildStockPreview(rows, match.mapping, match.hasHeader, context(extra), numbers);
};
const grams = (cell: string, unit = '', list: 'kg' | 'lb' | 'tonne' | 'g' = 'kg') => readQuantity(cell, unit, list);

test('numbers: thousands in Pakistani and international grouping, decimals, Urdu digits', () => {
  for (const [text, value] of [['1250', 1250], ['1,250', 1250], ['1,25,000', 125000], ['12,34,567.5', 1234567.5], ['1,234,567', 1234567], ['1 250.5', 1250.5], ['۱۲۵۰٫۵', 1250.5], ['٢٥٠', 250]] as const) {
    const read = readNumber(westernDigits(text));
    assert.ok('value' in read, text); assert.equal(read.value, value, text);
  }
});

test('numbers with two readings are problems, never a guess', () => {
  for (const text of ['12,5', '1.250,5', '1.234.567', '1,2345', '12,50']) assert.ok('problem' in readNumber(text), text);
  const short = grams('1.2E+05');
  assert.match(short.problem![0], /short form/);
  assert.match(grams('abc').problem![0], /not a number/);
});

test('a quantity: the unit in the cell, the unit column or the list; lb and tonnes become grams', () => {
  assert.equal(grams('1,250').grams, 1_250_000);
  assert.equal(grams('1,250 kg').grams, 1_250_000);
  assert.equal(grams('2.5', 'MT').grams, 2_500_000);
  assert.equal(grams('500 gms').grams, 500);
  assert.equal(grams('۱۰ کلو').grams, 10_000);
  const pounds = grams('100 lbs');
  assert.equal(pounds.grams, 45_359); assert.match(pounds.notes[0][0], /lb to kg/);
  assert.equal(grams('100', '', 'lb').grams, 45_359);
  assert.match(grams('12.3456').notes[0][0], /nearest gram/);
  assert.equal(grams('12.3456').grams, 12_346);
  // "1.250" is read as a decimal and the preview says so, in case the point grouped thousands.
  const point = grams('1.250');
  assert.equal(point.grams, 1250); assert.match(point.notes[0][0], /If you meant 1250 kg, remove the point/);
  assert.equal(grams('0').zero, true);
});

test('a quantity below zero, in bags or metres, or with two units, is a problem', () => {
  for (const cell of ['-5', '−5', '(5)', '5-', '=-5']) assert.match(grams(cell).problem![0], /below zero/, cell);
  assert.match(grams('10 bags').problem![0], /count, not a weight/);
  assert.match(grams('10', 'بوری').problem![0], /count, not a weight/);
  assert.match(grams('300 m').problem![0], /length, not a weight/);
  assert.match(grams('300 gaz').problem![0], /does not know the unit/);
  assert.match(grams('10 kg', 'lb').problem![0], /Keep one unit/);
  assert.match(grams('').problem![0], /empty/);
  assert.match(grams('0.0001').problem![0], /less than one gram/);
});

test('units and stages as people write them', () => {
  assert.equal(readUnit('KGs.'), 'kg'); assert.equal(readUnit('Tonnes'), 'tonne'); assert.equal(readUnit('پاؤنڈ'), 'lb'); assert.equal(readUnit(''), null);
  assert.equal(readStage('Kacha'), 'raw'); assert.equal(readStage('خام مال'), 'raw'); assert.equal(readStage('FG'), 'finished'); assert.equal(readStage('تیار'), 'finished');
  assert.equal(readStage('WIP'), 'wip'); assert.equal(readStage('maybe'), 'unknown'); assert.equal(readStage(' '), null);
  assert.deepEqual(readCount('1,200', ['Cones', 'کون']), { value: 1200 });
  assert.ok('problem' in readCount('2.5', ['Cones', 'کون'])); assert.ok('problem' in readCount('-2', ['Cones', 'کون']));
});

test('a cost: currency signs, a unit after it or in the column name, worked out per kg', () => {
  assert.deepEqual(readCost('450', 'Rate', 'kg', 'PKR'), { perKgMinor: 45_000, notes: [] });
  assert.deepEqual(readCost('Rs. 1,200.50/kg', 'Cost', 'lb', 'PKR'), { perKgMinor: 120_050, notes: [] });
  assert.deepEqual(readCost('PKR1200', 'Cost', 'kg', 'PKR'), { perKgMinor: 120_000, notes: [] });
  assert.deepEqual(readCost('450/-', 'Rate', 'kg', 'PKR'), { perKgMinor: 45_000, notes: [] });
  const perPound = readCost('200', 'Rate/lb', 'kg', 'PKR');
  assert.ok('perKgMinor' in perPound); assert.equal(perPound.perKgMinor, 44_092); assert.match(perPound.notes[0][0], /per lb was worked out per kg/);
  assert.equal((readCost('450 فی کلو', '', 'lb', 'PKR') as { perKgMinor: number }).perKgMinor, 45_000);
  assert.deepEqual(readCost('', 'Rate', 'kg', 'PKR'), { perKgMinor: null, notes: [] });
  assert.match((readCost('$3.10', 'Rate', 'kg', 'PKR') as { problem: [string, string] }).problem[0], /in USD, but this factory keeps money in PKR/);
  assert.ok('problem' in readCost('-450', 'Rate', 'kg', 'PKR'));
  assert.ok('problem' in readCost('450 per bag', 'Rate', 'kg', 'PKR'));
  assert.ok('problem' in readCost('4,50', 'Rate', 'kg', 'PKR'));
});

test('stock columns matched by English, Urdu and Roman Urdu names', () => {
  const english = matchFields(['Item Name', 'Qty', 'UOM', 'Lot No', 'Godown', 'Rate', 'Ctn', 'Cones'], STOCK_FIELDS);
  assert.deepEqual(english.mapping, { material: 0, code: -1, quantity: 1, unit: 2, batch: 3, stage: -1, location: 4, cost: 5, cartons: 6, cones: 7 });
  assert.equal(english.sure, true);
  const urdu = matchFields(['مٹیریل', 'وزن', 'اکائی', 'بیچ', 'گودام', 'قیمت'], STOCK_FIELDS);
  assert.deepEqual([urdu.mapping.material, urdu.mapping.quantity, urdu.mapping.unit, urdu.mapping.batch, urdu.mapping.location, urdu.mapping.cost], [0, 1, 2, 3, 4, 5]);
  assert.equal(matchFields(['Cotton', '250'], STOCK_FIELDS).hasHeader, false);
});

test('the preview: to add, already stocked, zero, not in TexPilot and problems; batches named when missing', () => {
  const rows = preview('Material,Code,Qty,Unit,Batch,Stage,Location,Rate\n'
    + 'Cotton combed 30/1,,"1,250",kg,B-1,raw,Godown 2,450\n'
    + 'cotton  COMBED 30/1,,300,kg,,,,\n'
    + ',P-150,80,kg,,finished,Rack A,\n'
    + 'Poly 150D,,20,kg,,FG,,\n'
    + 'Old Yarn,,50,kg,,,,\n'
    + 'Silk 20D,,10,kg,,,,\n'
    + 'Cotton combed 30/1,,0,kg,Z,,,\n'
    + 'Cotton combed 30/1,,"12,5",kg,C,,,\n'
    + 'Cotton combed 30/1,,5,kg,b-1,,,\n'
    + 'دھاگہ سفید,,۲۵,کلو,,,,\n');
  assert.deepEqual(rows.map(r => [r.line, r.status]), [[2, 'add'], [3, 'add'], [4, 'add'], [5, 'add'], [6, 'skip'], [7, 'unknown'], [8, 'skip'], [9, 'problem'], [10, 'problem'], [11, 'add']]);
  assert.deepEqual(rows[0].payload, ['p-cotton', 'B-1', 'raw', 1_250_000, 0, 0, 'Godown 2', 45_000]);
  assert.deepEqual(rows[1].payload, ['p-cotton', 'OPENING', 'raw', 300_000, 0, 0, '', null]);
  assert.match(rows[1].notes.at(-1)![0], /named it OPENING/);
  // Found by its code; the Poly rows share a material, so the second gets OPENING-2.
  assert.deepEqual(rows[2].payload, ['p-poly', 'OPENING', 'finished', 80_000, 0, 0, 'Rack A', null]);
  assert.equal(rows[3].batch, 'OPENING-2'); assert.equal(rows[3].stage, 'finished');
  assert.match(rows[4].reasons[0][0], /already has stock/);
  assert.match(rows[5].reasons[0][0], /Silk 20D is not a material in TexPilot/);
  assert.match(rows[6].reasons[0][0], /quantity is 0/);
  assert.match(rows[7].reasons[0][0], /can be read two ways/);
  assert.match(rows[8].reasons[0][0], /Same material and batch as row 2/);
  assert.equal(rows[9].product?.id, 'p-urdu'); assert.equal(rows[9].grams, 25_000);
  assert.deepEqual(stockTotals(rows), { rows: 5, materials: 3, rawGrams: 1_575_000, finishedGrams: 100_000, grams: 1_675_000 });
  const request = stockRequest(rows);
  assert.equal(request.rows.length, 5); assert.equal(request.fits, true);
});

test('a code and a name that disagree, a name two materials share, and the list defaults', () => {
  const twins = [...products, { id: 'p-twin', name: 'Poly 150D', sku: 'P-150B' }];
  const rows = preview('Material,Code,Qty\nPoly 150D,CC-30,10\nPoly 150D,,10\nPoly 150D,P-150B,10\nCotton combed 30/1,X-9,10\n', { products: twins });
  assert.match(rows[0].reasons[0][0], /The code CC-30 is Cotton combed 30\/1 in TexPilot, not Poly 150D/);
  assert.match(rows[1].reasons[0][0], /more than one material called Poly 150D/);
  assert.equal(rows[2].product?.id, 'p-twin');
  assert.equal(rows[3].product?.id, 'p-cotton'); assert.match(rows[3].notes[0][0], /code X-9 is not in TexPilot: matched by the name/);
  const pounds = preview('Material,Qty,Stage\nPoly 150D,100,\nCotton combed 30/1,10,in production\n', { unit: 'lb', stage: 'finished' });
  assert.equal(pounds[0].grams, 45_359); assert.equal(pounds[0].stage, 'finished');
  assert.match(pounds[1].reasons[0][0], /still in production/);
});

test('cells are cleaned like the other lists: formula signs and direction overrides never reach the server', () => {
  const [row] = preview('Material,Qty,Batch,Location\nPoly 150D,10,=cmd|x,+Godown\u202e 2\n');
  assert.deepEqual(row.payload, ['p-poly', 'cmd|x', 'raw', 10_000, 0, 0, 'Godown 2', null]);
});

test('Excel files: a UTF-16 stock list with Urdu names and tabs is read', () => {
  const bytes = new Uint8Array([0xff, 0xfe, ...Buffer.from('مٹیریل\tمقدار\tاکائی\r\nدھاگہ سفید\t1,200\tکلو\r\n', 'utf16le')]);
  const { text, utf8 } = decodeFile(bytes);
  assert.equal(utf8, true);
  const rows = preview(text);
  assert.equal(rows[0].status, 'add'); assert.equal(rows[0].grams, 1_200_000);
});

test('a list too big for one request is said before sending', () => {
  const lines = Array.from({ length: 500 }, (_, i) => `Poly 150D,10,${'ب'.repeat(90)}${i},${'گودام'.repeat(18)}`).join('\n');
  const rows = preview(`Material,Qty,Batch,Location\n${lines}\n`);
  assert.equal(rows.filter(r => r.status === 'add').length, 500);
  assert.equal(stockRequest(rows).fits, false);
});

test('a unit in the quantity column\'s name is the unit of its numbers: LBS is pounds, MT is tonnes, bags are not a weight', () => {
  const read = (header: string, cell = '1000', extra: Partial<StockContext> = {}) => {
    const rows = [['Material', header], ['Poly 150D', cell]];
    const match = matchFields(rows[0], STOCK_FIELDS);
    assert.equal(match.mapping.quantity, 1, header);
    return buildStockPreview(rows, match.mapping, true, context(extra))[0];
  };
  assert.equal(read('LBS').grams, 453_592);
  assert.equal(read('Weight (lbs)').grams, 453_592);
  assert.equal(read('Weight in Pounds').grams, 453_592);
  assert.equal(read('Closing stock (MT)', '2').grams, 2_000_000);
  assert.ok(read('Closing stock (MT)', '2').notes.some(n => /column name/.test(n[0])));
  // The column name wins over the unit chosen for the whole list, and a kg column stays kg whatever was chosen.
  assert.equal(read('Qty (kg)', '1000', { unit: 'lb' }).grams, 1_000_000);
  // Not weights, or a pack size: a problem, never 1000 kg.
  assert.equal(read('Qty (bags)').status, 'problem');
  assert.equal(read('Stock (10 lb bags)').status, 'problem');
  assert.equal(read('Qty (meters)').status, 'problem');
  // The row's own unit still wins: in the cell, or in a unit column.
  assert.equal(read('Qty (bags)', '45 kg').grams, 45_000);
  // Plain names are untouched.
  assert.equal(read('Quantity').grams, 1_000_000);
  assert.equal(read('Stock in hand').grams, 1_000_000);
});

test('a cost column named per bundle or per 10 lb is a problem, never read as a cost per kg or per lb', () => {
  assert.ok('problem' in readCost('4500', 'Rate/Bundle', 'kg', 'PKR'));
  assert.ok('problem' in readCost('4500', 'Rate (Rs/10 lb)', 'lb', 'PKR'));
  assert.ok('problem' in readCost('4500', 'Rate per bag', 'kg', 'PKR'));
  // The cell's own unit still decides.
  assert.deepEqual(readCost('450/kg', 'Rate/Bundle', 'kg', 'PKR'), { perKgMinor: 45_000, notes: [] });
  assert.equal((readCost('200', 'Rate/lb', 'kg', 'PKR') as { perKgMinor: number }).perKgMinor, 44_092);
});

test('a batch named like a delivery not yet received (waiting or rejected) is a problem row; the OPENING name steps past it', () => {
  // The arrivals are every delivery the server would refuse the name of (GET /api/erp/import/opening-stock), so the
  // reason must not say "waiting": a rejected delivery is listed too (review 27 Dec 2026).
  const rows = [['Material', 'Qty', 'Batch'], ['Poly 150D', '40', 'LOT-7'], ['Cotton combed 30/1', '10', '']];
  const match = matchFields(rows[0], STOCK_FIELDS);
  const [named, unnamed] = buildStockPreview(rows, match.mapping, true, context({ arrivals: [{ product_id: 'p-poly', reference: 'LOT-7' }, { product_id: 'p-cotton', reference: 'OPENING' }] }));
  assert.equal(named.status, 'problem'); assert.equal(named.reasons[0][0], 'A delivery of this material registered for inspection, not yet received into stock, has the lot reference LOT-7. Give this batch another name.');
  assert.equal(unnamed.status, 'add'); assert.equal(unnamed.batch, 'OPENING-2');
});
