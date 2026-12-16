const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateCommission,
  calculateRemaining,
  assertCommissionTransition,
  commissionWorkIsEligible,
  assertCommissionActionAuthorized,
  assertApprovalComment,
  reserveDeltaForSubmit,
  withWorkOrderAmounts,
  validateCommissionFlow,
} = require('../src/lib/commission');

test('Commission calculation uses Decimal and HALF_UP to 2 places', () => {
  const result = calculateCommission('1300000.00', '1102500.00', '0.33');
  assert.equal(result.commissionBase.toFixed(2), '197500.00');
  assert.equal(result.commissionAmount.toFixed(2), '65175.00');

  const rounding = calculateCommission('100.01', '50', '0.333333');
  assert.equal(rounding.commissionAmount.toFixed(2), '16.67');
});

test('Commission remaining amount deducts reservation approval and payment', () => {
  const remaining = calculateRemaining('65175.00', '10000.00', '20000.00', '30000.00');
  assert.equal(remaining.toFixed(2), '5175.00');
});

test('Commission state transitions reject direct skips', () => {
  assert.doesNotThrow(() => assertCommissionTransition('DRAFT', 'SUBMITTED'));
  assert.doesNotThrow(() => assertCommissionTransition('IN_REVIEW', 'APPROVED'));
  assert.throws(() => assertCommissionTransition('DRAFT', 'APPROVED'), /ไม่สามารถเปลี่ยนสถานะ/);
});

test('Commission eligible work validation covers required fields', () => {
  const valid = {
    active: true,
    status: 'approved',
    commissionEligible: false,
    salesId: 'sale-1',
    poAmount: '1300000',
    minAmount: '1102500',
    paymentReceived: false,
    paymentReceivedDate: new Date(),
    paymentReceivedAmount: null,
    paymentReference: null,
    commissionEntitlement: '65175',
    commissionReservedAmount: '0',
    commissionApprovedAmount: '0',
    commissionPaidAmount: '0',
  };
  assert.equal(commissionWorkIsEligible(valid), null);

  assert.match(
    commissionWorkIsEligible({ ...valid, paymentReceivedDate: null }),
    /ยังไม่มี Received Date/,
  );
});

test('Work commission amounts come from the newest attachment of each category', () => {
  const work = withWorkOrderAmounts({
    attachments: [
      { category: 'po', poAmount: '1300000' },
      { category: 'mom', poAmount: '1102500' },
      { category: 'po', poAmount: '999999' },
    ],
  });
  assert.equal(work.poAmount, '1300000');
  assert.equal(work.minAmount, '1102500');
  assert.equal(calculateCommission(work.poAmount, work.minAmount).commissionAmount.toFixed(2), '65175.00');
  const missing = withWorkOrderAmounts({ attachments: [{ category: 'po', poAmount: null }] });
  assert.equal(missing.poAmount, null);
  assert.equal(missing.minAmount, null);
});

test('Returned resubmission reserves only new or released Work details', () => {
  const existing = { commissionAmount: '65175.00', lineStatus: 'RESERVED' };
  const newDetail = { commissionAmount: '10000.00', lineStatus: 'DRAFT' };
  assert.equal(reserveDeltaForSubmit(existing, 'RETURNED').toFixed(2), '0.00');
  assert.equal(reserveDeltaForSubmit(newDetail, 'RETURNED').toFixed(2), '10000.00');
});

test('Approval authorization follows Marketing and MD steps and rejects wrong roles', () => {
  assert.doesNotThrow(() => assertCommissionActionAuthorized('sale_mgr', 1, 'approve'));
  assert.doesNotThrow(() => assertCommissionActionAuthorized('director', 2, 'approve'));
  assert.throws(() => assertCommissionActionAuthorized('sales', 1, 'approve'), /ไม่มีสิทธิ์/);
  assert.throws(() => assertCommissionActionAuthorized('sale_mgr', 2, 'approve'), /ไม่มีสิทธิ์/);
  assert.throws(() => assertCommissionActionAuthorized('director', 1, 'reject'), /ไม่มีสิทธิ์/);
  assert.throws(() => assertCommissionActionAuthorized('sale_mgr', 2, 'return'), /ไม่มีสิทธิ์/);
  assert.doesNotThrow(() => assertCommissionActionAuthorized('director', 2, 'reject'));
  assert.doesNotThrow(() => assertCommissionTransition('IN_REVIEW', 'CANCELLED'));
  assert.throws(() => assertCommissionTransition('APPROVED', 'CANCELLED'), /ไม่สามารถเปลี่ยนสถานะ/);
});

test('Commission flow validates stages, aliases, and role uniqueness', () => {
  const stages = validateCommissionFlow([['project_mgr', 'procurement'], ['sales2'], ['managing_director']]);
  assert.deepEqual(stages, [['project_mgr', 'procurement'], ['sales'], ['director']]);
  assert.doesNotThrow(() => assertCommissionActionAuthorized('sales2', 2, 'approve', stages));
  assert.throws(() => assertCommissionActionAuthorized('director', 1, 'approve', stages), /ไม่มีสิทธิ์/);
  assert.throws(() => assertCommissionActionAuthorized('admin', 4, 'approve', stages), /ลำดับ/);
  assert.throws(() => validateCommissionFlow([]), /อย่างน้อย/);
  assert.throws(() => validateCommissionFlow([['sales'], ['sales2']]), /ซ้ำ/);
  assert.throws(() => validateCommissionFlow([['sales', 'director', 'admin']]), /1–2/);
  assert.throws(() => validateCommissionFlow([['constructor']]), /ไม่ถูกต้อง/);
});

