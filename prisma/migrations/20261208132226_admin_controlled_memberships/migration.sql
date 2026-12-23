-- CreateEnum
CREATE TYPE "MarketplacePaymentPurpose" AS ENUM ('AccountActivation', 'MonthlySubscription');

-- CreateEnum
CREATE TYPE "MarketplacePaymentStatus" AS ENUM ('Initiating', 'Pending', 'Successful', 'Failed', 'Cancelled', 'Expired');

-- CreateEnum
CREATE TYPE "MarketplacePaymentMethod" AS ENUM ('MTN', 'Airtel');

-- CreateEnum
CREATE TYPE "AccountMembershipStatus" AS ENUM ('Trialing', 'AwaitingPayment', 'Active', 'Expired', 'Cancelled', 'Suspended');

-- CreateEnum
CREATE TYPE "MembershipReminderType" AS ENUM ('TrialEnding', 'TrialExpired', 'SubscriptionEnding', 'SubscriptionExpired');

-- CreateEnum
CREATE TYPE "MembershipAdminActionType" AS ENUM ('ManualActivation', 'GrantComplimentaryMembership', 'ExtendMembership', 'SuspendAccess', 'RestoreAccess');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'Membership';

-- AlterEnum
ALTER TYPE "UserStatus" ADD VALUE 'PendingActivation';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "activatedAt" TIMESTAMP(3),
ADD COLUMN     "activationPaymentReference" TEXT;

