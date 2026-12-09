const router = require('express').Router();
const { body } = require('express-validator');
const prisma = require('../lib/prisma');
const { parseBangkokDate } = require('../lib/timezone');
const { authenticate } = require('../middleware/auth');
const { validate } = require('../lib/validate');
const { getPagination, paginated } = require('../lib/pagination');
const { EDITABLE_APPROVAL_DOC_MESSAGE, isEditableApprovalDocStatus } = require('../lib/approvalFlowRules');
const { notifyStep, notifyUser } = require('../lib/notify');
const { getFirstStep, getNextStep, getStepRoleMapping } = require('../lib/approvalFlow');
const { normalizeRole, expandRoleAliases } = require('../lib/roleAliases');
const {
  canManageAllDocs,
  canDeleteOthersDocs,
  canManageApprovedWorkOrderAttachments,
  assertQuotationAccessible,
} = require('../lib/roles');
const { canBypassDocApproval } = require('../lib/approvalBypass');

const WO_APPROVED_NOTIFY_KEY = 'workOrderApprovedNotify';
const WO_CLOSE_ACCESS_KEY = 'workOrderCloseAccess';
const DEFAULT_WO_CLOSE_ACCESS = {
  roles: ['admin'],
  userIds: [],
};
const PO_REQUIREMENTS = new Set(['required', 'not_required']);
const NO_PO_REASONS = new Set(['free_service', 'sample', 'warranty', 'free_repair', 'internal', 'customer_support', 'other']);
const ISSUE_STATUSES = new Set(['none', 'blocked', 'resolved']);
const QUOTATION_NOTE_META_TOKEN = '__QO_NOTE_META__';
const TEAM_CHECKLIST_KEYS = [
  'team_delivery_only',
  'team_floor',
  'team_factory2',
  'team_install',
  'team_door',
  'team_contractor',
];

const workOrderValidators = [
  body('project').trim().notEmpty().withMessage('กรุณาระบุชื่อโครงการ'),
  body('customerName').trim().notEmpty().withMessage('กรุณาระบุชื่อลูกค้า'),
  body('handOverJobId').optional({ nullable: true }).isString().withMessage('รูปแบบ handOverJobId ไม่ถูกต้อง'),
  body('qcDate').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('รูปแบบวันที่ไม่ถูกต้อง'),
  body('installDate').optional({ nullable: true, checkFalsy: true }).isISO8601().withMessage('รูปแบบวันที่ไม่ถูกต้อง'),
  body('items').optional().isArray().withMessage('items ต้องเป็น array'),
];

