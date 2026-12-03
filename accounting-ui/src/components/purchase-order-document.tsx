import Image from "next/image";
import { formatAccountingDocumentDate as formatDate } from "@/lib/accounting-date";
import { billingAmountText } from "@/lib/billing-note";
import { poStatusLabels } from "@/lib/accounting-purchase-orders";
import { hasApprovedActors } from "@/lib/accounting-approval";
import { AccountingApprovalSignatures } from "./accounting-approval-signatures";
import type {
  PurchaseOrderCompanySettings, PurchaseOrderDocument, PurchaseOrderAttachment,
} from "@/lib/accounting-purchase-orders";

function formatMoney(value: number | string | null | undefined) {
  return Number(value || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fileHref(fileUrl?: string | null) {
  if (!fileUrl) return "";
  if (/^(https?:)?\/\//i.test(fileUrl)) return fileUrl;
  return fileUrl.startsWith("/") ? fileUrl : `/${fileUrl}`;
}

function AttachmentList({ attachments }: { attachments: PurchaseOrderAttachment[] }) {
  if (attachments.length === 0) return <span>-</span>;
  return (
    <ul className="space-y-1">
      {attachments.map(file => (
        <li key={file.id}>
          {file.fileUrl ? (
            <a className="text-blue-700 underline" href={fileHref(file.fileUrl)} target="_blank" rel="noreferrer">
              {file.originalName}
            </a>
          ) : file.originalName}
        </li>
      ))}
    </ul>
  );
}

export function PurchaseOrderDocumentView({
  document,
  company,
}: {
  document: PurchaseOrderDocument;
  company: PurchaseOrderCompanySettings;
}) {
  const references = document.purchaseRequestReferences?.map(reference => reference.purchaseRequest)
    ?? (document.pr ? [{ ...document.pr, status: "" }] : []);
  const prAttachments = references.flatMap(reference => reference.attachments || []);
  const subtotal = Number(document.subTotal || 0);
  const discount = Number(document.discount || 0);
  const taxableAmount = subtotal - discount;
  const signature = document.createdBy?.signatureUrl;
  const supplier = document.supplierSnapshot ?? document.supplier;
  const supplierAddress = document.address || document.supplier?.billingAddress || document.supplier?.address || "-";
  const approval = document.history?.find(row => row.action === "approve");
  const emptyPrintRows = Math.max(0, 18 - document.items.length);
  const companyName = company.companyName || "บริษัท กรีนดี จำกัด";

  return (
    <article id="po-print-doc" className="po-print-page">
      <header className="po-company">
        <Image unoptimized loading="eager" width={160} height={56} src="/logo.jpg" alt="โลโก้บริษัท" className="po-company-logo" />
        <div className="po-company-copy">
          <h1>{companyName}</h1>
          {company.companyNameEn && <p>{company.companyNameEn}</p>}
          <p>{company.address || "-"}</p>
          <p>โทร. {company.tel || "02-150-7694"}　เลขประจำตัวผู้เสียภาษีอากร {company.taxId || "-"}</p>
        </div>
        <p className="po-page-number">หน้า 1 / 1</p>
      </header>

      <section className="po-title-row">
        <h2>ใบสั่งซื้อ</h2>
        <dl className="po-document-meta">
          <div><dt>เลขที่เอกสาร</dt><dd>{document.poNo}</dd></div>
          <div><dt>วันที่เอกสาร</dt><dd>{formatDate(document.poDate)}</dd></div>
        </dl>
      </section>

      <section className="po-parties">
        <p className="po-supplier-code"><strong>รหัสผู้ขาย</strong><span>{supplier?.code || "-"}</span></p>
        <div className="po-party-panels">
          <div className="po-party-panel">
            <p><strong>ชื่อผู้ขาย</strong><span>{supplier?.name || "-"}{document.supplierBranch ? ` (${document.supplierBranch})` : ""}</span></p>
            <p className="po-party-address"><strong>ที่อยู่</strong><span>{supplierAddress}</span></p>
            <p><strong>โทรศัพท์ / โทรสาร</strong><span>{supplier?.tel || "-"}</span></p>
          </div>
          <div className="po-party-panel">
            <p><strong>ผู้ติดต่อ</strong><span>{document.contactPerson || "-"}</span></p>
            <p><strong>วันที่กำหนดส่ง</strong><span>{document.deliveryDate ? formatDate(document.deliveryDate) : "-"}</span></p>
            <p><strong>จำนวนวันเครดิต</strong><span>{document.paymentTerm} วัน</span></p>
            <p><strong>เงื่อนไขการชำระ</strong><span>ชำระภายใน {document.paymentTerm} วัน</span></p>
          </div>
        </div>
      </section>

      <section className="po-print-items">
        <table>
          <colgroup>
            <col className="po-col-code" /><col className="po-col-description" /><col className="po-col-qty" />
            <col className="po-col-unit" /><col className="po-col-price" /><col className="po-col-discount" />
            <col className="po-col-amount" />
          </colgroup>
          <thead>
            <tr>
              <th>รหัสสินค้า</th>
              <th>รายการ</th>
              <th>จำนวน</th>
              <th>หน่วยนับ</th>
              <th>ราคา/หน่วย</th>
              <th>ส่วนลด</th>
              <th>จำนวนเงิน</th>
            </tr>
          </thead>
          <tbody>
            {document.items.map((item, index) => (
              <tr key={item.id || index}>
                <td>{item.partNo || "-"}</td>
                <td className="po-item-description">{item.desc}{item.remark ? <small>{item.remark}</small> : null}</td>
                <td className="po-number">{Number(item.qty).toLocaleString("en-US", { maximumFractionDigits: 3 })}</td>
                <td className="po-center">{item.unit || "-"}</td>
                <td className="po-number">{formatMoney(item.unitPrice)}</td>
                <td className="po-number">{formatMoney(item.discount)}</td>
                <td className="po-number">{formatMoney(item.amount)}</td>
              </tr>
            ))}
            {Array.from({ length: emptyPrintRows }, (_, index) => (
              <tr key={`empty-print-row-${index}`} className="po-print-empty-row">
                {Array.from({ length: 7 }, (_, cellIndex) => <td key={cellIndex}>&nbsp;</td>)}
              </tr>
            ))}
          </tbody>
        </table>

        <div className="po-totals">
          <div className="po-remarks">
            <strong>หมายเหตุ</strong>
            <p>{document.remarks || ""}</p>
          </div>
          <p className="po-amount-words">( {billingAmountText(document.netAmount)} )</p>
          <dl>
            <div><dt>รวมเงิน</dt><dd>{formatMoney(subtotal)}</dd></div>
            <div><dt>ส่วนลดสินค้า(เป็นเงิน)</dt><dd>{formatMoney(discount)}</dd></div>
            <div><dt>เงินหลังหักส่วนลด</dt><dd>{formatMoney(taxableAmount)}</dd></div>
            <div><dt>ภาษีมูลค่าเพิ่ม ({document.vatConfig === "NO_VAT" ? "ไม่มี VAT" : "7%"})</dt><dd>{formatMoney(document.vat)}</dd></div>
            <div className="po-grand-total"><dt>จำนวนเงินทั้งสิ้น</dt><dd>{formatMoney(document.netAmount)}</dd></div>
          </dl>
        </div>
      </section>

      <footer className="po-footer">
        <div className="po-terms">
          <strong>เงื่อนไขอื่น ๆ</strong>
          <ol>
            <li>โปรดระบุเลขที่ใบสั่งซื้อข้างต้นในใบส่งของทุกฉบับ</li>
            <li>การวางบิลและการรับเช็คเป็นไปตามกำหนดเวลาที่บริษัทกำหนดไว้</li>
            <li>ในการวางบิลเพื่อเรียกเก็บ ให้แนบสำเนาใบสั่งซื้อกำกับมาด้วย</li>
          </ol>
        </div>
        <div className="po-creator" data-po-signature-role="creator">
          <strong>ผู้จัดทำ</strong>
          {signature && <Image unoptimized width={96} height={32} src={fileHref(signature)} alt="ลายเซ็นผู้จัดทำ" />}
          <span className={document.createdBy?.signatureText || document.createdBy?.fullName ? "po-creator-name" : undefined}>
            {document.createdBy?.signatureText || document.createdBy?.fullName || "________________"}
          </span>
        </div>
        <div className="po-reviewer" data-po-signature-role="reviewer">
          <strong>ผู้ตรวจสอบ</strong>
          {hasApprovedActors(document) ? <AccountingApprovalSignatures document={document} compact /> : <>
            <span>{approval
              ? `${document.status === "cancelled" ? "เคยอนุมัติ" : "อนุมัติ"}โดย ${approval.performedBy?.fullName || "-"} · ${formatDate(approval.createdAt)}`
              : document.status === "approved" ? "อนุมัติเดิม (ไม่มีประวัติผู้อนุมัติ)" : "________________"}</span>
          </>}
        </div>
        <div className="po-authorized" data-po-signature-role="signatory">
          <p>ในนาม</p>
          <span className="po-signature-line" />
          <strong>ผู้มีอำนาจลงนาม</strong>
        </div>
      </footer>

      <section className="po-no-print po-screen-details">
        <p>สถานะ {poStatusLabels[document.status] || document.status}</p>
        <p>อ้างอิง PR: {references.length ? references.map(reference => reference.prNo).join(", ") : "ไม่อ้างอิง PR"}</p>
        <p>ประเภทจัดซื้อ: {document.purchaseType === "overseas" ? "ต่างประเทศ" : "ในประเทศ"}</p>
        <p>ที่อยู่จัดส่ง: {document.deliveryLocation || "-"}</p>
        <p>เลขประจำตัวผู้เสียภาษีผู้ขาย: {supplier?.taxId || "-"}</p>
      </section>
      {(prAttachments.length > 0 || (document.attachments || []).length > 0) && (
        <section className="po-no-print po-attachments">
          {prAttachments.length > 0 && <div><strong>เอกสารแนบจาก PR</strong><AttachmentList attachments={prAttachments} /></div>}
          {(document.attachments || []).length > 0 && <div><strong>เอกสารแนบประกอบ PO</strong><AttachmentList attachments={document.attachments || []} /></div>}
        </section>
      )}
      <p className="po-no-print po-signature-notice">ลายเซ็นผู้อนุมัติจะแสดงเมื่ออนุมัติจริงเท่านั้น</p>
    </article>
  );
}

export function PurchaseOrderPrintStyles() {
  return (
    <style jsx global>{`
      #po-print-doc {
        box-sizing: border-box;
        width: 210mm;
        min-height: 297mm;
        margin: 0 auto;
        padding: 10mm 6mm 5mm 4.5mm;
        color: #111;
        background: #fff;
        font-family: var(--font-body), Tahoma, sans-serif;
        font-size: 9pt;
        line-height: 1.15;
      }
      #po-print-doc * { box-sizing: border-box; }
      #po-print-doc p, #po-print-doc h1, #po-print-doc h2, #po-print-doc dl, #po-print-doc ol { margin: 0; }
      #po-print-doc .po-company {
        position: relative;
        display: flex;
        align-items: center;
        justify-content: center;
        min-height: 28mm;
        padding: 0 25mm;
        text-align: center;
      }
      #po-print-doc .po-company-logo {
        position: absolute;
        top: 0;
        left: 2.5mm;
        width: 35mm;
        height: 21mm;
        object-fit: contain;
      }
      #po-print-doc .po-company-copy { width: 100%; }
      #po-print-doc .po-company-copy h1 { font-size: 14pt; font-weight: 700; }
      #po-print-doc .po-company-copy p { margin-top: 1mm; }
      #po-print-doc .po-page-number { position: absolute; top: 0; right: 0; font-size: 8pt; }
      #po-print-doc .po-title-row {
        position: relative;
        display: flex;
        align-items: flex-start;
        justify-content: center;
        min-height: 9.5mm;
      }
      #po-print-doc .po-title-row h2 { position: relative; top: -3mm; font-size: 18pt; font-weight: 700; }
      #po-print-doc .po-document-meta {
        position: absolute;
        top: 0;
        right: 0;
        width: 64mm;
        border: 1px solid #00f;
        border-radius: 1mm;
      }
      #po-print-doc .po-document-meta > div {
        display: grid;
        grid-template-columns: 20mm 1fr;
        min-height: 7.5mm;
      }
      #po-print-doc .po-document-meta > div + div { border-top: 1px solid #00f; }
      #po-print-doc .po-document-meta dt { padding: 1mm; font-weight: 700; border-right: 1px solid #00f; }
      #po-print-doc .po-document-meta dd { padding: 1mm; }
      #po-print-doc .po-parties { margin-top: 1.5mm; }
      #po-print-doc .po-supplier-code {
        display: flex;
        gap: 3mm;
        align-items: baseline;
        min-height: 5mm;
      }
      #po-print-doc .po-party-panels {
        display: grid;
        grid-template-columns: 1fr 1fr;
        min-height: 27mm;
      }
      #po-print-doc .po-party-panel { padding: 1.5mm 2mm; min-width: 0; border: 1px solid #111; border-radius: 1mm; }
      #po-print-doc .po-party-panel + .po-party-panel { margin-left: -1px; }
      #po-print-doc .po-party-panel p { display: grid; grid-template-columns: 27mm minmax(0, 1fr); gap: 1mm; min-height: 6mm; }
      #po-print-doc .po-party-panel strong { font-weight: 700; }
      #po-print-doc .po-party-address span { overflow-wrap: anywhere; }
      #po-print-doc .po-print-items { margin-top: 1.5mm; }
      #po-print-doc table { width: 100%; table-layout: fixed; border-collapse: collapse; }
      #po-print-doc .po-col-code { width: 12.36%; }
      #po-print-doc .po-col-description { width: 29.07%; }
      #po-print-doc .po-col-qty { width: 10.53%; }
      #po-print-doc .po-col-unit { width: 7.58%; }
      #po-print-doc .po-col-price { width: 14.19%; }
      #po-print-doc .po-col-discount { width: 10.67%; }
      #po-print-doc .po-col-amount { width: 15.6%; }
      #po-print-doc th, #po-print-doc td { border: 1px solid #00f; padding: 1mm; vertical-align: top; }
      #po-print-doc th { height: 8mm; text-align: center; vertical-align: middle; font-weight: 700; }
      #po-print-doc tbody tr { height: 6mm; }
      #po-print-doc tbody td { border-top: 0; border-bottom: 0; }
      #po-print-doc .po-number { text-align: right; white-space: nowrap; }
      #po-print-doc .po-center { text-align: center; }
      #po-print-doc .po-item-description { white-space: pre-wrap; overflow-wrap: anywhere; }
      #po-print-doc .po-item-description small { display: block; }
      #po-print-doc .po-totals { display: grid; grid-template-columns: 67% 33%; grid-template-rows: repeat(5, minmax(8mm, auto)); border: 1px solid #111; }
      #po-print-doc .po-remarks { grid-column: 1; grid-row: 1 / 5; min-width: 0; padding: 2mm; border-right: 1px solid #111; }
      #po-print-doc .po-remarks p { margin-top: 1mm; white-space: pre-wrap; }
      #po-print-doc .po-totals dl { display: contents; }
      #po-print-doc .po-totals dl > div {
        grid-column: 2;
        display: grid;
        grid-template-columns: 52.5% 47.5%;
        min-width: 0;
      }
      #po-print-doc .po-totals dl > div + div { border-top: 1px solid #00f; }
      #po-print-doc .po-totals dt, #po-print-doc .po-totals dd { padding: 1mm; min-width: 0; }
      #po-print-doc .po-totals dd { border-left: 1px solid #00f; text-align: right; white-space: nowrap; }
      #po-print-doc .po-amount-words {
        grid-column: 1;
        grid-row: 5;
        min-height: 8mm;
        padding: 1mm 2mm;
        border-top: 1px solid #00f;
        border-right: 1px solid #00f;
        text-align: center;
      }
      #po-print-doc .po-footer {
        display: grid;
        grid-template-columns: 47.3% 21.6% 31.1%;
        min-height: 29mm;
        margin-top: 0.5mm;
        border: 1px solid #111;
        border-radius: 1mm;
      }
      #po-print-doc .po-terms { grid-row: 1 / span 2; border-right: 1px solid #00f; }
      #po-print-doc .po-terms > strong { display: block; padding: 1mm 2mm; border-bottom: 1px solid #00f; }
      #po-print-doc .po-creator { grid-column: 2; grid-row: 1; }
      #po-print-doc .po-reviewer { grid-column: 2; grid-row: 2; }
      #po-print-doc .po-terms ol { margin-top: 1mm; padding: 0 1mm 0 5mm; font-size: 8pt; line-height: 1.5; list-style-type: decimal; }
      #po-print-doc .po-creator, #po-print-doc .po-reviewer {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 0.5mm;
        padding: 1mm;
        text-align: center;
      }
      #po-print-doc .po-creator { border-right: 1px solid #00f; border-bottom: 1px solid #00f; }
      #po-print-doc .po-reviewer { border-right: 1px solid #00f; }
      #po-print-doc .po-creator img { width: 24mm; height: 6mm; object-fit: contain; }
      #po-print-doc .po-creator span, #po-print-doc .po-reviewer > span { overflow-wrap: anywhere; }
      #po-print-doc .po-creator-name { font-family: var(--font-signature, 'Brush Script MT', 'Dancing Script', cursive); font-style: italic; font-size: 14pt; line-height: 1; }
      #po-print-doc .po-authorized {
        grid-column: 3;
        grid-row: 1 / span 2;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: space-between;
        padding: 1.5mm;
        border-left: 0;
        text-align: center;
      }
      #po-print-doc .po-authorized p { align-self: flex-start; }
      #po-print-doc .po-signature-line { width: 70%; margin-top: auto; margin-bottom: 1mm; border-bottom: 1px solid #00f; }
      #po-print-doc .po-screen-details, #po-print-doc .po-attachments {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 2mm;
        margin-top: 2mm;
        padding: 2mm;
        border: 1px solid #174b84;
        font-size: 9pt;
      }
      #po-print-doc .po-attachments > div + div { border-left: 1px solid #174b84; padding-left: 2mm; }
      #po-print-doc .po-signature-notice { margin-top: 1mm; text-align: center; font-size: 8pt; }
      @page { size: A4 portrait; margin: 0; }
      @media print {
        html, body { margin: 0 !important; padding: 0 !important; background: white !important; }
        .accounting-shell > aside, .accounting-shell > div > header { display: none !important; }
        .accounting-shell, .accounting-shell > div, .accounting-shell main, .po-document-preview {
          display: block !important;
          width: 100% !important;
          min-width: 0 !important;
          min-height: 0 !important;
          max-width: none !important;
          margin: 0 !important;
          padding: 0 !important;
          overflow: visible !important;
        }
        #po-print-doc {
          width: 210mm !important;
          min-width: 0 !important;
          max-width: none !important;
          margin: 0 !important;
          padding: 10mm 6mm 5mm 4.5mm !important;
          font-size: 9pt !important;
          line-height: 1.15 !important;
          break-inside: auto;
        }
        #po-print-doc th, #po-print-doc td { padding: 1mm !important; font-size: 9pt !important; }
        #po-print-doc table { width: 100% !important; min-width: 0 !important; }
        #po-print-doc thead { display: table-header-group; }
        #po-print-doc tbody tr, #po-print-doc .po-party-panels, #po-print-doc .po-footer { break-inside: avoid; page-break-inside: avoid; }
        #po-print-doc .po-print-empty-row { height: 6mm; }
        #po-print-doc .po-print-empty-row td { padding: 0 !important; }
        body * { visibility: hidden !important; }
        #po-print-doc, #po-print-doc * { visibility: visible !important; }
        .po-no-print { display: none !important; }
      }
    `}</style>
  );
}
