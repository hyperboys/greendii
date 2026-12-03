const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
function load(parts, imports = {}) {
  Object.assign(imports, require("./helpers/document-ui-mocks.cjs"));
  imports["@/components/manual-submit-form"] = { ManualSubmitForm: "form" };
  imports["@/components/accounting-approval-panel"] = { AccountingApprovalPanel: () => null };
  imports["@/lib/accounting-approval"] = { hasApprovedActors: () => false,
    isEditableArDocument: doc => doc?.lifecycleVersion === 1 && doc.status === "draft", ...(imports["@/lib/accounting-approval"] || {}) };
  imports["./accounting-approval-signatures"] = { AccountingApprovalSignatures: () => null };
  imports["@/components/received-cheques"] = { ReceivedChequeControls: () => null };
  const filename = path.join(__dirname, "..", "src", ...parts);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }, fileName: filename,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(source, { module, exports: module.exports, require: name => Object.hasOwn(imports, name) ? imports[name] : require(name) }, { filename });
  return module.exports;
}
const model = load(["lib", "receipt-voucher.ts"]);
const dates = load(["lib", "accounting-date.ts"]);
test("RV full-page direct routes support new/view/edit and reject invalid routes", () => {
  const Component = () => null;
  const Page = load(["app", "ar", "receipts", "[...record]", "page.tsx"], {
    "next/navigation": { notFound() { throw new Error("Not found"); } }, "@/components/receipt-vouchers": { ReceiptVouchers: Component },
  }).default;
  for (const [record, mode] of [[["new"], "new"], [["rv"], "view"], [["rv", "edit"], "edit"]]) assert.equal(Page({ params: { record } }).props.mode, mode);
  for (const record of [["new", "edit"], ["rv", "confirm"], ["rv", "edit", "extra"]]) assert.throws(() => Page({ params: { record } }), /Not found/);
  const List = load(["app", "ar", "receipts", "page.tsx"], { "@/components/receipt-vouchers": { ReceiptVouchers: Component } }).default;
  assert.equal(List().type, Component);
});
test("RV satang settlement includes WHT and company fee; hydration preserves saved allocations/revision", () => {
  const totals = model.receiptTotals([{ receivedAmount: "960", whtAmount: "30", bankFee: "10" }]);
  assert.equal(totals.settled, 1000);
  assert.equal(model.receiptTotals([{ receivedAmount: "0.10", whtAmount: "0.20", bankFee: "0.01" }]).settled, 0.31);
  const form = model.receiptForm({ ...model.newReceipt(), updatedAt: "revision", receiptDate: "2026-10-25T00:00:00Z",
    bankName: null, allocations: [{ invoiceId: "i", receivedAmount: "10.01", whtAmount: "0", bankFee: "0.02", billingNote: { biNo: "BI1" } }] });
  assert.equal(form.receiptDate, "2026-10-25"); assert.equal(form.updatedAt, "revision"); assert.equal(form.bankName, "");
  assert.equal(form.allocations[0].biNo, "BI1"); assert.equal(form.allocations[0].receivedAmount, "10.01");
  assert.match(model.receiptStatus({ status: "approved", lifecycleVersion: 0 }), /Legacy/);
  const bi = load(["lib", "billing-note.ts"]);
  assert.match(bi.billingStatus({ status: "approved", lifecycleVersion: 1, completedAt: "now" }), /รับชำระครบ/);
});
test("RV creation is full page and cannot render editable form for viewers", () => {
  let write = true;
  const { ReceiptVouchers } = load(["components", "receipt-vouchers.tsx"], {
    "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
    "next/navigation": { useRouter: () => ({ push() {} }) }, "@/lib/api": {}, "@/lib/account-customers": {},
    "@/lib/receipt-voucher": model, "@/lib/accounting-date": dates,
    "@/components/accounting-access-provider": { useAccountingAccess: () => ({}) }, "@/lib/accounting-access": { canUseAccounting: () => write },
    "@/components/date-input": {}, "@/components/searchable-select": {}, "@/components/receipt-voucher-document": { ReceiptPrintStyles: () => null },
  });
  const render = () => renderToStaticMarkup(React.createElement(ReceiptVouchers, { mode: "new" }));
  assert.match(render(), /กำลังโหลด/); assert.doesNotMatch(render(), /aria-modal|role="dialog"/);
  write = false; assert.match(render(), /ไม่มีสิทธิ์สร้างหรือแก้ไขใบสำคัญรับ/); assert.doesNotMatch(render(), /<form/);
});
test("RV print follows the sample single-page journal layout, uses mapped GL codes only and balances debit/credit", () => {
  const { ReceiptVoucherDocument } = load(["components", "receipt-voucher-document.tsx"], {
    "@/lib/accounting-date": dates, "@/lib/receipt-voucher": model,
  });
  const doc = { ...model.newReceipt(), rvNo: "RV6912-00007", receiptDate: "2026-11-30", status: "approved", lifecycleVersion: 1,
    bankName: "Bank", refNo: "TR-1", customerName: "Snapshot customer", totalReceived: 960, whtAmount: 30, bankFee: 10,
    allocations: Array.from({ length: 14 }, (_, i) => ({ invoiceId: `i${i}`, invoiceNo: `UNIQUE-${i}-END`,
      invoiceDate: "2026-10-25", receivedAmount: 960, whtAmount: 30, bankFee: 10 })) };
  const render = value => renderToStaticMarkup(React.createElement(ReceiptVoucherDocument, { document: value, company: { companyName: "Company" } }));
  const html = render(doc);
  for (const text of ["Company　สำนักงานใหญ่", "Receipt Voucher", "Document No.", "Ref Date", "RV6912-00007", "30/11/2569", "TR-1",
    "รับชำระหนี้จากSnapshot customer", "เลขที่บัญชี", "แผนก", "เดบิต", "เครดิต", "โครงการ", "สมุดเงินฝาก", "ผู้ลงบัญชี",
    "ค่าธรรมเนียมธนาคาร", "ภาษีเงินได้ถูกหัก ณ ที่จ่าย"]) assert.match(html, new RegExp(text));
  assert.equal((html.match(/class="rv-paper"/g) || []).length, 1);
  assert.equal((html.match(/<span>\[　\]<\/span>/g) || []).length, 3, "sample leaves all three voucher-type boxes blank");
  assert.doesNotMatch(html, /\[X\]/);
  const at = text => html.indexOf(text);
  assert.ok(at("Journal") < at("Document No.") && at("Document No.") < at("Ref No.") && at("Ref No.") < at("(Date)") && at("(Date)") < at("Ref Date"),
    "Document No. sits beside Journal above Date; Ref No. takes the old Document No. slot");
  assert.doesNotMatch(html, /UNIQUE-|หน้า 1/, "sample has no invoice detail table or page counter");
  assert.equal((html.match(/14,000\.00/g) || []).length, 3, "AR credit line plus debit/credit totals");
  assert.match(html, /<span>4<\/span>/);
  assert.doesNotMatch(html, /11130-01|11600-05|11300-01/, "no account code without a GL mapping");
  const mapped = render({ ...doc, glAccounts: { BANK: { code: "11130-01", name: "เงินฝากออมทรัพย์ธนาคาร กรุงไทย คลอง4" },
    WHT_RECEIVABLE: { code: "11600-05", name: "ภาษีเงินได้ถูกหัก ณ ที่จ่าย" }, BANK_FEE: { code: "53600-04", name: "ค่าธรรมเนียมธนาคาร" },
    AR: { code: "11300-01", name: "ลูกหนี้การค้า-ในประเทศ" }, CASH: { code: "11100-01", name: "เงินสด" } } });
  for (const text of ["11130-01", "เงินฝากออมทรัพย์ธนาคาร กรุงไทย คลอง4", "11600-05", "53600-04", "11300-01", "ลูกหนี้การค้า-ในประเทศ"]) assert.match(mapped, new RegExp(text));
  assert.doesNotMatch(mapped, /11100-01/, "transfer uses the BANK mapping, not CASH");
});
test("RV cheque hydration and print retain bank, leading-zero cheque number and cheque date", () => {
  const doc = { ...model.newReceipt(), paymentMethod: "cheque", bankName: "ธนาคารกรุงเทพ",
    chequeNo: "000123", chequeDate: "2026-11-02T00:00:00Z", rvNo: "RV-CHEQUE",
    allocations: [{ invoiceId: "i1", receivedAmount: 100, whtAmount: 0, bankFee: 0 }] };
  const form = model.receiptForm(doc);
  assert.equal(form.chequeNo, "000123");
  assert.equal(form.chequeDate, "2026-11-02");
  assert.equal(form.paymentMethod, "cheque");
  assert.equal(model.receiptForm({ ...doc, chequeDate: null, chequeNo: null }).chequeDate, "");
  const { ReceiptVoucherDocument } = load(["components", "receipt-voucher-document.tsx"], {
    "@/lib/accounting-date": dates, "@/lib/receipt-voucher": model,
  });
  const html = renderToStaticMarkup(React.createElement(ReceiptVoucherDocument, { document: doc, company: {} }));
  assert.match(html, /เช็ครับ ธนาคารกรุงเทพ/);
  assert.match(html, /000123/);
  assert.match(html, /02\/11\/2569/);
  assert.doesNotMatch(html, /เงินฝากธนาคาร/);
  assert.equal(new Set(model.receiptBanks).size, model.receiptBanks.length);
  for (const bank of ["ธนาคารกรุงเทพ", "ธนาคารกสิกรไทย", "ธนาคารออมสิน", "ธนาคารซิตี้แบงก์"]) {
    assert.ok(model.receiptBanks.includes(bank));
  }
});
test("RV form keeps transfer reference optional and cheque details required while preserving a saved bank", () => {
    let cursor = 0;
    const saved = { ...model.newReceipt(), paymentMethod: "cheque", bankName: "Saved bank",
      chequeNo: "000123", chequeDate: "2026-11-02", lifecycleVersion: 1, status: "draft" };
    const { ReceiptVouchers } = load(["components", "receipt-vouchers.tsx"], {
      react: { ...React, useState(initial) {
        const index = cursor++;
        return React.useState(index === 1 || index === 3 ? saved : initial === true ? false : initial);
      } },
      "next/link": { default: ({ children, ...props }) => React.createElement("a", props, children) },
      "next/navigation": { useRouter: () => ({ push() {} }) }, "@/lib/api": {}, "@/lib/account-customers": load(["lib", "account-customers.ts"]),
      "@/lib/receipt-voucher": model, "@/lib/accounting-date": dates,
      "@/components/accounting-access-provider": { useAccountingAccess: () => ({}) },
      "@/lib/accounting-access": { canUseAccounting: () => true },
      "@/components/date-input": { DateInput: ({ onChange, ...props }) => React.createElement("input", { ...props, onChange: event => onChange(event.target.value) }) },
      "@/components/searchable-select": { SearchableSelect: () => null },
      "@/components/receipt-voucher-document": { ReceiptPrintStyles: () => null },
    });
    const html = renderToStaticMarkup(React.createElement(ReceiptVouchers, { mode: "edit", recordId: "rv" }));
    assert.match(html, /<option value="cheque" selected="">เช็ค<\/option>/);
    assert.match(html, /<option value="Saved bank" selected="">Saved bank \(ข้อมูลเดิม\)<\/option>/);
    for (const bank of model.receiptBanks) assert.ok(html.includes(`<option value="${bank}">${bank}</option>`));
    assert.match(html, /เลขที่เช็ค<input required=""/);
    assert.match(html, /วันที่บนเช็ค<input required=""/);
    assert.doesNotMatch(html, /ธนาคารที่รับเงิน<input/);
    saved.paymentMethod = "transfer";
    cursor = 0;
    const transfer = renderToStaticMarkup(React.createElement(ReceiptVouchers, { mode: "edit", recordId: "rv" }));
    assert.match(transfer, /เลขอ้างอิงโอน \(ไม่บังคับ\)<input maxLength="100"/);
    assert.doesNotMatch(transfer, /เลขอ้างอิงโอน[^<]*<input required/);
});