const INCLUDE_FULL = {
  sales: { select: { id: true, fullName: true, initials: true, signatureText: true } },
  quotation: {
    select: {
      id: true, quoNo: true,
      items: { orderBy: { seq: 'asc' } },
    },
  },
  approvalLogs: {
    include: { approver: { select: { id: true, fullName: true, role: true, signatureText: true } } },
    orderBy: { actedAt: 'asc' },
  },
  handOverJobs: {
    select: {
      id: true,
      hoNo: true,
      quotationId: true,
      workOrderId: true,
      project: true,
      status: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  },
  attachments: true,
  closeLogs: {
    include: { user: { select: { id: true, fullName: true, role: true } } },
    orderBy: { closedAt: 'desc' },
  },
  issueLogs: {
    include: { user: { select: { id: true, fullName: true, role: true } } },
    orderBy: { createdAt: 'desc' },
  },
};

function stripRevisionSuffix(docNo = '') {
  return String(docNo).replace(/-R\d+$/i, '')
}

function buildRevisionDocNo(baseNo, revisionNo) {
  return `${stripRevisionSuffix(baseNo)}-R${revisionNo}`
}

function createHttpError(status, message) {
  const error = new Error(message)
  error.status = status
  return error
}

async function getDocNumberFloor(prefix) {
  const settings = await prisma.settings.findUnique({
    where: { id: 'main' },
    select: { approvalFlowConfig: true },
  });
  const cfg = settings?.approvalFlowConfig;
  const floors = (cfg && typeof cfg === 'object' && cfg.docNoFloors && typeof cfg.docNoFloors === 'object')
    ? cfg.docNoFloors
    : {};
  const floor = Number(floors[prefix]);
  return Number.isFinite(floor) && floor > 0 ? Math.floor(floor) : 1;
}

async function nextWorkOrderBaseNo() {
  const yy = String(new Date().getFullYear()).slice(2);
  const prefix = `WO${yy}`;
  const lastWO = await prisma.workOrder.findFirst({
    where: { woNo: { startsWith: prefix } },
    orderBy: { woNo: 'desc' },
  });
  const dbSeq = lastWO ? (parseInt(stripRevisionSuffix(lastWO.woNo).replace(prefix, ''), 10) || 0) : 0;
  const floor = await getDocNumberFloor(prefix);
  const seq = Math.max(dbSeq + 1, floor);
  return `${prefix}${String(seq).padStart(3, '0')}`;
}

function normalizeOptionalId(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const normalized = String(value).trim();
  return normalized ? normalized : null;
}

function stripQuotationNoteMeta(note) {
  const raw = String(note ?? '');
  const tokenIndex = raw.indexOf(QUOTATION_NOTE_META_TOKEN);
  return tokenIndex < 0 ? raw : raw.slice(0, tokenIndex).replace(/[\n\r\s]*$/, '');
}

function normalizeQuotationIds(quotationIds, quotationId) {
  const values = Array.isArray(quotationIds) ? quotationIds : [quotationId]
  return [...new Set(values.filter(value => value !== undefined && value !== null && value !== '').map(String))]
}

function withQuotationIds(item) {
  const quotationIds = (item.quotationLinks || []).map(link => link.quotationId || link.quotation?.id).filter(Boolean)
  return { ...item, quotationIds: quotationIds.length ? quotationIds : (item.quotationId ? [item.quotationId] : []) }
}

async function syncWorkOrderQuotations(workOrderId, quotationIds, tx = prisma) {
  await tx.workOrderQuotation.deleteMany({ where: { workOrderId } })
  if (quotationIds.length > 0) {
    await tx.workOrderQuotation.createMany({
      data: quotationIds.map(quotationId => ({ workOrderId, quotationId })),
      skipDuplicates: true,
    })
  }
}

function normalizeWorkOrderTracking(input = {}, fallback = {}) {
  const poRequirement = PO_REQUIREMENTS.has(String(input.poRequirement || ''))
    ? String(input.poRequirement)
    : String(fallback.poRequirement || 'required');
  const noPoReason = input.noPoReason === undefined ? (fallback.noPoReason || null) : (String(input.noPoReason || '').trim() || null);
  const noPoRemark = input.noPoRemark === undefined ? (fallback.noPoRemark || null) : (String(input.noPoRemark || '').trim() || null);
  if (poRequirement === 'not_required' && !NO_PO_REASONS.has(noPoReason || '')) {
    const error = new Error('กรุณาระบุเหตุผลที่ไม่ต้องมี PO');
    error.status = 400;
    throw error;
  }
  if (poRequirement === 'not_required' && noPoReason === 'other' && !noPoRemark) {
    const error = new Error('กรุณาระบุรายละเอียดเหตุผลที่ไม่ต้องมี PO');
    error.status = 400;
    throw error;
  }
  const issueStatus = ISSUE_STATUSES.has(String(input.issueStatus || ''))
    ? String(input.issueStatus)
    : String(fallback.issueStatus || 'none');
  const issueType = input.issueType === undefined ? (fallback.issueType || null) : (String(input.issueType || '').trim() || null);
  const issueDetail = input.issueDetail === undefined ? (fallback.issueDetail || null) : (String(input.issueDetail || '').trim() || null);
  if (issueStatus === 'blocked' && (!issueType || !issueDetail)) {
    const error = new Error('กรุณาระบุประเภทและรายละเอียดปัญหา');
    error.status = 400;
    throw error;
  }
  return {
    dueDate: input.dueDate === undefined ? (fallback.dueDate || null) : parseBangkokDate(input.dueDate),
    poRequirement,
    noPoReason,
    noPoRemark,
    issueStatus,
    issueType,
    issueDetail,
    issueOwner: input.issueOwner === undefined ? (fallback.issueOwner || null) : (String(input.issueOwner || '').trim() || null),
    issueExpectedAt: input.issueExpectedAt === undefined ? (fallback.issueExpectedAt || null) : parseBangkokDate(input.issueExpectedAt),
    issueBlockedAt: issueStatus === 'blocked'
      ? (fallback.issueStatus === 'blocked' && fallback.issueBlockedAt ? fallback.issueBlockedAt : new Date())
      : (input.issueBlockedAt === undefined ? (fallback.issueBlockedAt || null) : parseBangkokDate(input.issueBlockedAt)),
    issueResolvedAt: issueStatus === 'resolved'
      ? (fallback.issueResolvedAt || new Date())
      : (input.issueResolvedAt === undefined ? (fallback.issueResolvedAt || null) : parseBangkokDate(input.issueResolvedAt)),
  };
}

function buildOptionalRelationUpdate(id) {
  if (id === undefined) return undefined;
  return id ? { connect: { id } } : { disconnect: true };
}

function normalizeDocChecklist(input, fallback = {}, canEditTeamChecklist = false) {
  const source = input && typeof input === 'object' ? input : {};
  const next = { ...fallback };

  for (const [key, value] of Object.entries(source)) {
    if (TEAM_CHECKLIST_KEYS.includes(key) && !canEditTeamChecklist) continue;
    next[key] = Boolean(value);
  }

  if (!canEditTeamChecklist) {
    for (const key of TEAM_CHECKLIST_KEYS) {
      if (!(key in next)) next[key] = Boolean(fallback[key] ?? false);
    }
  }

  return next;
}

function normalizeWorkOrderItems(items) {
  if (!Array.isArray(items)) return [];

  const WORKORDER_NOTE_META_SEPARATOR = '\n\n__WO_NOTE_META__\n\n';
  const WORKORDER_NOTE_META_TOKEN = '__WO_NOTE_META__';

  const sanitizeWorkOrderText = (value, options = {}) => {
    const trim = options.trim !== false;
    const raw = String(value ?? '');
    const unescaped = raw
      .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/\\x([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/[\u00A0\u2007\u202F]/g, ' ');
    // Keep newline/tab characters so metadata delimiters and multiline notes survive.
    const normalized = unescaped.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    return trim ? normalized.trim() : normalized;
  };

  const parseWorkOrderNote = (rawNote) => {
    const note = sanitizeWorkOrderText(rawNote, { trim: false });
    if (!note.includes(WORKORDER_NOTE_META_TOKEN)) {
      return { detailNote: note, noteBlocks: [] };
    }

    const tokenIndex = note.indexOf(WORKORDER_NOTE_META_TOKEN);
    const detailNote = note.slice(0, tokenIndex).replace(/[\n\r\s]*$/, '');
    const rawMeta = note
      .slice(tokenIndex + WORKORDER_NOTE_META_TOKEN.length)
      .replace(/^[\n\r\s]*/, '');
    try {
      const parsed = JSON.parse(rawMeta || '{}');
      const noteBlocks = Array.isArray(parsed?.noteBlocks)
        ? parsed.noteBlocks.map((block) => sanitizeWorkOrderText(block, { trim: false }))
        : [];
      return { detailNote, noteBlocks, detailBeforeNote: parsed?.detailBeforeNote === true };
    } catch {
      return { detailNote: note, noteBlocks: [] };
    }
  };

  const stringifyWorkOrderNote = (normalizedDetailRows, noteBlocks, detailBeforeNote) => {
    const detailNote = normalizedDetailRows.map((row) => row.desc).join('\n');
    if (noteBlocks.length === 0 && !detailBeforeNote) return detailNote;
    const meta = {};
    if (noteBlocks.length > 0) meta.noteBlocks = noteBlocks;
    if (detailBeforeNote) meta.detailBeforeNote = true;
    return `${detailNote}${WORKORDER_NOTE_META_SEPARATOR}${JSON.stringify(meta)}`;
  };

  const normalizeDetailRows = (rows) => {
    if (!Array.isArray(rows)) return [];
    return rows
      .map((row) => {
        const desc = sanitizeWorkOrderText(row?.desc);
        const qtyRaw = row?.qty;
        const qty = qtyRaw === '' || qtyRaw == null ? null : Number(qtyRaw);
        const unit = sanitizeWorkOrderText(row?.unit);
        return {
          desc,
          qty: Number.isFinite(qty) ? qty : null,
          unit,
        };
      })
      .filter((row) => row.desc || row.qty != null || row.unit);
  };

  const fallbackDetailRowsFromNote = (note) => parseWorkOrderNote(note).detailNote
    .split('\n')
    .map((line) => sanitizeWorkOrderText(line))
    .filter(Boolean)
    .map((desc) => ({ desc, qty: null, unit: '' }));

  return items
    .map((item, index) => {
      const desc = sanitizeWorkOrderText(item?.desc);
      if (!desc) return null;
      const qtyRaw = Number(item?.qty);
      const qty = Number.isFinite(qtyRaw) ? qtyRaw : 0;
      const unit = sanitizeWorkOrderText(item?.unit);
      const note = stripQuotationNoteMeta(item?.note == null ? '' : sanitizeWorkOrderText(item.note, { trim: false }));
      const noteInfo = parseWorkOrderNote(note);
      const images = Array.isArray(item?.images)
        ? item.images.map(v => sanitizeWorkOrderText(v)).filter(Boolean)
        : [];
      const detailRows = normalizeDetailRows(item?.detailRows);
      const normalizedDetailRows = detailRows.length > 0 ? detailRows : fallbackDetailRowsFromNote(note);
      return {
        seq: Number.isFinite(Number(item?.seq)) ? Number(item.seq) : index,
        desc,
        note: stringifyWorkOrderNote(normalizedDetailRows, noteInfo.noteBlocks, noteInfo.detailBeforeNote),
        detailRows: normalizedDetailRows,
        qty,
        unit,
        images,
      };
    })
    .filter(Boolean);
}

async function getQuotationItemsSnapshot(quotationId) {
  if (!quotationId) return [];
  const quotation = await prisma.quotation.findUnique({
    where: { id: quotationId },
    select: {
      items: {
        select: { seq: true, desc: true, note: true, detailRows: true, qty: true, unit: true, images: true },
        orderBy: { seq: 'asc' },
      },
    },
  });
  if (!quotation?.items?.length) return [];
  return quotation.items.map((item, index) => ({
    seq: Number.isFinite(Number(item.seq)) ? Number(item.seq) : index,
    desc: String(item.desc ?? ''),
    note: stripQuotationNoteMeta(item.note),
    detailRows: Array.isArray(item.detailRows)
      ? item.detailRows.map((row) => ({
          desc: String(row?.desc ?? ''),
          qty: row?.qty == null || row.qty === '' ? null : Number(row.qty),
          unit: String(row?.unit ?? ''),
        })).filter((row) => row.desc || row.qty != null || row.unit)
      : [],
    qty: Number(item.qty ?? 0),
    unit: String(item.unit ?? ''),
    images: Array.isArray(item.images) ? item.images : [],
  }));
}

async function loadAttachmentBytes(att) {
  const fileUrl = att.fileUrl || '';
  if (/^https?:\/\//i.test(fileUrl)) {
    const resp = await fetch(fileUrl);
    if (!resp.ok) throw new Error(`fetch failed ${resp.status}`);
    return Buffer.from(await resp.arrayBuffer());
  }
  const path = require('path');
  const fs = require('fs/promises');
  return fs.readFile(path.join(__dirname, '../../uploads', att.filename));
}

async function appendPdfAttachments(basePdf, attachments) {
  const pdfAtts = (attachments || []).filter(a => a.mimeType === 'application/pdf');
  if (pdfAtts.length === 0) return basePdf;
  const { PDFDocument } = require('pdf-lib');
  let merged;
  try {
    merged = await PDFDocument.load(basePdf);
  } catch {
    return basePdf;
  }
  for (const att of pdfAtts) {
    try {
      const bytes = await loadAttachmentBytes(att);
      const src = await PDFDocument.load(bytes);
      const copied = await merged.copyPages(src, src.getPageIndices());
      copied.forEach(p => merged.addPage(p));
    } catch {
      // skip unreadable / encrypted PDF attachment
    }
  }
  return Buffer.from(await merged.save());
}

async function mergePdfBuffers(buffers) {
  const validBuffers = (buffers || []).filter(b => Buffer.isBuffer(b) && b.length > 0);
  if (validBuffers.length === 0) return Buffer.alloc(0);
  if (validBuffers.length === 1) return validBuffers[0];

  const { PDFDocument } = require('pdf-lib');
  const merged = await PDFDocument.create();
  for (const pdfBuffer of validBuffers) {
    try {
      const src = await PDFDocument.load(pdfBuffer);
      const copied = await merged.copyPages(src, src.getPageIndices());
      copied.forEach(page => merged.addPage(page));
    } catch {
      // Skip unreadable buffers and continue merging the remaining PDFs.
    }
  }
  return Buffer.from(await merged.save());
}

async function ensureQuotationAccessible(req, quotationId) {
  if (!quotationId) return;
  const quotation = await prisma.quotation.findUnique({
    where: { id: quotationId },
    select: { id: true, salesId: true },
  });
  if (!quotation) {
    const error = new Error('ไม่พบใบเสนอราคาที่อ้างอิง');
    error.status = 400;
    throw error;
  }
  assertQuotationAccessible(req, quotation);
}

async function ensureHandOverSelectable(quotationId, handOverJobId, currentWorkOrderId) {
  if (!handOverJobId) return null;

  const handover = await prisma.handOverJob.findUnique({
    where: { id: handOverJobId },
    select: { id: true, quotationId: true, workOrderId: true },
  });

  if (!handover) {
    const error = new Error('ไม่พบเอกสารส่งมอบงานที่เลือก');
    error.status = 400;
    throw error;
  }

  if (quotationId && handover.quotationId && handover.quotationId !== quotationId) {
    const error = new Error('เอกสารส่งมอบงานที่เลือกไม่สอดคล้องกับใบเสนอราคา');
    error.status = 400;
    throw error;
  }

  if (handover.workOrderId && handover.workOrderId !== currentWorkOrderId) {
    const workOrders = currentWorkOrderId
      ? await prisma.workOrder.findMany({
          where: { id: { in: [handover.workOrderId, currentWorkOrderId] } },
          select: { id: true, rootWorkOrderId: true },
        })
      : [];
    const revisionRoots = workOrders.map(workOrder => workOrder.rootWorkOrderId || workOrder.id);
    const belongsToSameRevision = workOrders.length === 2 && revisionRoots[0] === revisionRoots[1];

    if (!belongsToSameRevision) {
      const error = new Error('เอกสารส่งมอบงานนี้ถูกผูกกับใบสั่งงานอื่นแล้ว');
      error.status = 400;
      throw error;
    }
  }

  return handover;
}

function resolveLinkedQuotationId(quotationId, handover) {
  if (quotationId !== undefined && quotationId !== null && quotationId !== '') return quotationId;
  if (handover?.quotationId) return handover.quotationId;
  return quotationId;
}

async function syncSelectedHandOverJob(workOrderId, handOverJobId, quotationId, tx = prisma) {
  if (handOverJobId === undefined) return;

  if (!handOverJobId) {
    await tx.handOverJob.updateMany({
      where: { workOrderId },
      data: { workOrderId: null },
    });
    return;
  }

  await tx.handOverJob.updateMany({
    where: {
      workOrderId,
      id: { not: handOverJobId },
    },
    data: { workOrderId: null },
  });

  const existing = await tx.handOverJob.findUnique({
    where: { id: handOverJobId },
    select: { quotationId: true },
  });

  const updateData = { workOrderId };
  if (quotationId && !existing?.quotationId) {
    updateData.quotationId = quotationId;
  }

  await tx.handOverJob.update({
    where: { id: handOverJobId },
    data: updateData,
  });
}

async function assertWorkOrderAccessible(req, workOrder) {
  if (!workOrder) return;
  if (await canBypassDocApproval('workOrder', req.user.role)) return;
  if (canManageAllDocs(req.user.role) || workOrder.salesId === req.user.id) return;
  if (await canManageApprovedWorkOrderAttachments(req.user.role, workOrder.status)) return;

  if (workOrder.status === 'pending') {
    const { stepRole } = await getStepRoleMapping();
    const requiredRole = stepRole[workOrder.approvalStep];
    if (requiredRole && normalizeRole(requiredRole) === normalizeRole(req.user.role)) return;
  }

  const error = new Error('ไม่มีสิทธิ์เข้าถึงเอกสารของผู้อื่น');
  error.status = 403;
  throw error;
}

async function assertWorkOrderCurrentApprover(req, workOrder) {
  if (await canBypassDocApproval('workOrder', req.user.role)) return;

  const { stepRole } = await getStepRoleMapping();
  const requiredRole = normalizeRole(stepRole[workOrder.approvalStep]);
  const actorRole = normalizeRole(req.user.role);

  if (!requiredRole || requiredRole !== actorRole) {
    const error = new Error('ไม่มีสิทธิ์อนุมัติรายการนี้');
    error.status = 403;
    throw error;
  }

  if (Number(workOrder.approvalStep) === 1 && workOrder.salesId === req.user.id) {
    const error = new Error('ผู้สร้างเอกสารไม่สามารถอนุมัติขั้น Sales ได้');
    error.status = 403;
    throw error;
  }
}

function buildWorkOrderNotifyMessage(template, wo) {
  const fallback = 'ใบสั่งงาน {woNo} อนุมัติครบแล้ว';
  const source = (typeof template === 'string' && template.trim()) ? template : fallback;
  return source
    .replaceAll('{woNo}', wo.woNo || '-')
    .replaceAll('{project}', wo.project || '-')
    .replaceAll('{customerName}', wo.customerName || '-');
}

function parseWorkOrderCloseAccess(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_WO_CLOSE_ACCESS };

  const cfg = raw;
  const roles = Array.isArray(cfg.roles)
    ? cfg.roles.map(role => String(role || '').trim()).filter(Boolean)
    : [];
  const userIds = Array.isArray(cfg.userIds)
    ? cfg.userIds.map(id => String(id || '').trim()).filter(Boolean)
    : [];

  return {
    roles: roles.length > 0 ? roles : [...DEFAULT_WO_CLOSE_ACCESS.roles],
    userIds,
  };
}

async function getWorkOrderCloseAccess() {
  try {
    const settings = await prisma.settings.findUnique({
      where: { id: 'main' },
      select: { approvalFlowConfig: true },
    });
    return parseWorkOrderCloseAccess(settings?.approvalFlowConfig?.[WO_CLOSE_ACCESS_KEY]);
  } catch {
    return { ...DEFAULT_WO_CLOSE_ACCESS };
  }
}

async function assertWorkOrderClosePermission(req) {
  const cfg = await getWorkOrderCloseAccess();
  const actorRole = normalizeRole(req.user.role);
  const roleCandidates = Array.from(new Set((cfg.roles || []).flatMap(expandRoleAliases).map(normalizeRole)));
  const allowedUserIds = new Set((cfg.userIds || []).map(id => String(id)));

  if (allowedUserIds.has(req.user.id)) return;
  if (roleCandidates.includes(actorRole)) return;

  const error = new Error('ไม่มีสิทธิ์ปิดงาน');
  error.status = 403;
  throw error;
}

async function notifyWorkOrderApprovedTargets(wo, actorUserId) {
  const settings = await prisma.settings.findUnique({
    where: { id: 'main' },
    select: { approvalFlowConfig: true },
  });

  const notifyCfg = settings?.approvalFlowConfig?.[WO_APPROVED_NOTIFY_KEY];
  if (!notifyCfg || typeof notifyCfg !== 'object') return;

  const enabled = Boolean(notifyCfg.enabled);
  if (!enabled) return;

  const roles = Array.isArray(notifyCfg.roles)
    ? notifyCfg.roles.map(r => String(r || '').trim()).filter(Boolean)
    : [];
  const userIds = Array.isArray(notifyCfg.userIds)
    ? notifyCfg.userIds.map(id => String(id || '').trim()).filter(Boolean)
    : [];

  const roleCandidates = Array.from(new Set(roles.flatMap(expandRoleAliases)));
  const [roleUsers, directUsers] = await Promise.all([
    roleCandidates.length
      ? prisma.user.findMany({
          where: { role: { in: roleCandidates }, active: true },
          select: { id: true },
        })
      : Promise.resolve([]),
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds }, active: true },
          select: { id: true },
        })
      : Promise.resolve([]),
  ]);

  const recipientIds = new Set([
    ...roleUsers.map(u => u.id),
    ...directUsers.map(u => u.id),
  ]);

  if (actorUserId) recipientIds.delete(actorUserId);
  if (wo.salesId) recipientIds.delete(wo.salesId);
  if (recipientIds.size === 0) return;

  const text = buildWorkOrderNotifyMessage(notifyCfg.messageTemplate, wo);
  await Promise.all([...recipientIds].map(userId => notifyUser(userId, text, { sendLine: true }).catch(() => {})));
}

