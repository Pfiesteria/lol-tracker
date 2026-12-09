-- Data model v2: MatchParticipant holds every player of every match, keyed
-- by (matchId, participantId) and linked to tracked accounts by puuid, with
-- detail columns derived from Match.raw.
--
-- The old rows (tracked players only) are removed rather than converted:
-- every match now has parseVersion 0, so the API's reparse job rebuilds all
-- participant rows from the stored Riot payloads when it starts.
DELETE FROM "MatchParticipant";

-- DropForeignKey
ALTER TABLE "MatchParticipant" DROP CONSTRAINT "MatchParticipant_riotAccId_fkey";

-- DropIndex
DROP INDEX "MatchParticipant_matchId_championId_idx";

-- DropIndex
DROP INDEX "MatchParticipant_matchId_riotAccId_key";

-- DropIndex
DROP INDEX "MatchParticipant_riotAccId_idx";

-- AlterTable
ALTER TABLE "Match" ADD COLUMN     "gameMode" TEXT,
ADD COLUMN     "mapId" INTEGER,
ADD COLUMN     "parseVersion" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "platformId" TEXT;

-- AlterTable
ALTER TABLE "MatchParticipant" DROP CONSTRAINT "MatchParticipant_pkey",
DROP COLUMN "id",
DROP COLUMN "lane",
DROP COLUMN "riotAccId",
DROP COLUMN "role",
ADD COLUMN     "champLevel" INTEGER,
ADD COLUMN     "championName" TEXT,
ADD COLUMN     "cs" INTEGER,
ADD COLUMN     "damageTaken" INTEGER,
ADD COLUMN     "damageToChampions" INTEGER,
ADD COLUMN     "gameStartAt" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "goldEarned" INTEGER,
ADD COLUMN     "items" INTEGER[],
ADD COLUMN     "keystone" INTEGER,
ADD COLUMN     "participantId" INTEGER NOT NULL,
ADD COLUMN     "placement" INTEGER,
ADD COLUMN     "position" TEXT,
ADD COLUMN     "primaryStyle" INTEGER,
ADD COLUMN     "puuid" TEXT NOT NULL,
ADD COLUMN     "queueId" INTEGER NOT NULL,
ADD COLUMN     "remake" BOOLEAN NOT NULL,
ADD COLUMN     "riotIdGameName" TEXT,
ADD COLUMN     "riotIdTagline" TEXT,
ADD COLUMN     "secondaryStyle" INTEGER,
ADD COLUMN     "subteamId" INTEGER,
ADD COLUMN     "summonerSpells" INTEGER[],
ADD COLUMN     "visionScore" INTEGER,
ADD CONSTRAINT "MatchParticipant_pkey" PRIMARY KEY ("matchId", "participantId");

-- AlterTable
ALTER TABLE "RiotAccount" ADD COLUMN     "platform" TEXT;

-- CreateIndex
CREATE INDEX "MatchParticipant_puuid_gameStartAt_idx" ON "MatchParticipant"("puuid", "gameStartAt" DESC);

