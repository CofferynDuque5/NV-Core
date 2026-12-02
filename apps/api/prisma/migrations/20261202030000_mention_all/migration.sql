-- «@todos» (visible mention of every member), off by default.
ALTER TABLE "Group" ADD COLUMN "mentionAll" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Group" ADD COLUMN "mentionAllAt" TIMESTAMP(3);
ALTER TABLE "Campaign" ADD COLUMN "mentionAll" BOOLEAN NOT NULL DEFAULT false;