-- CreateTable
CREATE TABLE "MembershipSettings" (
    "id" UUID NOT NULL,
    "accountType" TEXT NOT NULL,
    "activationFeeEnabled" BOOLEAN NOT NULL DEFAULT true,
    "activationFee" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'RWF',
    "freeTrialEnabled" BOOLEAN NOT NULL DEFAULT true,
    "trialDurationDays" INTEGER NOT NULL DEFAULT 30,
    "trialFeatureAccess" JSONB NOT NULL,
    "trialReminderDays" INTEGER[] DEFAULT ARRAY[7, 1]::INTEGER[],
    "subscriptionEnabled" BOOLEAN NOT NULL DEFAULT true,
    "gracePeriodDays" INTEGER NOT NULL DEFAULT 0,
    "limitedAccessAfterExpiration" BOOLEAN NOT NULL DEFAULT true,
    "renewalReminderDays" INTEGER[] DEFAULT ARRAY[7, 1]::INTEGER[],
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MembershipSettings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MembershipPlan" (
    "id" UUID NOT NULL,
    "accountType" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'RWF',
    "durationDays" INTEGER NOT NULL DEFAULT 30,
    "benefits" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "featureAccess" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "displayOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MembershipPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "accountType" TEXT NOT NULL,
    "status" "AccountMembershipStatus" NOT NULL DEFAULT 'AwaitingPayment',
    "trialEnabled" BOOLEAN NOT NULL DEFAULT false,
    "trialDurationDays" INTEGER,
    "trialStartedAt" TIMESTAMP(3),
    "trialEndsAt" TIMESTAMP(3),
    "planId" UUID,
    "currentPeriodStartedAt" TIMESTAMP(3),
    "currentPeriodEndsAt" TIMESTAMP(3),
    "gracePeriodDays" INTEGER NOT NULL DEFAULT 0,
    "legacyAccess" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MarketplacePayment" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "membershipId" UUID,
    "planId" UUID,
    "purpose" "MarketplacePaymentPurpose" NOT NULL,
    "status" "MarketplacePaymentStatus" NOT NULL DEFAULT 'Initiating',
    "method" "MarketplacePaymentMethod" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'RWF',
    "reference" TEXT NOT NULL,
    "providerTransactionId" TEXT,
    "providerReference" TEXT,
    "authorizationUrl" TEXT,
    "planNameSnapshot" TEXT,
    "planDurationDaysSnapshot" INTEGER,
    "periodStartedAt" TIMESTAMP(3),
    "periodEndsAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MarketplacePayment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MembershipReminder" (
    "id" UUID NOT NULL,
    "membershipId" UUID NOT NULL,
    "type" "MembershipReminderType" NOT NULL,
    "periodEndsAt" TIMESTAMP(3) NOT NULL,
    "daysBefore" INTEGER NOT NULL,
    "notificationSentAt" TIMESTAMP(3),
    "emailSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MembershipReminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MembershipAdminAction" (
    "id" UUID NOT NULL,
    "adminId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "action" "MembershipAdminActionType" NOT NULL,
    "reason" TEXT NOT NULL,
    "details" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MembershipAdminAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MembershipSettings_accountType_key" ON "MembershipSettings"("accountType");

-- CreateIndex
CREATE INDEX "MembershipSettings_updatedById_idx" ON "MembershipSettings"("updatedById");

-- CreateIndex
CREATE INDEX "MembershipPlan_accountType_isActive_displayOrder_idx" ON "MembershipPlan"("accountType", "isActive", "displayOrder");

-- CreateIndex
CREATE INDEX "MembershipPlan_updatedById_idx" ON "MembershipPlan"("updatedById");

-- CreateIndex
CREATE UNIQUE INDEX "MembershipPlan_accountType_name_key" ON "MembershipPlan"("accountType", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_userId_key" ON "Membership"("userId");

-- CreateIndex
CREATE INDEX "Membership_status_trialEndsAt_idx" ON "Membership"("status", "trialEndsAt");

-- CreateIndex
CREATE INDEX "Membership_status_currentPeriodEndsAt_idx" ON "Membership"("status", "currentPeriodEndsAt");

-- CreateIndex
CREATE UNIQUE INDEX "MarketplacePayment_reference_key" ON "MarketplacePayment"("reference");

-- CreateIndex
CREATE UNIQUE INDEX "MarketplacePayment_providerTransactionId_key" ON "MarketplacePayment"("providerTransactionId");

-- CreateIndex
CREATE INDEX "MarketplacePayment_userId_createdAt_idx" ON "MarketplacePayment"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "MarketplacePayment_userId_purpose_status_idx" ON "MarketplacePayment"("userId", "purpose", "status");

-- CreateIndex
CREATE INDEX "MarketplacePayment_status_createdAt_idx" ON "MarketplacePayment"("status", "createdAt");

-- CreateIndex
CREATE INDEX "MarketplacePayment_membershipId_idx" ON "MarketplacePayment"("membershipId");

-- CreateIndex
CREATE INDEX "MarketplacePayment_planId_idx" ON "MarketplacePayment"("planId");

-- CreateIndex
CREATE INDEX "MembershipReminder_createdAt_idx" ON "MembershipReminder"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MembershipReminder_membershipId_type_periodEndsAt_daysBefor_key" ON "MembershipReminder"("membershipId", "type", "periodEndsAt", "daysBefore");

-- CreateIndex
CREATE INDEX "MembershipAdminAction_userId_createdAt_idx" ON "MembershipAdminAction"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "MembershipAdminAction_adminId_createdAt_idx" ON "MembershipAdminAction"("adminId", "createdAt");

-- AddForeignKey
ALTER TABLE "MembershipSettings" ADD CONSTRAINT "MembershipSettings_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipPlan" ADD CONSTRAINT "MembershipPlan_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_planId_fkey" FOREIGN KEY ("planId") REFERENCES "MembershipPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketplacePayment" ADD CONSTRAINT "MarketplacePayment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketplacePayment" ADD CONSTRAINT "MarketplacePayment_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MarketplacePayment" ADD CONSTRAINT "MarketplacePayment_planId_fkey" FOREIGN KEY ("planId") REFERENCES "MembershipPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipReminder" ADD CONSTRAINT "MembershipReminder_membershipId_fkey" FOREIGN KEY ("membershipId") REFERENCES "Membership"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipAdminAction" ADD CONSTRAINT "MembershipAdminAction_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MembershipAdminAction" ADD CONSTRAINT "MembershipAdminAction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

UPDATE "User"
SET "activatedAt" = COALESCE("activatedAt", "emailVerifiedAt", "createdAt")
WHERE "status" = 'Active';

INSERT INTO "MembershipSettings" (
    "id", "accountType", "activationFee", "trialDurationDays", "trialFeatureAccess",
    "subscriptionEnabled", "gracePeriodDays", "limitedAccessAfterExpiration",
    "trialReminderDays", "renewalReminderDays", "updatedAt"
) VALUES
    (
        '1bbad9b7-6051-4ad4-a5fc-19bdb854f12d', 'Musician', 5000, 30,
        '{"opportunities":true,"discovery":true,"bookings":true,"messaging":true,"community":true,"organizations":true}'::jsonb,
        true, 0, true, ARRAY[7, 1], ARRAY[7, 1], CURRENT_TIMESTAMP
    ),
    (
        'ac129e64-af6b-47bb-b7dc-c61d86e2d675', 'EventOrganizer', 10000, 14,
        '{"opportunities":true,"discovery":true,"bookings":true,"messaging":true,"community":true,"organizations":true}'::jsonb,
        true, 0, true, ARRAY[7, 1], ARRAY[7, 1], CURRENT_TIMESTAMP
    );

INSERT INTO "MembershipPlan" (
    "id", "accountType", "name", "description", "amount", "currency", "durationDays",
    "benefits", "featureAccess", "displayOrder", "createdAt", "updatedAt"
) VALUES
    (
        '59c728fb-1419-4cca-9e03-f64b980aab55', 'Musician', 'Monthly Membership',
        'Full professional access for musicians.', 5000, 'RWF', 30,
        ARRAY['Discover music opportunities', 'Apply for work', 'Connect with organizers'],
        '{"opportunities":true,"discovery":true,"bookings":true,"messaging":true,"community":true,"organizations":true}'::jsonb,
        0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    ),
    (
        'b9b7915d-82e1-4c15-96c8-0cd3cf30ac4b', 'EventOrganizer', 'Monthly Membership',
        'Full professional access for organizers.', 10000, 'RWF', 30,
        ARRAY['Publish music opportunities', 'Discover musicians', 'Manage applications and bookings'],
        '{"opportunities":true,"discovery":true,"bookings":true,"messaging":true,"community":true,"organizations":true}'::jsonb,
        0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    );

INSERT INTO "Membership" (
    "id", "userId", "accountType", "status", "planId", "legacyAccess", "createdAt", "updatedAt"
)
SELECT
    gen_random_uuid(),
    "User"."id",
    "User"."accountType",
    'Active',
    "MembershipPlan"."id",
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "User"
JOIN "MembershipPlan" ON "MembershipPlan"."accountType" = "User"."accountType"
WHERE "User"."status" = 'Active'
  AND "User"."accountType" IN ('Musician', 'EventOrganizer')
ON CONFLICT ("userId") DO NOTHING;
