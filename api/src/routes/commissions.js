const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const prisma = require('../lib/prisma');
const { getPagination, paginated } = require('../lib/pagination');
const { generateNextRunningNumber } = require('../lib/runningNumber');
const { recordAuditLog } = require('../lib/auditTrail');
const { getAccountingAccess, hasAccountingPermission } = require('../lib/accountingAccess');
const { normalizeRole } = require('../lib/roleAliases');
const { hasConfiguredPermission } = require('../lib/roles');
const {
  calculateCommission,
  calculateRemaining,
  money,
  roundMoney,
  commissionWorkIsEligible,
  assertCommissionTransition,
  assertCommissionActionAuthorized,
  assertApprovalComment,
  reserveDeltaForSubmit,
  withWorkOrderAmounts,
  validateCommissionFlow,
} = require('../lib/commission');

router.use(authenticate);

const commissionAttachments = {
  where: { category: { in: ['po', 'mom'] } },
  select: { id: true, category: true, poAmount: true, uploadedAt: true },
  orderBy: [{ uploadedAt: 'desc' }, { id: 'asc' }],
};
const commissionDetailOrder = [{ createdAt: 'asc' }, { id: 'asc' }];
const COMMISSION_ID_CARD_SECTIONS = [
  { category: 'commission-sale-id-card', imageHeading: 'Sale ID Card' },
  { category: 'commission-customer-id-card', imageHeading: 'Customer ID Card' },
];
const nonCancelledCommissionRequestDetail = {
  commissionRequest: { is: { status: { not: 'CANCELLED' } } },
};

