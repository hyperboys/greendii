ALTER TABLE "commission_requests"
  ADD COLUMN IF NOT EXISTS "sale_id_card_text" TEXT,
  ADD COLUMN IF NOT EXISTS "customer_id_card_text" TEXT,
  ADD COLUMN IF NOT EXISTS "cover_remark" TEXT;
