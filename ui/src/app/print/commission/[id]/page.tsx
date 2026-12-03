'use client'

import { useEffect, useState } from 'react'
import { useParams } from 'next/navigation'
import CommissionPrint from '@/components/CommissionPrint'
import type { CommissionRequest } from '@/types'
import { getTokenFromQuery, apiGet, signalPrintReady } from '../../_lib'

export default function PrintCommissionPage() {
  const { id } = useParams<{ id: string }>()
  const [doc, setDoc] = useState<CommissionRequest | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    apiGet<CommissionRequest>(`/commissions/${id}`, getTokenFromQuery())
      .then(setDoc)
      .catch(e => setError(String(e)))
  }, [id])

  useEffect(() => {
    if (doc) void signalPrintReady()
  }, [doc])

  if (error) return <div style={{ padding: 20, color: 'red' }}>Error: {error}</div>
  if (!doc) return <div style={{ padding: 20 }}>Loading…</div>

  return <CommissionPrint doc={doc} section={typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('section')} />
}