test('Return and Reject require comments', () => {
  assert.throws(() => assertApprovalComment('return', ''), /ส่งกลับ/);
  assert.throws(() => assertApprovalComment('reject', '   '), /ปฏิเสธ/);
  assert.doesNotThrow(() => assertApprovalComment('reject', 'ยอดเงินไม่ถูกต้อง'));
});

test('Concurrent duplicate payment and direct paid transition are rejected', () => {
  const workIds = [...new Set(['wo-1', 'wo-1', 'wo-2'])];
  assert.deepEqual(workIds, ['wo-1', 'wo-2']);
  assert.throws(() => assertCommissionTransition('PAID', 'PAID'), /ไม่สามารถเปลี่ยนสถานะ/);
  assert.throws(() => assertCommissionTransition('APPROVED', 'PAID'), /ไม่สามารถเปลี่ยนสถานะ/);
});

test('Existing pending approvals do not query Commission', async t => {
  const express = require('express');
  const mock = (path, exports) => {
    const resolved = require.resolve(path), previous = require.cache[resolved];
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
    t.after(() => { if (previous) require.cache[resolved] = previous; else delete require.cache[resolved]; });
  };
  const query = { findMany: async () => [{ id: 'existing' }] };
  mock('../src/lib/prisma', {
    commissionRequest: { findMany: async () => { throw new Error('Commission unavailable'); } },
    quotation: query, workOrder: query, purchaseRequest: query, handOverJob: query,
  });
  mock('../src/middleware/auth', { authenticate: (req, _res, next) => { req.user = { id: 'manager', role: 'sale_mgr' }; next(); } });
  mock('../src/lib/approvalFlow', { getStepRoleMapping: async () => ({ roleStep: { sale_mgr: 1 } }) });
  const routerPath = require.resolve('../src/routes/approvals');
  delete require.cache[routerPath];
  t.after(() => { delete require.cache[routerPath]; });
  const app = express();
  app.use('/approvals', require(routerPath));
  app.use((err, _req, res, _next) => res.status(500).json({ message: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const response = await fetch(`http://127.0.0.1:${server.address().port}/approvals/pending`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).workOrders[0].id, 'existing');
});

test('Commission ID card uploads require a commission request and JPG, PNG or PDF files', async t => {
  const express = require('express');
  const fs = require('node:fs');
  const path = require('node:path');
  const created = [];
  const commission = { id: 'request-1', status: 'DRAFT', saleUserId: 'sale-1', rowVersion: 1 };
  const removed = new Set();
  const prisma = {
    $transaction: async callback => callback(prisma),
    $queryRaw: async () => [],
    commissionRequest: {
      findUnique: async () => commission,
      update: async () => { commission.rowVersion++; return commission; },
    },
    commissionRequestDetail: { findUnique: async ({ where }) => ({ id: where.id, commissionRequestId: where.id === 'foreign' ? 'other-request' : commission.id }) },
    attachment: {
      create: async ({ data }) => { const row = { ...data, id: `att-${created.length}` }; created.push(row); return row; },
      findUniqueOrThrow: async ({ where }) => created.find(row => row.id === where.id),
      delete: async ({ where }) => { removed.add(where.id); },
      count: async ({ where }) => created.filter(row => row.filename === where.filename && !removed.has(row.id)).length,
    },
  };
  const mock = (modulePath, exports) => {
    const resolved = require.resolve(modulePath);
    const previous = require.cache[resolved];
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
    t.after(() => { if (previous) require.cache[resolved] = previous; else delete require.cache[resolved]; });
  };
  mock('../src/lib/prisma', prisma);
  mock('../src/lib/r2', { isR2Enabled: false });
  mock('../src/lib/auditTrail', { recordAuditLog: async () => {} });
  mock('../src/middleware/auth', { authenticate: (req, _res, next) => { req.user = { id: 'sale-1', role: 'sales' }; next(); } });
  const routerPath = require.resolve('../src/routes/upload');
  delete require.cache[routerPath];
  t.after(() => { delete require.cache[routerPath]; });
  const app = express();
  app.use('/upload', require(routerPath));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ message: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => {
    server.closeAllConnections(); server.close();
    for (const row of created) fs.rmSync(path.join(__dirname, '../uploads', row.filename), { force: true });
  });
  const send = (fields, name, type) => {
    const form = new FormData();
    form.append('files', new Blob(['data'], { type }), name);
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    return fetch(`http://127.0.0.1:${server.address().port}/upload`, { method: 'POST', body: form });
  };
  const category = 'commission-customer-id-card';
  assert.equal((await send({ category }, 'card.png', 'image/png')).status, 400);
  assert.equal((await send({ category, commissionRequestId: 'request-1' }, 'card.gif', 'image/gif')).status, 400);
  assert.equal(created.length, 0);
  const ok = await send({ category, commissionRequestId: 'request-1' }, 'card.png', 'image/png');
  assert.equal(ok.status, 201);
  assert.deepEqual([created[0].category, created[0].commissionRequestId], [category, 'request-1']);
  const invoice = { category: 'commission-invoice', commissionRequestId: 'request-1', commissionRequestDetailId: 'detail-1' };
  assert.equal((await send({ ...invoice, commissionRequestDetailId: 'foreign' }, 'iv.pdf', 'application/pdf')).status, 404);
  assert.equal((await send(invoice, 'iv.gif', 'image/gif')).status, 400);
  assert.equal((await send({ ...invoice, workOrderId: 'wo' }, 'iv.pdf', 'application/pdf')).status, 400);
  commission.saleUserId = 'other';
  assert.equal((await send(invoice, 'iv.pdf', 'application/pdf')).status, 403);
  commission.saleUserId = 'sale-1';
  commission.status = 'IN_REVIEW';
  assert.equal((await send(invoice, 'iv.pdf', 'application/pdf')).status, 400);
  commission.status = 'RETURNED';
  const uploaded = await send(invoice, 'iv.pdf', 'application/pdf');
  assert.equal(uploaded.status, 201);
  const [file] = await uploaded.json();
  assert.equal(file.commissionRequestDetailId, 'detail-1');
  assert.equal(file.commissionRequestId, commission.id);
  const remove = () => fetch(`http://127.0.0.1:${server.address().port}/upload/${file.id}`, { method: 'DELETE' });
  commission.status = 'IN_REVIEW';
  assert.equal((await remove()).status, 400);
  commission.status = 'DRAFT';
  assert.equal((await remove()).status, 200);
  assert.equal(removed.has(file.id), true);
});

test('Commission requests use WO owner and attachment amounts, and reject changed snapshots', async t => {
  const express = require('express');
  const work = {
    id: 'wo-1', woNo: 'WO-1', salesId: 'sale-1', active: true, status: 'approved',
    customerName: 'Customer', project: 'Project', commissionEligible: false,
    commissionRate: '0.33', commissionReservedAmount: '0', commissionApprovedAmount: '0',
    commissionPaidAmount: '0', paymentReceived: false, paymentReceivedDate: new Date(),
    paymentReceivedAmount: null, paymentReference: null,
    attachments: [
      { id: 'po', category: 'po', poAmount: '1300000' },
      { id: 'min', category: 'mom', poAmount: '1102500' },
    ],
  };
  let saved;
  const prisma = {
    $transaction: async fn => fn(prisma),
    $queryRaw: async () => [],
    commissionApprovalConfig: { findUnique: async () => ({ stages: [['sale_mgr', 'admin_mgr'], ['director']] }) },
    workOrder: {
      findMany: async ({ where }) => where.salesId === work.salesId ? [work] : [],
      findUnique: async () => work,
      update: async ({ data }) => Object.assign(work, data),
    },
    commissionRequest: {
      create: async ({ data }) => {
        saved = { ...data, id: 'request-1', rowVersion: 1, details: data.details.create };
        return saved;
      },
      findUnique: async () => saved,
      update: async ({ data }) => Object.assign(saved, data),
    },
    commissionRequestDetail: { findFirst: async () => null, update: async () => {} },
    approvalLog: { create: async () => {} },
  };
  const mock = (path, exports) => {
    const resolved = require.resolve(path);
    const previous = require.cache[resolved];
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
    t.after(() => { if (previous) require.cache[resolved] = previous; else delete require.cache[resolved]; });
  };
  mock('../src/lib/prisma', prisma);
  mock('../src/middleware/auth', { authenticate: (req, _res, next) => {
    req.user = { id: req.headers['x-user'], role: req.headers['x-role'] || 'sales' };
    next();
  } });
  mock('../src/lib/runningNumber', { generateNextRunningNumber: async () => 'CR-1' });
  mock('../src/lib/auditTrail', { recordAuditLog: async () => {} });
  const routerPath = require.resolve('../src/routes/commissions');
  delete require.cache[routerPath];
  t.after(() => { delete require.cache[routerPath]; });
  const app = express();
  app.use(express.json());
  app.use('/commissions', require(routerPath));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ message: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/commissions`;
  const call = (path, user, method = 'GET', body, role = 'sales') => fetch(`${base}${path}`, {
    method, headers: { 'Content-Type': 'application/json', 'x-user': user, 'x-role': role },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const eligible = await (await call('/eligible-works', 'sale-1')).json();
  assert.equal(eligible[0].poAmount, '1300000');
  assert.equal(eligible[0].minAmount, '1102500');
  assert.equal(eligible[0].remainingCommission, '65175');
  assert.deepEqual(await (await call('/eligible-works', 'sale-2', 'GET', undefined, 'admin')).json(), []);
  assert.equal((await call('', 'sale-2', 'POST', { workIds: ['wo-1'] }, 'admin')).status, 403);
  const created = await call('', 'sale-1', 'POST', { workIds: ['wo-1'] });
  assert.equal(created.status, 201);
  assert.equal(saved.details[0].poAmountSnapshot.toString(), '1300000');
  assert.equal(saved.details[0].minAmountSnapshot.toString(), '1102500');
  assert.equal(saved.details[0].commissionAmount.toString(), '65175');
  work.attachments[0].poAmount = '1400000';
  work.attachments[1].poAmount = '1202500';
  const submitted = await call('/request-1/submit', 'sale-1', 'POST', {});
  assert.equal(submitted.status, 400);
  assert.match((await submitted.json()).message, /ข้อมูล Work มีการเปลี่ยนแปลง/);
  work.attachments[0].poAmount = '1300000';
  work.attachments[1].poAmount = '1102500';
  const validSubmit = await call('/request-1/submit', 'sale-1', 'POST', {});
  assert.equal(validSubmit.status, 200);
  assert.equal((await validSubmit.json()).status, 'IN_REVIEW');
  assert.equal(work.commissionReservedAmount.toString(), '65175');
});

test('Concurrent commission transitions serialize and released work can be claimed again', async t => {
    const express = require('express');
    const { money } = require('../src/lib/commission');
    const state = {
      requests: [],
      details: [],
      payments: [],
      stages: [['sale_mgr', 'admin_mgr'], ['director']],
      roles: null,
      permissions: null,
      audits: [],
      work: {
        id: 'wo', woNo: 'WO', salesId: 'sale', active: true, status: 'approved',
        customerName: 'Customer', project: 'Project', commissionEligible: false,
        commissionRate: '0.33', commissionReservedAmount: money(0), commissionApprovedAmount: money(0),
        commissionPaidAmount: money(0), paymentReceived: false, paymentReceivedDate: new Date(),
        paymentReceivedAmount: null, paymentReference: null,
        attachments: [{ category: 'po', poAmount: '1300000' }, { category: 'mom', poAmount: '1102500' }],
      },
    };
    let sequence = 0;
    const locks = new Map();
    const acquire = async (tx, key) => {
      if (tx.held.has(key)) return;
      const previous = locks.get(key);
      let release;
      const current = new Promise(resolve => { release = resolve; });
      locks.set(key, current);
      if (previous) await previous;
      tx.held.set(key, () => { if (locks.get(key) === current) locks.delete(key); release(); });
    };
    const update = (target, data) => {
      for (const [key, value] of Object.entries(data)) {
        if (value && typeof value === 'object' && 'increment' in value) {
          target[key] = key === 'rowVersion' ? target[key] + value.increment : money(target[key]).plus(value.increment);
        } else if (value && typeof value === 'object' && 'decrement' in value) {
          target[key] = money(target[key]).minus(value.decrement);
        } else target[key] = value;
      }
      return target;
    };
    const hydrate = request => request && {
      ...request, details: state.details.filter(detail => detail.commissionRequestId === request.id).map(detail => ({ ...detail })),
    };
    const prisma = {
      $transaction: async fn => {
        const tx = Object.create(prisma);
        tx.held = new Map();
        tx.$queryRaw = async (parts, id) => {
          await acquire(tx, `${parts.join('?').includes('commission_requests') ? 'request' : 'work'}:${id}`);
          return [];
        };
        try { return await fn(tx); }
        finally { for (const release of [...tx.held.values()].reverse()) release(); }
      },
      workOrder: {
        findUnique: async () => ({ ...state.work }),
        findUniqueOrThrow: async () => ({ ...state.work }),
        findMany: async ({ where }) => {
          const excludedStatus = where.commissionRequestDetails.none.commissionRequest.is.status.not;
          const hasNonCancelledRequest = state.details.some(detail => {
            const request = state.requests.find(item => item.id === detail.commissionRequestId);
            return detail.workId === state.work.id && request && request.status !== excludedStatus;
          });
          return hasNonCancelledRequest ? [] : [{ ...state.work }];
        },
        update: async ({ data }) => ({ ...update(state.work, data) }),
      },
      commissionRequest: {
        create: async ({ data }) => {
          const { details, ...fields } = data;
          const request = { ...fields, id: `request-${++sequence}`, rowVersion: 1 };
          state.requests.push(request);
          for (const detail of details.create) state.details.push({ ...detail, id: `detail-${++sequence}`, commissionRequestId: request.id });
          return hydrate(request);
        },
        findUnique: async ({ where }) => hydrate(state.requests.find(request => request.id === where.id)),
        findMany: async ({ where }) => state.requests.filter(request =>
          (!where.status || request.status === where.status)
          && (!where.approvalRoles || request.approvalRoles?.includes(where.approvalRoles.has))
          && (!where.saleUserId || request.saleUserId !== where.saleUserId.not)
          && (!where.createdById || request.createdById !== where.createdById.not)
          && (!where.OR || !request.submittedById || request.submittedById !== where.OR[1].submittedById.not)
        ).map(hydrate),
        update: async ({ where, data }) => hydrate(update(state.requests.find(request => request.id === where.id), data)),
      },
      commissionApprovalConfig: {
        findUnique: async () => ({ stages: state.stages }),
        update: async ({ data }) => { state.stages = data.stages; return { stages: state.stages }; },
      },
      settings: {
        findUnique: async () => state.roles || state.permissions ? {
          rolePermissionsConfig: {
            ...(state.roles ? { roles: state.roles.map(key => ({ key })) } : {}),
            ...(state.permissions ? { permissions: state.permissions } : {}),
          },
        } : null,
      },
      commissionRequestDetail: {
        findFirst: async ({ where }) => state.details.find(detail => {
          if (detail.workId !== where.workId) return false;
          if (where.commissionRequestId && detail.commissionRequestId === where.commissionRequestId.not) return false;
          const request = state.requests.find(item => item.id === detail.commissionRequestId);
          return request && request.status !== where.commissionRequest.is.status.not;
        }) || null,
        findMany: async ({ where }) => state.details.filter(detail => detail.commissionRequestId === where.commissionRequestId
          && (!where.lineStatus || detail.lineStatus === where.lineStatus)).map(detail => ({ ...detail })),
        update: async ({ where, data }) => ({ ...update(state.details.find(detail => detail.id === where.id), data) }),
        updateMany: async ({ where, data }) => {
          for (const detail of state.details.filter(item => item.commissionRequestId === where.commissionRequestId
            && (!where.lineStatus || item.lineStatus === where.lineStatus))) update(detail, data);
        },
        deleteMany: async ({ where }) => {
          state.details = state.details.filter(detail => detail.commissionRequestId !== where.commissionRequestId
            || where.workId.notIn.includes(detail.workId));
        },
        create: async ({ data }) => {
          const detail = { ...data, id: `detail-${++sequence}` };
          state.details.push(detail);
          return detail;
        },
      },
      commissionPayment: {
        create: async ({ data }) => { state.payments.push({ ...data, id: `payment-${++sequence}` }); },
        findFirst: async () => state.payments[state.payments.length - 1],
      },
      approvalLog: { create: async () => {} },
    };
    const mock = (path, exports) => {
      const resolved = require.resolve(path), previous = require.cache[resolved];
      require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
      t.after(() => { if (previous) require.cache[resolved] = previous; else delete require.cache[resolved]; });
    };
    mock('../src/lib/prisma', prisma);
    mock('../src/middleware/auth', { authenticate: (req, _res, next) => {
      req.user = { id: req.headers['x-user'], role: req.headers['x-role'] };
      next();
    } });
    mock('../src/lib/runningNumber', { generateNextRunningNumber: async () => `CR-${sequence}` });
    mock('../src/lib/auditTrail', { recordAuditLog: async entry => { state.audits.push(entry); } });
    mock('../src/lib/accountingAccess', { getAccountingAccess: async () => ({}), hasAccountingPermission: () => false });
    const rolesPath = require.resolve('../src/lib/roles');
    const previousRoles = require.cache[rolesPath];
    delete require.cache[rolesPath];
    t.after(() => { if (previousRoles) require.cache[rolesPath] = previousRoles; else delete require.cache[rolesPath]; });
    const routerPath = require.resolve('../src/routes/commissions');
    delete require.cache[routerPath];
    t.after(() => { delete require.cache[routerPath]; });
    const app = express();
    app.use(express.json());
    app.use('/commissions', require(routerPath));
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ message: err.message }));
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
    const base = `http://127.0.0.1:${server.address().port}/commissions`;
    const call = (path, user, role, body = {}, method = 'POST') => fetch(`${base}${path}`, {
      method, headers: { 'Content-Type': 'application/json', 'x-user': user, 'x-role': role },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body) }),
    });
    state.permissions = [{ key: 'workorder_payment_received', roles: ['sales'] }];
    const paymentDateUpdate = await call('/workorders/wo/config', 'sale', 'sales', { paymentReceivedDate: '2025-02-03' }, 'PUT');
    assert.equal(paymentDateUpdate.status, 200);
    assert.equal(state.work.paymentReceivedDate.toISOString().slice(0, 10), '2025-02-03');
    assert.equal(state.work.commissionEligible, true);
    assert.equal(state.work.paymentReceived, true);
    assert.equal((await call('/workorders/wo/config', 'factory', 'factory', { paymentReceivedDate: '2025-02-04' }, 'PUT')).status, 403);
    assert.equal((await call('/workorders/wo/config', 'sale', 'sales', { commissionRate: '0.5' }, 'PUT')).status, 403);
    const clearPaymentDate = await call('/workorders/wo/config', 'sale', 'sales', { paymentReceivedDate: null }, 'PUT');
    assert.equal(clearPaymentDate.status, 200);
    assert.equal(state.work.paymentReceivedDate, null);
    assert.equal(state.work.commissionEligible, false);
    assert.equal(state.work.paymentReceived, false);
    state.work.paymentReceivedDate = new Date();
    const create = async () => {
      const response = await call('', 'sale', 'sales', { workIds: ['wo'] });
      assert.equal(response.status, 201);
      return (await response.json()).id;
    };
    assert.deepEqual((await (await call('/approval-config', 'sale', 'sales', {}, 'GET')).json()).stages,
      [['sale_mgr', 'admin_mgr'], ['director']]);
    const first = await create();
    await t.test('Customer Commission is manual, versioned and does not change Sale amounts', async () => {
      const request = state.requests.find(item => item.id === first);
      const detail = state.details.find(item => item.commissionRequestId === first);
      const before = { total: String(request.totalCommissionAmount), sale: String(detail.commissionAmount), reserved: String(state.work.commissionReservedAmount) };
      const url = `/${first}/details/${detail.id}`;
      const payload = amount => ({ customerCommissionAmount: amount, rowVersion: request.rowVersion });
      for (const amount of [-1, '', 'abc', '1.001', null, true]) {
        assert.equal((await call(url, 'sale', 'sales', payload(amount), 'PUT')).status, 400);
      }
      assert.equal((await call(url, 'other', 'sales', payload('10'), 'PUT')).status, 403);
      assert.equal((await call(url, 'sale', 'sales', { ...payload('10'), rowVersion: 0 }, 'PUT')).status, 409);
      assert.equal((await call(`/${first}/details/foreign-line`, 'sale', 'sales', payload('10'), 'PUT')).status, 404);
      const version = request.rowVersion;
      assert.equal((await call(url, 'sale', 'sales', payload('125.50'), 'PUT')).status, 200);
      assert.equal(String(detail.customerCommissionAmount), '125.5');
      assert.equal(request.rowVersion, version + 1);
      assert.deepEqual({ total: String(request.totalCommissionAmount), sale: String(detail.commissionAmount), reserved: String(state.work.commissionReservedAmount) }, before);
      assert.equal((await call(`/${first}`, 'sale', 'sales', { workIds: ['wo'], rowVersion: request.rowVersion }, 'PUT')).status, 200);
      assert.equal(String(detail.customerCommissionAmount), '125.5');
      request.status = 'IN_REVIEW';
      assert.equal((await call(url, 'sale', 'sales', payload('10'), 'PUT')).status, 400);
      request.status = 'RETURNED';
      assert.equal((await call(url, 'sale', 'sales', payload('0'), 'PUT')).status, 200);
      request.status = 'DRAFT';
    });
    await t.test('cover fields persist independently, validate text, and enforce edit permissions and versions', async () => {
      const cover = {
        saleIdCardText: 'SALE-ID / sample <sale>',
        customerIdCardText: 'CUSTOMER-ID & sample',
        coverRemark: 'First line\nSecond line',
        rowVersion: state.requests.find(item => item.id === first).rowVersion,
      };
      for (const field of ['saleIdCardText', 'customerIdCardText', 'coverRemark']) {
        for (const value of [123, {}, null]) {
          assert.equal((await call(`/${first}/cover`, 'sale', 'sales', { ...cover, [field]: value }, 'PUT')).status, 400);
        }
      }
      assert.equal((await call(`/${first}/cover`, 'sale', 'sales', { ...cover, rowVersion: undefined }, 'PUT')).status, 400);
      assert.equal((await call(`/${first}/cover`, 'other', 'sales', cover, 'PUT')).status, 403);
      assert.equal((await call(`/${first}/cover`, 'manager', 'sale_mgr', cover, 'PUT')).status, 403);
      assert.equal((await call(`/${first}/cover`, 'sale', 'sales', { ...cover, rowVersion: 0 }, 'PUT')).status, 409);
      const detailsBefore = JSON.stringify(state.details);
      const workBefore = JSON.stringify(state.work);
      const responses = await Promise.all([1, 2].map(() => call(`/${first}/cover`, 'sale', 'sales', cover, 'PUT')));
      assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
      const saved = await (await call(`/${first}`, 'sale', 'sales', {}, 'GET')).json();
      assert.equal(saved.saleIdCardText, cover.saleIdCardText);
      assert.equal(saved.customerIdCardText, cover.customerIdCardText);
      assert.equal(saved.coverRemark, cover.coverRemark);
      assert.equal(saved.rowVersion, cover.rowVersion + 1);
      assert.equal(saved.totalCommissionAmount, '65175');
      assert.equal(JSON.stringify(state.details), detailsBefore);
      assert.equal(JSON.stringify(state.work), workBefore);
      const cleared = await call(`/${first}/cover`, 'admin', 'admin', {
        saleIdCardText: '', customerIdCardText: ' ', coverRemark: '', rowVersion: saved.rowVersion,
      }, 'PUT');
      assert.equal(cleared.status, 200);
      const blank = await cleared.json();
      assert.equal(blank.saleIdCardText, null);
      assert.equal(blank.customerIdCardText, null);
      assert.equal(blank.coverRemark, null);
      assert.equal(state.audits.filter(entry => entry.action === 'commission.update_cover').length, 2);
    });
    assert.deepEqual(await (await call('/eligible-works', 'sale', 'sales', {}, 'GET')).json(), []);
    assert.equal((await call('', 'sale', 'sales', { workIds: ['wo'] })).status, 409);
    assert.equal((await call(`/${first}/cancel`, 'sale', 'sales')).status, 200);
    assert.equal((await (await call('/eligible-works', 'sale', 'sales', {}, 'GET')).json()).length, 1);
    const second = await create();
    const submits = await Promise.all([second, second].map(id => call(`/${id}/submit`, 'sale', 'sales')));
    assert.deepEqual(submits.map(response => response.status).sort(), [200, 400]);
    assert.equal(state.work.commissionReservedAmount.toString(), '65175');
    const active = state.requests.find(request => request.status === 'IN_REVIEW');
    assert.equal((await call(`/${active.id}/cover`, 'sale', 'sales', {
      saleIdCardText: '', customerIdCardText: '', coverRemark: 'not editable', rowVersion: active.rowVersion,
    }, 'PUT')).status, 400);
    assert.equal((await call(`/${active.id}/reject`, 'director', 'director', { rowVersion: active.rowVersion, comment: 'x' })).status, 403);
    assert.equal((await call(`/${active.id}/return`, 'manager', 'sale_mgr', { rowVersion: active.rowVersion, comment: 'แก้ไข' })).status, 200);
    const reservedBefore = state.work.commissionReservedAmount.toString();
    assert.equal((await call(`/${active.id}/cover`, 'sale', 'sales', {
      saleIdCardText: 'SALE-ID', customerIdCardText: 'CUSTOMER-ID', coverRemark: 'Returned note', rowVersion: active.rowVersion,
    }, 'PUT')).status, 200);
    assert.equal(active.coverRemark, 'Returned note');
    assert.equal(state.work.commissionReservedAmount.toString(), reservedBefore);
    assert.equal(state.work.commissionReservedAmount.toString(), '65175');
    assert.deepEqual(await (await call('/eligible-works', 'sale', 'sales', {}, 'GET')).json(), []);
    const cancellations = await Promise.all([
      call(`/${second}/cancel`, 'sale', 'sales'),
      call(`/${second}/cancel`, 'sale', 'sales'),
    ]);
    assert.deepEqual(cancellations.map(response => response.status).sort(), [200, 400]);
    assert.equal(state.work.commissionReservedAmount.toString(), '0');
    assert.equal((await (await call('/eligible-works', 'sale', 'sales', {}, 'GET')).json()).length, 1);
    const customFlow = [['project_mgr', 'procurement'], ['sales'], ['director']];
    assert.equal((await call('/approval-config', 'sale', 'sales', { stages: customFlow }, 'PUT')).status, 403);
    assert.equal((await call('/approval-config', 'admin', 'admin', { stages: [['unknown']] }, 'PUT')).status, 400);
    state.roles = ['regional_mgr'];
    assert.equal((await call('/approval-config', 'admin', 'admin', { stages: [['regional_mgr']] }, 'PUT')).status, 200);
    state.roles = null;
    assert.equal((await call('/approval-config', 'admin', 'admin', { stages: customFlow }, 'PUT')).status, 200);
    assert.equal(state.audits.filter(entry => entry.action === 'commission.approval_config').length, 2);
    const third = await create();
    state.work.attachments[0].poAmount = '1400000';
    const draft = state.requests.find(item => item.id === third);
    assert.equal((await call(`/${third}`, 'sale', 'sales', { workIds: ['wo'], rowVersion: draft.rowVersion }, 'PUT')).status, 200);
    assert.equal(draft.totalCommissionAmount.toString(), '98175');
    const sameSubmits = await Promise.all([
      call(`/${third}/submit`, 'sale', 'sales'),
      call(`/${third}/submit`, 'sale', 'sales'),
    ]);
    assert.deepEqual(sameSubmits.map(response => response.status).sort(), [200, 400]);
    const request = state.requests.find(item => item.id === third);
    assert.deepEqual(request.approvalFlowSnapshot, customFlow);
    assert.equal((await (await call('/pending', 'project', 'project_mgr', {}, 'GET')).json()).length, 1);
    assert.equal((await (await call('/pending', 'director', 'director', {}, 'GET')).json()).length, 0);
    assert.equal((await call(`/${third}`, 'project', 'project_mgr', {}, 'GET')).status, 200);
    assert.equal((await call(`/${third}`, 'stranger', 'factory', {}, 'GET')).status, 403);
    assert.equal((await call(`/${third}/approve`, 'sale', 'sales', { rowVersion: request.rowVersion })).status, 403);
    assert.equal((await call(`/${third}/return`, 'buyer', 'procurement', { rowVersion: request.rowVersion, comment: 'แก้ไข' })).status, 200);
    assert.equal((await call('/approval-config', 'admin', 'admin', { stages: [['sale_mgr'], ['director']] }, 'PUT')).status, 200);
    state.work.attachments[0].poAmount = '1500000';
    assert.equal((await call(`/${third}`, 'sale', 'sales', { workIds: ['wo'], rowVersion: request.rowVersion }, 'PUT')).status, 200);
    assert.equal(state.work.commissionReservedAmount.toString(), '131175');
    assert.equal((await call(`/${third}/submit`, 'sale', 'sales')).status, 200);
    assert.equal(state.work.commissionReservedAmount.toString(), '131175');
    assert.deepEqual(request.approvalFlowSnapshot, customFlow);
    const version = request.rowVersion;
    const approvals = await Promise.all([
      call(`/${third}/approve`, 'project', 'project_mgr', { rowVersion: version }),
      call(`/${third}/approve`, 'buyer', 'procurement', { rowVersion: version }),
    ]);
    assert.deepEqual(approvals.map(response => response.status).sort(), [200, 409]);
    assert.equal(request.currentApprovalStep, 2);
    assert.equal((await (await call('/pending', 'sale', 'sales', {}, 'GET')).json()).length, 0);
    assert.equal((await (await call('/pending', 'another-sale', 'sales2', {}, 'GET')).json()).length, 1);
    assert.equal((await call(`/${third}/approve`, 'director', 'director', { rowVersion: request.rowVersion })).status, 403);
    assert.equal((await call(`/${third}/approve`, 'sale', 'sales', { rowVersion: request.rowVersion })).status, 403);
    assert.equal((await call(`/${third}/approve`, 'another-sale', 'sales2', { rowVersion: request.rowVersion })).status, 200);
    assert.equal(request.currentApprovalStep, 3);
    assert.equal(state.work.commissionReservedAmount.toString(), '131175');
    assert.equal((await call(`/${third}/approve`, 'director', 'managing_director', { rowVersion: request.rowVersion })).status, 200);
    assert.equal((await call(`/${third}/cancel`, 'sale', 'sales')).status, 400);
    assert.equal(state.work.commissionApprovedAmount.toString(), '131175');
    assert.equal((await call(`/${third}/payable`, 'admin', 'admin')).status, 200);
    const payments = await Promise.all([
      call(`/${third}/pay`, 'admin', 'admin', { paymentReference: 'P1', paymentMethod: 'transfer' }),
      call(`/${third}/pay`, 'admin', 'admin', { paymentReference: 'P1', paymentMethod: 'transfer' }),
    ]);
    assert.deepEqual(payments.map(response => response.status).sort(), [200, 400]);
    assert.equal(state.payments.length, 1);
    assert.equal(state.work.commissionPaidAmount.toString(), '131175');
});

