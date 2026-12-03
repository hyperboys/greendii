"use client";

import { useEffect, useState } from "react";
import { AccountingSettingsTabs } from "@/components/accounting-settings-tabs";
import { AccountingAccessApi, type AccountingRole, type AccountingUser } from "@/lib/accounting-access";
import { AccountingApprovalApi, approvalDocumentTypes, type ApprovalConfiguration, type ApprovalDocumentType, type ApprovalTarget } from "@/lib/accounting-approval";

const moduleFor = (type: ApprovalDocumentType) => ["invoice", "bi", "rv", "cn"].includes(type) ? "ar" :
  ["is", "sr", "opening"].includes(type) ? "inventory" : "ap";

const documentLabels: Record<ApprovalDocumentType, string> = {
  po: "ใบสั่งซื้อ (PO)", gr: "รับสินค้า / ตรวจรับบริการ (GR)", is: "เบิกสินค้า (IS)", sr: "คืนสินค้า (SR)",
  ps: "เบิกจ่ายผู้รับเหมา (PS)", pv: "ใบสำคัญจ่าย (PV)", opening: "ยอดยกมาคลัง (OB)",
  invoice: "ใบแจ้งหนี้ / ใบกำกับภาษี", bi: "ใบวางบิล (BI)", rv: "ใบสำคัญรับ (RV)", cn: "ใบลดหนี้ (CN)",
};

