const router = require('express').Router();
const { body } = require('express-validator');
const prisma = require('../lib/prisma');
const { authenticate } = require('../middleware/auth');
const { EDITABLE_APPROVAL_DOC_MESSAGE, isEditableApprovalDocStatus } = require('../lib/approvalFlowRules');
const { validate } = require('../lib/validate');
const { getPagination, paginated } = require('../lib/pagination');
const { notifyStep, notifyUser } = require('../lib/notify');
const { getFirstStep, getNextStep, getFlowSteps, getStepRoleMapping } = require('../lib/approvalFlow');
const { canManageAllQuotations, canManageAllDocs, canViewAllReports, assertQuotationAccessible } = require('../lib/roles');
const { normalizeRole } = require('../lib/roleAliases');
const { canBypassDocApproval } = require('../lib/approvalBypass');

const quotationValidators = [
  body('customerName').trim().notEmpty().withMessage('กรุณาระบุชื่อลูกค้า'),
  body('project').trim().notEmpty().withMessage('กรุณาระบุชื่อโครงการ'),
  body('validityDays').optional().isInt({ min: 0 }).withMessage('จำนวนวันต้องเป็นจำนวนเต็มไม่ติดลบ'),
  body('items').optional().isArray().withMessage('items ต้องเป็น array'),
  body('items.*.qty').optional().isFloat({ min: 0 }).withMessage('จำนวนต้องไม่ติดลบ'),
  body('items.*.materialPrice').optional().isFloat({ min: 0 }).withMessage('ราคาต้องไม่ติดลบ'),
  body('items.*.labourPrice').optional().isFloat({ min: 0 }).withMessage('ราคาต้องไม่ติดลบ'),
  body('subTotal').optional().isFloat({ min: 0 }),
  body('vat').optional().isFloat({ min: 0 }),
  body('grandTotal').optional().isFloat({ min: 0 }),
];

const INCLUDE_FULL = {
  sales: { select: { id: true, fullName: true, initials: true, email: true, phone: true, signatureText: true } },
  customer: { select: { id: true, name: true } },
  items: { orderBy: { seq: 'asc' } },
  approvalLogs: {
    include: { approver: { select: { id: true, fullName: true, role: true } } },
    orderBy: { actedAt: 'asc' },
  },
  attachments: true,
};

const MANAGER_ROLES = ['admin', 'sale_mgr', 'admin_mgr', 'director']

const SORT_FIELD_MAP = {
  quoNo: 'quoNo',
  customerName: 'customerName',
  project: 'project',
  salesId: 'salesId',
  grandTotal: 'grandTotal',
  status: 'status',
  createdAt: 'createdAt',
  updatedAt: 'updatedAt',
}

function resolveQuotationOrderBy(orderByRaw, orderDirRaw) {
  const key = String(orderByRaw || 'quoNo')
  const dir = String(orderDirRaw || '').toLowerCase() === 'asc' ? 'asc' : 'desc'
  const field = SORT_FIELD_MAP[key] || 'quoNo'
  return { [field]: dir }
}

function normalizeQuotationDetailRow(row) {
  const desc = String(row?.desc ?? '').trim()
  const qty = Number(row?.qty ?? 0) || 0
  const unit = String(row?.unit ?? '').trim()
  const materialPrice = Number(row?.materialPrice ?? 0) || 0
  const labourPrice = Number(row?.labourPrice ?? 0) || 0
  const price = materialPrice + labourPrice
  const amount = qty * price
  if (!desc && qty === 0 && !unit && materialPrice === 0 && labourPrice === 0) return null
  return { desc, qty, unit, materialPrice, labourPrice, price, amount }
}

function normalizeQuotationItem(item) {
  const qty = Number(item?.qty ?? 0) || 0
  const materialPrice = Number(item?.materialPrice ?? 0) || 0
  const labourPrice = Number(item?.labourPrice ?? 0) || 0
  const price = materialPrice + labourPrice
  const detailRows = Array.isArray(item?.detailRows)
    ? item.detailRows.map(normalizeQuotationDetailRow).filter(Boolean)
    : []
  const amount = qty * price
  return {
    desc: String(item?.desc ?? '').trim(),
    note: item?.note == null ? null : String(item.note),
    qty,
    unit: String(item?.unit ?? '').trim(),
    materialPrice,
    labourPrice,
    price,
    amount,
    detailRows,
    images: Array.isArray(item?.images) ? item.images.filter(Boolean) : [],
  }
}

