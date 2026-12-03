const { Prisma } = require('@prisma/client');
const { normalizeRole } = require('./roleAliases');

const ZERO = new Prisma.Decimal(0);
const DEFAULT_RATE = new Prisma.Decimal('0.33');
const TWO_PLACES = 2;
const DEFAULT_COMMISSION_FLOW = [['sale_mgr', 'admin_mgr'], ['director']];

function validateCommissionFlow(stages) {
  if (!Array.isArray(stages) || stages.length === 0 || stages.length > 32) {
    const error = new Error('สายอนุมัติ Commission ต้องมีอย่างน้อย 1 ขั้น และไม่เกิน 32 ขั้น');
    error.status = 400;
    throw error;
  }
  const seen = new Set();
  return stages.map(stage => {
    if (!Array.isArray(stage) || stage.length === 0 || stage.length > 2 ||
        stage.some(role => typeof role !== 'string' || !role.trim() || role !== role.trim())) {
      const error = new Error('แต่ละขั้นต้องมี 1–2 บทบาท');
      error.status = 400;
      throw error;
    }
    return stage.map(role => {
      const normalized = normalizeRole(role);
      if (typeof normalized !== 'string') {
        const error = new Error('บทบาทในสายอนุมัติไม่ถูกต้อง');
        error.status = 400;
        throw error;
      }
      if (seen.has(normalized)) {
        const error = new Error('บทบาทในสายอนุมัติต้องไม่ซ้ำกัน');
        error.status = 400;
        throw error;
      }
      seen.add(normalized);
      return normalized;
    });
  });
}

function money(value) {
  return new Prisma.Decimal(value == null || value === '' ? 0 : value);
}

function roundMoney(value) {
  return money(value).toDecimalPlaces(TWO_PLACES, Prisma.Decimal.ROUND_HALF_UP);
}

function calculateCommission(poAmount, minAmount, rate = DEFAULT_RATE) {
  const po = money(poAmount);
  const min = money(minAmount);
  const commissionRate = money(rate);
  const base = Prisma.Decimal.max(po.minus(min), ZERO);
  return {
    commissionBase: roundMoney(base),
    commissionRate: commissionRate,
    commissionAmount: roundMoney(base.times(commissionRate)),
  };
}

function calculateRemaining(entitlement, reserved, approved, paid) {
  return roundMoney(
    money(entitlement)
      .minus(money(reserved))
      .minus(money(approved))
      .minus(money(paid)),
  );
}

const COMMISSION_TRANSITIONS = {
  DRAFT: new Set(['SUBMITTED', 'CANCELLED']),
  SUBMITTED: new Set(['IN_REVIEW', 'CANCELLED']),
  IN_REVIEW: new Set(['RETURNED', 'REJECTED', 'APPROVED', 'CANCELLED']),
  RETURNED: new Set(['SUBMITTED', 'CANCELLED']),
  APPROVED: new Set(['PAYABLE']),
  PAYABLE: new Set(['PAID']),
  PAID: new Set(['ADJUSTED']),
  REJECTED: new Set(),
  CANCELLED: new Set(),
  ADJUSTED: new Set(),
};

function assertCommissionTransition(from, to) {
  if (!COMMISSION_TRANSITIONS[from]?.has(to)) {
    const error = new Error(`ไม่สามารถเปลี่ยนสถานะจาก ${from} เป็น ${to} ได้`);
    error.status = 400;
    throw error;
  }
}

function withWorkOrderAmounts(work) {
  const po = work.attachments.find(attachment => attachment.category === 'po');
  const min = work.attachments.find(attachment => attachment.category === 'mom');
  return { ...work, poAmount: po?.poAmount ?? null, minAmount: min?.poAmount ?? null };
}

function commissionWorkIsEligible(work) {
  if (!work.active) return 'Work นี้ถูกปิดการใช้งาน';
  if (work.status === 'cancelled') return 'Work นี้ถูกยกเลิก';
  if (!work.commissionEligible) return 'Work นี้ยังไม่ได้เปิดสิทธิ์การเบิกค่าคอมมิชชัน';
  if (!work.salesId) return 'Work นี้ยังไม่ได้ระบุ Sale ผู้รับค่าคอม';
  if (work.poAmount == null) return 'Work นี้ยังไม่มี PO Amount';
  if (work.minAmount == null) return 'Work นี้ยังไม่มี MIN Amount';
  if (!work.paymentReceived) return 'Work นี้ยังไม่ได้รับการยืนยันการรับเงิน';
  if (!work.paymentReceivedDate) return 'Work นี้ยังไม่มี Received Date';
  if (work.paymentReceivedAmount == null) return 'Work นี้ยังไม่มี Received Amount';
  if (!work.paymentReference) return 'Work นี้ยังไม่มี Payment Reference';

  const po = money(work.poAmount);
  const min = money(work.minAmount);
  if (po.lte(min)) return 'ยอด PO ต้องมากกว่า MIN';

  return null;
}

function assertCommissionActionAuthorized(role, step, action, stages = DEFAULT_COMMISSION_FLOW) {
  if (!Number.isInteger(step) || step < 1 || step > stages.length) {
    const error = new Error('ลำดับอนุมัติไม่ถูกต้อง');
    error.status = 400;
    throw error;
  }
  if (role === 'admin') return;
  if (['approve', 'return', 'reject'].includes(action) && stages[step - 1].includes(normalizeRole(role))) {
    return;
  }
  const error = new Error('ไม่มีสิทธิ์ดำเนินการอนุมัติในขั้นปัจจุบัน');
  error.status = 403;
  throw error;
}

function assertApprovalComment(action, comment) {
  if (['return', 'reject'].includes(action) && !String(comment || '').trim()) {
    const error = new Error(action === 'return' ? 'กรุณาระบุ Comment เมื่อส่งกลับ' : 'กรุณาระบุ Comment เมื่อปฏิเสธ');
    error.status = 400;
    throw error;
  }
}

function reserveDeltaForSubmit(detail, requestStatus) {
  if (requestStatus === 'RETURNED' && detail.lineStatus === 'RESERVED') return ZERO;
  return money(detail.commissionAmount);
}

module.exports = {
  DEFAULT_RATE,
  DEFAULT_COMMISSION_FLOW,
  validateCommissionFlow,
  ZERO,
  money,
  roundMoney,
  calculateCommission,
  calculateRemaining,
  COMMISSION_TRANSITIONS,
  assertCommissionTransition,
  withWorkOrderAmounts,
  commissionWorkIsEligible,
  assertCommissionActionAuthorized,
  assertApprovalComment,
  reserveDeltaForSubmit,
};
