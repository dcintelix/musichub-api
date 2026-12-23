import { AuthService } from "./auth.service";
import { PrismaService } from "../prisma/prisma.service";
import * as argon2 from "argon2";

jest.mock("argon2", () => ({
  hash: jest.fn().mockResolvedValue("hashed-password"),
  verify: jest.fn(),
}));

describe("AuthService onboarding", () => {
  function createService(
    prisma: Record<string, any>,
    membershipService = { activateAccount: jest.fn() },
    configService: { get: jest.Mock } = { get: jest.fn() },
  ) {
    return new AuthService(
      prisma as unknown as PrismaService,
      {} as never,
      configService as never,
      {} as never,
      {} as never,
      membershipService as never,
    );
  }

  it("requires a verified account and a selected account type", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          accountType: "Musician",
          accountTypeSelectedAt: null,
          onboardingCompletedAt: null,
          emailVerifiedAt: null,
        }),
      },
    };

    await expect(
      createService(prisma).completeOnboarding("user-id"),
    ).rejects.toThrow("Select your account type before completing onboarding.");
  });

  it("creates an admin account with the admin role in the account transaction", async () => {
    jest.mocked(argon2.hash).mockResolvedValue("hashed-password");
    const transaction = {
      user: {
        create: jest.fn().mockResolvedValue({
          id: "admin-id",
          fullName: "Admin User",
          username: "admin-user",
          email: "admin@example.com",
          status: "PendingVerification",
          accountType: "Musician",
        }),
      },
      role: {
        findUnique: jest.fn().mockResolvedValue({ id: "admin-role-id" }),
      },
      userRole: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const service = createService(prisma);
    jest
      .spyOn(service as any, "createAndSendVerificationCode")
      .mockResolvedValue(undefined);

    await expect(
      service.registerAdmin({
        fullName: "Admin User",
        username: "admin-user",
        email: "admin@example.com",
        password: "temporary-password",
      }),
    ).resolves.toMatchObject({
      verificationRequired: true,
      role: "admin",
      user: { id: "admin-id", status: "PendingVerification" },
    });
    expect(transaction.userRole.create).toHaveBeenCalledWith({
      data: { userId: "admin-id", roleId: "admin-role-id" },
    });
    expect(transaction.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        email: "admin@example.com",
        passwordHash: "hashed-password",
        status: "PendingVerification",
      }),
    });
  });

  it("creates the configured first super-admin only with the bootstrap token", async () => {
    jest.mocked(argon2.hash).mockResolvedValue("hashed-password");
    const transaction = {
      user: {
        create: jest.fn().mockResolvedValue({
          id: "super-admin-id",
          fullName: "Super Admin",
          username: "super-admin",
          email: "root@example.com",
          status: "PendingVerification",
          accountType: "Musician",
        }),
      },
      role: {
        findUnique: jest.fn().mockResolvedValue({ id: "super-admin-role-id" }),
      },
      userRole: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({}),
      },
    };
    const prisma = {
      user: { findFirst: jest.fn().mockResolvedValue(null) },
      $transaction: jest.fn(
        (callback: (tx: typeof transaction) => Promise<unknown>) =>
          callback(transaction),
      ),
    };
    const token = "a-private-bootstrap-token-with-32-chars";
    const configService = {
      get: jest.fn((key: string) =>
        key === "SUPER_ADMIN_EMAIL" ? "root@example.com" : token,
      ),
    };
    const service = createService(
      prisma,
      { activateAccount: jest.fn() },
      configService,
    );
    jest
      .spyOn(service as any, "createAndSendVerificationCode")
      .mockResolvedValue(undefined);

    await expect(
      service.bootstrapSuperAdmin({
        fullName: "Super Admin",
        username: "super-admin",
        email: "ROOT@example.com",
        password: "temporary-password",
        bootstrapToken: token,
      }),
    ).resolves.toMatchObject({
      verificationRequired: true,
      role: "super_admin",
      user: { id: "super-admin-id", email: "root@example.com" },
    });

    expect(transaction.userRole.findFirst).toHaveBeenCalledWith({
      where: { roleId: "super-admin-role-id" },
      select: { id: true },
    });
    expect(transaction.userRole.create).toHaveBeenCalledWith({
      data: { userId: "super-admin-id", roleId: "super-admin-role-id" },
    });
  });

  it("rejects bootstrap credentials before attempting account creation", async () => {
    const prisma = { user: { findFirst: jest.fn() } };
    const configService = {
      get: jest.fn((key: string) =>
        key === "SUPER_ADMIN_EMAIL"
          ? "root@example.com"
          : "a-private-bootstrap-token-with-32-chars",
      ),
    };
    const service = createService(
      prisma,
      { activateAccount: jest.fn() },
      configService,
    );

    await expect(
      service.bootstrapSuperAdmin({
        fullName: "Attacker",
        username: "attacker",
        email: "root@example.com",
        password: "temporary-password",
        bootstrapToken: "wrong-bootstrap-token-that-is-long-enough",
      }),
    ).rejects.toThrow("The bootstrap token is invalid.");

    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it("publishes the organizer profile only after owner authorization is complete", async () => {
    const membershipService = {
      activateAccount: jest.fn().mockResolvedValue({ accountActivated: true }),
    };
    const user = {
      accountType: "EventOrganizer",
      accountTypeSelectedAt: new Date(),
      onboardingCompletedAt: null,
      emailVerifiedAt: new Date(),
      fullName: "Organizer",
      email: "organizer@example.com",
      phone: "+250780000000",
    };
    const organization = {
      id: "organization-id",
      ownerId: "user-id",
      name: "Music Events",
      type: "Event Management Company",
      description: "Local music events",
      logoUrl: "https://media.example.com/logo.png",
      country: "Rwanda",
      city: "Kigali",
      email: user.email,
      phone: user.phone,
      members: [{ title: "Director", authorizationConfirmedAt: new Date() }],
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        update: jest.fn().mockResolvedValue({}),
      },
      organization: {
        findFirst: jest.fn().mockResolvedValue(organization),
        update: jest.fn().mockResolvedValue({}),
      },
      $transaction: jest.fn((operations: Promise<unknown>[]) =>
        Promise.all(operations),
      ),
    };

    await expect(
      createService(prisma, membershipService).completeOnboarding("user-id"),
    ).resolves.toEqual({ onboardingCompleted: true });

    expect(prisma.organization.update).toHaveBeenCalledWith({
      where: { id: "organization-id" },
      data: { isPublished: true, isActive: true },
    });
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: "user-id" },
      data: { onboardingCompletedAt: expect.any(Date), onboardingStep: 4 },
    });
    expect(membershipService.activateAccount).toHaveBeenCalledWith("user-id");
  });
});
