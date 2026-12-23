import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';
import {
  MarketplacePaymentStatus,
  MembershipAdminActionType,
} from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { User } from '../users/user.entity';
import { MembershipService } from './membership.service';

class PaymentRequestDto {
  @IsIn(['MTN', 'Airtel'])
  method!: 'MTN' | 'Airtel';

  @IsString()
  phoneNumber!: string;
}

class SubscriptionRequestDto extends PaymentRequestDto {
  @IsString()
  planId!: string;
}

class UpdateMembershipSettingsDto {
  @IsIn(['Musician', 'EventOrganizer'])
  accountType!: 'Musician' | 'EventOrganizer';

  @IsOptional()
  @IsBoolean()
  activationFeeEnabled?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  activationFee?: number;

  @IsOptional()
  @IsString()
  @Length(3, 3)
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @IsBoolean()
  freeTrialEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(3650)
  trialDurationDays?: number;

  @IsOptional()
  @IsObject()
  trialFeatureAccess?: Record<string, boolean>;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(3650, { each: true })
  trialReminderDays?: number[];

  @IsOptional()
  @IsBoolean()
  subscriptionEnabled?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0)
  monthlySubscriptionPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  subscriptionDurationDays?: number;

  @IsOptional()
  @IsBoolean()
  planEnabled?: boolean;

  @IsOptional()
  @IsObject()
  planFeatureAccess?: Record<string, boolean>;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  planBenefits?: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  gracePeriodDays?: number;

  @IsOptional()
  @IsBoolean()
  limitedAccessAfterExpiration?: boolean;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(3650, { each: true })
  renewalReminderDays?: number[];
}

class AdminPaymentsQueryDto {
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsEnum(MarketplacePaymentStatus)
  status?: MarketplacePaymentStatus;
}

class MembershipAdminActionDto {
  @IsEnum(MembershipAdminActionType)
  action!: MembershipAdminActionType;

  @IsString()
  reason!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(3650)
  days?: number;
}

@ApiTags('membership')
@Controller('membership')
export class MembershipController {
  constructor(private readonly membershipService: MembershipService) {}

  @Get('status')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  status(@CurrentUser() user: User) {
    return this.membershipService.getStatus(user.id);
  }

  @Post('activation')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  activate(@CurrentUser() user: User) {
    return this.membershipService.activateAccount(user.id);
  }

  @Post('subscriptions')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  subscribe(@CurrentUser() user: User, @Body() dto: SubscriptionRequestDto) {
    return this.membershipService.initiateSubscription(
      user.id,
      dto.planId,
      dto.method,
      dto.phoneNumber,
    );
  }

  @Post('payments/:reference/verify')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  verify(@CurrentUser() user: User, @Param('reference') reference: string) {
    return this.membershipService.verifyPayment(user.id, reference);
  }

  @Get('payments')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  payments(@CurrentUser() user: User) {
    return this.membershipService.listPayments(user.id);
  }

  @Post('webhook')
  webhook(
    @Headers('verif-hash') signature: string | undefined,
    @Body() event: { data?: { id?: string | number } },
  ) {
    return this.membershipService.handleWebhook(signature, event?.data?.id);
  }

  @Get('admin/overview')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'super_admin')
  @ApiBearerAuth()
  adminOverview() {
    return this.membershipService.adminOverview();
  }

  @Get('admin/settings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'super_admin')
  @ApiBearerAuth()
  adminSettings() {
    return this.membershipService.adminSettings();
  }

  @Patch('admin/settings')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'super_admin')
  @ApiBearerAuth()
  updateAdminSettings(
    @CurrentUser() user: User,
    @Body() dto: UpdateMembershipSettingsDto,
  ) {
    return this.membershipService.updateSettings(user.id, dto);
  }

  @Get('admin/payments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'super_admin')
  @ApiBearerAuth()
  adminPayments(@Query() query: AdminPaymentsQueryDto) {
    return this.membershipService.adminPayments(query.q, query.status);
  }

  @Get('admin/users')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'super_admin')
  @ApiBearerAuth()
  adminUsers(@Query('q') query = '') {
    return this.membershipService.adminUsers(query);
  }

  @Get('admin/users/:userId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'super_admin')
  @ApiBearerAuth()
  adminUser(@Param('userId') userId: string) {
    return this.membershipService.adminUserDetail(userId);
  }

  @Post('admin/users/:userId/actions')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'super_admin')
  @ApiBearerAuth()
  adminAction(
    @CurrentUser() admin: User,
    @Param('userId') userId: string,
    @Body() dto: MembershipAdminActionDto,
  ) {
    return this.membershipService.adminUpdateMembership(
      admin.id,
      userId,
      dto.action,
      dto.reason,
      dto.days,
    );
  }
}
