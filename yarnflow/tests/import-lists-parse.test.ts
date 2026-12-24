import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPreview, categoriesIn, cleanCell, decodeFile, detectDelimiter, matchColumns, nameKey, normalisePhone, normaliseWebsite, payloadKey, readTable, sheetText, skuFromName, type Category } from '../src/import-lists-parse.ts';
import { nameKey as serverNameKey } from '../server/import-lists.mjs';

// "Bring in your lists": reading a factory's CSV or rows pasted from Excel, matching its columns, and the preview.

test('CSV: quotes, commas and line breaks inside quotes, "" for a quote', () => {
  const { rows } = readTable('name,city\n"Ali Traders, Pvt",Faisalabad\n"Line\nbreak","He said ""hi"""\n');
  assert.deepEqual(rows, [['name', 'city'], ['Ali Traders, Pvt', 'Faisalabad'], ['Line\nbreak', 'He said "hi"']]);
});

test('CSV: a byte order mark, CRLF and CR line ends, empty lines and a last line without an end', () => {
  const { rows, numbers } = readTable('\ufeffName,Phone\r\n\r\nAli,0300\r\n,,\rNoor,0321');
  assert.deepEqual(rows, [['Name', 'Phone'], ['Ali', '0300'], ['Noor', '0321']]);
  // Excel's own row numbers: the empty rows still count.
  assert.deepEqual(numbers, [1, 3, 5]);
});

test('rows pasted from Excel are tab-separated; semicolons are read where Excel uses them', () => {
  assert.equal(detectDelimiter('Name\tCity\nAli, Pvt\tLahore'), '\t');
  assert.deepEqual(readTable('Name\tCity\nAli, Pvt\tLahore\n').rows, [['Name', 'City'], ['Ali, Pvt', 'Lahore']]);
  assert.equal(detectDelimiter('Name;City;Phone\nA;B;C'), ';');
  assert.equal(detectDelimiter('"a;b",c\n'), ',');
});

test('Urdu text survives reading, and a file that is not UTF-8 says so', () => {
  const urdu = 'نام,شہر\nعلی ٹریڈرز,فیصل آباد\n';
  const decoded = decodeFile(new TextEncoder().encode('\ufeff' + urdu));
  assert.equal(decoded.utf8, true); assert.equal(decoded.text, urdu);
  assert.deepEqual(readTable(decoded.text).rows[1], ['علی ٹریڈرز', 'فیصل آباد']);
  const ansi = decodeFile(Uint8Array.from([0x43, 0x61, 0x66, 0xe9])); // "Café" in Windows-1252
  assert.equal(ansi.utf8, false); assert.equal(ansi.text, 'Café');
});

test('reading stops at the row limit and says there were more', () => {
  const text = 'name\n' + Array.from({ length: 10 }, (_, i) => `Row ${i}`).join('\n');
  const { rows, more } = readTable(text, 5);
  assert.equal(rows.length, 5); assert.equal(more, true);
  assert.equal(readTable(text, 11).more, false);
});

test('formula signs at the start of a cell are removed; direction overrides and control characters too', () => {
  assert.equal(cleanCell('=HYPERLINK("http://x","y")'), 'HYPERLINK("http://x","y")');
  assert.equal(cleanCell('+cmd|calc'), 'cmd|calc');
  assert.equal(cleanCell('-2+3'), '2+3');
  assert.equal(cleanCell('@SUM(A1)'), 'SUM(A1)');
  assert.equal(cleanCell('  = =+@x'), 'x');
  assert.equal(cleanCell('\tAli   Traders\u0007 '), 'Ali Traders');
  assert.equal(cleanCell('Ali\u202eredart'), 'Aliredart');
  assert.equal(cleanCell('علی‌ٹریڈرز'), 'علی‌ٹریڈرز', 'the zero-width non-joiner of Urdu stays');
});

test('columns are matched by English, Urdu and Roman Urdu headers', () => {
  const english = matchColumns(['Party Name', 'Contact Person', 'Mobile No.', 'E-mail', 'City', 'Remarks'], 'buyers');
  assert.deepEqual(english.mapping, { name: 0, contactName: 1, phone: 2, email: 3, city: 4, notes: 5 });
  assert.equal(english.sure, true); assert.equal(english.hasHeader, true);
  const urdu = matchColumns(['نام', 'فون نمبر', 'شہر'], 'buyers');
  assert.deepEqual([urdu.mapping.name, urdu.mapping.phone, urdu.mapping.city], [0, 1, 2]);
  // An Arabic yeh or kaf typed for the Urdu letters still matches.
  assert.equal(matchColumns(['شہر', 'كمپنی'], 'buyers').mapping.name, 1);
  const roman = matchColumns(['Naam', 'Shehar', 'Rabta'], 'suppliers');
  assert.deepEqual([roman.mapping.name, roman.mapping.city, roman.mapping.contactName], [0, 1, 2]);
  const materials = matchColumns(['Item Code', 'Description', 'Bar Code'], 'materials');
  assert.deepEqual(materials.mapping, { name: 1, sku: 0, barcode: 2, productType: -1 });
});

