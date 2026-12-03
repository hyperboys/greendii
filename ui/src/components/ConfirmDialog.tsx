'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, HelpCircle, XCircle } from 'lucide-react'

export type ConfirmTone = 'primary' | 'warning' | 'danger' | 'info'

export interface ConfirmOptions {
  title: string
  message?: ReactNode
  confirmText?: string
  cancelText?: string
  tone?: ConfirmTone
  reasonLabel?: string
}

export type ConfirmResult = { reason: string } | null

const toneStyles: Record<ConfirmTone, { icon: typeof HelpCircle; iconClass: string; buttonClass: string }> = {
  primary: { icon: CheckCircle2, iconClass: 'bg-green-100 text-green-700', buttonClass: 'btn-primary' },
  warning: { icon: AlertTriangle, iconClass: 'bg-orange-100 text-orange-600', buttonClass: 'btn-warning' },
  danger: { icon: XCircle, iconClass: 'bg-red-100 text-red-600', buttonClass: 'btn-danger' },
  info: { icon: HelpCircle, iconClass: 'bg-blue-100 text-blue-700', buttonClass: 'btn-blue' },
}

export function useConfirmDialog() {
  const [options, setOptions] = useState<ConfirmOptions | null>(null)
  const resolver = useRef<((result: ConfirmResult) => void) | null>(null)

  const confirm = useCallback((next: ConfirmOptions) => new Promise<ConfirmResult>(resolve => {
    resolver.current?.(null)
    resolver.current = resolve
    setOptions(next)
  }), [])

  const close = useCallback((result: ConfirmResult) => {
    resolver.current?.(result)
    resolver.current = null
    setOptions(null)
  }, [])

  const dialog = options ? <ConfirmDialog options={options} onClose={close} /> : null
  return { confirm, dialog }
}

function ConfirmDialog({ options, onClose }: { options: ConfirmOptions; onClose: (result: ConfirmResult) => void }) {
  const [reason, setReason] = useState('')
  const [showError, setShowError] = useState(false)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const reasonRef = useRef<HTMLTextAreaElement>(null)
  const tone = toneStyles[options.tone ?? 'primary']
  const Icon = tone.icon

  useEffect(() => {
    (options.reasonLabel ? reasonRef.current : confirmRef.current)?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [options.reasonLabel, onClose])

  const submit = () => {
    const trimmed = reason.trim()
    if (options.reasonLabel && !trimmed) {
      setShowError(true)
      reasonRef.current?.focus()
      return
    }
    onClose({ reason: trimmed })
  }

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-gray-900/50 px-4 backdrop-blur-[2px] print:hidden"
      onMouseDown={event => { if (event.target === event.currentTarget) onClose(null) }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-black/5">
        <div className="flex gap-4 px-6 pt-6">
          <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${tone.iconClass}`}>
            <Icon size={22} />
          </div>
          <div className="min-w-0 flex-1">
            <h3 id="confirm-dialog-title" className="text-lg font-semibold text-gray-900">{options.title}</h3>
            {options.message && <div className="mt-1.5 text-sm leading-relaxed text-gray-600">{options.message}</div>}
          </div>
        </div>
        {options.reasonLabel && (
          <div className="px-6 pt-4">
            <label className="form-label" htmlFor="confirm-dialog-reason">{options.reasonLabel} <span className="text-red-500">*</span></label>
            <textarea
              id="confirm-dialog-reason"
              ref={reasonRef}
              rows={3}
              className={`input mt-1 resize-none ${showError ? 'border-red-400 focus:ring-red-300' : ''}`}
              value={reason}
              onChange={event => { setReason(event.target.value); setShowError(false) }}
            />
            {showError && <p className="mt-1 text-xs text-red-600">กรุณาระบุ{options.reasonLabel}</p>}
          </div>
        )}
        <div className="mt-6 flex justify-end gap-2 bg-gray-50 px-6 py-4">
          <button type="button" className="btn-ghost border border-gray-200 bg-white" onClick={() => onClose(null)}>
            {options.cancelText ?? 'ยกเลิก'}
          </button>
          <button type="button" ref={confirmRef} className={tone.buttonClass} onClick={submit}>
            {options.confirmText ?? 'ยืนยัน'}
          </button>
        </div>
      </div>
    </div>
  )
}