test('Commission PDF places the WO after its readable quotations and appends labeled ID card images last', async t => {
  const express = require('express');
  const calls = [];
  const prisma = {
    commissionRequest: {
      findUnique: async ({ select }) => ({
        requestNo: 'CR-1', saleUserId: 'sale-1', approvalRoles: [],
        attachments: [
          { category: 'commission-customer-id-card', originalName: 'customer-id.jpg' },
          { category: 'commission-sale-id-card', originalName: 'sale-id.png' },
        ],
        details: select.details.where
          ? (select.details.where.id === 'd1' ? [{ work: { woNo: 'WO-1', items: [] } }] : [])
          : [
          { id: 'd1', work: { quotationId: 'q1', quotationLinks: [{ quotationId: 'q1' }, { quotationId: 'q-denied' }, { quotationId: 'q2' }], attachments: [
            { category: 'mom', originalName: 'min1.pdf' }, { category: 'po', originalName: 'po1.pdf' },
          ] } },
          { id: 'd2', work: { quotationId: null, quotationLinks: [], attachments: [] } },
        ],
      }),
    },
    quotation: { findUnique: async ({ where }) => ({ id: where.id, salesId: 'x' }) },
  };
  const mock = (path, exports) => {
    const resolved = require.resolve(path), previous = require.cache[resolved];
    require.cache[resolved] = { id: resolved, filename: resolved, loaded: true, exports };
    t.after(() => { if (previous) require.cache[resolved] = previous; else delete require.cache[resolved]; });
  };
  mock('../src/lib/prisma', prisma);
  mock('../src/middleware/auth', { authenticate: (req, _res, next) => {
    req.user = { id: req.headers['x-test-user'] || 'sale-1', role: 'sales' };
    next();
  } });
  mock('../src/lib/pdf', {
    getUiBaseUrl: () => 'http://ui',
    renderUrlToPdf: async (url, options) => {
      if (new URL(url).searchParams.has('work')) assert.equal(options?.requireReady, true);
      calls.push(url.replace(/\?token=[^&]*&?/, '?').replace(/\?$/, ''));
      return Buffer.from(url);
    },
  });
  mock('../src/lib/pdfMerge', {
    attachmentsToPdf: async files => {
      calls.push(`files:${files.map(file => file.imageHeading ? `${file.originalName} (${file.imageHeading})` : file.originalName).join(',')}`);
      return null;
    },
    mergePdfBuffers: async buffers => Buffer.from(`merged:${buffers.filter(Boolean).length}`),
  });
  mock('../src/routes/quotations', { assertQuotationReadableForApproval: async (_req, quotation) => {
    if (quotation.id === 'q-denied') throw Object.assign(new Error('denied'), { status: 403 });
  } });
  const routerPath = require.resolve('../src/routes/commissions');
  delete require.cache[routerPath];
  t.after(() => { delete require.cache[routerPath]; });
  const app = express();
  app.use('/commissions', require(routerPath));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ message: err.message }));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = `http://127.0.0.1:${server.address().port}/commissions/request-1`;
  const response = await fetch(`${base}/pdf`);
  assert.equal(response.status, 200);
  assert.equal(await response.text(), 'merged:7');
  assert.deepEqual(calls, [
    'http://ui/print/commission/request-1?section=cover',
    'http://ui/print/commission/request-1?section=d1',
    'files:po1.pdf',
    'http://ui/print/quotation/q1?mode=pdf',
    'http://ui/print/quotation/q2?mode=pdf',
    'http://ui/print/commission/request-1?work=d1',
    'files:min1.pdf',
    'http://ui/print/commission/request-1?section=d2',
    'files:',
    'http://ui/print/commission/request-1?work=d2',
    'files:',
    'files:sale-id.png (Sale ID Card),customer-id.jpg (Customer ID Card)',
  ]);
  await t.test('work-order print data is scoped to the commission detail and viewer', async () => {
    const url = `${base}/details/d1/work-order`;
    const allowed = await fetch(url);
    assert.equal(allowed.status, 200);
    assert.deepEqual(await allowed.json(), { woNo: 'WO-1', items: [] });
    assert.equal((await fetch(`${base}/details/unrelated/work-order`)).status, 404);
    assert.equal((await fetch(url, { headers: { 'x-test-user': 'other-sale' } })).status, 403);
  });
});

