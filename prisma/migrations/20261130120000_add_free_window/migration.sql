-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "freeUntil" TIMESTAMP(3),
ADD COLUMN     "freeClaimsCap" INTEGER,
ADD COLUMN     "paidDmMessage" TEXT;