// GET /api/workorders/by-quotation/:quotationId/previous
// Returns the currently active Work Order in the same quotation chain,
// used as the source when creating a WO from a revised quotation (R1/R2/...)
router.get('/by-quotation/:quotationId/previous', authenticate, async (req, res, next) => {
  try {
    const quotation = await prisma.quotation.findUniqueOrThrow({
      where: { id: req.params.quotationId },
      select: { id: true, salesId: true, rootQuotationId: true, revisionNo: true },
    })
    assertQuotationAccessible(req, quotation)

    if (!quotation.revisionNo || quotation.revisionNo <= 0) {
      return res.json(null)
    }

    const rootQuotationId = quotation.rootQuotationId || quotation.id
    const source = await prisma.workOrder.findFirst({
      where: {
        active: true,
        quotation: {
          is: {
            OR: [
              { id: rootQuotationId },
              { rootQuotationId },
            ],
          },
          quotationLinks: {
            select: { quotation: { select: { id: true, quoNo: true } } },
            orderBy: { createdAt: 'asc' },
          },
        },
      },
      orderBy: [{ revisionNo: 'desc' }, { createdAt: 'desc' }],
      include: {
        quotation: { select: { id: true, quoNo: true } },
      },
    })

    res.json(source || null)
  } catch (e) { next(e) }
})

