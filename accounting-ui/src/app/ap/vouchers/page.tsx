import { redirect } from "next/navigation";
import { PurchaseOrders } from "@/components/purchase-orders";
import { PaymentVouchers } from "@/components/payment-vouchers";
import { ChequePayments } from "@/components/cheque-payments";
import { GoodsReceipts } from "@/components/goods-receipts";
import { SupplierBills } from "@/components/supplier-bills";
import type { AccountingSearchParams } from "@/lib/accounting-navigation";
import { saleContractorPaymentHref } from "@/lib/accounting-sale-links";

export default function AccountsPayablePage({ searchParams }: { searchParams: AccountingSearchParams }) {
  if (searchParams.tab === "ps") {
    const url = saleContractorPaymentHref();
    if (url) redirect(url);
    return <p>ใบเบิกจ่ายผู้รับเหมา (PS) ย้ายไปอยู่ในโปรแกรม Sale แล้ว</p>;
  }
  if (searchParams.tab === "pv") return <PaymentVouchers />;
  if (searchParams.tab === "cq") return <ChequePayments />;
  if (searchParams.tab === "gr") return <GoodsReceipts />;
  if (searchParams.tab === "bills") return <SupplierBills />;
  return <PurchaseOrders searchParams={searchParams} />;
}
