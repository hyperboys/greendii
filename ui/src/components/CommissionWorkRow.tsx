'use client'

import { useRef, useState } from 'react'
import { ChevronRight, Coins, Eye, FileText, Paperclip, Pencil, Receipt, Upload } from 'lucide-react'
import type { Attachment, CommissionRequestDetail } from '@/types'
import { CommissionsAPI, UploadAPI, resolveFileUrl } from '@/lib/api'

const money = (value: number | string) =>
  Number(value).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default function CommissionWorkRow({
  detail, requestId, rowVersion, attachments, canEdit, disabled, onSaved, onEditing, onBusy,
}: {
  detail: CommissionRequestDetail
  requestId: string
  rowVersion: number
  attachments: Attachment[]
  canEdit: boolean
  disabled: boolean
  onSaved: () => Promise<void>
  onEditing: (dirty: boolean) => void
  onBusy: (busy: boolean) => void
}) {
  const [amount, setAmount] = useState(String(detail.customerCommissionAmount ?? 0))
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const saving = useRef(false)
  const files = attachments.filter(file => file.category === 'commission-invoice' && file.commissionRequestDetailId === detail.id)
  const dirty = amount.trim() === '' || Number(amount) !== Number(detail.customerCommissionAmount ?? 0)
  const locked = disabled || busy

  const perform = async (action: () => Promise<unknown>) => {
    if (locked || saving.current) return
    saving.current = true
    setBusy(true)
    onBusy(true)
    setError('')
    try {
      await action()
      onEditing(false)
      await onSaved()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      saving.current = false
      onBusy(false)
    }
  }

  return (
    <>
      <tr className={open ? 'bg-green-50/70' : undefined}>
        <td className="whitespace-nowrap">
          <button type="button" aria-expanded={open} aria-controls={`commission-work-${detail.id}`}
            onClick={() => setOpen(current => !current)}
            className="group flex items-start gap-2 text-left rounded-md -m-1 p-1 hover:bg-green-100/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-600">
            <ChevronRight size={16} className={`mt-0.5 shrink-0 text-green-700 transition-transform duration-200 ${open ? 'rotate-90' : ''}`} />
            <span className="flex flex-col gap-1">
              <span className="font-mono font-semibold text-gray-900 group-hover:text-green-800">{detail.workNo}</span>
              <span className="flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full border border-green-200 bg-white px-2 py-0.5 text-[11px] font-medium text-green-700">
                  {canEdit ? <Pencil size={10} /> : <Eye size={10} />}{open ? 'ย่อ' : canEdit ? 'แก้ไข' : 'ดู'}
                </span>
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${files.length ? 'bg-blue-50 text-blue-700' : 'bg-gray-100 text-gray-500'}`}
                  title="จำนวน Invoice">
                  <Paperclip size={10} />{files.length}
                </span>
              </span>
            </span>
          </button>
        </td>
        <td>{detail.customerNameSnapshot}</td>
        <td>{detail.projectNameSnapshot}</td>
        <td className="text-right">{money(detail.poAmountSnapshot)}</td>
        <td className="text-right">{money(detail.minAmountSnapshot)}</td>
        <td className="text-right">{money(detail.commissionBaseSnapshot)}</td>
        <td className="text-right">{Number(detail.commissionRateSnapshot) * 100}%</td>
        <td className="text-right font-semibold">{money(detail.commissionAmount)}</td>
        <td className="text-right">{money(detail.customerCommissionAmount ?? 0)}</td>
      </tr>
      <tr hidden={!open} id={`commission-work-${detail.id}`}>
        <td colSpan={9} className="!p-0">
          <div className="border-l-4 border-green-600 bg-green-50/40 px-5 py-4 whitespace-normal">
            <div className="grid gap-4 md:grid-cols-2">
              <form className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm space-y-3" onSubmit={event => {
                event.preventDefault()
                void perform(() => CommissionsAPI.updateCustomerCommission(requestId, detail.id, amount, rowVersion))
              }}>
                <h4 className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                  <Coins size={16} className="text-green-700" />Customer Commission
                </h4>
                <label className="block text-xs text-gray-600">จำนวนเงิน (บาท)
                  <input aria-label={`Customer Commission ${detail.workNo}`} type="number" min="0" step="0.01"
                    className="form-input mt-1 block w-full text-right text-base" value={amount} readOnly={!canEdit} disabled={locked}
                    onChange={event => {
                      setAmount(event.target.value)
                      onEditing(event.target.value.trim() === '' || Number(event.target.value) !== Number(detail.customerCommissionAmount ?? 0))
                    }} required />
                </label>
                {canEdit && <div className="flex flex-wrap gap-2">
                  <button className="btn-primary" type="submit" disabled={locked || !dirty}>บันทึก</button>
                  {dirty && <button className="btn-outline" type="button" disabled={locked} onClick={() => {
                    setAmount(String(detail.customerCommissionAmount ?? 0))
                    onEditing(false)
                    setError('')
                  }}>ยกเลิกการแก้ไข</button>}
                </div>}
                <p className="text-xs text-gray-500">แสดงในใบปะหน้าเท่านั้น ไม่เปลี่ยนยอด Commission Sale หรือยอดเบิก</p>
              </form>
              <div className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm space-y-3">
                <h4 className="flex items-center gap-2 text-sm font-semibold text-gray-800">
                  <Receipt size={16} className="text-green-700" />Invoice ของ {detail.workNo}
                  <span className="ml-auto rounded-full bg-gray-100 px-2 py-0.5 text-xs font-normal text-gray-600">{files.length} ไฟล์</span>
                </h4>
                {canEdit && <label className={`flex items-center justify-center gap-2 rounded-md border-2 border-dashed px-3 py-3 text-sm transition-colors ${locked || dirty ? 'cursor-not-allowed border-gray-200 text-gray-400' : 'cursor-pointer border-green-300 text-green-700 hover:bg-green-50'}`}>
                  <Upload size={16} />แนบ Invoice (PDF, JPG, PNG)
                  <input type="file" multiple accept=".pdf,.jpg,.jpeg,.png" className="sr-only"
                    disabled={locked || dirty} onChange={event => {
                      const selected = Array.from(event.target.files || [])
                      event.target.value = ''
                      if (selected.length) void perform(() => UploadAPI.upload(selected, {
                        category: 'commission-invoice', commissionRequestId: requestId, commissionRequestDetailId: detail.id,
                      }))
                    }} />
                </label>}
                {dirty && <p className="text-xs text-amber-700">กรุณาบันทึก Customer Commission ก่อนจัดการ Invoice</p>}
                {!files.length && <p className="text-sm text-gray-400 italic">ยังไม่มี Invoice</p>}
                {files.length > 0 && <ul className="divide-y divide-gray-100 rounded-md border border-gray-100">
                  {files.map(file => (
                    <li key={file.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                      <FileText size={16} className="shrink-0 text-gray-400" />
                      <a className="min-w-0 flex-1 truncate text-blue-700 hover:underline" title={file.originalName}
                        href={resolveFileUrl(file.fileUrl)} target="_blank" rel="noreferrer">{file.originalName}</a>
                      {canEdit && (deletingId === file.id ? (
                        <span className="flex shrink-0 items-center gap-2 text-xs">
                          <span className="text-gray-600">ลบไฟล์นี้?</span>
                          <button type="button" className="rounded bg-red-600 px-2 py-0.5 text-white hover:bg-red-700 disabled:opacity-50" disabled={locked || dirty}
                            onClick={() => void perform(() => UploadAPI.delete(file.id))}>ยืนยันลบ</button>
                          <button type="button" className="text-gray-500 hover:underline" disabled={locked} onClick={() => setDeletingId(null)}>ยกเลิก</button>
                        </span>
                      ) : <button type="button" className="shrink-0 text-xs text-red-600 hover:underline disabled:opacity-50" disabled={locked || dirty}
                        onClick={() => setDeletingId(file.id)}>ลบ</button>)}
                    </li>
                  ))}
                </ul>}
              </div>
            </div>
            {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
            {busy && <p role="status" className="mt-3 text-sm text-gray-500">กำลังบันทึก…</p>}
          </div>
        </td>
      </tr>
    </>
  )
}