// GET /api/workorders
router.get('/', authenticate, async (req, res, next) => {
  try {
    const { status, salesId, isClosed, isRead, q, active } = req.query;
    const where = {};
    if (isRead !== undefined) {
      if (isRead !== 'true' && isRead !== 'false') {
        throw createHttpError(400, 'สถานะการอ่านไม่ถูกต้อง');
      }
      where.readLogs = { [isRead === 'true' ? 'some' : 'none']: { userId: req.user.id } };
    }
    if (status) where.status = status;
    if (salesId) where.salesId = salesId;
    if (isClosed !== undefined) where.isClosed = isClosed === 'true';
    if (active !== undefined) where.active = active === 'true';
    else where.active = true;
    if (q) where.OR = [
      { woNo: { contains: q, mode: 'insensitive' } },
      { project: { contains: q, mode: 'insensitive' } },
      { customerName: { contains: q, mode: 'insensitive' } },
    ];
    const listInclude = {
      sales: { select: { id: true, fullName: true } },
      readLogs: {
        where: { userId: req.user.id },
        select: { id: true },
      },
      quotationLinks: { select: { quotationId: true }, orderBy: { createdAt: 'asc' } },
    };
    const withReadStatus = (list) => list.map(({ readLogs, ...item }) => ({
      ...withQuotationIds(item),
      isRead: Array.isArray(readLogs) && readLogs.length > 0,
    }));
    const pg = getPagination(req.query);
    if (pg) {
      const [data, total] = await prisma.$transaction([
        prisma.workOrder.findMany({ where, include: listInclude, orderBy: { createdAt: 'desc' }, skip: pg.skip, take: pg.take }),
        prisma.workOrder.count({ where }),
      ]);
      return res.json(paginated(withReadStatus(data), total, pg));
    }
    const list = await prisma.workOrder.findMany({
      where,
      include: listInclude,
      orderBy: { createdAt: 'desc' },
    });
    res.json(withReadStatus(list));
  } catch (e) { next(e); }
});

