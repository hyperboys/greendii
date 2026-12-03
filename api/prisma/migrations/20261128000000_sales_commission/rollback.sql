ALTER TABLE "approval_logs" DROP CONSTRAINT IF EXISTS "approval_logs_commission_request_id_fkey";
ALTER TABLE "approval_logs" DROP COLUMN IF EXISTS "commission_request_id";

DROP TRIGGER IF EXISTS "attachments_commission_work_lock" ON "attachments";
DROP FUNCTION IF EXISTS lock_commission_attachment_work_order();

ALTER TABLE "attachments" DROP CONSTRAINT IF EXISTS "attachments_commission_request_id_fkey";
ALTER TABLE "attachments" DROP COLUMN IF EXISTS "commission_request_id";

DROP TABLE IF EXISTS "commission_payments";
DROP TABLE IF EXISTS "commission_request_details";
DROP TABLE IF EXISTS "commission_requests";
DROP TABLE IF EXISTS "commission_approval_config";

ALTER TABLE "work_orders"
  DROP COLUMN IF EXISTS "commission_paid_amount",
  DROP COLUMN IF EXISTS "commission_approved_amount",
  DROP COLUMN IF EXISTS "commission_reserved_amount",
  DROP COLUMN IF EXISTS "commission_entitlement",
  DROP COLUMN IF EXISTS "commission_rate",
  DROP COLUMN IF EXISTS "payment_confirmed_at",
  DROP COLUMN IF EXISTS "payment_confirmed_by",
  DROP COLUMN IF EXISTS "payment_reference",
  DROP COLUMN IF EXISTS "payment_received_amount",
  DROP COLUMN IF EXISTS "payment_received_date",
  DROP COLUMN IF EXISTS "payment_received",
  DROP COLUMN IF EXISTS "commission_eligible";
