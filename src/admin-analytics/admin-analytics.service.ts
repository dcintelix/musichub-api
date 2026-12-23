import { Injectable } from '@nestjs/common';
import { OpportunityCategory } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Interval = 'day' | 'week' | 'month';
type DateBucket = { bucket?: Date; [key: string]: Date | bigint | number | string | null | undefined };

function toSeries<T extends DateBucket>(rows: T[]) {
  return rows.map((row) => {
    if (!row.bucket) throw new Error('An analytics time-series row is missing its date bucket.');
    const { bucket, ...values } = row;
    return {
      date: new Date(bucket).toISOString(),
      ...Object.fromEntries(
        Object.entries(values).map(([key, value]) => [
          key,
          typeof value === 'bigint' ? Number(value) : value,
        ]),
      ),
    };
  });
}

@Injectable()
export class AdminAnalyticsService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboard(options: {
    from?: Date;
    to?: Date;
    interval: Interval;
    category?: string;
  }) {
    const now = new Date();
    const to = options.to ?? now;
    const from = options.from ?? new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
    const interval = options.interval;
    const category = Object.values(OpportunityCategory).includes(
      options.category as OpportunityCategory,
    )
      ? (options.category as OpportunityCategory)
      : null;

    const [
      musicians,
      organizations,
      activeOpportunities,
      confirmedBookings,
      verifiedRevenue,
      pendingOpportunities,
      pendingVerifications,
      pendingOrganizationVerifications,
      unresolvedReports,
      failedPayments,
      registrationRows,
      revenueRows,
      opportunityRows,
      applicationRows,
      bookingRows,
      subscriptionRows,
      paymentRows,
      activeUserRows,
      postRows,
      groupActivityRows,
      reactionRows,
      reportRows,
      locationRows,
      moderationRows,
      bookingHistoryRows,
      membershipActionRows,
      failedPaymentRows,
    ] = await Promise.all([
      this.prisma.user.count({
        where: { accountType: 'Musician', deletedAt: null },
      }),
      this.prisma.organization.count({ where: { owner: { deletedAt: null } } }),
      this.prisma.opportunity.count({
        where: {
          status: 'Open',
          visibility: 'Public',
          organizer: { deletedAt: null },
          AND: [
            { OR: [{ deadline: null }, { deadline: { gte: now } }] },
            { OR: [{ organizationId: null }, { organization: { is: { isActive: true, isPublished: true } } }] },
          ],
        },
      }),
      this.prisma.bookingRequest.count({
        where: {
          confirmedAt: { not: null },
          musician: { deletedAt: null },
          requester: { deletedAt: null },
        },
      }),
      this.prisma.marketplacePayment.aggregate({
        where: {
          status: 'Successful',
          verifiedAt: { not: null, gte: from, lt: to },
          currency: 'RWF',
          user: { deletedAt: null },
        },
        _sum: { amount: true },
      }),
      this.prisma.opportunity.count({ where: { status: 'PendingApproval' } }),
      this.prisma.verificationRecord.count({
        where: { status: { in: ['Pending', 'PendingReview'] }, user: { deletedAt: null } },
      }),
      this.prisma.organizationVerification.count({
        where: { status: 'Pending', organization: { owner: { deletedAt: null } } },
      }),
      this.prisma.postReport.count({
        where: { status: { in: ['Open', 'Pending'] }, post: { author: { deletedAt: null } } },
      }),
      this.prisma.marketplacePayment.count({
        where: {
          status: 'Failed',
          createdAt: { gte: from, lt: to },
          user: { deletedAt: null },
        },
      }),
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, "createdAt" AT TIME ZONE 'UTC') AS bucket,
          COUNT(*) FILTER (WHERE "accountType" = 'Musician') AS musicians,
          COUNT(*) FILTER (WHERE "accountType" = 'EventOrganizer') AS organizations,
          COUNT(*) FILTER (WHERE "accountType" IN ('Musician', 'EventOrganizer')) AS total
        FROM "User"
        WHERE "createdAt" >= ${from} AND "createdAt" < ${to} AND "deletedAt" IS NULL
          AND "accountType" IN ('Musician', 'EventOrganizer')
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, "verifiedAt" AT TIME ZONE 'UTC') AS bucket,
          SUM("amount") FILTER (WHERE "purpose" = 'MonthlySubscription')::float8 AS subscription,
          SUM("amount")::float8 AS total
        FROM "MarketplacePayment"
        WHERE "status" = 'Successful' AND "verifiedAt" IS NOT NULL
          AND "verifiedAt" >= ${from} AND "verifiedAt" < ${to}
          AND "currency" = 'RWF'
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = "MarketplacePayment"."userId" AND "User"."deletedAt" IS NULL)
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, o."createdAt" AT TIME ZONE 'UTC') AS bucket,
          COUNT(*) FILTER (WHERE o."status" = 'Open' AND (o."deadline" IS NULL OR o."deadline" >= ${now})) AS published,
          COUNT(*) FILTER (WHERE o."status" = 'Paused' AND (o."deadline" IS NULL OR o."deadline" >= ${now})) AS paused,
          COUNT(*) FILTER (WHERE o."status" IN ('Closed', 'Filled', 'Cancelled')) AS closed,
          COUNT(*) FILTER (WHERE o."status" IN ('Open', 'Paused') AND o."deadline" < ${now}) AS expired
        FROM "Opportunity" o
        WHERE o."createdAt" >= ${from} AND o."createdAt" < ${to}
          AND (${category}::text IS NULL OR o."category"::text = ${category})
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = o."organizerId" AND "User"."deletedAt" IS NULL)
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, a."appliedAt" AT TIME ZONE 'UTC') AS bucket,
          COUNT(DISTINCT a."id") AS submitted,
          COUNT(DISTINCT a."id") FILTER (WHERE a."status" IN ('Reviewed', 'InformationRequested', 'Shortlisted', 'AuditionInvited', 'InterviewInvited', 'OfferExtended', 'OfferAccepted', 'Accepted')
            OR a."id" IN (SELECT h."applicationId" FROM "OpportunityApplicationActivity" h WHERE h."toStatus" IN ('Reviewed', 'InformationRequested', 'Shortlisted', 'AuditionInvited', 'InterviewInvited', 'OfferExtended', 'OfferAccepted', 'Accepted'))) AS under_review,
          COUNT(DISTINCT a."id") FILTER (WHERE a."status" IN ('Shortlisted', 'AuditionInvited', 'InterviewInvited', 'OfferExtended', 'OfferAccepted', 'Accepted')
            OR a."id" IN (SELECT h."applicationId" FROM "OpportunityApplicationActivity" h WHERE h."toStatus" IN ('Shortlisted', 'AuditionInvited', 'InterviewInvited', 'OfferExtended', 'OfferAccepted', 'Accepted'))) AS shortlisted,
          COUNT(DISTINCT a."id") FILTER (WHERE a."status" IN ('AuditionInvited', 'InterviewInvited', 'OfferExtended', 'OfferAccepted', 'Accepted')
            OR a."id" IN (SELECT h."applicationId" FROM "OpportunityApplicationActivity" h WHERE h."toStatus" IN ('AuditionInvited', 'InterviewInvited', 'OfferExtended', 'OfferAccepted', 'Accepted'))) AS audition_interview,
          COUNT(DISTINCT a."id") FILTER (WHERE a."status" IN ('OfferExtended', 'OfferAccepted', 'Accepted')
            OR a."id" IN (SELECT h."applicationId" FROM "OpportunityApplicationActivity" h WHERE h."toStatus" IN ('OfferExtended', 'OfferAccepted', 'Accepted'))
            OR a."id" IN (SELECT o."applicationId" FROM "OpportunityApplicationOffer" o)) AS offer_sent,
          COUNT(DISTINCT a."id") FILTER (WHERE a."status" IN ('OfferAccepted', 'Accepted')
            OR a."id" IN (SELECT h."applicationId" FROM "OpportunityApplicationActivity" h WHERE h."toStatus" IN ('OfferAccepted', 'Accepted'))
            OR a."id" IN (SELECT o."applicationId" FROM "OpportunityApplicationOffer" o WHERE o."status" IN ('Accepted', 'BookingCreated'))) AS offer_accepted,
          COUNT(DISTINCT a."id") FILTER (WHERE a."status" IN ('Rejected', 'Withdrawn')) AS rejected_withdrawn
        FROM "OpportunityApplication" a
        WHERE a."appliedAt" >= ${from} AND a."appliedAt" < ${to}
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = a."applicantId" AND "User"."deletedAt" IS NULL)
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, b."createdAt" AT TIME ZONE 'UTC') AS bucket,
          COUNT(*) AS requests,
          COUNT(*) FILTER (WHERE b."confirmedAt" IS NOT NULL) AS confirmed,
          COUNT(*) FILTER (WHERE b."status" = 'Completed') AS completed,
          COUNT(*) FILTER (WHERE b."status" = 'Cancelled') AS cancelled,
          COUNT(*) FILTER (WHERE b."status" = 'Disputed') AS disputed
        FROM "BookingRequest" b
        WHERE b."createdAt" >= ${from} AND b."createdAt" < ${to}
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = b."musicianId" AND "User"."deletedAt" IS NULL)
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = b."requesterId" AND "User"."deletedAt" IS NULL)
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT m."accountType" AS account_type,
          COUNT(*) FILTER (WHERE m."status" = 'Active' AND (m."currentPeriodEndsAt" IS NULL OR m."currentPeriodEndsAt" > ${now})) AS active,
          COUNT(*) FILTER (WHERE m."status" = 'Trialing' AND (m."trialEndsAt" IS NULL OR m."trialEndsAt" > ${now})) AS trials,
          COUNT(*) FILTER (WHERE m."status" = 'Expired' OR (m."status" = 'Active' AND m."currentPeriodEndsAt" <= ${now}) OR (m."status" = 'Trialing' AND m."trialEndsAt" <= ${now})) AS expired,
          COUNT(*) FILTER (WHERE m."status" = 'Cancelled') AS cancelled
        FROM "Membership" m
        WHERE m."createdAt" >= ${from} AND m."createdAt" < ${to}
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = m."userId" AND "User"."deletedAt" IS NULL)
        GROUP BY m."accountType" ORDER BY m."accountType"
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT CASE WHEN p."status" IN ('Initiating', 'Pending') THEN 'Pending'
          ELSE p."status"::text END AS status, COUNT(*) AS count
        FROM "MarketplacePayment" p
        WHERE p."createdAt" >= ${from} AND p."createdAt" < ${to}
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = p."userId" AND "User"."deletedAt" IS NULL)
        GROUP BY status ORDER BY status
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, "lastSeenAt" AT TIME ZONE 'UTC') AS bucket,
          COUNT(*) AS active_users
        FROM "User"
        WHERE "lastSeenAt" >= ${from} AND "lastSeenAt" < ${to}
          AND "deletedAt" IS NULL AND "status" = 'Active'
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, p."createdAt" AT TIME ZONE 'UTC') AS bucket, COUNT(*) AS posts
        FROM "Post" p
        WHERE p."createdAt" >= ${from} AND p."createdAt" < ${to}
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = p."authorId" AND "User"."deletedAt" IS NULL)
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, m."createdAt" AT TIME ZONE 'UTC') AS bucket, COUNT(*) AS group_activity
        FROM "Message" m JOIN "Conversation" c ON c."id" = m."conversationId"
        WHERE m."createdAt" >= ${from} AND m."createdAt" < ${to}
          AND c."type" IN ('Group', 'Community')
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = m."senderId" AND "User"."deletedAt" IS NULL)
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT activity.bucket, SUM(activity.count)::bigint AS reactions
        FROM (
          SELECT date_trunc(${interval}, r."createdAt" AT TIME ZONE 'UTC') AS bucket, COUNT(*) AS count
          FROM "PostReaction" r
          WHERE r."createdAt" >= ${from} AND r."createdAt" < ${to}
            AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = r."userId" AND "User"."deletedAt" IS NULL)
          GROUP BY bucket
          UNION ALL
          SELECT date_trunc(${interval}, r."createdAt" AT TIME ZONE 'UTC') AS bucket, COUNT(*) AS count
          FROM "CommentReaction" r
          WHERE r."createdAt" >= ${from} AND r."createdAt" < ${to}
            AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = r."userId" AND "User"."deletedAt" IS NULL)
          GROUP BY bucket
        ) activity
        GROUP BY activity.bucket ORDER BY activity.bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT date_trunc(${interval}, r."createdAt" AT TIME ZONE 'UTC') AS bucket, COUNT(*) AS reports
        FROM "PostReport" r
        WHERE r."createdAt" >= ${from} AND r."createdAt" < ${to}
          AND EXISTS (SELECT 1 FROM "User" WHERE "User"."id" = r."reporterId" AND "User"."deletedAt" IS NULL)
        GROUP BY bucket ORDER BY bucket
      `,
      this.prisma.$queryRaw<Array<DateBucket>>`
        SELECT location, SUM(musicians)::bigint AS musicians, SUM(organizations)::bigint AS organizations
        FROM (
          SELECT COALESCE(NULLIF(BTRIM(l."district"), ''), NULLIF(BTRIM(l."province"), ''), NULLIF(BTRIM(l."city"), ''), 'Unknown') AS location,
            COUNT(*) AS musicians, 0 AS organizations
          FROM "User" u LEFT JOIN "ProfileLocation" l ON l."userId" = u."id"
          WHERE u."createdAt" >= ${from} AND u."createdAt" < ${to} AND u."deletedAt" IS NULL
            AND u."accountType" = 'Musician'
          GROUP BY location
          UNION ALL
          SELECT COALESCE(NULLIF(BTRIM(o."city"), ''), NULLIF(BTRIM(o."location"), ''), 'Unknown') AS location,
            0 AS musicians, COUNT(*) AS organizations
          FROM "Organization" o JOIN "User" u ON u."id" = o."ownerId"
          WHERE o."createdAt" >= ${from} AND o."createdAt" < ${to} AND u."deletedAt" IS NULL
          GROUP BY location
        ) locations
        GROUP BY location ORDER BY (SUM(musicians) + SUM(organizations)) DESC, location
        LIMIT 12
      `,
      this.prisma.opportunityModerationHistory.findMany({
        where: { createdAt: { gte: from, lt: to } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          status: true,
          createdAt: true,
          opportunity: { select: { title: true } },
          moderator: { select: { fullName: true } },
        },
      }),
      this.prisma.bookingStatusHistory.findMany({
        where: { createdAt: { gte: from, lt: to } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          toStatus: true,
          createdAt: true,
          booking: { select: { eventTitle: true } },
          actor: { select: { fullName: true } },
        },
      }),
      this.prisma.membershipAdminAction.findMany({
        where: { createdAt: { gte: from, lt: to }, user: { deletedAt: null } },
        orderBy: { createdAt: 'desc' },
        take: 8,
        select: {
          action: true,
          createdAt: true,
          user: { select: { fullName: true } },
          admin: { select: { fullName: true } },
        },
      }),
      this.prisma.marketplacePayment.findMany({
        where: {
          status: 'Failed',
          createdAt: { gte: from, lt: to },
          user: { deletedAt: null },
        },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: {
          reference: true,
          amount: true,
          currency: true,
          createdAt: true,
          user: { select: { fullName: true } },
        },
      }),
    ]);

    const totalUsers = await this.prisma.user.groupBy({
      by: ['accountType'],
      where: { deletedAt: null },
      _count: { _all: true },
    });
    const [adminCount, userDistributionRows] = await Promise.all([
      this.prisma.user.count({
        where: {
          deletedAt: null,
          roles: { some: { role: { name: { in: ['admin', 'super_admin'] } } } },
        },
      }),
      this.prisma.$queryRaw<Array<{ category: string; count: bigint }>>`
        SELECT CASE
          WHEN EXISTS (
            SELECT 1 FROM "UserRole" ur JOIN "Role" r ON r."id" = ur."roleId"
            WHERE ur."userId" = u."id" AND r."name" IN ('admin', 'super_admin')
          ) THEN 'Administrators'
          WHEN u."accountType" = 'Musician' THEN 'Musicians'
          ELSE 'Organizations'
        END AS category,
        COUNT(*) AS count
        FROM "User" u
        WHERE u."deletedAt" IS NULL
          AND (u."accountType" IN ('Musician', 'EventOrganizer') OR EXISTS (
            SELECT 1 FROM "UserRole" ur JOIN "Role" r ON r."id" = ur."roleId"
            WHERE ur."userId" = u."id" AND r."name" IN ('admin', 'super_admin')
          ))
        GROUP BY category
      `,
    ]);

    const recentActivity = [
      ...moderationRows.map((row) => ({
        date: row.createdAt.toISOString(),
        description: `${row.moderator.fullName} ${row.status.toLowerCase()} “${row.opportunity.title}”.`,
      })),
      ...bookingHistoryRows.map((row) => ({
        date: row.createdAt.toISOString(),
        description: `${row.actor.fullName} updated “${row.booking.eventTitle}” to ${row.toStatus}.`,
      })),
      ...membershipActionRows.map((row) => ({
        date: row.createdAt.toISOString(),
        description: `${row.admin.fullName} recorded ${row.action.replace(/([a-z])([A-Z])/g, '$1 $2')} for ${row.user.fullName}.`,
      })),
    ]
      .sort((a, b) => b.date.localeCompare(a.date))
      .slice(0, 8);

    return {
      range: { from: from.toISOString(), to: to.toISOString(), timezone: 'UTC', interval },
      summary: {
        musicians,
        organizations,
        activeOpportunities,
        confirmedBookings,
        verifiedRevenueRwf: Number(verifiedRevenue._sum.amount ?? 0),
        pendingApprovals: pendingOpportunities + pendingVerifications + pendingOrganizationVerifications,
        unresolvedReports,
        failedPayments,
        platformUsers: totalUsers.reduce((sum, item) => sum + item._count._all, 0),
        administrators: adminCount,
      },
      userDistribution: userDistributionRows.map(({ category, count }) => ({
        category,
        count: Number(count),
      })),
      registrations: toSeries(registrationRows),
      revenue: toSeries(revenueRows),
      opportunities: toSeries(opportunityRows),
      applications: toSeries(applicationRows),
      bookings: toSeries(bookingRows),
      subscriptions: subscriptionRows.map(({ account_type, ...values }) => ({
        accountType: account_type,
        ...Object.fromEntries(
          Object.entries(values).map(([key, value]) => [
            key,
            typeof value === 'bigint' ? Number(value) : value,
          ]),
        ),
      })),
      payments: paymentRows.map(({ status, count }) => ({
        status,
        count: typeof count === 'bigint' ? Number(count) : count,
      })),
      community: this.mergeActivitySeries([
        [activeUserRows, 'activeUsers'],
        [postRows, 'posts'],
        [groupActivityRows, 'groupActivity'],
        [reactionRows, 'reactions'],
        [reportRows, 'reports'],
      ]),
      geography: locationRows.map(({ location, ...values }) => ({
        location,
        ...Object.fromEntries(
          Object.entries(values).map(([key, value]) => [
            key,
            typeof value === 'bigint' ? Number(value) : value,
          ]),
        ),
      })),
      recentActivity,
      failedPaymentRecords: failedPaymentRows.map((payment) => ({
        reference: payment.reference,
        amount: Number(payment.amount),
        currency: payment.currency,
        createdAt: payment.createdAt.toISOString(),
        accountName: payment.user.fullName,
      })),
      definitions: {
        activeUsers: 'Distinct active accounts whose most recently recorded activity falls within each UTC bucket; this is not an account-registration count.',
        opportunities: 'Counts opportunities created in the selected range, classified by their current status. Published means open with no passed deadline; closed includes closed, filled, and cancelled records. Expired means an open or paused listing whose deadline has passed.',
        applications: 'Distinct applications grouped by submission date. Progress stages count applications that reached that stage according to recorded status history; rejected or withdrawn counts current terminal statuses.',
        bookings: 'Requests are grouped by creation date. Confirmed counts bookings with a recorded confirmedAt timestamp, including those later completed or cancelled. Completed, cancelled, and disputed use their exact current status.',
        subscriptions: 'Current membership status for membership records created in the selected date range. Active and trial periods whose end date has passed are classified as expired.',
        revenue: 'RWF marketplace payments with Successful status and a verifiedAt timestamp, grouped by verification date. Total is gross verified payments; refunds are not recorded by this payment model.',
        payments: 'Marketplace payment transaction counts grouped by their stored payment status. Refunded and disputed marketplace transaction states are not present in the database model.',
        community: 'Tracked activity includes last-seen users, posts, group/community messages, post and comment reactions, and post reports.',
        geography: 'Musicians use recorded district, province, then city; organizations use city then location. Missing locations are shown as Unknown.',
        administrators: 'Distinct non-deleted accounts with an admin or super_admin role.',
        securityEvents: 'Not available: the current database has no security-event log.',
      },
    };
  }

  private mergeActivitySeries(
    series: Array<[DateBucket[], string]>,
  ) {
    const points = new Map<string, { date: string; [key: string]: string | number }>();
    for (const [rows, metric] of series) {
      for (const { bucket, ...values } of rows) {
        if (!bucket) throw new Error('An analytics time-series row is missing its date bucket.');
        const date = new Date(bucket).toISOString();
        const point = points.get(date) ?? { date };
        const value = Object.values(values)[0];
        point[metric] = typeof value === 'bigint' ? Number(value) : Number(value ?? 0);
        points.set(date, point);
      }
    }
    return [...points.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  async getFailedPayments(options: {
    from?: Date;
    to?: Date;
    page: number;
    limit: number;
  }) {
    const to = options.to ?? new Date();
    const from = options.from ?? new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
    const where = {
      status: 'Failed' as const,
      createdAt: { gte: from, lt: to },
      user: { deletedAt: null },
    };
    const [total, records] = await Promise.all([
      this.prisma.marketplacePayment.count({ where }),
      this.prisma.marketplacePayment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (options.page - 1) * options.limit,
        take: options.limit,
        select: {
          reference: true,
          amount: true,
          currency: true,
          createdAt: true,
          user: { select: { fullName: true } },
        },
      }),
    ]);

    return {
      page: options.page,
      limit: options.limit,
      total,
      items: records.map((payment) => ({
        reference: payment.reference,
        amount: Number(payment.amount),
        currency: payment.currency,
        createdAt: payment.createdAt.toISOString(),
        accountName: payment.user.fullName,
      })),
    };
  }
}
