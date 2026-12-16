const { currentCycle, eligibleForCycle, planApproval } = require('./accountingApproval');
const { validateCommissionFlow } = require('./commission');
const { invalid } = require('./deliveryOrder');
const { normalizeRole } = require('./roleAliases');
const { getStepRoleMapping, resolvePrFlowStages } = require('./approvalFlow');

const configId = 'sale-ps';
const defaultRoles = ['admin', 'sales', 'sale_mgr', 'admin_mgr', 'project_mgr', 'director', 'procurement', 'factory'];
const defaults = {
  view: defaultRoles.filter(role => role !== 'factory'),
  create: ['admin', 'sales', 'sale_mgr', 'project_mgr', 'procurement'],
  update: ['admin', 'sales', 'sale_mgr', 'project_mgr', 'procurement'],
  approve: ['admin', 'sale_mgr', 'admin_mgr', 'project_mgr', 'director', 'procurement'],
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
  return validateApprovalRoles(tx, rolesByStage);
}

async function validatePrStages(tx, stages) {
  if (!Array.isArray(stages) || !stages.length || stages.length > 32 ||
      stages.some(stage => !Array.isArray(stage) || !stage.length ||
        stage.some(role => typeof role !== 'string' || !role.trim() || role !== role.trim()))) {
    invalid('สายอนุมัติจาก PR ไม่ถูกต้อง', 409);
  }
  return validateApprovalRoles(tx, stages.map(stage => stage.map(normalizeRole)));
}

async function validateApprovalRoles(tx, rolesByStage) {
  const config = await settings(tx);
  const configured = config?.roles;
  const known = Array.isArray(configured) && configured.length ? configured.map(role => normalizeRole(role.key)) : defaultRoles;
  if (rolesByStage.flat().some(role => !known.includes(role) || !allowed(config, 'approve', role))) {
    invalid('ทุกบทบาทในสายอนุมัติ PS ต้องมีสิทธิ์ดูและอนุมัติ PS');
  }
  return rolesByStage;
}

function purchaseRequestsForPo(po) {
  const requests = [po.pr, ...(po.purchaseRequestReferences || []).map(reference => reference.purchaseRequest)]
    .filter(request => request?.id);
  return [...new Map(requests.map(request => [request.id, request])).values()];
}

async function resolveApprovalFlow(tx, po, selectedPrId = null) {
  const config = await readConfig(tx);
  let fallbackStages;
  const getFallbackStages = async () => {
    if (fallbackStages === undefined) fallbackStages = config?.enabled ? await validateStages(tx, config.steps) : [];
    return fallbackStages;
  };
  const requests = purchaseRequestsForPo(po);
  if (!requests.length) {
    if (selectedPrId) invalid('PR ที่เลือกไม่ได้อ้างอิงกับ PO นี้', 400);
    fallbackStages = await getFallbackStages();
    return {
      requiresSelection: false, selectedPrId: null, stages: fallbackStages,
      source: { kind: 'ps', prId: null, prNo: null, prTypeName: null },
      options: [], revision: config?.revision ?? 0, available: fallbackStages.length > 0,
    };
  }

  const { stepRole } = await getStepRoleMapping(tx);
  const options = [];
  for (const request of requests) {
    const prStages = await resolvePrFlowStages(request.prType?.approvalSteps, request.sales?.role, tx);
    let stages = prStages.map(stage => stage.map(step => stepRole[step]));
    if (stages.some(stage => stage.some(role => typeof role !== 'string' || !role))) {
      invalid(`ไม่พบการกำหนดบทบาทของขั้นอนุมัติใน PR ${request.prNo}`, 409);
    }
    const usesFallback = stages.length === 0;
    if (usesFallback) stages = await getFallbackStages();
    options.push({
      prId: request.id, prNo: request.prNo, prTypeName: request.prType?.name || null,
      sourceKind: usesFallback ? 'ps' : 'pr', stages,
    });
  }

  const chains = new Set(options.map(option => JSON.stringify(option.stages)));
  const requiresSelection = chains.size > 1;
  const selected = selectedPrId ? options.find(option => option.prId === selectedPrId) : null;
  if (selectedPrId && !selected) invalid('PR ที่เลือกไม่ได้อ้างอิงกับ PO นี้', 400);
  if (requiresSelection && !selected) {
    return {
      requiresSelection: true, selectedPrId: null, stages: null, source: null,
      options, revision: config?.revision ?? 0, available: options.some(option => option.stages.length > 0),
    };
  }

  const chosen = selected || options[0];
  const stages = chosen.sourceKind === 'ps' ? chosen.stages : await validatePrStages(tx, chosen.stages);
  return {
    requiresSelection: false, selectedPrId: chosen.prId, stages,
    source: { kind: chosen.sourceKind, prId: chosen.prId, prNo: chosen.prNo, prTypeName: chosen.prTypeName },
    options, revision: config?.revision ?? 0, available: chosen.stages.length > 0,
  };
}

