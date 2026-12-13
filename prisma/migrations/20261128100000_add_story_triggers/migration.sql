-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "storyMentionTriggerEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "storyReplyTriggerEnabled" BOOLEAN NOT NULL DEFAULT false;
