const express = require('express');
const jwt = require('jsonwebtoken');

function createContractorPaymentApp({ psStages = [['project_mgr']] } = {}) {
  const supplier = { id: 'supplier', name: 'Test contractor', code: 'SUP001', taxId: '1234567890123', active: true };
  const po = { id: 'po', poNo: 'PO2610001', poDate: new Date('2026-10-01'), subTotal: 10000, discount: 0,
    vat: 700, netAmount: 10700, vatConfig: 'VAT7%', status: 'draft', supplierId: supplier.id, supplier,
    pr: null, purchaseRequestReferences: [],
    supplierBranch: 'Head office', address: 'Saved address', contactPerson: 'Contact', supplierSnapshot: { name: supplier.name, code: supplier.code } };
  let state = { purchaseOrder: [po], goodsReceipt: [], accountProduct: [], warehouse: [], stockBalance: [], stockMovement: [],
    stockIssue: [], stockReturn: [], stockOpeningBalance: [], stockOpeningControl: [], stockTransfer: [], stockValuation: [], stockCostInitialization: [], workOrder: [],
    contractorPaymentRequest: [], paymentVoucher: [], chequePayment: [], attachment: [], auditLog: [], accountingNotification: [],
    accountingApprovalConfig: psStages ? [{ docType: 'sale-ps', enabled: true, steps: psStages, revision: 1 }] : [],
    accountingApprovalSignature: [], sequence: 0 };
  let failAudit = false, failNotification = false, queue = Promise.resolve();
  const locks = [], storageOperations = [];
  const permissions = {
    maker: ['ap.view', 'ap.create', 'ap.update', 'ap.cancel', 'ap.approve', 'ap.pay', 'inventory.view', 'inventory.create', 'inventory.update', 'inventory.approve', 'inventory.cancel'],
    approver: ['ap.view', 'ap.approve', 'inventory.view', 'inventory.approve'], viewer: ['ap.view', 'inventory.view'], editor: ['ap.view', 'ap.update', 'inventory.view', 'inventory.update'],
    payer: ['ap.view', 'ap.pay'], canceller: ['ap.view', 'ap.cancel', 'inventory.view', 'inventory.cancel'],
  };
  const matches = (row, where = {}) => Object.entries(where).every(([key, value]) => {
    if (key === 'OR') return value.some(condition => matches(row, condition));
    if (key === 'warehouseId_productId') return matches(row, value);
    if (key === 'goodsReceipts') return !state.goodsReceipt.some(doc => doc.poId === row.id && matches(doc, value.none));
    if (value && typeof value === 'object') {
      if ('is' in value) return row[key] != null && matches(row[key], value.is);
      if ('hasSome' in value) return value.hasSome.some(item => row[key]?.includes(item));
      if ('not' in value) return (row[key] ?? null) !== value.not;
      if ('in' in value) return value.in.includes(row[key]);
      if ('notIn' in value) return !value.notIn.includes(row[key]);
      if (['gt', 'gte', 'lt', 'lte'].some(operator => operator in value)) {
        const actual = row[key] instanceof Date ? row[key].getTime() : Number(row[key]);
        return (!('gt' in value) || actual > new Date(value.gt).getTime()) &&
          (!('gte' in value) || actual >= new Date(value.gte).getTime()) &&
          (!('lt' in value) || actual < new Date(value.lt).getTime()) &&
          (!('lte' in value) || actual <= new Date(value.lte).getTime());
      }
      if ('contains' in value) return String(row[key] || '').toLowerCase().includes(value.contains.toLowerCase());
      if ('equals' in value) return String(row[key] || '').toLowerCase() === value.equals.toLowerCase();
      if ('path' in value) return String(row[key]?.[value.path[0]] || '').includes(value.string_contains);
      return matches(row[key] || {}, value);
    }
    return (row[key] ?? null) === value;
  });
  const hydrate = value => {
    if (!value) return null;
    const row = structuredClone(value);
    if (row.items?.create) row.items = row.items.create.map((item, i) => ({ ...item, id: `${row.id}-item-${i}` }));
    if (row.productId && !row.product) row.product = structuredClone(state.accountProduct.find(item => item.id === row.productId) || null);
    if (row.warehouseId && !row.warehouse) row.warehouse = structuredClone(state.warehouse.find(item => item.id === row.warehouseId) || null);
    if (row.pvNo && !row.cqNo) {
      row.attachments = structuredClone(state.attachment.filter(file => file.paymentVoucherId === row.id));
      row.chequePayments = structuredClone(state.chequePayment.filter(file => file.paymentVoucherId === row.id));
    }
    if (row.cqNo) row.attachments = structuredClone(state.attachment.filter(file => file.chequePaymentId === row.id));
    if (row.grNo) row.attachments = structuredClone(state.attachment.filter(file => file.goodsReceiptId === row.id));
    if (row.issueNo) row.attachments = structuredClone(state.attachment.filter(file => file.stockIssueId === row.id));
    if (row.returnNo) row.attachments = structuredClone(state.attachment.filter(file => file.stockReturnId === row.id));
    if (row.poNo && !row.psNo && !row.pvNo && !row.cqNo && !row.grNo) {
      row.attachments = structuredClone(state.attachment.filter(file => file.purchaseOrderId === row.id));
      row.supplier = row.supplier || structuredClone(supplier);
      if (row.purchaseRequestReferences?.create) row.purchaseRequestReferences = row.purchaseRequestReferences.create;
    }
    return row;
  };
  const saleRoles = { admin: 'admin', maker: 'sale_mgr', approver: 'project_mgr', final: 'director',
    viewer: 'sales', editor: 'procurement', payer: 'factory', canceller: 'admin_mgr', alternative: 'admin_mgr' };
  const users = [...Object.keys(permissions), 'admin', 'no-accounting', 'inactive-accounting', 'final', 'alternative'].map(id => ({
    id, username: id, fullName: id, role: saleRoles[id] || 'sales', active: id !== 'inactive-accounting',
    accountingAssignment: permissions[id] || id === 'inactive-accounting' || id === 'admin'
      ? { role: { permissions: permissions[id] || ['ap.view'] } } : null,
  }));
  const findUsers = ({ where, select }) => users.filter(row => matches(row, where))
    .map(row => Object.fromEntries(Object.keys(select).map(key => [key, row[key]])));
  const prisma = {
    $queryRaw: async (strings, ...values) => { locks.push({ sql: strings.join('?'), values }); return []; },
    settings: { findUnique: async () => ({ stepRoleConfig: { 1: 'sales', 2: 'sale_mgr', 3: 'admin_mgr', 4: 'project_mgr', 5: 'director', 6: 'procurement', 7: 'factory' },
      approvalFlowConfig: { pr: [3, 4, 5, 6] }, rolePermissionsConfig: { permissions: [
      { key: 'ps_create', roles: ['admin', 'sale_mgr'] }, { key: 'ps_update', roles: ['admin', 'sale_mgr', 'procurement'] },
    ] } }) },
    user: { findUnique: async ({ where }) => users.find(row => row.id === where.id) || null,
      findMany: async query => findUsers(query), findFirst: async query => findUsers(query)[0] || null },
    accountingUserRole: { findUnique: async ({ where }) => ({ role: { id: where.userId, name: where.userId, permissions: permissions[where.userId] || [] } }) },
    documentSequence: {
      upsert: async () => ({}),
      update: async () => ({ lastSeq: ++state.sequence }),
    },
    $transaction: operation => {
      if (Array.isArray(operation)) return Promise.all(operation);
      const run = queue.then(async () => {
        const before = structuredClone(state);
        try { return await operation(prisma); }
        catch (error) { state = before; throw error; }
      });
      queue = run.catch(() => {});
      return run;
    },
  };
  for (const model of ['purchaseOrder', 'goodsReceipt', 'accountProduct', 'warehouse', 'stockBalance', 'stockMovement', 'stockIssue', 'stockReturn',
    'stockOpeningBalance', 'stockOpeningControl', 'stockTransfer', 'stockValuation', 'stockCostInitialization', 'workOrder',
    'contractorPaymentRequest', 'paymentVoucher', 'chequePayment', 'attachment', 'auditLog',
    'accountingApprovalConfig', 'accountingApprovalSignature']) prisma[model] = {
    findMany: async ({ where, skip = 0, take, orderBy } = {}) => {
      const rows = state[model].filter(row => matches(row, where));
      if (orderBy) {
        const fields = Array.isArray(orderBy) ? orderBy : [orderBy];
        rows.sort((a, b) => {
          for (const clause of fields) {
            const [field, direction] = Object.entries(clause)[0];
            const left = a[field] instanceof Date ? a[field].getTime() : a[field];
            const right = b[field] instanceof Date ? b[field].getTime() : b[field];
            if (left !== right) return (left < right ? -1 : 1) * (direction === 'desc' ? -1 : 1);
          }
          return 0;
        });
      }
      return rows.slice(skip, take == null ? undefined : skip + take).map(hydrate);
    },
    groupBy: async ({ by, where, _sum }) => {
      const groups = new Map();
      for (const row of state[model].filter(item => matches(item, where))) {
        const key = by.map(field => row[field]).join('\u0000');
        let group = groups.get(key);
        if (!group) {
          group = Object.fromEntries(by.map(field => [field, row[field]]));
          group._sum = Object.fromEntries(Object.keys(_sum).map(field => [field, 0]));
          groups.set(key, group);
        }
        for (const field of Object.keys(_sum)) group._sum[field] += Number(row[field] || 0);
      }
      return [...groups.values()].map(group => ({ ...group,
        _sum: Object.fromEntries(Object.entries(group._sum).map(([field, value]) => [field, Number(value.toFixed(3))])) }));
    },
    count: async ({ where } = {}) => state[model].filter(row => matches(row, where)).length,
    findUnique: async ({ where }) => hydrate(state[model].find(row => matches(row, where))),
    findUniqueOrThrow: async ({ where }) => {
      const row = state[model].find(row => matches(row, where));
      if (!row) throw Object.assign(new Error('Not found'), { status: 404 });
      return hydrate(row);
    },
    findFirst: async ({ where }) => hydrate(state[model].find(row => matches(row, where))),
    create: async ({ data }) => {
      if (model === 'auditLog' && (failAudit === true || failAudit === data.entityType)) throw new Error('Audit unavailable');
      if (model === 'contractorPaymentRequest' && state[model].some(row => row.psNo === data.psNo || row.requestKey === data.requestKey ||
        (row.poId === data.poId && row.paymentRound === data.paymentRound))) throw Object.assign(new Error('Duplicate'), { code: 'P2002' });
      if (model === 'paymentVoucher' && state[model].some(row => row.pvNo === data.pvNo || row.requestKey === data.requestKey ||
        (row.lifecycleVersion === 1 && !['cancelled', 'rejected'].includes(row.status) && row.sourceDocId === data.sourceDocId))) {
        throw Object.assign(new Error('Duplicate PV'), { code: 'P2002' });
      }
      if (model === 'chequePayment' && state[model].some(row => row.cqNo === data.cqNo || row.requestKey === data.requestKey ||
        (row.bankAccount === data.bankAccount && row.chequeNo === data.chequeNo) ||
        (row.lifecycleVersion === 1 && row.status !== 'Cancelled' && row.paymentVoucherId === data.paymentVoucherId))) {
        throw Object.assign(new Error('Duplicate CQ'), { code: 'P2002' });
      }
      const now = new Date(Date.now() + ++state.sequence);
      const row = hydrate({ ...(model === 'paymentVoucher' ? { paidAt: null, reversedAt: null, taxpayerType: null, taxDescription: null } : {}),
        ...data, id: data.id || `${model}-${state.sequence}`,
        updatedAt: now, createdAt: now, uploadedAt: now });
      if (model === 'auditLog') row.performedBy = { fullName: data.performedById };
      state[model].push(row);
      return hydrate(row);
    },
    upsert: async ({ where, create, update }) => {
      const row = state[model].find(row => matches(row, where));
      return row ? prisma[model].update({ where, data: update }) : prisma[model].create({ data: create });
    },
    delete: async ({ where }) => {
      const row = state[model].find(row => matches(row, where));
      if (!row) throw Object.assign(new Error('Not found'), { code: 'P2025' });
      state[model] = state[model].filter(item => item !== row);
      return hydrate(row);
    },
    update: async ({ where, data }) => {
      const previous = state[model].find(row => matches(row, where));
      if (!previous) throw new Error('Not found');
      const row = hydrate({ ...previous, ...data,
        ...(data.revision?.increment ? { revision: previous.revision + data.revision.increment } : {}),
        updatedAt: new Date(Date.now() + ++state.sequence) });
      state[model][state[model].indexOf(previous)] = row;
      return hydrate(row);
    },
  };
  prisma.accountingNotification = {
    createMany: async ({ data, skipDuplicates = false }) => {
      if (failNotification) throw new Error('Notification unavailable');
      let count = 0;
      for (const entry of data) {
        const duplicate = state.accountingNotification.some(row => row.eventId === entry.eventId && row.userId === entry.userId);
        if (duplicate) {
          if (skipDuplicates) continue;
          throw Object.assign(new Error('Duplicate notification'), { code: 'P2002' });
        }
        state.accountingNotification.push({ ...structuredClone(entry), id: `notification-${++state.sequence}` });
        count += 1;
      }
      return { count };
    },
  };
  prisma.supplier = { findUnique: async () => supplier };
  prisma.purchaseOrderLine = { deleteMany: async () => ({ count: 0 }) };
  prisma.purchaseOrderPurchaseRequest = { deleteMany: async () => ({ count: 0 }) };
  require.cache[require.resolve('../../src/lib/prisma')] = { exports: prisma, loaded: true };
  for (const file of ['../../src/lib/accountingAccess', '../../src/middleware/auth', '../../src/middleware/accountingAccess',
    '../../src/lib/runningNumber', '../../src/lib/auditTrail', '../../src/lib/accountingMaster', '../../src/lib/paymentVoucher',
    '../../src/lib/chequePayment', '../../src/routes/cheque-payments', '../../src/lib/purchaseOrderApproval', '../../src/lib/goodsReceipt', '../../src/routes/goods-receipts',
    '../../src/lib/stockIssue', '../../src/routes/stock-issues', '../../src/lib/stockReturn', '../../src/routes/stock-returns',
    '../../src/lib/stockOpeningBalance', '../../src/routes/stock-opening-balances', '../../src/routes/stock-transfers', '../../src/routes/inventory-costs', '../../src/routes/inventory',
    '../../src/routes/ap', '../../src/routes/contractor-payments', '../../src/routes/payment-vouchers', '../../src/routes/upload']) {
    delete require.cache[require.resolve(file)];
  }
  const { authenticate } = require('../../src/middleware/auth');
  const { requireAccountingResource } = require('../../src/middleware/accountingAccess');
  const { getAccountingAccess } = require('../../src/lib/accountingAccess');
  const app = express();
  app.use(express.json());
  app.get('/api/accounting-access/me', authenticate, async (req, res, next) => {
    try { res.json(await getAccountingAccess(req.user)); } catch (error) { next(error); }
  });
  app.get('/api/settings', (_req, res) => res.json({ companyName: 'GreenDii Test Company', address: 'Company test address', taxId: '1234567890123' }));
  app.use('/api/ap', authenticate, requireAccountingResource('ap'), require('../../src/routes/ap'));
  app.use('/api/contractor-payments', require('../../src/routes/contractor-payments'));
  app.use('/api/inventory', authenticate, requireAccountingResource('inventory'), require('../../src/routes/inventory'));
  require.cache[require.resolve('../../src/lib/r2')] = { loaded: true, exports: {
    isR2Enabled: true,
    uploadToR2: async key => { storageOperations.push({ action: 'upload', key }); return `https://evidence.invalid/${key}`; },
    deleteFromR2: async key => { storageOperations.push({ action: 'delete', key }); },
  } };
  app.use('/api/upload', require('../../src/routes/upload'));
  app.use((error, _req, res, _next) => res.status(error.status || (error.code === 'P2002' ? 409 : 500)).json({ message: error.message }));
  return { app, prisma, locks, storageOperations, state: () => state, failAudit: value => { failAudit = value; },
    failNotification: value => { failNotification = value; },
    token: (id = 'maker') => jwt.sign({ sub: id }, process.env.JWT_SECRET) };
}
module.exports = { createContractorPaymentApp };