function invalid(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function canCommissionViewAll(role) {
  return ['admin', 'director', 'sale_mgr', 'admin_mgr'].includes(normalizeRole(role));
}

function assertCanViewRequest(req, request) {
  if (req.user.role === 'admin') return;
  if (canCommissionViewAll(req.user.role)) return;
  if ((request.approvalRoles || []).includes(normalizeRole(req.user.role))) return;
  if (request.saleUserId !== req.user.id) invalid('ไม่มีสิทธิ์เข้าถึงเอกสารคอมมิชชันของผู้อื่น', 403);
}

async function getCommissionFlow(tx) {
  const config = await tx.commissionApprovalConfig.findUnique({ where: { id: 'main' } });
  if (!config) invalid('ไม่พบการตั้งค่าสายอนุมัติ Commission', 500);
  return validateCommissionFlow(config.stages);
}

async function lockRequest(tx, id) {
  await tx.$queryRaw`SELECT "id" FROM "commission_requests" WHERE "id" = ${id} FOR UPDATE`;
  const request = await tx.commissionRequest.findUnique({ where: { id }, include: { details: true } });
  if (!request) invalid('ไม่พบใบเบิกคอมมิชชัน', 404);
  return request;
}

async function lockWorks(tx, ids) {
  for (const id of [...new Set(ids)].sort()) {
    await tx.$queryRaw`SELECT "id" FROM "work_orders" WHERE "id" = ${id} FOR UPDATE`;
  }
}

function releaseReserved(tx, detail) {
  return tx.workOrder.update({
    where: { id: detail.workId },
    data: {
      commissionReservedAmount: {
        decrement: money(detail.commissionAmount),
      },
    },
  });
}

async function releaseRequestReservation(tx, requestId) {
  const details = await tx.commissionRequestDetail.findMany({
    where: { commissionRequestId: requestId, lineStatus: 'RESERVED' },
  });
  await lockWorks(tx, details.map(detail => detail.workId));
  for (const detail of details) {
    await releaseReserved(tx, detail);
  }
  await tx.commissionRequestDetail.updateMany({
    where: { commissionRequestId: requestId, lineStatus: 'RESERVED' },
    data: { lineStatus: 'RELEASED' },
  });
}

async function approvalAudit(tx, req, request, action, comment, oldStatus, oldStep) {
  await tx.approvalLog.create({
    data: {
      docType: 'commission',
      commissionRequestId: request.id,
      approverId: req.user.id,
      step: oldStep,
      action,
      comment: comment || null,
    },
  });
  await recordAuditLog({
    entityType: 'commission_request',
    entityId: request.id,
    docNo: request.requestNo,
    action: `commission.${action}`,
    oldValue: { status: oldStatus, currentApprovalStep: oldStep },
    newValue: {
      status: action === 'approve' ? request.status : action === 'return' ? 'RETURNED' : action === 'reject' ? 'REJECTED' : 'CANCELLED',
      currentApprovalStep: request.currentApprovalStep,
    },
    performedById: req.user.id,
    reason: comment || null,
    req,
  }, tx);
}

router.get('/eligible-works', async (req, res, next) => {
  try {
    const where = {
      active: true,
      status: { not: 'cancelled' },
      salesId: req.user.id,
      commissionRequestDetails: { none: nonCancelledCommissionRequestDetail },
    };
    if (req.query.woNo) where.woNo = { contains: String(req.query.woNo), mode: 'insensitive' };
    if (req.query.customerName) where.customerName = { contains: String(req.query.customerName), mode: 'insensitive' };

    const works = await prisma.workOrder.findMany({
      where,
      include: { sales: { select: { id: true, fullName: true } }, attachments: commissionAttachments },
      orderBy: { updatedAt: 'desc' },
    });

    const rows = works
      .map(rawWork => {
        const work = withWorkOrderAmounts(rawWork);
        const eligibleError = commissionWorkIsEligible(work);
        if (eligibleError) return null;
        const calculation = calculateCommission(work.poAmount, work.minAmount, work.commissionRate);
        const remaining = calculateRemaining(
          calculation.commissionAmount,
          work.commissionReservedAmount,
          work.commissionApprovedAmount,
          work.commissionPaidAmount,
        );
        if (remaining.lte(money(0))) return null;
        return {
          ...work,
          commissionBase: calculation.commissionBase,
          commissionAmount: calculation.commissionAmount,
          remainingCommission: remaining,
        };
      })
      .filter(Boolean);
    res.json(rows);
  } catch (error) { next(error); }
});

router.put('/workorders/:id/config', async (req, res, next) => {
  try {
    const isCommissionAdmin = ['admin', 'admin_mgr', 'director'].includes(normalizeRole(req.user.role));
    const includesPaymentDate = Object.prototype.hasOwnProperty.call(req.body, 'paymentReceivedDate');
    const includesOtherConfig = [
      'commissionEligible',
      'commissionRate',
      'paymentReceived',
      'paymentReceivedAmount',
      'paymentReference',
    ].some(key => Object.prototype.hasOwnProperty.call(req.body, key));
    if ((includesOtherConfig || !includesPaymentDate) && !isCommissionAdmin) {
      invalid('ไม่มีสิทธิ์กำหนดข้อมูลคอมมิชชัน', 403);
    }
    if (includesPaymentDate && !await hasConfiguredPermission(
      'workorder_payment_received',
      req.user.role,
      ['admin', 'admin_mgr', 'director'],
    )) {
      invalid('ไม่มีสิทธิ์กำหนดวันที่รับเงิน', 403);
    }
    const result = await prisma.$transaction(async tx => {
      await lockWorks(tx, [req.params.id]);
      const work = withWorkOrderAmounts(await tx.workOrder.findUniqueOrThrow({
        where: { id: req.params.id },
        include: { attachments: commissionAttachments },
      }));
      const { poAmount, minAmount } = work;
      if (money(work.commissionReservedAmount).gt(0) || money(work.commissionApprovedAmount).gt(0) || money(work.commissionPaidAmount).gt(0)) {
        invalid('ไม่สามารถแก้ไขข้อมูล Commission ขณะมีรายการจอง อนุมัติ หรือจ่ายแล้ว', 409);
      }
      const rate = req.body.commissionRate == null ? money(work.commissionRate) : money(req.body.commissionRate);
      const calculation = poAmount != null && minAmount != null
        ? calculateCommission(poAmount, minAmount, rate)
        : null;
      const paymentReceivedDate = req.body.paymentReceivedDate === undefined
        ? work.paymentReceivedDate
        : req.body.paymentReceivedDate == null ? null : new Date(req.body.paymentReceivedDate);
      const paymentReceived = Boolean(paymentReceivedDate);

      const oldValue = {
        commissionEligible: work.commissionEligible,
        poAmount: work.poAmount,
        minAmount: work.minAmount,
        commissionRate: work.commissionRate,
        paymentReceived: work.paymentReceived,
        paymentReceivedDate: work.paymentReceivedDate,
        paymentReceivedAmount: work.paymentReceivedAmount,
        paymentReference: work.paymentReference,
      };

      const data = {
        commissionEligible: paymentReceived,
        commissionRate: rate,
        commissionEntitlement: calculation ? calculation.commissionAmount : work.commissionEntitlement,
        paymentReceived: paymentReceivedDate ? true : paymentReceived,
        paymentReceivedDate,
        paymentReceivedAmount: req.body.paymentReceivedAmount == null
          ? work.paymentReceivedAmount
          : money(req.body.paymentReceivedAmount),
        paymentReference: req.body.paymentReference === undefined
          ? work.paymentReference
          : (String(req.body.paymentReference || '').trim() || null),
      };
      if (req.body.paymentReceived === true) {
        data.paymentConfirmedById = req.user.id;
        data.paymentConfirmedAt = new Date();
      }

      const updated = await tx.workOrder.update({ where: { id: work.id }, data });
      await recordAuditLog({
        entityType: 'work_order',
        entityId: work.id,
        docNo: work.woNo,
        action: 'commission.config',
        oldValue,
        newValue: data,
        performedById: req.user.id,
        req,
      }, tx);
      return updated;
    });
    res.json(result);
  } catch (error) { next(error); }
});

router.get('/', async (req, res, next) => {
  try {
    const where = {};
    if (!canCommissionViewAll(req.user.role)) {
      where.OR = [{ saleUserId: req.user.id }, { approvalRoles: { has: normalizeRole(req.user.role) } }];
    }
    if (req.query.status) where.status = String(req.query.status);

    const pg = getPagination(req.query);
    const include = {
      saleUser: { select: { id: true, fullName: true, role: true } },
      details: { include: { work: { select: { id: true, woNo: true, project: true, customerName: true } } } },
      attachments: true,
      approvalLogs: { include: { approver: { select: { id: true, fullName: true, role: true } } }, orderBy: { actedAt: 'asc' } },
    };
    if (pg) {
      const [rows, total] = await Promise.all([
        prisma.commissionRequest.findMany({ where, include, orderBy: { createdAt: 'desc' }, skip: pg.skip, take: pg.take }),
        prisma.commissionRequest.count({ where }),
      ]);
      return res.json(paginated(rows, total, pg));
    }
    res.json(await prisma.commissionRequest.findMany({ where, include, orderBy: { createdAt: 'desc' } }));
  } catch (error) { next(error); }
});

router.post('/', async (req, res, next) => {
  try {
    if (!['admin', 'sales', 'sale_mgr', 'admin_mgr'].includes(req.user.role)) {
      invalid('เฉพาะ Sale หรือผู้ดูแลจึงจะสร้างใบเบิกคอมมิชชันได้', 403);
    }
    const workIds = Array.isArray(req.body.workIds) ? [...new Set(req.body.workIds.map(String))] : [];
    if (!workIds.length) invalid('กรุณาเลือก Work อย่างน้อยหนึ่งรายการ');

    const result = await prisma.$transaction(async tx => {
      const works = [];
      await lockWorks(tx, workIds);
      for (const workId of workIds) {
        const rawWork = await tx.workOrder.findUnique({ where: { id: workId }, include: { attachments: commissionAttachments } });
        if (!rawWork) invalid('ไม่พบ Work Order');
        const work = withWorkOrderAmounts(rawWork);
        const claimed = await tx.commissionRequestDetail.findFirst({
          where: { workId, ...nonCancelledCommissionRequestDetail },
        });
        if (claimed) invalid(`Work ${work.woNo}: มีรายการเบิกที่ใช้สิทธิ์แล้ว`, 409);
        const eligibleError = commissionWorkIsEligible(work);
        if (eligibleError) invalid(eligibleError);
        const calculation = calculateCommission(work.poAmount, work.minAmount, work.commissionRate);
        const remaining = calculateRemaining(
          calculation.commissionAmount,
          work.commissionReservedAmount,
          work.commissionApprovedAmount,
          work.commissionPaidAmount,
        );
        if (remaining.lt(calculation.commissionAmount)) invalid('ยอดค่าคอมคงเหลือไม่เพียงพอ');
        if (work.salesId !== req.user.id) {
          invalid('Sale ต้องเป็นผู้รับสิทธิ์ของ Work นี้', 403);
        }
        works.push(work);
      }

      const details = works.map(work => {
        const calculation = calculateCommission(work.poAmount, work.minAmount, work.commissionRate);
        return {
          workId: work.id,
          workNo: work.woNo,
          customerId: null,
          customerNameSnapshot: work.customerName,
          projectNameSnapshot: work.project,
          poAmountSnapshot: money(work.poAmount),
          minAmountSnapshot: money(work.minAmount),
          commissionBaseSnapshot: calculation.commissionBase,
          commissionRateSnapshot: calculation.commissionRate,
          commissionAmount: calculation.commissionAmount,
          lineStatus: 'DRAFT',
        };
      });
      const total = roundMoney(details.reduce((sum, detail) => sum.plus(detail.commissionAmount), money(0)));
      const requestNo = await generateNextRunningNumber('cr', { date: new Date() }, tx);
      const request = await tx.commissionRequest.create({
        data: {
          requestNo,
          requestDate: new Date(),
          saleUserId: req.user.id,
          totalWork: details.length,
          totalCommissionAmount: total,
          status: 'DRAFT',
          createdById: req.user.id,
          details: { create: details },
        },
        include: {
          saleUser: { select: { id: true, fullName: true, role: true } },
          details: { include: { work: true } },
          attachments: true,
          approvalLogs: true,
        },
      });
      await recordAuditLog({
        entityType: 'commission_request',
        entityId: request.id,
        docNo: request.requestNo,
        action: 'commission.create',
        newValue: request,
        performedById: req.user.id,
        req,
      }, tx);
      return request;
    });
    res.status(201).json(result);
  } catch (error) { next(error); }
});

router.get('/report/summary', async (req, res, next) => {
  try {
    const where = canCommissionViewAll(req.user.role) ? {} : { saleUserId: req.user.id };
    const requests = await prisma.commissionRequest.findMany({
      where,
      select: { status: true, totalCommissionAmount: true, paidAt: true, saleUserId: true },
    });
    const byStatus = requests.reduce((summary, request) => {
      summary[request.status] = (summary[request.status] || 0) + 1;
      return summary;
    }, {});
    const totalAmount = roundMoney(requests.reduce((sum, request) => sum.plus(money(request.totalCommissionAmount)), money(0)));
    const paidAmount = roundMoney(requests.filter(request => request.status === 'PAID')
      .reduce((sum, request) => sum.plus(money(request.totalCommissionAmount)), money(0)));
    res.json({ totalRequests: requests.length, totalAmount, paidAmount, byStatus });
  } catch (error) { next(error); }
});

router.get('/pending', async (req, res, next) => {
  try {
    const role = normalizeRole(req.user.role);
    const requests = await prisma.commissionRequest.findMany({
      where: {
        status: 'IN_REVIEW',
        ...(role === 'admin' ? {} : { approvalRoles: { has: role } }),
        saleUserId: { not: req.user.id },
        createdById: { not: req.user.id },
        OR: [{ submittedById: null }, { submittedById: { not: req.user.id } }],
      },
      include: { saleUser: { select: { id: true, fullName: true } } },
      orderBy: { createdAt: 'asc' },
    });
    res.json(requests.filter(request => {
      const stages = validateCommissionFlow(request.approvalFlowSnapshot);
      if (!Number.isInteger(request.currentApprovalStep) || request.currentApprovalStep < 1 || request.currentApprovalStep > stages.length) {
        invalid('ลำดับอนุมัติไม่ถูกต้อง', 500);
      }
      return role === 'admin' || stages[request.currentApprovalStep - 1]?.includes(role);
    }));
  } catch (error) { next(error); }
});

router.get('/approval-config', async (_req, res, next) => {
  try { res.json({ stages: await getCommissionFlow(prisma) }); }
  catch (error) { next(error); }
});

router.put('/approval-config', async (req, res, next) => {
  try {
    if (!['admin', 'director', 'admin_mgr'].includes(normalizeRole(req.user.role))) invalid('ไม่มีสิทธิ์ตั้งค่าสายอนุมัติ', 403);
    const stages = validateCommissionFlow(req.body.stages);
    const result = await prisma.$transaction(async tx => {
      const settings = await tx.settings.findUnique({ where: { id: 'main' }, select: { rolePermissionsConfig: true } });
      const defaultRoles = ['admin', 'sales', 'sale_mgr', 'admin_mgr', 'project_mgr', 'director', 'procurement', 'factory'];
      const configuredRoles = settings?.rolePermissionsConfig?.roles;
      const allowedRoles = new Set(Array.isArray(configuredRoles) && configuredRoles.length
        ? configuredRoles.filter(role => typeof role?.key === 'string').map(role => normalizeRole(role.key))
        : defaultRoles);
      if (stages.flat().some(role => !allowedRoles.has(role))) invalid('ไม่พบบทบาทที่เลือกในระบบ');
      await tx.$queryRaw`SELECT "id" FROM "commission_approval_config" WHERE "id" = 'main' FOR UPDATE`;
      const oldValue = await getCommissionFlow(tx);
      const saved = await tx.commissionApprovalConfig.update({
        where: { id: 'main' }, data: { stages },
      });
      await recordAuditLog({
        entityType: 'commission_approval_config', entityId: 'main',
        action: 'commission.approval_config', oldValue, newValue: stages,
        performedById: req.user.id, req,
      }, tx);
      return saved;
    });
    res.json({ stages: result.stages });
  } catch (error) { next(error); }
});

router.get('/:id', async (req, res, next) => {
  try {
    const request = await prisma.commissionRequest.findUnique({
      where: { id: req.params.id },
      include: {
        saleUser: { select: { id: true, fullName: true, role: true } },
        createdBy: { select: { id: true, fullName: true, role: true } },
        details: {
          orderBy: commissionDetailOrder,
          include: {
            work: {
              include: {
                sales: { select: { id: true, fullName: true } },
                quotation: { include: { items: true } },
              },
            },
          },
        },
        payments: { include: { paidBy: { select: { id: true, fullName: true, role: true } } } },
        attachments: true,
        approvalLogs: {
          include: { approver: { select: { id: true, fullName: true, role: true, signatureText: true } } },
          orderBy: { actedAt: 'asc' },
        },
      },
    });
    if (!request) return res.status(404).json({ message: 'ไม่พบใบเบิกคอมมิชชัน' });
    assertCanViewRequest(req, request);
    res.json(request);
  } catch (error) { next(error); }
});

router.get('/:id/details/:detailId/work-order', async (req, res, next) => {
  try {
    const request = await prisma.commissionRequest.findUnique({
      where: { id: req.params.id },
      select: {
        saleUserId: true,
        approvalRoles: true,
        details: {
          where: { id: req.params.detailId },
          select: {
            work: {
              select: {
                id: true, woNo: true, createdAt: true, project: true, location: true, products: true,
                responsibility: true, customerName: true, contactName: true, contactTel: true,
                salesId: true, installDate: true, qcDate: true, docChecklist: true, items: true, remark: true,
                sales: { select: { id: true, fullName: true, signatureText: true } },
                quotation: { select: { id: true, quoNo: true, items: { orderBy: { seq: 'asc' } } } },
                approvalLogs: {
                  include: { approver: { select: { id: true, fullName: true, role: true, signatureText: true } } },
                  orderBy: { actedAt: 'asc' },
                },
              },
            },
          },
        },
      },
    });
    if (!request) invalid('ไม่พบใบเบิกคอมมิชชัน', 404);
    assertCanViewRequest(req, request);
    const work = request.details[0]?.work;
    if (!work) invalid('ไม่พบใบสั่งงานในใบเบิกคอมมิชชัน', 404);
    res.setHeader('Cache-Control', 'no-store');
    res.json(work);
  } catch (error) { next(error); }
});

router.get('/:id/pdf', async (req, res, next) => {
  try {
    const request = await prisma.commissionRequest.findUnique({
      where: { id: req.params.id },
      select: {
        requestNo: true,
        saleUserId: true,
        approvalRoles: true,
        attachments: {
          where: { category: { in: COMMISSION_ID_CARD_SECTIONS.map(({ category }) => category) } },
          select: { category: true, filename: true, fileUrl: true, mimeType: true, originalName: true },
          orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
        },
        details: {
          orderBy: commissionDetailOrder,
          select: {
            id: true,
            work: {
              select: {
                quotationId: true,
                quotationLinks: { select: { quotationId: true }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] },
                attachments: {
                  where: { category: { in: ['po', 'mom'] } },
                  select: { category: true, filename: true, fileUrl: true, mimeType: true, originalName: true },
                  orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }],
                },
              },
            },
          },
        },
      },
    });
    if (!request) return res.status(404).json({ message: 'ไม่พบใบเบิกคอมมิชชัน' });
    assertCanViewRequest(req, request);
    const { renderUrlToPdf, getUiBaseUrl } = require('../lib/pdf');
    const { attachmentsToPdf, mergePdfBuffers } = require('../lib/pdfMerge');
    const { assertQuotationReadableForApproval } = require('./quotations');
    const token = encodeURIComponent((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
    const uiBase = getUiBaseUrl(req);
    const commissionUrl = `${uiBase}/print/commission/${req.params.id}?token=${token}`;
    const commissionOptions = { margin: { top: '6mm', right: '6mm', bottom: '6mm', left: '6mm' } };
    const buffers = [await renderUrlToPdf(`${commissionUrl}&section=cover`, commissionOptions)];
    for (const detail of request.details || []) {
      const detailId = encodeURIComponent(detail.id);
      buffers.push(await renderUrlToPdf(`${commissionUrl}&section=${detailId}`, commissionOptions));
      const files = detail.work?.attachments || [];
      buffers.push(await attachmentsToPdf(files.filter(att => att.category === 'po')));
      const quotationIds = [...new Set([
        detail.work?.quotationId,
        ...(detail.work?.quotationLinks || []).map(link => link.quotationId),
      ].filter(Boolean))];
      for (const quotationId of quotationIds) {
        try {
          const quotation = await prisma.quotation.findUnique({ where: { id: quotationId }, select: { id: true, salesId: true } });
          if (!quotation) continue;
          await assertQuotationReadableForApproval(req, quotation);
          buffers.push(await renderUrlToPdf(`${uiBase}/print/quotation/${quotationId}?token=${token}&mode=pdf`));
        } catch {
          // Skip a quotation the user cannot read or that fails to render so the rest of the package still prints.
        }
      }
      buffers.push(await renderUrlToPdf(`${commissionUrl}&work=${detailId}`, { requireReady: true }));
      buffers.push(await attachmentsToPdf(files.filter(att => att.category === 'mom')));
    }
    // ID cards are appended after all WO packages instead of appearing on the cover.
    buffers.push(await attachmentsToPdf(COMMISSION_ID_CARD_SECTIONS.flatMap(({ category, imageHeading }) =>
      (request.attachments || []).filter(att => att.category === category).map(att => ({ ...att, imageHeading })))));
    const pdf = await mergePdfBuffers(buffers);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${request.requestNo || 'commission'}.pdf"`);
    res.send(pdf);
  } catch (error) { next(error); }
});

