-- Follow to DM, official part: thank people you already talk to when they start following.
ALTER TABLE "InstagramAccount" ADD COLUMN "followThanksEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InstagramAccount" ADD COLUMN "followThanksMessage" TEXT;
-- Unofficial new-follower feed: OFF by default, per account.
ALTER TABLE "InstagramAccount" ADD COLUMN "unofficialFollowerFeedEnabled" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Contact" ADD COLUMN "followsBusiness" BOOLEAN;
ALTER TABLE "Contact" ADD COLUMN "followCheckedAt" TIMESTAMP(3);
ALTER TABLE "Contact" ADD COLUMN "followThankedAt" TIMESTAMP(3);
CREATE INDEX "Contact_instagramAccountId_lastInboundAt_idx" ON "Contact"("instagramAccountId", "lastInboundAt");

CREATE TABLE "NewFollower" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "detectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "handledAt" TIMESTAMP(3),
    CONSTRAINT "NewFollower_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NewFollower_instagramAccountId_username_key" ON "NewFollower"("instagramAccountId", "username");
CREATE INDEX "NewFollower_instagramAccountId_status_idx" ON "NewFollower"("instagramAccountId", "status");
ALTER TABLE "NewFollower" ADD CONSTRAINT "NewFollower_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
