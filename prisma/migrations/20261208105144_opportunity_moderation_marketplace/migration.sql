-- CreateEnum
CREATE TYPE "OpportunityCategory" AS ENUM ('Gig', 'WeddingPrivateEvent', 'ConcertFestival', 'WorshipTeam', 'BandPosition', 'Employment', 'StudioSession', 'Teaching', 'Collaboration', 'Other');

-- CreateEnum
CREATE TYPE "MusicOpportunityType" AS ENUM ('Gospel', 'Secular', 'Both');

-- CreateEnum
CREATE TYPE "OpportunityPaymentType" AS ENUM ('Paid', 'Negotiable', 'UnpaidCollaboration', 'NotDisclosed');

-- CreateEnum
CREATE TYPE "OpportunityVisibility" AS ENUM ('Public', 'Private');

-- DropIndex
DROP INDEX "Opportunity_organizationId_idx";

-- DropIndex
DROP INDEX "Opportunity_organizerId_idx";

-- AlterTable
ALTER TABLE "Opportunity" ADD COLUMN     "category" "OpportunityCategory" NOT NULL DEFAULT 'Other',
ADD COLUMN     "musicType" "MusicOpportunityType" NOT NULL DEFAULT 'Both',
ADD COLUMN     "musiciansNeeded" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "paymentType" "OpportunityPaymentType" NOT NULL DEFAULT 'NotDisclosed',
ADD COLUMN     "requiredExperience" "SkillLevel",
ADD COLUMN     "requirements" TEXT,
ADD COLUMN     "visibility" "OpportunityVisibility" NOT NULL DEFAULT 'Public',
ALTER COLUMN "status" SET DEFAULT 'PendingApproval';

UPDATE "Opportunity" AS opportunity
SET "status" = 'PendingApproval'
WHERE opportunity."status" = 'Open'
  AND (
    (
      opportunity."organizationId" IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM "VerificationRecord" AS verification
        WHERE verification."userId" = opportunity."organizerId"
          AND verification."status" = 'Approved'
      )
    )
    OR (
      opportunity."organizationId" IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM "OrganizationVerification" AS verification
        WHERE verification."organizationId" = opportunity."organizationId"
          AND verification."status" = 'Approved'
      )
    )
  );

-- CreateTable
CREATE TABLE "OpportunityInstrument" (
    "opportunityId" UUID NOT NULL,
    "instrumentId" UUID NOT NULL,

    CONSTRAINT "OpportunityInstrument_pkey" PRIMARY KEY ("opportunityId","instrumentId")
);

-- CreateTable
CREATE TABLE "OpportunityGenre" (
    "opportunityId" UUID NOT NULL,
    "genreId" UUID NOT NULL,

    CONSTRAINT "OpportunityGenre_pkey" PRIMARY KEY ("opportunityId","genreId")
);

-- CreateTable
CREATE TABLE "OpportunityProfession" (
    "opportunityId" UUID NOT NULL,
    "professionId" UUID NOT NULL,

    CONSTRAINT "OpportunityProfession_pkey" PRIMARY KEY ("opportunityId","professionId")
);

-- CreateTable
CREATE TABLE "OpportunityModerationHistory" (
    "id" UUID NOT NULL,
    "opportunityId" UUID NOT NULL,
    "moderatorId" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpportunityModerationHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OpportunityInstrument_instrumentId_opportunityId_idx" ON "OpportunityInstrument"("instrumentId", "opportunityId");

-- CreateIndex
CREATE INDEX "OpportunityGenre_genreId_opportunityId_idx" ON "OpportunityGenre"("genreId", "opportunityId");

-- CreateIndex
CREATE INDEX "OpportunityProfession_professionId_opportunityId_idx" ON "OpportunityProfession"("professionId", "opportunityId");

-- CreateIndex
CREATE INDEX "OpportunityModerationHistory_opportunityId_createdAt_idx" ON "OpportunityModerationHistory"("opportunityId", "createdAt");

-- CreateIndex
CREATE INDEX "OpportunityModerationHistory_moderatorId_createdAt_idx" ON "OpportunityModerationHistory"("moderatorId", "createdAt");

-- CreateIndex
CREATE INDEX "Opportunity_organizerId_status_idx" ON "Opportunity"("organizerId", "status");

-- CreateIndex
CREATE INDEX "Opportunity_organizationId_status_idx" ON "Opportunity"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Opportunity_status_createdAt_idx" ON "Opportunity"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Opportunity_category_status_createdAt_idx" ON "Opportunity"("category", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Opportunity_musicType_status_createdAt_idx" ON "Opportunity"("musicType", "status", "createdAt");

-- AddForeignKey
ALTER TABLE "OpportunityInstrument" ADD CONSTRAINT "OpportunityInstrument_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityInstrument" ADD CONSTRAINT "OpportunityInstrument_instrumentId_fkey" FOREIGN KEY ("instrumentId") REFERENCES "Instrument"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityGenre" ADD CONSTRAINT "OpportunityGenre_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityGenre" ADD CONSTRAINT "OpportunityGenre_genreId_fkey" FOREIGN KEY ("genreId") REFERENCES "Genre"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityProfession" ADD CONSTRAINT "OpportunityProfession_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityProfession" ADD CONSTRAINT "OpportunityProfession_professionId_fkey" FOREIGN KEY ("professionId") REFERENCES "Profession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityModerationHistory" ADD CONSTRAINT "OpportunityModerationHistory_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OpportunityModerationHistory" ADD CONSTRAINT "OpportunityModerationHistory_moderatorId_fkey" FOREIGN KEY ("moderatorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