router.put('/:id/details/:detailId', async (req, res, next) => {
  try {
    const raw = req.body.customerCommissionAmount;
    if (!['string', 'number'].includes(typeof raw) || !/^\d{1,16}(\.\d{1,2})?$/.test(String(raw))) {
      invalid('กรุณากรอก Customer Commission เป็นยอดเงินตั้งแต่ 0 และทศนิยมไม่เกิน 2 ตำแหน่ง');
    }
    if (!Number.isInteger(req.body.rowVersion)) invalid('กรุณาระบุเวอร์ชันเอกสาร');
    const result = await prisma.$transaction(async tx => {
      const request = await lockRequest(tx, req.params.id);
      if (request.saleUserId !== req.user.id && req.user.role !== 'admin') invalid('ไม่มีสิทธิ์แก้ไขเอกสารของผู้อื่น', 403);
      if (!['DRAFT', 'RETURNED'].includes(request.status)) invalid('แก้ไขได้เฉพาะเอกสาร DRAFT หรือ RETURNED');
      if (request.rowVersion !== req.body.rowVersion) invalid('ข้อมูลเอกสารมีการเปลี่ยนแปลง กรุณา Refresh และตรวจสอบอีกครั้ง', 409);
      const detail = request.details.find(item => item.id === req.params.detailId);
      if (!detail) invalid('ไม่พบ Work ในใบเบิกนี้', 404);
      const updated = await tx.commissionRequestDetail.update({
        where: { id: detail.id },
        data: { customerCommissionAmount: money(raw) },
      });
      await tx.commissionRequest.update({
        where: { id: request.id },
        data: { updatedById: req.user.id, rowVersion: { increment: 1 } },
      });
      await recordAuditLog({
        entityType: 'commission_request', entityId: request.id, docNo: request.requestNo,
        action: 'commission.update_customer_commission',
        oldValue: { detailId: detail.id, customerCommissionAmount: detail.customerCommissionAmount },
        newValue: { detailId: detail.id, customerCommissionAmount: updated.customerCommissionAmount },
        performedById: req.user.id, req,
      }, tx);
      return updated;
    });
    res.json(result);
  } catch (error) { next(error); }
});

