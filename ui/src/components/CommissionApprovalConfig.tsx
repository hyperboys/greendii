'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, GripVertical, Plus, Save, X } from 'lucide-react'
import { CommissionsAPI } from '@/lib/api'
import { contractorPaymentsApi } from '@/lib/contractor-payments'
import { normalizeUserRole } from '@/lib/roleAliases'
import { useAuthStore } from '@/store/auth'
import { useSettingsStore } from '@/store/settings'
import toast from 'react-hot-toast'

export default function CommissionApprovalConfig({ contractorPayments = false }: { contractorPayments?: boolean }) {
  const { user } = useAuthStore()
  const { rolePermissionsConfig } = useSettingsStore()
  const [stages, setStages] = useState<string[][] | null>(null)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  const dragIndex = useRef<number | null>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const canEdit = ['admin', 'director', 'admin_mgr'].includes(normalizeUserRole(user?.role))
  const hasPerm = useSettingsStore(state => state.hasPerm)
  const label = contractorPayments ? 'ใบเบิกจ่ายผู้รับเหมา (PS)' : 'Commission'
  const roles = contractorPayments
    ? rolePermissionsConfig.roles.filter(role => hasPerm('ps_view', role.key) && hasPerm('ps_approve', role.key))
    : rolePermissionsConfig.roles
  const availableRoles = roles.filter(role =>
    !stages?.some(stage => stage.some(value => normalizeUserRole(value) === normalizeUserRole(role.key))))

  useEffect(() => {
    const request = contractorPayments ? contractorPaymentsApi.getApprovalConfig().then(config => {
      setRevision(config.revision)
      return config
    }) : CommissionsAPI.getApprovalConfig()
    request
      .then(config => setStages(config.stages))
      .catch(() => toast.error(`โหลดสายอนุมัติ ${label} ไม่สำเร็จ`))
      .finally(() => setLoading(false))
  }, [contractorPayments, label])

  const changeRole = (stageIndex: number, roleIndex: number, value: string) => {
    setStages(current => current?.map((stage, i) =>
      i === stageIndex ? stage.map((role, j) => j === roleIndex ? value : role) : stage) ?? null)
  }
  const reorder = (index: number, target: number) => {
    setStages(current => {
      if (!current) return current
      const next = [...current]
      if (target < 0 || target >= next.length) return current
      const [stage] = next.splice(index, 1)
      next.splice(target, 0, stage)
      return next
    })
  }
  const save = async () => {
    if (!stages || stages.some(stage => stage.some(role => !role)) || (contractorPayments && !stages.length)) {
      toast.error('กรุณาเลือกบทบาทในทุกขั้น')
      return
    }
    setSaving(true)
    try {
      const result = contractorPayments ? await contractorPaymentsApi.updateApprovalConfig(stages, revision).then(config => {
        setRevision(config.revision)
        return config
      }) : await CommissionsAPI.updateApprovalConfig(stages)
      setStages(result.stages)
      toast.success(`บันทึกสายอนุมัติ ${label} สำเร็จ`)
    } catch (error) {
      toast.error(String(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="card p-5">
      <h3 className="font-semibold text-gray-800 mb-4">{label}</h3>
      <p className="text-xs text-gray-500 mb-4">
        ตั้งค่าและบันทึกแยกจากเอกสารอื่น ต้องมีอย่างน้อยหนึ่งขั้น แต่ละขั้นเลือกได้สองบทบาทแบบ OR
        ผู้ยื่นอนุมัติเองไม่ได้และไม่ข้ามขั้นอัตโนมัติ เอกสารที่ส่งแล้วรวมถึงส่งกลับจะใช้สายเดิม{' · '}
        {contractorPayments ? 'เลือกได้เฉพาะบทบาทที่มีสิทธิ์ดูและอนุมัติ PS · Admin อนุมัติได้เฉพาะขั้นที่ระบุบทบาท Admin' : 'Admin ดำเนินการแทนได้เฉพาะขั้นปัจจุบัน'}
      </p>
      {!stages ? <p className="text-sm text-gray-500">{loading ? 'กำลังโหลดสายอนุมัติ…' : 'ไม่สามารถแสดงการตั้งค่าได้'}</p> : (
        <>
          {contractorPayments && !stages.length && <p className="mb-3 text-sm text-amber-700">ยังไม่มีสายอนุมัติ PS · ต้องเพิ่มขั้นและบันทึกก่อนส่งเอกสารอนุมัติ</p>}
          <div className="mb-4">
            <p className="text-xs text-gray-500 font-medium mb-2">สายอนุมัติ (เรียงตามลำดับ)</p>
            <div className="flex flex-wrap items-center gap-2 min-h-[52px] p-3 rounded-xl border-2 border-dashed border-gray-200 bg-gray-50">
              <div className="px-3 py-2 rounded-lg bg-green-main text-white text-xs font-semibold select-none">{contractorPayments ? 'ผู้ยื่น' : 'เซลล์ (ผู้ยื่น)'}</div>
              {stages.map((stage, index) => (
                <div key={index} className="flex items-center gap-1.5">
                  <span className="text-gray-300 text-sm">→</span>
                  <div
                    onDragOver={event => {
                      if (canEdit && !saving && dragIndex.current !== null) { event.preventDefault(); setDragOver(index) }
                    }}
                    onDragLeave={() => setDragOver(null)}
                    onDrop={event => {
                      event.preventDefault()
                      if (canEdit && !saving && dragIndex.current !== null) reorder(dragIndex.current, index)
                      dragIndex.current = null
                      setDragOver(null)
                    }}
                    className={`flex flex-wrap items-center gap-1 px-2.5 py-2 rounded-lg border-2 text-xs font-semibold ${
                      dragOver === index ? 'border-green-main bg-green-50 shadow-md' : 'border-green-200 bg-white text-gray-700'
                    }`}
                  >
                    {canEdit && <span draggable={!saving}
                      onDragStart={event => {
                        dragIndex.current = index
                        event.dataTransfer.setData('text/plain', String(index))
                        event.dataTransfer.effectAllowed = 'move'
                      }}
                      onDragEnd={() => { dragIndex.current = null; setDragOver(null) }}
                      className="cursor-grab active:cursor-grabbing text-gray-400" title="ลากเพื่อเรียงลำดับขั้น">
                      <GripVertical size={13} />
                    </span>}
                    <span className="text-[10px] text-gray-400 font-normal">#{index + 1}</span>
                    {stage.map((role, roleIndex) => (
                      <div key={roleIndex} className="flex items-center gap-1">
                        {roleIndex > 0 && <span className="text-gray-400">หรือ</span>}
                        <select className="form-input py-1 text-xs w-auto max-w-[180px]" value={role} disabled={!canEdit || saving}
                          aria-label={`บทบาท ${roleIndex + 1} ขั้น ${index + 1}`}
                          onChange={event => changeRole(index, roleIndex, event.target.value)}>
                          {role && !roles.some(item => item.key === role) && <option value={role}>{role}</option>}
                          {roles.map(item => (
                            <option key={item.key} value={item.key}
                              disabled={stages.some((otherStage, i) => otherStage.some((otherRole, j) =>
                                (i !== index || j !== roleIndex) && normalizeUserRole(otherRole) === normalizeUserRole(item.key)))}>
                              {item.label}
                            </option>
                          ))}
                        </select>
                        {canEdit && <button disabled={saving || (stages.length === 1 && stage.length === 1)}
                          className="text-gray-400 hover:text-red-500 disabled:opacity-30"
                          aria-label={`ลบบทบาท ${roleIndex + 1} ขั้น ${index + 1}`}
                          onClick={() => setStages(stages.flatMap((s, i) => i !== index ? [s]
                            : s.length === 1 ? [] : [s.filter((_, j) => j !== roleIndex)]))}>
                          <X size={12} />
                        </button>}
                      </div>
                    ))}
                    {canEdit && stage.length < 2 && availableRoles.length > 0 && <select
                      className="form-input py-1 text-xs w-auto max-w-[150px]" value="" disabled={saving}
                      aria-label={`เพิ่มบทบาท OR ขั้น ${index + 1}`}
                      onChange={event => {
                        const role = event.target.value
                        if (role) setStages(stages.map((s, i) => i === index ? [...s, role] : s))
                      }}>
                      <option value="">+ หรือ</option>
                      {availableRoles.map(role => <option key={role.key} value={role.key}>{role.label}</option>)}
                    </select>}
                    {canEdit && <div className="flex items-center text-gray-400">
                      <button className="p-1 hover:text-green-700 disabled:opacity-30" disabled={saving || index === 0}
                        aria-label={`เลื่อนขั้น ${index + 1} ขึ้น`} onClick={() => reorder(index, index - 1)}><ArrowUp size={12} /></button>
                      <button className="p-1 hover:text-green-700 disabled:opacity-30" disabled={saving || index === stages.length - 1}
                        aria-label={`เลื่อนขั้น ${index + 1} ลง`} onClick={() => reorder(index, index + 1)}><ArrowDown size={12} /></button>
                    </div>}
                  </div>
                </div>
              ))}
            </div>
          </div>
          {canEdit && <>
            <div className="mb-4">
              <p className="text-xs text-gray-500 font-medium mb-2">เพิ่มขั้นตอน</p>
              <div className="flex flex-wrap gap-2">
                {availableRoles.map(role => <button key={role.key}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-dashed border-gray-300 text-xs text-gray-500 hover:border-green-400 hover:text-green-700 disabled:opacity-30"
                  disabled={saving || stages.length >= 32} onClick={() => setStages([...stages, [role.key]])}>
                  <Plus size={12} /> {role.label}
                </button>)}
                {availableRoles.length === 0 && <span className="text-xs text-gray-400">เลือกครบทุกบทบาทแล้ว</span>}
              </div>
            </div>
            <button className="btn-primary btn-sm" disabled={saving} onClick={save}>
              <Save size={14} /> {saving ? 'กำลังบันทึก…' : `บันทึก ${label}`}
            </button>
          </>}
        </>
      )}
    </div>
  )
}