function parseDetailRows(raw) {
  if (Array.isArray(raw)) return raw
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw)
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  }
  return []
}

function roundMoney(value) {
  return Math.round((Number(value) || 0) * 100) / 100
}

function calcQuotationTotals(items, specialDiscount, includeVat) {
  const subTotal = roundMoney(
    items.reduce((sum, item) => {
      const itemAmount = Number(item?.amount ?? 0) || 0
      const detailTotal = parseDetailRows(item?.detailRows).reduce((detailSum, row) => {
        const qty = Number(row?.qty ?? 0) || 0
        const materialPrice = Number(row?.materialPrice ?? 0) || 0
        const labourPrice = Number(row?.labourPrice ?? 0) || 0
        return detailSum + qty * (materialPrice + labourPrice)
      }, 0)
      return sum + itemAmount + detailTotal
    }, 0)
  )
  const discount = roundMoney(Number(specialDiscount) || 0)
  const afterDiscount = roundMoney(subTotal - discount)
  const vat = includeVat ? roundMoney(afterDiscount * 0.07) : 0
  const grandTotal = roundMoney(afterDiscount + vat)
  return { subTotal, specialDiscount: discount, vat, grandTotal }
}

function stripRevisionSuffix(docNo = '') {
  return String(docNo).replace(/-R\d+$/i, '')
}

function buildRevisionDocNo(baseNo, revisionNo) {
  return `${stripRevisionSuffix(baseNo)}-R${revisionNo}`
}

function escapeRegExp(value = '') {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildQuotationPrefix(now, user) {
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const yy = String(now.getFullYear()).slice(2)
  const initials = (user.initials || 'XX').toUpperCase()
  return {
    yy,
    prefix: `QGD-${mm}${yy}-${initials}`,
  }
}

function parseQuotationSeq(docNo, yy) {
  const baseNo = stripRevisionSuffix(docNo)
  const matched = baseNo.match(new RegExp(`^QGD-\\d{2}${escapeRegExp(yy)}-[A-Z0-9]+(\\d+)$`, 'i'))
  if (!matched) return null
  const seq = parseInt(matched[1], 10)
  return Number.isFinite(seq) ? seq : null
}

function resolveYearlyFloorFromCounters(counters, yy) {
  if (!counters || typeof counters !== 'object') return 1
  return Object.entries(counters).reduce((maxFloor, [key, value]) => {
    const matchedYear = (/^\d{4}$/.test(key) && key.endsWith(yy)) || (/^\d{2}$/.test(key) && key === yy)
    if (!matchedYear) return maxFloor
    const n = Number(value)
    if (!Number.isFinite(n) || n < 1) return maxFloor
    return Math.max(maxFloor, n)
  }, 1)
}

async function getSeedLastSeqForSaleYear(user, yy) {
  const [yearQuotations, freshUser] = await Promise.all([
    prisma.quotation.findMany({
      where: {
        salesId: user.id,
        quoNo: { contains: `-${yy}-` },
      },
      select: { quoNo: true },
    }),
    prisma.user.findUnique({ where: { id: user.id }, select: { docCounters: true } }),
  ])

  const dbSeq = yearQuotations.reduce((maxSeq, row) => {
    const seq = parseQuotationSeq(row.quoNo, yy)
    if (!Number.isFinite(seq)) return maxSeq
    return Math.max(maxSeq, seq)
  }, 0)

  const yearlyFloor = resolveYearlyFloorFromCounters(freshUser?.docCounters, yy)
  return Math.max(dbSeq, yearlyFloor - 1)
}

async function createQuotationWithCounter(req, data, include, maxAttempts = 30) {
  const now = new Date()
  const { yy, prefix } = buildQuotationPrefix(now, req.user)
  const seedLastSeq = await getSeedLastSeqForSaleYear(req.user, yy)

  return prisma.$transaction(async (tx) => {
    await tx.quotationCounter.upsert({
      where: { salesId_yy: { salesId: req.user.id, yy } },
      create: {
        salesId: req.user.id,
        yy,
        lastSeq: seedLastSeq,
      },
      update: {},
      select: { id: true },
    })

    let lastError = null
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const counter = await tx.quotationCounter.update({
        where: { salesId_yy: { salesId: req.user.id, yy } },
        data: { lastSeq: { increment: 1 } },
        select: { lastSeq: true },
      })
      const quoNo = `${prefix}${String(counter.lastSeq).padStart(3, '0')}`
      try {
        return await tx.quotation.create({
          data: {
            ...data,
            quoNo,
          },
          include,
        })
      } catch (error) {
        lastError = error
        if (error.code !== 'P2002') throw error
      }
    }

    throw lastError || new Error('Failed to allocate quotation number')
  }, {
    isolationLevel: 'Serializable',
  })
}