router.put('/:id/cover', async (req, res, next) => {
  try {
    const data = {};
    for (const field of ['saleIdCardText', 'customerIdCardText', 'coverRemark']) {
      if (typeof req.body[field] !== 'string') invalid('กรุณาระบุข้อมูลใบปะหน้าเป็นข้อความ');
      data[field] = req.body[field].trim() || null;
    }
    if (!Number.isInteger(req.body.rowVersion)) invalid('กรุณาระบุเวอร์ชันเอกสาร');
    const result = await prisma.$transaction(async tx => {
      const request = await lockRequest(tx, req.params.id);
      if (request.saleUserId !== req.user.id && req.user.role !== 'admin') invalid('ไม่มีสิทธิ์แก้ไขเอกสารของผู้อื่น', 403);
      if (!['DRAFT', 'RETURNED'].includes(request.status)) invalid('แก้ไขได้เฉพาะเอกสาร DRAFT หรือ RETURNED');
      if (req.body.rowVersion !== request.rowVersion) {
        invalid('ข้อมูลเอกสารมีการเปลี่ยนแปลง กรุณา Refresh และตรวจสอบอีกครั้ง', 409);
      }
      const updated = await tx.commissionRequest.update({
        where: { id: request.id },
        data: { ...data, updatedById: req.user.id, rowVersion: { increment: 1 } },
      });
      await recordAuditLog({
        entityType: 'commission_request',
        entityId: request.id,
        docNo: request.requestNo,
        action: 'commission.update_cover',
        oldValue: Object.fromEntries(Object.keys(data).map(field => [field, request[field]])),
        newValue: data,
        performedById: req.user.id,
        req,
      }, tx);
      return updated;
    });
    res.json(result);
  } catch (error) { next(error); }
});

