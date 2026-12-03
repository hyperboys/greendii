'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CommissionsAPI } from '@/lib/api'
import type { CommissionRequest, WorkOrder } from '@/types'
import toast from 'react-hot-toast'
import { BadgeDollarSign, Loader2, Send } from 'lucide-react'
import { useAuthStore } from '@/store/auth'
import { canApproveCommission } from '@/lib/commissionApproval'

export default function CommissionsPage() {
  const router = useRouter()
  const [works, setWorks] = useState<Array<WorkOrder & { poAmount: string; minAmount: string; commissionAmount: string; remainingCommission: string }>>([])
  const [requests, setRequests] = useState<CommissionRequest[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const { user } = useAuthStore()

  const load = async () => {
    setLoading(true)
    try {
      const [eligible, list] = await Promise.all([
        CommissionsAPI.eligibleWorks(),
        CommissionsAPI.list(),
      ])
      setWorks(eligible)
      setRequests(Array.isArray(list) ? list : [])
    } catch (error) {
      toast.error(String(error))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const createRequest = async () => {
    if (creating) return
    if (!selected.length) {
      toast.error('กรุณาเลือก Work อย่างน้อยหนึ่งรายการ')
      return
    }
    if (!window.confirm(`ยืนยันสร้างใบเบิก Commission จาก Work ${selected.length} รายการหรือไม่?`)) return
    setCreating(true)
    try {
      await CommissionsAPI.create(selected)
      setSelected([])
      toast.success('สร้างใบเบิกคอมมิชชันแล้ว')
      await load()
    } catch (error) {
      toast.error(String(error))
    } finally {
      setCreating(false)
    }
  }

  const toggle = (id: string) => {
    setSelected(current => current.includes(id) ? current.filter(value => value !== id) : [...current, id])
  }

  const formatMoney = (value: number | string | null | undefined) =>
    new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value || 0))

  const runAction = async (request: CommissionRequest, action: 'submit' | 'approve' | 'return' | 'reject' | 'cancel' | 'payable') => {
    let comment = ''
    if (action === 'return' || action === 'reject') {
      const input = window.prompt(action === 'return' ? 'ระบุเหตุผลในการส่งกลับ' : 'ระบุเหตุผลในการปฏิเสธ')
      if (input === null) return
      comment = input.trim()
      if (!comment) {
        toast.error('กรุณาระบุเหตุผล')
        return
      }
    }
    if (!window.confirm(`ยืนยัน ${action} ใบเบิก ${request.requestNo} หรือไม่?`)) return
    try {
      if (action === 'submit') await CommissionsAPI.submit(request.id)
      if (action === 'approve') await CommissionsAPI.approve(request.id, request.rowVersion)
      if (action === 'return') await CommissionsAPI.return(request.id, request.rowVersion, comment)
      if (action === 'reject') await CommissionsAPI.reject(request.id, request.rowVersion, comment)
      if (action === 'cancel') await CommissionsAPI.cancel(request.id)
      if (action === 'payable') await CommissionsAPI.payable(request.id)
      toast.success('ดำเนินการสำเร็จ')
      await load()
    } catch (error) {
      toast.error(String(error))
    }
  }

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div>
          <h2 className="page-title">Commission Request</h2>
          <p className="page-sub">เลือก Work ที่มีสิทธิ์เบิกค่าคอมมิชชันและติดตามใบเบิก</p>
        </div>
      </div>

      {loading ? (
        <div className="card p-12 text-center text-gray-400">
          <Loader2 className="animate-spin mx-auto mb-2" />กำลังโหลด…
        </div>
      ) : (
        <>
          <div className="card p-5">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-gray-800">Work พร้อมเบิก</h3>
              <button className="btn-primary flex items-center gap-2" onClick={createRequest} disabled={creating}>
                {creating ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
                สร้างใบเบิก ({selected.length})
              </button>
            </div>
            {works.length === 0 ? (
              <p className="text-sm text-gray-500">ไม่มี Work ที่พร้อมเบิก</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead>
                    <tr><th></th><th>Work</th><th>ลูกค้า</th><th>โครงการ</th><th className="text-right">PO</th><th className="text-right">MIN</th><th className="text-right">Commission</th><th className="text-right">คงเหลือ</th></tr>
                  </thead>
                  <tbody>
                    {works.map(work => (
                      <tr key={work.id}>
                        <td><input type="checkbox" checked={selected.includes(work.id)} onChange={() => toggle(work.id)} /></td>
                        <td className="font-mono text-xs font-semibold text-green-dark">{work.woNo}</td>
                        <td>{work.customerName}</td>
                        <td>{work.project}</td>
                        <td className="text-right">฿{formatMoney(work.poAmount)}</td>
                        <td className="text-right">฿{formatMoney(work.minAmount)}</td>
                        <td className="text-right">฿{formatMoney(work.commissionAmount)}</td>
                        <td className="text-right">฿{formatMoney(work.remainingCommission)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card p-5">
            <h3 className="font-semibold text-gray-800 mb-4 flex items-center gap-2">
              <BadgeDollarSign size={18} /> ใบเบิกคอมมิชชัน
            </h3>
            {requests.length === 0 ? (
              <p className="text-sm text-gray-500">ยังไม่มีใบเบิก</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="data-table">
                  <thead><tr><th>เลขที่</th><th>วันที่</th><th>Sale</th><th className="text-right">ยอดรวม</th><th>สถานะ</th></tr></thead>
                  <tbody>
                    {requests.map(request => (
                      <tr
                        key={request.id}
                        className="cursor-pointer"
                        onClick={event => {
                          if (event.target instanceof Element && event.target.closest('a, button')) return
                          router.push(`/commissions/${request.id}`)
                        }}
                      >
                        <td><a className="font-mono text-xs font-semibold text-green-dark underline" href={`/commissions/${request.id}`}>{request.requestNo}</a></td>
                        <td>{new Date(request.requestDate).toLocaleDateString('th-TH')}</td>
                        <td>{request.saleUser?.fullName || '-'}</td>
                        <td className="text-right">฿{formatMoney(request.totalCommissionAmount)}</td>
                        <td>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="badge badge-info">{request.status}</span>
                            {['DRAFT', 'RETURNED'].includes(request.status) && request.saleUserId === user?.id && (
                              <>
                                <button className="btn-primary btn-sm" onClick={() => runAction(request, 'submit')}>Submit</button>
                                <button className="btn-danger btn-sm" onClick={() => runAction(request, 'cancel')}>Cancel</button>
                              </>
                            )}
                            {request.status === 'IN_REVIEW' && request.saleUserId === user?.id && (
                              <button className="btn-danger btn-sm" onClick={() => runAction(request, 'cancel')}>Cancel</button>
                            )}
                            {canApproveCommission(request, user) && (
                              <>
                                <button className="btn-primary btn-sm" onClick={() => runAction(request, 'approve')}>Approve</button>
                                <button className="btn-warning btn-sm" onClick={() => runAction(request, 'return')}>Return</button>
                                <button className="btn-danger btn-sm" onClick={() => runAction(request, 'reject')}>Reject</button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
