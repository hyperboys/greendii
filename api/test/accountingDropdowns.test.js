const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const calls = [];
const fixtures = new Map();
function model(name) {
  return {
    findMany: async args => {
      calls.push({ model: name, args });
      const orders = Array.isArray(args?.orderBy) ? args.orderBy : [args?.orderBy || {}];
      const rows = [...(fixtures.get(name) || [])].sort((a, b) => {
        for (const order of orders) {
          for (const [field, direction] of Object.entries(order)) {
            if (a[field] !== b[field]) return (a[field] > b[field] ? 1 : -1) * (direction === 'desc' ? -1 : 1);
          }
        }
        return 0;
      });
      return rows.slice(args?.skip || 0, args?.take === undefined ? undefined : (args.skip || 0) + args.take);
    },
  };
}
const prisma = Object.fromEntries([
  'accountCustomer', 'supplier', 'accountProduct', 'warehouse', 'accountUnit', 'accountSale',
  'accountingRole', 'chartOfAccount', 'invoice', 'billingNote', 'billingNoteInvoice',
  'provisionalDeliveryOrder', 'workOrder', 'purchaseRequest', 'purchaseOrder',
  'contractorPaymentRequest', 'paymentVoucher', 'chequePayment', 'stockIssue',
].map(name => [name, model(name)]));
prisma.user = { ...model('user'), findUnique: async () => ({ id: 'admin', role: 'admin', active: true }) };
prisma.settings = { findUnique: async () => null };
prisma.accountingGlConfiguration = { findUnique: async () => null };
prisma.stockOpeningControl = { findUnique: async () => null };
prisma.supplierBill = { findUnique: async () => ({ supplierId: 'supplier' }) };
require.cache[require.resolve('../src/lib/prisma')] = { exports: prisma, loaded: true };

