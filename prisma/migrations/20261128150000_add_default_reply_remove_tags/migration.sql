-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "removeTags" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "lastDefaultReplyAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "defaultReplyMessage" TEXT;
