import { ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { lastValueFrom, Observable } from 'rxjs';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const result = super.canActivate(context);
    const authenticated = result instanceof Observable ? await lastValueFrom(result) : await result;
    if (!authenticated) return false;

    const request = context.switchToHttp().getRequest<{
      method: string;
      originalUrl?: string;
      url?: string;
      user?: { id?: string; roles?: string[] };
    }>();
    const path = (request.originalUrl ?? request.url ?? '').split('?')[0].replace(/\/+$/, '');

    const userId = request.user?.id;
    if (!userId) throw new UnauthorizedException();

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        status: true,
        emailVerifiedAt: true,
        onboardingCompletedAt: true,
        activatedAt: true,
        accountType: true,
        membership: {
          select: {
            status: true,
            legacyAccess: true,
            trialEndsAt: true,
            currentPeriodEndsAt: true,
            gracePeriodDays: true,
            plan: { select: { featureAccess: true } },
          },
        },
      },
    });
    if (!user) throw new UnauthorizedException();
    if (['Suspended', 'Banned', 'Deactivated'].includes(user.status)) {
      throw new ForbiddenException('This account is currently unavailable.');
    }
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException('Verify your email before continuing.');
    }
    if (request.user?.roles?.some((role) => ['admin', 'super_admin'].includes(role))) return true;
    if (request.method === 'GET' && path.endsWith('/auth/me')) return true;
    if (!user.onboardingCompletedAt) {
      if (this.isOnboardingRoute(request.method, path)) return true;
      throw new ForbiddenException('Complete your account setup before using the platform.');
    }
    if (path.includes('/membership/')) return true;
    if (!user.activatedAt) {
      throw new ForbiddenException('Activate your account to continue.');
    }

    const settings = await this.prisma.membershipSettings.findUnique({
      where: { accountType: user.accountType },
      select: {
        subscriptionEnabled: true,
        limitedAccessAfterExpiration: true,
        trialFeatureAccess: true,
      },
    });
    const now = new Date();
    const membership = user.membership;
    const hasAccess = Boolean(
      membership?.legacyAccess ||
      !settings?.subscriptionEnabled ||
      (membership?.status === 'Trialing' && membership.trialEndsAt && membership.trialEndsAt > now) ||
      (membership?.status === 'Active' && membership.currentPeriodEndsAt &&
        membership.currentPeriodEndsAt.getTime() + membership.gracePeriodDays * 24 * 60 * 60 * 1000 > now.getTime()),
    );
    if (!hasAccess) {
      if (
        membership?.status !== 'Suspended' &&
        settings?.limitedAccessAfterExpiration &&
        request.method === 'GET'
      ) return true;
      throw new ForbiddenException('Your trial or membership has ended. Choose a membership plan to continue.');
    }
    const feature = this.featureForPath(path);
    if (feature && user.membership) {
      const featureSettings = user.membership.status === 'Trialing'
        ? settings?.trialFeatureAccess
        : user.membership.plan?.featureAccess;
      if (
        featureSettings &&
        typeof featureSettings === 'object' &&
        !Array.isArray(featureSettings) &&
        feature in featureSettings &&
        featureSettings[feature] === false
      ) {
        throw new ForbiddenException('This feature is not included in your current membership.');
      }
    }

    return true;
  }

  private featureForPath(path: string) {
    if (/\/(opportunities|applications|saved)(\/|$)/.test(path)) return 'opportunities';
    if (/\/(discover|profiles)(\/|$)/.test(path)) return 'discovery';
    if (/\/bookings(\/|$)/.test(path)) return 'bookings';
    if (/\/(messages|chat)(\/|$)/.test(path)) return 'messaging';
    if (/\/(community|groups|posts)(\/|$)/.test(path)) return 'community';
    if (/\/organizations(\/|$)/.test(path)) return 'organizations';
    return null;
  }

  private isOnboardingRoute(method: string, path: string) {
    return (
      (method === 'GET' && path.endsWith('/auth/me')) ||
      (method === 'POST' && path.endsWith('/auth/onboarding/complete')) ||
      (method === 'PATCH' && path.endsWith('/auth/onboarding/account-type')) ||
      (method === 'PATCH' && path.endsWith('/auth/onboarding/progress')) ||
      ((method === 'GET' || method === 'PATCH') && path.endsWith('/profiles/me')) ||
      (method === 'POST' && path.endsWith('/profiles')) ||
      (path.includes('/profiles/me/') && ['GET', 'POST', 'PUT', 'DELETE'].includes(method)) ||
      (method === 'GET' && path.endsWith('/professions')) ||
      (method === 'GET' && (path.endsWith('/instruments') || path.endsWith('/genres'))) ||
      (method === 'PATCH' && path.endsWith('/users/me/profile')) ||
      (method === 'GET' && path.endsWith('/organizations/managed')) ||
      (method === 'POST' && path.endsWith('/organizations')) ||
      (method === 'PATCH' && /^.*\/organizations\/[^/]+$/.test(path)) ||
      (method === 'POST' && path.endsWith('/uploads'))
    );
  }
}