router.put('/:id', async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const request = await lockRequest(tx, req.params.id);
      if (req.body.rowVersion != null && Number(req.body.rowVersion) !== request.rowVersion) {
        invalid('ข้อมูลเอกสารมีการเปลี่ยนแปลง กรุณา Refresh และตรวจสอบอีกครั้ง', 409);
      }
      if (!['DRAFT', 'RETURNED'].includes(request.status)) invalid('แก้ไขได้เฉพาะเอกสาร DRAFT หรือ RETURNED');
      if (request.saleUserId !== req.user.id && req.user.role !== 'admin') invalid('ไม่มีสิทธิ์แก้ไขเอกสารของผู้อื่น', 403);

      const workIds = Array.isArray(req.body.workIds) ? [...new Set(req.body.workIds.map(String))] : null;
      if (!workIds || !workIds.length) invalid('กรุณาระบุ workIds');
      await lockWorks(tx, [...workIds, ...request.details.map(detail => detail.workId)]);

      if (request.status === 'RETURNED') {
        for (const oldDetail of request.details) {
          if (!workIds.includes(oldDetail.workId) && oldDetail.lineStatus === 'RESERVED') {
            await releaseReserved(tx, oldDetail);
            await tx.commissionRequestDetail.update({
              where: { id: oldDetail.id },
              data: { lineStatus: 'RELEASED' },
            });
          }
        }
      }
      await tx.commissionRequestDetail.deleteMany({
        where: {
          commissionRequestId: request.id,
          workId: { notIn: workIds },
        },
      });
      const details = [];
      for (const workId of workIds) {
        const rawWork = await tx.workOrder.findUnique({ where: { id: workId }, include: { attachments: commissionAttachments } });
        if (!rawWork) invalid('ไม่พบ Work Order');
        const work = withWorkOrderAmounts(rawWork);
        const eligibleError = commissionWorkIsEligible(work);
        if (eligibleError) invalid(eligibleError);
        if (work.salesId !== request.saleUserId) {
          invalid('Sale ต้องเป็นผู้รับสิทธิ์ของ Work นี้', 403);
        }
        const calculation = calculateCommission(work.poAmount, work.minAmount, work.commissionRate);
        const oldDetail = request.details.find(detail => detail.workId === workId);
        const claimed = await tx.commissionRequestDetail.findFirst({
          where: { workId, commissionRequestId: { not: request.id }, ...nonCancelledCommissionRequestDetail },
        });
        if (claimed) invalid(`Work ${work.woNo}: มีรายการเบิกที่ใช้สิทธิ์แล้ว`, 409);
        const oldReserved = oldDetail?.lineStatus === 'RESERVED' ? money(oldDetail.commissionAmount) : money(0);
        const newReserved = money(work.commissionReservedAmount).minus(oldReserved)
          .plus(oldDetail?.lineStatus === 'RESERVED' ? calculation.commissionAmount : money(0));
        if (newReserved.lt(0) || calculateRemaining(
          calculation.commissionAmount, newReserved, work.commissionApprovedAmount, work.commissionPaidAmount,
        ).lt(oldDetail?.lineStatus === 'RESERVED' ? money(0) : calculation.commissionAmount)) {
          invalid(`Work ${work.woNo}: ยอดค่าคอมคงเหลือไม่เพียงพอ`);
        }
        if (oldDetail?.lineStatus === 'RESERVED') {
          await tx.workOrder.update({
            where: { id: work.id },
            data: { commissionReservedAmount: newReserved, commissionEntitlement: calculation.commissionAmount },
          });
        }
        const detailData = {
          workId: work.id,
          workNo: work.woNo,
          customerNameSnapshot: work.customerName,
          projectNameSnapshot: work.project,
          customerId: null,
          poAmountSnapshot: money(work.poAmount),
          minAmountSnapshot: money(work.minAmount),
          commissionBaseSnapshot: calculation.commissionBase,
          commissionRateSnapshot: calculation.commissionRate,
          commissionAmount: calculation.commissionAmount,
          lineStatus: oldDetail?.lineStatus === 'RESERVED' ? 'RESERVED' : 'DRAFT',
        };
        if (oldDetail) {
          await tx.commissionRequestDetail.update({
            where: { id: oldDetail.id },
            data: detailData,
          });
        } else {
          await tx.commissionRequestDetail.create({
            data: { ...detailData, commissionRequestId: request.id },
          });
        }
        details.push(detailData);
      }
      const total = roundMoney(details.reduce((sum, detail) => sum.plus(detail.commissionAmount), money(0)));
      const updated = await tx.commissionRequest.update({
        where: { id: request.id },
        data: { totalWork: details.length, totalCommissionAmount: total, updatedById: req.user.id, rowVersion: { increment: 1 } },
        include: { details: true, attachments: true, approvalLogs: true },
      });
      await recordAuditLog({
        entityType: 'commission_request',
        entityId: request.id,
        docNo: request.requestNo,
        action: 'commission.update',
        oldValue: request,
        newValue: updated,
        performedById: req.user.id,
        req,
      }, tx);
      return updated;
    });
    res.json(result);
  } catch (error) { next(error); }
});

