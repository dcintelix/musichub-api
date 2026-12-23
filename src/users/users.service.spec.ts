import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

describe('UsersService admin account creation', () => {
  it('delegates creation to the registration flow that assigns the admin role', async () => {
    const prisma = {} as PrismaService;
    const authService = {
      registerAdmin: jest.fn().mockResolvedValue({
        verificationRequired: true,
        role: 'admin',
        user: { id: 'user-id', fullName: 'Admin User', username: 'admin-user', email: 'admin@example.com', status: 'PendingVerification' },
      }),
    };
    const service = new UsersService(prisma, authService as unknown as AuthService);
    const input = {
      fullName: 'Admin User',
      username: 'admin-user',
      email: 'admin@example.com',
      password: 'temporary-password',
    };

    await expect(service.createAdminAccount(input)).resolves.toMatchObject({
      verificationRequired: true,
      role: 'admin',
      user: { email: 'admin@example.com' },
    });
    expect(authService.registerAdmin).toHaveBeenCalledWith(input);
  });
});
