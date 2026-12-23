import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { User } from '../users/user.entity';
import { VerificationService } from './verification.service';

class CreateVerificationDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  type!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

class ReviewVerificationDto {
  @IsIn(['Approved', 'Rejected'])
  status!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

@ApiTags('verification')
@Controller('verification')
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async list(@CurrentUser() user: User) {
    return this.verificationService.listByUser(user.id);
  }

  @Post('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  async create(@CurrentUser() user: User, @Body() dto: CreateVerificationDto) {
    return this.verificationService.create(user.id, dto);
  }

  @Post(':recordId/review')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @ApiBearerAuth()
  @Roles('admin', 'super_admin')
  async review(
    @Param('recordId') recordId: string,
    @Body() dto: ReviewVerificationDto,
    @CurrentUser() reviewer: User,
  ) {
    return this.verificationService.review(recordId, dto, reviewer.id);
  }
}
