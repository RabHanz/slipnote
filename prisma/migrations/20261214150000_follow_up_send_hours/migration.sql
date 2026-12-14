-- Send hours: follow-ups only between two hours of the day, in the owner's chosen time zone.
ALTER TABLE "Automation" ADD COLUMN "sendHoursStart" INTEGER;
ALTER TABLE "Automation" ADD COLUMN "sendHoursEnd" INTEGER;
ALTER TABLE "Automation" ADD COLUMN "sendHoursTz" TEXT;
