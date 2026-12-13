-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "escalationReply" TEXT NOT NULL DEFAULT 'partial';

-- CreateTable
CREATE TABLE "MemoryRow" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "personId" TEXT,
    "layer" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "statement" TEXT NOT NULL,
    "question" TEXT,
    "validFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "validTo" TIMESTAMP(3),
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "supersededById" TEXT,
    "closedBy" TEXT,
    "tier" TEXT NOT NULL,
    "confirmation" TEXT NOT NULL DEFAULT 'none',
    "quoteRef" TEXT,
    "principal" JSONB,
    "actorChain" JSONB NOT NULL,
    "producer" JSONB,
    "chainOfRead" JSONB,
    "evidenceRefs" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sourceNature" TEXT NOT NULL DEFAULT 'real_record',
    "sensitivity" TEXT NOT NULL DEFAULT 'ordinary',
    "scope" TEXT NOT NULL DEFAULT 'client',
    "hold" TEXT NOT NULL DEFAULT 'none',
    "holdBy" TEXT,
    "holdAt" TIMESTAMP(3),
    "consent" JSONB NOT NULL DEFAULT '{}',
    "payloadHash" TEXT NOT NULL,

    CONSTRAINT "MemoryRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Escalation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "personId" TEXT,
    "channel" TEXT NOT NULL DEFAULT 'dm',
    "igsid" TEXT NOT NULL,
    "username" TEXT,
    "eventId" TEXT,
    "message" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "ownerQuestion" TEXT,
    "draft" TEXT,
    "sentMeanwhile" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "answer" TEXT,
    "rememberAs" TEXT,
    "memoryRowId" TEXT,
    "actorChain" JSONB NOT NULL,
    "producer" JSONB,
    "context" JSONB NOT NULL DEFAULT '{}',
    "notified" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "answeredAt" TIMESTAMP(3),
    "answeredBy" TEXT,

    CONSTRAINT "Escalation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MemoryRow_workspaceId_personId_validTo_idx" ON "MemoryRow"("workspaceId", "personId", "validTo");

-- CreateIndex
CREATE INDEX "MemoryRow_instagramAccountId_layer_hold_idx" ON "MemoryRow"("instagramAccountId", "layer", "hold");

-- CreateIndex
CREATE INDEX "Escalation_workspaceId_status_idx" ON "Escalation"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Escalation_workspaceId_personId_idx" ON "Escalation"("workspaceId", "personId");

