import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationEventStatus,
  ApplicationEventType,
  ApplicationOfferStatus,
  MusicOpportunityType,
  OpportunityApplicationStatus,
  OpportunityCategory,
  OpportunityPaymentType,
  OpportunityVisibility,
  Prisma,
  SkillLevel,
} from '@prisma/client';
import { ChatGateway } from '../chat/chat.gateway';
import { BookingsService } from '../bookings/bookings.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';

const userSummary = { id: true, fullName: true, username: true, avatarMediaId: true, avatarUrl: true } as const;
const opportunityInclude = {
  organizer: { select: userSummary },
  organization: { select: { id: true, name: true, type: true, logoUrl: true, location: true } },
  requiredInstruments: { include: { instrument: { select: { id: true, name: true } } } },
  requiredGenres: { include: { genre: { select: { id: true, name: true } } } },
  requiredRoles: { include: { profession: { select: { id: true, name: true } } } },
} satisfies Prisma.OpportunityInclude;
const managedOpportunityInclude = {
  ...opportunityInclude,
  _count: { select: { applications: true } },
  moderationHistory: {
    orderBy: { createdAt: 'desc' },
    include: { moderator: { select: { id: true, fullName: true } } },
  },
} satisfies Prisma.OpportunityInclude;
const isOneOf = <T>(value: T, candidates: readonly T[]) =>
  candidates.includes(value);

