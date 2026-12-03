'use client'

import { useEffect, useState } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { CommissionsAPI, UploadAPI, resolveFileUrl } from '@/lib/api'
import type { CommissionRequest } from '@/types'
import { useAuthStore } from '@/store/auth'
import toast from 'react-hot-toast'
import { ArrowLeft, Loader2, Printer, Paperclip } from 'lucide-react'
import { canApproveCommission } from '@/lib/commissionApproval'
import CommissionPrint from '@/components/CommissionPrint'

export default function CommissionDetailPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { user } = useAuthStore()
  const [doc, setDoc] = useState<CommissionRequest | null>(null)
  const [loading, setLoading] = useState(true)
  const [acting, setActing] = useState(false)
  const [paymentDate, setPaymentDate] = useState('')
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentReference, setPaymentReference] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('')

  const load = () => {
    setLoading(true)
    CommissionsAPI.get(id)
      .then(request => {
        setDoc(request)
        setPaymentAmount(String(request.totalCommissionAmount || ''))
      })
      .catch(error => toast.error(String(error)))
      .finally(() => setLoading(false))
  }

  useEffect(() => { load() }, [id])

  const action = async (name: 'submit' | 'approve' | 'return' | 'reject' | 'cancel' | 'payable') => {
    if (!doc || acting) return
    let comment = ''
    if (name === 'return' || name === 'reject') {
      const input = window.prompt(name === 'return' ? 'ระบุเหตุผลในการส่งกลับ' : 'ระบุเหตุผลในการปฏิเสธ')
      if (input === null) return
      comment = input.trim()
      if (!comment) {
        toast.error('กรุณาระบุเหตุผล')
        return
      }
    }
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

  const pay = async () => {
    if (!doc || acting) return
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

  const upload = async (files: FileList | null) => {
    if (!files?.length || !doc) return
    setActing(true)
    try {
      await UploadAPI.upload(Array.from(files), { commissionRequestId: doc.id, category: 'commission' })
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
  const canApproveStep = canApproveCommission(doc, user)
  const printCommission = () => {
    const originalTitle = document.title
    document.title = doc.requestNo
    try {
      window.print()
    } finally {
      document.title = originalTitle
    }
  }

  return (
    <>
    <div className="commission-screen-content max-w-5xl mx-auto space-y-5">
      <div className="flex items-center gap-3">
        <button onClick={() => router.push('/commissions')} className="p-1.5 rounded-lg hover:bg-gray-200"><ArrowLeft size={18} /></button>
        <div className="flex-1">
          <h2 className="page-title">{doc.requestNo}</h2>
          <p className="page-sub">สถานะ {doc.status} · Approval Step {doc.currentApprovalStep}</p>
        </div>
        <button className="btn-secondary flex items-center gap-2" onClick={printCommission}><Printer size={16} />พิมพ์เอกสาร Commission</button>
      </div>

      <div className="card p-5">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
          <div>Sale: <b>{doc.saleUser?.fullName || '-'}</b></div>
          <div>Request Date: <b>{new Date(doc.requestDate).toLocaleDateString('th-TH')}</b></div>
          <div>จำนวน Work: <b>{doc.totalWork}</b></div>
          <div className="sm:col-span-3 text-lg">ยอดรวม: <b>฿{formatMoney(doc.totalCommissionAmount)}</b></div>
        </div>
      </div>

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
        {canEdit && <input type="file" multiple onChange={event => upload(event.target.files)} className="mb-3" />}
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
          <div className="flex gap-2">
            {canApproveStep && <button className="btn-primary" onClick={() => action('approve')} disabled={acting}>Approve ขั้น {doc.currentApprovalStep}</button>}
            {canApproveStep && (
              <>
                <button className="btn-secondary" onClick={() => action('return')} disabled={acting}>Return</button>
                <button className="btn-secondary" onClick={() => action('reject')} disabled={acting}>Reject</button>
              </>
            )}
            {doc.saleUserId === user?.id && <button className="btn-secondary" onClick={() => action('cancel')} disabled={acting}>Cancel</button>}
          </div>
        </div>
      )}

      {['DRAFT', 'RETURNED'].includes(doc.status) && doc.saleUserId === user?.id && (
        <div className="card p-5 flex gap-2">
          <button className="btn-primary" onClick={() => action('submit')} disabled={acting}>Submit</button>
          <button className="btn-secondary" onClick={refreshAmounts} disabled={acting}>อัปเดตยอดจาก WO</button>
          <button className="btn-secondary" onClick={() => action('cancel')} disabled={acting}>Cancel</button>
        </div>
      )}

      {doc.status === 'APPROVED' && ['admin', 'admin_mgr', 'director'].includes(user?.role || '') && (
        <div className="card p-5"><button className="btn-primary" onClick={() => action('payable')} disabled={acting}>Mark as Payable</button></div>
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
          <button className="btn-primary" onClick={pay} disabled={acting}>บันทึก Paid</button>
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
    <CommissionPrint doc={doc} />
    </>
  )
}