// POST /api/workorders/:id/mark-read
router.post('/:id/mark-read', authenticate, async (req, res, next) => {
  try {
    const wo = await prisma.workOrder.findUniqueOrThrow({
      where: { id: req.params.id },
      select: { id: true, salesId: true, status: true, approvalStep: true },
    });
    await assertWorkOrderAccessible(req, wo);

    const readAt = new Date();
    await prisma.workOrderReadLog.upsert({
      where: {
        workOrderId_userId: {
          workOrderId: wo.id,
          userId: req.user.id,
        },
      },
      create: {
        workOrderId: wo.id,
        userId: req.user.id,
        readAt,
      },
      update: { readAt },
    });

    res.json({ ok: true, isRead: true, readAt });
  } catch (e) { next(e); }
});

// GET /api/workorders/:id
router.get('/:id', authenticate, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    const item = await prisma.workOrder.findUniqueOrThrow({
      where: { id: req.params.id },
      include: INCLUDE_FULL,
    });
    await assertWorkOrderAccessible(req, item);
    res.json(withQuotationIds(item));
  } catch (e) { next(e); }
});

// GET /api/workorders/:id/pdf
router.get('/:id/pdf', authenticate, async (req, res, next) => {
  try {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    const { renderUrlToPdf, getUiBaseUrl } = require('../lib/pdf');
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const uiBase = getUiBaseUrl(req);
    const item = await prisma.workOrder.findUniqueOrThrow({
      where: { id: req.params.id },
      select: {
        id: true,
        woNo: true,
        quotationId: true,
        salesId: true,
        handOverJobs: {
          select: { id: true, hoNo: true, quotationId: true, updatedAt: true, createdAt: true },
          orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
        attachments: {
          select: { filename: true, fileUrl: true, mimeType: true, originalName: true },
          orderBy: { uploadedAt: 'asc' },
        },
      },
    });
    await assertWorkOrderAccessible(req, item);

    const workOrderUrl = `${uiBase}/print/workorder/${item.id}?token=${encodeURIComponent(token)}&mode=pdf`;
    const buffers = [await renderUrlToPdf(workOrderUrl)];

    if (item.quotationId) {
      const quotationUrl = `${uiBase}/print/quotation/${item.quotationId}?token=${encodeURIComponent(token)}&mode=pdf`;
      try {
        const quotationPdf = await renderUrlToPdf(quotationUrl);
        buffers.push(quotationPdf);
      } catch {
        // Skip quotation PDF if rendering fails.
      }
    }

    const selectedHandOver = item.handOverJobs?.[0] || null;
    if (selectedHandOver?.id) {
      const handOverUrl = `${uiBase}/print/handover/${selectedHandOver.id}?token=${encodeURIComponent(token)}&mode=pdf`;
      try {
        const handOverPdf = await renderUrlToPdf(handOverUrl);
        buffers.push(handOverPdf);
      } catch {
        // Skip handover PDF if rendering fails.
      }
    }

    const mergedMain = await mergePdfBuffers(buffers);
    const finalPdf = await appendPdfAttachments(mergedMain, item.attachments);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${item.woNo || 'workorder'}.pdf"`);
    res.send(finalPdf);
  } catch (e) { next(e); }
});

// POST /api/workorders
router.post('/', authenticate, workOrderValidators, validate, async (req, res, next) => {
  try {
    const {
      handOverJobId,
      quotationId, quotationIds, project, location, products, items, responsibility,
      customerName, contactName, contactTel, teamAssignment,
      qcDate, installDate, dueDate, remark, docChecklist,
      poRequirement, noPoReason, noPoRemark, issueStatus, issueType, issueDetail, issueOwner, issueExpectedAt,
    } = req.body;
    const normalizedQuotationIds = normalizeQuotationIds(quotationIds, quotationId);
    const normalizedQuotationId = normalizeOptionalId(normalizedQuotationIds[0]);
    const normalizedHandOverJobId = normalizeOptionalId(handOverJobId);
    const selectedHandover = await ensureHandOverSelectable(normalizedQuotationId, normalizedHandOverJobId, null);
    const linkedQuotationId = resolveLinkedQuotationId(normalizedQuotationId, selectedHandover);
    await ensureQuotationAccessible(req, linkedQuotationId);
    for (const id of normalizedQuotationIds.slice(1)) await ensureQuotationAccessible(req, id);
    const normalizedItems = normalizeWorkOrderItems(items);
    const quotationItemsSnapshot = linkedQuotationId
      ? await getQuotationItemsSnapshot(linkedQuotationId)
      : [];
    const canEditTeamChecklist = normalizeRole(req.user.role) === 'project_mgr';
    const tracking = normalizeWorkOrderTracking({ dueDate, poRequirement, noPoReason, noPoRemark, issueStatus, issueType, issueDetail, issueOwner, issueExpectedAt });

    const linkedQuotation = linkedQuotationId
      ? await prisma.quotation.findUnique({
          where: { id: linkedQuotationId },
          select: {
            id: true,
            rootQuotationId: true,
            revisionNo: true,
            customerName: true,
            project: true,
          },
        })
      : null

    const isRevisionQuote = Boolean(linkedQuotation && linkedQuotation.revisionNo > 0)

    const wo = await prisma.$transaction(async (tx) => {
      let woNo = await nextWorkOrderBaseNo()
      let trackingValue = tracking
      let rootWorkOrderId = null
      let revisionNo = 0
      let projectValue = project
      let locationValue = location
      let productsValue = products
      let itemsValue = normalizedItems.length > 0 ? normalizedItems : quotationItemsSnapshot
      let responsibilityValue = responsibility
      let customerNameValue = customerName
      let contactNameValue = contactName
      let contactTelValue = contactTel
      let teamAssignmentValue = teamAssignment
      let qcDateValue = qcDate
      let installDateValue = installDate
      let remarkValue = remark
      let checklistValue = normalizeDocChecklist(docChecklist, {}, canEditTeamChecklist)

      if (isRevisionQuote) {
        const rootQuotationId = linkedQuotation.rootQuotationId || linkedQuotation.id
        const prevActiveWo = await tx.workOrder.findFirst({
          where: {
            active: true,
            quotation: {
              OR: [
                { id: rootQuotationId },
                { rootQuotationId },
              ],
            },
          },
          orderBy: [{ revisionNo: 'desc' }, { createdAt: 'desc' }],
        })

        revisionNo = linkedQuotation.revisionNo

        if (prevActiveWo) {
          woNo = buildRevisionDocNo(prevActiveWo.woNo, revisionNo)
          rootWorkOrderId = prevActiveWo.rootWorkOrderId || prevActiveWo.id

          projectValue = project || prevActiveWo.project
          locationValue = location ?? prevActiveWo.location
          productsValue = products ?? prevActiveWo.products
          itemsValue = normalizedItems.length > 0
            ? normalizedItems
            : (Array.isArray(prevActiveWo.items) && prevActiveWo.items.length > 0
                ? prevActiveWo.items
                : quotationItemsSnapshot)
          responsibilityValue = responsibility ?? prevActiveWo.responsibility
          customerNameValue = customerName || prevActiveWo.customerName
          contactNameValue = contactName ?? prevActiveWo.contactName
          contactTelValue = contactTel ?? prevActiveWo.contactTel
          teamAssignmentValue = teamAssignment ?? prevActiveWo.teamAssignment
          qcDateValue = qcDate || prevActiveWo.qcDate
          installDateValue = installDate || prevActiveWo.installDate
          remarkValue = remark ?? prevActiveWo.remark
          checklistValue = normalizeDocChecklist(docChecklist, prevActiveWo.docChecklist || {}, canEditTeamChecklist)
          trackingValue = normalizeWorkOrderTracking({ dueDate, poRequirement, noPoReason, noPoRemark, issueStatus, issueType, issueDetail, issueOwner, issueExpectedAt }, prevActiveWo)

          await tx.workOrder.update({ where: { id: prevActiveWo.id }, data: { active: false } })
        } else {
          // First WO in a revised quotation chain should keep a base WO number.
          // Apply -R{n} only when there is an existing WO to revise from.
          woNo = await nextWorkOrderBaseNo()
          projectValue = project || linkedQuotation.project
          customerNameValue = customerName || linkedQuotation.customerName
          itemsValue = normalizedItems.length > 0 ? normalizedItems : quotationItemsSnapshot
        }
      }

      if (!projectValue || !customerNameValue) {
        const error = new Error('กรุณาระบุข้อมูลลูกค้าและโครงการให้ครบถ้วน')
        error.status = 400
        throw error
      }

      const created = await tx.workOrder.create({
        data: {
          woNo,
          active: true,
          revisionNo,
          rootWorkOrderId,
          quotationId: linkedQuotationId,
          project: projectValue,
          location: locationValue,
          products: productsValue,
          items: itemsValue,
          responsibility: responsibilityValue,
          customerName: customerNameValue,
          contactName: contactNameValue,
          contactTel: contactTelValue,
          teamAssignment: teamAssignmentValue,
          qcDate: qcDateValue instanceof Date ? qcDateValue : parseBangkokDate(qcDateValue),
          installDate: installDateValue instanceof Date ? installDateValue : parseBangkokDate(installDateValue),
          ...trackingValue,
          remark: remarkValue,
          docChecklist: checklistValue,
          salesId: req.user.id,
          status: 'draft',
        },
      })

      await syncSelectedHandOverJob(created.id, normalizedHandOverJobId, linkedQuotationId, tx)
      await syncWorkOrderQuotations(created.id, normalizedQuotationIds.length ? [linkedQuotationId, ...normalizedQuotationIds.slice(1)].filter(Boolean) : [], tx)
      if (trackingValue.issueStatus !== 'none') {
        await tx.workOrderIssueLog.create({
          data: {
            workOrderId: created.id,
            userId: req.user.id,
            status: trackingValue.issueStatus,
            issueType: trackingValue.issueType,
            detail: trackingValue.issueDetail,
            owner: trackingValue.issueOwner,
            expectedAt: trackingValue.issueExpectedAt,
          },
        });
      }
      return created
    })

    await prisma.approvalLog.create({
      data: {
        docType: 'workorder', workOrderId: wo.id,
        approverId: req.user.id, step: 0,
        action: 'submit', comment: 'สร้างใบสั่งงาน',
      },
    });
    res.status(201).json(wo);
  } catch (e) { next(e); }
});

// PUT /api/workorders/:id
router.put('/:id', authenticate, workOrderValidators, validate, async (req, res, next) => {
  try {
    const existing = await prisma.workOrder.findUniqueOrThrow({ where: { id: req.params.id } });
    if (existing.salesId !== req.user.id && !canManageAllDocs(req.user.role)) {
      return res.status(403).json({ message: 'ไม่มีสิทธิ์แก้ไขเอกสารของผู้อื่น' });
    }
    const isClosedApprovedWorkOrder = existing.isClosed && existing.status === 'approved';
    if (existing.isClosed && !isClosedApprovedWorkOrder) {
      return res.status(400).json({ message: 'Work order is closed' });
    }
    if (!isClosedApprovedWorkOrder && !isEditableApprovalDocStatus(existing.status)) {
      return res.status(400).json({ message: EDITABLE_APPROVAL_DOC_MESSAGE });
    }
    const {
      handOverJobId,
      quotationId, quotationIds,
      project, location, products, items, responsibility,
      customerName, contactName, contactTel, teamAssignment,
      qcDate, installDate, dueDate, remark, docChecklist,
      poRequirement, noPoReason, noPoRemark, issueStatus, issueType, issueDetail, issueOwner, issueExpectedAt,
    } = req.body;
    const normalizedQuotationIds = normalizeQuotationIds(quotationIds, quotationId);
    const normalizedQuotationId = normalizeOptionalId(normalizedQuotationIds[0]);
    const normalizedHandOverJobId = normalizeOptionalId(handOverJobId);
    const selectedHandover = await ensureHandOverSelectable(normalizedQuotationId, normalizedHandOverJobId, req.params.id);
    const linkedQuotationId = resolveLinkedQuotationId(normalizedQuotationId, selectedHandover);
    await ensureQuotationAccessible(req, linkedQuotationId);
    for (const id of normalizedQuotationIds.slice(1)) await ensureQuotationAccessible(req, id);
    const normalizedItems = normalizeWorkOrderItems(items);
    const quotationRelation = buildOptionalRelationUpdate(linkedQuotationId);
    const canEditTeamChecklist = normalizeRole(req.user.role) === 'project_mgr';
    const tracking = normalizeWorkOrderTracking({ dueDate, poRequirement, noPoReason, noPoRemark, issueStatus, issueType, issueDetail, issueOwner, issueExpectedAt }, existing);
    const wo = await prisma.$transaction(async (tx) => {
      const updated = await tx.workOrder.update({
        where: { id: req.params.id },
        data: {
          project, location, products, items: normalizedItems, responsibility,
          customerName, contactName, contactTel, teamAssignment,
          qcDate: parseBangkokDate(qcDate),
          installDate: parseBangkokDate(installDate),
          ...tracking,
          remark, docChecklist: normalizeDocChecklist(docChecklist, existing.docChecklist || {}, canEditTeamChecklist),
          ...(quotationRelation ? { quotation: quotationRelation } : {}),
        },
      });

      const issueChanged = existing.issueStatus !== tracking.issueStatus
        || existing.issueType !== tracking.issueType
        || existing.issueDetail !== tracking.issueDetail
        || existing.issueOwner !== tracking.issueOwner
        || String(existing.issueExpectedAt || '') !== String(tracking.issueExpectedAt || '');
      if (issueChanged) {
        await tx.workOrderIssueLog.create({
          data: {
            workOrderId: existing.id,
            userId: req.user.id,
            status: tracking.issueStatus,
            issueType: tracking.issueType,
            detail: tracking.issueDetail,
            owner: tracking.issueOwner,
            expectedAt: tracking.issueExpectedAt,
          },
        });
      }

      await syncSelectedHandOverJob(req.params.id, normalizedHandOverJobId, linkedQuotationId, tx)
      await syncWorkOrderQuotations(req.params.id, normalizedQuotationIds.length ? [linkedQuotationId, ...normalizedQuotationIds.slice(1)].filter(Boolean) : [], tx)
      return updated
    })
    res.json(wo);
  } catch (e) { next(e); }
});

// DELETE /api/workorders/:id
router.delete('/:id', authenticate, async (req, res, next) => {
  try {
    const wo = await prisma.workOrder.findUniqueOrThrow({ where: { id: req.params.id } });
    if (wo.salesId !== req.user.id && !canDeleteOthersDocs(req.user.role)) {
      return res.status(403).json({ message: 'ไม่มีสิทธิ์ลบเอกสารของผู้อื่น' });
    }
    if ((wo.revisionNo || 0) > 0 && ['draft', 'rejected'].includes(wo.status)) {
      return res.status(400).json({ message: 'เอกสาร Revision ให้ใช้ปุ่มยกเลิก Revision เท่านั้น' });
    }
    if (!['draft', 'rejected'].includes(wo.status)) {
      return res.status(400).json({ message: 'ลบได้เฉพาะเอกสารที่อยู่ในสถานะ Draft หรือ Rejected เท่านั้น' });
    }
    await prisma.workOrder.update({
      where: { id: req.params.id },
      data: { status: 'cancelled' },
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// POST /api/workorders/:id/submit
router.post('/:id/submit', authenticate, async (req, res, next) => {
  try {
    const wo = await prisma.workOrder.findUniqueOrThrow({ where: { id: req.params.id } });
    if (!['draft', 'rejected'].includes(wo.status)) return res.status(400).json({ message: 'ส่งได้เฉพาะ Draft หรือ Rejected เท่านั้น' });
    const firstStep = await getFirstStep('workOrder');
    const updated = await prisma.workOrder.update({
      where: { id: req.params.id },
      data: { status: 'pending', approvalStep: firstStep },
    });
    await prisma.approvalLog.create({
      data: {
        docType: 'workorder', workOrderId: wo.id,
        approverId: req.user.id, step: 0,
        action: 'submit', comment: req.body.comment || 'ส่งเข้าอนุมัติ',
      },
    });
    await notifyStep(firstStep, `ใบสั่งงาน ${wo.woNo} รอการอนุมัติจากคุณ`, { excludeUserId: req.user.id, sendLine: true }).catch(() => {});
    res.json(updated);
  } catch (e) { next(e); }
});

// POST /api/workorders/:id/revise
router.post('/:id/revise', authenticate, async (req, res, next) => {
  try {
    const source = await prisma.workOrder.findUniqueOrThrow({
      where: { id: req.params.id },
    });
    if (source.salesId !== req.user.id) {
      return res.status(403).json({ message: 'เฉพาะผู้สร้างใบสั่งงานเท่านั้นที่ทำ Revision ได้' });
    }

    if (source.status !== 'approved') {
      return res.status(400).json({ message: 'ทำ Revision ได้เฉพาะใบสั่งงานที่อนุมัติแล้วเท่านั้น' });
    }
    if (!source.active) {
      return res.status(400).json({ message: 'ใบสั่งงานนี้ไม่ใช่ฉบับที่ active ล่าสุด' });
    }
    if (source.isClosed) {
      return res.status(400).json({ message: 'ใบสั่งงานนี้ปิดงานแล้ว ไม่สามารถทำ Revision ได้' });
    }

    const rootId = source.rootWorkOrderId || source.id;

    const revised = await prisma.$transaction(async (tx) => {
      const deactivated = await tx.workOrder.updateMany({
        where: { id: source.id, active: true },
        data: { active: false },
      });
      if (deactivated.count !== 1) {
        throw createHttpError(409, 'ใบสั่งงานนี้ไม่ใช่ฉบับที่ active ล่าสุด');
      }

      const latestRevision = await tx.workOrder.findFirst({
        where: {
          OR: [
            { id: rootId },
            { rootWorkOrderId: rootId },
          ],
        },
        select: { revisionNo: true },
        orderBy: [{ revisionNo: 'desc' }, { createdAt: 'desc' }],
      });
      const revisionNo = Math.max(source.revisionNo || 0, latestRevision?.revisionNo || 0) + 1;
      const revisedNo = buildRevisionDocNo(source.woNo, revisionNo);

      const created = await tx.workOrder.create({
        data: {
          woNo: revisedNo,
          active: true,
          revisionNo,
          rootWorkOrderId: rootId,
          quotationId: source.quotationId,
          salesId: source.salesId,
          project: source.project,
          location: source.location,
          products: source.products,
          items: source.items,
          responsibility: source.responsibility,
          customerName: source.customerName,
          contactName: source.contactName,
          contactTel: source.contactTel,
          teamAssignment: source.teamAssignment,
          qcDate: source.qcDate,
          installDate: source.installDate,
          remark: source.remark,
          docChecklist: source.docChecklist,
          status: 'draft',
          approvalStep: 0,
          isClosed: false,
          closedAt: null,
        },
      });

      await tx.handOverJob.updateMany({
        where: { workOrderId: source.id },
        data: { workOrderId: created.id },
      });

      return tx.workOrder.findUniqueOrThrow({
        where: { id: created.id },
        include: INCLUDE_FULL,
      });
    });

    res.status(201).json(revised);
  } catch (e) { next(e); }
});

// POST /api/workorders/:id/revision-cancel
// Cancel the latest mistaken WO revision and reactivate the previous active candidate.
router.post('/:id/revision-cancel', authenticate, async (req, res, next) => {
  try {
    res.locals.activityAction = 'workorder.revision-cancel';

    const source = await prisma.workOrder.findUniqueOrThrow({
      where: { id: req.params.id },
    });

    if (source.salesId !== req.user.id) {
      return res.status(403).json({ message: 'เฉพาะผู้สร้างใบสั่งงานเท่านั้นที่ยกเลิก Revision ได้' });
    }
    if (!source.active) {
      return res.status(400).json({ message: 'ใบสั่งงานนี้ไม่ใช่ฉบับ active ล่าสุด' });
    }
    if ((source.revisionNo || 0) <= 0 || !source.rootWorkOrderId) {
      return res.status(400).json({ message: 'เอกสารนี้ไม่ใช่ฉบับ Revision ที่ยกเลิกได้' });
    }
    if (!['draft', 'rejected'].includes(source.status)) {
      return res.status(400).json({ message: 'ยกเลิก Revision ได้เฉพาะสถานะ Draft หรือ Rejected เท่านั้น' });
    }

    const rootId = source.rootWorkOrderId;
    const result = await prisma.$transaction(async (tx) => {
      const previous = await tx.workOrder.findFirst({
        where: {
          id: { not: source.id },
          active: false,
          status: { not: 'cancelled' },
          OR: [
            { id: rootId },
            { rootWorkOrderId: rootId },
          ],
        },
        orderBy: [{ revisionNo: 'desc' }, { createdAt: 'desc' }],
      });

      await tx.workOrder.update({
        where: { id: source.id },
        data: {
          status: 'cancelled',
          active: false,
        },
      });

      if (previous) {
        await tx.workOrder.update({
          where: { id: previous.id },
          data: { active: true },
        });
        await tx.handOverJob.updateMany({
          where: { workOrderId: source.id },
          data: { workOrderId: previous.id },
        });
      }

      return {
        ok: true,
        cancelledId: source.id,
        reactivatedId: previous?.id || null,
      };
    });

    res.json(result);
  } catch (e) { next(e); }
});

// POST /api/workorders/:id/approve
router.post('/:id/approve', authenticate, async (req, res, next) => {
  try {
    const wo = await prisma.workOrder.findUniqueOrThrow({ where: { id: req.params.id } });
    await assertWorkOrderAccessible(req, wo);
    if (wo.status !== 'pending') return res.status(400).json({ message: 'Not pending' });
    await assertWorkOrderCurrentApprover(req, wo);
    const { comment, docChecklist } = req.body || {};
    const { stepRole } = await getStepRoleMapping();
    const requiredRole = normalizeRole(stepRole[wo.approvalStep]);
    const actorRole = normalizeRole(req.user.role);
    const canEditTeamChecklistOnApprove = requiredRole === 'project_mgr' && actorRole === 'project_mgr';
    const nextDocChecklist = canEditTeamChecklistOnApprove
      ? normalizeDocChecklist(docChecklist, wo.docChecklist || {}, true)
      : undefined;
    const nextStep = await getNextStep('workOrder', wo.approvalStep);
    const newStatus = nextStep === null ? 'approved' : 'pending';
    const updated = await prisma.workOrder.update({
      where: { id: req.params.id },
      data: {
        approvalStep: nextStep ?? wo.approvalStep, status: newStatus,
        ...(nextDocChecklist ? { docChecklist: nextDocChecklist } : {}),
      },
    });
    await prisma.approvalLog.create({
      data: {
        docType: 'workorder', workOrderId: wo.id,
        approverId: req.user.id, step: wo.approvalStep,
        action: 'approve', comment: comment || '',
      },
    });
    if (newStatus === 'approved') {
      await notifyUser(wo.salesId, `ใบสั่งงาน ${wo.woNo} ได้รับการอนุมัติแล้ว`, { sendLine: true }).catch(() => {});
      await notifyWorkOrderApprovedTargets(wo, req.user.id).catch(() => {});
    } else {
      await notifyStep(nextStep, `ใบสั่งงาน ${wo.woNo} รอการอนุมัติจากคุณ`, { excludeUserId: req.user.id, sendLine: true }).catch(() => {});
    }
    res.json(updated);
  } catch (e) { next(e); }
});

// POST /api/workorders/:id/close
router.post('/:id/close', authenticate, async (req, res, next) => {
  try {
    const wo = await prisma.workOrder.findUniqueOrThrow({ where: { id: req.params.id } });
    await assertWorkOrderClosePermission(req);
    const closeComment = typeof req.body?.comment === 'string' ? req.body.comment.trim() : '';

    if (wo.status !== 'approved') {
      return res.status(400).json({ message: 'ปิดงานได้เฉพาะเอกสารที่อนุมัติแล้วเท่านั้น' });
    }
    if (!closeComment) {
      return res.status(400).json({ message: 'กรุณาระบุหมายเหตุการปิดงาน' });
    }

    const closedAt = new Date();
    const updated = await prisma.$transaction(async (tx) => {
      const closedWorkOrder = await tx.workOrder.update({
        where: { id: req.params.id },
        data: { isClosed: true, closedAt },
      });

      await tx.workOrderCloseLog.create({
        data: {
          workOrderId: wo.id,
          userId: req.user.id,
          comment: closeComment,
          closedAt,
        },
      });

      return closedWorkOrder;
    });

    res.json(updated);
  } catch (e) { next(e); }
});

// POST /api/workorders/:id/reject
router.post('/:id/reject', authenticate, async (req, res, next) => {
  try {
    const wo = await prisma.workOrder.findUniqueOrThrow({ where: { id: req.params.id } });
    await assertWorkOrderAccessible(req, wo);
    if (wo.status !== 'pending') return res.status(400).json({ message: 'Not pending' });
    await assertWorkOrderCurrentApprover(req, wo);
    const updated = await prisma.$transaction(async (tx) => {
      // Clear completed approval sequence/signatures from the rejected cycle.
      await tx.approvalLog.deleteMany({
        where: {
          docType: 'workorder',
          workOrderId: wo.id,
          action: 'approve',
        },
      });

      const rejected = await tx.workOrder.update({
        where: { id: req.params.id },
        data: { status: 'rejected' },
      });

      await tx.approvalLog.create({
        data: {
          docType: 'workorder', workOrderId: wo.id,
          approverId: req.user.id, step: wo.approvalStep,
          action: 'reject', comment: req.body.comment || '',
        },
      });

      return rejected;
    });
    await notifyUser(wo.salesId, `ใบสั่งงาน ${wo.woNo} ถูกปฏิเสธ`, { sendLine: true }).catch(() => {});
    res.json(updated);

  } catch (e) { next(e); }
});

module.exports = router;