test('Accounting dropdowns order master data by creation and documents by number before result limits', async t => {
  const previousSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'isolated-dropdown-order-test';
  t.after(() => {
    if (previousSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = previousSecret;
  });
  const app = express();
  for (const route of [
    'accounting-access', 'account-sales', 'accounting-gl', 'delivery-orders', 'invoices',
    'billing-notes', 'receipt-vouchers', 'credit-notes', 'ap', 'contractor-payments',
    'payment-vouchers', 'cheque-payments', 'goods-receipts', 'stock-issues',
    'stock-returns', 'stock-opening-balances', 'supplier-bills', 'inventory',
  ]) app.use(`/${route}`, require(`../src/routes/${route}`));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ message: error.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: `Bearer ${jwt.sign({ sub: 'admin' }, process.env.JWT_SECRET)}` };
  async function request(path) {
    calls.length = 0;
    const response = await fetch(`${base}${path}`, { headers });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    return body;
  }
  const cases = [
    ...Object.entries({ customers: 'accountCustomer', suppliers: 'supplier', products: 'accountProduct',
      warehouses: 'warehouse', units: 'accountUnit' })
      .map(([kind, name]) => [`/accounting-access/lookups/${kind}`, name, 'createdAt']),
    ['/accounting-access/roles', 'accountingRole', 'createdAt'],
    ['/accounting-access/users', 'user', 'createdAt'],
    ['/account-sales?sort=newest', 'accountSale', 'createdAt'],
    ['/accounting-gl', 'chartOfAccount', 'createdAt'],
    ...['/inventory/stock-card/lookups', '/goods-receipts/lookups', '/stock-issues/lookups', '/stock-opening-balances/lookups']
      .flatMap(path => ['accountProduct', 'warehouse'].map(name => [path, name, 'createdAt'])),
    ['/delivery-orders/work-orders', 'workOrder', 'woNo', 50],
    ['/invoices/sources', 'provisionalDeliveryOrder', 'soNo', 50],
    ['/invoices/reusable-numbers?month=2026-12', 'invoice', 'ivNo'],
    ['/billing-notes/sources?customerId=customer', 'invoice', 'ivNo', 50],
    ['/receipt-vouchers/sources?customerId=customer', 'invoice', 'ivNo', 50],
    ['/receipt-vouchers/sources?customerId=customer', 'billingNote', 'biNo', 50],
    ['/credit-notes/sources', 'invoice', 'ivNo', 50],
    ['/ap/purchase-requests', 'purchaseRequest', 'prNo', 100],
    ['/contractor-payments/sources', 'purchaseOrder', 'poNo', 50],
    ['/payment-vouchers/sources', 'contractorPaymentRequest', 'psNo', 50],
    ['/cheque-payments/sources', 'paymentVoucher', 'pvNo', 50],
    ['/goods-receipts/sources', 'purchaseOrder', 'poNo', 50],
    ['/stock-issues/work-orders', 'workOrder', 'woNo', 50],
    ['/stock-returns/sources', 'stockIssue', 'issueNo', 50],
    ['/supplier-bills/bill/payment-vouchers', 'paymentVoucher', 'pvNo', 200],
  ];
  for (const [path, name, field, take] of cases) {
    await t.test(`${path} / ${name}`, async () => {
      await request(path);
      const query = calls.find(call => call.model === name)?.args;
      assert.ok(query, `Expected ${name} lookup`);
      assert.deepEqual(query.orderBy[0], { [field]: 'desc' });
      assert.deepEqual(query.orderBy.at(-1), { id: 'desc' });
      assert.equal(query.take, take);
    });
  }
  await t.test('Customer choices use creation rather than name, code or last edit; branch/address order is untouched', async () => {
    const branches = [{ id: 'first', addresses: [{ id: 'address-first' }, { id: 'address-last' }] }, { id: 'last', addresses: [] }];
    fixtures.set('accountCustomer', [
      { id: 'old', code: 'Z', name: 'Z', createdAt: '2026-01-01', updatedAt: '2026-12-03', branches },
      { id: 'new-a', code: 'A', name: 'A', createdAt: '2026-12-01', updatedAt: '2026-12-01', branches },
      { id: 'new-b', code: 'B', name: 'B', createdAt: '2026-12-01', updatedAt: '2026-12-01', branches },
    ]);
    const rows = await request('/accounting-access/lookups/customers');
    assert.deepEqual(rows.map(row => row.id), ['new-b', 'new-a', 'old']);
    assert.deepEqual(rows[0].branches, branches);
    const include = calls.find(call => call.model === 'accountCustomer').args.include.branches;
    assert.deepEqual(include.orderBy, { position: 'asc' });
    assert.deepEqual(include.include.addresses.orderBy, { position: 'asc' });
    const customerInclude = calls.find(call => call.model === 'accountCustomer').args.include;
    assert.deepEqual(customerInclude.responsibleSale.select, { id: true, code: true, name: true, active: true });
    assert.deepEqual(customerInclude.secondarySales.orderBy, { position: 'asc' });
    assert.deepEqual(customerInclude.secondarySales.select.sale.select, customerInclude.responsibleSale.select);
    fixtures.clear();
  });
  await t.test('Document choices return the highest 50 numbers even with backdated documents', async () => {
    fixtures.set('provisionalDeliveryOrder', Array.from({ length: 60 }, (_, index) => ({
      id: `so-${index}`, soNo: `SO6912${String(index + 1).padStart(4, '0')}`,
      docDate: `2026-12-${String(28 - Math.floor(index / 3)).padStart(2, '0')}`,
    })));
    const rows = await request('/invoices/sources');
    assert.equal(rows.length, 50);
    assert.equal(rows[0].soNo, 'SO69120060');
    assert.equal(rows.at(-1).soNo, 'SO69120011');
    fixtures.clear();
  });
  await t.test('Master registers retain their original code order unless newest is requested', async () => {
    await request('/account-sales');
    assert.deepEqual(calls.find(call => call.model === 'accountSale').args.orderBy, [{ code: 'asc' }, { id: 'asc' }]);
  });
});
