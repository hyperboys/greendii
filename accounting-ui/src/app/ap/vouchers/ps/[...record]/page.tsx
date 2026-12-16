import { notFound, redirect } from "next/navigation";
import { saleContractorPaymentHref } from "@/lib/accounting-sale-links";

export default function Page({ params }: { params: { record: string[] } }) {
  const [id, action, extra] = params.record;
  if (!id || extra || (action && (action !== "edit" || id === "new"))) notFound();
  const url = saleContractorPaymentHref(id);
  redirect(url ? `${url}${action ? "/edit" : ""}` : "/ap/vouchers?tab=ps");
}
