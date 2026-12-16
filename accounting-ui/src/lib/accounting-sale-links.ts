export function saleContractorPaymentHref(id?: string) {
  const saleUrl = process.env.NEXT_PUBLIC_SALE_UI_URL?.trim() || (process.env.NODE_ENV === "development" ? "http://localhost:3000" : "");
  if (!saleUrl) return null;
  return `${saleUrl.replace(/\/+$/, "")}/contractor-payments${id ? `/${encodeURIComponent(id)}` : ""}`;
}