test('Commission attachment pages embed PDFs and images and skip unreadable files', async () => {
  const { PDFDocument } = require('pdf-lib');
  const { attachmentsToPdf } = require('../src/lib/pdfMerge');
  const source = await PDFDocument.create();
  source.addPage(); source.addPage();
  const files = {
    'two.pdf': Buffer.from(await source.save()),
    'dot.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'),
    'broken.pdf': Buffer.from('not a pdf'),
  };
  const load = async att => files[att.originalName];
  const pdf = await attachmentsToPdf([
    { originalName: 'two.pdf', mimeType: 'application/pdf' },
    { originalName: 'dot.png', mimeType: 'image/png' },
    { originalName: 'broken.pdf', mimeType: 'application/pdf' },
    { originalName: 'notes.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  ], load);
  assert.equal((await PDFDocument.load(pdf)).getPageCount(), 3);
  assert.equal(await attachmentsToPdf([{ originalName: 'broken.pdf', mimeType: 'application/pdf' }], load), null);
});

test('ID card images and PDF pages have their own heading on the same PDF page', async () => {
  const { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream } = require('pdf-lib');
  const { attachmentsToPdf } = require('../src/lib/pdfMerge');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const source = await PDFDocument.create();
  source.addPage([400, 250]).drawRectangle({ x: 10, y: 10, width: 100, height: 60 });
  const sourcePdf = Buffer.from(await source.save());
  const headings = ['Sale ID Card', 'Customer ID Card'];
  const pdf = await attachmentsToPdf([
    { mimeType: 'image/png', imageHeading: headings[0] },
    { mimeType: 'application/pdf', imageHeading: headings[1] },
  ], async att => att.mimeType === 'image/png' ? png : sourcePdf);
  const pages = (await PDFDocument.load(pdf)).getPages();
  assert.equal(pages.length, headings.length);
  pages.forEach((page, index) => {
    const content = page.node.Contents();
    assert.ok(content instanceof PDFArray);
    const stream = content.lookup(0, PDFRawStream);
    const operators = Buffer.from(decodePDFRawStream(stream).decode()).toString('ascii');
    assert.match(operators, index === 0 ? /\/Image-\d+ Do/ : /\/EmbeddedPdfPage-\d+ Do/);
    assert.ok(operators.includes(`<${Buffer.from(headings[index]).toString('hex').toUpperCase()}> Tj`));
  });
});
