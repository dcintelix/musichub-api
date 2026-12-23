import { describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import { VerificationService } from './verification.service';

describe('VerificationService', () => {
  it('records the authenticated reviewer rather than accepting a client-supplied reviewer', async () => {
    const record = {
      id: 'verification-id',
      status: 'Pending',
      notes: null,
      reviewedBy: null,
    };
    const update = jest.fn(async (query: {
      where: { id: string };
      data: { status: string; notes?: string | null; reviewedBy: string; reviewedAt: Date };
    }) => ({ ...record, ...query.data }));
    const prisma = {
      verificationRecord: {
        findUnique: jest.fn(async () => record),
        update,
      },
    } as unknown as PrismaService;
    const service = new VerificationService(prisma);

    await expect(service.review(
      'verification-id',
      { status: 'Approved', notes: 'Identity reviewed.' },
      'authenticated-admin-id',
    )).resolves.toMatchObject({
      status: 'Approved',
      notes: 'Identity reviewed.',
      reviewedBy: 'authenticated-admin-id',
      reviewedAt: expect.any(Date),
    });

    expect(update).toHaveBeenCalledWith({
      where: { id: 'verification-id' },
      data: {
        status: 'Approved',
        notes: 'Identity reviewed.',
        reviewedBy: 'authenticated-admin-id',
        reviewedAt: expect.any(Date),
      },
    });
  });
});
