BEGIN;

ALTER TABLE "commission_requests"
  ADD COLUMN IF NOT EXISTS "approval_flow_snapshot" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS "approval_roles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

CREATE TABLE IF NOT EXISTS "commission_approval_config" (
  "id" TEXT NOT NULL,
  "stages" JSONB NOT NULL,
  CONSTRAINT "commission_approval_config_pkey" PRIMARY KEY ("id")
);

INSERT INTO "commission_approval_config" ("id", "stages")
VALUES ('main', '[["sale_mgr","admin_mgr"],["director"]]'::jsonb)
ON CONFLICT ("id") DO NOTHING;

-- Existing submitted requests used the fixed Marketing -> Director flow.
-- Preserve that flow rather than adopting a subsequently edited configuration.
UPDATE "commission_requests"
SET "approval_flow_snapshot" = '[["sale_mgr","admin_mgr"],["director"]]'::jsonb,
    "approval_roles" = ARRAY['sale_mgr', 'admin_mgr', 'director']::TEXT[],
    "row_version" = "row_version" + 1
WHERE "status" <> 'DRAFT'
  AND "approval_flow_snapshot" = '[]'::jsonb;

COMMIT;
