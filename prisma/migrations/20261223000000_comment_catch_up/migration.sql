-- The comment sweep now also answers for the "every comment" campaign. Existing campaigns start from the moment of
-- this migration, so an account's backlog is only answered when its owner turns the catch-up on (rewindPending).
ALTER TABLE "Automation" ADD COLUMN "sweepFrom" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
