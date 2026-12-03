import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { ApprovalLog, Attachment, CommissionRequest, CommissionRequestDetail } from '@/types'
import { formatBangkokDate, formatBangkokDateTime } from '@/lib/timezone'
import { resolveFileUrl } from '@/lib/api'

interface PrintLine {
  description: string
  quantity?: number | string
  unit?: string
  price?: number | string
  amount?: number | string
}

const formatMoney = (value: number | string | null | undefined) =>
  value == null
    ? '-'
    : new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value))

const getLines = (detail: CommissionRequestDetail): PrintLine[] => {
  const quotationItems = detail.work?.quotation?.items ?? []
  if (quotationItems.length) {
    return quotationItems.map(item => ({
      description: item.desc,
      quantity: item.qty,
      unit: item.unit,
      price: item.price,
      amount: item.amount,
    }))
  }

  const workItems = detail.work?.items ?? []
  if (workItems.length) {
    return workItems.map(item => ({
      description: item.desc,
      quantity: item.qty,
      unit: item.unit,
    }))
  }

  return [{
    description: detail.work?.products || 'Work Order',
    quantity: 1,
    unit: 'Lot',
    amount: detail.poAmountSnapshot,
  }]
}

const getMonthLabel = (value: string) =>
  new Intl.DateTimeFormat('th-TH', {
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Bangkok',
  }).format(new Date(value))

const getDescription = (detail: CommissionRequestDetail) =>
  getLines(detail).map(line => line.description).filter(Boolean).join(', ') || '-'

function getSignature(log?: ApprovalLog) {
  const signature = log?.approver?.signatureText?.trim()
  if (signature) return signature
  const parts = log?.approver?.fullName?.trim().split(/\s+/) ?? []
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0] || ''
}

export default function CommissionPrint({ doc, section }: { doc: CommissionRequest; section?: string | null }) {
  useEffect(() => {
    const original = document.title
    const onBefore = () => { document.title = doc.requestNo }
    const onAfter = () => { document.title = original }
    window.addEventListener('beforeprint', onBefore)
    window.addEventListener('afterprint', onAfter)
    return () => {
      window.removeEventListener('beforeprint', onBefore)
      window.removeEventListener('afterprint', onAfter)
      document.title = original
    }
  }, [doc.requestNo])

  const details = doc.details ?? []
  const totalCommission = details.reduce((sum, detail) => sum + Number(detail.commissionAmount || 0), 0)
  const totalCustomerCommission = details.reduce((sum, detail) => sum + Number(detail.customerCommissionAmount || 0), 0)
  const blankCoverRows = Math.max(0, 10 - details.length)
  const logs = [...(doc.approvalLogs ?? [])].sort((a, b) => new Date(a.actedAt).getTime() - new Date(b.actedAt).getTime())
  const submitIndex = logs.map(log => log.action).lastIndexOf('submit')
  const submitLog = submitIndex >= 0 ? logs[submitIndex] : undefined
  const saleSignatureLog = submitLog?.approverId === doc.saleUserId ? submitLog : undefined
  const finalStep = doc.approvalFlowSnapshot?.length
  const approvalLog = submitIndex >= 0 && finalStep && ['APPROVED', 'PAYABLE', 'PAID', 'ADJUSTED'].includes(doc.status)
    ? logs.slice(submitIndex + 1).find(log => log.action === 'approve' && log.step === finalStep)
    : undefined

  return (
    <div className="print-sheet commission-print">
      {(!section || section === 'cover') && <section className="commission-print-page commission-cover-page">
        <FitToPage>
        <h1 className="commission-cover-title">
          สรุปรายละเอียดการเบิกค่าคอมประจำเดือน {getMonthLabel(doc.requestDate)}
        </h1>
        <div className="commission-cover-meta">
          <span>เลขที่ใบเบิก: {doc.requestNo}</span>
          <span>วันที่: {formatBangkokDate(doc.requestDate) || '-'}</span>
          <span>Sale: {doc.saleUser?.fullName || '-'}</span>
        </div>

        <table className="commission-cover-table">
          <colgroup>
            <col className="commission-cover-no" />
            <col className="commission-cover-description" />
            <col className="commission-cover-customer" />
            <col className="commission-cover-project" />
            <col className="commission-cover-wo" />
            <col className="commission-cover-amount" />
            <col className="commission-cover-amount" />
            <col className="commission-cover-amount" />
            <col className="commission-cover-amount" />
            <col className="commission-cover-remark" />
          </colgroup>
          <thead>
            <tr>
              <th>No.</th>
              <th>Description</th>
              <th>Customer</th>
              <th>Project</th>
              <th>Work No.</th>
              <th>Min</th>
              <th>PO</th>
              <th>Commission</th>
              <th>Customer Commission</th>
              <th>Remark</th>
            </tr>
          </thead>
          <tbody>
            {details.map((detail, index) => (
              <tr key={detail.id}>
                <td className="commission-center">{index + 1}</td>
                <td><div className="commission-cover-clamp">{getDescription(detail)}</div></td>
                <td><div className="commission-cover-clamp">{detail.customerNameSnapshot}</div></td>
                <td><div className="commission-cover-clamp">{detail.projectNameSnapshot}</div></td>
                <td className="commission-center">{detail.workNo}</td>
                <td className="commission-number">{formatMoney(detail.minAmountSnapshot)}</td>
                <td className="commission-number">{formatMoney(detail.poAmountSnapshot)}</td>
                <td className="commission-number">{formatMoney(detail.commissionAmount)}</td>
                <td className="commission-number">{formatMoney(detail.customerCommissionAmount ?? 0)}</td>
                <td />
              </tr>
            ))}
            {Array.from({ length: blankCoverRows }, (_, index) => (
              <tr key={`blank-${index}`} aria-hidden="true">
                {Array.from({ length: 10 }, (_, cell) => <td key={cell}>&nbsp;</td>)}
              </tr>
            ))}
            <tr className="commission-cover-total">
              <td colSpan={7} className="commission-number">Total</td>
              <td className="commission-number">{formatMoney(totalCommission)}</td>
              <td className="commission-number">{formatMoney(totalCustomerCommission)}</td>
              <td />
            </tr>
          </tbody>
        </table>

        <div className="commission-cover-bottom">
          <div className="commission-payment-summary">
            <strong>สรุปรายการจ่ายเงิน</strong>
            <CommissionIdentityItem
              label={`1. ค่า Commission Sale (${doc.saleUser?.fullName || '-'})`}
              idCardText={doc.saleIdCardText}
              attachments={doc.attachments || []}
              category="commission-sale-id-card"
            />
            <CommissionIdentityItem
              label="1. ค่า Commission Customer"
              idCardText={doc.customerIdCardText}
              attachments={doc.attachments || []}
              category="commission-customer-id-card"
            />
            <div className="commission-note">หมายเหตุ : {doc.coverRemark || ''}</div>
          </div>
          <div className="commission-signatures">
            <CommissionSignature label="Sales" name={doc.saleUser?.fullName} log={saleSignatureLog} />
            <CommissionSignature label="General Manager / ผู้อนุมัติขั้นสุดท้าย" name={approvalLog?.approver?.fullName} log={approvalLog} />
          </div>
        </div>
        </FitToPage>
      </section>}

      {details.filter(detail => !section || section === detail.id).map(detail => (
        <CommissionFormPage key={detail.id} doc={doc} detail={detail} />
      ))}
    </div>
  )
}

