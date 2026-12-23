import { describe, expect, it, jest } from '@jest/globals';
import { PrismaService } from '../prisma/prisma.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { ChatGateway } from '../chat/chat.gateway';
import { BookingsService } from '../bookings/bookings.service';
import { OpportunitiesService } from './opportunities.service';

describe('OpportunitiesService publishing', () => {
  function createService(prisma: Record<string, any>, chatGateway = { notifyUser: jest.fn() }) {
    return new OpportunitiesService(
      prisma as unknown as PrismaService,
      { assertCanPublish: jest.fn(), canManage: jest.fn() } as unknown as OrganizationsService,
      chatGateway as unknown as ChatGateway,
      {} as BookingsService,
    );
  }

  it('sends an unverified publisher submission to moderation even when they request Open', async () => {
    const create = jest.fn(async (query: { data: Record<string, unknown> }) => query.data);
    const prisma = {
      verificationRecord: { findFirst: jest.fn(async () => null) },
      opportunity: { create },
    };

    await createService(prisma).create('organizer-id', {
      title: 'Weekend worship band',
      status: 'Open',
    });

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'PendingApproval' }),
    }));
  });

  it('allows an approved publisher to publish immediately', async () => {
    const create = jest.fn(async (query: { data: Record<string, unknown> }) => query.data);
    const prisma = {
      verificationRecord: { findFirst: jest.fn(async () => ({ id: 'verification-id' })) },
      opportunity: { create },
    };

    await createService(prisma).create('organizer-id', {
      title: 'Paid studio session',
      status: 'Open',
    });

    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'Open' }),
    }));
  });

  it('does not allow applications to private or pending listings', async () => {
    const findFirst = jest.fn(async () => null);
    const prisma = {
      opportunity: { findFirst },
    };

    await expect(createService(prisma).apply('musician-id', 'unpublished-id', {}))
      .rejects.toThrow('Opportunity not found.');

    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: 'Open', visibility: 'Public' }),
    }));
  });

  it('records approval and notifies the organizer in the same transaction', async () => {
    const pending = {
      id: 'opportunity-id',
      title: 'Weekend worship band',
      organizerId: 'organizer-id',
      status: 'PendingApproval',
    };
    const updated = { ...pending, status: 'Open' };
    const updateMany = jest.fn(async () => ({ count: 1 }));
    const historyCreate = jest.fn(async () => ({}));
    const notificationCreate = jest.fn(async (query: { data: Record<string, unknown> }) => query.data);
    const tx = {
      opportunity: {
        updateMany,
        findUnique: jest.fn(async () => updated),
      },
      opportunityModerationHistory: { create: historyCreate },
      notification: { create: notificationCreate },
    };
    const prisma = {
      opportunity: { findUnique: jest.fn(async () => pending) },
      $transaction: jest.fn(async (operation: (transaction: typeof tx) => Promise<unknown>) => operation(tx)),
    };
    const chatGateway = { notifyUser: jest.fn() };

    await expect(createService(prisma, chatGateway).review(
      'admin-id',
      'opportunity-id',
      'Approved',
      'Listing checked.',
    )).resolves.toEqual(updated);

    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'opportunity-id', status: 'PendingApproval' },
      data: { status: 'Open' },
    });
    expect(historyCreate).toHaveBeenCalledWith({
      data: {
        opportunityId: 'opportunity-id',
        moderatorId: 'admin-id',
        status: 'Open',
        notes: 'Listing checked.',
      },
    });
    expect(notificationCreate).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ userId: 'organizer-id', type: 'Opportunity' }),
    }));
    expect(chatGateway.notifyUser).toHaveBeenCalledWith('organizer-id', expect.anything());
  });
});
