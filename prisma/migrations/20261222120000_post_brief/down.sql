-- DropForeignKey
ALTER TABLE "PostBrief" DROP CONSTRAINT "PostBrief_instagramAccountId_fkey";

-- DropForeignKey
ALTER TABLE "ModelUse" DROP CONSTRAINT "ModelUse_instagramAccountId_fkey";

-- DropTable
DROP TABLE "PostBrief";

-- DropTable
DROP TABLE "ModelUse";