test('a header that only contains a known word is a guess, and no header means every column is picked by hand', () => {
  const guess = matchColumns(['Buyer Mobile 1', 'Customer Name'], 'buyers');
  assert.equal(guess.mapping.phone, 0); assert.equal(guess.mapping.name, 1); assert.equal(guess.sure, false);
  const none = matchColumns(['Ali Traders', '0300 1234567', 'Lahore'], 'buyers');
  assert.equal(none.hasHeader, false); assert.equal(none.sure, false);
  assert.ok(Object.values(none.mapping).every(column => column === -1));
  // A list without a name column cannot be sure.
  assert.equal(matchColumns(['Phone', 'City'], 'buyers').sure, false);
  // One column feeds one field only.
  const two = matchColumns(['Phone', 'Mobile'], 'buyers');
  assert.equal(two.mapping.phone, 0);
});

test('phone numbers written the Pakistani ways become +92…', () => {
  for (const [written, saved] of [['0300-1234567', '+923001234567'], ['0300 1234567', '+923001234567'], ['3001234567', '+923001234567'], ['923001234567', '+923001234567'],
    ['0092 300 1234567', '+923001234567'], ['+92 (300) 123-4567', '+923001234567'], ['042-35761234', '+924235761234'], ['+44 20 7946 0958', '+442079460958']] as const)
    assert.equal(normalisePhone(written).phone, saved, written);
  assert.deepEqual(normalisePhone('0300-1234567, 0321-7654321'), { phone: '+923001234567', more: true });
  assert.equal(normalisePhone('').phone, '');
  assert.equal(normalisePhone('9.23E+11').phone, '9.23E+11', 'a number Excel turned into a formula-looking exponent is left for the preview to refuse');
  assert.equal(normalisePhone('=+923001234567').phone, '+923001234567');
});

test('websites and SKUs', () => {
  assert.equal(normaliseWebsite('www.noor.pk'), 'https://www.noor.pk/');
  assert.equal(normaliseWebsite('javascript:alert(1)'), null);
  assert.equal(normaliseWebsite('not a site'), null);
  assert.equal(skuFromName('Cotton combed 30/1'), 'COTTON-COMBED-30-1');
  assert.equal(skuFromName('سوتی دھاگہ'), '');
});

const categories: Category[] = [{ id: 'cotton', name: 'Pure Cotton', urdu_name: 'خالص کپاس' }, { id: 'blended', name: 'Blended (PC/CVC/PV)', urdu_name: 'ملاوٹ شدہ دھاگا (PC/CVC/PV)' }];
test('categories by id, name, Urdu name or a word of the name', () => {
  assert.deepEqual(categoriesIn('Cotton; blended', categories), { ids: ['cotton', 'blended'], unknown: [] });
  assert.deepEqual(categoriesIn('خالص کپاس', categories).ids, ['cotton']);
  assert.deepEqual(categoriesIn('Gold', categories), { ids: [], unknown: ['gold'] });
});

