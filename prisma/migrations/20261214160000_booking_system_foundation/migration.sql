ALTER TYPE "BookingStatus" ADD VALUE 'Negotiating';
ALTER TYPE "BookingStatus" ADD VALUE 'AwaitingConfirmation';
ALTER TYPE "BookingStatus" ADD VALUE 'Confirmed';
ALTER TYPE "BookingStatus" ADD VALUE 'InProgress';
ALTER TYPE "BookingStatus" ADD VALUE 'CompletionPending';
ALTER TYPE "BookingStatus" ADD VALUE 'Expired';
ALTER TYPE "BookingStatus" ADD VALUE 'Disputed';

CREATE TYPE "BookingDirection" AS ENUM ('DirectRequest', 'OrganizationToMusician', 'MusicianToOrganization', 'OpportunityOffer');
CREATE TYPE "BookingTermsStatus" AS ENUM ('Pending', 'Accepted', 'Declined');
CREATE TYPE "BookingPaymentStatus" AS ENUM ('NotPaid', 'DepositPending', 'DepositPaid', 'PartiallyPaid', 'FullyPaid', 'Refunded', 'PaymentDisputed');

ALTER TABLE "BookingRequest"
  ADD COLUMN "reference" TEXT,
  ADD COLUMN "organizationId" UUID,
  ADD COLUMN "opportunityId" UUID,
  ADD COLUMN "applicationId" UUID,
  ADD COLUMN "offerInitiatorId" UUID,
  ADD COLUMN "direction" "BookingDirection" NOT NULL DEFAULT 'DirectRequest',
  ADD COLUMN "title" TEXT,
  ADD COLUMN "startTime" TIMESTAMP(3),
  ADD COLUMN "endTime" TIMESTAMP(3),
  ADD COLUMN "venueName" TEXT,
  ADD COLUMN "venueAddress" TEXT,
  ADD COLUMN "district" TEXT,
  ADD COLUMN "durationMinutes" INTEGER,
  ADD COLUMN "depositAmount" DECIMAL(12,2),
  ADD COLUMN "paymentDueDate" TIMESTAMP(3),
  ADD COLUMN "transport" TEXT,
  ADD COLUMN "accommodation" TEXT,
  ADD COLUMN "technicalRequirements" TEXT,
  ADD COLUMN "dressCode" TEXT,
  ADD COLUMN "additionalRequirements" TEXT,
  ADD COLUMN "responseDeadline" TIMESTAMP(3),
  ADD COLUMN "paymentStatus" "BookingPaymentStatus" NOT NULL DEFAULT 'NotPaid',
  ADD COLUMN "confirmedAt" TIMESTAMP(3),
  ADD COLUMN "agreedTermsVersion" INTEGER;

UPDATE "BookingRequest"
SET "reference" = 'RMH-' || EXTRACT(YEAR FROM "eventDate")::TEXT || '-' || UPPER(SUBSTRING(REPLACE("id"::TEXT, '-', '') FROM 1 FOR 8));

