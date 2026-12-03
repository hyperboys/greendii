"use client";

import { useEffect, useRef, useState } from "react";
import { formatAccountingDocumentDate as formatAccountingDate } from "@/lib/accounting-date";
import type { PurchaseOrderCompanySettings } from "@/lib/accounting-purchase-orders";
import { receiptTotals, type ReceiptVoucher } from "@/lib/receipt-voucher";
import { hasApprovedActors } from "@/lib/accounting-approval";
import { AccountingApprovalSignatures } from "./accounting-approval-signatures";

const money = (value: number | string) => Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const HEAD_OFFICE = "สำนักงานใหญ่";
export function receiptJournalEntries(doc: ReceiptVoucher) {
  const totals = receiptTotals(doc.allocations);
  const gl = doc.glAccounts || {};
  const receivedAccount = doc.paymentMethod === "cash" ? gl.CASH : doc.paymentMethod === "transfer" ? gl.BANK : undefined;
  const receivedName = doc.paymentMethod === "cash" ? "เงินสด" : doc.paymentMethod === "cheque" ? `เช็ครับ ${doc.bankName || ""}` : `เงินฝากธนาคาร ${doc.bankName || ""}`;
  return [
    { code: receivedAccount?.code || "", name: receivedAccount?.name || receivedName.trim(), debit: totals.received, credit: 0 },
    { code: gl.WHT_RECEIVABLE?.code || "", name: gl.WHT_RECEIVABLE?.name || "ภาษีเงินได้ถูกหัก ณ ที่จ่าย", debit: totals.wht, credit: 0 },
    { code: gl.BANK_FEE?.code || "", name: gl.BANK_FEE?.name || "ค่าธรรมเนียมธนาคาร", debit: totals.fee, credit: 0 },
    { code: gl.AR?.code || "", name: gl.AR?.name || "ลูกหนี้การค้า", debit: 0, credit: totals.settled },
  ].filter(row => row.debit || row.credit);
}
export function ReceiptVoucherDocument({ document: doc, company, onReady }: {
  document: ReceiptVoucher; company: PurchaseOrderCompanySettings; onReady?: (ready: boolean) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [fitError, setFitError] = useState("");
  const totals = receiptTotals(doc.allocations);
  const entries = receiptJournalEntries(doc);
  const cheque = doc.paymentMethod === "cheque";
  const companyName = company.companyName || "";
  const title = companyName.includes(HEAD_OFFICE) ? companyName : `${companyName}　${HEAD_OFFICE}`.trim();
  useEffect(() => {
    let current = true;
    onReady?.(false);
    void document.fonts.ready.then(() => {
      if (!current || !root.current) return;
      let overflow = false;
      for (const field of Array.from(root.current.querySelectorAll<HTMLElement>("[data-rv-fit]"))) {
        for (let size = field.tagName === "H1" ? 13 : 10; size >= 7; size -= 0.5) {
          field.style.fontSize = `${size}pt`;
          if (field.scrollHeight <= field.clientHeight + 1 && field.scrollWidth <= field.clientWidth + 1) break;
        }
        if (field.scrollHeight > field.clientHeight + 1 || field.scrollWidth > field.clientWidth + 1) overflow = true;
      }
      setFitError(overflow ? "ข้อมูลยาวเกินแบบพิมพ์ กรุณาย่อข้อความก่อนพิมพ์" : "");
      onReady?.(!overflow);
    });
    return () => { current = false; };
  }, [doc, company, onReady]);
  const headerRow = (label: string, english: string, value: string) => <><span>{label}</span><span>({english})</span><span>:</span><span data-rv-fit>{value}</span></>;
  return <>
    {fitError && <p role="alert" className="rv-no-print p-3 text-red-700">{fitError}</p>}
    <div id="rv-print-doc" ref={root}><article className="rv-paper">
      <h1 data-rv-fit>{title}</h1>
      <div className="rv-types">
        <p><span>[　]</span><span>ใบสำคัญจ่าย</span><span>Payment Voucher</span></p>
        <p><span>[　]</span><span>ใบสำคัญรับ</span><span>Receipt Voucher</span></p>
        <p><span>[　]</span><span>เอกสารโอนบัญชี</span><span>Journal Voucher</span></p>
      </div>
      <section className="rv-header">
        <div className="rv-header-row rv-split">
          <div>{headerRow("สมุดรายวัน", "Journal", "สมุดรายวันรับ")}</div>
          <div>{headerRow("เลขที่เอกสาร", "Document No.", doc.rvNo)}</div>
        </div>
        <div className="rv-header-row rv-split">
          <div>{headerRow("เลขที่เอกสารอ้างอิง", "Ref No.", (cheque ? doc.chequeNo : doc.refNo) || "")}</div>
          <div>{headerRow("วันที่เอกสาร", "Date", formatAccountingDate(doc.receiptDate))}</div>
        </div>
        <div className="rv-header-row rv-split">
          <div />
          <div>{headerRow("วันที่เอกสารอ้างอิง", "Ref Date", cheque && doc.chequeDate ? formatAccountingDate(doc.chequeDate) : "")}</div>
        </div>
        <div className="rv-header-row">{headerRow("รายละเอียด", "Description", `รับชำระหนี้จาก${doc.customerName || doc.customer?.name || ""}`)}</div>
      </section>
      <table className="rv-grid rv-ledger">
        <colgroup>{["13%", "9%", "38%", "14%", "14%", "12%"].map((width, i) => <col key={i} style={{ width }} />)}</colgroup>
        <thead><tr>{["เลขที่บัญชี", "แผนก", "ชื่อบัญชี (Account Name)", "เดบิต", "เครดิต", "โครงการ"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{entries.map((row, i) => <tr key={i}>
          <td><div data-rv-fit>{row.code}</div></td><td /><td><div data-rv-fit>{row.name}</div></td>
          <td><div data-rv-fit>{row.debit ? money(row.debit) : ""}</div></td><td><div data-rv-fit>{row.credit ? money(row.credit) : ""}</div></td><td />
        </tr>)}</tbody>
        <tfoot><tr><td colSpan={3}><span>รวมทั้งสิ้น (Total)</span><span>{entries.length}</span><span>รายการ (Items)</span></td>
          <td><div data-rv-fit>{money(totals.settled)}</div></td><td><div data-rv-fit>{money(totals.settled)}</div></td><td /></tr></tfoot>
      </table>
      <table className="rv-grid rv-bank">
        <colgroup>{["15%", "15%", "14%", "16%", "13%", "13%", "14%"].map((width, i) => <col key={i} style={{ width }} />)}</colgroup>
        <thead><tr>{["สมุดเงินฝาก", "ธนาคาร", "สาขา", "เลขที่สมุดเงินฝาก", "เลขที่เช็ค", "วันที่บนเช็ค", "จำนวนเงิน"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        {cheque && <tbody><tr><td /><td><div data-rv-fit>{doc.bankName || ""}</div></td><td /><td /><td><div data-rv-fit>{doc.chequeNo || ""}</div></td>
          <td><div data-rv-fit>{formatAccountingDate(doc.chequeDate)}</div></td><td><div data-rv-fit>{money(totals.received)}</div></td></tr></tbody>}
      </table>
      <div className="rv-signatures">{["ผู้เตรียม (Prepared by)", "ผู้ตรวจ (Checked by)", "ผู้อนุมัติ (Approved by)", "ผู้ลงบัญชี (Posted by)", "ผู้รับเงิน / ผู้จ่ายเงิน"].map((label, index) => <div key={label}><p>{label}</p>
        {index === 2 && hasApprovedActors(doc) ? <AccountingApprovalSignatures document={doc} compact /> : <span />}</div>)}</div>
    </article></div>
  </>;
}
export function ReceiptPrintStyles({ allowed }: { allowed: boolean }) {
  return <style jsx global>{`
    #rv-print-doc { width:210mm; margin:0 auto; background:white; color:black; font:10pt/1.35 Tahoma,Arial,sans-serif; }
    #rv-print-doc * { box-sizing:border-box; }
    .rv-paper { width:210mm; height:296mm; padding:10mm 8mm; background:white; }
    #rv-print-doc h1 { height:9mm; text-align:center; font-size:13pt; font-weight:bold; overflow:hidden; }
    .rv-types { padding-left:8mm; margin-bottom:1mm; font-size:9pt; }
    .rv-types p { display:grid; grid-template-columns:8mm 26mm 1fr; height:4.5mm; }
    .rv-types p span:last-child { font-size:8pt; }
    .rv-header { border:1px solid #1d3fd8; padding:2mm 4mm; height:32mm; }
    .rv-header-row { height:6.5mm; display:grid; grid-template-columns:34mm 24mm 4mm 1fr; align-items:center; white-space:nowrap; }
    .rv-header-row.rv-split { grid-template-columns:1fr 80mm; gap:2mm; }
    .rv-header-row.rv-split > div { display:grid; grid-template-columns:34mm 24mm 4mm 1fr; align-items:center; height:6.5mm; white-space:nowrap; }
    .rv-header-row.rv-split > div:last-child { grid-template-columns:30mm 17mm 4mm 1fr; }
    .rv-header-row span:nth-child(2) { font-size:9pt; }
    .rv-header-row [data-rv-fit] { height:6mm; line-height:6mm; overflow:hidden; white-space:nowrap; }
    .accounting-shell table.rv-grid,#rv-print-doc table.rv-grid { min-width:0; width:100%; table-layout:fixed; border-collapse:collapse; font-size:9pt; }
    .rv-grid td,.rv-grid th { border:1px solid #1d3fd8; padding:0.5mm 1mm; overflow-wrap:anywhere; }
    .rv-grid th { font-weight:bold; text-align:center; height:7mm; font-size:10pt; }
    .rv-ledger { margin-top:2mm; }
    .rv-ledger td { height:6mm; text-align:right; }
    .rv-ledger td:nth-child(-n+3) { text-align:left; }
    .rv-ledger td div { height:5mm; overflow:hidden; white-space:nowrap; }
    .rv-ledger tfoot td { border-top:2px solid #1d3fd8; }
    .rv-ledger tfoot td:first-child { text-align:left; padding-left:15mm; }
    .rv-ledger tfoot td:first-child span { margin-right:6mm; }
    .rv-bank { margin-top:1mm; } .rv-bank td { height:7mm; text-align:center; } .rv-bank td:last-child { text-align:right; } .rv-bank td div { height:5mm; overflow:hidden; white-space:nowrap; }
    .rv-signatures { display:grid; grid-template-columns:repeat(5,1fr); border-left:1px solid #1d3fd8; margin-top:1mm; }
    .rv-signatures > div { border:1px solid #1d3fd8; border-left:0; height:22mm; text-align:center; font-size:10pt; }
    .rv-signatures p { padding:1mm; border-bottom:1px solid #1d3fd8; height:7mm; }
    @media print {
      @page { size:A4 portrait; margin:0; }
      html,body { width:210mm !important; min-width:0 !important; margin:0 !important; padding:0 !important; background:white !important; }
      .accounting-shell { display:block !important; width:210mm !important; margin:0 !important; padding:0 !important; }
      .accounting-shell aside,.accounting-shell > div > header,.accounting-shell > header,.rv-no-print { display:none !important; }
      .accounting-shell > div,.accounting-shell main,.rv-page,.rv-preview { width:210mm !important; max-width:none !important; min-width:0 !important; margin:0 !important; padding:0 !important; overflow:visible !important; border:0 !important; box-shadow:none !important; }
      #rv-print-doc { display:${allowed ? "block" : "none"} !important; }
      ${!allowed ? 'body::after { content:"Receipt voucher not ready for final print"; display:block; padding:20mm; color:black; }' : ""}
    }
  `}</style>;
}
