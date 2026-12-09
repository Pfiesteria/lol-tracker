-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "ingestAttempts" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "RiotAccount" ADD COLUMN     "lastSyncedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Match_status_idx" ON "Match"("status");

-- Repair rows created before the status column existed: they were defaulted to
-- PENDING even though they hold a full Riot payload. Mark them ingested so
-- they are not downloaded again.
UPDATE "Match"
SET "status" = 'INGESTED', "ingestedAt" = COALESCE("ingestedAt", "updatedAt")
WHERE "status" = 'PENDING' AND "raw" IS NOT NULL AND "gameStartAt" IS NOT NULL;