const applicationCandidateSelect = {
  ...userSummary,
  profile: {
    select: {
      stageName: true,
      headline: true,
      biography: true,
      experience: true,
      skillLevel: true,
      country: true,
      province: true,
      district: true,
      city: true,
      socialLinks: true,
    },
  },
  instruments: {
    include: {
      instrument: { select: { id: true, name: true } },
    },
  },
  professions: {
    include: {
      profession: { select: { id: true, name: true } },
    },
  },
  genres: {
    include: {
      genre: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.UserSelect;
const applicationDetailCandidateSelect = {
  ...applicationCandidateSelect,
  availability: true,
  portfolioItems: { orderBy: { sortOrder: 'asc' } },
  profileRates: true,
} satisfies Prisma.UserSelect;

type OpportunityInput = {
  title: string;
  description?: string;
  category?: OpportunityCategory;
  musicType?: MusicOpportunityType;
  visibility?: OpportunityVisibility;
  musiciansNeeded?: number;
  requiredExperience?: SkillLevel;
  requirements?: string;
  paymentType?: OpportunityPaymentType;
  location?: string;
  eventDate?: string;
  startTime?: string;
  endTime?: string;
  deadline?: string;
  budget?: number;
  currency?: string;
  status?: string;
  organizationId?: string;
  requiredInstrumentIds?: string[];
  requiredGenreIds?: string[];
  requiredRoleIds?: string[];
};
type ApplicationListFilters = {
  page?: string;
  pageSize?: string;
  q?: string;
  status?: OpportunityApplicationStatus;
  sort?: 'appliedAt' | 'name' | 'status';
  order?: 'asc' | 'desc';
};

@Injectable()
export class OpportunitiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly organizationsService: OrganizationsService,
    private readonly chatGateway: ChatGateway,
    private readonly bookingsService: BookingsService,
  ) {}

  async list() {
    return this.prisma.opportunity.findMany({
      where: {
        status: 'Open',
        visibility: OpportunityVisibility.Public,
        OR: [
          { organizationId: null },
          { organization: { is: { isActive: true, isPublished: true } } },
        ],
      },
      include: opportunityInclude,
      orderBy: { createdAt: 'desc' },
    });
  }

  async listManaged(userId: string) {
    const organizations = await this.prisma.organization.findMany({
      where: {
        OR: [
          { ownerId: userId },
          { members: { some: { userId, status: 'Active', role: { in: ['Owner', 'Admin', 'Manager'] } } } },
        ],
      },
      select: { id: true },
    });

    return this.prisma.opportunity.findMany({
      where: {
        OR: [
          { organizerId: userId },
          { organizationId: { in: organizations.map(({ id }) => id) } },
        ],
      },
      include: managedOpportunityInclude,
      orderBy: { updatedAt: 'desc' },
    });
  }

  async listPendingReview() {
    return this.prisma.opportunity.findMany({
      where: { status: 'PendingApproval' },
      include: managedOpportunityInclude,
      orderBy: { createdAt: 'asc' },
    });
  }

  async getManagedById(userId: string, opportunityId: string) {
    const opportunity = await this.prisma.opportunity.findUnique({
      where: { id: opportunityId },
      include: managedOpportunityInclude,
    });
    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }

    const canManage = opportunity.organizationId
      ? await this.organizationsService.canManage(userId, opportunity.organizationId)
      : opportunity.organizerId === userId;
    if (!canManage) {
      throw new ForbiddenException('You do not have permission to view this opportunity.');
    }

    return opportunity;
  }

  async getById(opportunityId: string) {
    const opportunity = await this.prisma.opportunity.findFirst({
      where: {
        id: opportunityId,
        status: 'Open',
        visibility: OpportunityVisibility.Public,
        OR: [
          { organizationId: null },
          { organization: { is: { isActive: true, isPublished: true } } },
        ],
      },
      include: opportunityInclude,
    });

    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }

    return opportunity;
  }

  async create(userId: string, payload: OpportunityInput) {
    if (payload.organizationId) {
      await this.organizationsService.assertCanPublish(userId, payload.organizationId);
    }

    await this.validateCatalogIds(
      payload.requiredInstrumentIds ?? [],
      payload.requiredGenreIds ?? [],
      payload.requiredRoleIds ?? [],
    );
    const trustedPublisher = await this.isVerifiedPublisher(userId, payload.organizationId);
    const status = payload.status === 'Draft'
      ? 'Draft'
      : trustedPublisher ? 'Open' : 'PendingApproval';
    const startTime = payload.startTime ? new Date(payload.startTime) : undefined;
    const endTime = payload.endTime ? new Date(payload.endTime) : undefined;
    if (startTime && endTime && endTime <= startTime) {
      throw new BadRequestException('The opportunity end time must be after its start time.');
    }

    return this.prisma.opportunity.create({
      data: {
        title: payload.title.trim(),
        description: payload.description?.trim() ?? null,
        organizerId: userId,
        organizationId: payload.organizationId ?? null,
        category: payload.category ?? OpportunityCategory.Other,
        musicType: payload.musicType ?? MusicOpportunityType.Both,
        visibility: payload.visibility ?? OpportunityVisibility.Public,
        musiciansNeeded: payload.musiciansNeeded ?? 1,
        requiredExperience: payload.requiredExperience,
        requirements: payload.requirements?.trim() || null,
        paymentType: payload.paymentType ?? OpportunityPaymentType.NotDisclosed,
        location: payload.location?.trim() ?? null,
        eventDate: payload.eventDate ? new Date(payload.eventDate) : null,
        startTime,
        endTime,
        deadline: payload.deadline ? new Date(payload.deadline) : null,
        budget: payload.budget !== undefined ? Number(payload.budget) : null,
        currency: payload.currency ?? 'RWF',
        status,
        requiredInstruments: {
          create: (payload.requiredInstrumentIds ?? []).map((instrumentId) => ({
            instrument: { connect: { id: instrumentId } },
          })),
        },
        requiredGenres: {
          create: (payload.requiredGenreIds ?? []).map((genreId) => ({
            genre: { connect: { id: genreId } },
          })),
        },
        requiredRoles: {
          create: (payload.requiredRoleIds ?? []).map((professionId) => ({
            profession: { connect: { id: professionId } },
          })),
        },
      },
      include: opportunityInclude,
    });
  }

  async update(userId: string, opportunityId: string, payload: Partial<OpportunityInput>) {
    const opportunity = await this.prisma.opportunity.findUnique({ where: { id: opportunityId } });
    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }
    const canManage = opportunity.organizationId
      ? await this.organizationsService.canManage(userId, opportunity.organizationId)
      : opportunity.organizerId === userId;
    if (!canManage) {
      throw new ForbiddenException('You do not have permission to update this opportunity.');
    }

    const startTime = payload.startTime ? new Date(payload.startTime) : opportunity.startTime;
    const endTime = payload.endTime ? new Date(payload.endTime) : opportunity.endTime;
    if (startTime && endTime && endTime <= startTime) {
      throw new BadRequestException('The opportunity end time must be after its start time.');
    }
    await this.validateCatalogIds(
      payload.requiredInstrumentIds ?? [],
      payload.requiredGenreIds ?? [],
      payload.requiredRoleIds ?? [],
    );
    if (payload.status && payload.status !== opportunity.status) {
      const allowedStatuses: Record<string, string[]> = {
        Draft: ['Draft', 'Open'],
        PendingApproval: ['PendingApproval', 'Draft', 'Open'],
        Rejected: ['Rejected', 'Draft', 'Open'],
        Open: ['Open', 'Paused', 'Closed', 'Filled', 'Cancelled'],
        Paused: ['Paused', 'Open', 'Closed', 'Cancelled'],
        Closed: ['Closed', 'Open', 'Cancelled'],
        Filled: ['Filled'],
        Cancelled: ['Cancelled'],
      };
      if (!allowedStatuses[opportunity.status]?.includes(payload.status)) {
        throw new ConflictException('This opportunity status cannot be changed that way.');
      }
      if (payload.status === 'Open' && !(await this.isVerifiedPublisher(userId, opportunity.organizationId))) {
        throw new ConflictException('Unverified publishers must submit this opportunity for review before it can be published.');
      }
    }

    const data: Prisma.OpportunityUpdateInput = {
      title: payload.title?.trim(),
      description: payload.description?.trim(),
      category: payload.category,
      musicType: payload.musicType,
      visibility: payload.visibility,
      musiciansNeeded: payload.musiciansNeeded,
      requiredExperience: payload.requiredExperience,
      requirements: payload.requirements?.trim(),
      paymentType: payload.paymentType,
      location: payload.location?.trim(),
      eventDate: payload.eventDate ? new Date(payload.eventDate) : undefined,
      startTime: payload.startTime ? new Date(payload.startTime) : undefined,
      endTime: payload.endTime ? new Date(payload.endTime) : undefined,
      deadline: payload.deadline ? new Date(payload.deadline) : undefined,
      budget: payload.budget !== undefined ? Number(payload.budget) : undefined,
      currency: payload.currency,
      status: payload.status,
    };

    if (payload.requiredInstrumentIds !== undefined) {
      data.requiredInstruments = {
        deleteMany: {},
        create: payload.requiredInstrumentIds.map((instrumentId) => ({
          instrument: { connect: { id: instrumentId } },
        })),
      };
    }
    if (payload.requiredGenreIds !== undefined) {
      data.requiredGenres = {
        deleteMany: {},
        create: payload.requiredGenreIds.map((genreId) => ({
          genre: { connect: { id: genreId } },
        })),
      };
    }
    if (payload.requiredRoleIds !== undefined) {
      data.requiredRoles = {
        deleteMany: {},
        create: payload.requiredRoleIds.map((professionId) => ({
          profession: { connect: { id: professionId } },
        })),
      };
    }

    return this.prisma.opportunity.update({
      where: { id: opportunityId },
      data,
      include: opportunityInclude,
    });
  }

  async submitForReview(userId: string, opportunityId: string) {
    const opportunity = await this.prisma.opportunity.findUnique({ where: { id: opportunityId } });
    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }
    const canManage = opportunity.organizationId
      ? await this.organizationsService.canManage(userId, opportunity.organizationId)
      : opportunity.organizerId === userId;
    if (!canManage) {
      throw new ForbiddenException('You do not have permission to submit this opportunity.');
    }
    if (!['Draft', 'Rejected'].includes(opportunity.status)) {
      throw new ConflictException('Only a draft or rejected opportunity can be submitted for review.');
    }

    const status = await this.isVerifiedPublisher(userId, opportunity.organizationId)
      ? 'Open'
      : 'PendingApproval';
    return this.prisma.opportunity.update({
      where: { id: opportunityId },
      data: { status },
      include: opportunityInclude,
    });
  }

  async review(
    moderatorId: string,
    opportunityId: string,
    decision: 'Approved' | 'Rejected',
    notes?: string,
  ) {
    const opportunity = await this.prisma.opportunity.findUnique({
      where: { id: opportunityId },
    });
    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }
    if (opportunity.status !== 'PendingApproval') {
      throw new ConflictException('Only opportunities awaiting review can be moderated.');
    }
    const status = decision === 'Approved' ? 'Open' : 'Rejected';
    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.opportunity.updateMany({
        where: { id: opportunityId, status: 'PendingApproval' },
        data: { status },
      });
      if (changed.count !== 1) {
        throw new ConflictException('This opportunity has already been reviewed.');
      }
      await tx.opportunityModerationHistory.create({
        data: { opportunityId, moderatorId, status, notes: notes?.trim() || null },
      });
      const updated = await tx.opportunity.findUnique({
        where: { id: opportunityId },
        include: managedOpportunityInclude,
      });
      if (!updated) {
        throw new NotFoundException('Opportunity not found.');
      }
      const notification = await tx.notification.create({
        data: {
          userId: opportunity.organizerId,
          type: 'Opportunity',
          content: notes?.trim()
            ? `Your opportunity "${opportunity.title}" was ${decision.toLowerCase()}. ${notes.trim()}`
            : `Your opportunity "${opportunity.title}" was ${decision.toLowerCase()}.`,
          actionUrl: `/app/opportunities/${opportunityId}`,
        },
      });
      return { updated, notification };
    });
    this.chatGateway.notifyUser(opportunity.organizerId, result.notification);
    return result.updated;
  }

  async scheduleApplicationEvent(
    organizerId: string,
    opportunityId: string,
    applicationId: string,
    payload: {
      type: ApplicationEventType;
      title: string;
      message?: string;
      scheduledAt: string;
      endsAt?: string;
      location?: string;
      meetingUrl?: string;
    },
  ) {
    await this.assertOpportunityManager(organizerId, opportunityId);
    const application = await this.prisma.opportunityApplication.findFirst({
      where: { id: applicationId, opportunityId },
      include: { applicant: { select: { id: true } } },
    });
    if (!application) throw new NotFoundException('Application not found.');
    if (isOneOf(application.status, [OpportunityApplicationStatus.Rejected, OpportunityApplicationStatus.Withdrawn, OpportunityApplicationStatus.OfferAccepted])) {
      throw new ConflictException('This application is no longer active in recruitment.');
    }
    const scheduledAt = new Date(payload.scheduledAt);
    const endsAt = payload.endsAt ? new Date(payload.endsAt) : null;
    if (!Number.isFinite(scheduledAt.getTime()) || scheduledAt <= new Date()) {
      throw new BadRequestException('Choose a future audition or interview time.');
    }
    if (endsAt && (!Number.isFinite(endsAt.getTime()) || endsAt <= scheduledAt)) {
      throw new BadRequestException('The event end time must be after its start time.');
    }
    const nextStatus = payload.type === ApplicationEventType.Audition
      ? OpportunityApplicationStatus.AuditionInvited
      : OpportunityApplicationStatus.InterviewInvited;
    const result = await this.prisma.$transaction(async (tx) => {
      const event = await tx.opportunityApplicationEvent.create({
        data: {
          applicationId,
          createdById: organizerId,
          type: payload.type,
          title: payload.title.trim(),
          message: payload.message?.trim() || null,
          scheduledAt,
          endsAt,
          location: payload.location?.trim() || null,
          meetingUrl: payload.meetingUrl?.trim() || null,
        },
      });
      if (application.status !== nextStatus) {
        await tx.opportunityApplication.update({
          where: { id: applicationId },
          data: { status: nextStatus },
        });
        await tx.opportunityApplicationActivity.create({
          data: {
            applicationId,
            actorId: organizerId,
            kind: `${payload.type}Invitation`,
            fromStatus: application.status,
            toStatus: nextStatus,
            message: `${payload.type} invitation sent: ${payload.title.trim()}`,
          },
        });
      } else {
        await tx.opportunityApplicationActivity.create({
          data: {
            applicationId,
            actorId: organizerId,
            kind: `${payload.type}Invitation`,
            message: `${payload.type} invitation sent: ${payload.title.trim()}`,
          },
        });
      }
      const notification = await tx.notification.create({
        data: {
          userId: application.applicant.id,
          type: 'ApplicationUpdate',
          content: `You have been invited to a ${payload.type.toLowerCase()} for an opportunity.`,
          actionUrl: `/app/applications/${applicationId}`,
        },
      });
      return { event, notification };
    });
    this.chatGateway.notifyUser(application.applicant.id, result.notification);
    return result.event;
  }

  async respondToApplicationEvent(
    applicantId: string,
    applicationId: string,
    eventId: string,
    status: 'Accepted' | 'Declined' | 'RescheduleRequested',
    response?: string,
  ) {
    const event = await this.prisma.opportunityApplicationEvent.findFirst({
      where: { id: eventId, applicationId, application: { applicantId } },
      include: {
        application: {
          include: { opportunity: { select: { id: true, organizerId: true, organizationId: true, title: true } } },
        },
      },
    });
    if (!event) throw new NotFoundException('Audition or interview invitation not found.');
    if (event.status !== ApplicationEventStatus.Invited) {
      throw new ConflictException('This invitation has already been answered.');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.opportunityApplicationEvent.updateMany({
        where: { id: eventId, applicationId, status: ApplicationEventStatus.Invited },
        data: { status, response: response?.trim() || null, respondedAt: new Date() },
      });
      if (updated.count !== 1) throw new ConflictException('This invitation has already been answered.');
      await tx.opportunityApplicationActivity.create({
        data: {
          applicationId,
          actorId: applicantId,
          kind: `${event.type}${status}`,
          message: response?.trim() || `Invitation ${status.toLowerCase()}.`,
        },
      });
      return { event: await tx.opportunityApplicationEvent.findUnique({ where: { id: eventId } }) };
    });
    await this.notifyOpportunityManagers(
      event.application.opportunity.id,
      `${event.application.applicantId} ${status.toLowerCase()} the ${event.type.toLowerCase()} invitation for "${event.application.opportunity.title}".`,
      `/organization/opportunities/${event.application.opportunity.id}/applications?applicationId=${applicationId}`,
    );
    return result.event;
  }

  async requestApplicationInformation(
    organizerId: string,
    opportunityId: string,
    applicationId: string,
    question: string,
    dueAt?: string,
  ) {
    await this.assertOpportunityManager(organizerId, opportunityId);
    const application = await this.prisma.opportunityApplication.findFirst({
      where: { id: applicationId, opportunityId },
      include: { applicant: { select: { id: true } } },
    });
    if (!application) throw new NotFoundException('Application not found.');
    if (isOneOf(application.status, [OpportunityApplicationStatus.Rejected, OpportunityApplicationStatus.Withdrawn, OpportunityApplicationStatus.OfferAccepted])) {
      throw new ConflictException('This application is no longer active in recruitment.');
    }
    if (await this.prisma.opportunityInformationRequest.findFirst({
      where: { applicationId, status: 'Pending' },
      select: { id: true },
    })) {
      throw new ConflictException('Respond to the pending information request before sending another.');
    }
    const dueDate = dueAt ? new Date(dueAt) : null;
    if (dueDate && (!Number.isFinite(dueDate.getTime()) || dueDate <= new Date())) {
      throw new BadRequestException('Choose a future response deadline.');
    }
    const request = await this.prisma.$transaction(async (tx) => {
      const created = await tx.opportunityInformationRequest.create({
        data: {
          applicationId,
          requestedById: organizerId,
          question: question.trim(),
          dueAt: dueDate,
          previousStatus: application.status,
        },
      });
      await tx.opportunityApplication.update({
        where: { id: applicationId },
        data: { status: OpportunityApplicationStatus.InformationRequested },
      });
      await tx.opportunityApplicationActivity.create({
        data: {
          applicationId,
          actorId: organizerId,
          kind: 'InformationRequested',
          fromStatus: application.status,
          toStatus: OpportunityApplicationStatus.InformationRequested,
          message: question.trim(),
        },
      });
      const notification = await tx.notification.create({
        data: {
          userId: application.applicant.id,
          type: 'ApplicationUpdate',
          content: 'The organization requested additional information for your application.',
          actionUrl: `/app/applications/${applicationId}`,
        },
      });
      return { created, notification };
    });
    this.chatGateway.notifyUser(application.applicant.id, request.notification);
    return request.created;
  }

  async respondToInformationRequest(
    applicantId: string,
    applicationId: string,
    requestId: string,
    answer: string,
  ) {
    const request = await this.prisma.opportunityInformationRequest.findFirst({
      where: { id: requestId, applicationId, application: { applicantId } },
      include: {
        application: {
          include: { opportunity: { select: { id: true, title: true } } },
        },
      },
    });
    if (!request) throw new NotFoundException('Information request not found.');
    if (request.status !== 'Pending') throw new ConflictException('This information request has already been answered.');
    const result = await this.prisma.$transaction(async (tx) => {
      const updatedRequest = await tx.opportunityInformationRequest.updateMany({
        where: { id: requestId, status: 'Pending' },
        data: { status: 'Responded', answer: answer.trim(), answeredAt: new Date() },
      });
      if (updatedRequest.count !== 1) throw new ConflictException('This information request has already been answered.');
      const otherPending = await tx.opportunityInformationRequest.count({
        where: { applicationId, status: 'Pending', id: { not: requestId } },
      });
      const application = await tx.opportunityApplication.findUnique({
        where: { id: applicationId },
        select: { status: true },
      });
      const restoreStatus = otherPending === 0 && application?.status === OpportunityApplicationStatus.InformationRequested
        ? request.previousStatus ?? OpportunityApplicationStatus.Shortlisted
        : application?.status;
      if (restoreStatus && restoreStatus !== application?.status) {
        await tx.opportunityApplication.update({
          where: { id: applicationId },
          data: { status: restoreStatus },
        });
        await tx.opportunityApplicationActivity.create({
          data: {
            applicationId,
            actorId: applicantId,
            kind: 'InformationProvided',
            fromStatus: OpportunityApplicationStatus.InformationRequested,
            toStatus: restoreStatus,
            message: 'Requested information was provided.',
          },
        });
      } else {
        await tx.opportunityApplicationActivity.create({
          data: {
            applicationId,
            actorId: applicantId,
            kind: 'InformationProvided',
            message: 'Requested information was provided.',
          },
        });
      }
      return { request: await tx.opportunityInformationRequest.findUnique({ where: { id: requestId } }) };
    });
    await this.notifyOpportunityManagers(
      request.application.opportunity.id,
      `A musician responded to an information request for "${request.application.opportunity.title}".`,
      `/organization/opportunities/${request.application.opportunity.id}/applications?applicationId=${applicationId}`,
    );
    return result.request;
  }

  async makeApplicationOffer(
    organizerId: string,
    opportunityId: string,
    applicationId: string,
    payload: { title: string; message?: string; amount?: number; currency?: string; terms?: string; eventDate?: string; expiresAt?: string },
  ) {
    await this.assertOpportunityManager(organizerId, opportunityId);
    const application = await this.prisma.opportunityApplication.findFirst({
      where: { id: applicationId, opportunityId },
      include: {
        applicant: { select: { id: true } },
        opportunity: { select: { currency: true, eventDate: true } },
      },
    });
    if (!application) throw new NotFoundException('Application not found.');
    if (isOneOf(application.status, [OpportunityApplicationStatus.Rejected, OpportunityApplicationStatus.Withdrawn, OpportunityApplicationStatus.OfferAccepted])) {
      throw new ConflictException('An offer cannot be made for this application status.');
    }
    if (payload.amount !== undefined && (!Number.isFinite(payload.amount) || payload.amount < 0)) {
      throw new BadRequestException('Offer amount must be a non-negative number.');
    }
    const eventDate = payload.eventDate ? new Date(payload.eventDate) : null;
    const expiresAt = payload.expiresAt ? new Date(payload.expiresAt) : null;
    if (eventDate && (!Number.isFinite(eventDate.getTime()) || eventDate <= new Date())) {
      throw new BadRequestException('Choose a future event date for the offer.');
    }
    if (!eventDate && (!application.opportunity.eventDate || application.opportunity.eventDate <= new Date())) {
      throw new BadRequestException('A future opportunity date is required before making an offer.');
    }
    if (expiresAt && (!Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date())) {
      throw new BadRequestException('Choose a future offer expiry date.');
    }
    if (await this.prisma.opportunityApplicationOffer.findFirst({
      where: { applicationId, status: ApplicationOfferStatus.Pending },
      select: { id: true },
    })) {
      throw new ConflictException('Resolve the pending offer before sending another.');
    }
    const latest = await this.prisma.opportunityApplicationOffer.findFirst({
      where: { applicationId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const version = (latest?.version ?? 0) + 1;
    const result = await this.prisma.$transaction(async (tx) => {
      const offer = await tx.opportunityApplicationOffer.create({
        data: {
          applicationId,
          createdById: organizerId,
          version,
          title: payload.title.trim(),
          message: payload.message?.trim() || null,
          amount: payload.amount,
          currency: payload.currency?.trim().toUpperCase() || application.opportunity.currency,
          terms: payload.terms?.trim() || null,
          eventDate,
          expiresAt,
        },
      });
      await tx.opportunityApplication.update({
        where: { id: applicationId },
        data: { status: OpportunityApplicationStatus.OfferExtended },
      });
      await tx.opportunityApplicationActivity.create({
        data: {
          applicationId,
          actorId: organizerId,
          kind: 'OfferExtended',
          fromStatus: application.status,
          toStatus: OpportunityApplicationStatus.OfferExtended,
          message: `Offer ${version} sent: ${payload.title.trim()}`,
        },
      });
      const notification = await tx.notification.create({
        data: {
          userId: application.applicant.id,
          type: 'ApplicationUpdate',
          content: `You received an offer for "${payload.title.trim()}".`,
          actionUrl: `/app/applications/${applicationId}`,
        },
      });
      return { offer, notification };
    });
    this.chatGateway.notifyUser(application.applicant.id, result.notification);
    return result.offer;
  }

  async respondToApplicationOffer(
    applicantId: string,
    applicationId: string,
    offerId: string,
    accepted: boolean,
    response?: string,
  ) {
    const offer = await this.prisma.opportunityApplicationOffer.findFirst({
      where: {
        id: offerId,
        applicationId,
        application: { applicantId },
        status: ApplicationOfferStatus.Pending,
      },
      include: {
        application: {
          include: {
            opportunity: {
              select: { id: true, title: true, organizationId: true, eventDate: true, budget: true, currency: true, description: true },
            },
          },
        },
      },
    });
    if (!offer) throw new NotFoundException('Pending offer not found.');
    if (offer.expiresAt && offer.expiresAt <= new Date()) {
      await this.prisma.opportunityApplicationOffer.update({
        where: { id: offerId },
        data: { status: ApplicationOfferStatus.Expired },
      });
      throw new ConflictException('This offer has expired.');
    }
    let booking: { id: string; reference: string | null; status: string } | null = null;
    if (accepted) {
      const existingBooking = await this.prisma.bookingRequest.findUnique({
        where: { applicationId },
        select: { id: true, reference: true, status: true },
      });
      if (existingBooking) {
        booking = existingBooking;
      } else {
        try {
          const created = await this.bookingsService.offerApplication(
            offer.createdById,
            offer.application.opportunity.id,
            {
              applicationId,
              eventDate: offer.eventDate?.toISOString() ?? offer.application.opportunity.eventDate?.toISOString(),
              budget: offer.amount === null ? undefined : Number(offer.amount),
              currency: offer.currency,
              description: [offer.message, offer.terms].filter(Boolean).join('\n\n') || offer.application.opportunity.description || undefined,
            },
          );
          booking = { id: created.id, reference: created.reference, status: created.status };
        } catch (reason) {
          const recovered = await this.prisma.bookingRequest.findUnique({
            where: { applicationId },
            select: { id: true, reference: true, status: true },
          });
          if (!recovered) throw reason;
          booking = recovered;
        }
      }
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const updatedOffer = await tx.opportunityApplicationOffer.updateMany({
        where: { id: offerId, status: ApplicationOfferStatus.Pending },
        data: {
          status: accepted ? ApplicationOfferStatus.BookingCreated : ApplicationOfferStatus.Declined,
          response: response?.trim() || null,
          respondedAt: new Date(),
          bookingId: booking?.id,
        },
      });
      if (updatedOffer.count !== 1) throw new ConflictException('This offer has already been answered.');
      const updatedApplication = await tx.opportunityApplication.findUnique({
        where: { id: applicationId },
        select: { status: true },
      });
      const nextStatus = accepted ? OpportunityApplicationStatus.Accepted : OpportunityApplicationStatus.OfferDeclined;
      if (updatedApplication && updatedApplication.status !== nextStatus) {
        await tx.opportunityApplication.update({
          where: { id: applicationId },
          data: { status: nextStatus, reviewMessage: accepted ? 'Offer accepted; booking terms are ready.' : response?.trim() || null },
        });
      }
      if (updatedApplication) {
        await tx.opportunityApplicationActivity.create({
          data: {
            applicationId,
            actorId: applicantId,
            kind: accepted ? 'OfferAccepted' : 'OfferDeclined',
            fromStatus: updatedApplication.status,
            toStatus: nextStatus,
            message: response?.trim() || (accepted ? 'Offer accepted.' : 'Offer declined.'),
          },
        });
      }
      return { offer: await tx.opportunityApplicationOffer.findUnique({ where: { id: offerId } }) };
    });
    await this.notifyOpportunityManagers(
      offer.application.opportunity.id,
      accepted
        ? `A musician accepted an offer for "${offer.application.opportunity.title}". A booking request is ready.`
        : `A musician declined an offer for "${offer.application.opportunity.title}".`,
      accepted && booking
        ? `/organization/bookings/${booking.id}`
        : `/organization/opportunities/${offer.application.opportunity.id}/applications?applicationId=${applicationId}`,
    );
    return result.offer;
  }

  private async notifyOpportunityManagers(opportunityId: string, content: string, actionUrl: string) {
    const opportunity = await this.prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: {
        organizerId: true,
        organization: {
          select: {
            ownerId: true,
            members: { where: { status: 'Active' }, select: { userId: true } },
          },
        },
      },
    });
    if (!opportunity) throw new NotFoundException('Opportunity not found.');
    const recipientIds = [...new Set([
      opportunity.organizerId,
      opportunity.organization?.ownerId,
      ...(opportunity.organization?.members.map(({ userId }) => userId) ?? []),
    ].filter((id): id is string => Boolean(id)))];
    const notifications = await this.prisma.$transaction((tx) =>
      Promise.all(recipientIds.map((userId) =>
        tx.notification.create({
          data: { userId, type: 'ApplicationUpdate', content, actionUrl },
        }),
      )),
    );
    notifications.forEach((notification, index) => {
      this.chatGateway.notifyUser(recipientIds[index], notification);
    });
  }

  private async isVerifiedPublisher(userId: string, organizationId?: string | null) {
    if (organizationId) {
      const verification = await this.prisma.organizationVerification.findFirst({
        where: { organizationId, status: 'Approved' },
        select: { id: true },
      });
      return Boolean(verification);
    }

    const verification = await this.prisma.verificationRecord.findFirst({
      where: { userId, status: 'Approved' },
      select: { id: true },
    });
    return Boolean(verification);
  }

  private async validateCatalogIds(
    instrumentIds: string[],
    genreIds: string[],
    professionIds: string[],
  ) {
    const [instrumentCount, genreCount, professionCount] = await Promise.all([
      instrumentIds.length
        ? this.prisma.instrument.count({ where: { id: { in: instrumentIds }, isActive: true } })
        : 0,
      genreIds.length
        ? this.prisma.genre.count({ where: { id: { in: genreIds }, isActive: true } })
        : 0,
      professionIds.length
        ? this.prisma.profession.count({ where: { id: { in: professionIds }, isActive: true } })
        : 0,
    ]);
    if (instrumentCount !== instrumentIds.length || genreCount !== genreIds.length || professionCount !== professionIds.length) {
      throw new BadRequestException('One or more selected opportunity requirements are unavailable.');
    }
  }

  async remove(userId: string, opportunityId: string) {
    const opportunity = await this.prisma.opportunity.findUnique({ where: { id: opportunityId } });
    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }
    const canManage = opportunity.organizationId
      ? await this.organizationsService.canManage(userId, opportunity.organizationId)
      : opportunity.organizerId === userId;
    if (!canManage) {
      throw new ForbiddenException('You do not have permission to delete this opportunity.');
    }

    await this.prisma.opportunity.delete({ where: { id: opportunityId } });
    return { success: true };
  }

  async getApplication(applicantId: string, opportunityId: string) {
    const opportunity = await this.prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { id: true },
    });
    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }

    return this.prisma.opportunityApplication.findUnique({
      where: { opportunityId_applicantId: { opportunityId, applicantId } },
    });
  }

  async apply(applicantId: string, opportunityId: string, payload: { coverLetter?: string }) {
    const opportunity = await this.prisma.opportunity.findFirst({
      where: {
        id: opportunityId,
        status: 'Open',
        visibility: OpportunityVisibility.Public,
        OR: [
          { organizationId: null },
          { organization: { is: { isActive: true, isPublished: true } } },
        ],
      },
      include: {
        organization: {
          select: {
            ownerId: true,
            members: { where: { status: 'Active' }, select: { userId: true } },
          },
        },
      },
    });
    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }
    if (opportunity.organizerId === applicantId ||
      (opportunity.organizationId && await this.organizationsService.canManage(applicantId, opportunity.organizationId))) {
      throw new ConflictException('You cannot apply to your own opportunity.');
    }
    if (opportunity.deadline && opportunity.deadline < new Date()) {
      throw new ConflictException('The application deadline has passed.');
    }

    const existing = await this.prisma.opportunityApplication.findUnique({
      where: { opportunityId_applicantId: { opportunityId, applicantId } },
    });
    if (existing && existing.status !== OpportunityApplicationStatus.Withdrawn) {
      throw new ConflictException('You have already applied to this opportunity.');
    }

    const recipientIds = [...new Set([
      opportunity.organizerId,
      opportunity.organization?.ownerId,
      ...(opportunity.organization?.members.map(({ userId }) => userId) ?? []),
    ].filter((id): id is string => Boolean(id) && id !== applicantId))];
    const result = await this.prisma.$transaction(async (tx) => {
      const applicant = await tx.user.findUnique({
        where: { id: applicantId },
        select: { fullName: true, accountType: true, status: true, deletedAt: true },
      });
      if (!applicant) {
        throw new NotFoundException('Applicant not found.');
      }
      if (applicant.accountType !== 'Musician' || applicant.status !== 'Active' || applicant.deletedAt) {
        throw new ForbiddenException('An active musician account is required to apply.');
      }

      const created = existing
        ? await tx.opportunityApplication.update({
            where: { id: existing.id },
            data: {
              coverLetter: payload.coverLetter?.trim() || null,
              reviewMessage: null,
              status: OpportunityApplicationStatus.Pending,
              appliedAt: new Date(),
            },
          })
        : await tx.opportunityApplication.create({
            data: {
              opportunityId,
              applicantId,
              coverLetter: payload.coverLetter?.trim() || null,
            },
          });
      await tx.opportunityApplicationActivity.create({
        data: {
          applicationId: created.id,
          actorId: applicantId,
          kind: existing ? 'ApplicationResubmitted' : 'ApplicationCreated',
          fromStatus: existing?.status ?? null,
          toStatus: OpportunityApplicationStatus.Pending,
          message: existing
            ? 'The musician resubmitted this application.'
            : 'Application submitted.',
        },
      });
      const notifications = await Promise.all(recipientIds.map((userId) =>
        tx.notification.create({
          data: {
            userId,
            type: 'ApplicationReceived',
            content: `${applicant.fullName} applied to "${opportunity.title}".`,
            actionUrl: `/organization/opportunities/${opportunityId}/applications`,
          },
        }),
      ));
      return { application: created, notifications };
    });
    result.notifications.forEach((notification, index) => {
      this.chatGateway.notifyUser(recipientIds[index], notification);
    });
    return result.application;
  }

  async withdrawApplication(applicantId: string, opportunityId: string) {
    const application = await this.prisma.opportunityApplication.findUnique({
      where: { opportunityId_applicantId: { opportunityId, applicantId } },
      include: {
        opportunity: { select: { organizerId: true, title: true } },
        applicant: { select: { fullName: true } },
      },
    });
    if (!application) {
      throw new NotFoundException('Application not found.');
    }
    if (isOneOf(application.status, [
      OpportunityApplicationStatus.Withdrawn,
      OpportunityApplicationStatus.Rejected,
      OpportunityApplicationStatus.Accepted,
      OpportunityApplicationStatus.OfferAccepted,
    ])) {
      throw new ConflictException('This application can no longer be withdrawn.');
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.opportunityApplication.updateMany({
        where: { id: application.id, status: OpportunityApplicationStatus.Pending },
        data: { status: OpportunityApplicationStatus.Withdrawn },
      });
      if (changed.count !== 1) {
        throw new ConflictException('This application has already been updated.');
      }
      await tx.opportunityApplicationActivity.create({
        data: {
          applicationId: application.id,
          actorId: applicantId,
          kind: 'ApplicationWithdrawn',
          fromStatus: application.status,
          toStatus: OpportunityApplicationStatus.Withdrawn,
          message: 'The musician withdrew this application.',
        },
      });
      const updated = await tx.opportunityApplication.findUnique({
        where: { id: application.id },
      });
      if (!updated) {
        throw new NotFoundException('Application not found.');
      }
      const notification = await tx.notification.create({
        data: {
          userId: application.opportunity.organizerId,
          type: 'ApplicationUpdate',
          content: `${application.applicant.fullName} withdrew their application for "${application.opportunity.title}".`,
          actionUrl: `/app/opportunities/${opportunityId}`,
        },
      });
      return { updated, notification };
    });
    this.chatGateway.notifyUser(application.opportunity.organizerId, result.notification);
    return result.updated;
  }

  async listApplications(
    organizerId: string,
    opportunityId: string,
    filters: ApplicationListFilters = {},
  ) {
    await this.assertOpportunityManager(organizerId, opportunityId);
    const opportunity = await this.prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { id: true, organizerId: true, organizationId: true },
    });
    if (!opportunity) {
      throw new NotFoundException('Opportunity not found.');
    }
    const page = Math.max(1, Number.parseInt(filters.page ?? '1', 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(filters.pageSize ?? '25', 10) || 25));
    const where: Prisma.OpportunityApplicationWhereInput = {
      opportunityId,
      status: filters.status ?? { not: OpportunityApplicationStatus.Withdrawn },
    };
    const search = filters.q?.trim();
    if (search) {
      where.applicant = {
        is: {
          OR: [
            { fullName: { contains: search, mode: 'insensitive' } },
            { username: { contains: search, mode: 'insensitive' } },
            { profile: { is: { stageName: { contains: search, mode: 'insensitive' } } } },
          ],
        },
      };
    }
    const order = filters.order === 'asc' ? 'asc' : 'desc';
    const orderBy: Prisma.OpportunityApplicationOrderByWithRelationInput =
      filters.sort === 'name'
        ? { applicant: { fullName: order } }
        : filters.sort === 'status'
          ? { status: order }
          : { appliedAt: order };
    const [items, total] = await Promise.all([
      this.prisma.opportunityApplication.findMany({
        where,
        include: {
          applicant: { select: applicationCandidateSelect },
          events: { orderBy: { scheduledAt: 'asc' } },
          informationRequests: { where: { status: 'Pending' }, orderBy: { createdAt: 'desc' } },
          offers: { where: { status: ApplicationOfferStatus.Pending }, orderBy: { createdAt: 'desc' } },
        },
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.opportunityApplication.count({ where }),
    ]);
    if (!filters.page && !filters.pageSize && !filters.q && !filters.status && !filters.sort && !filters.order) {
      return items;
    }
    return {
      items,
      total,
      page,
      pageSize,
      totalPages: Math.ceil(total / pageSize),
      hasNextPage: page * pageSize < total,
    };
  }

  async getManagedApplication(userId: string, opportunityId: string, applicationId: string) {
    await this.assertOpportunityManager(userId, opportunityId);
    const application = await this.prisma.opportunityApplication.findFirst({
      where: { id: applicationId, opportunityId },
      include: {
        applicant: { select: applicationDetailCandidateSelect },
        opportunity: { include: opportunityInclude },
        recruiterNotes: {
          orderBy: { createdAt: 'desc' },
          include: { author: { select: { id: true, fullName: true } } },
        },
        activities: {
          orderBy: { createdAt: 'asc' },
          where: { visibleToApplicant: true },
          include: { actor: { select: { id: true, fullName: true } } },
        },
        events: { orderBy: { scheduledAt: 'asc' } },
        informationRequests: { orderBy: { createdAt: 'desc' } },
        offers: { orderBy: { version: 'desc' } },
        bookings: { select: { id: true, reference: true, status: true } },
      },
    });
    if (!application) throw new NotFoundException('Application not found.');
    return application;
  }

  async getMyApplicationDetail(applicantId: string, applicationId: string) {
    const application = await this.prisma.opportunityApplication.findFirst({
      where: { id: applicationId, applicantId },
      include: {
        opportunity: {
          include: {
            ...opportunityInclude,
            organizer: { select: userSummary },
          },
        },
        activities: {
          where: { visibleToApplicant: true },
          orderBy: { createdAt: 'asc' },
          include: { actor: { select: { id: true, fullName: true } } },
        },
        events: { orderBy: { scheduledAt: 'asc' } },
        informationRequests: { orderBy: { createdAt: 'desc' } },
        offers: { orderBy: { version: 'desc' } },
        bookings: { select: { id: true, reference: true, status: true } },
      },
    });
    if (!application) throw new NotFoundException('Application not found.');
    return application;
  }

  async applicationSummary(organizerId: string, opportunityId: string) {
    await this.assertOpportunityManager(organizerId, opportunityId);
    const [grouped, total, upcomingEvents, pendingOffers, pendingRequests] = await Promise.all([
      this.prisma.opportunityApplication.groupBy({
        by: ['status'],
        where: { opportunityId },
        _count: { _all: true },
      }),
      this.prisma.opportunityApplication.count({ where: { opportunityId } }),
      this.prisma.opportunityApplicationEvent.count({
        where: {
          application: { opportunityId },
          status: { in: [ApplicationEventStatus.Invited, ApplicationEventStatus.Accepted] },
          scheduledAt: { gte: new Date() },
        },
      }),
      this.prisma.opportunityApplicationOffer.count({
        where: { application: { opportunityId }, status: ApplicationOfferStatus.Pending },
      }),
      this.prisma.opportunityInformationRequest.count({
        where: { application: { opportunityId }, status: 'Pending' },
      }),
    ]);
    const counts = Object.fromEntries(grouped.map(({ status, _count }) => [status, _count._all]));
    return {
      total,
      new: counts.Pending ?? 0,
      reviewed: counts.Reviewed ?? 0,
      shortlisted: counts.Shortlisted ?? 0,
      auditionInvited: counts.AuditionInvited ?? 0,
      interviewInvited: counts.InterviewInvited ?? 0,
      informationRequested: counts.InformationRequested ?? 0,
      offersPending: pendingOffers,
      offersAccepted: counts.OfferAccepted ?? 0,
      accepted: counts.Accepted ?? 0,
      rejected: counts.Rejected ?? 0,
      withdrawn: counts.Withdrawn ?? 0,
      upcomingEvents,
      pendingInformationRequests: pendingRequests,
      byStatus: counts,
    };
  }

  async listApplicationNotes(userId: string, opportunityId: string, applicationId: string) {
    await this.assertOpportunityManager(userId, opportunityId);
    const applicationExists = await this.prisma.opportunityApplication.findFirst({
      where: { id: applicationId, opportunityId },
      select: { id: true },
    });
    if (!applicationExists) throw new NotFoundException('Application not found.');
    return this.prisma.opportunityApplicationNote.findMany({
      where: { applicationId },
      orderBy: { createdAt: 'desc' },
      include: { author: { select: { id: true, fullName: true } } },
    });
  }

  async addApplicationNote(userId: string, opportunityId: string, applicationId: string, content: string) {
    await this.assertOpportunityManager(userId, opportunityId);
    const application = await this.prisma.opportunityApplication.findFirst({
      where: { id: applicationId, opportunityId },
      select: { id: true },
    });
    if (!application) throw new NotFoundException('Application not found.');
    return this.prisma.$transaction(async (tx) => {
      const note = await tx.opportunityApplicationNote.create({
        data: { applicationId, authorId: userId, content: content.trim() },
        include: { author: { select: { id: true, fullName: true } } },
      });
      await tx.opportunityApplicationActivity.create({
        data: {
          applicationId,
          actorId: userId,
          kind: 'RecruiterNote',
          message: 'A private recruiter note was added.',
          visibleToApplicant: false,
        },
      });
      return note;
    });
  }

  private async assertOpportunityManager(userId: string, opportunityId: string) {
    const opportunity = await this.prisma.opportunity.findUnique({
      where: { id: opportunityId },
      select: { organizerId: true, organizationId: true },
    });
    if (!opportunity) throw new NotFoundException('Opportunity not found.');
    if (opportunity.organizationId) {
      await this.organizationsService.assertCanManage(userId, opportunity.organizationId);
    } else if (opportunity.organizerId !== userId) {
      throw new ForbiddenException('Only the opportunity organizer can manage applications.');
    }
    return opportunity;
  }

  async listMyApplications(applicantId: string) {
    return this.prisma.opportunityApplication.findMany({
      where: { applicantId },
      include: {
        activities: {
          where: { visibleToApplicant: true },
          orderBy: { createdAt: 'asc' },
        },
        events: { orderBy: { scheduledAt: 'asc' } },
        informationRequests: { orderBy: { createdAt: 'desc' } },
        offers: { orderBy: { version: 'desc' } },
        bookings: { select: { id: true, reference: true, status: true } },
        opportunity: {
          select: {
            id: true,
            title: true,
            status: true,
            eventDate: true,
            location: true,
            organizer: { select: userSummary },
            organization: { select: { id: true, name: true } },
          },
        },
      },
      orderBy: { appliedAt: 'desc' },
    });
  }

  async updateApplication(
    organizerId: string,
    opportunityId: string,
    applicationId: string,
    status: OpportunityApplicationStatus,
    reviewMessage?: string,
  ) {
    const application = await this.prisma.opportunityApplication.findFirst({
      where: { id: applicationId, opportunityId },
      include: { opportunity: { select: { organizerId: true, organizationId: true, title: true } } },
    });
    if (!application) {
      throw new NotFoundException('Application not found.');
    }
    await this.assertOpportunityManager(organizerId, opportunityId);
    const transitions: Partial<Record<OpportunityApplicationStatus, OpportunityApplicationStatus[]>> = {
      Pending: [OpportunityApplicationStatus.Reviewed, OpportunityApplicationStatus.Shortlisted, OpportunityApplicationStatus.Accepted, OpportunityApplicationStatus.Rejected],
      Reviewed: [OpportunityApplicationStatus.Shortlisted, OpportunityApplicationStatus.Accepted, OpportunityApplicationStatus.Rejected],
      Shortlisted: [OpportunityApplicationStatus.Accepted, OpportunityApplicationStatus.Rejected],
      AuditionInvited: [OpportunityApplicationStatus.Shortlisted, OpportunityApplicationStatus.Accepted, OpportunityApplicationStatus.Rejected],
      InterviewInvited: [OpportunityApplicationStatus.Shortlisted, OpportunityApplicationStatus.Accepted, OpportunityApplicationStatus.Rejected],
      InformationRequested: [OpportunityApplicationStatus.Shortlisted, OpportunityApplicationStatus.Accepted, OpportunityApplicationStatus.Rejected],
      OfferDeclined: [OpportunityApplicationStatus.Shortlisted, OpportunityApplicationStatus.Rejected],
    };
    if (!transitions[application.status]?.includes(status)) {
      throw new ConflictException(`An application cannot move from ${application.status} to ${status}.`);
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.opportunityApplication.updateMany({
        where: { id: applicationId, status: application.status },
        data: { status, reviewMessage: reviewMessage?.trim() || null },
      });
      if (changed.count !== 1) {
        throw new ConflictException('This application has already been reviewed.');
      }
      await tx.opportunityApplicationActivity.create({
        data: {
          applicationId,
          actorId: organizerId,
          kind: 'StatusChanged',
          fromStatus: application.status,
          toStatus: status,
          message: reviewMessage?.trim() || `Application moved to ${status}.`,
        },
      });
      const updated = await tx.opportunityApplication.findUnique({
        where: { id: applicationId },
        include: {
          applicant: { select: applicationCandidateSelect },
          events: { orderBy: { scheduledAt: 'asc' } },
        },
      });
      if (!updated) {
        throw new NotFoundException('Application not found.');
      }
      const notification = await tx.notification.create({
        data: {
          userId: application.applicantId,
          type: 'ApplicationUpdate',
          content: reviewMessage?.trim()
            ? `Your application for "${application.opportunity.title}" was ${status.toLowerCase()}. ${reviewMessage.trim()}`
            : `Your application for "${application.opportunity.title}" was ${status.toLowerCase()}.`,
          actionUrl: `/app/applications/${applicationId}`,
        },
      });
      return { updated, notification };
    });
    this.chatGateway.notifyUser(application.applicantId, result.notification);
    return result.updated;
  }
}