router.post('/:id/submit', async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const request = await lockRequest(tx, req.params.id);
      if (req.body.rowVersion != null && Number(req.body.rowVersion) !== request.rowVersion) {
        invalid('ข้อมูลเอกสารมีการเปลี่ยนแปลง กรุณา Refresh และตรวจสอบอีกครั้ง', 409);
      }
      if (request.saleUserId !== req.user.id && req.user.role !== 'admin') invalid('เฉพาะผู้สร้างหรือผู้ดูแลจึงจะส่งอนุมัติได้', 403);
      if (!['DRAFT', 'RETURNED'].includes(request.status)) invalid(`ไม่สามารถ Submit จากสถานะ ${request.status}`);
      const flow = request.status === 'RETURNED'
        ? validateCommissionFlow(request.approvalFlowSnapshot)
        : await getCommissionFlow(tx);

      const reservedByWork = new Map();
      const workSnapshotById = new Map();
      if (!request.details.length) invalid('กรุณาเลือก Work อย่างน้อยหนึ่งรายการ');
      await lockWorks(tx, request.details.map(detail => detail.workId));
      for (const detail of request.details) {
        const rawWork = await tx.workOrder.findUnique({ where: { id: detail.workId }, include: { attachments: commissionAttachments } });
        if (!rawWork) invalid('ไม่พบ Work Order');
        const work = withWorkOrderAmounts(rawWork);
        const claimed = await tx.commissionRequestDetail.findFirst({
          where: { workId: detail.workId, commissionRequestId: { not: request.id }, ...nonCancelledCommissionRequestDetail },
        });
        if (claimed) invalid(`Work ${work.woNo}: มีรายการเบิกที่ใช้สิทธิ์แล้ว`, 409);
        if (work.salesId !== request.saleUserId) {
          invalid('Sale ต้องเป็นผู้รับสิทธิ์ของ Work นี้', 403);
        }
        const eligibleError = commissionWorkIsEligible(work);
        if (eligibleError) invalid(`${detail.workNo}: ${eligibleError}`);

        const calculation = calculateCommission(work.poAmount, work.minAmount, work.commissionRate);
        if (!money(work.poAmount).equals(detail.poAmountSnapshot)
          || !money(work.minAmount).equals(detail.minAmountSnapshot)
          || !money(work.commissionRate).equals(detail.commissionRateSnapshot)
          || !calculation.commissionAmount.equals(detail.commissionAmount)) {
          invalid('ข้อมูล Work มีการเปลี่ยนแปลง กรุณา Refresh และตรวจสอบอีกครั้ง');
        }
        const reserved = money(work.commissionReservedAmount).plus(reserveDeltaForSubmit(detail, request.status));
        const remaining = calculateRemaining(calculation.commissionAmount, reserved, work.commissionApprovedAmount, work.commissionPaidAmount);
        if (remaining.lt(money(0))) invalid(`Work ${detail.workNo}: ยอดค่าคอมคงเหลือไม่เพียงพอ`);
        reservedByWork.set(detail.workId, reserved);
        workSnapshotById.set(detail.workId, work);
      }

      for (const detail of request.details) {
        const work = workSnapshotById.get(detail.workId);
        const entitlement = calculateCommission(work.poAmount, work.minAmount, work.commissionRate).commissionAmount;
        await tx.workOrder.update({
          where: { id: detail.workId },
          data: {
            commissionEntitlement: entitlement,
            commissionReservedAmount: reservedByWork.get(detail.workId),
          },
        });
        await tx.commissionRequestDetail.update({
          where: { id: detail.id },
          data: { lineStatus: 'RESERVED' },
        });
      }

      const oldStatus = request.status;
      const updated = await tx.commissionRequest.update({
        where: { id: request.id },
        data: {
          status: 'IN_REVIEW',
          currentApprovalStep: 1,
          approvalFlowSnapshot: flow,
          approvalRoles: [...new Set(flow.flat())],
          submittedById: req.user.id,
          submittedAt: new Date(),
          updatedById: req.user.id,
          rowVersion: { increment: 1 },
        },
        include: { details: true, attachments: true, approvalLogs: true },
      });
      await tx.approvalLog.create({
        data: { docType: 'commission', commissionRequestId: request.id, approverId: req.user.id, step: 0, action: 'submit', comment: req.body.comment || null },
      });
      await recordAuditLog({
        entityType: 'commission_request',
        entityId: request.id,
        docNo: request.requestNo,
        action: 'commission.submit',
        oldValue: { status: oldStatus },
        newValue: { status: 'IN_REVIEW', currentApprovalStep: 1, approvalFlowSnapshot: flow },
        performedById: req.user.id,
        reason: req.body.comment || null,
        req,
      }, tx);
      return updated;
    });
    res.json(result);
  } catch (error) { next(error); }
});

