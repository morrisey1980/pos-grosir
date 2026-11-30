-- P0 security: additive migration (no DROP / ALTER on existing tables).
-- `results` uses Prisma's SQLite declaration for a Json field. SQLite stores the
-- serialized JSON as text at runtime; Prisma Client handles parse/stringify.
-- Keeping JSONB (instead of TEXT) prevents a future schema-drift table rewrite.

-- CreateTable
CREATE TABLE "SyncBatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "batchId" TEXT NOT NULL,
    "actorId" TEXT,
    "deviceId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PROCESSING',
    "results" JSONB,
    "replayCount" INTEGER NOT NULL DEFAULT 0,
    "serverReceivedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "LoginThrottle" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "key" TEXT NOT NULL,
    "failures" INTEGER NOT NULL DEFAULT 0,
    "firstFailedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex (idempotency: the unique constraint is the atomicity guard)
CREATE UNIQUE INDEX "SyncBatch_batchId_key" ON "SyncBatch"("batchId");

-- CreateIndex (actor's recent batches, e.g. sync history / replay audit)
CREATE INDEX "SyncBatch_actorId_createdAt_idx" ON "SyncBatch"("actorId", "createdAt");

-- CreateIndex (one throttle row per normalized ip:username)
CREATE UNIQUE INDEX "LoginThrottle_key_key" ON "LoginThrottle"("key");

-- ---------------------------------------------------------------------------
-- Manual rollback (Prisma migrations are forward-only; run via `prisma db execute`
-- or sqlite3 if this change ever needs to be reverted). Only the two NEW tables
-- are removed — no existing table or data is touched.
--
-- DROP TABLE "LoginThrottle";
-- DROP TABLE "SyncBatch";
-- ---------------------------------------------------------------------------
