-- Idempotency key for campaigns armed through /api/service/capture-flows.
--
-- Nullable and additive: every campaign created through the dashboard keeps a
-- NULL here, and PostgreSQL treats NULLs in a unique index as distinct, so the
-- index below constrains only the rows this fork's service route writes.
--
-- Rollback (this project runs `prisma migrate deploy`, which has no down step):
--   DROP INDEX "Automation_workspaceId_serviceIdempotencyKey_key";
--   ALTER TABLE "Automation" DROP COLUMN "serviceIdempotencyKey";

-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "serviceIdempotencyKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Automation_workspaceId_serviceIdempotencyKey_key" ON "Automation"("workspaceId", "serviceIdempotencyKey");
