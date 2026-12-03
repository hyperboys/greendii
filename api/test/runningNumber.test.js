const test = require('node:test');
const assert = require('node:assert/strict');
const {
  getYYMM, getBEYYMM, DOC_PATTERNS, generateNextRunningNumber, previewNextRunningNumber,
} = require('../src/lib/runningNumber');

function sequenceClient() {
  const sequences = new Map();
  const keyOf = where => JSON.stringify(where.docType_periodKey_prefix);
  return { sequences, documentSequence: {
    findUnique: async ({ where }) => sequences.has(keyOf(where)) ? { lastSeq: sequences.get(keyOf(where)) } : null,
    upsert: async ({ where, create }) => {
      if (!sequences.has(keyOf(where))) sequences.set(keyOf(where), create.lastSeq);
    },
    update: async ({ where }) => {
      const key = keyOf(where), lastSeq = sequences.get(key) + 1;
      sequences.set(key, lastSeq);
      return { lastSeq };
    },
  } };
}

test('Running Number - Pattern Metadata & Date Formatting', () => {
  const date = new Date('2026-09-13T10:00:00Z');
  const yymm = getYYMM(date);
  assert.equal(yymm, '2609');

  assert.equal(DOC_PATTERNS.so.prefix, 'SO');
  assert.equal(DOC_PATTERNS.so.padLen, 5);
  assert.equal(DOC_PATTERNS.iv.prefix, 'IV');
  assert.equal(DOC_PATTERNS.iv.padLen, 4);
  assert.equal(getBEYYMM(new Date('2026-12-01T00:00:00Z')), '6912');
  assert.equal(DOC_PATTERNS.bi.prefix, 'BI');
  assert.equal(DOC_PATTERNS.cn.prefix, 'CN');
  assert.equal(DOC_PATTERNS.rv.prefix, 'RV');
  assert.equal(DOC_PATTERNS.po.prefix, 'PO');
  assert.equal(DOC_PATTERNS.ps.prefix, 'PS');
  assert.equal(DOC_PATTERNS.gr.prefix, 'GR');
  assert.equal(DOC_PATTERNS.pv.prefix, 'PV');
  assert.equal(DOC_PATTERNS.pv.padLen, 4);
  assert.equal(DOC_PATTERNS.cq.prefix, 'CQ');
  assert.equal(DOC_PATTERNS.cr.prefix, 'CR');
  assert.equal(DOC_PATTERNS.cr.padLen, 5);
});

test('All Accounting document types preview and issue Buddhist-year numbers with their existing formats', async () => {
  const tx = sequenceClient();
  const options = { date: new Date('2026-12-01T00:00:00Z'), round: 3 };
  const cases = [
    [['provisional_delivery_order', 'so'], 'SO6912-00001', 'SO6912-00002'],
    [['invoice', 'iv'], 'IV69120001', 'IV69120002'],
    [['billing_note', 'bi'], 'BI6912-00001', 'BI6912-00002'],
    [['credit_note', 'cn'], 'CN6912-00001', 'CN6912-00002'],
    [['receipt_voucher', 'rv'], 'RV6912-00001', 'RV6912-00002'],
    [['purchase_order', 'po'], 'PO6912001', 'PO6912002'],
    [['contractor_payment_request', 'ps'], 'PS6912001-R3', 'PS6912002-R3'],
    [['goods_receipt', 'gr'], 'GR69120001', 'GR69120002'],
    [['payment_voucher', 'pv'], 'PV69120001', 'PV69120002'],
    [['cheque_payment', 'cq'], 'CQ69120001', 'CQ69120002'],
    [['stock_issue', 'is'], 'IS69120001', 'IS69120002'],
    [['stock_return', 'sr'], 'SR69120001', 'SR69120002'],
    [['stock_opening_balance', 'ob'], 'OB69120001', 'OB69120002'],
    [['stock_transfer', 'tr'], 'TR69120001', 'TR69120002'],
    [['supplier_bill', 'sb'], 'SB69120001', 'SB69120002'],
  ];
  for (const [types, first, second] of cases) {
    for (const type of types) {
      assert.equal(await previewNextRunningNumber(type, options, tx), first, type);
      assert.equal(await previewNextRunningNumber(type, options, tx), first, type);
      assert.equal(await generateNextRunningNumber(type, options, tx), first, type);
      assert.equal(await previewNextRunningNumber(type, options, tx), second, type);
      assert.equal(await generateNextRunningNumber(type, options, tx), second, type);
    }
  }
});

for (const [type, prefix] of [['pv', 'PV'], ['cq', 'CQ']]) test(`${prefix} Buddhist-year sequence restarts monthly without changing legacy counters`, async () => {
  const tx = sequenceClient();
  const legacyKey = JSON.stringify({ docType: type, periodKey: '2610', prefix: `${prefix}2610` });
  tx.sequences.set(legacyKey, 42);
  assert.equal(await generateNextRunningNumber(type, { date: new Date('2026-10-26') }, tx), `${prefix}69100001`);
  assert.equal(await generateNextRunningNumber(type, { date: new Date('2026-10-27') }, tx), `${prefix}69100002`);
  assert.equal(await generateNextRunningNumber(type, { date: new Date('2026-11-01') }, tx), `${prefix}69110001`);
  assert.equal(await generateNextRunningNumber(type, { date: new Date('2026-10-28') }, tx), `${prefix}69100003`);
  assert.equal(tx.sequences.get(legacyKey), 42);
});

test('Accounting numbering rolls over the Buddhist year at Bangkok midnight and retains existing IV counters', async () => {
  const tx = sequenceClient();
  tx.sequences.set(JSON.stringify({ docType: 'iv', periodKey: '6912', prefix: 'IV6912' }), 12);
  assert.equal(await generateNextRunningNumber('iv', { date: new Date('2026-12-31T16:59:59Z') }, tx), 'IV69120013');
  assert.equal(await previewNextRunningNumber('iv', { date: new Date('2026-12-31T17:00:00Z') }, tx), 'IV70010001');
  assert.equal(await generateNextRunningNumber('iv', { date: new Date('2026-12-31T17:00:00Z') }, tx), 'IV70010001');
});

test('Sales commission numbering retains Gregorian years for every supported name', async () => {
  const tx = sequenceClient();
  for (const type of ['commission_request', 'commission', 'cr']) {
    assert.equal(await generateNextRunningNumber(type, { date: new Date('2026-12-01') }, tx), 'CR261200001');
  }
});
