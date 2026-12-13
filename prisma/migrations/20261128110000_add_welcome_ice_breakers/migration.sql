-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "iceBreakers" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "leadEmailColor" TEXT,
ADD COLUMN     "leadEmailFromName" TEXT,
ADD COLUMN     "leadEmailLogoUrl" TEXT,
ADD COLUMN     "welcomeMessage" TEXT,
ADD COLUMN     "welcomeMessageEnabled" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "lastInboundAt" TIMESTAMP(3);
