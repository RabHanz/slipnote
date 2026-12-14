-- Rewind: answer matching comments already on the post, up to Meta's 7-day private-reply limit.
ALTER TABLE "Automation" ADD COLUMN "rewindPending" BOOLEAN NOT NULL DEFAULT false;
