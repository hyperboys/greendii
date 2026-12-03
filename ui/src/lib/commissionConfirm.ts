import type { ConfirmOptions } from '@/components/ConfirmDialog'

export type CommissionAction = 'submit' | 'approve' | 'return' | 'reject' | 'cancel' | 'payable'

const actions: Record<CommissionAction, Omit<ConfirmOptions, 'message'> & { detail: string }> = {
  submit: { title: 'ส่งใบเบิกเพื่ออนุมัติ', confirmText: 'ส่งอนุมัติ', tone: 'primary', detail: 'หลังส่งแล้วจะแก้ไขใบเบิกไม่ได้จนกว่าจะถูกส่งกลับ' },
  approve: { title: 'อนุมัติใบเบิก', confirmText: 'อนุมัติ', tone: 'primary', detail: 'ใบเบิกจะถูกส่งต่อไปยังขั้นถัดไป' },
  return: { title: 'ส่งกลับใบเบิก', confirmText: 'ส่งกลับ', tone: 'warning', reasonLabel: 'เหตุผลในการส่งกลับ', detail: 'ใบเบิกจะถูกส่งกลับให้ Sale แก้ไข' },
  reject: { title: 'ปฏิเสธใบเบิก', confirmText: 'ปฏิเสธ', tone: 'danger', reasonLabel: 'เหตุผลในการปฏิเสธ', detail: 'ใบเบิกจะถูกปิดและดำเนินการต่อไม่ได้' },
  cancel: { title: 'ยกเลิกใบเบิก', confirmText: 'ยกเลิกใบเบิก', cancelText: 'ปิด', tone: 'danger', detail: 'Work ในใบเบิกนี้จะกลับไปเลือกเบิกใหม่ได้' },
  payable: { title: 'ตั้งสถานะพร้อมจ่าย', confirmText: 'พร้อมจ่าย', tone: 'primary', detail: 'ใบเบิกจะเปลี่ยนเป็นสถานะ PAYABLE' },
}

export function commissionActionConfirm(action: CommissionAction, requestNo: string): ConfirmOptions {
  const { detail, ...options } = actions[action]
  return { ...options, message: `ใบเบิก ${requestNo} — ${detail}` }
}
