'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { CommissionsAPI, UploadAPI, downloadBlob, resolveFileUrl } from '@/lib/api'
import type { CommissionRequest } from '@/types'
import { useAuthStore } from '@/store/auth'
import toast from 'react-hot-toast'
import { ArrowLeft, Eye, Loader2, Printer, Paperclip, Send, RefreshCw, XCircle, Check, RotateCcw, Wallet, X } from 'lucide-react'
import { canApproveCommission } from '@/lib/commissionApproval'
import CommissionPrint from '@/components/CommissionPrint'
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
  const [coverFields, setCoverFields] = useState({ saleIdCardText: '', customerIdCardText: '', coverRemark: '' })

  useEffect(() => {
    if (!previewOpen) return
    const originalOverflow = document.body.style.overflow
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === 'Escape') setPreviewOpen(false) }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = originalOverflow
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [previewOpen])

  const load = () => {
    setLoading(true)
    CommissionsAPI.get(id)
      .then(request => {
        setDoc(request)
        setPaymentAmount(String(request.totalCommissionAmount || ''))
        setCoverFields({
          saleIdCardText: request.saleIdCardText || '',
          customerIdCardText: request.customerIdCardText || '',
          coverRemark: request.coverRemark || '',
        })
      })
      .catch(error => toast.error(String(error)))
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

  const upload = async (fileList: FileList | null) => {
    if (!fileList?.length || !doc || acting) return
    const files = Array.from(fileList)
    if (!await confirm({
      title: 'แนบไฟล์',
      message: <>แนบไฟล์ในใบเบิก {doc.requestNo}<ul className="mt-2 list-disc pl-5">{files.map(file => <li key={file.name} className="break-all">{file.name}</li>)}</ul></>,
      confirmText: `แนบ ${files.length} ไฟล์`,
      tone: 'info',
    })) return
    setActing(true)
    try {
      await UploadAPI.upload(files, { commissionRequestId: doc.id, category: 'commission' })
      toast.success('แนบไฟล์สำเร็จ')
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
  const coverDirty = coverFields.saleIdCardText !== (doc.saleIdCardText || '')
    || coverFields.customerIdCardText !== (doc.customerIdCardText || '')
    || coverFields.coverRemark !== (doc.coverRemark || '')
  const canApproveStep = canApproveCommission(doc, user)
  const printCommission = async () => {
    if (pdfLoading) return
    if (!await confirm({
      title: 'พิมพ์เอกสาร Commission',
      message: `สร้าง PDF ใบปะหน้าและ Commission Request Form ของใบเบิก ${doc.requestNo}`,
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
        }} disabled={acting} aria-label="กลับไปหน้ารายการ Commission" className="btn-ghost p-1.5"><ArrowLeft size={18} /></button>
        <div className="flex-1">
          <h2 className="page-title">{doc.requestNo}</h2>
          <p className="page-sub">สถานะ {doc.status} · Approval Step {doc.currentApprovalStep}</p>
        </div>
        <button className="btn-outline" onClick={() => setPreviewOpen(true)} disabled={acting || coverDirty}><Eye size={16} />พรีวิว</button>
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
          <label className="block text-sm">
            Commission Sale - ใช้บัตรประชาชน
            <input name="saleIdCardText" type="text" className="form-input w-full mt-1" value={coverFields.saleIdCardText} readOnly={!canEdit} disabled={acting}
              onChange={event => setCoverFields(current => ({ ...current, saleIdCardText: event.target.value }))} />
          </label>
          <label className="block text-sm">
            Commission Customer - ใช้บัตรประชาชน
            <input name="customerIdCardText" type="text" className="form-input w-full mt-1" value={coverFields.customerIdCardText} readOnly={!canEdit} disabled={acting}
              onChange={event => setCoverFields(current => ({ ...current, customerIdCardText: event.target.value }))} />
          </label>
        </div>
        <label className="block text-sm">
          หมายเหตุ
          <textarea name="coverRemark" className="form-input w-full mt-1" rows={3} value={coverFields.coverRemark} readOnly={!canEdit} disabled={acting}
            onChange={event => setCoverFields(current => ({ ...current, coverRemark: event.target.value }))} />
        </label>
        {canEdit && <button type="submit" className="btn-primary" disabled={acting || !coverDirty}>บันทึกข้อมูลใบปะหน้า</button>}
        {coverDirty && <p className="text-sm text-amber-700">มีข้อมูลที่ยังไม่บันทึก กรุณาบันทึกก่อนพรีวิว พิมพ์ หรือส่งอนุมัติ</p>}
      </form>

      <div className="card p-5 overflow-x-auto">
        <h3 className="font-semibold mb-3">รายละเอียด Work</h3>
        <table className="data-table">
          <thead><tr><th>Work</th><th>ลูกค้า</th><th>โครงการ</th><th className="text-right">PO</th><th className="text-right">MIN</th><th className="text-right">Base</th><th className="text-right">Rate</th><th className="text-right">Commission</th></tr></thead>
          <tbody>
            {(doc.details || []).map(detail => (
              <tr key={detail.id}>
                <td className="font-mono">{detail.workNo}</td>
                <td>{detail.customerNameSnapshot}</td>
                <td>{detail.projectNameSnapshot}</td>
                <td className="text-right">{formatMoney(detail.poAmountSnapshot)}</td>
                <td className="text-right">{formatMoney(detail.minAmountSnapshot)}</td>
                <td className="text-right">{formatMoney(detail.commissionBaseSnapshot)}</td>
                <td className="text-right">{Number(detail.commissionRateSnapshot) * 100}%</td>
                <td className="text-right font-semibold">{formatMoney(detail.commissionAmount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card p-5">
        <h3 className="font-semibold mb-3 flex items-center gap-2"><Paperclip size={16} />ไฟล์แนบ</h3>
        {canEdit && <input type="file" multiple disabled={acting || coverDirty} onChange={event => {
          void upload(event.target.files)
          event.target.value = ''
        }} className="mb-3" />}
        {(doc.attachments || []).length === 0 ? <p className="text-sm text-gray-500">ไม่มีไฟล์แนบ</p> : (
          <div className="space-y-2">
            {doc.attachments?.map(att => (
              <a key={att.id} className="block text-sm text-blue-700 underline" href={resolveFileUrl(att.fileUrl || '')} target="_blank" rel="noreferrer">{att.originalName}</a>
            ))}
          </div>
        )}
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
          <button className="btn-danger" onClick={() => action('cancel')} disabled={acting}><XCircle size={16} />Cancel</button>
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
          <button type="button" className="btn-outline btn-sm" onClick={printCommission} disabled={pdfLoading}>
            {pdfLoading ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
            {pdfLoading ? 'กำลังสร้าง PDF…' : 'พิมพ์'}
          </button>
          <button
            type="button"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-800"
            onClick={() => setPreviewOpen(false)}
            aria-label="ปิดพรีวิว"
          >
            <X size={16} />
          </button>
        </div>
        <div className="commission-preview-frame min-h-0 min-w-0 flex-1 overflow-auto overscroll-contain p-3 sm:p-5">
          <CommissionPrint doc={doc} />
        </div>
      </div>
    )}
    {dialog}
    </>
  )
}
