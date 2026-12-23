import { Injectable, NotFoundException } from '@nestjs/common';
import { OpportunityVisibility, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PublicDiscoveryService {
  constructor(private readonly prisma: PrismaService) {}

  async listMusicians(filters: { search?: string; location?: string; instrument?: string }) {
    const search = filters.search?.trim();
    const location = filters.location?.trim();
    const instrument = filters.instrument?.trim();
    const conditions: Prisma.MusicianProfileWhereInput[] = [];
    if (search) conditions.push({
      OR: [
        { stageName: { contains: search, mode: 'insensitive' } },
        { headline: { contains: search, mode: 'insensitive' } },
        { city: { contains: search, mode: 'insensitive' } },
        { user: { is: { fullName: { contains: search, mode: 'insensitive' } } } },
      ],
    });
    if (location) conditions.push({
      OR: [
        { city: { contains: location, mode: 'insensitive' } },
        { district: { contains: location, mode: 'insensitive' } },
        { province: { contains: location, mode: 'insensitive' } },
      ],
    });
    if (instrument) conditions.push({
      user: { is: { instruments: { some: { instrument: { name: { contains: instrument, mode: 'insensitive' } } } } } },
    });
    const where: Prisma.MusicianProfileWhereInput = {
      visibility: 'Public',
      user: { is: { status: 'Active', deletedAt: null } },
      ...(conditions.length ? { AND: conditions } : {}),
    };
    return this.prisma.musicianProfile.findMany({
      where,
      select: {
        id: true, stageName: true, headline: true, city: true, district: true, province: true,
        country: true, experience: true, skillLevel: true, bookingPreference: true, customGenres: true,
        user: {
          select: {
            fullName: true, username: true, avatarUrl: true,
            instruments: { include: { instrument: { select: { id: true, name: true } } } },
            genres: { include: { genre: { select: { id: true, name: true } } } },
            professions: { include: { profession: { select: { id: true, name: true } } } },
            verificationRecords: { where: { status: 'Approved' }, select: { id: true }, take: 1 },
            portfolioItems: { where: { mediaUrl: { not: null } }, select: { id: true, title: true, mediaUrl: true }, orderBy: { sortOrder: 'asc' }, take: 4 },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }

  async getMusician(username: string) {
    const profile = await this.prisma.musicianProfile.findFirst({
      where: {
        visibility: 'Public',
        user: { is: { username, status: 'Active', deletedAt: null } },
      },
      select: {
        id: true, stageName: true, headline: true, biography: true, experience: true,
        skillLevel: true, city: true, district: true, province: true, country: true,
        customGenres: true, socialLinks: true, bookingPreference: true,
        user: {
          select: {
            fullName: true, username: true, avatarUrl: true,
            instruments: { include: { instrument: { select: { id: true, name: true } } } },
            genres: { include: { genre: { select: { id: true, name: true } } } },
            professions: { include: { profession: { select: { id: true, name: true } } } },
            availability: { where: { isAvailable: true }, select: { dayOfWeek: true, startTime: true, endTime: true, timezone: true } },
            portfolioItems: { select: { id: true, title: true, description: true, mediaUrl: true, sortOrder: true }, orderBy: { sortOrder: 'asc' } },
            verificationRecords: { where: { status: 'Approved' }, select: { id: true }, take: 1 },
            bookingReviewsReceived: { select: { overallRating: true }, take: 100 },
          },
        },
      },
    });
    if (!profile) throw new NotFoundException('Public musician profile not found.');
    const ratings = profile.user.bookingReviewsReceived.map((review) => review.overallRating);
    return {
      ...profile,
      averageRating: ratings.length ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length : null,
      reviewCount: ratings.length,
      isVerified: profile.user.verificationRecords.length > 0,
      user: { ...profile.user, verificationRecords: undefined, bookingReviewsReceived: undefined },
    };
  }

  async listOpportunities(filters: { search?: string; location?: string }) {
    const now = new Date();
    const search = filters.search?.trim();
    const location = filters.location?.trim();
    return this.prisma.opportunity.findMany({
      where: {
        status: 'Open',
        visibility: OpportunityVisibility.Public,
        OR: [{ deadline: null }, { deadline: { gte: now } }],
        ...(search ? { OR: [{ title: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }] } : {}),
        ...(location ? { location: { contains: location, mode: 'insensitive' } } : {}),
      },
      include: {
        organization: { select: { id: true, name: true, type: true, logoUrl: true, location: true, isPublished: true } },
        organizer: { select: { fullName: true, username: true } },
        requiredInstruments: { include: { instrument: { select: { id: true, name: true } } } },
        requiredGenres: { include: { genre: { select: { id: true, name: true } } } },
        requiredRoles: { include: { profession: { select: { id: true, name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async getOpportunity(id: string) {
    const opportunity = await this.prisma.opportunity.findFirst({
      where: {
        id,
        status: 'Open',
        visibility: OpportunityVisibility.Public,
        OR: [{ deadline: null }, { deadline: { gte: new Date() } }],
      },
      include: {
        organization: { select: { id: true, name: true, type: true, description: true, logoUrl: true, location: true, city: true, website: true, isPublished: true, isActive: true } },
        organizer: { select: { fullName: true, username: true, avatarUrl: true } },
        requiredInstruments: { include: { instrument: { select: { id: true, name: true } } } },
        requiredGenres: { include: { genre: { select: { id: true, name: true } } } },
        requiredRoles: { include: { profession: { select: { id: true, name: true } } } },
      },
    });
    if (!opportunity || (opportunity.organization && (!opportunity.organization.isPublished || !opportunity.organization.isActive))) {
      throw new NotFoundException('Opportunity not found.');
    }
    return opportunity;
  }

  async listOrganizations(filters: { search?: string; location?: string }) {
    const search = filters.search?.trim();
    const location = filters.location?.trim();
    return this.prisma.organization.findMany({
      where: {
        isActive: true,
        isPublished: true,
        ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { description: { contains: search, mode: 'insensitive' } }, { type: { contains: search, mode: 'insensitive' } }] } : {}),
        ...(location ? { OR: [{ location: { contains: location, mode: 'insensitive' } }, { city: { contains: location, mode: 'insensitive' } }] } : {}),
      },
      select: {
        id: true, name: true, type: true, description: true, logoUrl: true, coverImageUrl: true,
        location: true, city: true, country: true, website: true, socialLinks: true, establishedYear: true,
        _count: { select: { opportunities: { where: { status: 'Open', visibility: OpportunityVisibility.Public } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async getOrganization(id: string) {
    const organization = await this.prisma.organization.findFirst({
      where: { id, isActive: true, isPublished: true },
      select: {
        id: true, name: true, type: true, description: true, logoUrl: true, coverImageUrl: true,
        location: true, city: true, country: true, website: true, socialLinks: true, establishedYear: true, createdAt: true,
        opportunities: {
          where: { status: 'Open', visibility: OpportunityVisibility.Public, deadline: { gte: new Date() } },
          select: { id: true, title: true, category: true, musicType: true, location: true, deadline: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 20,
        },
      },
    });
    if (!organization) throw new NotFoundException('Organization not found.');
    return organization;
  }

  async listGroups(search?: string) {
    const term = search?.trim();
    return this.prisma.musicGroup.findMany({
      where: {
        community: { is: { type: 'Public' } },
        ...(term ? { OR: [{ name: { contains: term, mode: 'insensitive' } }, { description: { contains: term, mode: 'insensitive' } }, { type: { contains: term, mode: 'insensitive' } }] } : {}),
      },
      select: {
        id: true, name: true, description: true, type: true, createdAt: true,
        owner: { select: { fullName: true, username: true, avatarUrl: true } },
        community: { select: { id: true, name: true } },
        _count: { select: { members: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async getGroup(id: string) {
    const group = await this.prisma.musicGroup.findFirst({
      where: { id, community: { is: { type: 'Public' } } },
      select: {
        id: true, name: true, description: true, type: true, createdAt: true,
        owner: { select: { fullName: true, username: true, avatarUrl: true } },
        community: { select: { id: true, name: true, description: true } },
        _count: { select: { members: true } },
      },
    });
    if (!group) throw new NotFoundException('Public music group not found.');
    return group;
  }
}