test('the preview sorts rows into added, already there or repeated, and problems in plain words', () => {
  const { rows, numbers } = readTable('Name,Phone,Email\nAli Traders,0300-1234567,ALI@traders.pk\nNoor Fabrics,,\n ali traders ,0321 7654321,\nX,,\nBad Phone,12ab,\nBad Mail,,mail@\n=Formula Mills,,\n\nnoor fabrics ,,\n');
  const match = matchColumns(rows[0], 'buyers');
  const preview = buildPreview('buyers', rows, match.mapping, match.hasHeader, { names: ['NOOR FABRICS'] }, numbers);
  const by = (line: number) => preview.find(row => row.line === line)!;
  assert.equal(by(2).status, 'add'); assert.deepEqual(by(2).payload, { name: 'Ali Traders', contactName: '', email: 'ali@traders.pk', phone: '+923001234567', city: '', notes: '' });
  assert.equal(by(3).status, 'skip'); assert.equal(by(3).reasons[0][0], 'Already in TexPilot.');
  assert.equal(by(4).status, 'skip'); assert.equal(by(4).reasons[0][0], 'Same name as row 2 of this list.');
  assert.equal(by(5).status, 'problem'); assert.match(by(5).reasons[0][0], /at least 2 characters/);
  assert.equal(by(6).status, 'problem'); assert.match(by(6).reasons[0][0], /phone number "12ab" cannot be read/);
  assert.equal(by(7).status, 'problem'); assert.match(by(7).reasons[0][0], /email "mail@" does not look right/);
  assert.equal(by(8).status, 'add'); assert.equal(by(8).name, 'Formula Mills'); assert.match(by(8).notes[0][0], /Formula signs/);
  assert.equal(by(10).status, 'skip');
  for (const row of preview) for (const reason of [...row.reasons, ...row.notes]) assert.match(reason[1], /[\u0600-\u06ff]/, 'every reason has Urdu');
  assert.equal(preview.filter(row => row.payload).length, 2);
});

test('suppliers need a category: from their own column, or the one chosen for rows without one', () => {
  const rows = [['Supplier', 'Category', 'Website'], ['Noor Spinning', 'Cotton', 'noor.pk'], ['Ahmed Mills', '', ''], ['Gold Mills', 'Gold', '']];
  const match = matchColumns(rows[0], 'suppliers');
  const without = buildPreview('suppliers', rows, match.mapping, true, { names: [], categories, defaultCategory: '' });
  assert.deepEqual(without.map(row => row.status), ['add', 'problem', 'problem']);
  assert.deepEqual(without[0].payload?.categories, ['cotton']); assert.equal(without[0].payload?.website, 'https://noor.pk/');
  const withDefault = buildPreview('suppliers', rows, match.mapping, true, { names: [], categories, defaultCategory: 'blended' });
  assert.deepEqual(withDefault[1].payload?.categories, ['blended']);
  assert.equal(withDefault[2].status, 'problem', 'an unknown category is never replaced by the default');
});

test('materials: SKU made from the name when the list has none, never one already used', () => {
  const rows = [['Material', 'Code', 'Barcode'], ['Cotton 30/1', '', ''], ['Cotton 30/1 ', '', ''], ['Poly 40', 'P-40', '111'], ['Viscose', 'USED', ''], ['Dyed', '', '222'], ['سوتی دھاگہ', '', '']];
  const match = matchColumns(rows[0], 'materials');
  const preview = buildPreview('materials', rows, match.mapping, true, { names: [], skus: ['COTTON-30-1', 'USED'], barcodes: ['222'] });
  assert.equal(preview[0].payload?.sku, 'COTTON-30-1-2'); assert.match(preview[0].notes[0][0], /made one from the name/);
  assert.equal(preview[1].status, 'skip');
  assert.deepEqual(preview[2].payload, { name: 'Poly 40', sku: 'P-40', barcode: '111' });
  assert.equal(preview[3].status, 'problem'); assert.match(preview[3].reasons[0][0], /SKU USED is already used/);
  assert.equal(preview[4].status, 'problem'); assert.match(preview[4].reasons[0][0], /barcode 222/);
  assert.equal(preview[5].payload?.sku, 'MAT-7');
});

test('the same row with the same values keeps one payload key; any change makes a new one', () => {
  const a = payloadKey('buyers', { name: 'Ali', city: 'Lahore' }), b = payloadKey('buyers', { city: 'Lahore', name: 'Ali' });
  assert.equal(a, b);
  assert.notEqual(a, payloadKey('buyers', { name: 'Ali', city: 'Karachi' }));
  assert.notEqual(a, payloadKey('suppliers', { name: 'Ali', city: 'Lahore' }));
});

test('text the app writes for a spreadsheet never starts with a formula sign', () => {
  assert.equal(sheetText([['Row', 'Name'], ['2', '=cmd'], ['3', '@x\tA']]), "Row\tName\r\n2\t'=cmd\r\n3\t'@x A\r\n");
});

