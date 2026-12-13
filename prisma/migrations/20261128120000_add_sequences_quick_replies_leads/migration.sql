-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "followUpSteps" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "followUpStopOnReply" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "leadCaptureEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "leadCapturePrompt" TEXT,
ADD COLUMN     "leadCaptureType" TEXT NOT NULL DEFAULT 'email',
ADD COLUMN     "quickReplies" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "quickReplyQuestion" TEXT;

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "awaitingLeadAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "awaitingLeadAutomationId" TEXT,
ADD COLUMN     "awaitingLeadSince" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "automationId" TEXT,
    "igsid" TEXT NOT NULL,
    "username" TEXT,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "emailSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Lead_workspaceId_createdAt_idx" ON "Lead"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_instagramAccountId_igsid_kind_value_key" ON "Lead"("instagramAccountId", "igsid", "kind", "value");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
