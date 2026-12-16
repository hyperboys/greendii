const router = require('express').Router();
const { createHash } = require('crypto');
const prisma = require('../lib/prisma');
const { authenticate } = require('../middleware/auth');
const { settings, allowed: hasSalePermission, canConfigure, canReview, configId, readConfig, validateStages, resolveApprovalFlow, planSaleApproval } = require('../lib/saleContractorApproval');
const { invalid } = require('../lib/deliveryOrder');
const { generateNextRunningNumber } = require('../lib/runningNumber');
const { recordAuditLog } = require('../lib/auditTrail');
const { getPagination, paginated } = require('../lib/pagination');
const { PS_INCLUDE, PS_STATUSES, boundedText, paymentInput, lockPo, lockPayment, eligiblePo, usedCapacity, paymentData, normalizedSnapshot } = require('../lib/contractorPayment');

router.use(authenticate);
function permit(action) {
  return async (req, res, next) => {
    try {
      req.psPermissions = await settings(prisma);
      if (!hasSalePermission(req.psPermissions, action, req.user.role)) invalid(`ไม่มีสิทธิ์ PS (${action})`, 403);
      next();
    } catch (error) { next(error); }
  };
}
router.get('/approval-config', async (req, res, next) => {
  try {
    if (!canConfigure(req.user.role)) invalid('ไม่มีสิทธิ์ตั้งค่าสายอนุมัติ PS', 403);
    const config = await readConfig(prisma);
    res.json({ stages: config?.steps ?? [], revision: config?.revision ?? 0 });
  } catch (error) { next(error); }
});
router.put('/approval-config', async (req, res, next) => {
  try {
    if (!canConfigure(req.user.role)) invalid('ไม่มีสิทธิ์ตั้งค่าสายอนุมัติ PS', 403);
    if (!Number.isInteger(req.body?.revision) || req.body.revision < 0) invalid('ต้องระบุ revision ปัจจุบัน');
    res.json(await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${configId}))`;
      const previous = await readConfig(tx);
      if (req.body?.revision !== (previous?.revision ?? 0)) invalid('สายอนุมัติ PS เปลี่ยนแล้ว กรุณาโหลดใหม่', 409);
      const steps = await validateStages(tx, req.body.stages);
      const revision = (previous?.revision ?? 0) + 1;
      await tx.accountingApprovalConfig.upsert({ where: { docType: configId }, create: { docType: configId, enabled: true, steps, revision },
        update: { enabled: true, steps, revision } });
      await recordAuditLog({ entityType: 'accounting_approval_config', entityId: configId, action: 'sale.ps.approval_config',
        oldValue: previous?.steps ?? [], newValue: steps, req }, tx);
      return { stages: steps, revision };
    }));
  } catch (error) { next(error); }
});
async function audit(tx, req, action, previous, result, reason) {
  await recordAuditLog({ entityType: 'contractor_payment_request', entityId: result.id, docNo: result.psNo,
    action, oldValue: normalizedSnapshot(previous), newValue: normalizedSnapshot(result), reason, req }, tx);
}
router.get('/', permit('view'), async (req, res, next) => {
  try {
    const q = boundedText(req.query.q, 'ค้นหา') || '';
    const status = boundedText(req.query.status, 'สถานะ');
    if (status && !PS_STATUSES.includes(status)) invalid('สถานะ PS ไม่ถูกต้อง');
    const where = { ...(status ? { status } : {}), ...(q ? { OR: [
      { psNo: { contains: q, mode: 'insensitive' } }, { poNo: { contains: q, mode: 'insensitive' } },
      { supplier: { name: { contains: q, mode: 'insensitive' } } },
      { supplierSnapshot: { path: ['name'], string_contains: q } },
    ] } : {}) };
    const pg = getPagination(req.query);
    const orderBy = [{ docDate: 'desc' }, { id: 'desc' }];
    if (!pg) return res.json(await prisma.contractorPaymentRequest.findMany({ where, include: PS_INCLUDE, orderBy }));
    const [data, total] = await prisma.$transaction([
      prisma.contractorPaymentRequest.findMany({ where, include: PS_INCLUDE, orderBy, skip: pg.skip, take: pg.take }),
      prisma.contractorPaymentRequest.count({ where }),
    ]);
    res.json(paginated(data, total, pg));
  } catch (error) { next(error); }
});
router.get('/sources', permit('view'), async (req, res, next) => {
  try {
    const q = boundedText(req.query.q, 'ค้นหา') || '';
    res.json(await prisma.purchaseOrder.findMany({ where: { status: { notIn: ['cancelled', 'rejected'] }, supplier: { active: true },
      ...(q ? { OR: [{ poNo: { contains: q, mode: 'insensitive' } }, { supplier: { name: { contains: q, mode: 'insensitive' } } }] } : {}) },
    select: { id: true, poNo: true, poDate: true, supplier: { select: { name: true } } }, orderBy: [{ poNo: 'desc' }, { id: 'desc' }], take: 50 }));
  } catch (error) { next(error); }
});
router.get('/sources/:id', permit('view'), async (req, res, next) => {
  try {
    res.json(await prisma.$transaction(async tx => {
      const po = await lockPo(tx, req.params.id);
      eligiblePo(po);
      const approvalPrId = boundedText(req.query.approvalPrId, 'PR', false, 100) || null;
      const approvalFlow = await resolveApprovalFlow(tx, po, approvalPrId);
      const used = await usedCapacity(tx, po.id);
      const rounds = await tx.contractorPaymentRequest.findMany({ where: { poId: po.id }, select: { paymentRound: true } });
      return { id: po.id, poNo: po.poNo, poDate: po.poDate, supplier: { name: po.supplier.name }, vatConfig: po.vatConfig,
        before: Number(po.subTotal) - Number(po.discount), vat: Number(po.vat), gross: Number(po.netAmount),
        used: { before: used.before / 100, vat: used.vat / 100, gross: used.gross / 100, retention: used.retention / 100 },
        nextRound: rounds.reduce((max, row) => Math.max(max, row.paymentRound), 0) + 1, approvalFlow };
    }));
  } catch (error) { next(error); }
});
router.get('/:id', permit('view'), async (req, res, next) => {
  try {
    const doc = await prisma.contractorPaymentRequest.findUnique({ where: { id: req.params.id }, include: PS_INCLUDE });
    if (!doc) invalid('ไม่พบ PS', 404);
    const history = await prisma.auditLog.findMany({ where: { entityType: 'contractor_payment_request', entityId: doc.id },
      select: { id: true, action: true, reason: true, performedBy: { select: { fullName: true } }, createdAt: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
    res.json({ ...doc, history, canReview: await canReview(prisma, doc, req.user, req.psPermissions) });
  } catch (error) { next(error); }
});
router.post('/', permit('create'), async (req, res, next) => {
  try {
    const input = paymentInput(req.body);
    const approvalPrId = boundedText(req.body.approvalPrId, 'PR', false, 100) || null;
    const requestKey = boundedText(req.body.requestKey, 'requestKey', true, 100);
    if (!/^[a-zA-Z0-9-]{16,100}$/.test(requestKey)) invalid('requestKey ไม่ถูกต้อง');
    const requestHash = createHash('sha256').update(JSON.stringify({ input, approvalPrId })).digest('hex');
    const legacyRequestHash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
    const result = await prisma.$transaction(async tx => {
      const po = await lockPo(tx, input.poId);
      const existing = await tx.contractorPaymentRequest.findUnique({ where: { requestKey }, include: PS_INCLUDE });
      if (existing) {
        const isLegacyRetry = approvalPrId === null && existing.requestHash === legacyRequestHash;
        if (existing.createdById !== req.user.id || (existing.requestHash !== requestHash && !isLegacyRetry)) {
          invalid('requestKey ถูกใช้กับข้อมูลอื่นแล้ว', 409);
        }
        return existing;
      }
      const approvalFlow = await resolveApprovalFlow(tx, po, approvalPrId);
      if (approvalFlow.requiresSelection) invalid('กรุณาเลือก PR ต้นทางเพื่อกำหนดสายอนุมัติ PS', 400);
      const { items, ...data } = await paymentData(tx, input, po);
      const psNo = await generateNextRunningNumber('ps', { date: data.docDate, round: data.paymentRound }, tx);
      const doc = await tx.contractorPaymentRequest.create({ data: { ...data, psNo, requestKey, requestHash, lifecycleVersion: 1,
        status: 'draft', createdById: req.user.id, accountingApproval: { version: 1, cycles: [], approvalPrId: approvalFlow.selectedPrId },
        items: { create: items } }, include: PS_INCLUDE });
      await audit(tx, req, 'create', null, doc);
      return doc;
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});
router.put('/:id', permit('update'), async (req, res, next) => {
  try {
    const input = paymentInput(req.body);
    res.json(await prisma.$transaction(async tx => {
      const previous = await lockPayment(tx, req.params.id, req.body.updatedAt);
      if (!['draft', 'returned'].includes(previous.status)) invalid('แก้ไขได้เฉพาะ Draft / ส่งกลับ', 409);
      if (input.paymentRound !== previous.paymentRound) invalid('ไม่สามารถเปลี่ยนรอบเบิกของใบเดิมได้', 409);
      const po = await lockPo(tx, previous.poId);
      const approvalPrId = Object.hasOwn(req.body, 'approvalPrId')
        ? boundedText(req.body.approvalPrId, 'PR', false, 100) || null
        : previous.accountingApproval?.approvalPrId || null;
      const approvalFlow = await resolveApprovalFlow(tx, po, approvalPrId);
      if (approvalFlow.requiresSelection) invalid('กรุณาเลือก PR ต้นทางเพื่อกำหนดสายอนุมัติ PS', 400);
      const previousCycle = previous.accountingApproval?.cycles?.at(-1);
      if (previous.status === 'returned' && previousCycle?.scope === configId &&
          (previousCycle.approvalSource?.prId || null) !== approvalFlow.selectedPrId) {
        invalid('เอกสารที่ส่งกลับต้องใช้ PR ต้นทางเดิม', 409);
      }
      const { items, ...data } = await paymentData(tx, input, po, previous);
      const accountingApproval = previous.accountingApproval
        ? structuredClone(previous.accountingApproval) : { version: 1, cycles: [] };
      accountingApproval.approvalPrId = approvalFlow.selectedPrId;
      const result = await tx.contractorPaymentRequest.update({ where: { id: previous.id },
        data: { ...data, accountingApproval, items: { deleteMany: {}, create: items } }, include: PS_INCLUDE });
      await audit(tx, req, 'update', previous, result);
      return result;
    }));
  } catch (error) { next(error); }
});
for (const action of ['submit', 'approve', 'return', 'reject', 'cancel']) {
  router.post(`/:id/${action}`, permit(action === 'submit' ? 'create' : action === 'cancel' ? 'cancel' : 'approve'), async (req, res, next) => {
    try {
      const reason = boundedText(req.body.reason, 'เหตุผล', ['return', 'reject', 'cancel'].includes(action), 1000);
      res.json(await prisma.$transaction(async tx => {
        const previous = await lockPayment(tx, req.params.id, req.body.updatedAt);
        const allowed = action === 'submit' ? ['draft', 'returned'] : action === 'cancel' ? ['draft', 'returned', 'pending', 'approved'] : ['pending'];
        if (!allowed.includes(previous.status)) invalid('สถานะ PS ไม่รองรับคำสั่งนี้', 409);
        if (action === 'approve' && previous.createdById === req.user.id) invalid('ผู้สร้างไม่สามารถอนุมัติ PS ของตัวเองได้', 403);
        const po = await lockPo(tx, previous.poId);
        const approval = await planSaleApproval(tx, previous, action, req.user, reason, po);
        let changes = {};
        if (action === 'submit' || action === 'approve') {
          const input = paymentInput({ ...previous, docDate: previous.docDate.toISOString().slice(0, 10),
            whtRate: String(previous.whtRate), retentionRate: String(previous.retentionRate),
            items: previous.items.map(item => ({ ...item, amount: String(item.amount) })) });
          const { items, ...data } = await paymentData(tx, input, po, previous);
          changes = { ...data, items: { deleteMany: {}, create: items } };
        }
        if (action === 'cancel') {
          const used = await tx.paymentVoucher.count({ where: { sourceDocType: 'ps', sourceDocId: previous.id, status: { notIn: ['cancelled', 'rejected'] } } });
          if (used) invalid('PS ถูกอ้างอิงโดย PV ที่ยังไม่ยกเลิก ต้องยกเลิก PV ก่อน', 409);
        }
        const status = action === 'approve' && !approval.finalApproval ? 'pending'
          : { submit: 'pending', approve: 'approved', return: 'returned', reject: 'rejected', cancel: 'cancelled' }[action];
        const result = await tx.contractorPaymentRequest.update({ where: { id: previous.id }, data: {
          ...changes, status, approvalStep: status === 'pending' ? 1 : previous.approvalStep,
          ...(action === 'approve' && approval.finalApproval ? { approvedById: req.user.id, approvedAt: new Date() } : {}),
          ...approval.changes,
        }, include: PS_INCLUDE });
        await audit(tx, req, action, previous, result, reason);
        return result;
      }));
    } catch (error) { next(error); }
  });
}
module.exports = router;
