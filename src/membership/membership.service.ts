import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccountMembershipStatus,
  MarketplacePaymentPurpose,
  MarketplacePaymentStatus,
  MembershipAdminActionType,
  MembershipReminderType,
  Prisma,
} from '@prisma/client';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { EmailService } from '../email/email.service';
import { PrismaService } from '../prisma/prisma.service';

type AccountType = 'Musician' | 'EventOrganizer';
type PaymentMethod = 'MTN' | 'Airtel';

type ProviderTransaction = {
  id?: number | string;
  tx_ref?: string;
  status?: string;
  amount?: number | string;
  currency?: string;
  meta?: Record<string, unknown> | null;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const FEATURE_ACCESS = {
  opportunities: true,
  discovery: true,
  bookings: true,
  messaging: true,
  community: true,
  organizations: true,
};

@Injectable()
export class MembershipService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MembershipService.name);
  private reminderTimer: NodeJS.Timeout | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly emailService: EmailService,
  ) {}

  onModuleInit() {
    this.reminderTimer = setInterval(() => {
      void this.processReminders().catch((error: unknown) => {
        this.logger.error(`MEMBERSHIP_REMINDERS_FAILED errorType=${this.errorType(error)}`);
      });
    }, 60 * 60 * 1000);
    this.reminderTimer.unref();
    void this.processReminders().catch((error: unknown) => {
      this.logger.error(`MEMBERSHIP_REMINDERS_FAILED errorType=${this.errorType(error)}`);
    });
  }

  private providerRedirect(meta: Record<string, unknown> | null | undefined) {
    const authorization = meta?.authorization;
    if (!authorization || typeof authorization !== 'object' || Array.isArray(authorization)) return undefined;
    const redirect = Object.getOwnPropertyDescriptor(authorization, 'redirect')?.value;
    const redirectUrl = Object.getOwnPropertyDescriptor(authorization, 'redirect_url')?.value;
    return typeof redirect === 'string'
      ? redirect
      : typeof redirectUrl === 'string'
        ? redirectUrl
        : undefined;
  }

  onModuleDestroy() {
    if (this.reminderTimer) clearInterval(this.reminderTimer);
  }

  async getStatus(userId: string) {
    let user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { membership: { include: { plan: true } } },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (!user.activatedAt && user.onboardingCompletedAt) {
      await this.activateAccount(userId);
      user = await this.prisma.user.findUnique({
        where: { id: userId },
        include: { membership: { include: { plan: true } } },
      });
      if (!user) throw new NotFoundException('User not found.');
    }

    const settings = await this.getSettings(user.accountType);
    const membership = await this.refreshExpiration(user.membership);
    const now = new Date();
    const trialEndsAt = membership?.trialEndsAt ?? null;
    const periodEndsAt = membership?.currentPeriodEndsAt ?? null;
    const access = this.hasAccess(user.activatedAt, membership, settings, now);
    const daysRemaining = trialEndsAt && membership?.status === 'Trialing'
      ? Math.max(0, Math.ceil((trialEndsAt.getTime() - now.getTime()) / DAY_MS))
      : null;

    return {
      accountType: user.accountType,
      accountActivated: Boolean(user.activatedAt),
      activatedAt: user.activatedAt,
      activationPaymentReference: user.activationPaymentReference,
      activation: settings
        ? {
            required: false,
            amount: '0',
            currency: settings.currency,
          }
        : null,
      membership: membership
        ? {
            status: membership.status,
            hasAccess: access,
            trialEnabled: membership.trialEnabled,
            trialDurationDays: membership.trialDurationDays,
            trialStartedAt: membership.trialStartedAt,
            trialEndsAt,
            daysRemaining,
            currentPeriodStartedAt: membership.currentPeriodStartedAt,
            currentPeriodEndsAt: periodEndsAt,
            gracePeriodDays: membership.gracePeriodDays,
            plan: membership.plan
              ? {
                  id: membership.plan.id,
                  name: membership.plan.name,
                  amount: membership.plan.amount.toString(),
                  currency: membership.plan.currency,
                  durationDays: membership.plan.durationDays,
                }
              : null,
          }
        : null,
      hasAccess: access,
      subscriptionEnabled: settings?.subscriptionEnabled ?? true,
      limitedAccessAfterExpiration: settings?.limitedAccessAfterExpiration ?? true,
      plans: await this.prisma.membershipPlan.findMany({
        where: { accountType: user.accountType, isActive: true },
        orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
        select: {
          id: true,
          name: true,
          description: true,
          amount: true,
          currency: true,
          durationDays: true,
          benefits: true,
        },
      }),
    };
  }

  async activateAccount(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        accountType: true,
        status: true,
        activatedAt: true,
        onboardingCompletedAt: true,
      },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (['Banned', 'Suspended', 'Deactivated'].includes(user.status)) {
      throw new ForbiddenException('This account is currently unavailable.');
    }
    if (!user.onboardingCompletedAt) {
      throw new ForbiddenException('Complete your profile before activating your account.');
    }
    const settings = await this.getSettings(user.accountType);
    const activatedAt = user.activatedAt ?? new Date();
    await this.prisma.$transaction(async (tx) => {
      if (!user.activatedAt) {
        await tx.user.update({
          where: { id: userId },
          data: { status: 'Active', activatedAt },
        });
      }
      await this.upsertActivatedMembership(tx, userId, user.accountType, settings, false);
    });
    return { accountActivated: true, activatedAt };
  }

  async initiateSubscription(
    userId: string,
    planId: string,
    method: PaymentMethod,
    phoneNumber: string,
  ) {
    const user = await this.getPaymentUser(userId);
    if (!user.activatedAt) throw new ForbiddenException('Complete your account setup first.');
    const settings = await this.getSettings(user.accountType);
    if (!settings?.subscriptionEnabled) {
      throw new BadRequestException('Membership subscriptions are not currently available.');
    }
    const plan = await this.prisma.membershipPlan.findFirst({
      where: { id: planId, accountType: user.accountType, isActive: true },
    });
    if (!plan) throw new BadRequestException('Choose an available membership plan.');

    return this.initiatePayment({
      user,
      method,
      phoneNumber,
      amount: Number(plan.amount),
      currency: plan.currency,
      purpose: MarketplacePaymentPurpose.MonthlySubscription,
      plan,
    });
  }

  async verifyPayment(userId: string, reference: string) {
    const payment = await this.prisma.marketplacePayment.findFirst({
      where: { reference, userId },
    });
    if (!payment) throw new NotFoundException('Payment not found.');
    if (payment.status === MarketplacePaymentStatus.Successful) {
      return { status: 'successful', purpose: payment.purpose, message: 'Your payment has been confirmed.' };
    }
    if (!payment.providerTransactionId) {
      return { status: this.customerStatus(payment.status), purpose: payment.purpose, message: this.customerMessage(payment.status) };
    }
    return {
      ...await this.verifyAndProcess(payment.id, payment.providerTransactionId),
      purpose: payment.purpose,
    };
  }

  async handleWebhook(signature: string | undefined, transactionId: string | number | undefined) {
    const expectedHash = this.configService.get<string>('FLW_SECRET_HASH');
    if (!expectedHash || !signature || !this.constantTimeEquals(expectedHash, signature)) {
      this.logger.warn('PAYMENT_WEBHOOK_REJECTED reason=invalid_signature');
      throw new ForbiddenException('Invalid payment notification.');
    }
    if (!transactionId || !/^\d+$/.test(String(transactionId))) {
      throw new BadRequestException('Invalid payment notification.');
    }

    const transaction = await this.fetchVerifiedTransaction(String(transactionId));
    const reference = transaction?.tx_ref;
    if (!reference) {
      this.logger.warn(`PAYMENT_WEBHOOK_REJECTED reason=missing_reference transactionId=${transactionId}`);
      return { received: true };
    }
    const payment = await this.prisma.marketplacePayment.findUnique({ where: { reference } });
    if (!payment) {
      this.logger.warn(`PAYMENT_WEBHOOK_REJECTED reason=unknown_reference transactionId=${transactionId}`);
      return { received: true };
    }
    await this.processVerifiedTransaction(payment.id, String(transactionId), transaction);
    return { received: true };
  }

  async listPayments(userId: string) {
    return this.prisma.marketplacePayment.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        purpose: true,
        status: true,
        method: true,
        amount: true,
        currency: true,
        reference: true,
        planNameSnapshot: true,
        createdAt: true,
        verifiedAt: true,
        periodEndsAt: true,
      },
    });
  }

  async updateSettings(
    adminId: string,
    input: {
      accountType: AccountType;
      activationFeeEnabled?: boolean;
      activationFee?: number;
      currency?: string;
      freeTrialEnabled?: boolean;
      trialDurationDays?: number;
      trialFeatureAccess?: Record<string, boolean>;
      trialReminderDays?: number[];
      subscriptionEnabled?: boolean;
      monthlySubscriptionPrice?: number;
      subscriptionDurationDays?: number;
      planEnabled?: boolean;
      planFeatureAccess?: Record<string, boolean>;
      planBenefits?: string[];
      gracePeriodDays?: number;
      limitedAccessAfterExpiration?: boolean;
      renewalReminderDays?: number[];
    },
  ) {
    const {
      accountType,
      monthlySubscriptionPrice,
      subscriptionDurationDays,
      planEnabled,
      planFeatureAccess,
      planBenefits,
      currency,
      ...settingsInput
    } = input;
    const settings = await this.prisma.membershipSettings.upsert({
      where: { accountType },
      create: {
        accountType,
        activationFee: settingsInput.activationFee ?? 0,
        currency: currency ?? this.configService.get<string>('FLW_CURRENCY', 'RWF'),
        trialFeatureAccess: settingsInput.trialFeatureAccess ?? FEATURE_ACCESS,
        ...settingsInput,
        updatedById: adminId,
      },
      update: {
        ...settingsInput,
        ...(currency ? { currency } : {}),
        updatedById: adminId,
      },
    });
    if (monthlySubscriptionPrice !== undefined || subscriptionDurationDays !== undefined) {
      await this.prisma.membershipPlan.updateMany({
        where: { accountType },
        data: {
          ...(monthlySubscriptionPrice !== undefined ? { amount: monthlySubscriptionPrice } : {}),
          ...(subscriptionDurationDays !== undefined ? { durationDays: subscriptionDurationDays } : {}),
          ...(planEnabled !== undefined ? { isActive: planEnabled } : {}),
          ...(planFeatureAccess !== undefined ? { featureAccess: planFeatureAccess as Prisma.InputJsonValue } : {}),
          ...(planBenefits !== undefined ? { benefits: planBenefits } : {}),
          ...(currency ? { currency } : {}),
          updatedById: adminId,
        },
      });
    }
    return settings;
  }

  async adminOverview() {
    const now = new Date();
    const [activatedAccounts, trials, activeSubscriptions, expired, cancelled, pendingPayments,
      successfulPayments, paymentSums, upcomingExpirations] = await Promise.all([
      this.prisma.user.count({ where: { activatedAt: { not: null } } }),
      this.prisma.membership.count({ where: { status: AccountMembershipStatus.Trialing, trialEndsAt: { gt: now } } }),
      this.prisma.membership.count({ where: { status: AccountMembershipStatus.Active } }),
      this.prisma.membership.count({ where: { status: AccountMembershipStatus.Expired } }),
      this.prisma.membership.count({ where: { status: AccountMembershipStatus.Cancelled } }),
      this.prisma.marketplacePayment.count({ where: { status: { in: [MarketplacePaymentStatus.Pending, MarketplacePaymentStatus.Initiating] } } }),
      this.prisma.marketplacePayment.count({ where: { status: MarketplacePaymentStatus.Successful } }),
      this.prisma.marketplacePayment.groupBy({
        by: ['purpose', 'currency'],
        where: { status: MarketplacePaymentStatus.Successful },
        _sum: { amount: true },
      }),
      this.prisma.membership.findMany({
        where: {
          status: { in: [AccountMembershipStatus.Trialing, AccountMembershipStatus.Active] },
          OR: [
            { trialEndsAt: { gte: now, lte: new Date(now.getTime() + 30 * DAY_MS) } },
            { currentPeriodEndsAt: { gte: now, lte: new Date(now.getTime() + 30 * DAY_MS) } },
          ],
        },
        include: { user: { select: { id: true, fullName: true, email: true, accountType: true } } },
        orderBy: { trialEndsAt: 'asc' },
        take: 100,
      }),
    ]);

    return {
      activatedAccounts,
      trials,
      activeSubscriptions,
      expired,
      cancelled,
      pendingPayments,
      successfulPayments,
      activationRevenue: paymentSums
        .filter(({ purpose }) => purpose === MarketplacePaymentPurpose.AccountActivation)
        .map(({ currency, _sum }) => ({ currency, amount: _sum.amount ?? 0 })),
      subscriptionRevenue: paymentSums
        .filter(({ purpose }) => purpose === MarketplacePaymentPurpose.MonthlySubscription)
        .map(({ currency, _sum }) => ({ currency, amount: _sum.amount ?? 0 })),
      upcomingExpirations,
    };
  }

  async adminSettings() {
    const [settings, plans] = await Promise.all([
      this.prisma.membershipSettings.findMany({ orderBy: { accountType: 'asc' } }),
      this.prisma.membershipPlan.findMany({
        orderBy: [{ accountType: 'asc' }, { displayOrder: 'asc' }],
      }),
    ]);
    return { settings, plans };
  }

  async adminPayments(query?: string, status?: MarketplacePaymentStatus) {
    return this.prisma.marketplacePayment.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(query ? {
          OR: [
            { reference: { contains: query, mode: 'insensitive' } },
            { user: { email: { contains: query, mode: 'insensitive' } } },
            { user: { fullName: { contains: query, mode: 'insensitive' } } },
          ],
        } : {}),
      },
      include: {
        user: { select: { id: true, fullName: true, email: true, accountType: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  }

  async adminUserDetail(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        username: true,
        email: true,
        accountType: true,
        status: true,
        activatedAt: true,
        activationPaymentReference: true,
        membership: { include: { plan: true } },
        payments: { orderBy: { createdAt: 'desc' } },
        membershipActionsReceived: {
          include: { admin: { select: { id: true, fullName: true } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
    if (!user) throw new NotFoundException('User not found.');
    return user;
  }

  async adminUsers(query: string) {
    const search = query.trim();
    if (!search) return [];
    return this.prisma.user.findMany({
      where: {
        OR: [
          { fullName: { contains: search, mode: 'insensitive' } },
          { username: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        fullName: true,
        username: true,
        email: true,
        accountType: true,
        status: true,
        activatedAt: true,
        membership: { include: { plan: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async adminUpdateMembership(
    adminId: string,
    userId: string,
    action: MembershipAdminActionType,
    reason: string,
    days?: number,
  ) {
    if (!reason.trim()) throw new BadRequestException('Provide a reason for this administrative action.');
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { membership: true },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (['Suspended', 'Banned', 'Deactivated'].includes(user.status)) {
      throw new ForbiddenException('This account is currently unavailable.');
    }
    const settings = await this.getSettings(user.accountType);
    const now = new Date();

    await this.prisma.$transaction(async (tx) => {
      if (action === MembershipAdminActionType.ManualActivation) {
        await tx.user.update({
          where: { id: userId },
          data: { status: 'Active', activatedAt: user.activatedAt ?? now },
        });
        await this.upsertActivatedMembership(tx, userId, user.accountType, settings, false);
      } else if (action === MembershipAdminActionType.GrantComplimentaryMembership ||
        action === MembershipAdminActionType.ExtendMembership) {
        if (!user.activatedAt) throw new BadRequestException('Activate the account before granting membership.');
        const duration = days ?? 30;
        if (!Number.isInteger(duration) || duration < 1 || duration > 3650) {
          throw new BadRequestException('Membership duration must be between 1 and 3650 days.');
        }
        const membership = user.membership ?? await this.upsertActivatedMembership(tx, userId, user.accountType, settings, true);
        const start = action === MembershipAdminActionType.ExtendMembership && membership.currentPeriodEndsAt && membership.currentPeriodEndsAt > now
          ? membership.currentPeriodEndsAt
          : now;
        await tx.membership.update({
          where: { userId },
          data: {
            status: AccountMembershipStatus.Active,
            currentPeriodStartedAt: membership.currentPeriodStartedAt ?? start,
            currentPeriodEndsAt: new Date(start.getTime() + duration * DAY_MS),
            trialEndsAt: null,
            trialStartedAt: null,
            trialEnabled: false,
          },
        });
      } else if (action === MembershipAdminActionType.SuspendAccess) {
        if (!user.membership) throw new BadRequestException('This account has no membership to suspend.');
        await tx.membership.update({ where: { userId }, data: { status: AccountMembershipStatus.Suspended } });
      } else if (action === MembershipAdminActionType.RestoreAccess) {
        if (!user.membership) throw new BadRequestException('This account has no membership to restore.');
        await tx.membership.update({
          where: { userId },
          data: {
            status: user.membership.currentPeriodEndsAt && user.membership.currentPeriodEndsAt > now
              ? AccountMembershipStatus.Active
              : user.membership.trialEndsAt && user.membership.trialEndsAt > now
                ? AccountMembershipStatus.Trialing
                : AccountMembershipStatus.Expired,
          },
        });
      }

      await tx.membershipAdminAction.create({
        data: {
          adminId,
          userId,
          action,
          reason: reason.trim(),
          ...(days ? { details: { days } } : {}),
        },
      });
    });
    return this.getStatus(userId);
  }

  async canAccessFeature(userId: string, feature: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        onboardingCompletedAt: true,
        activatedAt: true,
        accountType: true,
        membership: { include: { plan: true } },
        roles: { include: { role: { select: { name: true } } } },
      },
    });
    if (!user) return false;
    if (['Suspended', 'Banned', 'Deactivated'].includes(user.status) || !user.onboardingCompletedAt) return false;
    if (user.roles.some(({ role }) => ['admin', 'super_admin'].includes(role.name))) return true;
    if (!user.activatedAt) return false;
    const settings = await this.getSettings(user.accountType);
    const membership = await this.refreshExpiration(user.membership);
    if (!this.hasAccess(user.activatedAt, membership, settings, new Date())) return false;
    const featureSettings = membership?.status === AccountMembershipStatus.Trialing
      ? settings?.trialFeatureAccess
      : membership?.plan?.featureAccess;
    return !(
      featureSettings &&
      typeof featureSettings === 'object' &&
      !Array.isArray(featureSettings) &&
      feature in featureSettings &&
      featureSettings[feature] === false
    );
  }

  async processReminders() {
    const memberships = await this.prisma.membership.findMany({
      where: {
        status: { in: [AccountMembershipStatus.Trialing, AccountMembershipStatus.Active] },
      },
      include: {
        user: { select: { id: true, fullName: true, email: true, accountType: true } },
      },
      take: 1000,
    });
    const now = new Date();
    for (const membership of memberships) {
      const settings = await this.getSettings(membership.accountType);
      if (!settings) continue;
      const trial = membership.status === AccountMembershipStatus.Trialing;
      const periodEndsAt = trial ? membership.trialEndsAt : membership.currentPeriodEndsAt;
      if (!periodEndsAt) continue;
      const daysRemaining = Math.ceil((periodEndsAt.getTime() - now.getTime()) / DAY_MS);
      const reminderDays = trial ? settings.trialReminderDays : settings.renewalReminderDays;
      const reminderType = trial ? MembershipReminderType.TrialEnding : MembershipReminderType.SubscriptionEnding;
      const dueDays = daysRemaining <= 0
        ? trial ? [] : [0]
        : reminderDays.filter((days) => daysRemaining <= days);
      for (const daysBefore of dueDays) {
        await this.sendReminder(membership, reminderType, periodEndsAt, daysBefore, daysRemaining);
      }
      const expirationAt = trial
        ? periodEndsAt
        : new Date(periodEndsAt.getTime() + membership.gracePeriodDays * DAY_MS);
      if (expirationAt <= now) {
        const expiredType = trial ? MembershipReminderType.TrialExpired : MembershipReminderType.SubscriptionExpired;
        await this.sendReminder(membership, expiredType, periodEndsAt, 0, daysRemaining);
        await this.prisma.membership.updateMany({
          where: {
            id: membership.id,
            status: membership.status,
            updatedAt: membership.updatedAt,
          },
          data: { status: AccountMembershipStatus.Expired },
        });
      }
    }
  }

  private async initiatePayment(input: {
    user: Awaited<ReturnType<MembershipService['getPaymentUser']>>;
    method: PaymentMethod;
    phoneNumber: string;
    amount: number;
    currency: string;
    purpose: MarketplacePaymentPurpose;
    plan?: { id: string; name: string; durationDays: number };
  }) {
    if (input.currency !== 'RWF') {
      throw new BadRequestException('Rwanda mobile-money payments are only available in RWF.');
    }
    const normalizedPhone = this.normalizeRwandaPhone(input.phoneNumber);
    const prior = await this.prisma.marketplacePayment.findFirst({
      where: {
        userId: input.user.id,
        purpose: input.purpose,
        status: { in: [MarketplacePaymentStatus.Initiating, MarketplacePaymentStatus.Pending] },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (prior) return this.paymentResult(prior);

    const reference = `RMH-${randomUUID()}`;
    const redirectUrl = this.redirectUrl(reference);
    let paymentId: string;
    try {
      const payment = await this.prisma.marketplacePayment.create({
        data: {
          userId: input.user.id,
          purpose: input.purpose,
          status: MarketplacePaymentStatus.Initiating,
          method: input.method,
          amount: input.amount,
          currency: input.currency,
          reference,
          planId: input.plan?.id,
          planNameSnapshot: input.plan?.name,
          planDurationDaysSnapshot: input.plan?.durationDays,
          membershipId: (await this.prisma.membership.findUnique({
            where: { userId: input.user.id },
            select: { id: true },
          }))?.id,
        },
      });
      paymentId = payment.id;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const concurrentAttempt = await this.prisma.marketplacePayment.findFirst({
          where: {
            userId: input.user.id,
            purpose: input.purpose,
            status: { in: [MarketplacePaymentStatus.Initiating, MarketplacePaymentStatus.Pending] },
          },
          orderBy: { createdAt: 'desc' },
        });
        if (concurrentAttempt) return this.paymentResult(concurrentAttempt);
      }
      throw error;
    }

    const secret = this.configService.get<string>('FLW_SECRET_KEY');
    if (!secret) {
      await this.prisma.marketplacePayment.update({
        where: { id: paymentId },
        data: { status: MarketplacePaymentStatus.Failed },
      });
      throw new ServiceUnavailableException('Payment service is not configured.');
    }

    try {
      const response = await fetch(this.providerUrl('/charges?type=mobile_money_rwanda'), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          phone_number: normalizedPhone,
          amount: input.amount,
          currency: input.currency,
          email: input.user.email,
          fullname: input.user.fullName,
          tx_ref: reference,
          order_id: reference,
          redirect_url: redirectUrl,
          meta: {
            userId: input.user.id,
            purpose: input.purpose,
            paymentMethod: input.method,
          },
        }),
        signal: AbortSignal.timeout(20000),
      });
      const body = await response.json() as {
        status?: string;
        message?: string;
        data?: ProviderTransaction;
        meta?: Record<string, unknown> | null;
      };
      if (!response.ok || body.status?.toLowerCase() !== 'success') {
        await this.prisma.marketplacePayment.update({
          where: { id: paymentId },
          data: { status: MarketplacePaymentStatus.Failed },
        });
        const providerStatus = typeof body.status === 'string'
          ? body.status.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)
          : 'missing';
        const providerMessage = typeof body.message === 'string'
          ? body.message.replace(/[\r\n\t]+/g, ' ').slice(0, 200)
          : 'not_provided';
        this.logger.warn(
          `PAYMENT_INITIATION_FAILED reference=${reference} httpStatus=${response.status} ` +
          `providerStatus=${providerStatus} providerMessage=${JSON.stringify(providerMessage)}`,
        );
        throw new ServiceUnavailableException('We could not start your payment. Please try again.');
      }

      const transactionId = body.data?.id ? String(body.data.id) : null;
      const redirect = this.providerRedirect(body.meta) ?? this.providerRedirect(body.data?.meta);
      const authorizationUrl = this.safeAuthorizationUrl(redirect);
      await this.prisma.marketplacePayment.update({
        where: { id: paymentId },
        data: {
          status: MarketplacePaymentStatus.Pending,
          providerTransactionId: transactionId,
          authorizationUrl,
        },
      });
      if (body.data?.status?.toLowerCase() === 'successful' && transactionId) {
        return this.verifyAndProcess(paymentId, transactionId);
      }
      return {
        status: 'pending',
        reference,
        authorizationUrl,
        message: 'We are checking your payment. Please check your phone and follow the payment instructions.',
      };
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.error(`PAYMENT_INITIATION_UNCERTAIN reference=${reference} errorType=${this.errorType(error)}`);
      await this.prisma.marketplacePayment.update({
        where: { id: paymentId },
        data: { status: MarketplacePaymentStatus.Pending },
      });
      return {
        status: 'pending',
        reference,
        message: 'We are checking your payment. Please check your phone and follow the payment instructions.',
      };
    }
  }

  private async verifyAndProcess(paymentId: string, transactionId: string) {
    const transaction = await this.fetchVerifiedTransaction(transactionId);
    if (!transaction) {
      return { status: 'pending', message: 'We are checking your payment. Please wait a moment.' };
    }
    return this.processVerifiedTransaction(paymentId, transactionId, transaction);
  }

  private async fetchVerifiedTransaction(transactionId: string): Promise<ProviderTransaction | null> {
    const secret = this.configService.get<string>('FLW_SECRET_KEY');
    if (!secret) throw new ServiceUnavailableException('Payment service is not configured.');
    let response: Response;
    try {
      response = await fetch(this.providerUrl(`/transactions/${encodeURIComponent(transactionId)}/verify`), {
        headers: { Authorization: `Bearer ${secret}` },
        signal: AbortSignal.timeout(20000),
      });
    } catch (error) {
      this.logger.error(`PAYMENT_VERIFICATION_UNAVAILABLE transactionId=${transactionId} errorType=${this.errorType(error)}`);
      return null;
    }
    let body: { status?: string; data?: ProviderTransaction };
    try {
      body = await response.json() as { status?: string; data?: ProviderTransaction };
    } catch (error) {
      this.logger.error(`PAYMENT_VERIFICATION_INVALID_RESPONSE transactionId=${transactionId} errorType=${this.errorType(error)}`);
      return null;
    }
    if (!response.ok || body.status !== 'success' || !body.data) {
      this.logger.warn(`PAYMENT_VERIFICATION_FAILED transactionId=${transactionId} httpStatus=${response.status}`);
      return null;
    }
    if (String(body.data.id ?? '') !== transactionId) {
      this.logger.warn(`PAYMENT_VERIFICATION_REJECTED transactionId=${transactionId} reason=transaction_id_mismatch`);
      return null;
    }
    return body.data;
  }

  private async processVerifiedTransaction(
    paymentId: string,
    transactionId: string,
    transaction: ProviderTransaction,
  ) {
    const payment = await this.prisma.marketplacePayment.findUnique({
      where: { id: paymentId },
      include: { user: { select: { id: true, accountType: true } } },
    });
    if (!payment) throw new NotFoundException('Payment not found.');
    if (payment.status === MarketplacePaymentStatus.Successful) {
      return { status: 'successful', message: 'Your payment has been confirmed.' };
    }
    if (transaction.tx_ref !== payment.reference) {
      this.logger.warn(`PAYMENT_VERIFICATION_REJECTED reference=${payment.reference} reason=reference_mismatch`);
      await this.setPaymentStatus(payment.id, MarketplacePaymentStatus.Failed, transactionId);
      return { status: 'failed', message: 'We could not complete your payment. Please check your details and try again.' };
    }
    const transactionMeta = transaction.meta;
    if (transactionMeta?.userId && transactionMeta.userId !== payment.userId) {
      this.logger.warn(`PAYMENT_VERIFICATION_REJECTED reference=${payment.reference} reason=user_mismatch`);
      await this.setPaymentStatus(payment.id, MarketplacePaymentStatus.Failed, transactionId);
      return { status: 'failed', message: 'We could not complete your payment. Please try again.' };
    }
    if (transactionMeta?.purpose && transactionMeta.purpose !== payment.purpose) {
      this.logger.warn(`PAYMENT_VERIFICATION_REJECTED reference=${payment.reference} reason=purpose_mismatch`);
      await this.setPaymentStatus(payment.id, MarketplacePaymentStatus.Failed, transactionId);
      return { status: 'failed', message: 'We could not complete your payment. Please try again.' };
    }
    if (transactionMeta?.paymentMethod && transactionMeta.paymentMethod !== payment.method) {
      this.logger.warn(`PAYMENT_VERIFICATION_REJECTED reference=${payment.reference} reason=method_mismatch`);
      await this.setPaymentStatus(payment.id, MarketplacePaymentStatus.Failed, transactionId);
      return { status: 'failed', message: 'We could not complete your payment. Please try again.' };
    }
    const status = transaction.status?.toLowerCase();
    if (status !== 'successful') {
      const nextStatus = status === 'cancelled'
        ? MarketplacePaymentStatus.Cancelled
        : status === 'failed'
          ? MarketplacePaymentStatus.Failed
          : status === 'expired'
            ? MarketplacePaymentStatus.Expired
            : MarketplacePaymentStatus.Pending;
      await this.setPaymentStatus(payment.id, nextStatus, transactionId);
      return { status: this.customerStatus(nextStatus), message: this.customerMessage(nextStatus) };
    }
    if (
      transaction.currency?.toUpperCase() !== payment.currency.toUpperCase() ||
      !this.amountMatches(transaction.amount, payment.amount)
    ) {
      this.logger.warn(`PAYMENT_VERIFICATION_REJECTED reference=${payment.reference} reason=amount_or_currency_mismatch`);
      await this.setPaymentStatus(payment.id, MarketplacePaymentStatus.Failed, transactionId);
      return { status: 'failed', message: 'We could not complete your payment. Please contact support if you were charged.' };
    }

    await this.applySuccessfulPayment(payment.id, transactionId);
    return {
      status: 'successful',
      message: payment.purpose === MarketplacePaymentPurpose.AccountActivation
        ? 'Payment successful! Your account is now active.'
        : 'Your membership is now active. Enjoy Rwanda Music Hub!',
    };
  }

  private async applySuccessfulPayment(paymentId: string, transactionId: string) {
    await this.prisma.$transaction(async (tx) => {
      const payment = await tx.marketplacePayment.findUnique({
        where: { id: paymentId },
        include: {
          user: { select: { id: true, accountType: true } },
          plan: true,
          membership: true,
        },
      });
      if (!payment || payment.status === MarketplacePaymentStatus.Successful) return;
      const changed = await tx.marketplacePayment.updateMany({
        where: {
          id: payment.id,
          status: { in: [MarketplacePaymentStatus.Initiating, MarketplacePaymentStatus.Pending] },
        },
        data: {
          status: MarketplacePaymentStatus.Successful,
          providerTransactionId: transactionId,
          verifiedAt: new Date(),
        },
      });
      if (changed.count !== 1) return;

      const now = new Date();
      const settings = await tx.membershipSettings.findUnique({
        where: { accountType: payment.user.accountType },
      });
      if (payment.purpose === MarketplacePaymentPurpose.AccountActivation) {
        await tx.user.update({
          where: { id: payment.userId },
          data: {
            status: 'Active',
            activatedAt: now,
            activationPaymentReference: payment.reference,
          },
        });
        await this.upsertActivatedMembership(tx, payment.userId, payment.user.accountType, settings, false);
      } else {
        const membership = payment.membership ?? await tx.membership.findUnique({ where: { userId: payment.userId } });
        if (!membership || !payment.plan) {
          throw new BadRequestException('Membership could not be updated for this payment.');
        }
        const start = membership.currentPeriodEndsAt && membership.currentPeriodEndsAt > now
          ? membership.currentPeriodEndsAt
          : now;
        const durationDays = payment.planDurationDaysSnapshot ?? payment.plan.durationDays;
        const end = new Date(start.getTime() + durationDays * DAY_MS);
        await tx.membership.update({
          where: { userId: payment.userId },
          data: {
            status: AccountMembershipStatus.Active,
            planId: payment.planId,
            trialEndsAt: null,
            trialStartedAt: null,
            trialEnabled: false,
            currentPeriodStartedAt: membership.currentPeriodStartedAt ?? start,
            currentPeriodEndsAt: end,
            gracePeriodDays: settings?.gracePeriodDays ?? 0,
          },
        });
        await tx.marketplacePayment.update({
          where: { id: payment.id },
          data: { periodStartedAt: start, periodEndsAt: end },
        });
      }
    });
  }

  private async setPaymentStatus(
    paymentId: string,
    status: MarketplacePaymentStatus,
    transactionId?: string,
  ) {
    await this.prisma.marketplacePayment.updateMany({
      where: {
        id: paymentId,
        status: { not: MarketplacePaymentStatus.Successful },
      },
      data: {
        status,
        ...(transactionId ? { providerTransactionId: transactionId } : {}),
      },
    });
  }

  private async upsertActivatedMembership(
    tx: Prisma.TransactionClient,
    userId: string,
    accountType: string,
    settings: {
      freeTrialEnabled: boolean;
      trialDurationDays: number;
      gracePeriodDays: number;
    } | null,
    complimentary: boolean,
  ) {
    const now = new Date();
    const plan = await tx.membershipPlan.findFirst({
      where: { accountType, isActive: true },
      orderBy: [{ displayOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true },
    });
    const trialDuration = settings?.trialDurationDays ?? 0;
    const trialEnabled = Boolean(settings?.freeTrialEnabled && !complimentary && trialDuration > 0);
    const trialDurationDays = trialEnabled ? trialDuration : null;
    const trialEndsAt = trialEnabled && trialDurationDays
      ? new Date(now.getTime() + trialDurationDays * DAY_MS)
      : null;
    return tx.membership.upsert({
      where: { userId },
      create: {
        userId,
        accountType,
        status: trialEnabled ? AccountMembershipStatus.Trialing : AccountMembershipStatus.AwaitingPayment,
        trialEnabled,
        trialDurationDays,
        trialStartedAt: trialEnabled ? now : null,
        trialEndsAt,
        planId: plan?.id,
        gracePeriodDays: settings?.gracePeriodDays ?? 0,
      },
      update: {},
    });
  }

  private async refreshExpiration(
    membership: Prisma.MembershipGetPayload<{ include: { plan: true } }> | null,
  ) {
    if (!membership) return membership;
    const now = new Date();
    const trialExpired = membership.status === AccountMembershipStatus.Trialing &&
      membership.trialEndsAt && membership.trialEndsAt <= now;
    const periodExpired = membership.status === AccountMembershipStatus.Active &&
      membership.currentPeriodEndsAt &&
      membership.currentPeriodEndsAt.getTime() + membership.gracePeriodDays * DAY_MS <= now.getTime();
    if (!trialExpired && !periodExpired) return membership;
    await this.prisma.membership.updateMany({
      where: { id: membership.id, status: membership.status },
      data: { status: AccountMembershipStatus.Expired },
    });
    return { ...membership, status: AccountMembershipStatus.Expired };
  }

  private hasAccess(
    activatedAt: Date | null,
    membership: {
      status: AccountMembershipStatus;
      trialEndsAt: Date | null;
      currentPeriodEndsAt: Date | null;
      gracePeriodDays: number;
      legacyAccess: boolean;
    } | null,
    settings: { subscriptionEnabled: boolean } | null,
    now: Date,
  ) {
    if (!activatedAt) return false;
    if (membership?.legacyAccess) return true;
    if (!settings?.subscriptionEnabled) return true;
    if (!membership) return false;
    if (membership.status === AccountMembershipStatus.Trialing) {
      return Boolean(membership.trialEndsAt && membership.trialEndsAt > now);
    }
    if (membership.status === AccountMembershipStatus.Active) {
      return Boolean(
        membership.currentPeriodEndsAt &&
        membership.currentPeriodEndsAt.getTime() + membership.gracePeriodDays * DAY_MS > now.getTime(),
      );
    }
    return false;
  }

  private async sendReminder(
    membership: {
      id: string;
      user: { id: string; fullName: string; email: string };
    },
    type: MembershipReminderType,
    periodEndsAt: Date,
    daysBefore: number,
    daysRemaining: number,
  ) {
    const content = this.reminderMessage(type, daysRemaining);
    let notificationId: string;
    try {
      notificationId = await this.prisma.$transaction(async (tx) => {
        await tx.membershipReminder.create({
          data: { membershipId: membership.id, type, periodEndsAt, daysBefore },
        });
        const notification = await tx.notification.create({
          data: {
            userId: membership.user.id,
            type: 'Membership',
            content,
            actionUrl: '/app/membership',
          },
          select: { id: true },
        });
        await tx.membershipReminder.updateMany({
          where: { membershipId: membership.id, type, periodEndsAt, daysBefore },
          data: { notificationSentAt: new Date() },
        });
        return notification.id;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
      throw error;
    }
    try {
      const emailSent = await this.emailService.sendMembershipReminder(
        membership.user.email,
        membership.user.fullName,
        content,
      );
      if (emailSent) {
        await this.prisma.membershipReminder.updateMany({
          where: { membershipId: membership.id, type, periodEndsAt, daysBefore },
          data: { emailSentAt: new Date() },
        });
      }
    } catch (error) {
      this.logger.warn(`MEMBERSHIP_REMINDER_EMAIL_FAILED userId=${membership.user.id} errorType=${this.errorType(error)}`);
    }
    this.logger.log(`MEMBERSHIP_REMINDER_SENT userId=${membership.user.id} notificationId=${notificationId}`);
  }

  private reminderMessage(type: MembershipReminderType, remaining: number) {
    if (type === MembershipReminderType.TrialExpired) {
      return 'Your free trial has ended. Subscribe to continue using all professional features.';
    }
    if (type === MembershipReminderType.SubscriptionExpired) {
      return 'Your membership has expired. Renew now to continue enjoying all membership features.';
    }
    if (type === MembershipReminderType.TrialEnding) {
      return remaining <= 1
        ? 'Your free trial ends tomorrow. Choose a membership plan to continue.'
        : `Your free trial ends in ${remaining} days. Choose a membership plan to continue.`;
    }
    if (remaining <= 0) {
      return 'Your membership period has ended. Renew now to keep full access during your grace period.';
    }
    return remaining <= 1
      ? 'Your membership ends tomorrow. Renew now to continue enjoying all membership features.'
      : `Your membership ends in ${remaining} days. Renew to continue enjoying all membership features.`;
  }

  private async getSettings(accountType: string) {
    return this.prisma.membershipSettings.findUnique({ where: { accountType } });
  }

  private async getPaymentUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        fullName: true,
        email: true,
        accountType: true,
        status: true,
        activatedAt: true,
        onboardingCompletedAt: true,
      },
    });
    if (!user) throw new NotFoundException('User not found.');
    if (['Banned', 'Suspended', 'Deactivated'].includes(user.status)) {
      throw new ForbiddenException('This account cannot make payments.');
    }
    return user;
  }

  private normalizeRwandaPhone(value: string) {
    const digits = value.replace(/[\s()-]/g, '');
    const national = digits.startsWith('+250') ? digits.slice(4)
      : digits.startsWith('250') ? digits.slice(3)
        : digits.startsWith('0') ? digits.slice(1)
          : digits;
    if (!/^7\d{8}$/.test(national)) {
      throw new BadRequestException('Enter a valid Rwanda mobile number.');
    }
    return `250${national}`;
  }

  private amountMatches(value: number | string | undefined, expected: Prisma.Decimal) {
    if (value === undefined || !Number.isFinite(Number(value))) return false;
    return Math.abs(Number(value) - Number(expected)) < 0.005;
  }

  private safeAuthorizationUrl(value: string | undefined) {
    if (!value) return null;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' &&
        (url.hostname === 'flutterwave.com' ||
          url.hostname.endsWith('.flutterwave.com') ||
          url.hostname === 'ravemodal-dev.herokuapp.com')
        ? url.toString()
        : null;
    } catch {
      return null;
    }
  }

  private providerUrl(path: string) {
    const base = this.configService.get<string>('FLW_BASE_URL', 'https://api.flutterwave.com/v3');
    let url: URL;
    try {
      url = new URL(base);
    } catch {
      throw new ServiceUnavailableException('Payment service is not configured.');
    }
    if (url.protocol !== 'https:') {
      throw new ServiceUnavailableException('Payment service is not configured.');
    }
    if (url.hostname !== 'api.flutterwave.com') {
      throw new ServiceUnavailableException('Payment service is not configured.');
    }
    return `${url.toString().replace(/\/$/, '')}${path}`;
  }

  private redirectUrl(reference: string) {
    const configured = this.configService.get<string>('FLW_REDIRECT_URL');
    const fallback = `${this.configService.get<string>('FRONTEND_URL', 'http://localhost:3001').replace(/\/$/, '')}/app/payment-return`;
    const destination = configured || fallback;
    const url = new URL(destination);
    url.searchParams.set('reference', reference);
    return url.toString();
  }

  private paymentResult(payment: {
    status: MarketplacePaymentStatus;
    reference: string;
    authorizationUrl: string | null;
  }) {
    return {
      status: this.customerStatus(payment.status),
      reference: payment.reference,
      authorizationUrl: payment.authorizationUrl,
      message: this.customerMessage(payment.status),
    };
  }

  private customerStatus(status: MarketplacePaymentStatus) {
    if (status === MarketplacePaymentStatus.Successful) return 'successful';
    if (status === MarketplacePaymentStatus.Failed || status === MarketplacePaymentStatus.Cancelled ||
      status === MarketplacePaymentStatus.Expired) return 'failed';
    return 'pending';
  }

  private customerMessage(status: MarketplacePaymentStatus) {
    if (status === MarketplacePaymentStatus.Successful) return 'Your payment has been confirmed.';
    if (status === MarketplacePaymentStatus.Failed || status === MarketplacePaymentStatus.Cancelled ||
      status === MarketplacePaymentStatus.Expired) {
      return 'We could not complete your payment. Please check your details and try again.';
    }
    return 'We are checking your payment. Please wait a moment.';
  }

  private constantTimeEquals(expected: string, provided: string) {
    const expectedBuffer = Buffer.from(expected);
    const providedBuffer = Buffer.from(provided);
    return expectedBuffer.length === providedBuffer.length && timingSafeEqual(expectedBuffer, providedBuffer);
  }

  private errorType(error: unknown) {
    return error instanceof Error ? error.name : typeof error;
  }
}