async function ensureCustomerBelongsToSales(req, customerId) {
  if (!customerId || MANAGER_ROLES.includes(req.user.role)) return
  const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true, salesId: true } })
  if (!customer || customer.salesId !== req.user.id) {
    const error = new Error('Forbidden customer')
    error.status = 403
    throw error
  }
}

async function assertQuotationAccessibleWithBypass(req, quotation) {
  if (await canBypassDocApproval('quotation', req.user.role)) return;
  assertQuotationAccessible(req, quotation);
}

async function canReadQuotationViaLinkedWorkOrder(req, quotationId) {
  if (!quotationId) return false;
  if (await canBypassDocApproval('workOrder', req.user.role)) return true;

  const role = normalizeRole(req.user.role);
  const workOrders = await prisma.workOrder.findMany({
    where: {
      quotationId,
      active: true,
      status: { not: 'cancelled' },
    },
    select: {
      id: true,
      salesId: true,
      status: true,
      approvalStep: true,
      approvalLogs: {
        where: {
          approverId: req.user.id,
          action: { in: ['approve', 'reject'] },
        },
        select: { id: true },
        take: 1,
      },
    },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
    take: 30,
  });

  if (workOrders.length === 0) return false;

  const { stepRole } = await getStepRoleMapping();
  for (const wo of workOrders) {
    if (canManageAllDocs(req.user.role) || wo.salesId === req.user.id) return true;

    if (wo.status === 'pending') {
      const requiredRole = normalizeRole(stepRole[wo.approvalStep]);
      if (requiredRole && requiredRole === role) return true;
    }

    if (Array.isArray(wo.approvalLogs) && wo.approvalLogs.length > 0) return true;
  }

  return false;
}

async function assertQuotationReadableForApproval(req, quotation) {
  if (await canBypassDocApproval('quotation', req.user.role)) return;
  if (canManageAllQuotations(req.user.role) || quotation.salesId === req.user.id) return;

  const readableViaWorkOrder = await canReadQuotationViaLinkedWorkOrder(req, quotation.id);
  if (readableViaWorkOrder) return;

  const error = new Error('ไม่มีสิทธิ์เข้าถึงใบเสนอราคานี้');
  error.status = 403;
  throw error;
}

async function assertQuotationCurrentApprover(req, quotation) {
  if (await canBypassDocApproval('quotation', req.user.role)) return;

  const { stepRole } = await getStepRoleMapping();
  const requiredRole = normalizeRole(stepRole[quotation.approvalStep]);
  const actorRole = normalizeRole(req.user.role);

  if (!requiredRole || requiredRole !== actorRole) {
    const error = new Error('ไม่มีสิทธิ์อนุมัติรายการนี้');
    error.status = 403;
    throw error;
  }

  if (Number(quotation.approvalStep) === 1 && quotation.salesId === req.user.id) {
    const error = new Error('ผู้สร้างเอกสารไม่สามารถอนุมัติขั้น Sales ได้');
    error.status = 403;
    throw error;
  }
}

function assertQuotationDuplicateAllowed(req, quotation) {
  const actorRole = normalizeRole(req.user.role)
  const isSalesOwner = actorRole === 'sales' && quotation.salesId === req.user.id
  if (isSalesOwner) return

  const error = new Error('เฉพาะ Sale เจ้าของใบเสนอราคาเท่านั้นที่ทำสำเนาได้')
  error.status = 403
  throw error
}

