-- The event spine: additive only. No existing table or row is changed.

-- CreateTable
CREATE TABLE "Person" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "mergedIntoId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Person_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonIdentity" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JourneyEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor" TEXT NOT NULL,
    "origin" TEXT NOT NULL,
    "instagramAccountId" TEXT,
    "personId" TEXT,
    "parentId" TEXT,
    "rootId" TEXT,
    "automationId" TEXT,
    "keyword" TEXT,
    "mediaId" TEXT,
    "mediaKind" TEXT,
    "mediaPermalink" TEXT,
    "partner" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmContent" TEXT,
    "utmTerm" TEXT,
    "slip" TEXT,
    "valueCents" INTEGER,
    "currency" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "JourneyEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Person_workspaceId_idx" ON "Person"("workspaceId");
CREATE UNIQUE INDEX "PersonIdentity_workspaceId_kind_value_key" ON "PersonIdentity"("workspaceId", "kind", "value");
CREATE INDEX "PersonIdentity_personId_idx" ON "PersonIdentity"("personId");
CREATE UNIQUE INDEX "JourneyEvent_workspaceId_key_key" ON "JourneyEvent"("workspaceId", "key");
CREATE INDEX "JourneyEvent_workspaceId_type_occurredAt_idx" ON "JourneyEvent"("workspaceId", "type", "occurredAt");
CREATE INDEX "JourneyEvent_workspaceId_personId_occurredAt_idx" ON "JourneyEvent"("workspaceId", "personId", "occurredAt");
CREATE INDEX "JourneyEvent_workspaceId_automationId_occurredAt_idx" ON "JourneyEvent"("workspaceId", "automationId", "occurredAt");
CREATE INDEX "JourneyEvent_workspaceId_mediaId_idx" ON "JourneyEvent"("workspaceId", "mediaId");
CREATE INDEX "JourneyEvent_workspaceId_slip_idx" ON "JourneyEvent"("workspaceId", "slip");
CREATE INDEX "JourneyEvent_rootId_idx" ON "JourneyEvent"("rootId");

-- AddForeignKey
ALTER TABLE "Person" ADD CONSTRAINT "Person_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PersonIdentity" ADD CONSTRAINT "PersonIdentity_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Person"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "JourneyEvent" ADD CONSTRAINT "JourneyEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
