-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "knowledgeUrl" TEXT;

UPDATE "InstagramAccount" a SET "knowledgeUrl" = (
  SELECT s."url" FROM "KnowledgeSource" s
  WHERE s."instagramAccountId" = a."id" AND s."kind" = 'url' AND s."url" IS NOT NULL
  ORDER BY s."createdAt" ASC LIMIT 1
);

-- DropForeignKey
ALTER TABLE "KnowledgeSource" DROP CONSTRAINT "KnowledgeSource_instagramAccountId_fkey";

-- DropForeignKey
ALTER TABLE "KnowledgeChunk" DROP CONSTRAINT "KnowledgeChunk_sourceId_fkey";

-- DropForeignKey
ALTER TABLE "AccountSkill" DROP CONSTRAINT "AccountSkill_instagramAccountId_fkey";

-- DropForeignKey
ALTER TABLE "AccountTool" DROP CONSTRAINT "AccountTool_instagramAccountId_fkey";


-- DropTable
DROP TABLE "KnowledgeSource";

-- DropTable
DROP TABLE "KnowledgeChunk";

-- DropTable
DROP TABLE "AccountSkill";

-- DropTable
DROP TABLE "AccountTool";

