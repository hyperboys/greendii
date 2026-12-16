'use client'

import { useEffect, useRef, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { CommissionsAPI, UploadAPI, downloadBlob, resolveFileUrl } from '@/lib/api'
import type { Attachment, CommissionRequest } from '@/types'
import { useAuthStore } from '@/store/auth'
import toast from 'react-hot-toast'
import { ArrowLeft, Eye, Loader2, Printer, Paperclip, Send, RefreshCw, XCircle, Check, RotateCcw, Wallet, X, Trash2 } from 'lucide-react'
import { canApproveCommission } from '@/lib/commissionApproval'
import CommissionPrint from '@/components/CommissionPrint'
import CommissionWorkRow from '@/components/CommissionWorkRow'
import { useConfirmDialog } from '@/components/ConfirmDialog'
import { commissionActionConfirm, type CommissionAction } from '@/lib/commissionConfirm'

export default function CommissionDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { user } = useAuthStore()
  const { confirm, dialog } = useConfirmDialog()
  const [doc, setDoc] = useState<CommissionRequest | null>(null)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [paymentDate, setPaymentDate] = useState('')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('')
  const [previewOpen, setPreviewOpen] = useState(false)
  const [pdfLoading, setPdfLoading] = useState(false)
  const [previewPdf, setPreviewPdf] = useState<{ blob: Blob; url: string } | null>(null)
  const previewRequest = useRef(0)
  const [coverFields, setCoverFields] = useState({ saleIdCardText: '', customerIdCardText: '', coverRemark: '' })
  const [workState, setWorkState] = useState<{ editId: string | null; busy: boolean }>({ editId: null, busy: false })

  useEffect(() => {
    if (!previewOpen) return
    const originalOverflow = document.body.style.overflow
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') closePreview() }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = originalOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [previewOpen])

  useEffect(() => () => { if (previewPdf) URL.revokeObjectURL(previewPdf.url) }, [previewPdf])

  function closePreview() {
    previewRequest.current += 1
    setPreviewOpen(false)
    setPreviewPdf(null)
    setPdfLoading(false)
  }

  // Preview the same server-generated PDF that "พิมพ์" downloads so both always match.
  const openPreview = async () => {
    if (!doc || pdfLoading) return
    const request = ++previewRequest.current
    setPreviewOpen(true)
    setPreviewPdf(null)
    setPdfLoading(true)
    try {
      const blob = await CommissionsAPI.pdf(doc.id)
      if (request === previewRequest.current) setPreviewPdf({ blob, url: URL.createObjectURL(blob) })
    } catch {
      if (request === previewRequest.current) {
        toast.error('สร้างพรีวิวไม่สำเร็จ')
        setPreviewOpen(false)
      }
    } finally {
      if (request === previewRequest.current) setPdfLoading(false)
    }
  }

  const load = (showLoading = true) => {
    if (showLoading) setLoading(true)
    return CommissionsAPI.get(id)
      .then(request => {
        setDoc(request)
        setPaymentAmount(String(request.totalCommissionAmount || ''))
        setCoverFields({
          saleIdCardText: request.saleIdCardText || '',
          customerIdCardText: request.customerIdCardText || '',
          coverRemark: request.coverRemark || '',
        })
      })
      .catch(error => { toast.error(String(error)) })
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [id])

  const action = async (name: CommissionAction) => {
    if (!doc || acting) return
    const result = await confirm(commissionActionConfirm(name, doc.requestNo))
    if (!result) return
    const comment = result.reason
    setActing(true)
    try {
      if (name === 'submit') await CommissionsAPI.submit(doc.id)
      if (name === 'approve') await CommissionsAPI.approve(doc.id, doc.rowVersion)
      if (name === 'return') await CommissionsAPI.return(doc.id, doc.rowVersion, comment)
      if (name === 'reject') await CommissionsAPI.reject(doc.id, doc.rowVersion, comment)
      if (name === 'cancel') await CommissionsAPI.cancel(doc.id)
      if (name === 'payable') await CommissionsAPI.payable(doc.id)
      toast.success('ดำเนินการสำเร็จ')
      load()
    } catch (error) {
      toast.error(String(error))
    } finally {
      setActing(false)
    }
  }

  const refreshAmounts = async () => {
    if (!doc || acting) return
    if (!await confirm({
      title: 'อัปเดตยอดจาก WO',
      message: `ดึงยอด PO / MIN ล่าสุดจาก WO มาคำนวณใบเบิก ${doc.requestNo} ใหม่`,
      confirmText: 'อัปเดตยอด',
      tone: 'info',
    })) return
    setActing(true)
    try {
      await CommissionsAPI.update(doc.id, (doc.details || []).map(detail => detail.workId), doc.rowVersion)
      toast.success('อัปเดตยอดจาก WO สำเร็จ')
      load()
    } catch (error) {
      toast.error(String(error))
    } finally {
      setActing(false)
    }
  }

  const saveCover = async () => {
    if (!doc || acting) return
    if (!await confirm({
      title: 'บันทึกข้อมูลใบปะหน้า',
      message: `บันทึกข้อมูลบัตรประชาชนและหมายเหตุของใบเบิก ${doc.requestNo}`,
      confirmText: 'บันทึก',
      tone: 'info',
    })) return
    setActing(true)
    try {
      await CommissionsAPI.updateCover(doc.id, { ...coverFields, rowVersion: doc.rowVersion })
      toast.success('บันทึกข้อมูลใบปะหน้าสำเร็จ')
      load()
    } catch (error) {
      toast.error(String(error))
    } finally {
      setActing(false)
    }
  }

  const pay = async () => {
    if (!doc || acting) return
    if (!await confirm({
      title: 'บันทึกการจ่าย',
      message: `บันทึกว่าใบเบิก ${doc.requestNo} จ่ายแล้ว ยอด ฿${formatMoney(paymentAmount)}`,
      confirmText: 'บันทึก Paid',
    })) return
    setActing(true)
    try {
      await CommissionsAPI.pay(doc.id, {
        paymentDate: paymentDate || undefined,
        paymentAmount: Number(paymentAmount),
        paymentReference,
        paymentMethod,
      })
      toast.success('บันทึกการจ่ายสำเร็จ')
      load()
    } catch (error) {
      toast.error(String(error))
    } finally {
      setActing(false)
    }
  }

  const upload = async (fileList: FileList | null, category: string, label: string) => {
    if (!fileList?.length || !doc || acting) return
    const files = Array.from(fileList)
    if (!await confirm({
      title: `แนบ${label}`,
      message: <>แนบ{label}ในใบเบิก {doc.requestNo}<ul className="mt-2 list-disc pl-5">{files.map(file => <li key={file.name} className="break-all">{file.name}</li>)}</ul></>,
      confirmText: `แนบ ${files.length} ไฟล์`,
      tone: 'info',
    })) return
    setActing(true)
    try {
      await UploadAPI.upload(files, { commissionRequestId: doc.id, category })
      toast.success('แนบไฟล์สำเร็จ')
      load()
    } catch (error) {
      toast.error(String(error))
    } finally {
      setActing(false)
    }
  }

  const removeAttachment = async (attachment: Attachment) => {
    if (!doc || acting) return
    if (!await confirm({
      title: 'ลบไฟล์แนบ',
      message: `ลบไฟล์ ${attachment.originalName} ออกจากใบเบิก ${doc.requestNo}`,
      confirmText: 'ลบ',
      tone: 'danger',
    })) return
    setActing(true)
    try {
      await UploadAPI.delete(attachment.id)
      toast.success('ลบไฟล์แนบสำเร็จ')
      load()
    } catch (error) {
      toast.error(String(error))
    } finally {
      setActing(false)
    }
  }

  const formatMoney = (value: number | string | null | undefined) =>
    new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value || 0))

  if (loading) return <div className="text-center py-16 text-gray-400"><Loader2 className="animate-spin mx-auto" /></div>
  if (!doc) return <div className="text-center py-16 text-gray-400">ไม่พบเอกสาร</div>

  const canEdit = ['DRAFT', 'RETURNED'].includes(doc.status) && doc.saleUserId === user?.id
  const coverDirty = Boolean(workState.editId || workState.busy) || coverFields.saleIdCardText !== (doc.saleIdCardText || '')
    || coverFields.customerIdCardText !== (doc.customerIdCardText || '')
    || coverFields.coverRemark !== (doc.coverRemark || '')
  const canApproveStep = canApproveCommission(doc, user)
  const printCommission = async () => {
    if (pdfLoading) return
    if (!await confirm({
      title: 'พิมพ์เอกสาร Commission',
      message: `สร้าง PDF ใบเบิก ${doc.requestNo} พร้อมใบปะหน้า, Commission Request Form และเอกสาร PO, QO, WO, MIN ของแต่ละงาน โดยแนบสำเนาบัตรประชาชนไว้ท้ายเอกสาร`,
      confirmText: 'พิมพ์',
      tone: 'info',
    })) return
    setPdfLoading(true)
    toast.loading('กำลังสร้าง PDF…', { id: 'commission-pdf' })
    try {
      downloadBlob(await CommissionsAPI.pdf(doc.id), `${doc.requestNo}.pdf`)
      toast.success('สำเร็จ', { id: 'commission-pdf' })
    } catch {
      toast.error('สร้าง PDF ไม่สำเร็จ', { id: 'commission-pdf' })
    } finally {
      setPdfLoading(false)
    }
  }

  return (
    <>
    <div className="commission-screen-content max-w-5xl mx-auto space-y-5">
      <div className="flex items-center gap-3">
        <button onClick={async () => {
          if (await confirm({ title: 'กลับไปหน้ารายการ', message: 'กลับไปหน้ารายการ Commission', confirmText: 'กลับ', tone: 'info' })) router.push('/commissions')
        }} disabled={acting || workState.busy || Boolean(workState.editId)} aria-label="กลับไปหน้ารายการ Commission" className="btn-ghost p-1.5"><ArrowLeft size={18} /></button>
        <div className="flex-1">
          <h2 className="page-title">{doc.requestNo}</h2>
          <p className="page-sub">สถานะ {doc.status} · Approval Step {doc.currentApprovalStep}</p>
        </div>
        <button className="btn-outline" onClick={openPreview} disabled={acting || pdfLoading || coverDirty}><Eye size={16} />พรีวิว</button>
        <button className="btn-outline" onClick={printCommission} disabled={acting || pdfLoading || coverDirty}>
          {pdfLoading ? <Loader2 size={16} className="animate-spin" /> : <Printer size={16} />}
          {pdfLoading ? 'กำลังสร้าง PDF…' : 'พิมพ์'}
        </button>
      </div>

      <div className="card p-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div>Sale: <b>{doc.saleUser?.fullName || '-'}</b></div>
          <div>Request Date: <b>{new Date(doc.requestDate).toLocaleDateString('th-TH')}</b></div>
          <div>จำนวน Work: <b>{doc.totalWork}</b></div>
          <div className="sm:col-span-3 text-lg">ยอดรวม: <b>฿{formatMoney(doc.totalCommissionAmount)}</b></div>
        </div>
      </div>

      <form className="card p-5 space-y-3" onSubmit={event => { event.preventDefault(); void saveCover() }}>
        <h3 className="font-semibold">ข้อมูลใบปะหน้า Commission</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {([
            ['saleIdCardText', 'Commission Sale - ใช้บัตรประชาชน', 'commission-sale-id-card', 'รูปบัตรประชาชน Sale'],
            ['customerIdCardText', 'Commission Customer - ใช้บัตรประชาชน', 'commission-customer-id-card', 'รูปบัตรประชาชน Customer'],
          ] as const).map(([field, label, category, fileLabel]) => {
            const files = (doc.attachments || []).filter(att => att.category === category)
            return (
              <div key={field} className="space-y-2">
                <label className="block text-sm">
                  {label}
                  <input name={field} type="text" className="form-input w-full mt-1" value={coverFields[field]} readOnly={!canEdit} disabled={acting || workState.busy || Boolean(workState.editId)}
                    onChange={event => setCoverFields(current => ({ ...current, [field]: event.target.value }))} />
                </label>
                <div className="text-sm">
                  <div className="text-gray-600 mb-1">{fileLabel}</div>
                  {canEdit && <input name={category} type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" multiple
                    disabled={acting || coverDirty} className="mb-2 block w-full text-sm" onChange={event => {
                      void upload(event.target.files, category, fileLabel)
                      event.target.value = ''
                    }} />}
                  {files.length === 0 ? <p className="text-gray-500">ยังไม่มีไฟล์แนบ</p> : (
                    <div className="flex flex-wrap gap-2">
                      {files.map(att => (
                        <div key={att.id} className="flex items-center gap-1 rounded border p-1">
                          <a href={resolveFileUrl(att.fileUrl || '')} target="_blank" rel="noreferrer" className="flex items-center gap-2 text-blue-700 underline">
                            {att.mimeType?.startsWith('image/')
                              ? <img src={resolveFileUrl(att.fileUrl || '')} alt={att.originalName} className="h-16 w-24 object-cover rounded" />
                              : <Paperclip size={14} />}
                            <span className="max-w-[10rem] truncate">{att.originalName}</span>
                          </a>
                          {canEdit && <button type="button" className="btn-ghost p-1 text-red-600" aria-label={`ลบ ${att.originalName}`}
                            onClick={() => removeAttachment(att)} disabled={acting || coverDirty}><Trash2 size={14} /></button>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
        <label className="block text-sm">
          หมายเหตุ
          <textarea name="coverRemark" className="form-input w-full mt-1" rows={3} value={coverFields.coverRemark} readOnly={!canEdit} disabled={acting || workState.busy || Boolean(workState.editId)}
            onChange={event => setCoverFields(current => ({ ...current, coverRemark: event.target.value }))} />
        </label>
        {canEdit && <button type="submit" className="btn-primary" disabled={acting || workState.busy || Boolean(workState.editId) || !coverDirty}>บันทึกข้อมูลใบปะหน้า</button>}
        {coverDirty && <p className="text-sm text-amber-700">มีข้อมูล Work หรือใบปะหน้าที่ยังไม่บันทึก กรุณาบันทึกก่อนพรีวิว พิมพ์ หรือส่งอนุมัติ</p>}
      </form>

      <div className="card p-5 overflow-x-auto">
        <h3 className="font-semibold mb-3">รายละเอียด Work</h3>
        <table className="data-table">
          <thead><tr><th>Work</th><th>ลูกค้า</th><th>โครงการ</th><th className="text-right">PO</th><th className="text-right">MIN</th><th className="text-right">Base</th><th className="text-right">Rate</th><th className="text-right">Commission</th><th className="text-right">Customer Commission</th></tr></thead>
          <tbody>
            {(doc.details || []).map(detail => (
              <CommissionWorkRow key={detail.id} detail={detail} requestId={doc.id} rowVersion={doc.rowVersion}
                attachments={doc.attachments || []} canEdit={canEdit}
                disabled={acting || workState.busy || Boolean(workState.editId && workState.editId !== detail.id)
                  || coverFields.saleIdCardText !== (doc.saleIdCardText || '')
                  || coverFields.customerIdCardText !== (doc.customerIdCardText || '')
                  || coverFields.coverRemark !== (doc.coverRemark || '')}
                onEditing={dirty => setWorkState(current => ({ ...current, editId: dirty ? detail.id : null }))}
                onBusy={busy => setWorkState(current => ({ ...current, busy }))} onSaved={() => load(false)} />
            ))}
          </tbody>
        </table>
      </div>

      {doc.status === 'IN_REVIEW' && (
        <div className="card p-5">
          <h3 className="font-semibold mb-3">Approval Action</h3>
          <div className="flex flex-wrap gap-3">
            {canApproveStep && <button className="btn-primary" onClick={() => action('approve')} disabled={acting}><Check size={16} />Approve ขั้น {doc.currentApprovalStep}</button>}
            {canApproveStep && (
              <>
                <button className="btn-warning" onClick={() => action('return')} disabled={acting}><RotateCcw size={16} />Return</button>
                <button className="btn-danger" onClick={() => action('reject')} disabled={acting}><XCircle size={16} />Reject</button>
              </>
            )}
            {doc.saleUserId === user?.id && <button className="btn-danger" onClick={() => action('cancel')} disabled={acting}><XCircle size={16} />Cancel</button>}
          </div>
        </div>
      )}

      {['DRAFT', 'RETURNED'].includes(doc.status) && doc.saleUserId === user?.id && (
        <div className="card p-5 flex flex-wrap gap-3">
          <button className="btn-primary" onClick={() => action('submit')} disabled={acting || coverDirty}><Send size={16} />Submit</button>
          <button className="btn-outline" onClick={refreshAmounts} disabled={acting || coverDirty}><RefreshCw size={16} />อัปเดตยอดจาก WO</button>
          <button className="btn-danger" onClick={() => action('cancel')} disabled={acting || workState.busy || Boolean(workState.editId)}><XCircle size={16} />Cancel</button>
        </div>
      )}

      {doc.status === 'APPROVED' && ['admin', 'admin_mgr', 'director'].includes(user?.role || '') && (
        <div className="card p-5"><button className="btn-primary" onClick={() => action('payable')} disabled={acting}><Wallet size={16} />Mark as Payable</button></div>
      )}

      {doc.status === 'PAYABLE' && (
        <div className="card p-5 space-y-3">
          <h3 className="font-semibold">บันทึกการจ่าย</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm">Payment Date<input className="input mt-1" type="date" value={paymentDate} onChange={event => setPaymentDate(event.target.value)} /></label>
            <label className="text-sm">Payment Amount<input className="input mt-1" value={paymentAmount} onChange={event => setPaymentAmount(event.target.value)} /></label>
            <label className="text-sm">Payment Reference<input className="input mt-1" value={paymentReference} onChange={event => setPaymentReference(event.target.value)} /></label>
            <label className="text-sm">Payment Method<input className="input mt-1" value={paymentMethod} onChange={event => setPaymentMethod(event.target.value)} /></label>
          </div>
          <button className="btn-primary" onClick={pay} disabled={acting}><Wallet size={16} />บันทึก Paid</button>
        </div>
      )}

      <div className="card p-5">
        <h3 className="font-semibold mb-3">Approval Timeline</h3>
        {(doc.approvalLogs || []).length === 0 ? <p className="text-sm text-gray-500">ยังไม่มีประวัติ</p> : (
          <div className="space-y-2">
            {doc.approvalLogs?.map(log => (
              <div key={log.id} className="text-sm border-b pb-2">
                <b>{log.action}</b> · Step {log.step} · {log.approver?.fullName || '-'} · {new Date(log.actedAt).toLocaleString('th-TH')}
                {log.comment && <div className="text-gray-600">{log.comment}</div>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
    {!previewOpen && <CommissionPrint doc={doc} />}
    {previewOpen && (
      <div className="commission-preview-modal fixed inset-0 z-50 flex flex-col bg-gray-950/75 p-2 sm:p-4 lg:p-6">
        <div className="flex flex-wrap items-center gap-2 rounded-t-lg border-b border-gray-200 bg-white px-3 py-3 shadow-sm sm:px-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-gray-800">พรีวิวเอกสาร Commission</div>
            <div className="truncate text-xs text-gray-500">{doc.requestNo} · {doc.saleUser?.fullName || '-'}</div>
          </div>
          <button type="button" className="btn-outline btn-sm" onClick={() => previewPdf && downloadBlob(previewPdf.blob, `${doc.requestNo}.pdf`)} disabled={!previewPdf}>
            {pdfLoading ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
            {pdfLoading ? 'กำลังสร้าง PDF…' : 'พิมพ์'}
          </button>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800"
            onClick={closePreview}
            aria-label="ปิดพรีวิว"
          >
            <X size={16} />
          </button>
        </div>
        <div className="commission-preview-frame min-h-0 min-w-0 flex-1 rounded-b-lg">
          {previewPdf ? (
            <iframe title={`พรีวิว ${doc.requestNo}`} src={previewPdf.url} className="h-full w-full border-0 bg-white" />
          ) : (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-gray-600">
              <Loader2 size={18} className="animate-spin" />กำลังสร้างพรีวิว PDF…
            </div>
          )}
        </div>
      </div>
    )}
    {dialog}
    </>
  )
}