// GET /api/quotations
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { status, salesId, q, active, forReport, orderBy, orderDir } = req.query;
    const where = {};
    if (status) where.status = status;
    if (salesId) where.salesId = salesId;
    if (active !== undefined) where.active = active === 'true';
    else where.active = true;
    if (q) where.OR = [
      { quoNo: { contains: q, mode: 'insensitive' } },
      { project: { contains: q, mode: 'insensitive' } },
      { customerName: { contains: q, mode: 'insensitive' } },
    ];
    const isReportQuery = ['1', 'true', 'yes'].includes(String(forReport || '').toLowerCase());
    const canSeeAllForReports = isReportQuery ? await canViewAllReports(req.user.role) : false;
    const canBypass = await canBypassDocApproval('quotation', req.user.role);
    const sort = resolveQuotationOrderBy(orderBy, orderDir)

    // Sales only sees their own quotations (unless manager+ or report viewers in report scope)
    if (!canManageAllQuotations(req.user.role) && !canSeeAllForReports && !canBypass) {
      where.salesId = req.user.id;
    }
    const listInclude = {
      sales: { select: { id: true, fullName: true, phone: true } },
      items: { orderBy: { seq: 'asc' } },
    };
    const pg = getPagination(req.query);
    if (pg) {
      const [data, total] = await prisma.$transaction([
        prisma.quotation.findMany({ where, include: listInclude, orderBy: sort, skip: pg.skip, take: pg.take }),
        prisma.quotation.count({ where }),
      ]);
      return res.json(paginated(data, total, pg));
    }
    const list = await prisma.quotation.findMany({
      where,
      include: listInclude,
      orderBy: sort,
    });
    res.json(list);
  } catch (e) { next(e); }
});

// GET /api/quotations/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    const item = await prisma.quotation.findUniqueOrThrow({
      where: { id: req.params.id },
      include: INCLUDE_FULL,
    });
    await assertQuotationReadableForApproval(req, item);
    res.json(item);
  } catch (e) { next(e); }
});

// GET /api/quotations/:id/pdf  — server-side PDF (cross-OS consistent)
router.get('/:id/pdf', authenticate, async (req, res, next) => {
  try {
    const { renderUrlToPdf, getUiBaseUrl } = require('../lib/pdf');
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const uiBase = getUiBaseUrl(req);
    const url = `${uiBase}/print/quotation/${req.params.id}?token=${encodeURIComponent(token)}`;
    const item = await prisma.quotation.findUniqueOrThrow({ where: { id: req.params.id }, select: { quoNo: true, salesId: true } });
    await assertQuotationReadableForApproval(req, item);
    const pdf = await renderUrlToPdf(url);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${item.quoNo || 'quotation'}.pdf"`);
    res.send(pdf);
  } catch (e) { next(e); }
});

// POST /api/quotations
router.post('/', authenticate, quotationValidators, validate, async (req, res, next) => {
  try {
    const {
      customerName, customerId, attn, project, address, tel, customerHp,
      conditionTerm, validityDays, leadTime, paymentTerm,
      items = [], subTotal, specialDiscount, vat, grandTotal, remark,
    } = req.body;
    if (!project || !customerName) {
      return res.status(400).json({ message: 'project, customerName required' });
    }
    await ensureCustomerBelongsToSales(req, customerId)
    const quo = await createQuotationWithCounter(req, {
      customerName, customerId: customerId || null, attn, project, address, tel, customerHp,
      conditionTerm, validityDays: validityDays || 30, leadTime, paymentTerm,
      subTotal: subTotal || 0, specialDiscount: specialDiscount || 0, vat: vat || 0, grandTotal: grandTotal || 0,
      remark, salesId: req.user.id, status: 'draft', active: true, revisionNo: 0,
      items: {
        create: items.map((it, i) => ({
          seq: i,
          ...normalizeQuotationItem(it),
        })),
      },
    }, INCLUDE_FULL);
    res.status(201).json(quo);
  } catch (e) { next(e); }
});

// POST /api/quotations/:id/revise
router.post('/:id/revise', authenticate, async (req, res, next) => {
  try {
    const source = await prisma.quotation.findUniqueOrThrow({
      where: { id: req.params.id },
      include: { items: { orderBy: { seq: 'asc' } } },
    })
    assertQuotationAccessible(req, source)

    if (source.status !== 'approved') {
      return res.status(400).json({ message: 'ทำ Revision ได้เฉพาะใบเสนอราคาที่อนุมัติแล้วเท่านั้น' })
    }
    if (!source.active) {
      return res.status(400).json({ message: 'ใบเสนอราคานี้ไม่ใช่ฉบับที่ active ล่าสุด' })
    }

    const rootId = source.rootQuotationId || source.id
    const revisionNo = (source.revisionNo || 0) + 1
    const revisedNo = buildRevisionDocNo(source.quoNo, revisionNo)

    const revised = await prisma.$transaction(async (tx) => {
      await tx.quotation.update({ where: { id: source.id }, data: { active: false } })

      return tx.quotation.create({
        data: {
          quoNo: revisedNo,
          active: true,
          revisionNo,
          rootQuotationId: rootId,
          salesId: source.salesId,
          customerId: source.customerId,
          customerName: source.customerName,
          attn: source.attn,
          project: source.project,
          address: source.address,
          tel: source.tel,
          customerHp: source.customerHp,
          conditionTerm: source.conditionTerm,
          validityDays: source.validityDays,
          leadTime: source.leadTime,
          paymentTerm: source.paymentTerm,
          subTotal: source.subTotal,
          specialDiscount: source.specialDiscount,
          vat: source.vat,
          grandTotal: source.grandTotal,
          remark: source.remark,
          status: 'draft',
          approvalStep: 0,
          items: {
            create: source.items.map((it) => ({
              seq: it.seq,
              ...normalizeQuotationItem(it),
            })),
          },
        },
        include: INCLUDE_FULL,
      })
    })

    res.status(201).json(revised)
  } catch (e) { next(e) }
})

