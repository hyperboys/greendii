const { currentCycle, eligibleForCycle, planApproval } = require('./accountingApproval');
const { validateCommissionFlow } = require('./commission');
const { invalid } = require('./deliveryOrder');
const { normalizeRole } = require('./roleAliases');

const configId = 'sale-ps';
const defaultRoles = ['admin', 'sales', 'sale_mgr', 'admin_mgr', 'project_mgr', 'director', 'procurement', 'factory'];
const defaults = {
  view: defaultRoles.filter(role => role !== 'factory'),
  create: ['admin', 'sales', 'sale_mgr', 'project_mgr', 'procurement'],
  update: ['admin', 'sales', 'sale_mgr', 'project_mgr', 'procurement'],
  approve: ['admin', 'sale_mgr', 'admin_mgr', 'project_mgr', 'director'],
  cancel: ['admin', 'sale_mgr', 'admin_mgr', 'director'],
};

const settings = async tx => (await tx.settings.findUnique({
  where: { id: 'main' }, select: { rolePermissionsConfig: true },
}))?.rolePermissionsConfig;
function hasPermission(config, action, role) {
  const permitted = config?.permissions?.find(entry => entry?.key === `ps_${action}`)?.roles;
  return (Array.isArray(permitted) ? permitted : defaults[action]).map(normalizeRole).includes(normalizeRole(role));
}
const allowed = (config, action, role) => hasPermission(config, 'view', role) && hasPermission(config, action, role);
const canConfigure = role => ['admin', 'director', 'admin_mgr'].includes(normalizeRole(role));
const readConfig = tx => tx.accountingApprovalConfig.findUnique({ where: { docType: configId } });

async function validateStages(tx, stages) {
  const rolesByStage = validateCommissionFlow(stages, 'PS');
  const config = await settings(tx);
  const configured = config?.roles;
  const known = Array.isArray(configured) && configured.length ? configured.map(role => normalizeRole(role.key)) : defaultRoles;
  if (rolesByStage.flat().some(role => !known.includes(role) || !allowed(config, 'approve', role))) {
    invalid('ทุกบทบาทในสายอนุมัติ PS ต้องมีสิทธิ์ดูและอนุมัติ PS');
  }
  return rolesByStage;
}

async function canReview(tx, document, user, config) {
  if (document.lifecycleVersion !== 1 || document.status !== 'pending' || !document.createdById ||
      user.id === document.createdById || !allowed(config, 'approve', user.role)) return false;
  const cycle = currentCycle(document);
  if (cycle?.scope !== configId) return !cycle || cycle.state === 'legacy' || eligibleForCycle(tx, 'ps', document, user.id);
  return Boolean(cycle.state === 'pending' && cycle.steps[cycle.approvals.length]?.saleRoles?.includes(normalizeRole(user.role)));
}

async function planSaleApproval(tx, document, action, user, reason) {
  const cycle = currentCycle(document);
  const updatedAt = new Date(Math.max(Date.now(), document.updatedAt.getTime() + 1));
  if (action === 'submit') {
    if (!document.createdById) invalid('ไม่พบผู้สร้างเอกสารสำหรับตรวจสิทธิ์อนุมัติ', 409);
    const resubmitting = cycle?.scope === configId && cycle.state === 'returned';
    const config = resubmitting
      ? { enabled: true, steps: cycle.steps.map(step => step.saleRoles), revision: cycle.configRevision }
      : await readConfig(tx);
    if (!config?.enabled) invalid('กรุณาตั้งสายอนุมัติ PS ใน Sale ก่อนส่งอนุมัติ', 409);
    const stages = resubmitting ? validateCommissionFlow(config.steps, 'PS') : await validateStages(tx, config.steps);
    const active = await tx.user.findMany({ where: { active: true, id: { not: document.createdById } }, select: { role: true } });
    const currentPermissions = await settings(tx);
    if (stages.some(stage => !active.some(actor => stage.includes(normalizeRole(actor.role)) &&
        allowed(currentPermissions, 'approve', actor.role)))) {
      invalid('มีขั้นอนุมัติ PS ที่ไม่มีผู้อนุมัติซึ่งเปิดใช้งานและมีสิทธิ์ (ไม่นับผู้สร้าง)', 409);
    }
    const snapshot = document.accountingApproval ? structuredClone(document.accountingApproval) : { version: 1, cycles: [] };
    snapshot.cycles.push({ cycle: snapshot.cycles.length + 1, scope: configId,
      configRevision: config.revision,
      state: 'pending', submittedAt: updatedAt.toISOString(), submittedById: user.id,
      steps: stages.map(stage => ({ kind: 'role', targetId: stage[0], saleRoles: stage, label: stage.join(' / ') })), approvals: [] });
    return { finalApproval: false, changes: { accountingApproval: snapshot, approvalStep: 1, updatedAt } };
  }
  if (cycle?.scope !== configId) {
    if (['approve', 'return', 'reject'].includes(action) && user.id === document.createdById) invalid('ผู้สร้างห้ามตรวจอนุมัติ PS ของตัวเอง', 403);
    return planApproval(tx, 'ps', document, action, user.id, reason);
  }
  const snapshot = structuredClone(document.accountingApproval);
  const next = snapshot.cycles.at(-1);
  let finalApproval = false;
  if (action !== 'cancel') {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${user.id} FOR SHARE`;
    const actor = await tx.user.findUnique({ where: { id: user.id } });
    if (!actor?.active || !(await canReview(tx, document, actor, await settings(tx)))) invalid('ไม่มีสิทธิ์อนุมัติ PS ในขั้นปัจจุบัน', 403);
    if (action === 'approve') {
      if (actor.signatureUrl) await tx.accountingApprovalSignature.upsert({
        where: { url: actor.signatureUrl }, create: { url: actor.signatureUrl }, update: {},
      });
      next.approvals.push({ step: next.approvals.length + 1, actorId: actor.id, fullName: actor.fullName,
        signatureText: actor.signatureText || null, signatureUrl: actor.signatureUrl || null, approvedAt: updatedAt.toISOString() });
      finalApproval = next.approvals.length === next.steps.length;
      next.state = finalApproval ? 'approved' : 'pending';
    }
  }
  if (action !== 'approve') {
    next.state = { return: 'returned', reject: 'rejected', cancel: 'cancelled' }[action];
    next.closedAt = updatedAt.toISOString();
    next.closedById = user.id;
    next.reason = reason;
  }
  return { finalApproval, changes: { accountingApproval: snapshot, updatedAt,
    ...(action === 'approve' ? { approvalStep: finalApproval ? next.steps.length : next.approvals.length + 1 } : {}) } };
}

module.exports = { settings, allowed, canConfigure, canReview, configId, readConfig, validateStages, planSaleApproval };