// Shrinks the cover content when it is taller than one landscape page so it never spills onto a second sheet.
function FitToPage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const content = ref.current
    const page = content?.parentElement
    if (!content || !page) return
    const fit = () => {
      content.style.transform = ''
      content.style.width = ''
      const style = getComputedStyle(page)
      const available = page.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
      const height = content.offsetHeight
      if (available <= 0 || height <= available + 0.5) return
      const scale = available / height
      content.style.transform = `scale(${scale})`
      content.style.width = `${100 / scale}%`
    }
    fit()
    const images = Array.from(content.querySelectorAll('img'))
    images.forEach(image => image.addEventListener('load', fit))
    void document.fonts?.ready.then(fit)
    return () => images.forEach(image => image.removeEventListener('load', fit))
  })
  return <div ref={ref} className="commission-page-fit">{children}</div>
}

function CommissionIdentityItem({
  label,
  idCardText,
  attachments,
  category,
}: {
  label: string
  idCardText?: string | null
  attachments: Attachment[]
  category: string
}) {
  const files = attachments.filter(attachment => attachment.category === category)
  return (
    <div className="commission-identity-item">
      <div>{label}<br />ใช้บัตรประชาชน {idCardText || ''}</div>
      {files.length > 0 && (
        <div className="commission-identity-files">
          {files.map(file => {
            const fileUrl = resolveFileUrl(file.fileUrl)
            return file.mimeType.startsWith('image/') ? (
              <img key={file.id} className="commission-identity-image" src={fileUrl} alt={file.originalName} />
            ) : (
              <a key={file.id} className="commission-identity-file" href={fileUrl}>{file.originalName}</a>
            )
          })}
        </div>
      )}
    </div>
  )
}

