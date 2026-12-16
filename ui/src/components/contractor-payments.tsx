"use client";
import { ManualSubmitForm } from "@accounting/components/manual-submit-form";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, Plus, Printer, RefreshCw, Search } from "lucide-react";
import { SettingsAPI } from "@/lib/api";
import { contractorPaymentsApi as api } from "@/lib/contractor-payments";
import { useAuthStore } from "@/store/auth";
import { useSettingsStore } from "@/store/settings";
import { DateInput } from "@accounting/components/date-input";
import { SearchableSelect } from "@accounting/components/searchable-select";
import { formatAccountingDate, formatAccountingDateTime } from "@accounting/lib/accounting-date";
import { ContractorPaymentInformation } from "@accounting/components/ap-document-information";
import { useAccountingDocumentPrint } from "@accounting/components/use-accounting-document-print";
import { latestApprovalCycle } from "@accounting/lib/accounting-approval";
import {
  paymentStatuses, paymentActions,
  newPayment, newPaymentLine, paymentForm, paymentPreview,
  type ContractorPayment, type PaymentInput, type PaymentLine, type PaymentSource, type PaymentAction,
} from "@accounting/lib/contractor-payment";

const control = "form-input mt-1 min-w-0";
const button = "btn-outline disabled:cursor-not-allowed disabled:opacity-50";
const primary = "btn-primary disabled:cursor-not-allowed disabled:opacity-50";
const statusClass: Record<string, string> = {
  draft: "badge-draft", pending: "badge-pending", approved: "badge-approved",
  returned: "badge-pending", rejected: "badge-rejected", cancelled: "badge-draft",
};
const money = (value: number | string) => Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const message = (error: unknown) => typeof error === "string" ? error : error instanceof Error ? error.message : "ไม่สามารถดำเนินการได้";
const base = "/contractor-payments";

