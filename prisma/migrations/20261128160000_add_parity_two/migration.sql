-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "condition" JSONB,
ADD COLUMN     "conditionElseMessage" TEXT,
ADD COLUMN     "httpStepUrl" TEXT,
ADD COLUMN     "httpStepField" TEXT,
ADD COLUMN     "smartPublicReplyEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "postsAfter" TIMESTAMP(3),
ADD COLUMN     "captionMustHaveKeyword" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "DmLog" ADD COLUMN     "publicReplyText" TEXT;

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "assignedToUserId" TEXT;

-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "capiDatasetId" TEXT,
ADD COLUMN     "capiAccessToken" TEXT,
ADD COLUMN     "excludedPostCodes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "smartDmAnswersEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "knowledgeUrl" TEXT;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "botFields" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "hubspotToken" TEXT,
ADD COLUMN     "sheetsServiceAccount" TEXT,
ADD COLUMN     "sheetsSpreadsheetId" TEXT;

-- AlterTable
ALTER TABLE "Broadcast" ADD COLUMN     "scheduledAt" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'sent';