function CommissionSignature({ label, name, log }: { label: string; name?: string; log?: ApprovalLog }) {
  return (
    <div>
      <span className="commission-signature-line">{getSignature(log) || '\u00a0'}</span>
      <strong>{name || '\u00a0'}</strong>
      <span>{label}</span>
      <span>{log ? formatBangkokDateTime(log.actedAt) : '\u00a0'}</span>
    </div>
  )
}

function CommissionFormPage({ doc, detail }: { doc: CommissionRequest; detail: CommissionRequestDetail }) {
  const work = detail.work
  const lines = getLines(detail)
  const poAmount = Number(detail.poAmountSnapshot || 0)
  const commissionBase = Number(detail.commissionBaseSnapshot || 0)
  const commissionAmount = Number(detail.commissionAmount || 0)
  const rate = Number(detail.commissionRateSnapshot || 0) * 100
  const companyAmount = Math.max(0, commissionBase - commissionAmount)
  const salesman = work?.sales?.fullName || doc.saleUser?.fullName || '-'

  return (
    <section className="commission-print-page commission-form-page">
      <div className="commission-form-heading">
        <div className="commission-form-title">Commission Request Form</div>
        <div className="commission-form-approvers">
          <div><strong>Acct.</strong><span>&nbsp;</span></div>
          <div><strong>GM</strong><span>&nbsp;</span></div>
          <div><strong>Salesman</strong><span>{salesman}</span></div>
        </div>
      </div>

      <div className="commission-form-meta">
        <div><strong>Customer</strong><span>{detail.customerNameSnapshot}</span></div>
        <div><strong>Issue Date</strong><span>{formatBangkokDate(work?.createdAt) || '-'}</span></div>
        <div><strong>Project Name</strong><span>{detail.projectNameSnapshot}</span></div>
        <div><strong>Request Date</strong><span>{formatBangkokDate(doc.requestDate) || '-'}</span></div>
        <div><strong>Work Order No.</strong><span>{detail.workNo}</span></div>
        <div><strong>Salesman</strong><span>{salesman}</span></div>
        <div><strong>Quotation No.</strong><span>{work?.quotation?.quoNo || '-'}</span></div>
        <div><strong>Cost by</strong><span>&nbsp;</span></div>
        <div className="commission-form-minimum">
          <strong>Minimum selling price after handover</strong>
          <span>{formatMoney(detail.minAmountSnapshot)}</span>
        </div>
      </div>

      <table className="commission-form-table">
        <colgroup>
          <col className="commission-form-no" />
          <col className="commission-form-description" />
          <col className="commission-form-quantity" />
          <col className="commission-form-unit" />
          <col className="commission-form-price" />
          <col className="commission-form-price" />
        </colgroup>
        <thead>
          <tr>
            <th>Item</th>
            <th>Description</th>
            <th>Q&apos;ty</th>
            <th>Unit</th>
            <th>Sell</th>
            <th>Total</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={`${detail.id}-${index}`}>
              <td className="commission-center">{index + 1}</td>
              <td>{line.description}</td>
              <td className="commission-number">{line.quantity ?? '-'}</td>
              <td className="commission-center">{line.unit || '-'}</td>
              <td className="commission-number">{formatMoney(line.price)}</td>
              <td className="commission-number">{formatMoney(line.amount)}</td>
            </tr>
          ))}
          {Array.from({ length: Math.max(0, 8 - lines.length) }, (_, index) => (
            <tr key={`form-blank-${detail.id}-${index}`} aria-hidden="true">
              {Array.from({ length: 6 }, (_, cell) => <td key={cell}>&nbsp;</td>)}
            </tr>
          ))}
        </tbody>
      </table>

      <div className="commission-form-bottom">
        <div className="commission-form-note"><strong>Note:</strong> {work?.remark || ''}</div>
        <div className="commission-form-totals">
          <div><strong>Total Cost</strong><span>-</span></div>
          <div><strong>Total Selling</strong><span>{formatMoney(poAmount)}</span></div>
          <div><strong>Total PO</strong><span>{formatMoney(detail.poAmountSnapshot)}</span></div>
          <div><strong>Sales {rate}%</strong><span>{formatMoney(detail.commissionAmount)}</span></div>
          <div><strong>Actually Selling Price</strong><span>{formatMoney(detail.poAmountSnapshot)}</span></div>
          <div><strong>Company {100 - rate}%</strong><span>{formatMoney(companyAmount)}</span></div>
          <div><strong>Customer Commission Minimum Price</strong><span>{formatMoney(detail.minAmountSnapshot)}</span></div>
          <div><strong>Commission</strong><span>{formatMoney(detail.commissionBaseSnapshot)}</span></div>
        </div>
      </div>
    </section>
  )
}