async function actionRequest(req, res, next, action) {
  try {
    const result = await prisma.$transaction(async tx => {
      const request = await lockRequest(tx, req.params.id);
      if (!Number.isInteger(req.body.rowVersion) || req.body.rowVersion !== request.rowVersion) {
        invalid('ข้อมูลเอกสารมีการเปลี่ยนแปลง กรุณา Refresh และตรวจสอบอีกครั้ง', 409);
      }
      if ([request.saleUserId, request.createdById, request.submittedById].includes(req.user.id)) {
        invalid('ผู้ยื่นคำขอไม่สามารถอนุมัติรายการของตนเองได้', 403);
      }
      if (request.status !== 'IN_REVIEW') invalid(`สถานะเอกสารไม่อยู่ระหว่างอนุมัติ (${request.status})`);
      const flow = validateCommissionFlow(request.approvalFlowSnapshot);
      assertCommissionActionAuthorized(req.user.role, request.currentApprovalStep, action, flow);
      assertApprovalComment(action, req.body.comment);

      const oldStatus = request.status;
      const oldStep = request.currentApprovalStep;
      let newStatus = request.status;
      let newStep = oldStep;

      if (action === 'approve') {
        if (oldStep < flow.length) {
          newStep = oldStep + 1;
        } else {
          newStatus = 'APPROVED';

          await lockWorks(tx, request.details.map(detail => detail.workId));
          for (const detail of request.details) {
            await tx.workOrder.update({
              where: { id: detail.workId },
              data: {
                commissionReservedAmount: { decrement: money(detail.commissionAmount) },
                commissionApprovedAmount: { increment: money(detail.commissionAmount) },
              },
            });
            await tx.commissionRequestDetail.update({ where: { id: detail.id }, data: { lineStatus: 'APPROVED' } });
          }
        }
      } else if (action === 'return') {
        newStatus = 'RETURNED';
      } else if (action === 'reject') {
        newStatus = 'REJECTED';
        await releaseRequestReservation(tx, request.id);
      } else {
        invalid('Action ไม่ถูกต้อง');
      }

      const updated = await tx.commissionRequest.update({
        where: { id: request.id },
        data: {
          status: newStatus,
          currentApprovalStep: newStep,
          approvedAt: newStatus === 'APPROVED' ? new Date() : null,
          updatedById: req.user.id,
          rowVersion: { increment: 1 },
        },
      });
      await approvalAudit(tx, req, { ...request, status: newStatus, currentApprovalStep: newStep }, action, req.body.comment, oldStatus, oldStep);
      return updated;
    });
    res.json(result);
  } catch (error) { next(error); }
}

