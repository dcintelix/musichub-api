import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import { ProfilesService } from './profiles.service';

describe('ProfilesService paginated discovery', () => {
  function createService(prisma: Record<string, any>) {
    return new ProfilesService(prisma as unknown as PrismaService);
  }

  const profile = {
    id: 'profile-id',
    stageName: 'Keys',
    user: {
      id: 'user-id',
      fullName: 'Musician Name',
      username: 'musician',
      verificationRecords: [{ id: 'verification-id' }],
    },
  };

  it('applies public filters and returns only selected user data with verification state', async () => {
    const findMany = jest.fn(async () => [profile]);
    const prisma = {
      musicianProfile: {
        findMany,
        findFirst: jest.fn(),
      },
    };

    const result = await createService(prisma).discoverProfilesPaginated({
      instrumentId: 'instrument-id',
      professionId: 'profession-id',
      genreId: 'genre-id',
      location: 'Kigali',
      bookingPreference: 'OpenToBooking',
      skillLevel: 'Professional',
      verified: 'true',
      search: 'keyboard',
      limit: 10,
    });

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        visibility: 'Public',
        user: { is: { status: 'Active', deletedAt: null } },
        AND: expect.arrayContaining([
          { user: { is: { instruments: { some: { instrumentId: 'instrument-id' } } } } },
          { user: { is: { professions: { some: { professionId: 'profession-id' } } } } },
          { user: { is: { genres: { some: { genreId: 'genre-id' } } } } },
          {
            OR: [
              { city: { contains: 'Kigali', mode: 'insensitive' } },
              { district: { contains: 'Kigali', mode: 'insensitive' } },
              { province: { contains: 'Kigali', mode: 'insensitive' } },
              { country: { contains: 'Kigali', mode: 'insensitive' } },
            ],
          },
          { bookingPreference: 'OpenToBooking' },
          { skillLevel: 'Professional' },
          { user: { is: { verificationRecords: { some: { status: 'Approved' } } } } },
          {
            OR: expect.arrayContaining([
              { stageName: { contains: 'keyboard', mode: 'insensitive' } },
              { user: { is: { instruments: { some: { instrument: { name: { contains: 'keyboard', mode: 'insensitive' } } } } } } },
            ]),
          },
        ]),
      }),
      select: expect.objectContaining({
        user: expect.objectContaining({
          select: expect.not.objectContaining({ email: true, phone: true }),
        }),
      }),
      take: 11,
    }));
    expect(result.items[0]).toMatchObject({ isVerified: true, user: { id: 'user-id' } });
    expect(result.items[0].user).not.toHaveProperty('verificationRecords');
    expect(result.items[0].user).not.toHaveProperty('email');
  });

  it('uses the cursor and returns the next page cursor only when another result exists', async () => {
    const findFirst = jest.fn(async () => ({ id: 'cursor-id' }));
    const findMany = jest.fn(async () => [profile, { ...profile, id: 'next-profile' }]);
    const prisma = { musicianProfile: { findFirst, findMany } };

    const result = await createService(prisma).discoverProfilesPaginated({
      cursor: 'cursor-id',
      limit: 1,
    });

    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      cursor: { id: 'cursor-id' },
      skip: 1,
      take: 2,
    }));
    expect(result).toMatchObject({ hasMore: true, nextCursor: 'profile-id' });
    expect(result.items).toHaveLength(1);
  });

  it('rejects a cursor that is not part of the current public filtered result set', async () => {
    const findFirst = jest.fn(async () => null);
    const findMany = jest.fn();
    const prisma = { musicianProfile: { findFirst, findMany } };

    await expect(createService(prisma).discoverProfilesPaginated({ cursor: 'invalid-cursor' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(findMany).not.toHaveBeenCalled();
  });
});