CREATE UNIQUE INDEX "BookingRequest_reference_key" ON "BookingRequest"("reference");
CREATE UNIQUE INDEX "BookingRequest_applicationId_key" ON "BookingRequest"("applicationId");
CREATE INDEX "BookingRequest_organizationId_status_eventDate_idx" ON "BookingRequest"("organizationId", "status", "eventDate");
CREATE INDEX "BookingRequest_opportunityId_status_idx" ON "BookingRequest"("opportunityId", "status");
CREATE INDEX "BookingRequest_offerInitiatorId_createdAt_idx" ON "BookingRequest"("offerInitiatorId", "createdAt");
CREATE INDEX "BookingRequest_musicianId_eventDate_status_idx" ON "BookingRequest"("musicianId", "eventDate", "status");
CREATE INDEX "BookingRequest_status_responseDeadline_idx" ON "BookingRequest"("status", "responseDeadline");
ALTER TABLE "BookingRequest"
  ADD CONSTRAINT "BookingRequest_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingRequest_opportunityId_fkey"
  FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingRequest_applicationId_fkey"
  FOREIGN KEY ("applicationId") REFERENCES "OpportunityApplication"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingRequest_offerInitiatorId_fkey"
  FOREIGN KEY ("offerInitiatorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Conversation" ADD COLUMN "bookingId" UUID;
CREATE UNIQUE INDEX "Conversation_bookingId_key" ON "Conversation"("bookingId");
ALTER TABLE "Conversation"
  ADD CONSTRAINT "Conversation_bookingId_fkey"
  FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "BookingTermsVersion" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "actorId" UUID NOT NULL,
  "terms" JSONB NOT NULL,
  "status" "BookingTermsStatus" NOT NULL DEFAULT 'Pending',
  "respondedById" UUID,
  "respondedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingTermsVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BookingTermsVersion_bookingId_version_key" ON "BookingTermsVersion"("bookingId", "version");
CREATE INDEX "BookingTermsVersion_bookingId_createdAt_idx" ON "BookingTermsVersion"("bookingId", "createdAt");
ALTER TABLE "BookingTermsVersion"
  ADD CONSTRAINT "BookingTermsVersion_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingTermsVersion_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingTermsVersion_respondedById_fkey" FOREIGN KEY ("respondedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "BookingStatusHistory" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "actorId" UUID NOT NULL,
  "fromStatus" "BookingStatus",
  "toStatus" "BookingStatus" NOT NULL,
  "note" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingStatusHistory_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BookingStatusHistory_bookingId_createdAt_idx" ON "BookingStatusHistory"("bookingId", "createdAt");
ALTER TABLE "BookingStatusHistory"
  ADD CONSTRAINT "BookingStatusHistory_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingStatusHistory_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BookingPayment" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "recordedById" UUID NOT NULL,
  "amount" DECIMAL(12,2) NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'RWF',
  "status" "BookingPaymentStatus" NOT NULL DEFAULT 'DepositPending',
  "method" TEXT,
  "transactionReference" TEXT,
  "evidenceUrl" TEXT,
  "notes" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookingPayment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BookingPayment_bookingId_createdAt_idx" ON "BookingPayment"("bookingId", "createdAt");
ALTER TABLE "BookingPayment"
  ADD CONSTRAINT "BookingPayment_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingPayment_recordedById_fkey" FOREIGN KEY ("recordedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BookingCancellation" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "actorId" UUID NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Requested',
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingCancellation_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BookingCancellation_bookingId_createdAt_idx" ON "BookingCancellation"("bookingId", "createdAt");
ALTER TABLE "BookingCancellation"
  ADD CONSTRAINT "BookingCancellation_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingCancellation_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BookingCompletion" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "reporterId" UUID NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'Pending',
  "note" TEXT,
  "confirmedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingCompletion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BookingCompletion_bookingId_createdAt_idx" ON "BookingCompletion"("bookingId", "createdAt");
ALTER TABLE "BookingCompletion"
  ADD CONSTRAINT "BookingCompletion_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingCompletion_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BookingDispute" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "reporterId" UUID NOT NULL,
  "category" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "evidenceUrls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "status" TEXT NOT NULL DEFAULT 'Open',
  "resolution" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookingDispute_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "BookingDispute_bookingId_status_idx" ON "BookingDispute"("bookingId", "status");
ALTER TABLE "BookingDispute"
  ADD CONSTRAINT "BookingDispute_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingDispute_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "BookingReview" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "reviewerId" UUID NOT NULL,
  "revieweeId" UUID NOT NULL,
  "overallRating" INTEGER NOT NULL,
  "professionalism" INTEGER,
  "communication" INTEGER,
  "punctuality" INTEGER,
  "performanceQuality" INTEGER,
  "feedback" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookingReview_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BookingReview_bookingId_reviewerId_key" ON "BookingReview"("bookingId", "reviewerId");
CREATE INDEX "BookingReview_revieweeId_createdAt_idx" ON "BookingReview"("revieweeId", "createdAt");
ALTER TABLE "BookingReview"
  ADD CONSTRAINT "BookingReview_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "BookingRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingReview_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "BookingReview_revieweeId_fkey" FOREIGN KEY ("revieweeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