router.post('/:id/approve', (req, res, next) => actionRequest(req, res, next, 'approve'));
router.post('/:id/return', (req, res, next) => actionRequest(req, res, next, 'return'));
router.post('/:id/reject', (req, res, next) => actionRequest(req, res, next, 'reject'));

router.post('/:id/cancel', async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const request = await lockRequest(tx, req.params.id);
      if (request.saleUserId !== req.user.id && !['admin', 'director'].includes(req.user.role)) invalid('ไม่มีสิทธิ์ยกเลิกเอกสารของผู้อื่น', 403);
      assertCommissionTransition(request.status, 'CANCELLED');
      if (['PAID', 'ADJUSTED'].includes(request.status)) invalid('ไม่สามารถแก้ไขรายการที่จ่ายแล้วได้ กรุณาสร้าง Adjustment');

      if (['SUBMITTED', 'IN_REVIEW', 'RETURNED'].includes(request.status)) {
        await releaseRequestReservation(tx, request.id);
      }
      const updated = await tx.commissionRequest.update({
        where: { id: request.id },
        data: { status: 'CANCELLED', updatedById: req.user.id, rowVersion: { increment: 1 } },
      });
      await recordAuditLog({
        entityType: 'commission_request',
        entityId: request.id,
        docNo: request.requestNo,
        action: 'commission.cancel',
        oldValue: { status: request.status },
        newValue: { status: 'CANCELLED' },
        performedById: req.user.id,
        reason: req.body.comment || null,
        req,
      }, tx);
      return updated;
    });
    res.json(result);
  } catch (error) { next(error); }
});

router.post('/:id/payable', async (req, res, next) => {
  try {
    if (!['admin', 'director', 'admin_mgr'].includes(req.user.role)) invalid('ไม่มีสิทธิ์เปลี่ยนเป็นสถานะ Payable', 403);
    const updated = await prisma.$transaction(async tx => {
      const request = await lockRequest(tx, req.params.id);
      assertCommissionTransition(request.status, 'PAYABLE');
      const updated = await tx.commissionRequest.update({ where: { id: request.id }, data: { status: 'PAYABLE', updatedById: req.user.id, rowVersion: { increment: 1 } } });
      await recordAuditLog({
      entityType: 'commission_request',
      entityId: request.id,
      docNo: request.requestNo,
      action: 'commission.payable',
      oldValue: { status: request.status },
      newValue: { status: 'PAYABLE' },
      performedById: req.user.id,
      req,
      }, tx);
      return updated;
    });
    res.json(updated);
  } catch (error) { next(error); }
});

router.post('/:id/pay', async (req, res, next) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const access = await getAccountingAccess(req.user);
      if (!['admin', 'director', 'admin_mgr'].includes(req.user.role) && !hasAccountingPermission(access, 'ap', 'pay')) {
        invalid('ไม่มีสิทธิ์บันทึกการจ่ายคอมมิชชัน', 403);
      }
      const request = await lockRequest(tx, req.params.id);
      assertCommissionTransition(request.status, 'PAID');
      const paymentAmount = money(req.body.paymentAmount == null ? request.totalCommissionAmount : req.body.paymentAmount);
      if (paymentAmount.lte(money(0))) invalid('Payment Amount ต้องมากกว่า 0');
      if (!paymentAmount.equals(request.totalCommissionAmount)) invalid('Payment Amount ต้องเท่ากับยอดใบเบิกทั้งหมด');
      const paymentReference = String(req.body.paymentReference || '').trim();
      const paymentMethod = String(req.body.paymentMethod || '').trim();
      if (!paymentReference) invalid('กรุณาระบุ Payment Reference');
      if (!paymentMethod) invalid('กรุณาระบุ Payment Method');

      await tx.commissionPayment.create({
        data: {
          commissionRequestId: request.id,
          paymentDate: req.body.paymentDate ? new Date(req.body.paymentDate) : new Date(),
          paymentAmount,
          paymentReference,
          paymentMethod,
          paidById: req.user.id,
        },
      });

      await lockWorks(tx, request.details.map(detail => detail.workId));
      for (const detail of request.details) {
        await tx.workOrder.update({
          where: { id: detail.workId },
          data: {
            commissionApprovedAmount: { decrement: money(detail.commissionAmount) },
            commissionPaidAmount: { increment: money(detail.commissionAmount) },
          },
        });
        await tx.commissionRequestDetail.update({
          where: { id: detail.id },
          data: { paidAmount: money(detail.commissionAmount), lineStatus: 'PAID' },
        });
      }
      const updated = await tx.commissionPayment.findFirst({
        where: { commissionRequestId: request.id },
        orderBy: { paidAt: 'desc' },
      });
      await tx.commissionRequest.update({
        where: { id: request.id },
        data: { status: 'PAID', paidAt: new Date(), updatedById: req.user.id, rowVersion: { increment: 1 } },
      });
      await recordAuditLog({
        entityType: 'commission_request',
        entityId: request.id,
        docNo: request.requestNo,
        action: 'commission.pay',
        oldValue: { status: request.status },
        newValue: { status: 'PAID', paymentAmount: paymentAmount.toString(), paymentReference: req.body.paymentReference },
        performedById: req.user.id,
        req,
      }, tx);
      return updated;
    });
    res.json(result);
  } catch (error) { next(error); }
});

module.exports = router;
