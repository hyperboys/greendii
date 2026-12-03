ALTER TABLE "commission_request_details"
  ADD COLUMN IF NOT EXISTS "customer_commission_amount" DECIMAL(18,2) NOT NULL DEFAULT 0;

ALTER TABLE "attachments"
  ADD COLUMN IF NOT EXISTS "commission_request_detail_id" TEXT
  REFERENCES "commission_request_details"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX IF NOT EXISTS "attachments_commission_request_detail_id_idx"
  ON "attachments"("commission_request_detail_id");
