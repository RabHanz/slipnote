-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "liveCommentsEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "refKey" TEXT,
ADD COLUMN     "adTriggerEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "adIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "addTags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "dmMessageVariants" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "dmCards" JSONB NOT NULL DEFAULT '[]';

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "fields" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "persistentMenu" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "outgoingWebhookUrl" TEXT;

-- AlterTable
ALTER TABLE "DmLog" ADD COLUMN     "variant" INTEGER;

-- CreateTable
CREATE TABLE "Broadcast" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "tag" TEXT,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Broadcast_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Broadcast_workspaceId_idx" ON "Broadcast"("workspaceId");

-- AddForeignKey
ALTER TABLE "Broadcast" ADD CONSTRAINT "Broadcast_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
