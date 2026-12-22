-- CreateTable
CREATE TABLE "PostBrief" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "mediaId" TEXT NOT NULL,
    "permalink" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'image',
    "caption" TEXT NOT NULL DEFAULT '',
    "postedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "coverage" TEXT,
    "read" JSONB,
    "corrected" JSONB NOT NULL DEFAULT '{}',
    "correctedBy" JSONB,
    "correctedAt" TIMESTAMP(3),
    "captionHash" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "claimedAt" TIMESTAMP(3),
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PostBrief_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModelUse" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "ref" TEXT,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL,
    "outputTokens" INTEGER NOT NULL,
    "estimated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ModelUse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PostBrief_instagramAccountId_mediaId_key" ON "PostBrief"("instagramAccountId", "mediaId");

-- CreateIndex
CREATE INDEX "ModelUse_instagramAccountId_createdAt_idx" ON "ModelUse"("instagramAccountId", "createdAt");

-- AddForeignKey
ALTER TABLE "PostBrief" ADD CONSTRAINT "PostBrief_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModelUse" ADD CONSTRAINT "ModelUse_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

