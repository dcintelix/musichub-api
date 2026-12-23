import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MarketplacePaymentPurpose, MarketplacePaymentStatus, Prisma } from '@prisma/client';
import { MembershipService } from './membership.service';

describe('MembershipService activation and payments', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  function createService(overrides: Record<string, any> = {}) {
    const prisma = {
      user: { findUnique: jest.fn(), update: jest.fn() },
      membershipSettings: { findUnique: jest.fn() },
      membership: { findUnique: jest.fn() },
      membershipPlan: { findMany: jest.fn() },
      marketplacePayment: {
        findFirst: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      $transaction: jest.fn(),
      ...overrides,
    };
    const configService = {
      get: jest.fn((key: string, fallback?: string) => ({
        FLW_SECRET_KEY: 'test-secret',
        FLW_SECRET_HASH: 'test-hash',
        FLW_BASE_URL: 'https://api.flutterwave.com/v3',
        FLW_REDIRECT_URL: 'https://music.example/payment/callback',
        FLW_CURRENCY: 'RWF',
        FRONTEND_URL: 'https://music.example',
      }[key] ?? fallback)),
    };
    return {
      prisma,
      service: new MembershipService(
        prisma as never,
        configService as never,
        {} as never,
      ),
    };
  }

  it('activates a completed account without initiating a payment', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-id',
      accountType: 'Musician',
      status: 'PendingActivation',
      activatedAt: null,
      onboardingCompletedAt: new Date(),
    });
    prisma.membershipSettings.findUnique.mockResolvedValue({
      freeTrialEnabled: true,
      trialDurationDays: 30,
      gracePeriodDays: 0,
    });
    const tx = {
      user: { update: jest.fn().mockResolvedValue({}) },
      membershipPlan: { findFirst: jest.fn().mockResolvedValue({ id: 'plan-id' }) },
      membership: { upsert: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation((operation: (client: typeof tx) => Promise<unknown>) => operation(tx));

    await expect(service.activateAccount('user-id')).resolves.toMatchObject({
      accountActivated: true,
      activatedAt: expect.any(Date),
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-id' },
      data: { status: 'Active', activatedAt: expect.any(Date) },
    });
    expect(tx.membership.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        status: 'Trialing',
        trialEnabled: true,
        trialDurationDays: 30,
      }),
    }));
    expect(prisma.marketplacePayment.create).not.toHaveBeenCalled();
    expect(global.fetch).toBe(originalFetch);
  });

  it('does not require a fee setting to activate an account', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-id',
      accountType: 'Musician',
      status: 'PendingActivation',
      activatedAt: null,
      onboardingCompletedAt: new Date(),
    });
    prisma.membershipSettings.findUnique.mockResolvedValue(null);
    const tx = {
      user: { update: jest.fn().mockResolvedValue({}) },
      membershipPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      membership: { upsert: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation((operation: (client: typeof tx) => Promise<unknown>) => operation(tx));

    await expect(service.activateAccount('user-id')).resolves.toMatchObject({ accountActivated: true });
    expect(prisma.marketplacePayment.create).not.toHaveBeenCalled();
  });

  it('still requires onboarding before free activation', async () => {
    const { prisma, service } = createService();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-id',
      accountType: 'Musician',
      status: 'PendingActivation',
      activatedAt: null,
      onboardingCompletedAt: null,
    });

    await expect(service.activateAccount('user-id')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('activates completed accounts when loading membership status, even with fees disabled', async () => {
    const { prisma, service } = createService();
    const onboardedUser = {
      id: 'user-id',
      accountType: 'Musician',
      activatedAt: null,
      activationPaymentReference: null,
      onboardingCompletedAt: new Date(),
      membership: null,
    };
    prisma.user.findUnique
      .mockResolvedValueOnce(onboardedUser)
      .mockResolvedValueOnce(onboardedUser)
      .mockResolvedValueOnce({ ...onboardedUser, activatedAt: new Date() });
    prisma.membershipSettings.findUnique.mockResolvedValue({
      activationFeeEnabled: false,
      activationFee: new Prisma.Decimal(5000),
      currency: 'RWF',
      subscriptionEnabled: false,
      limitedAccessAfterExpiration: true,
    });
    prisma.membershipPlan.findMany.mockResolvedValue([]);
    const tx = {
      user: { update: jest.fn().mockResolvedValue({}) },
      membershipPlan: { findFirst: jest.fn().mockResolvedValue(null) },
      membership: { upsert: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation((operation: (client: typeof tx) => Promise<unknown>) => operation(tx));

    const status = await service.getStatus('user-id');

    expect(status).toMatchObject({
      accountActivated: true,
      hasAccess: true,
      activation: { required: false, amount: '0' },
    });
    expect(tx.user.update).toHaveBeenCalled();
    expect(prisma.marketplacePayment.create).not.toHaveBeenCalled();
  });

  it('does not activate an account when the verified amount is incorrect', async () => {
    const { prisma, service } = createService();
    const payment = {
      id: 'payment-id',
      reference: 'RMH-reference',
      userId: 'user-id',
      purpose: MarketplacePaymentPurpose.AccountActivation,
      status: MarketplacePaymentStatus.Pending,
      providerTransactionId: '12345',
      currency: 'RWF',
      amount: new Prisma.Decimal(5000),
      user: { id: 'user-id', accountType: 'Musician' },
    };
    prisma.marketplacePayment.findFirst.mockResolvedValue(payment);
    prisma.marketplacePayment.findUnique.mockResolvedValue(payment);
    prisma.marketplacePayment.updateMany.mockResolvedValue({ count: 1 });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'success',
        data: {
          id: 12345,
          tx_ref: 'RMH-reference',
          status: 'successful',
          amount: 100,
          currency: 'RWF',
        },
      }),
    }) as unknown as typeof fetch;

    const result = await service.verifyPayment('user-id', 'RMH-reference');

    expect(result.status).toBe('failed');
    expect(prisma.marketplacePayment.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: MarketplacePaymentStatus.Failed }),
    }));
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('does not apply the same successful webhook twice', async () => {
    const { prisma, service } = createService();
    prisma.marketplacePayment.findUnique.mockResolvedValue({
      id: 'payment-id',
      reference: 'RMH-reference',
      userId: 'user-id',
      purpose: MarketplacePaymentPurpose.MonthlySubscription,
      status: MarketplacePaymentStatus.Successful,
      providerTransactionId: '12345',
    });
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'success',
        data: {
          id: 12345,
          tx_ref: 'RMH-reference',
          status: 'successful',
          amount: 5000,
          currency: 'RWF',
        },
      }),
    }) as unknown as typeof fetch;

    await expect(service.handleWebhook('test-hash', 12345)).resolves.toEqual({ received: true });

    expect(prisma.marketplacePayment.findUnique).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    { accountType: 'Musician', fee: 5000, trialDays: 30 },
    { accountType: 'EventOrganizer', fee: 10000, trialDays: 14 },
  ])('starts the configured $accountType trial after verified activation', async ({ accountType, fee, trialDays }) => {
    const { prisma, service } = createService();
    const payment = {
      id: 'payment-id',
      reference: 'RMH-reference',
      userId: 'user-id',
      purpose: MarketplacePaymentPurpose.AccountActivation,
      status: MarketplacePaymentStatus.Pending,
      providerTransactionId: '12345',
      currency: 'RWF',
      amount: new Prisma.Decimal(fee),
      user: { id: 'user-id', accountType },
    };
    prisma.marketplacePayment.findFirst.mockResolvedValue(payment);
    prisma.marketplacePayment.findUnique.mockResolvedValue(payment);
    const tx = {
      marketplacePayment: {
        findUnique: jest.fn().mockResolvedValue({
          ...payment,
          plan: null,
          membership: null,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      membershipSettings: {
        findUnique: jest.fn().mockResolvedValue({
          freeTrialEnabled: true,
          trialDurationDays: trialDays,
          gracePeriodDays: 0,
        }),
      },
      user: { update: jest.fn().mockResolvedValue({}) },
      membershipPlan: { findFirst: jest.fn().mockResolvedValue({ id: 'plan-id' }) },
      membership: { upsert: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation((callback: (client: typeof tx) => Promise<unknown>) => callback(tx));
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'success',
        data: {
          id: 12345,
          tx_ref: 'RMH-reference',
          status: 'successful',
          amount: fee,
          currency: 'RWF',
        },
      }),
    }) as unknown as typeof fetch;

    const result = await service.verifyPayment('user-id', 'RMH-reference');

    expect(result.status).toBe('successful');
    expect(tx.user.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: 'Active', activationPaymentReference: 'RMH-reference' }),
    }));
    expect(tx.membership.upsert).toHaveBeenCalledWith(expect.objectContaining({
      create: expect.objectContaining({
        status: 'Trialing',
        trialDurationDays: trialDays,
      }),
    }));
  });
});
