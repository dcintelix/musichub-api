# Database design

The backend uses PostgreSQL with Prisma.

## Key principles

- UUID primary keys for cross-system portability.
- Explicit relations between tables.
- UTC timestamps for business records.
- Soft-deletion where required for history retention.
- Strong enum use for controlled states.
- Monetary values should use integer minor units or Decimal in future billing flows.

## Current models implemented

- User
- UserRole
- Role
- Permission
- RolePermission
- UserSession
- RefreshToken
- EmailVerificationToken
- PasswordResetToken
- UserPreference
- UserBlock
- MusicianProfile
- Organization
- MediaAsset

These cover the identity, authentication and media foundation required for the first delivery phase.

## Membership and payment records

The membership migration adds per-account-type `MembershipSettings`, editable `MembershipPlan`
records, one `Membership` per user, payment-attempt history, reminder deduplication records, and
audited administrator actions. Successful payments retain the amount, currency, plan name and plan
duration used at the time, so later settings changes do not rewrite transaction history.

Existing active accounts are backfilled with activation dates and `legacyAccess` memberships to
preserve their existing platform access. New accounts remain pending activation until the applicable
activation rule is fulfilled. Use `npx prisma migrate deploy` when deploying this additive migration.
