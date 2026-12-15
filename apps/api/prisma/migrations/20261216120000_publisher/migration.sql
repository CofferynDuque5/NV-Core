-- CreateTable
CREATE TABLE "PublisherItem" (
    "id" TEXT NOT NULL,
    "workspaceSlug" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "report" TEXT,
    "imageUrl" TEXT,
    "networks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" TEXT NOT NULL DEFAULT 'propuesta',
    "results" JSONB NOT NULL DEFAULT '{}',
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublisherItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublisherKey" (
    "workspaceSlug" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "hint" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "PublisherKey_pkey" PRIMARY KEY ("workspaceSlug")
);

-- CreateIndex
CREATE INDEX "PublisherItem_workspaceSlug_status_createdAt_idx" ON "PublisherItem"("workspaceSlug", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PublisherItem_workspaceSlug_flow_key_key" ON "PublisherItem"("workspaceSlug", "flow", "key");

-- CreateIndex
CREATE UNIQUE INDEX "PublisherKey_hash_key" ON "PublisherKey"("hash");
