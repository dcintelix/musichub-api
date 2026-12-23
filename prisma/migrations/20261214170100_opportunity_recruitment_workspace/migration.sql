CREATE TYPE "ApplicationEventType" AS ENUM ('Audition', 'Interview');
CREATE TYPE "ApplicationEventStatus" AS ENUM ('Invited', 'Accepted', 'Declined', 'RescheduleRequested', 'Completed', 'Cancelled');
CREATE TYPE "ApplicationOfferStatus" AS ENUM ('Pending', 'Accepted', 'Declined', 'Withdrawn', 'Expired', 'BookingCreated');

CREATE TABLE "OpportunityApplicationActivity" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "actorId" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "fromStatus" "OpportunityApplicationStatus",
  "toStatus" "OpportunityApplicationStatus",
  "message" TEXT,
  "visibleToApplicant" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OpportunityApplicationActivity_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "OpportunityApplicationNote" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "authorId" UUID NOT NULL,
  "content" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OpportunityApplicationNote_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "OpportunityApplicationEvent" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "type" "ApplicationEventType" NOT NULL,
  "status" "ApplicationEventStatus" NOT NULL DEFAULT 'Invited',
  "title" TEXT NOT NULL,
  "message" TEXT,
  "scheduledAt" TIMESTAMP(3) NOT NULL,
  "endsAt" TIMESTAMP(3),
  "location" TEXT,
  "meetingUrl" TEXT,
  "response" TEXT,
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OpportunityApplicationEvent_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "OpportunityInformationRequest" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "requestedById" UUID NOT NULL,
  "question" TEXT NOT NULL,
  "answer" TEXT,
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "previousStatus" "OpportunityApplicationStatus",
  "dueAt" TIMESTAMP(3),
  "answeredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OpportunityInformationRequest_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "OpportunityApplicationOffer" (
  "id" UUID NOT NULL,
  "applicationId" UUID NOT NULL,
  "createdById" UUID NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "title" TEXT NOT NULL,
  "message" TEXT,
  "amount" DECIMAL(12,2),
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "terms" TEXT,
  "eventDate" TIMESTAMP(3),
  "expiresAt" TIMESTAMP(3),
  "status" "ApplicationOfferStatus" NOT NULL DEFAULT 'Pending',
  "response" TEXT,
  "respondedAt" TIMESTAMP(3),
  "bookingId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OpportunityApplicationOffer_pkey" PRIMARY KEY ("id")
);

INSERT INTO "OpportunityApplicationActivity"
  ("id", "applicationId", "actorId", "kind", "toStatus", "message", "createdAt")
SELECT gen_random_uuid(), "id", "applicantId", 'ApplicationCreated', "status",
       'Application submitted.', "appliedAt"
FROM "OpportunityApplication";

CREATE UNIQUE INDEX "OpportunityApplicationOffer_applicationId_version_key" ON "OpportunityApplicationOffer"("applicationId", "version");
CREATE UNIQUE INDEX "OpportunityApplicationOffer_bookingId_key" ON "OpportunityApplicationOffer"("bookingId");
CREATE INDEX "OpportunityApplicationOffer_applicationId_status_createdAt_idx" ON "OpportunityApplicationOffer"("applicationId", "status", "createdAt");
CREATE INDEX "OpportunityApplicationOffer_status_expiresAt_idx" ON "OpportunityApplicationOffer"("status", "expiresAt");
CREATE INDEX "OpportunityApplicationActivity_applicationId_createdAt_idx" ON "OpportunityApplicationActivity"("applicationId", "createdAt");
CREATE INDEX "OpportunityApplicationActivity_actorId_createdAt_idx" ON "OpportunityApplicationActivity"("actorId", "createdAt");
CREATE INDEX "OpportunityApplicationNote_applicationId_createdAt_idx" ON "OpportunityApplicationNote"("applicationId", "createdAt");
CREATE INDEX "OpportunityApplicationEvent_applicationId_scheduledAt_idx" ON "OpportunityApplicationEvent"("applicationId", "scheduledAt");
CREATE INDEX "OpportunityApplicationEvent_status_scheduledAt_idx" ON "OpportunityApplicationEvent"("status", "scheduledAt");
CREATE INDEX "OpportunityInformationRequest_applicationId_status_createdAt_idx" ON "OpportunityInformationRequest"("applicationId", "status", "createdAt");
CREATE INDEX "OpportunityApplication_opportunityId_status_appliedAt_idx" ON "OpportunityApplication"("opportunityId", "status", "appliedAt");

ALTER TABLE "OpportunityApplicationActivity"
  ADD CONSTRAINT "OpportunityApplicationActivity_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "OpportunityApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OpportunityApplicationActivity_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OpportunityApplicationNote"
  ADD CONSTRAINT "OpportunityApplicationNote_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "OpportunityApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OpportunityApplicationNote_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OpportunityApplicationEvent"
  ADD CONSTRAINT "OpportunityApplicationEvent_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "OpportunityApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OpportunityApplicationEvent_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OpportunityInformationRequest"
  ADD CONSTRAINT "OpportunityInformationRequest_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "OpportunityApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OpportunityInformationRequest_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OpportunityApplicationOffer"
  ADD CONSTRAINT "OpportunityApplicationOffer_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "OpportunityApplication"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "OpportunityApplicationOffer_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "OpportunityApplicationOffer_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;
