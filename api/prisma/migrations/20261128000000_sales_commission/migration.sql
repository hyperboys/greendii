ALTER TYPE "ApprovalAction" ADD VALUE IF NOT EXISTS 'return';
ALTER TYPE "ApprovalAction" ADD VALUE IF NOT EXISTS 'cancel';

ALTER TABLE "work_orders"
  ADD COLUMN "commission_eligible" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "payment_received" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "payment_received_date" TIMESTAMPTZ(3),
  ADD COLUMN "payment_received_amount" DECIMAL(18,2),
  ADD COLUMN "payment_reference" TEXT,
  ADD COLUMN "payment_confirmed_by" TEXT,
  ADD COLUMN "payment_confirmed_at" TIMESTAMPTZ(3),
  ADD COLUMN "commission_rate" DECIMAL(9,6) NOT NULL DEFAULT 0.33,
  ADD COLUMN "commission_entitlement" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "commission_reserved_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "commission_approved_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD COLUMN "commission_paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0;

ALTER TABLE "work_orders"
  ADD CONSTRAINT "work_orders_payment_confirmed_by_fkey"
  FOREIGN KEY ("payment_confirmed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "commission_requests" (
  "id" TEXT NOT NULL,
  "request_no" TEXT NOT NULL,
  "request_date" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "sale_user_id" TEXT NOT NULL,
  "total_work" INTEGER NOT NULL DEFAULT 0,
  "total_commission_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "current_approval_step" INTEGER NOT NULL DEFAULT 0,
  "approval_flow_snapshot" JSONB NOT NULL DEFAULT '[]',
  "approval_roles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "submitted_by" TEXT,
  "submitted_at" TIMESTAMPTZ(3),
  "approved_at" TIMESTAMPTZ(3),
  "paid_at" TIMESTAMPTZ(3),
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "commission_requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commission_requests_request_no_key" UNIQUE ("request_no"),
  CONSTRAINT "commission_requests_sale_user_id_fkey" FOREIGN KEY ("sale_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commission_requests_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "commission_requests_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE TABLE "commission_approval_config" (
  "id" TEXT NOT NULL,
  "stages" JSONB NOT NULL,
  CONSTRAINT "commission_approval_config_pkey" PRIMARY KEY ("id")
);
INSERT INTO "commission_approval_config" ("id", "stages")
VALUES ('main', '[["sale_mgr","admin_mgr"],["director"]]'::jsonb);

CREATE INDEX "commission_requests_sale_user_id_status_idx" ON "commission_requests"("sale_user_id", "status");
CREATE INDEX "commission_requests_status_current_approval_step_idx" ON "commission_requests"("status", "current_approval_step");

CREATE TABLE "commission_request_details" (
  "id" TEXT NOT NULL,
  "commission_request_id" TEXT NOT NULL,
  "work_id" TEXT NOT NULL,
  "work_no" TEXT NOT NULL,
  "customer_name_snapshot" TEXT NOT NULL,
  "project_name_snapshot" TEXT NOT NULL,
  "po_amount_snapshot" DECIMAL(18,2) NOT NULL,
  "min_amount_snapshot" DECIMAL(18,2) NOT NULL,
  "commission_base_snapshot" DECIMAL(18,2) NOT NULL,
  "commission_rate_snapshot" DECIMAL(9,6) NOT NULL,
  "commission_amount" DECIMAL(18,2) NOT NULL,
  "paid_amount" DECIMAL(18,2) NOT NULL DEFAULT 0,
  "line_status" TEXT NOT NULL DEFAULT 'RESERVED',
  "customer_id" TEXT,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,

  CONSTRAINT "commission_request_details_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commission_request_details_request_work_key" UNIQUE ("commission_request_id", "work_id"),
  CONSTRAINT "commission_request_details_request_fkey" FOREIGN KEY ("commission_request_id") REFERENCES "commission_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "commission_request_details_work_fkey" FOREIGN KEY ("work_id") REFERENCES "work_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "commission_request_details_commission_request_id_idx" ON "commission_request_details"("commission_request_id");
CREATE INDEX "commission_request_details_work_id_idx" ON "commission_request_details"("work_id");
CREATE UNIQUE INDEX "commission_request_details_active_work_key"
  ON "commission_request_details"("work_id")
  WHERE "line_status" IN ('RESERVED', 'APPROVED', 'PAID');

-- Serialize PO/MIN attachment changes with commission snapshot and reservation.
CREATE FUNCTION lock_commission_attachment_work_order() RETURNS trigger AS $$
DECLARE
  work_id TEXT;
BEGIN
  FOR work_id IN
    SELECT DISTINCT id FROM (
      SELECT CASE WHEN TG_OP <> 'INSERT' AND OLD.category IN ('po', 'mom') THEN OLD."workOrderId" END AS id
      UNION ALL
      SELECT CASE WHEN TG_OP <> 'DELETE' AND NEW.category IN ('po', 'mom') THEN NEW."workOrderId" END AS id
    ) ids WHERE id IS NOT NULL ORDER BY id
  LOOP
    PERFORM 1 FROM "work_orders" WHERE id = work_id FOR UPDATE;
  END LOOP;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "attachments_commission_work_lock"
  BEFORE INSERT OR UPDATE OR DELETE ON "attachments"
  FOR EACH ROW EXECUTE FUNCTION lock_commission_attachment_work_order();

CREATE TABLE "commission_payments" (
  "id" TEXT NOT NULL,
  "commission_request_id" TEXT NOT NULL,
  "payment_date" TIMESTAMPTZ(3) NOT NULL,
  "payment_amount" DECIMAL(18,2) NOT NULL,
  "payment_reference" TEXT NOT NULL,
  "payment_method" TEXT NOT NULL,
  "paid_by" TEXT NOT NULL,
  "paid_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "commission_payments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "commission_payments_request_fkey" FOREIGN KEY ("commission_request_id") REFERENCES "commission_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "commission_payments_paid_by_fkey" FOREIGN KEY ("paid_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "commission_payments_commission_request_id_paid_at_idx" ON "commission_payments"("commission_request_id", "paid_at");

ALTER TABLE "attachments"
  ADD COLUMN "commission_request_id" TEXT,
  ADD CONSTRAINT "attachments_commission_request_id_fkey"
  FOREIGN KEY ("commission_request_id") REFERENCES "commission_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "approval_logs"
  ADD COLUMN "commission_request_id" TEXT,
  ADD CONSTRAINT "approval_logs_commission_request_id_fkey"
  FOREIGN KEY ("commission_request_id") REFERENCES "commission_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;