async function canReview(tx, document, user, config) {
  if (document.lifecycleVersion !== 1 || document.status !== 'pending' || !document.createdById ||
      user.id === document.createdById || !allowed(config, 'approve', user.role)) return false;
  const cycle = currentCycle(document);
  if (cycle?.scope !== configId) return !cycle || cycle.state === 'legacy' || eligibleForCycle(tx, 'ps', document, user.id);
  return Boolean(cycle.state === 'pending' && cycle.steps[cycle.approvals.length]?.saleRoles?.includes(normalizeRole(user.role)));
}

async function planSaleApproval(tx, document, action, user, reason, po) {
  const cycle = currentCycle(document);
  const updatedAt = new Date(Math.max(Date.now(), document.updatedAt.getTime() + 1));
  if (action === 'submit') {
    if (!document.createdById) invalid('ไม่พบผู้สร้างเอกสารสำหรับตรวจสิทธิ์อนุมัติ', 409);
    const resubmitting = cycle?.scope === configId && cycle.state === 'returned';
    const resolved = resubmitting ? null : await resolveApprovalFlow(tx, po, document.accountingApproval?.approvalPrId || null);
    if (!resubmitting && resolved.requiresSelection) invalid('กรุณาเลือก PR ต้นทางเพื่อกำหนดสายอนุมัติ PS', 409);
    if (!resubmitting && !resolved.available) invalid('กรุณาตั้งสายอนุมัติ PS ใน Sale ก่อนส่งอนุมัติ', 409);
    const config = resubmitting
      ? { enabled: true, steps: cycle.steps.map(step => step.saleRoles), revision: cycle.configRevision }
      : await readConfig(tx);
    const stages = resubmitting
      ? cycle.approvalSource?.kind === 'pr' ? await validatePrStages(tx, config.steps) : validateCommissionFlow(config.steps, 'PS')
      : resolved.source.kind === 'pr' ? await validatePrStages(tx, resolved.stages) : await validateStages(tx, resolved.stages);
    const active = await tx.user.findMany({ where: { active: true, id: { not: document.createdById } }, select: { role: true } });
    const currentPermissions = await settings(tx);
    if (stages.some(stage => !active.some(actor => stage.includes(normalizeRole(actor.role)) &&
        allowed(currentPermissions, 'approve', actor.role)))) {
      invalid('มีขั้นอนุมัติ PS ที่ไม่มีผู้อนุมัติซึ่งเปิดใช้งานและมีสิทธิ์ (ไม่นับผู้สร้าง)', 409);
    }
    const snapshot = document.accountingApproval ? structuredClone(document.accountingApproval) : { version: 1, cycles: [] };
    const configRevision = resubmitting ? config.revision : (resolved.source.kind === 'ps' ? resolved.revision : null);
    const approvalSource = resubmitting ? cycle.approvalSource : resolved.source;
    snapshot.cycles.push({ cycle: snapshot.cycles.length + 1, scope: configId,
      ...(configRevision !== null && configRevision !== undefined ? { configRevision } : {}),
      ...(approvalSource ? { approvalSource } : {}),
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

module.exports = { settings, allowed, canConfigure, canReview, configId, readConfig, validateStages, validatePrStages, resolveApprovalFlow, planSaleApproval };