export function ContractorPayments({ mode = "list", recordId }: { mode?: "list" | "new" | "view" | "edit"; recordId?: string }) {
  const router = useRouter();
  const user = useAuthStore(state => state.user);
  const permissions = useSettingsStore(state => state.rolePermissionsConfig);
  const hasPerm = useSettingsStore(state => state.hasPerm);
  const role = user?.role || "";
  const canView = hasPerm("ps_view", role);
  const canCreate = canView && hasPerm("ps_create", role), canEdit = canView && hasPerm("ps_update", role);
  const canCancel = canView && hasPerm("ps_cancel", role);
  const [doc, setDoc] = useState<ContractorPayment | null>(null);
  const [form, setForm] = useState<PaymentInput>(newPayment);
  const [rows, setRows] = useState<ContractorPayment[]>([]);
  const [query, setQuery] = useState({ q: "", status: "", page: "1", pageSize: "20" });
  const [search, setSearch] = useState(""), [status, setStatus] = useState("");
  const [total, setTotal] = useState(0), [pages, setPages] = useState(0);
  const [source, setSource] = useState<PaymentSource | null>(null), [sources, setSources] = useState<PaymentSource[]>([]);
  const [sourceQuery, setSourceQuery] = useState(""), [sourceLoading, setSourceLoading] = useState(false), [sourceError, setSourceError] = useState("");
  const [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(""), [error, setError] = useState("");
  const [saving, setSaving] = useState(false), [reload, setReload] = useState(0);
  const [action, setAction] = useState<PaymentAction | null>(null), [reason, setReason] = useState("");
  const print = useAccountingDocumentPrint(doc);
  const busy = useRef(false), requestKey = useRef("");
  const isForm = mode === "new" || mode === "edit";
  const allowedForm = mode === "new" ? canCreate : canEdit;
  const editable = doc?.lifecycleVersion === 1 && ["draft", "returned"].includes(doc.status);
  const totals = paymentPreview(form, source?.vatConfig || doc?.vatConfig || "NO_VAT");
  const printable = mode === "view" && doc?.lifecycleVersion === 1 && !loading && !loadError;
  const approvalFlow = source?.approvalFlow;
  const approvalOptions = approvalFlow?.options || [];
  const needsPrChoice = new Set(approvalOptions.map(option => JSON.stringify(option.stages))).size > 1;
  const selectedApprovalOption = approvalOptions.find(option => option.prId === form.approvalPrId);
  const previewStages = approvalFlow?.stages || selectedApprovalOption?.stages || null;
  useEffect(() => {
    if (!canView || (isForm && !allowedForm)) return;
    let current = true;
    setLoading(true); setLoadError(""); setError(""); setAction(null);
    async function load() {
      if (mode === "list") {
        const result = await api.list(query);
        if (current) { setRows(result.data); setTotal(result.total); setPages(result.totalPages); }
      } else if (recordId) {
        const result = await api.get(recordId);
        if (!current) return;
        setDoc(result);
        if (isForm) setForm(paymentForm(result));
      } else if (current) {
        requestKey.current = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
        setDoc(null); setForm(newPayment());
      }
    }
    load().catch(error => { if (current) setLoadError(message(error)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [mode, recordId, query, reload, canView, isForm, allowedForm]);
  useEffect(() => {
    if (!isForm || !allowedForm || mode !== "new") return;
    let current = true;
    setSourceLoading(true); setSourceError("");
    const timer = setTimeout(() => {
      api.sources(sourceQuery).then(rows => { if (current) setSources(rows); })
        .catch(error => { if (current) setSourceError(message(error)); }).finally(() => { if (current) setSourceLoading(false); });
    }, 300);
    return () => { current = false; clearTimeout(timer); };
  }, [isForm, allowedForm, mode, sourceQuery]);
  useEffect(() => {
    if (!isForm || !allowedForm || !form.poId) { setSource(null); return; }
    let current = true;
    setSource(null); setSourceError("");
    api.source(form.poId).then(result => {
      if (!current) return;
      setSource(result);
      setForm(previous => ({
        ...previous,
        ...(mode === "new" ? { paymentRound: result.nextRound || 1 } : {}),
        ...(!previous.approvalPrId && result.approvalFlow?.selectedPrId
          ? { approvalPrId: result.approvalFlow.selectedPrId } : {}),
      }));
    }).catch(error => { if (current) setSourceError(message(error)); });
    return () => { current = false; };
  }, [form.poId, isForm, allowedForm, mode, reload]);
  function patchLine(index: number, change: Partial<PaymentLine>) {
    setForm(previous => ({ ...previous, items: previous.items.map((row, i) => i === index ? { ...row, ...change } : row) }));
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy.current || !allowedForm) return;
    if (!source) { setError("กรุณาเลือก PO และรอโหลดข้อมูลให้สำเร็จ"); return; }
    if (needsPrChoice && !form.approvalPrId) { setError("กรุณาเลือก PR ต้นทางเพื่อกำหนดสายอนุมัติ PS"); return; }
    busy.current = true; setSaving(true); setError("");
    try {
      const result = mode === "edit" && recordId ? await api.update(recordId, form) : await api.create({ ...form, requestKey: requestKey.current });
      router.push(`${base}/${result.id}`);
    } catch (error) { setError(message(error)); }
    finally { busy.current = false; setSaving(false); }
  }
  async function execute(event: React.FormEvent) {
    event.preventDefault();
    if (!doc || !action || busy.current) return;
    busy.current = true; setSaving(true); setError("");
    try {
      await api.action(doc.id, action, doc.updatedAt, reason);
      setReason(""); setAction(null); setReload(value => value + 1);
    } catch (error) { setError(message(error)); }
    finally { busy.current = false; setSaving(false); }
  }
  if (!canView) return <p role="alert">ไม่มีสิทธิ์ดู PS</p>;
  if (isForm && !allowedForm) return <p role="alert">ไม่มีสิทธิ์สร้างหรือแก้ไข PS</p>;
  const ownDocument = doc?.createdById === user?.id;
  const cycle = doc ? latestApprovalCycle(doc) : null;
  const actions: PaymentAction[] = [];
  if (mode === "view" && doc?.lifecycleVersion === 1) {
    if (editable && canCreate) actions.push("submit");
    if (doc.canReview) actions.push("approve", "return", "reject");
    if (["draft", "returned", "pending", "approved"].includes(doc.status) && canCancel) actions.push("cancel");
  }
  return <div className="ps-page mx-auto">
    {print.error && <p role="alert" className="ps-no-print rounded bg-red-50 p-3 text-red-700">{print.error}</p>}
    <header className="ps-no-print page-header">
      <div><h1 className="page-title">{mode === "new" ? "สร้างใบเบิกจ่ายผู้รับเหมา" : mode === "edit" ? "แก้ไข PS" : doc?.psNo || "ใบเบิกจ่ายผู้รับเหมา (PS)"}</h1>
        <p className="page-sub">เบิกเป็นงวดตาม PO · กันวงเงินเมื่อส่งอนุมัติ · ไม่ใช่หลักฐานจ่ายเงินจริง</p></div>
      <nav className="flex flex-wrap gap-2">
        {mode !== "list" && <Link className="btn-ghost" href={base}><ArrowLeft size={16} aria-hidden="true" /> กลับรายการ PS</Link>}
        {mode === "list" && canCreate && <Link className={primary} href={`${base}/new`}><Plus size={16} aria-hidden="true" /> สร้าง PS</Link>}
        {mode === "view" && doc && editable && canEdit && <Link className={button} href={`${base}/${doc.id}/edit`}>แก้ไข</Link>}
        {actions.map(value => <button className={value === "submit" || value === "approve" ? primary : value === "cancel" || value === "reject" ? "btn-ghost text-red-700 disabled:opacity-50" : button} key={value} disabled={loading || saving} onClick={() => { setAction(value); setReason(""); }}>{paymentActions[value]}</button>)}
        {mode === "view" && doc?.lifecycleVersion === 1 && <button className={button} disabled={!printable || saving || print.printing} onClick={() => void print.requestPrint(async onReady => {
          const [module, company] = await Promise.all([import("@accounting/components/contractor-payment-document"),
            SettingsAPI.get().catch(error => { throw new Error(message(error)); })]);
          return <><module.ContractorPaymentPrintStyles allowed /><module.ContractorPaymentDocument document={doc}
            company={{ companyName: company.companyName, address: company.address, tel: company.tel, taxId: company.taxId }} onReady={onReady} /></>;
        })}><Printer size={16} aria-hidden="true" /> {print.printing ? "กำลังเตรียมเอกสาร..." : "พิมพ์ PS"}</button>}
        {mode !== "list" && <button className="btn-ghost disabled:opacity-50" disabled={saving} onClick={() => setReload(value => value + 1)}><RefreshCw size={16} aria-hidden="true" /> โหลดใหม่</button>}
      </nav>
    </header>
    {loading && <p className="ps-no-print card p-8 text-center text-sm text-gray-500" role="status">กำลังโหลด...</p>}
    {loadError && <p className="ps-no-print rounded border border-red-300 bg-red-50 p-3 text-red-700" role="alert">{loadError}</p>}
    {error && <p className="ps-no-print mb-3 rounded border border-red-300 bg-red-50 p-3 text-red-700" role="alert">{error}</p>}
    {!loading && !loadError && mode === "list" && <section className="ps-no-print">
      <form className="toolbar" onSubmit={event => { event.preventDefault(); setQuery({ ...query, q: search, status, page: "1" }); }}>
        <div className="relative w-full sm:max-w-xs">
          <Search size={14} aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <input className="form-input pl-8" aria-label="ค้นหา PS / PO / ผู้รับเหมา" placeholder="ค้นหา PS / PO / ผู้รับเหมา" value={search} onChange={event => setSearch(event.target.value)} />
        </div>
        <select className="form-input w-auto" aria-label="สถานะ" value={status} onChange={event => setStatus(event.target.value)}><option value="">ทุกสถานะ</option>{Object.entries(paymentStatuses).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select>
        <button className={button}>ค้นหา</button>
      </form>
      <div className="card overflow-hidden">
        <div className="overflow-x-auto" role="region" aria-label="รายการใบเบิกจ่ายผู้รับเหมา" tabIndex={0}>
          <table className="data-table min-w-[760px]">
            <thead><tr>{["เลข PS", "วันที่", "PO / รอบ", "ผู้รับเหมา", "ก่อน VAT", "สุทธิ", "สถานะ"].map((label, index) => <th scope="col" className={index === 4 || index === 5 ? "text-right" : undefined} key={label}>{label}</th>)}</tr></thead>
            <tbody>{rows.map(row => <tr key={row.id}>
              <td className="whitespace-nowrap"><Link className="font-semibold text-green-dark hover:underline" href={`${base}/${row.id}`}>{row.psNo}</Link></td>
              <td className="whitespace-nowrap text-gray-500">{formatAccountingDate(row.docDate)}</td>
              <td>{row.poNo || row.poId} / {row.paymentRound}</td><td>{row.supplierSnapshot?.name || "-"}</td>
              <td className="text-right tabular-nums">{money(row.currentRequestAmount)}</td><td className="text-right font-semibold tabular-nums">{money(row.netAmount)}</td>
              <td><span className={statusClass[row.status] || "badge-draft"}>{paymentStatuses[row.status] || row.status}{row.lifecycleVersion !== 1 ? " (Legacy)" : ""}</span></td>
            </tr>)}
            {!rows.length && <tr><td colSpan={7} className="py-8 text-center text-gray-500">ไม่พบใบเบิกจ่ายผู้รับเหมา</td></tr>}</tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 bg-gray-50 p-3 text-sm text-gray-600">
          <span>{total} รายการ · หน้า {query.page} / {Math.max(1, pages)}</span>
          <div className="flex gap-2">
            <button aria-label="หน้าก่อนหน้า" className={`${button} btn-sm`} disabled={Number(query.page) <= 1} onClick={() => setQuery({ ...query, page: String(Number(query.page) - 1) })}><ChevronLeft size={14} aria-hidden="true" /></button>
            <button aria-label="หน้าถัดไป" className={`${button} btn-sm`} disabled={Number(query.page) >= pages} onClick={() => setQuery({ ...query, page: String(Number(query.page) + 1) })}><ChevronRight size={14} aria-hidden="true" /></button>
          </div>
        </div>
      </div>
    </section>}
    {!loading && !loadError && isForm && (mode === "new" || editable) && <ManualSubmitForm onSubmit={save} className="ps-no-print space-y-5">
      <section className="card grid gap-4 p-5 text-sm text-gray-700 md:grid-cols-2">
        <h2 className="font-semibold text-gray-800 md:col-span-2">ข้อมูลการเบิกจ่าย</h2>
        <label>วันที่เอกสาร *<DateInput required value={form.docDate} onChange={docDate => setForm({ ...form, docDate })} className={control} /></label>
        {mode === "new" ? <SearchableSelect appearance="sale" label="PO" required value={form.poId} selectedLabel={source ? `${source.poNo} · ${source.supplier.name}` : undefined}
          options={sources.map(po => ({ value: po.id, label: `${po.poNo} · ${po.supplier.name}` }))} onChange={poId => setForm({ ...form, poId, approvalPrId: null })}
          onSearch={setSourceQuery} loading={sourceLoading} error={sourceError} placeholder="เลือกใบสั่งซื้อ" searchPlaceholder="ค้นหาเลข PO หรือผู้รับเหมา" />
          : <div><p>PO: {doc?.poNo}</p><p>ผู้รับเหมา: {doc?.supplierSnapshot?.name}</p></div>}
        <label>รอบเบิก *<input type="number" min="1" max="999999" step="1" required disabled={mode === "edit"} className={control} value={form.paymentRound} onChange={event => setForm({ ...form, paymentRound: event.target.value })} /></label>
        <div className="space-y-1 rounded-lg bg-green-pale/60 p-3 text-green-dark tabular-nums"><p>วงเงินก่อน VAT: {money(source?.before || 0)}</p><p>กันวงเงินแล้ว: {money(source?.used?.before || 0)}</p><p className="font-semibold">คงเหลือให้ส่งอนุมัติ: {money((source?.before || 0) - (source?.used?.before || 0))}</p><p>เงินประกันสะสม: {money(source?.used?.retention || 0)}</p></div>
        {approvalFlow && <div className="space-y-2 rounded-lg border border-gray-200 bg-gray-50 p-3 md:col-span-2">
          <h3 className="font-semibold text-gray-800">สายอนุมัติ PS</h3>
          {needsPrChoice && <label>เลือก PR ต้นทาง *
            <select className={control} value={form.approvalPrId || ""} onChange={event => setForm({ ...form, approvalPrId: event.target.value || null })} required>
              <option value="">เลือก PR ที่ต้องการใช้สายอนุมัติ</option>
              {approvalOptions.map(option => <option value={option.prId} key={option.prId}>{option.prNo}{option.prTypeName ? ` · ${option.prTypeName}` : ""}</option>)}
            </select>
          </label>}
          {previewStages?.length ? <div className="text-gray-700">
            <p>{approvalFlow.source?.kind === "pr" || selectedApprovalOption?.sourceKind === "pr"
              ? `ใช้สายจาก ${approvalFlow.source?.prNo || selectedApprovalOption?.prNo || "PR"}`
              : "ใช้สายสำรอง PS"}</p>
            <ol className="list-decimal pl-5">{previewStages.map((stage, index) => <li key={index}>
              {stage.map(roleKey => permissions.roles.find(item => item.key === roleKey)?.label || roleKey).join(" / ")}
            </li>)}</ol>
          </div> : <p className="text-amber-800">ยังไม่มีสายอนุมัติที่ใช้งานได้ กรุณาตั้งค่า fallback ของ PS ใน Sale ก่อนส่งอนุมัติ</p>}
          {sourceError && <p role="alert" className="text-red-700">{sourceError}</p>}
        </div>}
        <p className="text-sm text-gray-600 md:col-span-2">รอบซ้ำไม่ได้แม้ใบเดิมยกเลิก · Draft ไม่กันวงเงิน · ยอดจะตรวจอีกครั้งตอนส่ง/อนุมัติ</p>
        {sourceError && mode === "edit" && <p role="alert" className="text-red-700 md:col-span-2">{sourceError}</p>}
      </section>
      <section className="card space-y-3 p-5 text-sm text-gray-700"><h2 className="font-semibold text-gray-800">รายการเบิก (ก่อน VAT)</h2>
        {form.items.map((row, index) => <fieldset className="grid min-w-0 gap-3 rounded-lg border border-gray-200 bg-gray-50 p-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" key={index}>
          <legend className="px-1 font-semibold">รายการ {index + 1}</legend>
          <label>รายละเอียด *<textarea required maxLength={500} className={control} value={row.desc} onChange={event => patchLine(index, { desc: event.target.value })} /></label>
          <label>จำนวนเงิน *<input type="number" min="0.01" max="9999999999.99" step="0.01" required className={control} value={row.amount} onChange={event => patchLine(index, { amount: event.target.value })} /></label>
          <label>หมายเหตุรายการ<input maxLength={300} className={control} value={row.remark || ""} onChange={event => patchLine(index, { remark: event.target.value })} /></label>
          <button type="button" className="btn-ghost self-end justify-self-start text-red-700 disabled:opacity-50" disabled={form.items.length === 1} onClick={() => setForm({ ...form, items: form.items.filter((_, i) => i !== index) })}>ลบรายการ {index + 1}</button>
        </fieldset>)}
        <button type="button" className={button} disabled={form.items.length >= 200} onClick={() => setForm({ ...form, items: [...form.items, newPaymentLine()] })}><Plus size={16} aria-hidden="true" /> เพิ่มรายการ</button>
      </section>
      <section className="card grid gap-4 p-5 text-sm text-gray-700 md:grid-cols-2">
        <h2 className="font-semibold text-gray-800 md:col-span-2">ภาษี เงินประกัน และสรุปยอด</h2>
        <label>หัก ณ ที่จ่าย (%)<input type="number" min="0" max="100" step="0.01" required className={control} value={form.whtRate} onChange={event => setForm({ ...form, whtRate: event.target.value })} /></label>
        <label>เงินประกันผลงาน (%)<input type="number" min="0" max="100" step="0.01" required className={control} value={form.retentionRate} onChange={event => setForm({ ...form, retentionRate: event.target.value })} /></label>
        <label className="md:col-span-2">หมายเหตุ<textarea maxLength={1000} className={control} value={form.remark || ""} onChange={event => setForm({ ...form, remark: event.target.value })} /></label>
        <div className="space-y-2 rounded-lg bg-gray-50 p-4 tabular-nums md:col-span-2">{[["ก่อน VAT", totals.before], ["VAT ตาม PO", totals.vat], ["หัก ณ ที่จ่าย", totals.wht], ["เงินประกัน", totals.retention]].map(([label, value]) => <p className="flex justify-between gap-3" key={label}><span>{label}</span><strong>{money(value)}</strong></p>)}
          <p className="flex justify-between gap-3 border-t border-gray-200 pt-3 font-semibold text-green-dark"><span>ยอดสุทธิเบิกจ่าย</span><strong>{money(totals.net)}</strong></p>
        </div>
        <p className="text-sm text-gray-600 md:col-span-2">WHT และเงินประกันคิดจากยอดก่อน VAT · ยังไม่ทำคืนเงินประกัน/GL/จ่ายเงินจริง</p>
      </section>
      <button className={primary} disabled={saving || !source}>{saving ? "กำลังบันทึก..." : "บันทึก Draft"}</button>
    </ManualSubmitForm>}
    {!loading && !loadError && mode === "edit" && !editable && <p role="alert">แก้ไขได้เฉพาะ PS ใหม่สถานะ Draft / ส่งกลับ</p>}
    {!loading && !loadError && mode === "view" && doc && <>
      <section className="ps-no-print card mb-5 space-y-3 p-5 text-sm text-gray-700"><p className="flex flex-wrap items-center gap-2">สถานะ: <span className={statusClass[doc.status] || "badge-draft"}>{paymentStatuses[doc.status] || doc.status}</span> · รอบ {doc.paymentRound}</p>
        <p className="text-gray-500">ยอดสะสม/คงเหลือบนเอกสารเป็นข้อมูล ณ บันทึกหรือส่ง/อนุมัติครั้งล่าสุด ไม่ใช่ยอดคงเหลือสด</p>
        {ownDocument && doc.status === "pending" && <p className="text-amber-800">ผู้สร้างไม่สามารถอนุมัติใบตัวเองได้ ต้องให้ผู้อนุมัติอีกคนดำเนินการ</p>}
        {doc.lifecycleVersion !== 1 && <p role="alert" className="text-amber-800">Legacy: อ่านอย่างเดียว ไม่เปลี่ยนยอด/อนุมัติ/ยกเลิกอัตโนมัติ ต้องตรวจข้อมูลก่อนย้ายระบบ</p>}
        {!!cycle?.steps.length && <ol className="list-decimal space-y-1 border-t border-gray-100 pl-5 pt-3" aria-label="สายอนุมัติ PS">{cycle.steps.map((step, index) => {
          const actor = cycle.approvals[index];
          return <li key={index}>{step.label.split(" / ").map(roleKey => permissions.roles.find(item => item.key === roleKey)?.label || roleKey).join(" / ")}
            {actor ? ` · ${actor.fullName} · ${formatAccountingDateTime(actor.approvedAt)}` : cycle.state === "pending" && index === cycle.approvals.length ? " · รออนุมัติ" : ""}</li>;
        })}</ol>}
        {cycle?.approvalSource && <p className="border-t border-gray-100 pt-3">
          สายอนุมัติมาจาก {cycle.approvalSource.kind === "pr"
            ? `PR ${cycle.approvalSource.prNo || ""}${cycle.approvalSource.prTypeName ? ` · ${cycle.approvalSource.prTypeName}` : ""}`
            : `สายสำรอง PS${cycle.approvalSource.prNo ? ` · อ้าง PR ${cycle.approvalSource.prNo}` : ""}`}
        </p>}
      </section>
      {action && <ManualSubmitForm onSubmit={execute} className="ps-no-print card mb-5 space-y-3 p-5 text-sm text-gray-700">
        <h2 className="font-bold">ยืนยัน{paymentActions[action]} {doc.psNo}</h2>
        <label>เหตุผล {["return", "reject", "cancel"].includes(action) ? "*" : "(ถ้ามี)"}<textarea autoFocus maxLength={1000} required={["return", "reject", "cancel"].includes(action)} className={control} value={reason} onChange={event => setReason(event.target.value)} /></label>
        <div className="flex gap-3"><button className={action === "cancel" || action === "reject" ? "btn-danger disabled:opacity-50" : primary} disabled={saving}>ยืนยัน{paymentActions[action]}</button><button type="button" className={button} disabled={saving} onClick={() => setAction(null)}>ปิด</button></div>
      </ManualSubmitForm>}
      <ContractorPaymentInformation document={doc} plainPo appearance="sale" />
      <details className="ps-no-print card my-5 p-5"><summary className="cursor-pointer font-semibold text-gray-800">ประวัติเอกสาร ({doc.history?.length || 0})</summary>
        <ol className="mt-3 space-y-2 text-sm text-gray-700">{doc.history?.map(row => <li key={row.id} className="border-b border-gray-100 pb-2">{formatAccountingDateTime(row.createdAt)} · {row.performedBy?.fullName || "-"} · {paymentActions[row.action as PaymentAction] || row.action}{row.reason ? ` · ${row.reason}` : ""}</li>)}</ol>
      </details>
      {print.printContent}
    </>}
  </div>;
}
