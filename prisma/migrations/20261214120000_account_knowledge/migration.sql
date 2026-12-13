
-- CreateTable
CREATE TABLE "KnowledgeSource" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT,
    "mediaToken" TEXT,
    "refresh" TEXT NOT NULL DEFAULT 'change',
    "everyHours" INTEGER NOT NULL DEFAULT 24,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "lastError" TEXT,
    "etag" TEXT,
    "lastModified" TEXT,
    "contentHash" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "pages" JSONB NOT NULL DEFAULT '[]',
    "chunkCount" INTEGER NOT NULL DEFAULT 0,
    "checkedAt" TIMESTAMP(3),
    "changedAt" TIMESTAMP(3),
    "addedBy" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeChunk" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "ord" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "url" TEXT,

    CONSTRAINT "KnowledgeChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountSkill" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "files" JSONB NOT NULL DEFAULT '[]',
    "sourceUrl" TEXT,
    "autoAccept" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'live',
    "version" INTEGER NOT NULL DEFAULT 1,
    "contentHash" TEXT NOT NULL,
    "pending" JSONB,
    "etag" TEXT,
    "checkedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "addedBy" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountSkill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccountTool" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'GET',
    "url" TEXT NOT NULL,
    "inputSchema" JSONB NOT NULL DEFAULT '{}',
    "allowedTools" JSONB NOT NULL DEFAULT '[]',
    "effect" TEXT NOT NULL DEFAULT 'read',
    "credential" TEXT,
    "credentialHeader" TEXT NOT NULL DEFAULT 'Authorization',
    "credentialPrefix" TEXT NOT NULL DEFAULT 'Bearer ',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "addedBy" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountTool_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KnowledgeSource_instagramAccountId_enabled_idx" ON "KnowledgeSource"("instagramAccountId", "enabled");

-- CreateIndex
CREATE INDEX "KnowledgeSource_status_checkedAt_idx" ON "KnowledgeSource"("status", "checkedAt");

-- CreateIndex
CREATE INDEX "KnowledgeChunk_instagramAccountId_idx" ON "KnowledgeChunk"("instagramAccountId");

-- CreateIndex
CREATE INDEX "KnowledgeChunk_sourceId_version_idx" ON "KnowledgeChunk"("sourceId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "AccountSkill_instagramAccountId_name_key" ON "AccountSkill"("instagramAccountId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "AccountTool_instagramAccountId_name_key" ON "AccountTool"("instagramAccountId", "name");

-- AddForeignKey
ALTER TABLE "KnowledgeSource" ADD CONSTRAINT "KnowledgeSource_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeChunk" ADD CONSTRAINT "KnowledgeChunk_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "KnowledgeSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountSkill" ADD CONSTRAINT "AccountSkill_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountTool" ADD CONSTRAINT "AccountTool_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The single knowledge link becomes each account's first source, and every
-- account gets its own posts as a source (refreshed hourly by the cron).
INSERT INTO "KnowledgeSource" ("id", "workspaceId", "instagramAccountId", "kind", "title", "url", "refresh", "addedBy")
SELECT 'ks' || substr(md5(random()::text || "id"), 1, 23), "workspaceId", "id", 'url', 'Docs', "knowledgeUrl", 'change',
       '[{"kind": "system", "ref": "migration:20261214120000_account_knowledge", "verified": "none"}]'::jsonb
FROM "InstagramAccount" WHERE "knowledgeUrl" IS NOT NULL AND "knowledgeUrl" <> '';

INSERT INTO "KnowledgeSource" ("id", "workspaceId", "instagramAccountId", "kind", "title", "refresh", "everyHours", "addedBy")
SELECT 'ks' || substr(md5(random()::text || "id" || 'posts'), 1, 23), "workspaceId", "id", 'posts', 'Your recent posts', 'schedule', 1,
       '[{"kind": "system", "ref": "migration:20261214120000_account_knowledge", "verified": "none"}]'::jsonb
FROM "InstagramAccount";

-- AlterTable
ALTER TABLE "InstagramAccount" DROP COLUMN "knowledgeUrl";