// POST /api/quotations/:id/duplicate
router.post('/:id/duplicate', authenticate, async (req, res, next) => {
  try {
    const source = await prisma.quotation.findUniqueOrThrow({
      where: { id: req.params.id },
      include: { items: { orderBy: { seq: 'asc' } } },
    })
    assertQuotationDuplicateAllowed(req, source)

    const normalizedItems = source.items.map((it) => normalizeQuotationItem(it))
    const includeVat = Number(source.vat ?? 0) !== 0
    const totals = calcQuotationTotals(normalizedItems, source.specialDiscount, includeVat)

    const duplicated = await createQuotationWithCounter(req, {
      salesId: req.user.id,
      customerId: null,
      customerName: '',
      attn: '',
      project: source.project,
      address: '',
      tel: '',
      customerHp: '',
      conditionTerm: source.conditionTerm,
      validityDays: source.validityDays || 30,
      leadTime: source.leadTime,
      paymentTerm: source.paymentTerm,
      subTotal: totals.subTotal,
      specialDiscount: totals.specialDiscount,
      vat: totals.vat,
      grandTotal: totals.grandTotal,
      remark: source.remark,
      status: 'draft',
      active: true,
      revisionNo: 0,
      approvalStep: 0,
      items: {
        create: normalizedItems.map((it, i) => ({
          seq: i,
          ...it,
        })),
      },
    }, INCLUDE_FULL)

    res.status(201).json(duplicated)
  } catch (e) { next(e) }
})

// PUT /api/quotations/:id
router.put('/:id', authenticate, quotationValidators, validate, async (req, res, next) => {
  try {
    const existing = await prisma.quotation.findUniqueOrThrow({ where: { id: req.params.id } });
    if (existing.salesId !== req.user.id && !canManageAllQuotations(req.user.role)) {
      return res.status(403).json({ message: 'ไม่มีสิทธิ์แก้ไขเอกสารของผู้อื่น' });
    }
    if (!isEditableApprovalDocStatus(existing.status)) {
      return res.status(400).json({ message: EDITABLE_APPROVAL_DOC_MESSAGE });
    }
    const {
      customerName, customerId, attn, project, address, tel, customerHp,
      conditionTerm, validityDays, leadTime, paymentTerm,
      items = [], subTotal, specialDiscount, vat, grandTotal, remark,
    } = req.body;
    await ensureCustomerBelongsToSales(req, customerId)
    // Delete old items and recreate atomically
    const quo = await prisma.$transaction(async (tx) => {
      await tx.quotationItem.deleteMany({ where: { quotationId: req.params.id } });
      return tx.quotation.update({
        where: { id: req.params.id },
        data: {
          customerName, customerId: customerId || null, attn, project, address, tel, customerHp,
          conditionTerm, validityDays, leadTime, paymentTerm,
          subTotal: subTotal || 0, specialDiscount: specialDiscount || 0, vat: vat || 0, grandTotal: grandTotal || 0,
          remark,
          items: {
            create: items.map((it, i) => ({
              seq: i,
              ...normalizeQuotationItem(it),
            })),
          },
        },
        include: INCLUDE_FULL,
      });
    });
    res.json(quo);
  } catch (e) { next(e); }
});

