'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import CommissionPrint from '@/components/CommissionPrint'
import WorkOrderPrint, { type PrintableWorkOrder } from '@/components/WorkOrderPrint'
import type { CommissionRequest } from '@/types'
import { getTokenFromQuery, apiGet, signalPrintReady } from '../../_lib'

type PrintDocument =
  | { kind: 'commission'; doc: CommissionRequest; section: string | null }
  | { kind: 'work'; doc: PrintableWorkOrder }

export default function PrintCommissionPage() {
  const { id } = useParams<{ id: string }>()
  const [result, setResult] = useState<PrintDocument | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    const work = query.get('work')
    const token = getTokenFromQuery()
    const request = work
      ? apiGet<PrintableWorkOrder>(`/commissions/${id}/details/${encodeURIComponent(work)}/work-order`, token)
          .then(doc => setResult({ kind: 'work', doc }))
      : apiGet<CommissionRequest>(`/commissions/${id}`, token)
          .then(doc => setResult({ kind: 'commission', doc, section: query.get('section') }))
    request.catch(e => setError(String(e)))
  }, [id])

  useEffect(() => {
    if (result?.kind === 'commission') void signalPrintReady()
  }, [result])

  if (error) return <div style={{ padding: 20, color: 'red' }}>Error: {error}</div>
  if (!result) return <div style={{ padding: 20 }}>Loading…</div>

  if (result.kind === 'work') return <WorkOrderPrint doc={result.doc} settings={null} onReady={() => { void signalPrintReady() }} />
  return <CommissionPrint doc={result.doc} section={result.section} />
}
