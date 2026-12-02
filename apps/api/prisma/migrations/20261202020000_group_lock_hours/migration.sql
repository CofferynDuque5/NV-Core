-- Groups that close («solo administradores») at certain hours.
ALTER TABLE "Group" ADD COLUMN "meAdmin" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Group" ADD COLUMN "lastOpenAt" TIMESTAMP(3);
ALTER TABLE "Group" ADD COLUMN "lockWindow" JSONB;

CREATE TABLE "GroupLockEvent" (
    "id" TEXT NOT NULL,
    "workspaceSlug" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "closed" BOOLEAN NOT NULL,
    "source" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GroupLockEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "GroupLockEvent_groupId_at_idx" ON "GroupLockEvent"("groupId", "at");
CREATE INDEX "GroupLockEvent_workspaceSlug_at_idx" ON "GroupLockEvent"("workspaceSlug", "at");

ALTER TABLE "GroupLockEvent" ADD CONSTRAINT "GroupLockEvent_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "Group"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Groups open right now count as seen open.
UPDATE "Group" SET "lastOpenAt" = CURRENT_TIMESTAMP WHERE "onlyAdmins" = false AND "channel" = 'wa';
