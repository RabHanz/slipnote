-- CreateEnum
CREATE TYPE "SmartReplyStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'SENT', 'IGNORED', 'FAILED');

-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "brandVoice" TEXT,
ADD COLUMN     "smartDailyLimit" INTEGER NOT NULL DEFAULT 200,
ADD COLUMN     "smartProvider" TEXT NOT NULL DEFAULT 'gemini';

-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "smartApprovalFirstN" INTEGER NOT NULL DEFAULT 10,
ADD COLUMN     "smartRepliesEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "smartResourceDescription" TEXT;

-- CreateTable
CREATE TABLE "SmartReply" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "commenterId" TEXT NOT NULL,
    "commenterName" TEXT,
    "commentText" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "provider" TEXT,
    "publicReply" TEXT,
    "dmOpener" TEXT,
    "sendResource" BOOLEAN NOT NULL,
    "status" "SmartReplyStatus" NOT NULL,
    "note" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SmartReply_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SmartReply_instagramAccountId_createdAt_idx" ON "SmartReply"("instagramAccountId", "createdAt");

-- CreateIndex
CREATE INDEX "SmartReply_workspaceId_status_idx" ON "SmartReply"("workspaceId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SmartReply_automationId_commentId_key" ON "SmartReply"("automationId", "commentId");

-- AddForeignKey
ALTER TABLE "SmartReply" ADD CONSTRAINT "SmartReply_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SmartReply" ADD CONSTRAINT "SmartReply_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