test('phone extensions, a (0) after the country code and numbers that lost their 0 are never saved wrong', () => {
  for (const [written, saved] of [['0300 1234567 ext 12', '+923001234567'], ['0300-1234567 x12', '+923001234567'], ['0300 1234567 Ext. 5', '+923001234567'], ['042-35761234 #204', '+924235761234'],
    ['+92 (0)300 1234567', '+923001234567'], ['0092 (0) 42 35761234', '+924235761234'], ['+44 (0)20 7946 0958', '+442079460958'],
    ['0300-1234567', '+923001234567'], ['03001234567', '+923001234567'], ['+92 300 1234567', '+923001234567'], ['923001234567', '+923001234567'], ['042-35761234', '+924235761234']] as const) {
    assert.equal(normalisePhone(written).phone, saved, written);
    assert.equal(normalisePhone(written).problem, undefined, written);
  }
  // A landline (or anything else) whose 0 Excel dropped could be any number: a problem in plain words, not a guess.
  for (const written of ['4235761234', '2134567890', '512345678', '12345678']) {
    const read = normalisePhone(written);
    assert.ok(read.problem, written); assert.match(read.problem![0], /0 or a country code/); assert.match(read.problem![1], /[\u0600-\u06ff]/);
  }
  const { rows } = readTable('Name,Phone\nAli Traders,4235761234\nNoor,0300 1234567 ext 12\n');
  const preview = buildPreview('buyers', rows, matchColumns(rows[0], 'buyers').mapping, true, { names: [] });
  assert.equal(preview[0].status, 'problem'); assert.equal(preview[0].payload, null); assert.match(preview[0].reasons[0][0], /4235761234/);
  assert.equal(preview[1].status, 'add'); assert.equal(preview[1].payload?.phone, '+923001234567');
});

test('UTF-16 files with a byte order mark are read; other files that are not UTF-8 are marked so Add is blocked', () => {
  const urdu = 'نام,شہر\r\nعلی ٹریڈرز,فیصل آباد\r\n';
  const le = Uint8Array.from([0xff, 0xfe, ...Array.from(urdu).flatMap(c => { const n = c.charCodeAt(0); return [n & 0xff, n >> 8]; })]);
  const be = Uint8Array.from([0xfe, 0xff, ...Array.from(urdu).flatMap(c => { const n = c.charCodeAt(0); return [n >> 8, n & 0xff]; })]);
  for (const bytes of [le, be]) {
    const decoded = decodeFile(bytes);
    assert.equal(decoded.utf8, true); assert.equal(decoded.text, urdu);
    assert.deepEqual(readTable(decoded.text).rows[1], ['علی ٹریڈرز', 'فیصل آباد']);
  }
  // 'علی' saved by Excel in the Urdu Windows code page (1256) is not UTF-8.
  assert.equal(decodeFile(Uint8Array.from([0xda, 0xe1, 0xed, 0x2c, 0x41])).utf8, false);
});

test('names Excel turned into question marks are a problem, not a buyer called "??? ????"', () => {
  const { rows } = readTable('Name,City\n??? ????,Lahore\n?? ?????,Multan\nWhat? Traders,Karachi\n');
  const preview = buildPreview('buyers', rows, matchColumns(rows[0], 'buyers').mapping, true, { names: [] });
  assert.deepEqual(preview.map(row => row.status), ['problem', 'problem', 'add']);
  assert.match(preview[0].reasons[0][0], /Excel replaced the Urdu letters/); assert.match(preview[0].reasons[0][1], /[\u0600-\u06ff]/);
  assert.equal(preview[1].reasons.length, 1, 'never called the same name as another garbled row');
});

test('names match across Arabic and Urdu letters, Unicode forms, spacing and case, here and on the server', () => {
  const { rows } = readTable('Name\nعلي ٹریڈرز\nكاشف  ملز\nＮoor Exports\nعلی ٹریڈرز\n');
  const preview = buildPreview('buyers', rows, matchColumns(rows[0], 'buyers').mapping, true, { names: ['علی ٹریڈرز', 'کاشف ملز', 'noor exports'] });
  assert.deepEqual(preview.map(row => row.status), ['skip', 'skip', 'skip', 'skip']);
  assert.equal(preview[0].reasons[0][0], 'Already in TexPilot.');
  const { rows: two } = readTable('Name\nعلی ٹریڈرز\nعلي ٹريڈرز\n');
  const repeated = buildPreview('buyers', two, matchColumns(two[0], 'buyers').mapping, true, { names: [] });
  assert.deepEqual(repeated.map(row => row.status), ['add', 'skip']);
  assert.equal(repeated[0].payload?.name, 'علی ٹریڈرز', 'kept as typed');
  for (const name of ['علي ٹریڈرز', 'كاشف  ملز', 'Ｎoor Exports', 'عَلی', ' Ali\u202e Traders ', 'شاہ ه'])
    assert.equal(serverNameKey(name), nameKey(name), name);
});
