import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import {
  BookingDirection,
  BookingStatus,
  BookingPreference,
  BookingTermsStatus,
  BookingPaymentStatus,
  Prisma,
} from "@prisma/client";
import { ChatGateway } from "../chat/chat.gateway";
import { PrismaService } from "../prisma/prisma.service";

const userSummary = {
  id: true,
  fullName: true,
  username: true,
  avatarMediaId: true,
  avatarUrl: true,
  profile: { select: { stageName: true, headline: true } },
} as const;

const bookingInclude = {
  requester: { select: userSummary },
  musician: { select: userSummary },
  organization: { select: { id: true, name: true, logoUrl: true } },
} as const;

const isOneOf = <T>(value: T, candidates: readonly T[]) =>
  candidates.includes(value);

@Injectable()
export class BookingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly chatGateway: ChatGateway,
  ) {}

  async list(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { accountType: true },
    });
    const organizations =
      user?.accountType === "EventOrganizer"
        ? await this.prisma.organization.findMany({
            where: {
              isActive: true,
              OR: [
                { ownerId: userId },
                { members: { some: { userId, status: "Active" } } },
              ],
            },
            select: { id: true },
          })
        : [];
    return this.prisma.bookingRequest.findMany({
      where: {
        OR: [
          { requesterId: userId },
          { musicianId: userId },
          { organizationId: { in: organizations.map(({ id }) => id) } },
        ],
      },
      include: {
        ...bookingInclude,
        termsVersions: { orderBy: { version: "asc" } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async create(
    requesterId: string,
    musicianId: string,
    payload: {
      eventTitle: string;
      eventDate: string;
      description?: string;
      location?: string;
      budget?: number;
      currency?: string;
      organizationId?: string;
      title?: string;
      startTime?: string;
      endTime?: string;
      venueName?: string;
      venueAddress?: string;
      district?: string;
      durationMinutes?: number;
      depositAmount?: number;
      paymentDueDate?: string;
      transport?: string;
      accommodation?: string;
      technicalRequirements?: string;
      dressCode?: string;
      additionalRequirements?: string;
      responseDeadline?: string;
    },
  ) {
    const actor = await this.prisma.user.findUnique({
      where: { id: requesterId },
      select: { accountType: true },
    });
    if (!actor)
      throw new ForbiddenException(
        "A valid account is required to request a booking.",
      );
    if (actor.accountType === "EventOrganizer" && !payload.organizationId) {
      throw new ForbiddenException(
        "Choose an organization to send a booking request.",
      );
    }
    if (actor.accountType !== "EventOrganizer" && payload.organizationId) {
      throw new ForbiddenException(
        "Only EventOrganizer accounts can book on behalf of an organization.",
      );
    }
    if (requesterId === musicianId) {
      throw new ConflictException("You cannot book your own profile.");
    }

    const musician = await this.prisma.user.findFirst({
      where: { id: musicianId, status: "Active", deletedAt: null },
      select: {
        id: true,
        profile: { select: { visibility: true, bookingPreference: true } },
      },
    });
    if (!musician?.profile || musician.profile.visibility !== "Public") {
      throw new NotFoundException("Musician profile not found.");
    }
    if (musician.profile.bookingPreference === BookingPreference.NotAvailable) {
      throw new ConflictException(
        "This musician is not accepting booking requests right now.",
      );
    }
    if (payload.organizationId) {
      await this.assertOrganizationBookingPermission(
        requesterId,
        payload.organizationId,
      );
    }

    const eventDate = new Date(payload.eventDate);
    if (!Number.isFinite(eventDate.getTime()) || eventDate <= new Date()) {
      throw new BadRequestException("Choose a future date for your event.");
    }
    const startTime = payload.startTime ? new Date(payload.startTime) : null;
    const endTime = payload.endTime ? new Date(payload.endTime) : null;
    if (
      (startTime && !Number.isFinite(startTime.getTime())) ||
      (endTime && !Number.isFinite(endTime.getTime()))
    ) {
      throw new BadRequestException(
        "Enter valid performance start and end times.",
      );
    }
    if (startTime && endTime && endTime <= startTime) {
      throw new BadRequestException(
        "The booking end time must be after its start time.",
      );
    }
    if (
      startTime &&
      startTime.toISOString().slice(0, 10) !==
        eventDate.toISOString().slice(0, 10)
    ) {
      throw new BadRequestException(
        "Performance time must be on the selected event date.",
      );
    }
    const duplicate = await this.prisma.bookingRequest.findFirst({
      where: {
        requesterId,
        musicianId,
        organizationId: payload.organizationId ?? null,
        eventDate,
        status: {
          in: [
            BookingStatus.Pending,
            BookingStatus.Negotiating,
            BookingStatus.AwaitingConfirmation,
            BookingStatus.Confirmed,
          ],
        },
      },
      select: { id: true },
    });
    if (duplicate)
      throw new ConflictException(
        "A booking request already exists for this musician and date.",
      );
    const reference = `RMH-${eventDate.getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;

    const result = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.bookingRequest.create({
        data: {
          reference,
          requesterId,
          musicianId,
          organizationId: payload.organizationId,
          direction: payload.organizationId
            ? BookingDirection.OrganizationToMusician
            : BookingDirection.DirectRequest,
          title: payload.title?.trim() || null,
          eventTitle: payload.eventTitle.trim(),
          eventDate,
          startTime,
          endTime,
          description: payload.description?.trim() || null,
          location: payload.location?.trim() || null,
          venueName: payload.venueName?.trim() || null,
          venueAddress: payload.venueAddress?.trim() || null,
          district: payload.district?.trim() || null,
          durationMinutes: payload.durationMinutes ?? null,
          budget: payload.budget,
          currency: payload.currency?.trim().toUpperCase() || "RWF",
          depositAmount: payload.depositAmount,
          paymentDueDate: payload.paymentDueDate
            ? new Date(payload.paymentDueDate)
            : null,
          transport: payload.transport?.trim() || null,
          accommodation: payload.accommodation?.trim() || null,
          technicalRequirements: payload.technicalRequirements?.trim() || null,
          dressCode: payload.dressCode?.trim() || null,
          additionalRequirements:
            payload.additionalRequirements?.trim() || null,
          responseDeadline: payload.responseDeadline
            ? new Date(payload.responseDeadline)
            : null,
        },
        include: bookingInclude,
      });
      await tx.bookingTermsVersion.create({
        data: {
          bookingId: booking.id,
          version: 1,
          actorId: requesterId,
          terms: this.toTerms(payload),
        },
      });
      await tx.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          actorId: requesterId,
          toStatus: BookingStatus.Pending,
          note: "Booking request sent.",
        },
      });
      const notification = await tx.notification.create({
        data: {
          userId: musicianId,
          type: "BookingRequest",
          content: `${booking.requester.fullName} sent you a booking request for "${booking.eventTitle}".`,
          actionUrl: "/app/bookings",
        },
      });
      return { booking, notification };
    });
    this.chatGateway.notifyUser(musicianId, result.notification);
    return result.booking;
  }

  async get(userId: string, bookingId: string) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { id: bookingId },
      include: {
        ...bookingInclude,
        termsVersions: {
          orderBy: { version: "asc" },
          include: {
            actor: { select: { id: true, fullName: true } },
            respondedBy: { select: { id: true, fullName: true } },
          },
        },
        statusHistory: {
          orderBy: { createdAt: "asc" },
          include: { actor: { select: { id: true, fullName: true } } },
        },
        payments: { orderBy: { createdAt: "asc" } },
        cancellations: { orderBy: { createdAt: "asc" } },
        completions: { orderBy: { createdAt: "asc" } },
        disputes: { orderBy: { createdAt: "asc" } },
        reviews: { orderBy: { createdAt: "asc" } },
        bookingConversation: { select: { id: true } },
      },
    });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    return booking;
  }

  async proposeToOrganization(
    musicianId: string,
    organizationId: string,
    payload: {
      eventTitle: string;
      eventDate: string;
      description?: string;
      location?: string;
      budget?: number;
      currency?: string;
      startTime?: string;
      endTime?: string;
      durationMinutes?: number;
      venueName?: string;
      venueAddress?: string;
      transport?: string;
      accommodation?: string;
    },
  ) {
    const musician = await this.prisma.user.findFirst({
      where: {
        id: musicianId,
        accountType: "Musician",
        status: "Active",
        deletedAt: null,
      },
      select: { id: true, profile: { select: { visibility: true } } },
    });
    if (!musician?.profile || musician.profile.visibility !== "Public") {
      throw new ForbiddenException(
        "A public musician profile is required to propose services.",
      );
    }
    const organization = await this.prisma.organization.findFirst({
      where: { id: organizationId, isActive: true, isPublished: true },
      select: {
        id: true,
        ownerId: true,
        name: true,
        members: { where: { status: "Active" }, select: { userId: true } },
      },
    });
    if (!organization) throw new NotFoundException("Organization not found.");
    const eventDate = new Date(payload.eventDate);
    if (!Number.isFinite(eventDate.getTime()) || eventDate <= new Date()) {
      throw new BadRequestException(
        "Choose a future proposed engagement date.",
      );
    }
    const reference = `RMH-${eventDate.getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const startTime = payload.startTime ? new Date(payload.startTime) : null;
    const endTime = payload.endTime ? new Date(payload.endTime) : null;
    if (startTime && endTime && endTime <= startTime)
      throw new BadRequestException(
        "The proposed end time must be after its start time.",
      );
    const created = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.bookingRequest.create({
        data: {
          reference,
          requesterId: organization.ownerId,
          musicianId,
          organizationId,
          direction: BookingDirection.MusicianToOrganization,
          title: payload.eventTitle.trim(),
          eventTitle: payload.eventTitle.trim(),
          eventDate,
          startTime,
          endTime,
          durationMinutes: payload.durationMinutes,
          description: payload.description?.trim() || null,
          location: payload.location?.trim() || null,
          venueName: payload.venueName?.trim() || null,
          venueAddress: payload.venueAddress?.trim() || null,
          budget: payload.budget,
          currency: payload.currency?.trim().toUpperCase() || "RWF",
          transport: payload.transport?.trim() || null,
          accommodation: payload.accommodation?.trim() || null,
        },
        include: bookingInclude,
      });
      await tx.bookingTermsVersion.create({
        data: {
          bookingId: booking.id,
          version: 1,
          actorId: musicianId,
          terms: this.toTerms(payload),
        },
      });
      await tx.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          actorId: musicianId,
          toStatus: BookingStatus.Pending,
          note: "Musician service proposal sent.",
        },
      });
      const recipientIds = [
        ...new Set([
          organization.ownerId,
          ...organization.members.map(({ userId }) => userId),
        ]),
      ].filter((userId) => userId !== musicianId);
      const notifications = await Promise.all(
        recipientIds.map((userId) =>
          tx.notification.create({
            data: {
              userId,
              type: "BookingRequest",
              content: `A musician proposed services to ${organization.name}.`,
              actionUrl: "/organization/bookings",
            },
          }),
        ),
      );
      return { booking, recipientIds, notifications };
    });
    created.notifications.forEach((notification, index) =>
      this.chatGateway.notifyUser(created.recipientIds[index], notification),
    );
    return created.booking;
  }

  async offerApplication(
    actorId: string,
    opportunityId: string,
    payload: {
      applicationId: string;
      eventDate?: string;
      startTime?: string;
      endTime?: string;
      budget?: number;
      currency?: string;
      description?: string;
    },
  ) {
    const opportunity = await this.prisma.opportunity.findUnique({
      where: { id: opportunityId },
      include: { organization: { select: { id: true } } },
    });
    if (!opportunity) throw new NotFoundException("Opportunity not found.");
    if (!opportunity.organizationId || !opportunity.organization) {
      throw new ConflictException(
        "Booking offers can only be created from an organization opportunity.",
      );
    }
    await this.assertOrganizationBookingPermission(
      actorId,
      opportunity.organizationId,
    );
    const application = await this.prisma.opportunityApplication.findFirst({
      where: {
        id: payload.applicationId,
        opportunityId,
        status: { in: ["Pending", "Reviewed", "Shortlisted", "AuditionInvited", "InterviewInvited", "OfferExtended", "Accepted"] },
      },
      include: {
        applicant: {
          select: {
            id: true,
            profile: { select: { visibility: true, bookingPreference: true } },
          },
        },
      },
    });
    if (!application)
      throw new NotFoundException(
        "A current application is required to make a booking offer.",
      );
    if (
      !application.applicant.profile ||
      application.applicant.profile.visibility !== "Public"
    ) {
      throw new ConflictException(
        "The musician profile is no longer available.",
      );
    }
    if (
      application.applicant.profile.bookingPreference ===
      BookingPreference.NotAvailable
    ) {
      throw new ConflictException(
        "The musician is not accepting booking requests right now.",
      );
    }
    const existing = await this.prisma.bookingRequest.findUnique({
      where: { applicationId: application.id },
      select: { id: true },
    });
    if (existing)
      throw new ConflictException(
        "A booking offer already exists for this application.",
      );
    const proposedDate =
      payload.eventDate ?? opportunity.eventDate?.toISOString();
    if (!proposedDate)
      throw new BadRequestException(
        "The opportunity needs a performance date before an offer can be made.",
      );
    const eventDate = new Date(proposedDate);
    if (!Number.isFinite(eventDate.getTime()) || eventDate <= new Date()) {
      throw new BadRequestException("Choose a future performance date.");
    }
    const budget =
      payload.budget ??
      (opportunity.budget === null ? undefined : Number(opportunity.budget));
    const terms = this.toTerms({
      eventTitle: opportunity.title,
      eventDate: eventDate.toISOString(),
      description: payload.description ?? opportunity.description ?? undefined,
      location: opportunity.location ?? undefined,
      budget,
      currency: payload.currency ?? opportunity.currency,
      startTime: payload.startTime ?? opportunity.startTime?.toISOString(),
      endTime: payload.endTime ?? opportunity.endTime?.toISOString(),
    });
    const reference = `RMH-${eventDate.getUTCFullYear()}-${randomUUID().slice(0, 8).toUpperCase()}`;
    const result = await this.prisma.$transaction(async (tx) => {
      const booking = await tx.bookingRequest.create({
        data: {
          reference,
          requesterId: actorId,
          musicianId: application.applicantId,
          organizationId: opportunity.organizationId,
          opportunityId,
          applicationId: application.id,
          offerInitiatorId: actorId,
          direction: BookingDirection.OpportunityOffer,
          title: opportunity.title,
          eventTitle: opportunity.title,
          eventDate,
          startTime: payload.startTime
            ? new Date(payload.startTime)
            : opportunity.startTime,
          endTime: payload.endTime
            ? new Date(payload.endTime)
            : opportunity.endTime,
          description: payload.description?.trim() || opportunity.description,
          location: opportunity.location,
          budget,
          currency:
            payload.currency?.trim().toUpperCase() || opportunity.currency,
        },
        include: bookingInclude,
      });
      await tx.bookingTermsVersion.create({
        data: { bookingId: booking.id, version: 1, actorId, terms },
      });
      await tx.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          actorId,
          toStatus: BookingStatus.Pending,
          note: "Booking offer created from opportunity application.",
        },
      });
      await tx.opportunityApplication.update({
        where: { id: application.id },
        data: {
          status: "Accepted",
          reviewMessage:
            "A booking offer has been sent for your consideration.",
        },
      });
      const notification = await tx.notification.create({
        data: {
          userId: application.applicantId,
          type: "BookingRequest",
          content: `You received a booking offer for "${opportunity.title}".`,
          actionUrl: "/musician/bookings",
        },
      });
      return { booking, notification };
    });
    this.chatGateway.notifyUser(application.applicantId, result.notification);
    return result.booking;
  }

  async negotiate(
    userId: string,
    bookingId: string,
    terms: Record<string, string | number | boolean | null>,
    message?: string,
  ) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { id: bookingId },
    });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (
      booking.organizationId &&
      (await this.isOrganizationMember(userId, booking.organizationId))
    ) {
      await this.assertOrganizationBookingPermission(
        userId,
        booking.organizationId,
      );
    }
    if (
      !isOneOf(booking.status, [
        BookingStatus.Pending,
        BookingStatus.Negotiating,
        BookingStatus.AwaitingConfirmation,
      ])
    ) {
      throw new ConflictException(
        "Terms can only be negotiated before confirmation.",
      );
    }
    const snapshot = this.mergeTerms(booking, terms);
    const latest = await this.prisma.bookingTermsVersion.findFirst({
      where: { bookingId },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const result = await this.prisma.$transaction(async (tx) => {
      const version = await tx.bookingTermsVersion.create({
        data: {
          bookingId,
          version: (latest?.version ?? 0) + 1,
          actorId: userId,
          terms: snapshot.json,
        },
      });
      const changed = await tx.bookingRequest.updateMany({
        where: { id: bookingId, status: booking.status },
        data: {
          ...snapshot.update,
          status: BookingStatus.Negotiating,
          responseMessage: message?.trim() || null,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          "The booking changed while terms were being proposed.",
        );
      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          actorId: userId,
          fromStatus: booking.status,
          toStatus: BookingStatus.Negotiating,
          note: message?.trim() || "New booking terms proposed.",
        },
      });
      const recipientId =
        booking.musicianId === userId
          ? booking.requesterId
          : booking.musicianId;
      const notification = await tx.notification.create({
        data: {
          userId: recipientId,
          type: "BookingProposal",
          content: `New terms were proposed for "${booking.eventTitle}".`,
          actionUrl: `/app/bookings`,
        },
      });
      return { version, notification, recipientId };
    });
    this.chatGateway.notifyUser(result.recipientId, result.notification);
    return result.version;
  }

  async accept(userId: string, bookingId: string, message?: string) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { id: bookingId },
    });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (
      !isOneOf(booking.status, [
        BookingStatus.Pending,
        BookingStatus.Negotiating,
      ])
    ) {
      throw new ConflictException("This booking is not awaiting acceptance.");
    }
    const latest = await this.prisma.bookingTermsVersion.findFirst({
      where: { bookingId },
      orderBy: { version: "desc" },
    });
    if (!latest || latest.actorId === userId)
      throw new ConflictException("You cannot accept terms you proposed.");
    const isOrganizationSide = Boolean(
      booking.organizationId &&
      (await this.isOrganizationMember(userId, booking.organizationId)),
    );
    const isMusician = booking.musicianId === userId;
    if (isOrganizationSide && booking.organizationId) {
      await this.assertOrganizationBookingPermission(
        userId,
        booking.organizationId,
      );
    }
    const isExpectedRecipient =
      booking.direction === BookingDirection.MusicianToOrganization
        ? isOrganizationSide
        : isMusician;
    if (!isExpectedRecipient)
      throw new ForbiddenException(
        "Only the recipient can accept the current booking terms.",
      );
    const next = booking.organizationId
      ? BookingStatus.AwaitingConfirmation
      : BookingStatus.Accepted;
    const recipientId =
      userId === booking.musicianId ? booking.requesterId : booking.musicianId;
    const result = await this.prisma.$transaction(async (tx) => {
      const accepted = await tx.bookingTermsVersion.updateMany({
        where: { id: latest.id, status: BookingTermsStatus.Pending },
        data: {
          status: BookingTermsStatus.Accepted,
          respondedById: userId,
          respondedAt: new Date(),
        },
      });
      if (accepted.count !== 1)
        throw new ConflictException(
          "These proposed terms have already been answered.",
        );
      const changed = await tx.bookingRequest.updateMany({
        where: { id: bookingId, status: booking.status },
        data: { status: next, responseMessage: message?.trim() || null },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          "The booking changed while your response was being saved.",
        );
      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          actorId: userId,
          fromStatus: booking.status,
          toStatus: next,
          note: message?.trim() || "Booking terms accepted.",
        },
      });
      const notification = await tx.notification.create({
        data: {
          userId: recipientId,
          type: "BookingConfirmation",
          content: `Booking terms for "${booking.eventTitle}" were accepted.`,
          actionUrl: "/app/bookings",
        },
      });
      return { notification, recipientId };
    });
    this.chatGateway.notifyUser(result.recipientId, result.notification);
    return this.get(userId, bookingId);
  }

  async decline(userId: string, bookingId: string, reason?: string) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { id: bookingId },
    });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (
      !isOneOf(booking.status, [
        BookingStatus.Pending,
        BookingStatus.Negotiating,
      ])
    ) {
      throw new ConflictException("This booking can no longer be declined.");
    }
    const isOrganizationSide = Boolean(
      booking.organizationId &&
      (await this.isOrganizationMember(userId, booking.organizationId)),
    );
    if (isOrganizationSide && booking.organizationId) {
      await this.assertOrganizationBookingPermission(
        userId,
        booking.organizationId,
      );
    }
    const isExpectedRecipient =
      booking.direction === BookingDirection.MusicianToOrganization
        ? isOrganizationSide
        : booking.musicianId === userId;
    if (!isExpectedRecipient)
      throw new ForbiddenException(
        "Only the recipient can decline this booking.",
      );
    const result = await this.changeStatus(
      booking,
      userId,
      BookingStatus.Declined,
      reason,
    );
    this.chatGateway.notifyUser(result.recipientId, result.notification);
    return result.booking;
  }

  async confirm(userId: string, bookingId: string) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { id: bookingId },
    });
    if (!booking) throw new NotFoundException("Booking request not found.");
    if (!booking.organizationId)
      throw new ForbiddenException(
        "Only organization bookings require this confirmation action.",
      );
    await this.assertOrganizationBookingPermission(
      userId,
      booking.organizationId,
    );
    if (booking.status !== BookingStatus.AwaitingConfirmation) {
      throw new ConflictException(
        "Both parties must accept the same terms before organization confirmation.",
      );
    }

    const acceptedTerms = await this.prisma.bookingTermsVersion.findFirst({
      where: { bookingId },
      orderBy: { version: "desc" },
    });
    if (!acceptedTerms || acceptedTerms.status !== BookingTermsStatus.Accepted ||
      !acceptedTerms.respondedById || acceptedTerms.respondedById === acceptedTerms.actorId) {
      throw new ConflictException(
        "The current booking terms have not been accepted by both parties.",
      );
    }

    try {
      const result = await this.prisma.$transaction(
        async (tx) => {
          const eventDate = booking.eventDate;
          const dayStart = new Date(
            Date.UTC(
              eventDate.getUTCFullYear(),
              eventDate.getUTCMonth(),
              eventDate.getUTCDate(),
            ),
          );
          const nextDay = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
          const conflictWhere: Prisma.BookingRequestWhereInput = {
            musicianId: booking.musicianId,
            id: { not: booking.id },
            status: { in: [BookingStatus.Confirmed, BookingStatus.InProgress] },
            eventDate: { gte: dayStart, lt: nextDay },
          };
          if (booking.startTime && booking.endTime) {
            conflictWhere.AND = [
              {
                OR: [
                  { startTime: null },
                  { startTime: { lt: booking.endTime } },
                ],
              },
              {
                OR: [{ endTime: null }, { endTime: { gt: booking.startTime } }],
              },
            ];
          }
          const conflict = await tx.bookingRequest.findFirst({
            where: conflictWhere,
            select: { id: true },
          });
          if (conflict)
            throw new ConflictException(
              "The musician has a confirmed booking that conflicts with this time.",
            );
          const changed = await tx.bookingRequest.updateMany({
            where: {
              id: bookingId,
              status: BookingStatus.AwaitingConfirmation,
            },
            data: {
              status: BookingStatus.Confirmed,
              confirmedAt: new Date(),
              agreedTermsVersion: acceptedTerms.version,
            },
          });
          if (changed.count !== 1)
            throw new ConflictException(
              "The booking changed before confirmation.",
            );
          await tx.bookingStatusHistory.create({
            data: {
              bookingId,
              actorId: userId,
              fromStatus: booking.status,
              toStatus: BookingStatus.Confirmed,
              note: "Organization confirmed the mutually accepted terms.",
            },
          });
          await tx.conversation.create({
            data: {
              type: "Booking",
              title: `Booking: ${booking.eventTitle}`,
              booking: { connect: { id: booking.id } },
              members: {
                create: [
                  { userId: booking.requesterId },
                  { userId: booking.musicianId },
                ],
              },
            },
          });
          const recipients = [...new Set([booking.requesterId, booking.musicianId])]
            .filter((recipientId) => recipientId !== userId);
          const notifications = await Promise.all(recipients.map((recipientId) =>
            tx.notification.create({
              data: {
                userId: recipientId,
                type: "BookingConfirmation",
                content: `Your booking for "${booking.eventTitle}" is confirmed.`,
                actionUrl: recipientId === booking.musicianId ? "/musician/bookings" : "/organization/bookings",
              },
            }),
          ));
          const updated = await tx.bookingRequest.findUnique({
            where: { id: bookingId },
            include: bookingInclude,
          });
          return { updated, notifications, recipients };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      result.notifications.forEach((notification, index) => {
        this.chatGateway.notifyUser(result.recipients[index], notification);
      });
      if (!result.updated)
        throw new NotFoundException("Booking request not found.");
      return result.updated;
    } catch (reason) {
      if (
        reason instanceof Prisma.PrismaClientKnownRequestError &&
        reason.code === "P2034"
      ) {
        throw new ConflictException(
          "A concurrent booking confirmation conflicted with this request. Please retry.",
        );
      }
      throw reason;
    }
  }

  async cancel(userId: string, bookingId: string, reason: string) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { id: bookingId },
    });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (
      booking.organizationId &&
      userId !== booking.musicianId &&
      userId !== booking.requesterId
    ) {
      await this.assertOrganizationBookingPermission(
        userId,
        booking.organizationId,
      );
    }
    if (
      isOneOf(booking.status, [
        BookingStatus.Cancelled,
        BookingStatus.Declined,
        BookingStatus.Completed,
      ])
    ) {
      throw new ConflictException(
        "This booking cannot be cancelled in its current state.",
      );
    }
    const resolved = !isOneOf(booking.status, [
      BookingStatus.Confirmed,
      BookingStatus.InProgress,
      BookingStatus.CompletionPending,
    ]);
    const recipientId =
      userId === booking.musicianId ? booking.requesterId : booking.musicianId;
    const result = await this.prisma.$transaction(async (tx) => {
      const cancellation = await tx.bookingCancellation.create({
        data: {
          bookingId,
          actorId: userId,
          reason: reason.trim(),
          status: resolved ? "Accepted" : "Requested",
          resolvedAt: resolved ? new Date() : null,
        },
      });
      if (resolved) {
        const changed = await tx.bookingRequest.updateMany({
          where: { id: bookingId, status: booking.status },
          data: { status: BookingStatus.Cancelled },
        });
        if (changed.count !== 1)
          throw new ConflictException(
            "The booking changed while cancellation was being recorded.",
          );
        await tx.bookingStatusHistory.create({
          data: {
            bookingId,
            actorId: userId,
            fromStatus: booking.status,
            toStatus: BookingStatus.Cancelled,
            note: reason.trim(),
          },
        });
      }
      const notification = await tx.notification.create({
        data: {
          userId: recipientId,
          type: "BookingCancellation",
          content: resolved
            ? `Booking "${booking.eventTitle}" was cancelled.`
            : `A cancellation was requested for "${booking.eventTitle}".`,
          actionUrl: "/app/bookings",
        },
      });
      return { cancellation, notification };
    });
    this.chatGateway.notifyUser(recipientId, result.notification);
    return result.cancellation;
  }

  async respondToCancellation(userId: string, bookingId: string, accepted: boolean) {
    const booking = await this.prisma.bookingRequest.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (booking.organizationId && userId !== booking.musicianId && userId !== booking.requesterId) {
      await this.assertOrganizationBookingPermission(userId, booking.organizationId);
    }
    const cancellation = await this.prisma.bookingCancellation.findFirst({
      where: { bookingId, status: "Requested", actorId: { not: userId } },
      orderBy: { createdAt: "desc" },
    });
    if (!cancellation) throw new ConflictException("There is no cancellation request awaiting your response.");
    if (!isOneOf(booking.status, [BookingStatus.Confirmed, BookingStatus.InProgress, BookingStatus.CompletionPending])) {
      throw new ConflictException("This booking is no longer eligible for cancellation approval.");
    }
    const recipientId = cancellation.actorId;
    const result = await this.prisma.$transaction(async (tx) => {
      const updatedRequest = await tx.bookingCancellation.updateMany({
        where: { id: cancellation.id, status: "Requested" },
        data: { status: accepted ? "Accepted" : "Declined", resolvedAt: new Date() },
      });
      if (updatedRequest.count !== 1) throw new ConflictException("The cancellation request has already been answered.");
      if (accepted) {
        const changed = await tx.bookingRequest.updateMany({
          where: { id: bookingId, status: booking.status },
          data: { status: BookingStatus.Cancelled },
        });
        if (changed.count !== 1) throw new ConflictException("Booking status changed while resolving cancellation.");
        await tx.bookingStatusHistory.create({
          data: { bookingId, actorId: userId, fromStatus: booking.status, toStatus: BookingStatus.Cancelled, note: cancellation.reason },
        });
      }
      const notification = await tx.notification.create({
        data: { userId: recipientId, type: "BookingCancellation", content: `Your cancellation request was ${accepted ? "accepted" : "declined"}.`, actionUrl: "/app/bookings" },
      });
      return { notification };
    });
    this.chatGateway.notifyUser(recipientId, result.notification);
    return { status: accepted ? "Accepted" : "Declined" };
  }

  async reportCompletion(userId: string, bookingId: string, note?: string) {
    const booking = await this.prisma.bookingRequest.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (booking.organizationId && userId !== booking.musicianId && userId !== booking.requesterId) {
      await this.assertOrganizationBookingPermission(userId, booking.organizationId);
    }
    if (!isOneOf(booking.status, [BookingStatus.Confirmed, BookingStatus.InProgress])) {
      throw new ConflictException("Only a confirmed engagement can be reported complete.");
    }
    const recipientId = userId === booking.musicianId ? booking.requesterId : booking.musicianId;
    const result = await this.prisma.$transaction(async (tx) => {
      const completion = await tx.bookingCompletion.create({
        data: { bookingId, reporterId: userId, note: note?.trim() || null },
      });
      const changed = await tx.bookingRequest.updateMany({
        where: { id: bookingId, status: booking.status },
        data: { status: BookingStatus.CompletionPending },
      });
      if (changed.count !== 1) throw new ConflictException("Booking status changed while completion was reported.");
      await tx.bookingStatusHistory.create({
        data: { bookingId, actorId: userId, fromStatus: booking.status, toStatus: BookingStatus.CompletionPending, note: note?.trim() || "Performance completion reported." },
      });
      const notification = await tx.notification.create({
        data: { userId: recipientId, type: "BookingConfirmation", content: `Completion was reported for "${booking.eventTitle}". Please confirm or raise a concern.`, actionUrl: "/app/bookings" },
      });
      return { completion, notification };
    });
    this.chatGateway.notifyUser(recipientId, result.notification);
    return result.completion;
  }

  async respondToCompletion(userId: string, bookingId: string, accepted: boolean, note?: string) {
    const booking = await this.prisma.bookingRequest.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (booking.organizationId && userId !== booking.musicianId && userId !== booking.requesterId) {
      await this.assertOrganizationBookingPermission(userId, booking.organizationId);
    }
    if (booking.status !== BookingStatus.CompletionPending) {
      throw new ConflictException("This booking has no completion awaiting confirmation.");
    }
    const completion = await this.prisma.bookingCompletion.findFirst({
      where: { bookingId, status: "Pending", reporterId: { not: userId } },
      orderBy: { createdAt: "desc" },
    });
    if (!completion) throw new ForbiddenException("The reporter cannot confirm their own completion report.");
    const recipientId = completion.reporterId;
    const next = accepted ? BookingStatus.Completed : BookingStatus.Disputed;
    const result = await this.prisma.$transaction(async (tx) => {
      const report = await tx.bookingCompletion.updateMany({
        where: { id: completion.id, status: "Pending" },
        data: { status: accepted ? "Confirmed" : "ConcernReported", confirmedAt: accepted ? new Date() : null, note: note?.trim() || completion.note },
      });
      if (report.count !== 1) throw new ConflictException("This completion report has already been answered.");
      const changed = await tx.bookingRequest.updateMany({
        where: { id: bookingId, status: BookingStatus.CompletionPending },
        data: { status: next },
      });
      if (changed.count !== 1) throw new ConflictException("Booking status changed while completion was confirmed.");
      await tx.bookingStatusHistory.create({
        data: { bookingId, actorId: userId, fromStatus: BookingStatus.CompletionPending, toStatus: next, note: note?.trim() || null },
      });
      if (!accepted) {
        await tx.bookingDispute.create({
          data: {
            bookingId,
            reporterId: userId,
            category: "Performance",
            description: note?.trim() || "The other party raised a concern about the completion report.",
          },
        });
      }
      const notification = await tx.notification.create({
        data: { userId: recipientId, type: "BookingConfirmation", content: accepted ? `Completion for "${booking.eventTitle}" was confirmed.` : `A concern was raised about completion of "${booking.eventTitle}".`, actionUrl: "/app/bookings" },
      });
      return { notification };
    });
    this.chatGateway.notifyUser(recipientId, result.notification);
    return { status: next };
  }

  async reportDispute(userId: string, bookingId: string, category: string, description: string) {
    const booking = await this.prisma.bookingRequest.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (booking.organizationId && userId !== booking.musicianId && userId !== booking.requesterId) {
      await this.assertOrganizationBookingPermission(userId, booking.organizationId);
    }
    if (isOneOf(booking.status, [BookingStatus.Declined, BookingStatus.Completed, BookingStatus.Cancelled])) {
      throw new ConflictException("A dispute cannot be opened for this booking status.");
    }
    const recipientId = userId === booking.musicianId ? booking.requesterId : booking.musicianId;
    const result = await this.prisma.$transaction(async (tx) => {
      const dispute = await tx.bookingDispute.create({
        data: { bookingId, reporterId: userId, category, description: description.trim() },
      });
      const changed = await tx.bookingRequest.updateMany({
        where: { id: bookingId, status: booking.status },
        data: { status: BookingStatus.Disputed },
      });
      if (changed.count !== 1) throw new ConflictException("Booking status changed while dispute was being reported.");
      await tx.bookingStatusHistory.create({
        data: { bookingId, actorId: userId, fromStatus: booking.status, toStatus: BookingStatus.Disputed, note: `Dispute opened: ${category}` },
      });
      const notification = await tx.notification.create({
        data: { userId: recipientId, type: "BookingProposal", content: `A dispute was opened for "${booking.eventTitle}".`, actionUrl: "/app/bookings" },
      });
      return { dispute, notification };
    });
    this.chatGateway.notifyUser(recipientId, result.notification);
    return result.dispute;
  }

  async recordPayment(userId: string, bookingId: string, payload: { amount: number; currency?: string; method?: string; transactionReference?: string; notes?: string }) {
    const booking = await this.prisma.bookingRequest.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException("Booking request not found.");
    if (!booking.organizationId) throw new ForbiddenException("Payment records require an organization booking.");
    await this.assertOrganizationFinancePermission(userId, booking.organizationId);
    if (isOneOf(booking.status, [BookingStatus.Cancelled, BookingStatus.Declined])) {
      throw new ConflictException("Payments cannot be recorded for a cancelled or declined booking.");
    }
    if (payload.amount <= 0 || !Number.isFinite(payload.amount)) throw new BadRequestException("Payment amount must be greater than zero.");
    const currency = payload.currency?.trim().toUpperCase() || booking.currency;
    if (currency !== booking.currency) {
      throw new BadRequestException("Payment currency must match the agreed booking currency.");
    }
    try {
      const result = await this.prisma.$transaction(
        async (tx) => {
          const previous = await tx.bookingPayment.aggregate({
            where: { bookingId },
            _sum: { amount: true },
          });
          if (
            booking.budget !== null &&
            Number(previous._sum.amount ?? 0) + payload.amount >
              Number(booking.budget)
          ) {
            throw new BadRequestException(
              "Recorded payments cannot exceed the agreed compensation.",
            );
          }
          const payment = await tx.bookingPayment.create({
            data: {
              bookingId,
              recordedById: userId,
              amount: payload.amount,
              currency,
              status: BookingPaymentStatus.DepositPending,
              method: payload.method?.trim() || null,
              transactionReference:
                payload.transactionReference?.trim() || null,
              notes: payload.notes?.trim() || null,
            },
          });
          await tx.bookingRequest.update({
            where: { id: bookingId },
            data: { paymentStatus: BookingPaymentStatus.DepositPending },
          });
          const notification = await tx.notification.create({
            data: {
              userId: booking.musicianId,
              type: "BookingProposal",
              content: `A payment record was added for "${booking.eventTitle}". Acknowledge receipt only after funds are received.`,
              actionUrl: "/musician/bookings",
            },
          });
          return { payment, notification };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      this.chatGateway.notifyUser(booking.musicianId, result.notification);
      return result.payment;
    } catch (reason) {
      if (
        reason instanceof Prisma.PrismaClientKnownRequestError &&
        reason.code === "P2034"
      ) {
        throw new ConflictException(
          "A concurrent payment record conflicted with this request. Please retry.",
        );
      }
      throw reason;
    }
  }

  async acknowledgePayment(userId: string, bookingId: string, paymentId: string) {
    const booking = await this.prisma.bookingRequest.findUnique({ where: { id: bookingId } });
    if (!booking) throw new NotFoundException("Booking request not found.");
    if (booking.musicianId !== userId) throw new ForbiddenException("Only the musician can acknowledge receipt.");
    const payment = await this.prisma.bookingPayment.findFirst({ where: { id: paymentId, bookingId } });
    if (!payment || payment.status !== BookingPaymentStatus.DepositPending) {
      throw new ConflictException("This payment cannot be acknowledged.");
    }
    const result = await this.prisma.$transaction(
      async (tx) => {
        const changed = await tx.bookingPayment.updateMany({
          where: {
            id: paymentId,
            bookingId,
            status: BookingPaymentStatus.DepositPending,
          },
          data: {
            status: BookingPaymentStatus.DepositPaid,
            paidAt: new Date(),
          },
        });
        if (changed.count !== 1) {
          throw new ConflictException(
            "This payment has already been acknowledged.",
          );
        }
        const payments = await tx.bookingPayment.aggregate({
          where: { bookingId, status: BookingPaymentStatus.DepositPaid },
          _sum: { amount: true },
        });
        const paid = Number(payments._sum.amount ?? 0);
        const nextStatus =
          booking.budget !== null && paid >= Number(booking.budget)
            ? BookingPaymentStatus.FullyPaid
            : BookingPaymentStatus.PartiallyPaid;
        await tx.bookingRequest.update({
          where: { id: bookingId },
          data: { paymentStatus: nextStatus },
        });
        const notification = await tx.notification.create({
          data: {
            userId: booking.requesterId,
            type: "BookingProposal",
            content: `The musician acknowledged a payment for "${booking.eventTitle}".`,
            actionUrl: "/organization/bookings",
          },
        });
        return { nextStatus, notification };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    ).catch((reason: unknown) => {
      if (
        reason instanceof Prisma.PrismaClientKnownRequestError &&
        reason.code === "P2034"
      ) {
        throw new ConflictException(
          "A concurrent payment acknowledgement conflicted with this request. Please retry.",
        );
      }
      throw reason;
    });
    this.chatGateway.notifyUser(booking.requesterId, result.notification);
    return { status: result.nextStatus };
  }

  async submitReview(
    userId: string,
    bookingId: string,
    payload: {
      overallRating: number;
      professionalism?: number;
      communication?: number;
      punctuality?: number;
      performanceQuality?: number;
      feedback?: string;
    },
  ) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { id: bookingId },
    });
    if (!booking) throw new NotFoundException("Booking request not found.");
    await this.assertCanView(userId, booking);
    if (booking.status !== BookingStatus.Completed) {
      throw new ConflictException("Reviews can only be submitted after completion.");
    }
    const isOrganizationSide = Boolean(
      booking.organizationId &&
        (await this.isOrganizationMember(userId, booking.organizationId)),
    );
    if (isOrganizationSide && booking.organizationId) {
      await this.assertOrganizationBookingPermission(
        userId,
        booking.organizationId,
      );
    }
    const revieweeId = isOrganizationSide
      ? booking.musicianId
      : userId === booking.musicianId
        ? booking.requesterId
        : null;
    if (!revieweeId || revieweeId === userId) {
      throw new ForbiddenException("Only a booking participant can review the other party.");
    }
    if (await this.prisma.bookingReview.findUnique({
      where: { bookingId_reviewerId: { bookingId, reviewerId: userId } },
      select: { id: true },
    })) {
      throw new ConflictException("You have already reviewed this booking.");
    }
    try {
      return await this.prisma.bookingReview.create({
        data: {
          bookingId,
          reviewerId: userId,
          revieweeId,
          overallRating: payload.overallRating,
          professionalism: payload.professionalism,
          communication: payload.communication,
          punctuality: payload.punctuality,
          performanceQuality: payload.performanceQuality,
          feedback: payload.feedback?.trim() || null,
        },
      });
    } catch (reason) {
      if (
        reason instanceof Prisma.PrismaClientKnownRequestError &&
        reason.code === "P2002"
      ) {
        throw new ConflictException("You have already reviewed this booking.");
      }
      throw reason;
    }
  }

  private async assertOrganizationFinancePermission(userId: string, organizationId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { accountType: true },
    });
    if (!user || user.accountType !== "EventOrganizer") {
      throw new ForbiddenException("Only EventOrganizer accounts can manage booking payments.");
    }
    const organization = await this.prisma.organization.findFirst({
      where: {
        id: organizationId,
        isActive: true,
        OR: [
          { ownerId: userId },
          {
            members: {
              some: {
                userId,
                status: "Active",
                role: { in: ["Owner", "Admin", "FinanceManager", "FINANCE_MANAGER"] },
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    if (!organization) throw new ForbiddenException("You do not have finance permission for this organization.");
  }

  private async changeStatus(
    booking: {
      id: string;
      status: BookingStatus;
      eventTitle: string;
      requesterId: string;
      musicianId: string;
    },
    actorId: string,
    next: BookingStatus,
    note?: string,
  ) {
    const recipientId =
      actorId === booking.musicianId ? booking.requesterId : booking.musicianId;
    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.bookingRequest.updateMany({
        where: { id: booking.id, status: booking.status },
        data: { status: next, responseMessage: note?.trim() || null },
      });
      if (changed.count !== 1)
        throw new ConflictException(
          "The booking changed while your response was being saved.",
        );
      await tx.bookingStatusHistory.create({
        data: {
          bookingId: booking.id,
          actorId,
          fromStatus: booking.status,
          toStatus: next,
          note: note?.trim() || null,
        },
      });
      const notification = await tx.notification.create({
        data: {
          userId: recipientId,
          type: "BookingProposal",
          content: `The booking request for "${booking.eventTitle}" was declined.`,
          actionUrl: "/app/bookings",
        },
      });
      const updated = await tx.bookingRequest.findUnique({
        where: { id: booking.id },
        include: bookingInclude,
      });
      return { updated, notification };
    });
    if (!result.updated)
      throw new NotFoundException("Booking request not found.");
    return {
      booking: result.updated,
      notification: result.notification,
      recipientId,
    };
  }

  private async assertCanView(
    userId: string,
    booking: {
      requesterId: string;
      musicianId: string;
      organizationId?: string | null;
    },
  ) {
    if (booking.requesterId === userId || booking.musicianId === userId) return;
    if (
      booking.organizationId &&
      (await this.isOrganizationMember(userId, booking.organizationId))
    )
      return;
    throw new ForbiddenException("You do not have access to this booking.");
  }

  private async assertOrganizationBookingPermission(
    userId: string,
    organizationId: string,
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { accountType: true },
    });
    if (!user || user.accountType !== "EventOrganizer") {
      throw new ForbiddenException(
        "Only EventOrganizer accounts can manage organization bookings.",
      );
    }
    const organization = await this.prisma.organization.findFirst({
      where: {
        id: organizationId,
        isActive: true,
        OR: [
          { ownerId: userId },
          {
            members: {
              some: {
                userId,
                status: "Active",
                role: {
                  in: [
                    "Owner",
                    "Admin",
                    "Manager",
                    "BookingManager",
                    "BOOKING_MANAGER",
                  ],
                },
              },
            },
          },
        ],
      },
      select: { id: true },
    });
    if (!organization)
      throw new ForbiddenException(
        "You do not have booking permission for this organization.",
      );
  }

  private async isOrganizationMember(userId: string, organizationId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { accountType: true },
    });
    if (user?.accountType !== "EventOrganizer") return false;
    const organization = await this.prisma.organization.findFirst({
      where: {
        id: organizationId,
        isActive: true,
        OR: [
          { ownerId: userId },
          { members: { some: { userId, status: "Active" } } },
        ],
      },
      select: { id: true },
    });
    return Boolean(organization);
  }

  private toTerms(payload: {
    eventTitle: string;
    eventDate: string;
    description?: string;
    location?: string;
    budget?: number;
    currency?: string;
    startTime?: string;
    endTime?: string;
    venueName?: string;
    venueAddress?: string;
    transport?: string;
    accommodation?: string;
    technicalRequirements?: string;
  }): Prisma.InputJsonObject {
    const terms: Record<string, Prisma.InputJsonValue | null> = {
      eventTitle: payload.eventTitle,
      eventDate: payload.eventDate,
      currency: payload.currency ?? "RWF",
    };
    if (payload.description) terms.description = payload.description;
    if (payload.location) terms.location = payload.location;
    if (payload.budget !== undefined) terms.budget = payload.budget;
    if (payload.startTime) terms.startTime = payload.startTime;
    if (payload.endTime) terms.endTime = payload.endTime;
    if (payload.venueName) terms.venueName = payload.venueName;
    if (payload.venueAddress) terms.venueAddress = payload.venueAddress;
    if (payload.transport) terms.transport = payload.transport;
    if (payload.accommodation) terms.accommodation = payload.accommodation;
    if (payload.technicalRequirements)
      terms.technicalRequirements = payload.technicalRequirements;
    return terms;
  }

  private mergeTerms(
    booking: {
      title: string | null;
      eventTitle: string;
      eventDate: Date;
      startTime: Date | null;
      endTime: Date | null;
      description: string | null;
      location: string | null;
      venueName: string | null;
      venueAddress: string | null;
      district: string | null;
      durationMinutes: number | null;
      budget: Prisma.Decimal | null;
      currency: string;
      depositAmount: Prisma.Decimal | null;
      paymentDueDate: Date | null;
      transport: string | null;
      accommodation: string | null;
      technicalRequirements: string | null;
      dressCode: string | null;
      additionalRequirements: string | null;
      responseDeadline: Date | null;
    },
    changes: Record<string, string | number | boolean | null>,
  ) {
    const allowed = new Set([
      "title", "eventTitle", "eventDate", "startTime", "endTime",
      "description", "location", "venueName", "venueAddress", "district",
      "durationMinutes", "budget", "currency", "depositAmount",
      "paymentDueDate", "transport", "accommodation",
      "technicalRequirements", "dressCode", "additionalRequirements",
      "responseDeadline",
    ]);
    for (const [key, value] of Object.entries(changes)) {
      if (!allowed.has(key) || typeof value === "boolean") {
        throw new BadRequestException(`The ${key} booking term is invalid.`);
      }
    }
    if (!Object.keys(changes).length) {
      throw new BadRequestException("Provide at least one term to negotiate.");
    }

    const merged: Record<string, string | number | null> = {
      title: booking.title,
      eventTitle: booking.eventTitle,
      eventDate: booking.eventDate.toISOString(),
      startTime: booking.startTime?.toISOString() ?? null,
      endTime: booking.endTime?.toISOString() ?? null,
      description: booking.description,
      location: booking.location,
      venueName: booking.venueName,
      venueAddress: booking.venueAddress,
      district: booking.district,
      durationMinutes: booking.durationMinutes,
      budget: booking.budget === null ? null : Number(booking.budget),
      currency: booking.currency,
      depositAmount: booking.depositAmount === null ? null : Number(booking.depositAmount),
      paymentDueDate: booking.paymentDueDate?.toISOString() ?? null,
      transport: booking.transport,
      accommodation: booking.accommodation,
      technicalRequirements: booking.technicalRequirements,
      dressCode: booking.dressCode,
      additionalRequirements: booking.additionalRequirements,
      responseDeadline: booking.responseDeadline?.toISOString() ?? null,
    };
    Object.assign(merged, changes);
    if (typeof merged.eventTitle !== "string" || !merged.eventTitle.trim()) {
      throw new BadRequestException("Event title cannot be empty.");
    }
    if (typeof merged.eventDate !== "string" || !Number.isFinite(new Date(merged.eventDate).getTime())) {
      throw new BadRequestException("Enter a valid event date.");
    }
    if (new Date(merged.eventDate) <= new Date()) {
      throw new BadRequestException("The proposed engagement date must be in the future.");
    }
    if (typeof merged.currency !== "string" || !/^[A-Za-z]{3}$/.test(merged.currency)) {
      throw new BadRequestException("Currency must be a three-letter code.");
    }
    for (const key of ["budget", "depositAmount"] as const) {
      const amount = merged[key];
      if (amount !== null && (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0)) {
        throw new BadRequestException(`${key} must be a non-negative amount.`);
      }
    }
    if (merged.durationMinutes !== null && (typeof merged.durationMinutes !== "number" || !Number.isInteger(merged.durationMinutes) || merged.durationMinutes < 1 || merged.durationMinutes > 1440)) {
      throw new BadRequestException("Duration must be between 1 and 1440 minutes.");
    }
    const parseDate = (key: string) => {
      const value = merged[key];
      if (value === null) return null;
      if (typeof value !== "string" || !Number.isFinite(new Date(value).getTime())) {
        throw new BadRequestException(`Enter a valid ${key}.`);
      }
      return new Date(value);
    };
    const startTime = parseDate("startTime");
    const endTime = parseDate("endTime");
    if (startTime && endTime && endTime <= startTime) {
      throw new BadRequestException("The booking end time must be after its start time.");
    }
    const paymentDueDate = parseDate("paymentDueDate");
    const responseDeadline = parseDate("responseDeadline");
    const json: Record<string, Prisma.InputJsonValue | null> = {};
    for (const [key, value] of Object.entries(merged)) json[key] = value;
    const nullableString = (key: string) => {
      const value = merged[key];
      return typeof value === "string" ? value : null;
    };
    const nullableNumber = (key: "budget" | "depositAmount" | "durationMinutes") => {
      const value = merged[key];
      return typeof value === "number" ? value : null;
    };
    const update: Prisma.BookingRequestUpdateManyMutationInput = {
      title: nullableString("title"),
      eventTitle: merged.eventTitle,
      eventDate: new Date(merged.eventDate),
      startTime,
      endTime,
      description: nullableString("description"),
      location: nullableString("location"),
      venueName: nullableString("venueName"),
      venueAddress: nullableString("venueAddress"),
      district: nullableString("district"),
      durationMinutes: nullableNumber("durationMinutes"),
      budget: nullableNumber("budget"),
      currency: merged.currency.toUpperCase(),
      depositAmount: nullableNumber("depositAmount"),
      paymentDueDate,
      transport: nullableString("transport"),
      accommodation: nullableString("accommodation"),
      technicalRequirements: nullableString("technicalRequirements"),
      dressCode: nullableString("dressCode"),
      additionalRequirements: nullableString("additionalRequirements"),
      responseDeadline,
    };
    return { json, update };
  }

  async update(
    userId: string,
    bookingId: string,
    nextStatus: "Accepted" | "Declined" | "Cancelled" | "Completed",
    responseMessage?: string,
  ) {
    const booking = await this.prisma.bookingRequest.findUnique({
      where: { id: bookingId },
      include: bookingInclude,
    });
    if (!booking) {
      throw new NotFoundException("Booking request not found.");
    }
    if (booking.organizationId) {
      throw new ForbiddenException(
        "Organization bookings must use the dedicated booking action endpoints.",
      );
    }

    const isMusician = booking.musicianId === userId;
    const isRequester = booking.requesterId === userId;
    if (!isMusician && !isRequester) {
      throw new ForbiddenException(
        "You do not have access to this booking request.",
      );
    }

    const allowed =
      nextStatus === BookingStatus.Cancelled
        ? booking.status === BookingStatus.Pending ||
          booking.status === BookingStatus.Accepted
        : isMusician &&
          ((nextStatus === BookingStatus.Accepted &&
            booking.status === BookingStatus.Pending) ||
            (nextStatus === BookingStatus.Declined &&
              booking.status === BookingStatus.Pending) ||
            (nextStatus === BookingStatus.Completed &&
              booking.status === BookingStatus.Accepted));
    if (!allowed) {
      throw new ConflictException(
        "This booking request can no longer be updated that way.",
      );
    }

    const recipientId = isMusician ? booking.requesterId : booking.musicianId;
    const statusMessage =
      nextStatus === "Accepted"
        ? "accepted"
        : nextStatus === "Declined"
          ? "declined"
          : nextStatus === "Completed"
            ? "marked as completed"
            : "cancelled";
    const notificationType =
      nextStatus === "Cancelled"
        ? "BookingCancellation"
        : nextStatus === "Accepted"
          ? "BookingConfirmation"
          : "BookingProposal";
    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.bookingRequest.updateMany({
        where: { id: bookingId, status: booking.status },
        data: {
          status: nextStatus,
          responseMessage: responseMessage?.trim() || null,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException(
          "This booking request has already been updated.",
        );
      }
      await tx.bookingStatusHistory.create({
        data: {
          bookingId,
          actorId: userId,
          fromStatus: booking.status,
          toStatus: nextStatus,
          note: responseMessage?.trim() || null,
        },
      });
      const updated = await tx.bookingRequest.findUnique({
        where: { id: bookingId },
        include: bookingInclude,
      });
      if (!updated) {
        throw new NotFoundException("Booking request not found.");
      }
      const notification = await tx.notification.create({
        data: {
          userId: recipientId,
          type: notificationType,
          content: responseMessage?.trim()
            ? `Your booking request for "${booking.eventTitle}" was ${statusMessage}. ${responseMessage.trim()}`
            : `Your booking request for "${booking.eventTitle}" was ${statusMessage}.`,
          actionUrl: "/app/bookings",
        },
      });
      return { updated, notification };
    });
    this.chatGateway.notifyUser(recipientId, result.notification);
    return result.updated;
  }
}
