import { http } from "./api";
import type { ContractorPayment, PaymentInput, PaymentSource, PaymentAction } from "@accounting/lib/contractor-payment";

const root = "/contractor-payments";
const record = (id: string) => `${root}/${encodeURIComponent(id)}`;
export const contractorPaymentsApi = {
  list: (params: Record<string, string>) => http.get<{ data: ContractorPayment[]; total: number; totalPages: number }>(root, { params }).then(r => r.data),
  get: (id: string) => http.get<ContractorPayment>(record(id)).then(r => r.data),
  sources: (q: string) => http.get<PaymentSource[]>(`${root}/sources`, { params: { q } }).then(r => r.data),
  source: (id: string, approvalPrId?: string | null) => http.get<PaymentSource>(`${root}/sources/${encodeURIComponent(id)}`,
    { params: approvalPrId ? { approvalPrId } : {} }).then(r => r.data),
  create: (input: PaymentInput) => http.post<ContractorPayment>(root, input).then(r => r.data),
  update: (id: string, input: PaymentInput) => http.put<ContractorPayment>(record(id), input).then(r => r.data),
  action: (id: string, action: PaymentAction, updatedAt: string, reason: string) =>
    http.post<ContractorPayment>(`${record(id)}/${action}`, { updatedAt, reason }).then(r => r.data),
  getApprovalConfig: () => http.get<{ stages: string[][]; revision: number }>(`${root}/approval-config`).then(r => r.data),
  updateApprovalConfig: (stages: string[][], revision: number) =>
    http.put<{ stages: string[][]; revision: number }>(`${root}/approval-config`, { stages, revision }).then(r => r.data),
};
