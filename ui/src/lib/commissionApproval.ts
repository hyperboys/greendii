import { normalizeUserRole } from '@/lib/roleAliases'
import type { CommissionRequest } from '@/types'

export function canApproveCommission(request: CommissionRequest, user: { id: string; role: string } | null | undefined): boolean {
  if (!user || request.status !== 'IN_REVIEW' ||
      [request.saleUserId, request.createdById, request.submittedById].includes(user.id)) return false
  const stage = request.approvalFlowSnapshot?.[request.currentApprovalStep - 1]
  if (!Array.isArray(stage)) return false
  const role = normalizeUserRole(user.role)
  return role === 'admin' || stage.some(value => normalizeUserRole(value) === role)
}