export default function AccountingApprovalSettings() {
  const [configs, setConfigs] = useState<ApprovalConfiguration[]>([]);
  const [roles, setRoles] = useState<AccountingRole[]>([]), [users, setUsers] = useState<AccountingUser[]>([]);
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(""), [message, setMessage] = useState("");
  const [selectedType, setSelectedType] = useState<ApprovalDocumentType>("po");
  useEffect(() => {
    void Promise.all([AccountingApprovalApi.configuration(), AccountingAccessApi.roles(), AccountingAccessApi.users()])
      .then(([configuration, roleData, userData]) => {
        setConfigs(configuration.configurations); setReady(configuration.rolloutReady); setRoles(roleData.roles); setUsers(userData);
      }).catch(reason => setError(reason instanceof Error ? reason.message : "โหลดการตั้งค่าไม่สำเร็จ"));
  }, []);
  const change = (type: ApprovalDocumentType, patch: Partial<ApprovalConfiguration>) =>
    setConfigs(current => current.map(config => config.docType === type ? { ...config, ...patch } : config));
  const save = async (config: ApprovalConfiguration) => {
    setBusy(true); setError(""); setMessage("");
    try {
      const saved = await AccountingApprovalApi.saveConfiguration(config);
      change(config.docType, saved); setMessage(`บันทึกสายอนุมัติ: ${documentLabels[config.docType]} แล้ว`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "บันทึกไม่สำเร็จ"); }
    finally { setBusy(false); }
  };
  const config = configs.find(row => row.docType === selectedType);
  const accountingModule = moduleFor(selectedType);
  const eligibleRoles = roles.filter(role => role.permissions.includes(`${accountingModule}.view`) && role.permissions.includes(`${accountingModule}.approve`) &&
    users.some(user => user.active && user.accountingAssignment?.roleId === role.id));
  const eligibleUsers = users.filter(user => user.active && (user.role === "admin" ||
    eligibleRoles.some(role => role.id === user.accountingAssignment?.roleId)));
  const updateStep = (index: number, step: ApprovalTarget) => {
    if (config) change(selectedType, { steps: config.steps.map((entry, i) => i === index ? step : entry) });
  };
  const move = (index: number, direction: number) => {
    if (!config) return;
    const steps = [...config.steps]; [steps[index], steps[index + direction]] = [steps[index + direction], steps[index]];
    change(selectedType, { steps });
  };
  return <main className="mx-auto max-w-370 space-y-4">
    <div>
      <p className="text-xs font-bold text-[#0866ff]">Accounting Administration</p>
      <h1 className="mt-1 text-2xl font-bold">ตั้งค่า Accounting</h1>
      <p className="mt-2 text-sm text-[#657069]">ตั้งผู้อนุมัติเรียงตามลำดับแยกตามประเภทเอกสาร · ผู้สร้างเอกสารอนุมัติตัวเองไม่ได้ · การเปลี่ยนแปลงใช้กับรอบส่งใหม่</p>
    </div>
    <AccountingSettingsTabs active="approvals" />
    {!ready && <p role="status" className="rounded bg-amber-50 p-3 text-amber-900">
      ยังไม่เปิดใช้งานสายอนุมัติจริง: ขณะนี้บันทึกการตั้งค่าเตรียมไว้ได้ แต่ยังเปิดใช้งานไม่ได้จนกว่าจะตรวจครบทั้ง 11 ประเภทเอกสารและการจองยอด AR
    </p>}
    {error && <p role="alert" className="text-red-700">{error}</p>}{message && <p role="status" className="text-green-800">{message}</p>}
    {!configs.length && !error && <p>กำลังโหลด...</p>}
    <label className="block max-w-xl text-sm font-bold">เลือกเมนู / ประเภทเอกสาร
      <select aria-label="เลือกเมนูสำหรับตั้งสายอนุมัติ" className="mt-1 w-full rounded-md border border-[#ccd5cd] bg-white p-3 font-normal"
        value={selectedType} onChange={event => setSelectedType(event.target.value as ApprovalDocumentType)}>
        {approvalDocumentTypes.map(type => <option key={type} value={type}>{documentLabels[type]}</option>)}
      </select>
    </label>
    {config && <section className="rounded-lg border border-[#dfe5de] bg-white p-5">
        <h2 className="font-bold">{documentLabels[selectedType]} · revision {config.revision}</h2>
        <p className="mt-1 text-sm text-[#657069]">สายอนุมัติ {config.enabled ? "เปิดใช้งาน" : "ปิดอยู่"} · {config.steps.length} ขั้น · แต่ละขั้นเลือกบทบาทหรือผู้ใช้ที่มีสิทธิ์อนุมัติได้</p>
        <fieldset disabled={busy} className="mt-2 space-y-3">
          <label className="flex gap-2"><input type="checkbox" disabled={!ready} checked={config.enabled}
            onChange={event => change(selectedType, { enabled: event.target.checked })} />เปิดลำดับใหม่</label>
          {config.steps.map((step, index) => <div key={index} className="flex flex-wrap items-center gap-2">
            <span>ขั้น {index + 1}</span>
            <select aria-label={`ประเภทขั้น ${index + 1} ${selectedType}`} className="rounded border p-2" value={step.kind}
              onChange={event => updateStep(index, { kind: event.target.value as ApprovalTarget["kind"], targetId: "" })}>
              <option value="role">บทบาท (หนึ่งคนในบทบาทอนุมัติ)</option><option value="user">ผู้ใช้ที่ระบุ</option>
            </select>
            <select aria-label={`ผู้อนุมัติขั้น ${index + 1} ${selectedType}`} className="rounded border p-2" value={step.targetId}
              onChange={event => updateStep(index, { ...step, targetId: event.target.value })}>
              <option value="">เลือกผู้อนุมัติที่ใช้งานและมีสิทธิ์ {accountingModule}.approve</option>
              {(step.kind === "role" ? eligibleRoles.map(role => ({ id: role.id, name: role.name })) :
                eligibleUsers.map(user => ({ id: user.id, name: `${user.fullName} (${user.username})` })))
                .map(target => <option key={target.id} value={target.id}>{target.name}</option>)}
              {step.targetId && !(step.kind === "role" ? eligibleRoles : eligibleUsers).some(target => target.id === step.targetId) &&
                <option value={step.targetId}>ผู้อนุมัติเดิมไม่มีสิทธิ์/ไม่ใช้งาน ({step.targetId}) — กรุณาเปลี่ยน</option>}
            </select>
            <button type="button" disabled={index === 0} onClick={() => move(index, -1)} aria-label="เลื่อนขึ้น">↑</button>
            <button type="button" disabled={index === config.steps.length - 1} onClick={() => move(index, 1)} aria-label="เลื่อนลง">↓</button>
            <button type="button" onClick={() => change(selectedType, { steps: config.steps.filter((_, i) => i !== index) })}>ลบขั้น</button>
          </div>)}
          <button type="button" disabled={config.steps.length >= 20} className="rounded border px-3 py-2"
            onClick={() => change(selectedType, { steps: [...config.steps, { kind: "role", targetId: "" }] })}>เพิ่มขั้น</button>{" "}
          <button type="button" disabled={busy || config.steps.some(step => !step.targetId) || (config.enabled && !config.steps.length)}
            className="rounded bg-[#0866ff] px-4 py-2 font-bold text-white disabled:opacity-50" onClick={() => void save(config)}>บันทึกสายอนุมัติ</button>
        </fieldset>
      </section>}
  </main>;
}
