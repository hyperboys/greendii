import Link from "next/link";

type SettingsTab = "users" | "roles" | "approvals";

const tabs: { id: SettingsTab; label: string; href: string }[] = [
  { id: "users", label: "ผู้ใช้", href: "/settings/access?tab=users" },
  { id: "roles", label: "บทบาทและสิทธิ์", href: "/settings/access?tab=roles" },
  { id: "approvals", label: "สายอนุมัติ", href: "/settings/approvals" },
];

export function AccountingSettingsTabs({ active }: { active: SettingsTab }) {
  return (
    <nav aria-label="ตั้งค่า Accounting" className="flex flex-wrap gap-2 border-b border-[#dfe5de] pb-3">
      {tabs.map(tab => (
        <Link key={tab.id} href={tab.href} aria-current={active === tab.id ? "page" : undefined}
          className={`rounded-md px-4 py-2 text-sm font-bold ${active === tab.id ? "bg-[#0866ff] text-white" : "text-[#566159] hover:bg-[#f4f6f2]"}`}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
