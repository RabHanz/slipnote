-- Rollback of 20261130120000_add_free_window. Run by hand, then
-- DELETE FROM "_prisma_migrations" WHERE migration_name = '20261130120000_add_free_window';
ALTER TABLE "Automation" DROP COLUMN "freeUntil",
DROP COLUMN "freeClaimsCap",
DROP COLUMN "paidDmMessage";