// POST /api/quotations/:id/submit  (draft/rejected → approved directly, no approval flow)
router.post('/:id/submit', authenticate, async (req, res, next) => {
  try {
    const quo = await prisma.quotation.findUniqueOrThrow({ where: { id: req.params.id } });
    await assertQuotationAccessibleWithBypass(req, quo);
    if (!['draft', 'rejected'].includes(quo.status)) return res.status(400).json({ message: 'ส่งได้เฉพาะ Draft หรือ Rejected เท่านั้น' });
    const firstStep = await getFirstStep('quotation');
    let resumeStep = firstStep;
    if (quo.status === 'rejected') {
      const steps = await getFlowSteps('quotation');
      const currentStep = Number(quo.approvalStep);
      if (steps.includes(currentStep)) {
        resumeStep = currentStep;
      }
    }
    // If no approval steps configured, auto-approve immediately
    const autoApprove = resumeStep === null;
    const updated = await prisma.quotation.update({
      where: { id: req.params.id },
      data: { status: autoApprove ? 'approved' : 'pending', approvalStep: resumeStep ?? 0 },
      include: INCLUDE_FULL,
    });
    await prisma.approvalLog.create({
      data: {
        docType: 'quotation', quotationId: quo.id,
        approverId: req.user.id, step: 0,
        action: autoApprove ? 'approve' : 'submit',
        comment: req.body.comment || (autoApprove ? 'อนุมัติอัตโนมัติ' : 'ส่งเอกสารเข้าอนุมัติ'),
      },
    });
    if (!autoApprove) {
      await notifyStep(resumeStep, `ใบเสนอราคา ${quo.quoNo} รอการอนุมัติจากคุณ`, { excludeUserId: req.user.id }).catch(() => {});
    }
    res.json(updated);
  } catch (e) { next(e); }
});

// POST /api/quotations/:id/approve
router.post('/:id/approve', authenticate, async (req, res, next) => {
  try {
    const quo = await prisma.quotation.findUniqueOrThrow({ where: { id: req.params.id } });
    if (quo.status !== 'pending') return res.status(400).json({ message: 'Not pending' });
    await assertQuotationCurrentApprover(req, quo);
    const nextStep = await getNextStep('quotation', quo.approvalStep);
    const newStatus = nextStep === null ? 'approved' : 'pending';
    const updated = await prisma.quotation.update({
      where: { id: req.params.id },
      data: { approvalStep: nextStep ?? quo.approvalStep, status: newStatus },
    });
    await prisma.approvalLog.create({
      data: {
        docType: 'quotation', quotationId: quo.id,
        approverId: req.user.id, step: quo.approvalStep,
        action: 'approve', comment: req.body.comment || '',
      },
    });
    if (newStatus === 'approved') {
      await notifyUser(quo.salesId, `ใบเสนอราคา ${quo.quoNo} ได้รับการอนุมัติแล้ว`).catch(() => {});
    } else {
      await notifyStep(nextStep, `ใบเสนอราคา ${quo.quoNo} รอการอนุมัติจากคุณ`, { excludeUserId: req.user.id }).catch(() => {});
    }
    res.json(updated);
  } catch (e) { next(e); }
});

// POST /api/quotations/:id/reject
router.post('/:id/reject', authenticate, async (req, res, next) => {
  try {
    const quo = await prisma.quotation.findUniqueOrThrow({ where: { id: req.params.id } });
    if (quo.status !== 'pending') return res.status(400).json({ message: 'Not pending' });
    await assertQuotationCurrentApprover(req, quo);
    const updated = await prisma.$transaction(async (tx) => {
      await tx.approvalLog.deleteMany({
        where: {
          docType: 'quotation',
          quotationId: quo.id,
          action: 'approve',
        },
      });

      const rejected = await tx.quotation.update({
        where: { id: req.params.id },
        data: { status: 'rejected' },
      });

      await tx.approvalLog.create({
        data: {
          docType: 'quotation', quotationId: quo.id,
          approverId: req.user.id, step: quo.approvalStep,
          action: 'reject', comment: req.body.comment || '',
        },
      });

      return rejected;
    });
    await notifyUser(quo.salesId, `ใบเสนอราคา ${quo.quoNo} ถูกปฏิเสธ`).catch(() => {});
    res.json(updated);
  } catch (e) { next(e); }
});

// DELETE /api/quotations/:id
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    const quo = await prisma.quotation.findUniqueOrThrow({ where: { id: req.params.id } });
    await assertQuotationAccessibleWithBypass(req, quo);
    if (quo.status === 'approved') return res.status(400).json({ message: 'Cannot delete approved quotation' });
    await prisma.quotation.update({ where: { id: req.params.id }, data: { status: 'cancelled' } });
    res.json({ message: 'Quotation cancelled' });
  } catch (e) { next(e); }
});

module.exports = router;
module.exports.assertQuotationReadableForApproval = assertQuotationReadableForApproval;
