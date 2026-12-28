-- A new campaign's public results page is shut until the owner turns it on. Existing campaigns keep what they have.
ALTER TABLE "Automation" ALTER COLUMN "reportShareEnabled" SET DEFAULT false;
