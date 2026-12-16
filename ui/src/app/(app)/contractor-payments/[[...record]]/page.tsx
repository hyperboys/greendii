import { notFound } from "next/navigation";
import { ContractorPayments } from "@/components/contractor-payments";

export default function Page({ params }: { params: { record?: string[] } }) {
  const record = params.record ?? [];
  const [id, action] = record;
  if (!record.length) return <ContractorPayments />;
  if (record.length === 1 && id === "new") return <ContractorPayments mode="new" />;
  if (id && id !== "new" && record.length === 1) return <ContractorPayments mode="view" recordId={id} />;
  if (id && id !== "new" && record.length === 2 && action === "edit") return <ContractorPayments mode="edit" recordId={id} />;
  notFound();
}
